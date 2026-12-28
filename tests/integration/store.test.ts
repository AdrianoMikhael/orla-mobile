import { randomInt, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { UserRole } from "@prisma/client";
import { generate } from "otplib";
import { io } from "socket.io-client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { emailGateway, paymentGateway } from "../../src/integrations/gateways.js";
import { runIntegrationWorker } from "../../src/integrations/integration.worker.js";
import { prisma } from "../../src/lib/prisma.js";
import { enrollAdminAuthenticator, recoverAdminAuthenticator } from "../../src/modules/auth/auth.mfa.js";
import { startSession } from "../../src/modules/auth/auth.sessions.js";
import { hashPassword } from "../../src/modules/auth/auth.shared.js";
import { attachChatSocket } from "../../src/modules/chat/chat.socket.js";

const password = "Interna-Somente-Teste-42!";
const passwordHash = hashPassword(password);
let server: Server;
let chat: ReturnType<typeof attachChatSocket>;
let origin: string;

beforeEach(async () => {
  server = createServer(createApp());
  chat = attachChatSocket(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Endereco de teste indisponivel.");
  origin = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => { await chat.close(); });
afterAll(() => prisma.$disconnect());

type Result<T> = { status: number; headers: Headers; body?: { data?: T; error?: { code: string }; meta?: { nextCursor: string | null } } };
async function api<T = unknown>(path: string, options: { method?: string; token?: string; body?: object; key?: string; cookie?: string } = {}): Promise<Result<T>> {
  const headers = new Headers();
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
  if (options.key) headers.set("Idempotency-Key", options.key);
  if (options.cookie) headers.set("Cookie", options.cookie);
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`${origin}/api/v1${path}`, {
    method: options.method ?? "GET", headers, body: JSON.stringify(options.body), signal: AbortSignal.timeout(10_000),
  });
  const raw = await response.text();
  return { status: response.status, headers: response.headers, body: raw ? JSON.parse(raw) : undefined };
}

function data<T>(result: Result<T>, status = 200) {
  expect(result.status, JSON.stringify(result.body)).toBe(status);
  if (result.body?.data === undefined) throw new Error("Resposta sem data.");
  return result.body.data;
}

async function account(role: UserRole) {
  const user = await prisma.user.create({
    data: { name: "Equipe Teste", email: `team-${randomUUID()}@example.test`, passwordHash: await passwordHash, role,
      status: "ACTIVE", emailVerifiedAt: new Date() },
  });
  if (role === "ADMIN") {
    const { secret } = await enrollAdminAuthenticator(user.email);
    const result = await api<{ accessToken: string }>("/auth/login", {
      method: "POST", body: { email: user.email, password, otp: await generate({ secret }) },
    });
    const token = data(result).accessToken;
    data(await api("/store/cash/shifts", { token, method: "POST", body: { openingCashCents: 0 } }));
    return { ...user, token, cookie: "" };
  }
  const session = await prisma.$transaction((tx) => startSession(tx, { role, userId: user.id }));
  if (role !== "CUSTOMER") {
    data(await api("/store/cash/shifts", { token: session.accessToken, method: "POST", body: { openingCashCents: 0 } }));
  }
  return { ...user, token: session.accessToken, cookie: `orla_refresh=${session.refreshToken}` };
}

type Variant = { id: string; sku: string; priceCents: number };
async function product(tracking: "QUANTITY" | "SERIALIZED", quantity: number) {
  const slug = `teste-${randomUUID()}`;
  const created = await prisma.product.create({
    data: {
      slug, name: `Balcao ${slug}`, brand: "Equipe", category: { create: { slug, name: "Teste" } },
      variants: { create: {
        name: "Azul", sku: slug.toUpperCase(), priceCents: tracking === "SERIALIZED" ? 2_300 : 500,
        costCents: 200, onHandQuantity: quantity, tracking, identifierKind: tracking === "SERIALIZED" ? "IMEI" : "SERIAL",
      } },
    }, include: { variants: true },
  });
  return created.variants[0]!;
}

function imei() {
  const base = `35${String(randomInt(1_000_000_000_000)).padStart(12, "0")}`;
  const sum = [...base].reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 === 0 ? 1 : 2);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return base + (10 - sum % 10) % 10;
}

async function addUnits(token: string, variantId: string, identifiers: string[]) {
  data(await api("/admin/inventory/adjustments", {
    token, method: "POST", body: { variantId, quantity: identifiers.length, identifiers, reason: "Recebimento de teste" },
  }), 201);
}

function scan(token: string, identifier: string) {
  return api<{ unitId: string; status: string; identifier: string; item: Variant }>("/store/items/scan", {
    token, method: "POST", body: { identifier, kind: "IMEI" },
  });
}

type Sale = { id: string; number: string; totalCents: number; sellerId: string; status: string; items: object[]; payment: { status: string } };
function sell(token: string, items: Array<{ variantId: string; quantity: number; unitIds?: string[] }>, total: number, key = randomUUID()) {
  return api<Sale>("/store/sales", { token, method: "POST", key,
    body: { items, method: "PIX", paymentReference: `PIX-${key}`, expectedTotalCents: total, paymentReceived: true } });
}

describe("operacao exclusiva da equipe", () => {
  it("fecha o cadastro, revoga acesso de cliente legado e convida colaborador com codigo unico", async () => {
    const customer = await account("CUSTOMER");
    const owner = await account("ADMIN");
    const manager = await account("MANAGER");
    expect((await api("/auth/register", { method: "POST", body: { email: customer.email } })).status).toBe(404);
    expect((await api("/catalog/products")).status).toBe(401);
    expect((await api("/auth/login", { method: "POST", body: { email: customer.email, password } })).status).toBe(401);
    expect((await api("/auth/refresh", { method: "POST", cookie: customer.cookie })).status).toBe(401);
    for (const path of ["/catalog/products", "/auth/me", "/store/items", "/chat/conversations"]) {
      expect((await api(path, { token: customer.token })).status).toBe(401);
    }
    const socket = io(origin, { path: "/chat", auth: { token: customer.token }, autoConnect: false, reconnection: false });
    try {
      const result = await new Promise<string>((resolve, reject) => {
        socket.once("connect_error", (error) => resolve(error.message));
        socket.once("connect", () => reject(new Error("Cliente legado abriu o chat.")));
        socket.connect();
      });
      expect(result).toBe("unauthorized");
    } finally {
      socket.close();
    }

    const invitation = { name: "Pessoa Convidada", email: `invite-${randomUUID()}@example.test`, role: "STAFF" };
    expect((await api("/store/team/invitations", { token: manager.token, method: "POST", body: invitation })).status).toBe(403);
    const send = vi.spyOn(emailGateway, "send").mockResolvedValue(undefined);
    const response = await api<{ id: string }>("/store/team/invitations", { token: owner.token, method: "POST", body: invitation });
    const invited = data(response, 202);
    expect(response.body).not.toHaveProperty("data.token");
    await runIntegrationWorker();
    const mail = send.mock.calls.find(([message]) => message.to === invitation.email)?.[0];
    const code = mail?.text.match(/[A-Za-z0-9_-]{64}$/)?.[0];
    expect(code).toBeDefined();
    const accept = () => api("/auth/staff/accept-invitation", { method: "POST", body: { token: code, newPassword: password } });
    expect((await accept()).status).toBe(204);
    expect((await accept()).status).toBe(400);
    const login = data(await api<{ accessToken: string }>("/auth/login", { method: "POST", body: { email: invitation.email, password } }));
    expect((await api("/store/items", { token: login.accessToken })).headers.get("cache-control")).toBe("no-store");
    expect((await api("/admin/inventory/adjustments", { token: login.accessToken, method: "POST", body: {} })).status).toBe(403);
    expect((await api(`/admin/users/${invited.id}/status`, { token: owner.token, method: "PATCH", body: { status: "BLOCKED" } })).status).toBe(200);
    expect((await api("/store/items", { token: login.accessToken })).status).toBe(401);
  });

  it("busca e baixa produtos e IMEIs, filtra vendas e concilia o estorno com o estoque", async () => {
    const [owner, cashier, other, manager] = await Promise.all([account("ADMIN"), account("STAFF"), account("STAFF"), account("MANAGER")]);
    const [serialized, quantity] = await Promise.all([product("SERIALIZED", 0), product("QUANTITY", 2)]);
    const identifiers = [imei(), imei()];
    await addUnits(owner.token, serialized.id, identifiers);
    const scanned = await Promise.all(identifiers.map(async (identifier) => {
      const unit = data(await scan(cashier.token, identifier));
      expect(unit.identifier).toBe(`****${identifier.slice(-4)}`);
      expect(unit.item).not.toHaveProperty("costCents");
      return unit.unitId;
    }));
    const items = data(await api<Variant[]>(`/store/items?sku=${quantity.sku}&available=true`, { token: cashier.token }));
    expect(items).toMatchObject([{ sku: quantity.sku, availableQuantity: 2 }]);
    expect(items[0]).not.toHaveProperty("inventoryUnits");
    const lines = [
      { variantId: serialized.id, quantity: 2, unitIds: scanned },
      { variantId: quantity.id, quantity: 1 },
    ];
    const key = randomUUID();
    expect((await sell(cashier.token, lines, 5_099, key)).body?.error?.code).toBe("SALE_PRICE_CHANGED");
    expect(data(await scan(cashier.token, identifiers[0]!)).status).toBe("AVAILABLE");
    const created = data(await sell(cashier.token, lines, 5_100, key), 201);
    expect(data(await sell(cashier.token, [...lines].reverse(), 5_100, key)).id).toBe(created.id);
    expect((await sell(cashier.token, lines, 5_101, key)).body?.error?.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(created).toMatchObject({ totalCents: 5_100, sellerId: cashier.id, status: "DELIVERED", payment: { status: "PAID" } });
    expect(created.items).toHaveLength(3);
    expect(data(await scan(cashier.token, identifiers[0]!)).status).toBe("SOLD");
    expect((await api(`/store/sales/${created.id}`, { token: other.token })).status).toBe(404);
    expect((await api(`/orders/${created.id}`, { token: other.token })).status).toBe(404);
    expect(data(await api<Sale[]>(`/store/sales?sku=${serialized.sku}&number=${created.number}&method=PIX`, { token: cashier.token })))
      .toMatchObject([{ id: created.id }]);

    const refundBody = { reason: "Devolucao integral de teste", refundCompleted: true, itemsReceivedAndSellable: true };
    const refund = (token: string) => api<Sale>(`/store/sales/${created.id}/refund`, { token, method: "POST", body: refundBody });
    expect((await refund(manager.token)).status).toBe(403);
    expect(data(await refund(owner.token)).payment.status).toBe("REFUNDED");
    expect(data(await refund(owner.token)).payment.status).toBe("REFUNDED");
    expect(data(await scan(cashier.token, identifiers[0]!)).status).toBe("AVAILABLE");
    const balance = await prisma.productVariant.findUniqueOrThrow({ where: { id: quantity.id } });
    expect(balance.onHandQuantity).toBe(2);
    const movements = await prisma.stockMovement.findMany({ where: { referenceId: created.id } });
    expect(movements.filter(({ type }) => type === "SALE")).toHaveLength(3);
    expect(movements.filter(({ type }) => type === "RETURN")).toHaveLength(3);
    expect(await prisma.paymentAction.count({ where: { payment: { orderId: created.id } } })).toBe(0);
    const period = new URLSearchParams({
      from: new Date(Date.now() - 60_000).toISOString(), to: new Date(Date.now() + 60_000).toISOString(),
      channel: "COUNTER", method: "PIX",
    });
    expect((await api(`/store/finance/summary?${period}`, { token: cashier.token })).status).toBe(403);
    expect(data(await api(`/store/finance/summary?${period}`, { token: owner.token })))
      .toMatchObject({ receivedCents: "5100", refundedCents: "5100", netCents: "0", historicalRefundsWithoutDate: 0 });
    period.set("kind", "REFUND");
    period.set("number", created.number);
    expect(data(await api(`/store/finance/movements?${period}`, { token: owner.token })))
      .toMatchObject([{ kind: "REFUND", amountCents: 5_100, order: { id: created.id } }]);
  });

  it("mantem uma unica venda em disputas pela ultima quantidade e pela mesma unidade serializada", async () => {
    const [cashier, other, manager] = await Promise.all([account("STAFF"), account("STAFF"), account("MANAGER")]);
    const quantity = await product("QUANTITY", 1);
    const soldByQuantity = await Promise.all([cashier, other].map(({ token }) =>
      sell(token, [{ variantId: quantity.id, quantity: 1 }], quantity.priceCents)));
    expect(soldByQuantity.map(({ status }) => status).sort()).toEqual([201, 409]);
    const serialized = await product("SERIALIZED", 0);
    const identifiers = [imei(), imei()];
    await addUnits(manager.token, serialized.id, identifiers);
    const unitId = data(await scan(cashier.token, identifiers[0]!)).unitId;
    const soldByUnit = await Promise.all([cashier, other].map(({ token }) =>
      sell(token, [{ variantId: serialized.id, quantity: 1, unitIds: [unitId] }], serialized.priceCents)));
    expect(soldByUnit.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(soldByUnit.find(({ status }) => status === 409)?.body?.error?.code).toBe("UNIT_NOT_AVAILABLE");
    expect(data(await scan(cashier.token, identifiers[1]!)).status).toBe("AVAILABLE");
    expect(await prisma.orderItem.count({ where: { unitId } })).toBe(1);
    expect(await prisma.productVariant.findUnique({ where: { id: serialized.id } }))
      .toMatchObject({ onHandQuantity: 1, reservedQuantity: 0 });
  });
});

describe("controles administrativos e caixa", () => {
  it("recupera MFA com um codigo unico e encerra a sessao do autenticador anterior", async () => {
    const user = await prisma.user.create({ data: {
      name: "Teste de recuperacao", email: `mfa-${randomUUID()}@example.test`, passwordHash: await passwordHash,
      role: "ADMIN", status: "ACTIVE", emailVerifiedAt: new Date(),
    } });
    const initial = await enrollAdminAuthenticator(user.email);
    const oldSession = data(await api<{ accessToken: string }>("/auth/login", {
      method: "POST", body: { email: user.email, password, otp: await generate({ secret: initial.secret }) },
    }));
    const recovered = await recoverAdminAuthenticator({ email: user.email, password, proof: initial.recoveryCode });
    expect("secret" in recovered && !!recovered.secret).toBe(true);
    await expect(recoverAdminAuthenticator({ email: user.email, password, proof: initial.recoveryCode })).rejects.toMatchObject({
      code: "INVALID_MFA_RECOVERY",
    });
    expect((await api("/auth/me", { token: oldSession.accessToken })).status).toBe(401);
    const otp = "secret" in recovered && recovered.secret ? await generate({ secret: recovered.secret }) : undefined;
    expect((await api("/auth/login", { method: "POST", body: { email: user.email, password, otp } })).status).toBe(200);
  });

  it("restringe cadastro, audita preco e deduplica a compra ao fornecedor", async () => {
    const [manager, cashier] = await Promise.all([account("MANAGER"), account("STAFF")]);
    const slug = `catalogo-${randomUUID()}`;
    expect((await api("/store/catalog/categories", { token: cashier.token })).status).toBe(403);
    const admin = <T,>(path: string, body: object, method = "POST") => api<T>(`/store/catalog/${path}`, { token: manager.token, method, body });
    const category = data(await admin<{ id: string }>("categories", { name: "Categoria nova", slug }), 201);
    const product = data(await admin<{ id: string }>("products", { name: "Produto novo", brand: "Orla", slug, categoryId: category.id }), 201);
    const variant = data(await admin<Variant>(`products/${product.id}/variants`, {
      name: "Variante nova", sku: slug, tracking: "QUANTITY", priceCents: 700, costCents: 500,
    }), 201);
    await admin(`variants/${variant.id}`, { priceCents: 750 }, "PATCH");
    expect((await prisma.auditLog.findFirstOrThrow({ where: { action: "catalog.variant.update", entityId: variant.id } })).metadata)
      .toEqual({ previousPriceCents: 700, priceCents: 750 });
    const supplier = data(await admin<{ id: string }>("suppliers", {
      name: "Fornecedor novo", contact: { email: "fornecedor@example.test" },
    }), 201);
    expect((await prisma.supplier.findUniqueOrThrow({ where: { id: supplier.id } })).email).toBeNull();
    const key = randomUUID();
    const buy = () => api<{ id: string }>("/admin/purchases", { token: manager.token, method: "POST", key, body: {
      supplierId: supplier.id, items: [{ variantId: variant.id, quantity: 5, unitCostCents: 500 }],
    } });
    const [firstResponse, secondResponse] = await Promise.all([buy(), buy()]);
    const first = data(firstResponse, 201);
    const second = data(secondResponse, 201);
    expect(first.id).toBe(second.id);
    expect(data(await api(`/admin/purchases?supplierId=${supplier.id}&status=ORDERED`, { token: manager.token }))).toMatchObject([first]);
    expect(data(await api(`/admin/purchases/${first.id}/cancel`, { token: manager.token, method: "POST" }))).toMatchObject({ status: "CANCELLED" });
    await admin(`categories/${category.id}`, { active: false }, "PATCH");
    expect(data(await api(`/store/items?sku=${variant.sku}`, { token: cashier.token }))).toEqual([]);
  });

  it("fecha turno com diferenca, concilia a referencia e trata garantia e devolucao parcial", async () => {
    const [cashier, owner, manager] = await Promise.all([account("STAFF"), account("ADMIN"), account("MANAGER")]);
    const variant = await product("QUANTITY", 2);
    const shift = (await prisma.cashShift.findFirstOrThrow({ where: { cashierId: cashier.id, closedAt: null } })).id;
    const key = randomUUID();
    const discrepancy = data(await api<{ id: string }>("/store/cash/discrepancies", {
      method: "POST", token: cashier.token, body: { reference: `PIX-${key}`, method: "PIX", amountCents: 1000 },
    }), 202);
    const resolve = () => api(`/store/cash/discrepancies/${discrepancy.id}/resolve`, {
      token: owner.token, method: "POST", body: { resolution: "RECORDED", verified: true },
    });
    expect((await resolve()).status).toBe(409);
    const sale = data(await sell(cashier.token, [{ variantId: variant.id, quantity: 2 }], 1000, key), 201);
    expect(data(await resolve())).toMatchObject({ resolution: "RECORDED" });
    const orderItem = await prisma.orderItem.findFirstOrThrow({ where: { orderId: sale.id } });
    const warranty = data(await api<{ id: string }>("/store/warranties", {
      token: cashier.token, method: "POST", body: { orderId: sale.id, orderItemId: orderItem.id, reason: "Conferencia de teste" },
    }), 201);
    for (const status of ["AWAITING_RECEIPT", "IN_REVIEW", "COMPLETED"]) {
      expect((await api(`/store/warranties/${warranty.id}/status`, {
        token: manager.token, method: "PATCH", body: { status, resolution: "Teste encerrado pelo gerente" },
      })).status).toBe(200);
    }
    const close = data(await api(`/store/cash/shifts/${shift}/close`, {
      token: cashier.token, method: "POST", body: { counted: { CASH: 0, PIX: 900, CARD_DEBIT: 0, CARD_CREDIT: 0 } },
    }));
    expect(close).toMatchObject({ expected: { PIX: 1000 } });
    expect(data(await api(`/store/cash/shifts/${shift}`, { token: owner.token }))).toMatchObject({ differences: { PIX: -100 } });
    expect((await api(`/store/cash/shifts/${shift}/review`, { token: owner.token, method: "POST" })).status).toBe(200);
    const refundKey = randomUUID();
    const partial = (key: string, disposition: "QUARANTINE" | "RESTOCK") => api<{ refund: { id: string }; sale: Sale }>(`/store/sales/${sale.id}/returns`, {
      token: owner.token, method: "POST", key, body: {
        reason: "Devolucao conferida", refundCompleted: true,
        items: [{ orderItemId: orderItem.id, quantity: 1, disposition }],
      },
    });
    const first = data(await partial(refundKey, "QUARANTINE"));
    expect(first).toMatchObject({ refund: { amountCents: 500 }, sale: { status: "DELIVERED" } });
    expect(data(await partial(refundKey, "QUARANTINE")).refund.id).toBe(first.refund.id);
    expect(data(await partial(randomUUID(), "RESTOCK")).sale.status).toBe("REFUNDED");
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variant.id } })).onHandQuantity).toBe(1);
    expect(await prisma.cashMovement.count({ where: { orderId: sale.id, kind: "REFUND" } })).toBe(2);
    const period = new URLSearchParams({
      from: new Date(Date.now() - 60_000).toISOString(), to: new Date(Date.now() + 60_000).toISOString(),
      kind: "REFUND", number: sale.number, limit: "1",
    });
    const movements = await api<Array<{ id: string }>>(`/store/finance/movements?${period}`, { token: owner.token });
    const page = data(movements);
    expect(page).toMatchObject([{ amountCents: 500 }]);
    const cursor = movements.body?.meta?.nextCursor;
    expect(cursor).toBeTruthy();
    period.set("after", cursor!);
    expect(data(await api<Array<{ id: string }>>(`/store/finance/movements?${period}`, { token: owner.token }))[0]?.id).not.toBe(page[0]?.id);
  });

  it("separa comprador do checkout e recebe pedido de privacidade de cliente sem sessao", async () => {
    const [cashier, manager, owner, customer] = await Promise.all([
      account("STAFF"), account("MANAGER"), account("ADMIN"), account("CUSTOMER"),
    ]);
    const checkout = vi.spyOn(paymentGateway, "createCheckout");
    const variant = await product("QUANTITY", 1);
    const body = {
      items: [{ variantId: variant.id, quantity: 1 }],
      buyer: { name: "Comprador ficticio", email: "comprador-externo@example.test" },
      address: { recipient: "Comprador ficticio", postalCode: "01001000", street: "Rua Teste", number: "10",
        district: "Centro", city: "Sao Paulo", state: "SP" },
    };
    expect((await api("/orders", { token: cashier.token, method: "POST", body, key: randomUUID() })).status).toBe(403);
    const order = data(await api<{ id: string }>("/orders", { token: manager.token, method: "POST", body, key: randomUUID() }), 201);
    expect(checkout.mock.calls[0]?.[0].customer.email).toBe(body.buyer.email);
    expect((await api(`/orders/${order.id}`, { token: cashier.token })).status).toBe(404);
    const request = data(await api<{ id: string }>("/admin/privacy/erasure-requests", {
      method: "POST", token: owner.token, body: { email: customer.email, identityVerified: true },
    }), 202);
    expect(data(await api(`/admin/privacy/erasure-requests/${request.id}/decision`, {
      method: "POST", token: owner.token, body: { decision: "COMPLETE" },
    }))).toMatchObject({ status: "COMPLETED" });

    const counter = await product("QUANTITY", 1);
    const sale = data(await sell(cashier.token, [{ variantId: counter.id, quantity: 1 }], counter.priceCents), 201);
    const staffRequest = data(await api<{ id: string }>("/admin/privacy/erasure-requests", {
      method: "POST", token: owner.token, body: { email: cashier.email, identityVerified: true },
    }), 202);
    const decide = () => api(`/admin/privacy/erasure-requests/${staffRequest.id}/decision`, {
      method: "POST", token: owner.token, body: { decision: "COMPLETE" },
    });
    expect(data(await decide())).toMatchObject({ status: "DEFERRED", reason: "ACTIVE_OPERATIONS" });
    expect((await api(`/admin/users/${cashier.id}/status`, {
      method: "PATCH", token: owner.token, body: { status: "BLOCKED" },
    })).status).toBe(200);
    const shift = await prisma.cashShift.findFirstOrThrow({ where: { cashierId: cashier.id, closedAt: null } });
    expect((await api(`/store/cash/shifts/${shift.id}/close`, { method: "POST", token: owner.token,
      body: { counted: { CASH: 0, PIX: counter.priceCents, CARD_DEBIT: 0, CARD_CREDIT: 0 } },
    })).status).toBe(200);
    expect((await api(`/store/cash/shifts/${shift.id}/review`, { method: "POST", token: owner.token })).status).toBe(200);
    expect(data(await decide())).toMatchObject({ status: "COMPLETED" });
    expect(await prisma.cashMovement.count({ where: { orderId: sale.id, kind: "RECEIPT" } })).toBe(1);
  });
});
