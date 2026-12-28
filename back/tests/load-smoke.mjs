import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Agent, createServer, request as httpRequest } from "node:http";

const target = URL.parse(process.env.DATABASE_URL ?? "");
if (process.env.ORLA_LOAD_TEST !== "true" || process.env.NODE_ENV !== "test" || target?.hostname !== "127.0.0.1"
  || target.pathname !== "/orla_test" || !/^orla_it_[a-f0-9]{32}$/.test(target.searchParams.get("schema") ?? "")
  || process.env.REDIS_URL !== "" || process.env.TRUSTED_PROXY_IP !== "127.0.0.1"
  || [process.env.PAYMENT_PROVIDER, process.env.DELIVERY_PROVIDER, process.env.EMAIL_PROVIDER].some(provider => provider !== "mock")) {
  throw new Error("Use npm run test:load para preparar uma instância descartável com provedores simulados.");
}

const [{ createApp }, { prisma }, { hashPassword }, { signAccessToken }, { randomToken, sha256 }] = await Promise.all([
  import("../src/app.ts"),
  import("../src/lib/prisma.ts"),
  import("../src/modules/auth/auth.shared.ts"),
  import("../src/modules/auth/auth.tokens.ts"),
  import("../src/lib/crypto.ts"),
]);

const simultaneousClients = Number(process.env.ORLA_LOAD_CLIENTS ?? "60");
if (!Number.isInteger(simultaneousClients) || simultaneousClients < 1 || simultaneousClients > 240) {
  throw new Error("ORLA_LOAD_CLIENTS deve ser um inteiro de 1 a 240.");
}
const scenario = process.env.ORLA_LOAD_SCENARIO ?? "misto";
if (!["misto", "catalogo", "balcao"].includes(scenario)) {
  throw new Error("ORLA_LOAD_SCENARIO deve ser misto, catalogo ou balcao.");
}
const stockContenders = 32;
const latencyBudgetMs = 1_000;
const latencyMisses = [];
const server = createServer(createApp());

async function fixtures() {
  const roles = [...Array(simultaneousClients).fill(scenario === "misto" ? "MANAGER" : "STAFF"), "MANAGER"];
  const accounts = roles.map((role, index) => ({
    id: randomUUID(), name: "Cliente de teste", email: `carga-${index}@example.test`, role,
    status: "ACTIVE", emailVerifiedAt: new Date(),
  }));
  const passwordHash = await hashPassword("Somente-fixture-de-carga-123!");
  await prisma.user.createMany({ data: accounts.map(account => ({ ...account, passwordHash })) });
  const sessions = accounts.map(({ id, role }) => ({
    id: randomUUID(), userId: id, role, tokenHash: sha256(randomToken()), expiresAt: new Date(Date.now() + 900_000),
  }));
  await prisma.refreshSession.createMany({ data: sessions });
  const clients = await Promise.all(accounts.map(async ({ id, role }, index) => ({
    userId: id, ip: `192.0.2.${index + 1}`,
    token: await signAccessToken({ userId: id, role, sessionId: sessions[index].id }),
  })));
  const product = await prisma.product.create({
    data: {
      slug: "produto-carga", name: "Produto de teste de carga", brand: "Orla Teste",
      category: { create: { slug: "categoria-carga", name: "Categoria de teste" } },
      variants: { create: [
        { sku: "CARGA-MIX", name: "Carga mista", priceCents: 10_000, costCents: 7_000, onHandQuantity: 100 },
        { sku: "CARGA-ULTIMO", name: "Última unidade", priceCents: 10_000, costCents: 7_000, onHandQuantity: 1 },
        { sku: "CARGA-IMEI", name: "Último IMEI", priceCents: 10_000, costCents: 7_000, tracking: "SERIALIZED", identifierKind: "IMEI" },
      ] },
    },
    include: { variants: { select: { id: true, sku: true } } },
  });
  const variants = Object.fromEntries(product.variants.map(item => [item.sku, item.id]));
  return { clients: clients.slice(0, simultaneousClients), staff: clients.at(-1), variants };
}

function percentile(timings, probability) {
  const ordered = [...timings].sort((a, b) => a - b);
  return Math.round(ordered[Math.max(0, Math.ceil(ordered.length * probability) - 1)]);
}

async function runPhase(name, clients, work, budget = latencyBudgetMs) {
  const results = [];
  const started = performance.now();
  const origin = `http://127.0.0.1:${server.address().port}/api/v1`;
  const requests = clients.map((client, index) => work(async (path, options = {}) => {
    const { label = path, method = "GET", body, idempotencyKey, statuses = [200] } = options;
    const headers = {
      ...(client.token ? { Authorization: `Bearer ${client.token}` } : {}),
      // Model a trusted proxy assigning a distinct TEST-NET client address to each synthetic session.
      "X-Forwarded-For": client.ip,
      Origin: "http://localhost:5173",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    const before = performance.now();
    try {
      const send = client.send ?? fetch;
      const response = await send(origin + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10_000),
      });
      const payload = await response.json();
      results.push({ label, status: response.status, ms: performance.now() - before, expected: statuses.includes(response.status) });
      assert.ok(statuses.includes(response.status), `${label} respondeu ${response.status} (${payload.error?.code ?? "sem código"}).`);
      return { status: response.status, payload };
    } catch (error) {
      if (!(error instanceof assert.AssertionError)) results.push({ label, status: "network", ms: performance.now() - before, expected: false });
      throw error;
    }
  }, index, client));
  const settled = await Promise.allSettled(requests);
  const duration = performance.now() - started;
  const times = results.map(({ ms }) => ms);
  const statusCounts = {};
  for (const { status } of results) statusCounts[status] = (statusCounts[status] ?? 0) + 1;
  const stats = {
    scenario: name, concurrentClients: clients.length, requests: results.length, statuses: statusCounts,
    p50Ms: percentile(times, .5), p95Ms: percentile(times, .95), p99Ms: percentile(times, .99),
    durationMs: Math.round(duration), unexpected: results.filter(({ expected }) => !expected).length,
  };
  const routes = {};
  for (const { label, ms } of results) (routes[label] ??= []).push(ms);
  stats.routes = Object.fromEntries(Object.entries(routes).map(([label, elapsed]) => [label, {
    requests: elapsed.length, p95Ms: percentile(elapsed, .95),
  }]));
  console.info(JSON.stringify(stats));
  const failures = settled.filter(item => item.status === "rejected");
  if (failures.length) throw failures[0].reason;
  if (typeof budget === "number" && stats.p95Ms > budget) latencyMisses.push({ scenario: name, p95Ms: stats.p95Ms, budget });
  return settled.map(item => item.value);
}

const address = {
  recipient: "Cliente fictício", postalCode: "01001000", street: "Rua Teste", number: "10",
  district: "Centro", city: "São Paulo", state: "SP",
};
const orderBody = variantId => ({
  items: [{ variantId, quantity: 1 }], address, buyer: { name: "Pessoa ficticia", email: "comprador@example.test" },
});

async function raceForLastItem(clients, variantId, serialized) {
  const outcomes = await runPhase(serialized ? "ultima-unidade-imei" : "ultima-unidade-quantidade", clients,
    async (request, index) => {
      const result = await request("/orders", {
        method: "POST", body: orderBody(variantId), idempotencyKey: randomUUID(), statuses: [201, 409],
      });
      if (result.status === 409) assert.equal(result.payload.error.code, "INSUFFICIENT_STOCK");
      return { result, index };
    });
  const winners = outcomes.filter(({ result }) => result.status === 201);
  assert.equal(winners.length, 1);
  const { result, index } = winners[0];
  const orderId = result.payload.data.id;
  assert.equal(await prisma.orderItem.count({ where: { variantId } }), 1);
  const getVariant = () => prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
  assert.equal((await getVariant()).reservedQuantity, 1);
  if (serialized) {
    const units = await prisma.inventoryUnit.findMany({ where: { variantId } });
    assert.deepEqual(units.map(({ status }) => status), ["RESERVED"]);
  }
  await runPhase(serialized ? "liberacao-imei" : "liberacao-quantidade", [clients[index]], (request) =>
    request(`/orders/${orderId}/cancel`, { label: "cancelamento", method: "POST" }));
  const variant = await getVariant();
  assert.equal(variant.onHandQuantity, 1);
  assert.equal(variant.reservedQuantity, 0);
  assert.equal(await prisma.stockMovement.count({ where: { variantId, referenceId: orderId, type: "SALE_RELEASE" } }), 1);
  if (serialized) assert.equal(await prisma.inventoryUnit.count({ where: { variantId, status: "AVAILABLE" } }), 1);
}

async function runMixedLoad({ clients, staff, variants }) {
  await runPhase("aquecimento", clients, async (request) => {
    await request("/auth/me");
    await request("/catalog/products?limit=10");
  }, null);

  await runPhase("carga-mista", clients, async (request, index, client) => {
    const profile = await request("/auth/me");
    assert.equal(profile.payload.data.id, client.userId);
    for (let cycle = 0; cycle < 2; cycle++) {
      await request("/catalog/products?limit=10");
      await request("/orders/mine");
    }
    if (index % 3 === 0) {
      const result = await request("/orders", {
        method: "POST", body: orderBody(variants["CARGA-MIX"]), idempotencyKey: randomUUID(), statuses: [201],
      });
      const path = `/orders/${result.payload.data.id}`;
      await request(path, { label: "detalhe-do-pedido" });
      if (index % 2 === 0) await request(path + "/cancel", { label: "cancelamento", method: "POST" });
    }
  });
  const mixed = await prisma.productVariant.findUniqueOrThrow({ where: { id: variants["CARGA-MIX"] } });
  assert.equal(mixed.onHandQuantity, 100);
  assert.equal(mixed.reservedQuantity, Math.ceil(simultaneousClients / 3) - Math.ceil(simultaneousClients / 6));
  await runPhase("preparo-imei", [staff], (request) => request("/admin/inventory/adjustments", {
    method: "POST", body: { variantId: variants["CARGA-IMEI"], quantity: 1, reason: "Estoque fictício", identifiers: ["000000000000018"] },
    statuses: [201],
  }));
  await raceForLastItem(clients.slice(0, stockContenders), variants["CARGA-ULTIMO"], false);
  await raceForLastItem(clients.slice(0, stockContenders), variants["CARGA-IMEI"], true);
}

async function runCounterLoad({ clients, variants }) {
  const lookup = "/store/items?sku=CARGA-MIX&available=true";
  const variantId = variants["CARGA-MIX"];
  // Cadastro ficticio: so precisa existir e estar completo.
  const { id: customerId } = await prisma.storeCustomer.create({ data: {
    name: "Cliente da Carga", searchName: "cliente da carga", contactCiphertext: "carga", phoneHash: sha256(randomUUID()), phoneLastFour: "0000",
    cpfHash: sha256(randomUUID()), cpfLastFour: "0000",
  } });
  await runPhase("aquecimento-balcao", clients, async (request) => {
    await request("/store/cash/shifts", { method: "POST", body: { openingCashCents: 0 } });
    await request(lookup);
  }, null);
  await runPhase("balcao", clients, async (request, index) => {
    const found = await request(lookup);
    assert.equal(found.payload.data[0]?.id, variantId);
    await request("/store/items?search=Carga");
    await request("/store/sales?limit=10");
    if (index % 3 === 0) {
      const sale = await request("/store/sales", {
        method: "POST", idempotencyKey: randomUUID(), statuses: [201],
        body: { items: [{ variantId, quantity: 1 }], method: "PIX", paymentReference: `PIX-${randomUUID()}`,
          expectedTotalCents: 10_000, paymentReceived: true, customerId },
      });
      await request(`/store/sales/${sale.payload.data.id}`, { label: "detalhe-balcao" });
    }
  });
  const expected = Math.ceil(clients.length / 3);
  const variant = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
  assert.equal(variant.onHandQuantity, 100 - expected);
  assert.equal(variant.reservedQuantity, 0);
  assert.equal(await prisma.payment.count({ where: { provider: "orla-counter", status: "PAID" } }), expected);
}

async function sendCatalogRequest(agent, url, options) {
  const response = await new Promise((resolve, reject) => {
    const request = httpRequest(url, { ...options, agent }, resolve);
    request.on("error", reject);
    request.end();
  });
  const body = [];
  for await (const chunk of response) body.push(chunk);
  return { status: response.statusCode, json: () => JSON.parse(Buffer.concat(body).toString("utf8")) };
}

async function runCatalogLoad({ clients }) {
  const visitors = clients.map(({ ip, token }) => {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    return { ip, token, agent, send: (url, options) => sendCatalogRequest(agent, url, options) };
  });
  const paths = [
    "/catalog/products?limit=10",
    "/catalog/products?limit=10&category=categoria-carga",
    "/catalog/products?limit=10&search=produto",
  ];
  try {
    // Establish persistent connections in groups before measuring the simultaneous API requests.
    const readiness = `http://127.0.0.1:${server.address().port}/health/live`;
    for (let start = 0; start < visitors.length; start += 24) {
      await Promise.all(visitors.slice(start, start + 24).map(async ({ send }) => {
        const response = await send(readiness, { signal: AbortSignal.timeout(10_000) });
        assert.equal(response.status, 200);
      }));
    }
    await runPhase("catalogo-interno", visitors, async (request, index) => {
      for (let step = 0; step < paths.length; step++) {
        const { payload } = await request(paths[(index + step) % paths.length]);
        assert.equal(payload.data[0]?.slug, "produto-carga");
        assert.equal(payload.meta.total, 1);
      }
    });
  } finally {
    visitors.forEach(({ agent }) => agent.destroy());
  }
}

try {
  const data = await fixtures();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  if (scenario === "catalogo") await runCatalogLoad(data);
  else if (scenario === "balcao") await runCounterLoad(data);
  else await runMixedLoad(data);
  assert.deepEqual(latencyMisses, [], "Um ou mais cenários excederam o P95 definido.");
} finally {
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await prisma.$disconnect();
}
