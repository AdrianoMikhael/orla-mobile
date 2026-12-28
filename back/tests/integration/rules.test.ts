// Regras de permissao, dinheiro, estoque e caixa conferidas por requisicao real e pelo banco.
import { randomInt, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { UserRole } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/lib/prisma.js";
import { buyer, fullContact } from "./buyer.js";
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

import { SignJWT } from "jose";
import { env } from "../../src/config/env.js";

describe("acesso", () => {
  it("matriz: cada rota exige o papel esperado", async () => {
    const id = randomUUID();
    const all: [string, string, "STAFF" | "MANAGER" | "ADMIN"][] = [
      ["GET", "/catalog/products", "STAFF"], ["GET", "/catalog/categories", "STAFF"], ["GET", "/catalog/products/x", "STAFF"],
      ["GET", "/orders/mine", "STAFF"], ["GET", `/orders/${id}`, "STAFF"], ["POST", "/orders", "MANAGER"], ["POST", `/orders/${id}/cancel`, "MANAGER"], ["POST", `/orders/${id}/return`, "MANAGER"],
      ["GET", "/chat/conversations", "STAFF"], ["POST", "/chat/conversations", "STAFF"], ["GET", "/chat/support-queue", "MANAGER"], ["POST", `/chat/conversations/${id}/participants`, "MANAGER"],
      ["GET", "/admin/dashboard", "MANAGER"], ["GET", "/admin/audit-logs", "ADMIN"], ["PATCH", `/admin/users/${id}/status`, "ADMIN"], ["GET", `/admin/orders/${id}/shipping-address`, "MANAGER"],
      ["PATCH", `/admin/orders/${id}/status`, "MANAGER"], ["POST", `/admin/orders/${id}/cancel`, "MANAGER"], ["POST", `/admin/orders/${id}/return/receive`, "MANAGER"], ["POST", `/admin/orders/${id}/request-delivery`, "MANAGER"],
      ["GET", "/admin/integration-jobs", "MANAGER"], ["GET", "/admin/webhooks", "MANAGER"], ["GET", `/admin/webhooks/${id}`, "MANAGER"], ["POST", `/admin/webhooks/${id}/retry`, "ADMIN"],
      ["GET", "/admin/privacy/erasure-requests", "ADMIN"], ["POST", "/admin/privacy/erasure-requests", "ADMIN"], ["POST", `/admin/privacy/erasure-requests/${id}/decision`, "ADMIN"],
      ["GET", "/admin/inventory", "STAFF"], ["GET", `/admin/inventory/variants/${id}/units`, "STAFF"], ["POST", "/admin/inventory/adjustments", "MANAGER"], ["POST", "/admin/inventory/dispositions", "MANAGER"], ["POST", "/admin/inventory/counts", "MANAGER"],
      ["GET", "/admin/purchases", "MANAGER"], ["POST", "/admin/purchases", "MANAGER"], ["GET", "/admin/purchases/suppliers", "MANAGER"], ["GET", `/admin/purchases/suppliers/${id}/contact`, "MANAGER"], ["GET", `/admin/purchases/${id}`, "MANAGER"],
      ["POST", `/admin/purchases/${id}/cancel`, "MANAGER"], ["POST", `/admin/purchases/${id}/receive`, "MANAGER"], ["POST", `/admin/purchases/${id}/returns`, "MANAGER"],
      ["GET", "/store/items", "STAFF"], ["POST", "/store/items/scan", "STAFF"], ["GET", "/store/sales", "STAFF"], ["POST", "/store/sales", "STAFF"], ["GET", `/store/sales/${id}`, "STAFF"], ["POST", `/store/sales/${id}/refund`, "ADMIN"], ["POST", `/store/sales/${id}/returns`, "ADMIN"],
      ["GET", "/store/invoices", "STAFF"], ["GET", `/store/invoices/${id}`, "STAFF"], ["POST", `/store/sales/${id}/invoice`, "STAFF"], ["POST", `/store/invoices/${id}/cancel`, "ADMIN"], ["POST", `/store/invoices/${id}/fiscal/authorize`, "MANAGER"],
      ["GET", "/store/fiscal", "STAFF"], ["GET", "/store/profile", "STAFF"], ["PUT", "/store/profile", "ADMIN"], ["GET", "/admin/inventory/movements", "MANAGER"],
      ["GET", "/store/finance/summary", "ADMIN"], ["GET", "/store/finance/movements", "ADMIN"], ["GET", "/store/team", "ADMIN"], ["POST", "/store/team/invitations", "ADMIN"],
      ...["categories", "products", "suppliers"].flatMap((name): typeof all => [["GET", `/store/catalog/${name}`, "MANAGER"], ["POST", `/store/catalog/${name}`, "MANAGER"], ["PATCH", `/store/catalog/${name}/${id}`, "MANAGER"]]),
      ["GET", "/store/catalog/variants", "MANAGER"], ["POST", `/store/catalog/products/${id}/variants`, "MANAGER"], ["PATCH", `/store/catalog/variants/${id}`, "MANAGER"],
      ["GET", "/store/cash/shifts", "STAFF"], ["POST", "/store/cash/shifts", "STAFF"], ["GET", `/store/cash/shifts/${id}`, "STAFF"], ["POST", `/store/cash/shifts/${id}/close`, "STAFF"], ["POST", `/store/cash/shifts/${id}/review`, "ADMIN"],
      ["POST", "/store/cash/discrepancies", "STAFF"], ["POST", `/store/cash/discrepancies/${id}/resolve`, "ADMIN"],
      ["GET", "/store/warranties", "STAFF"], ["POST", "/store/warranties", "STAFF"], ["PATCH", `/store/warranties/${id}/status`, "MANAGER"],
      ["POST", "/store/customers", "STAFF"], ["POST", "/store/customers/search", "STAFF"], ["GET", `/store/customers/${id}`, "STAFF"], ["PATCH", `/store/customers/${id}`, "STAFF"], ["DELETE", `/store/customers/${id}`, "MANAGER"], ["GET", `/store/customers/${id}/contact`, "STAFF"], ["GET", `/store/customers/${id}/loyalty`, "STAFF"],
    ];
    const rank = { STAFF: 1, MANAGER: 2, ADMIN: 3 };
    const people = { STAFF: await account("STAFF"), MANAGER: await account("MANAGER"), ADMIN: await account("ADMIN"), CUSTOMER: await account("CUSTOMER") };
    const wrong: string[] = [];
    for (const [method, path, need] of all) {
      await room(6);
      const call = async (token?: string) => (await api(path, { method, token, ...(method !== "GET" && { body: {} }) })).status;
      if (await call() !== 401) wrong.push(`sem token ${method} ${path}`);
      if (await call(people.CUSTOMER.token) !== 401) wrong.push(`CUSTOMER ${method} ${path}`);
      for (const role of ["STAFF", "MANAGER", "ADMIN"] as const) {
        const status = await call(people[role].token);
        if ((status === 403) !== (rank[role] < rank[need]) || status === 401) wrong.push(`${role} ${method} ${path} ${status}`);
      }
    }
    for (const path of ["/privacy/consents", "/privacy/erasure-requests"]) for (const role of ["STAFF", "ADMIN"] as const) {
      if ((await api(path, { token: people[role].token })).status !== 403) wrong.push(`${role} ${path}`);
    }
    console.log("rotas na matriz:", all.length);
    expect(wrong).toEqual([]);
  }, 60_000);

  it("vendedor B nao alcanca nada do vendedor A, e campo extra e recusado", async () => {
    const [a, b, manager] = [await account("STAFF"), await account("STAFF"), await account("MANAGER")];
    const variantId = await product(1_000);
    const sale = await ok(sell(a.token, [{ variantId, quantity: 1 }], 1_000), 201);
    const claim = { orderId: sale.id, orderItemId: sale.items[0].id, reason: "Garantia" };
    const counted = { counted: { CASH: 1_000, PIX: 0, CARD_DEBIT: 0, CARD_CREDIT: 0 } };
    await fails(api(`/store/sales/${sale.id}`, { token: b.token }), 404);
    await fails(api(`/orders/${sale.id}`, { token: b.token }), 404);
    await fails(api(`/store/sales?sellerId=${a.id}`, { token: b.token }), 403);
    expect(await ok(api("/store/sales", { token: b.token }))).toEqual([]);
    await fails(api("/store/warranties", { token: b.token, body: claim }), 404);
    const warranty = await ok(api("/store/warranties", { token: a.token, body: claim }), 201);
    expect(await ok(api(`/store/warranties?orderId=${sale.id}`, { token: b.token }))).toEqual([]);
    await fails(api(`/store/warranties/${warranty.id}/status`, { token: b.token, method: "PATCH", body: { status: "CANCELLED", resolution: "Tentativa" } }), 403);
    for (const other of [b, manager]) {
      await fails(api(`/store/cash/shifts/${a.shiftId}`, { token: other.token }), 404);
      await fails(api(`/store/cash/shifts/${a.shiftId}/close`, { token: other.token, body: counted }), 404);
    }
    expect((await ok(api("/store/cash/shifts", { token: b.token }))).map((s: any) => s.id)).toEqual([b.shiftId]);
    await fails(api("/chat/conversations", { token: b.token, body: { title: "Conversa", orderId: sale.id } }), 404);
    const conversation = await ok(api("/chat/conversations", { token: a.token, body: { title: "Conversa" } }), 201);
    await fails(api(`/chat/conversations/${conversation.id}/messages`, { token: b.token }), 403);
    await fails(api(`/chat/conversations/${conversation.id}/messages`, { token: b.token, body: { body: "oi" } }), 403);
    for (const extra of [{ userId: b.id }, { totalCents: 1 }, { status: "REFUNDED" }, { shiftId: a.shiftId }]) await fails(sell(b.token, [{ variantId, quantity: 1 }], 1_000, extra), 400);
    await fails(sell(b.token, [{ variantId, quantity: 1, unitPriceCents: 1 }], 1), 400);
    await fails(api("/store/customers", { token: b.token, body: { name: "Nome", contact: fullContact(), points: 999 } }), 400);
    await fails(api("/store/cash/shifts", { token: b.token, body: { openingCashCents: 0, cashierId: a.id } }), 400);
    expect((await prisma.cashShift.findUniqueOrThrow({ where: { id: a.shiftId } })).closedAt).toBeNull();
  });
});

describe("autenticacao", () => {
  it("recusa token adulterado, expirado, sem assinatura e de sessao bloqueada", async () => {
    const [staff, owner] = [await account("STAFF"), await account("ADMIN")];
    const [head, payload, signature] = staff.token.split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const sign = (role: string, exp: number, secret = env.JWT_ACCESS_SECRET) => new SignJWT({ role, sid: claims.sid }).setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(claims.sub).setIssuer("orla-api").setAudience("orla-frontend").setIssuedAt().setExpirationTime(exp).sign(new TextEncoder().encode(secret));
    const now = Math.floor(Date.now() / 1000);
    const tokens = [`${head}.${encode({ ...claims, role: "ADMIN" })}.${signature}`, `${encode({ alg: "none", typ: "JWT" })}.${payload}.`, await sign("STAFF", now - 5),
      await sign("ADMIN", now + 500), await sign("STAFF", now + 500, "x".repeat(40)), await sign("STAFF", now + 500, env.JWT_REFRESH_SECRET), "abc", "", `${staff.token}x`];
    for (const token of tokens) expect((await api("/store/sales", { headers: { Authorization: `Bearer ${token}` } })).status, token.slice(0, 20)).toBe(401);
    expect((await api("/store/sales", { headers: { Authorization: `Basic ${staff.token}` } })).status).toBe(401);
    expect((await api("/store/sales", { token: await sign("STAFF", now + 500) })).status).toBe(200);
    await ok(api(`/admin/users/${staff.id}/status`, { token: owner.token, method: "PATCH", body: { status: "BLOCKED" } }));
    expect((await api("/store/sales", { token: staff.token })).status).toBe(401);
    expect((await api("/auth/refresh", { method: "POST", headers: { Cookie: `orla_refresh=${staff.refresh}` } })).status).toBe(401);
  });

  it("rotaciona o refresh, derruba a sessao no reuso e confere a origem", async () => {
    const staff = await account("STAFF");
    const refresh = (value: string, headers: Record<string, string> = {}) => api("/auth/refresh", { method: "POST", headers: { Cookie: `orla_refresh=${value}`, ...headers } });
    for (const path of ["/auth/refresh", "/auth/logout", "/auth/login"]) {
      await fails(api(path, { method: "POST", body: {}, headers: { Origin: "https://mal.example", Cookie: `orla_refresh=${staff.refresh}` } }), 403, "ORIGIN_NOT_ALLOWED");
      await fails(api(path, { method: "POST", body: {}, headers: { "Sec-Fetch-Site": "cross-site", Cookie: `orla_refresh=${staff.refresh}` } }), 403, "SESSION_ORIGIN_REQUIRED");
    }
    const first = await refresh(staff.refresh);
    expect(first.status).toBe(200);
    expect(first.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax/);
    const next = /orla_refresh=([^;]+)/.exec(first.headers.get("set-cookie")!)![1]!;
    expect((await refresh(staff.refresh)).status).toBe(401);
    expect((await refresh(next)).status).toBe(401);
    expect((await api("/store/sales", { token: first.body.data.accessToken })).status).toBe(401);
  });
});

describe("dinheiro e idempotencia", () => {
  it("limites do desconto", async () => {
    const staff = await account("STAFF");
    const variantId = await product(1_000);
    const items = [{ variantId, quantity: 1 }];
    for (const discountCents of [-1, 1.5, "100", null, 2_147_483_648]) await fails(sell(staff.token, items, 1_000, { discountCents }), 400, "VALIDATION_ERROR");
    for (const discountCents of [1_000, 1_001, 2_147_483_647]) await fails(sell(staff.token, items, 1, { discountCents }), 409, "DISCOUNT_TOO_HIGH");
    expect(await ok(sell(staff.token, items, 1_000, { discountCents: 0 }), 201)).toMatchObject({ discountCents: 0, totalCents: 1_000 });
    expect(await ok(sell(staff.token, items, 1, { discountCents: 999 }), 201)).toMatchObject({ discountCents: 999, totalCents: 1 });
    expect(await stock(variantId)).toBe(8);
  });

  it("devolucoes em ordens aleatorias somam exatamente o pago, com pontos, estoque, caixa e financeiro coerentes", async () => {
    const owner = await account("ADMIN");
    const from = new Date(Date.now() - 60_000).toISOString();
    let received = 0;
    for (let round = 0; round < 12; round++) {
      await room(40);
      const customer = await newCustomer(owner.token);
      const prices = [randomInt(1, 5_000), randomInt(1, 90_000)];
      const quantities = [randomInt(1, 4), randomInt(1, 4)];
      const variants = await Promise.all(prices.map((price) => product(price)));
      const subtotal = prices.reduce((sum, price, i) => sum + price * quantities[i]!, 0);
      const discountCents = round % 4 === 0 ? subtotal - 1 : randomInt(0, subtotal);
      const total = subtotal - discountCents;
      received += total;
      const sale = await ok(sell(owner.token, variants.map((variantId, i) => ({ variantId, quantity: quantities[i] })), total, { discountCents, customerId: customer.id }), 201);
      expect(sale.loyaltyPoints).toBe(Math.floor(total / 1_000));
      const pieces = sale.items.flatMap((item: any) => Array.from({ length: item.quantity }, () => item.id)).sort(() => Math.random() - 0.5);
      let back = 0;
      for (const orderItemId of pieces) {
        const { refund, sale: after } = await ok(giveBack(owner.token, sale.id, [{ orderItemId, quantity: 1, disposition: "RESTOCK" }]));
        expect(refund.amountCents).toBeGreaterThanOrEqual(0);
        back += refund.amountCents;
        expect(after.loyaltyPoints).toBe(Math.floor((total - back) / 1_000));
        if (after.status !== "REFUNDED") await fails(fullRefund(owner.token, sale.id), 409, "PARTIAL_REFUND_EXISTS");
      }
      expect(back).toBe(total);
      expect(await Promise.all(variants.map(stock))).toEqual([10, 10]);
      expect((await ok(api(`/store/customers/${customer.id}`, { token: owner.token }))).points).toBe(0);
      await fails(giveBack(owner.token, sale.id, [{ orderItemId: pieces[0], quantity: 1, disposition: "RESTOCK" }]), 409, "SALE_CANNOT_REFUND");
    }
    const { expected } = await ok(api(`/store/cash/shifts/${owner.shiftId}`, { token: owner.token }));
    expect(expected.CASH).toBe(0);
    const summary = await ok(api(`/store/finance/summary?from=${from}&to=${new Date(Date.now() + 60_000).toISOString()}`, { token: owner.token }));
    expect(Number(summary.receivedCents)).toBeGreaterThanOrEqual(received);
    let sum = 0, after = "";
    do {
      const { body } = await api(`/store/finance/movements?kind=REFUND&limit=50&from=${from}&to=${new Date(Date.now() + 60_000).toISOString()}${after && `&after=${after}`}`, { token: owner.token });
      sum += body.data.reduce((t: number, m: any) => t + m.amountCents, 0); after = body.meta.nextCursor ?? "";
    } while (after);
    expect(String(sum)).toBe(summary.refundedCents);
  }, 60_000);

  it("quantidade acima da vendida, item de outra venda e quarentena", async () => {
    const owner = await account("ADMIN");
    const variantId = await product(1_000);
    const [one, two] = [await ok(sell(owner.token, [{ variantId, quantity: 2 }], 2_000), 201), await ok(sell(owner.token, [{ variantId, quantity: 1 }], 1_000), 201)];
    const line = (id: string, quantity: number, disposition = "RESTOCK") => [{ orderItemId: id, quantity, disposition }];
    await fails(giveBack(owner.token, one.id, line(one.items[0].id, 3)), 409, "RETURN_EXCEEDS_SALE");
    await fails(giveBack(owner.token, one.id, line(two.items[0].id, 1)), 409, "RETURN_EXCEEDS_SALE");
    await ok(giveBack(owner.token, one.id, line(one.items[0].id, 1, "QUARANTINE")));
    expect(await stock(variantId)).toBe(7);
    await fails(giveBack(owner.token, one.id, line(one.items[0].id, 2)), 409, "RETURN_EXCEEDS_SALE");
  });

  it("chave: repetida, com corpo diferente, de outro usuario e simultanea", async () => {
    const [a, b, owner] = [await account("STAFF"), await account("STAFF"), await account("ADMIN")];
    const variantId = await product(1_000, 20);
    const items = [{ variantId, quantity: 1 }];
    const key = randomUUID();
    const first = await ok(sell(a.token, items, 1_000, {}, key), 201);
    expect((await ok(sell(a.token, items, 1_000, {}, key))).id).toBe(first.id);
    await fails(sell(a.token, [{ variantId, quantity: 2 }], 2_000, {}, key), 409, "IDEMPOTENCY_CONFLICT");
    expect((await ok(sell(b.token, items, 1_000, {}, key), 201)).id).not.toBe(first.id);
    const same = randomUUID();
    const burst = await Promise.all(Array.from({ length: 6 }, () => sell(a.token, items, 1_000, {}, same)));
    expect(burst.map(({ status }) => status).sort()).toEqual([200, 200, 200, 200, 200, 201]);
    expect(await stock(variantId)).toBe(17);
    const sale = await ok(sell(owner.token, [{ variantId, quantity: 3 }], 3_000), 201);
    const line = [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "RESTOCK" }];
    const back = randomUUID();
    const results = await Promise.all(Array.from({ length: 5 }, () => giveBack(owner.token, sale.id, line, back)));
    expect(new Set(results.map(({ body }) => body.data.refund.id)).size).toBe(1);
    await fails(giveBack(owner.token, sale.id, [{ ...line[0]!, quantity: 2 }], back), 409, "IDEMPOTENCY_CONFLICT");
    const many = await Promise.all(Array.from({ length: 5 }, () => giveBack(owner.token, sale.id, line)));
    expect(many.map(({ status }) => status).sort()).toEqual([200, 200, 409, 409, 409]);
    expect(await stock(variantId)).toBe(17);
  });
});

describe("concorrencia", () => {
  it("ultima unidade, mesmo IMEI e mesma referencia de PIX", async () => {
    const sellers = await Promise.all(Array.from({ length: 6 }, () => account("STAFF")));
    const manager = await account("MANAGER");
    const variantId = await product(1_000, 1);
    const last = await Promise.all(sellers.map(({ token }) => sell(token, [{ variantId, quantity: 1 }], 1_000)));
    expect(last.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    expect(await stock(variantId)).toBe(0);
    const serial = await product(2_000, 0, "SERIALIZED");
    const [unit] = await units(manager.token, serial, 2);
    const same = await Promise.all(sellers.map(({ token }) => sell(token, [{ variantId: serial, quantity: 1, unitIds: [unit] }], 2_000)));
    expect(same.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    expect(await stock(serial)).toBe(1);
    const other = await product(500, 10);
    const pix = await Promise.all(sellers.map(({ token }) => sell(token, [{ variantId: other, quantity: 1 }], 500, { method: "PIX", paymentReference: "PIX-MESMA-1" })));
    expect(pix.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    const number = imei();
    const twins = await Promise.all([1, 2, 3].map(() => api("/admin/inventory/adjustments", { token: manager.token, body: { variantId: serial, quantity: 1, identifiers: [number], reason: "Entrada" } })));
    expect(twins.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
  });

  it("turnos, telefone repetido, fechar caixa e remover cliente durante vendas", async () => {
    const [staff, manager] = [await account("STAFF", false), await account("MANAGER")];
    const opened = await Promise.all([1, 2, 3, 4].map(() => api("/store/cash/shifts", { token: staff.token, body: { openingCashCents: 0 } })));
    expect(new Set(opened.map(({ body }) => body.data.id)).size).toBe(1);
    await fails(api("/store/cash/shifts", { token: staff.token, body: { openingCashCents: 5 } }), 409, "CASH_SHIFT_ALREADY_OPEN");
    const number = phone();
    const twins = await Promise.all([1, 2, 3, 4].map(() => api("/store/customers", { token: staff.token, body: { name: "Mesmo Fone", contact: fullContact({ phone: number }) } })));
    expect(twins.map(({ status }) => status).sort()).toEqual([201, 409, 409, 409]);
    const variantId = await product(1_000, 100);
    const customer = twins.find(({ status }) => status === 201)!.body.data;
    const [removed, ...sales] = await Promise.all([api(`/store/customers/${customer.id}`, { token: manager.token, method: "DELETE" }),
      ...Array.from({ length: 6 }, () => sell(staff.token, [{ variantId, quantity: 1 }], 1_000, { customerId: customer.id }))]);
    expect(removed!.status).toBe(204);
    expect(sales.every(({ status }) => status === 201 || status === 404)).toBe(true);
    expect(await prisma.order.count({ where: { customerId: customer.id } })).toBe(sales.filter(({ status }) => status === 201).length);
    const shiftId = opened[0]!.body.data.id;
    const [closed, ...late] = await Promise.all([api(`/store/cash/shifts/${shiftId}/close`, { token: staff.token, body: { counted: { CASH: 0, PIX: 0, CARD_DEBIT: 0, CARD_CREDIT: 0 } } }),
      ...Array.from({ length: 6 }, () => sell(staff.token, [{ variantId, quantity: 1 }], 1_000))]);
    expect(closed!.status).toBe(200);
    expect(late.every(({ status }) => status === 201 || status === 409)).toBe(true);
    const cash = await prisma.cashMovement.aggregate({ where: { shiftId }, _sum: { amountCents: true } });
    expect((closed!.body.data.expected as any).CASH).toBe(cash._sum.amountCents);
    expect(await stock(variantId)).toBe(100 - await prisma.order.count({ where: { userId: staff.id } }));
  });
});

describe("compras, contagem, garantia e caixa", () => {
  it("recebimento parcial, excedente, cancelamento e devolucao ao fornecedor", async () => {
    const manager = await account("MANAGER");
    const variantId = await product(1_000, 0);
    const supplier = await ok(api("/store/catalog/suppliers", { token: manager.token, body: { name: "Fornecedor" } }), 201);
    const buy = () => ok(api("/admin/purchases", { token: manager.token, key: randomUUID(), body: { supplierId: supplier.id, items: [{ variantId, quantity: 5, unitCostCents: 700 }] } }), 201);
    const purchase = await buy();
    const receive = (quantity: number, key: string = randomUUID(), id = purchase.id) => api(`/admin/purchases/${id}/receive`, { token: manager.token, key, body: { items: [{ variantId, quantity }] } });
    await fails(receive(6), 409, "RECEIPT_EXCEEDS_PURCHASE");
    const key = randomUUID();
    expect((await ok(receive(2, key))).status).toBe("PARTIALLY_RECEIVED");
    await ok(receive(2, key));
    await fails(receive(3, key), 409, "IDEMPOTENCY_CONFLICT");
    expect(await stock(variantId)).toBe(2);
    await fails(api(`/admin/purchases/${purchase.id}/cancel`, { token: manager.token, method: "POST" }), 409, "PURCHASE_CANNOT_CANCEL");
    await fails(receive(4), 409, "RECEIPT_EXCEEDS_PURCHASE");
    const race = await Promise.all([receive(3), receive(3)]);
    expect(race.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await stock(variantId)).toBe(5);
    const giveSupplier = (quantity: number) => api(`/admin/purchases/${purchase.id}/returns`, { token: manager.token, key: randomUUID(), body: { reason: "Defeito", items: [{ variantId, quantity }] } });
    await fails(giveSupplier(6), 409, "RETURN_EXCEEDS_RECEIPT");
    await ok(giveSupplier(1));
    expect(await stock(variantId)).toBe(4);
    const cancelled = await buy();
    expect((await ok(api(`/admin/purchases/${cancelled.id}/cancel`, { token: manager.token, method: "POST" }))).status).toBe("CANCELLED");
    await fails(receive(1, randomUUID(), cancelled.id), 409, "INVALID_PURCHASE_STATUS");
    const { stockVersion } = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    const count = (countedQuantity: number, expectedStockVersion: number) => api("/admin/inventory/counts", { token: manager.token, body: { variantId, countedQuantity, expectedStockVersion, reason: "Contagem" } });
    await ok(count(9, stockVersion), 201);
    await fails(count(8, stockVersion), 409, "INVENTORY_COUNT_STALE");
    const moved = await prisma.stockMovement.aggregate({ where: { variantId }, _sum: { quantity: true } });
    expect([await stock(variantId), moved._sum.quantity]).toEqual([9, 9]);
  });

  it("transicoes da garantia e fechamento com diferenca e revisao", async () => {
    const [staff, owner] = [await account("STAFF"), await account("ADMIN")];
    const variantId = await product(1_000);
    const sale = await ok(sell(staff.token, [{ variantId, quantity: 1 }], 1_000), 201);
    const open = () => ok(api("/store/warranties", { token: staff.token, body: { orderId: sale.id, orderItemId: sale.items[0].id, reason: "Garantia" } }), 201);
    const warranty = await open();
    expect((await open()).id).toBe(warranty.id);
    const move = (status: string, resolution?: string) => api(`/store/warranties/${warranty.id}/status`, { token: owner.token, method: "PATCH", body: { status, resolution } });
    for (const status of ["IN_REVIEW", "COMPLETED"]) await fails(move(status, "Texto valido"), 409, "INVALID_WARRANTY_TRANSITION");
    await ok(move("AWAITING_RECEIPT")); await ok(move("IN_REVIEW"));
    await fails(move("COMPLETED"), 400, "WARRANTY_RESOLUTION_REQUIRED");
    await ok(move("COMPLETED", "Trocado o visor"));
    await fails(move("IN_REVIEW"), 409, "INVALID_WARRANTY_TRANSITION");
    const report = await ok(api("/store/cash/discrepancies", { token: staff.token, body: { method: "PIX", amountCents: 900, reference: "PIX-TESTE-0001" } }), 202);
    const close = (CASH: number) => api(`/store/cash/shifts/${staff.shiftId}/close`, { token: staff.token, body: { counted: { CASH, PIX: 0, CARD_DEBIT: 0, CARD_CREDIT: 0 } } });
    const review = () => api(`/store/cash/shifts/${staff.shiftId}/review`, { token: owner.token, method: "POST" });
    await fails(review(), 409, "CASH_SHIFT_NOT_CLOSED");
    await ok(close(950));
    await fails(close(1_000), 409, "CASH_SHIFT_CLOSED");
    expect((await ok(api(`/store/cash/shifts/${staff.shiftId}`, { token: owner.token }))).differences.CASH).toBe(-50);
    await fails(review(), 409, "CASH_DISCREPANCIES_PENDING");
    const resolve = (resolution: string) => api(`/store/cash/discrepancies/${report.id}/resolve`, { token: owner.token, body: { resolution, verified: true } });
    await fails(resolve("RECORDED"), 409, "CASH_DISCREPANCY_MISMATCH");
    await ok(resolve("REVERSED")); await ok(review());
    await fails(sell(staff.token, [{ variantId, quantity: 1 }], 1_000), 409, "CASH_SHIFT_REQUIRED");
    await fails(sell(owner.token, [{ variantId, quantity: 1 }], 1_000, { method: "PIX", paymentReference: "PIX-TESTE-0001" }), 409, "PAYMENT_REVERSED");
  });
});

describe("paginacao, fuso e privacidade", () => {
  it("vendas com o mesmo instante nao se repetem nem somem; fim do periodo e exclusivo", async () => {
    const [staff, owner] = [await account("STAFF"), await account("ADMIN")];
    const variantId = await product(1_000, 50);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push((await ok(sell(staff.token, [{ variantId, quantity: 1 }], 1_000), 201)).id);
    const at = new Date("2026-03-01T02:59:59.999Z"); // 28/02 23:59:59.999 em Maceio/Sao Paulo
    await prisma.order.updateMany({ where: { id: { in: ids } }, data: { createdAt: at } });
    await prisma.payment.updateMany({ where: { orderId: { in: ids } }, data: { paidAt: at } });
    const seen: string[] = [];
    let after = "";
    do {
      const { body } = await api(`/store/sales?limit=3${after && `&after=${after}`}`, { token: staff.token });
      seen.push(...body.data.map((s: any) => s.id)); after = body.meta.nextCursor ?? "";
    } while (after);
    expect([seen.length, new Set(seen).size]).toEqual([7, 7]);
    const total = async (from: string, to: string) => (await ok(api(`/store/finance/summary?from=${from}&to=${to}`, { token: owner.token }))).receivedCents;
    expect(await total("2026-02-28T00:00:00-03:00", "2026-03-01T00:00:00-03:00")).toBe("7000");
    expect(await total("2026-03-01T00:00:00-03:00", "2026-03-02T00:00:00-03:00")).toBe("0");
    await prisma.payment.updateMany({ where: { orderId: { in: ids } }, data: { paidAt: new Date("2026-03-01T03:00:00Z") } });
    expect(await total("2026-02-28T00:00:00-03:00", "2026-03-01T00:00:00-03:00")).toBe("0");
  });

  it("auditoria sem dado pessoal, contato cifrado e remocao completa", async () => {
    const [staff, manager] = [await account("STAFF"), await account("MANAGER")];
    const secret = { name: `Zulmira ${randomUUID()}`, contact: fullContact() };
    const customer = await ok(api("/store/customers", { token: staff.token, body: secret }), 201);
    await ok(api(`/store/customers/${customer.id}/contact`, { token: staff.token }));
    await ok(api(`/store/customers/${customer.id}`, { token: staff.token, method: "PATCH", body: { contact: secret.contact } }));
    const digits = secret.contact.phone.replace(/\D/g, "");
    const row = JSON.stringify(await prisma.storeCustomer.findUniqueOrThrow({ where: { id: customer.id } }));
    for (const text of [digits, secret.contact.phone, secret.contact.email, secret.contact.cpf]) expect(row).not.toContain(text);
    expect((await api(`/store/customers/${customer.id}`, { token: manager.token, method: "DELETE" })).status).toBe(204);
    const dump = JSON.stringify([await prisma.auditLog.findMany({ select: { action: true, metadata: true, entityId: true } }), await prisma.storeCustomer.findMany({ where: { id: customer.id } })]);
    for (const text of [digits, secret.contact.phone, secret.contact.email, secret.contact.cpf, secret.name]) expect(dump).not.toContain(text);
    await fails(api(`/store/customers/${customer.id}/contact`, { token: staff.token }), 404);
    expect((await ok(api("/store/customers", { token: staff.token, body: secret }), 201)).id).not.toBe(customer.id);
  });
});
