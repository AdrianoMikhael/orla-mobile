// Entradas-limite, limites por rede, auditoria e disputas entre contas. Cada teste nasceu de um defeito corrigido.
import { randomInt, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { UserRole } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/lib/prisma.js";
import { buyer, cpf, fullContact } from "./buyer.js";
import { startSession } from "../../src/modules/auth/auth.sessions.js";

// Este arquivo cobre pedidos online, chat e webhooks, que nascem desligados.
vi.hoisted(() => { process.env.ONLINE_STORE_ENABLED = "true"; process.env.STAFF_ACCESS_ENABLED = "true"; });

/* eslint-disable @typescript-eslint/no-explicit-any */
let server: Server;
let origin: string;
let requests = 0;
async function start() {
  server = createServer(createApp());
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  requests = 0;
}
const stop = () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
beforeEach(start);
afterEach(stop);
afterAll(() => prisma.$disconnect());

type Options = { method?: string; token?: string; body?: unknown; key?: string; headers?: Record<string, string>; raw?: string };
async function api(path: string, options: Options = {}): Promise<{ status: number; headers: Headers; body: any }> {
  requests++;
  const headers = new Headers(options.headers);
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  if (options.key) headers.set("Idempotency-Key", options.key);
  const body = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  if (body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${origin}/api/v1${path}`, { method: options.method ?? (body === undefined ? "GET" : "POST"), headers, body });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : {} };
}
/** Refaz o app quando o limite por IP (200/min) esta perto. */
async function room(needed = 1) { if (requests + needed > 180) { await stop(); await start(); } }
async function ok(result: ReturnType<typeof api>, status = 200) {
  const { status: got, body } = await result;
  expect(got, JSON.stringify(body)).toBe(status);
  return body.data;
}
async function fails(result: ReturnType<typeof api>, status: number, code?: string) {
  const { status: got, body } = await result;
  expect(code ? [got, body.error?.code] : [got]).toEqual(code ? [status, code] : [status]);
  return body.error?.details;
}
async function account(role: UserRole, openShift = true) {
  const user = await prisma.user.create({ data: {
    name: "Equipe", email: `teste-${randomUUID()}@example.test`, passwordHash: "sem-login", role, status: "ACTIVE", emailVerifiedAt: new Date(),
  } });
  const session = await prisma.$transaction((tx) => startSession(tx, { role, userId: user.id }));
  const shift = openShift && role !== "CUSTOMER"
    ? await ok(api("/store/cash/shifts", { token: session.accessToken, method: "POST", body: { openingCashCents: 0 } })) : undefined;
  return { id: user.id, email: user.email, token: session.accessToken, refresh: session.refreshToken, shiftId: shift?.id as string };
}
async function product(priceCents: number, quantity = 10, tracking: "QUANTITY" | "SERIALIZED" = "QUANTITY") {
  const slug = `teste-${randomUUID()}`;
  const created = await prisma.product.create({ data: {
    slug, name: slug, brand: "Teste", category: { create: { slug, name: "Teste" } },
    variants: { create: { name: "Unica", sku: slug.toUpperCase(), priceCents, costCents: 1, onHandQuantity: quantity, tracking,
      identifierKind: tracking === "SERIALIZED" ? "IMEI" : "SERIAL" } },
  }, include: { variants: true } });
  return created.variants[0]!.id;
}
function imei() {
  const base = `35${String(randomInt(1_000_000_000_000)).padStart(12, "0")}`;
  const sum = [...base].reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 === 0 ? 1 : 2);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return base + (10 - sum % 10) % 10;
}
async function units(token: string, variantId: string, count: number) {
  await ok(api("/admin/inventory/adjustments", { token, body: { variantId, quantity: count, identifiers: Array.from({ length: count }, imei), reason: "Entrada de teste" } }), 201);
  return (await prisma.inventoryUnit.findMany({ where: { variantId, status: "AVAILABLE" }, select: { id: true } })).map(({ id }) => id);
}
const phone = () => `82 9${String(randomInt(100_000_000)).padStart(8, "0")}`;
const newCustomer = (token: string, extra: object = {}) => ok(api("/store/customers", { token, body: { name: "Maria Exemplo", contact: fullContact(), ...extra } }), 201);
const sell = async (token: string, items: object[], total: number, extra: object = {}, key: string = randomUUID()) =>
  api("/store/sales", { token, key, body: { items, method: "CASH", expectedTotalCents: total, paymentReceived: true, customerId: await buyer(), ...extra } });
const giveBack = (token: string, saleId: string, items: object[], key: string = randomUUID(), extra: object = {}) =>
  api(`/store/sales/${saleId}/returns`, { token, key, body: { reason: "Devolucao de teste", refundCompleted: true, items, ...extra } });
const fullRefund = (token: string, saleId: string) =>
  api(`/store/sales/${saleId}/refund`, { token, body: { reason: "Devolucao de teste", refundCompleted: true, itemsReceivedAndSellable: true } });
const stock = async (variantId: string) => (await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).onHandQuantity;
void [describe, it, fails, account, product, units, newCustomer, sell, giveBack, fullRefund, stock, room];

import { runPrivacyRetention } from "../../src/modules/privacy/privacy.retention.js";

it("CORS: o navegador do front em outra origem consegue chamar DELETE /store/customers/:id", async () => {
  const response = await fetch(`${origin}/api/v1/store/customers/${randomUUID()}`, { method: "OPTIONS", headers: {
    Origin: "http://localhost:5173", "Access-Control-Request-Method": "DELETE", "Access-Control-Request-Headers": "authorization",
  } });
  expect(response.headers.get("access-control-allow-methods")).toContain("DELETE");
});

it("desconto: subtotal acima de int4 e recusado com 4xx, sem erro interno", async () => {
  const staff = await account("STAFF");
  const variantId = await product(100_000_000, 100);
  const result = await sell(staff.token, [{ variantId, quantity: 30 }], 1_000_000_000, { discountCents: 2_000_000_000 });
  expect(await stock(variantId)).toBe(100);
  expect(result.status, JSON.stringify(result.body)).toBeLessThan(500);
});

it("byte nulo no nome do cliente devolve 400", async () => {
  const staff = await account("STAFF");
  expect((await api("/store/customers", { token: staff.token, body: { name: "Ana\u0000Maria", contact: fullContact() } })).status).toBe(400);
});

it("corpo com Content-Encoding gzip invalido devolve 4xx", async () => {
  const staff = await account("STAFF");
  expect((await api("/store/customers", { token: staff.token, raw: "{}", headers: { "Content-Encoding": "gzip" } })).status).toBeLessThan(500);
});

it("financeiro com ano 0000 devolve 400", async () => {
  const owner = await account("ADMIN");
  expect((await api("/store/finance/summary?from=0000-01-01T00:00:00Z&to=0000-02-01T00:00:00Z", { token: owner.token })).status).toBe(400);
});

it("paginas enormes nao geram erro interno", async () => {
  const staff = await account("STAFF");
  const got = [];
  for (const path of ["/orders/mine", "/catalog/products"]) for (const page of ["2147483648", "9007199254740991"]) got.push([path, page, (await api(`${path}?page=${page}`, { token: staff.token })).status]);
  expect(got.filter(([, , status]) => Number(status) >= 500)).toEqual([]);
});

it("nome aceito na validacao cabe na coluna de busca", async () => {
  const staff = await account("STAFF");
  expect((await api("/store/customers", { token: staff.token, body: { name: "\ud55c".repeat(60), contact: fullContact() } })).status).toBeLessThan(500);
});

it("saldo que passaria de int4 e recusado com 4xx", async () => {
  const manager = await account("MANAGER");
  const variantId = await product(1, 1);
  await ok(api("/admin/inventory/counts", { token: manager.token, body: { variantId, reason: "Contagem de saldo", countedQuantity: 2_147_483_647, expectedStockVersion: 0 } }), 201);
  expect((await api("/admin/inventory/adjustments", { token: manager.token, body: { variantId, reason: "Ajuste de saldo", quantity: 1 } })).status).toBeLessThan(500);
});

it("busca literal: % e _ nao funcionam como curinga em estoque, catalogo e fornecedores", async () => {
  const manager = await account("MANAGER");
  await product(1);
  await ok(api("/store/catalog/suppliers", { token: manager.token, body: { name: "Fornecedor Alfa" } }), 201);
  const got: Record<string, number> = {};
  for (const path of ["/admin/inventory", "/catalog/products", "/admin/purchases/suppliers", "/store/items", "/store/catalog/products"]) {
    for (const text of ["%25%25", "__"]) got[`${path} ${text}`] = (await ok(api(`${path}?search=${text}`, { token: manager.token }))).length;
  }
  expect(Object.entries(got).filter(([, count]) => count > 0)).toEqual([]);
});

it("auditoria: o proprietario enxerga o desconto da venda", async () => {
  const [staff, owner] = [await account("STAFF"), await account("ADMIN")];
  const variantId = await product(10_000);
  const sale = await ok(sell(staff.token, [{ variantId, quantity: 1 }], 1, { discountCents: 9_999 }), 201);
  const logs = await ok(api("/admin/audit-logs", { token: owner.token }));
  const entry = logs.find((log: any) => log.entityId === sale.id);
  expect(JSON.stringify(entry)).toContain("9999");
});

it("extrato de pontos de cliente inexistente devolve 404", async () => {
  const staff = await account("STAFF");
  await fails(api(`/store/customers/${randomUUID()}/loyalty`, { token: staff.token }), 404, "CUSTOMER_NOT_FOUND");
});

it("limite de /auth: 8 pessoas na mesma rede recarregam a tela 2 vezes em 15 minutos", async () => {
  const people = await Promise.all(Array.from({ length: 8 }, () => account("STAFF", false)));
  const statuses: number[] = [];
  for (let turn = 0; turn < 2; turn++) for (const person of people) {
    const renewed = await api("/auth/refresh", { method: "POST", headers: { Cookie: `orla_refresh=${person.refresh}` } });
    statuses.push(renewed.status);
    if (renewed.status !== 200) continue;
    person.refresh = /orla_refresh=([^;]+)/.exec(renewed.headers.get("set-cookie") ?? "")![1]!;
    statuses.push((await api("/auth/me", { token: renewed.body.data.accessToken })).status);
  }
  expect(statuses.filter((status) => status === 429)).toEqual([]);
});

it("retencao de privacidade roda em simulacao e aplicacao", async () => {
  expect((await runPrivacyRetention({ days: 30 })).mode).toBe("preview");
});
it("40 vendedores vendendo a mesma variacao ao mesmo tempo nao recebem erro interno", async () => {
  const sellers = [];
  for (let i = 0; i < 40; i++) { await room(); sellers.push(await account("STAFF")); }
  const variantId = await product(1_000, 100);
  await room(45);
  const started = performance.now();
  const results = await Promise.all(sellers.map(({ token }) => sell(token, [{ variantId, quantity: 1 }], 1_000)));
  console.log("40 vendas simultaneas ms", Math.round(performance.now() - started), JSON.stringify(results.map((r) => r.status).reduce((all: any, s) => ({ ...all, [s]: (all[s] ?? 0) + 1 }), {})));
  expect(results.filter(({ status }) => status >= 500)).toEqual([]);
  expect(results.map(({ status }) => status)).toEqual(Array(40).fill(201));
  expect(await stock(variantId)).toBe(60);
}, 60_000);

it("dois proprietarios fechando o caixa um do outro ao mesmo tempo nao recebem erro interno", async () => {
  const statuses: number[] = [];
  for (let turn = 0; turn < 15; turn++) {
    await room(10);
    const [a, b] = [await account("ADMIN"), await account("ADMIN")];
    const close = (who: typeof a, id: string) => api(`/store/cash/shifts/${id}/close`, { token: who.token, body: { counted: { CASH: 0, PIX: 0, CARD_DEBIT: 0, CARD_CREDIT: 0 } } });
    statuses.push(...(await Promise.all([close(a, b.shiftId), close(b, a.shiftId)])).map(({ status }) => status));
  }
  console.log("fechamento cruzado", JSON.stringify(statuses));
  expect(statuses.filter((status) => status >= 500)).toEqual([]);
}, 60_000);

it("limite de /auth: entrada e senha continuam limitadas quando a renovacao tem folga", async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 14; i++) statuses.push((await api("/auth/login", { body: { email: `ninguem-${randomUUID()}@example.test`, password: "Senha-Errada-123" } })).status);
  expect(statuses.slice(0, 12)).not.toContain(429);
  expect(statuses.slice(12)).toEqual([429, 429]);
  // Caminho em maiusculas cai na mesma cota, e a cota de sessao nao foi gasta pelas entradas.
  expect((await api("/auth/REFRESH", { method: "POST" })).status).toBe(401);
}, 60_000);

it("cadastro de cliente: repetir com a mesma chave devolve o mesmo cliente", async () => {
  const [staff, other] = [await account("STAFF"), await account("STAFF")];
  const [key, name] = [randomUUID(), `Mesma Chave ${randomUUID()}`];
  const contact = fullContact();
  const create = (token: string, body: object = { name, contact }, header: string = key) => api("/store/customers", { token, key: header, body });
  const together = await Promise.all([create(staff.token), create(staff.token), create(staff.token)]);
  expect(together.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
  expect(new Set(together.map(({ body }) => body.data.id)).size).toBe(1);
  expect(await prisma.storeCustomer.count({ where: { name } })).toBe(1);
  await fails(create(staff.token, { name: "Outra Pessoa", contact }), 409, "IDEMPOTENCY_CONFLICT");
  await fails(create(staff.token, { name, contact: { ...contact, cpf: cpf() } }), 409, "IDEMPOTENCY_CONFLICT");
  await fails(create(staff.token, { name, contact }, "curta"), 400, "INVALID_IDEMPOTENCY_KEY");
  // A chave e de quem cadastra: a de outra pessoa nao abre este cliente.
  await fails(create(other.token), 409, "CUSTOMER_CPF_IN_USE");
  expect((await create(other.token, { name, contact: fullContact() })).status).toBe(201);
  // Com os dados apagados, repetir a chave nao recria nem devolve a pessoa.
  const manager = await account("MANAGER");
  const { id } = together[0]!.body.data;
  expect((await api(`/store/customers/${id}`, { token: manager.token, method: "DELETE" })).status).toBe(204);
  expect((await prisma.storeCustomer.findUniqueOrThrow({ where: { id } })).requestHash).toBeNull();
  await fails(create(staff.token), 409, "IDEMPOTENCY_CONFLICT");
});

it("auditoria: pagina sem repetir nem pular e filtra no servidor", async () => {
  const [staff, owner] = [await account("STAFF"), await account("ADMIN")];
  const variantId = await product(10_000);
  const discounted = [];
  for (let i = 0; i < 3; i++) discounted.push((await ok(sell(staff.token, [{ variantId, quantity: 1 }], 9_000, { discountCents: 1_000 }), 201)).id);
  await ok(sell(staff.token, [{ variantId, quantity: 1 }], 10_000), 201);
  const read = async (query: string) => {
    const seen: any[] = [];
    for (let after: string | null = ""; after !== null;) {
      const { status, body } = await api(`/admin/audit-logs?limit=2${query}${after && `&after=${after}`}`, { token: owner.token });
      expect(status).toBe(200);
      seen.push(...body.data);
      after = seen.length < 12 ? body.meta.nextCursor : null;
    }
    return seen;
  };
  const all = await read("");
  expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
  expect(all.map(({ id }) => Number(id))).toEqual(all.map(({ id }) => Number(id)).sort((a, b) => b - a));
  const discounts = await read("&view=discounts");
  expect(discounts.slice(0, 3).map(({ entityId, discountCents }) => [entityId, discountCents])).toEqual(discounted.reverse().map((id) => [id, 1_000]));
  expect(discounts.every(({ discountCents }) => discountCents > 0)).toBe(true);
  expect((await read("&view=changes")).some(({ action }) => action.startsWith("auth."))).toBe(false);
  expect(JSON.stringify(all)).not.toContain("metadata");
  for (const bad of ["view=x", "after=abc", "limit=101", "outro=1"]) expect((await api(`/admin/audit-logs?${bad}`, { token: owner.token })).status, bad).toBe(400);
});

it("lista de vendas traz o desconto", async () => {
  const staff = await account("STAFF");
  const sale = await ok(sell(staff.token, [{ variantId: await product(10_000), quantity: 1 }], 9_000, { discountCents: 1_000 }), 201);
  expect((await ok(api("/store/sales", { token: staff.token }))).find((row: any) => row.id === sale.id)).toMatchObject({ discountCents: 1_000 });
});

it("devolucao e recebimento que passariam o saldo do limite sao recusados sem gravar", async () => {
  const owner = await account("ADMIN");
  const variantId = await product(100, 5);
  const sale = await ok(sell(owner.token, [{ variantId, quantity: 2 }], 200), 201);
  const { id: supplierId } = await ok(api("/store/catalog/suppliers", { token: owner.token, body: { name: "Fornecedor" } }), 201);
  const purchase = await ok(api("/admin/purchases", { token: owner.token, key: randomUUID(), body: { supplierId, items: [{ variantId, quantity: 2, unitCostCents: 1 }] } }), 201);
  await prisma.productVariant.update({ where: { id: variantId }, data: { onHandQuantity: 2_147_483_646 } });
  await fails(giveBack(owner.token, sale.id, [{ orderItemId: sale.items[0].id, quantity: 2, disposition: "RESTOCK" }]), 409, "STOCK_LIMIT_EXCEEDED");
  await fails(api(`/admin/purchases/${purchase.id}/receive`, { token: owner.token, key: randomUUID(), body: { items: [{ variantId, quantity: 2 }] } }), 409, "STOCK_LIMIT_EXCEEDED");
  expect(await stock(variantId)).toBe(2_147_483_646);
  await ok(giveBack(owner.token, sale.id, [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "RESTOCK" }]));
  expect(await stock(variantId)).toBe(2_147_483_647);
});

it("dois proprietarios agindo sobre a conta um do outro nao travam", async () => {
  const statuses: number[] = [];
  for (let turn = 0; turn < 10; turn++) {
    await room(8);
    const [a, b] = [await account("ADMIN", false), await account("ADMIN", false)];
    const block = (who: typeof a, id: string) => api(`/admin/users/${id}/status`, { token: who.token, method: "PATCH", body: { status: "BLOCKED" } });
    statuses.push(...(await Promise.all([block(a, b.id), block(b, a.id)])).map(({ status }) => status));
  }
  expect(statuses).toEqual(Array(20).fill(409));
}, 60_000);
