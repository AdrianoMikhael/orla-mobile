// Varredura de entradas invalidas em todas as rotas. Nenhum erro do cliente pode virar 500.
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

const NUL = "a\u0000bcdefgh";
const bad: unknown[] = [NUL, "\ud800abcdefgh", "x".repeat(5_000), "", null, -1, 0, 1.5, 2_147_483_647, 2_147_483_648, 9e15, 1e308, true, [], {},
  "0000-01-01T00:00:00Z", "9999-12-31T23:59:59Z", "2026-02-30T00:00:00Z", "00000000-0000-0000-0000-000000000000"];
const badQuery = ["%00", "a%00bc", "%ED%A0%80abc", "%FF", "x".repeat(3_000), "", "-1", "0", "1.5", "2147483648", "99999999999999999", "1e308", "NaN",
  "0000-01-01T00:00:00Z", "9999-12-31T23:59:59Z", "2026-02-30", "00000000-0000-0000-0000-000000000000",
  "0000-01-01T00:00:00Z~00000000-0000-4000-8000-000000000000", "9999-12-31T23:59:59Z~00000000-0000-4000-8000-000000000000", "a%25_", "%5B%5D"];
function* mutate(value: any, path: string[] = []): Generator<{ path: string; body: any }> {
  for (const key of Object.keys(value)) {
    for (const wrong of bad) yield { path: [...path, key].join("."), body: Array.isArray(value) ? value.map((v, i) => String(i) === key ? wrong : v) : { ...value, [key]: wrong } };
    if (value[key] && typeof value[key] === "object") {
      for (const inner of mutate(value[key], [...path, key])) {
        yield { path: inner.path, body: Array.isArray(value) ? value.map((v, i) => String(i) === key ? inner.body : v) : { ...value, [key]: inner.body } };
      }
    }
  }
}
async function sweep(cases: { label: string; path: string; options: Options }[]) {
  const broken = new Map<string, number>();
  const seen: Record<number, number> = {};
  for (let i = 0; i < cases.length; i += 6) {
    await room(6);
    await Promise.all(cases.slice(i, i + 6).map(async ({ label, path, options }) => {
      const { status } = await api(path, options);
      seen[status] = (seen[status] ?? 0) + 1;
      if (status >= 500) broken.set(label, status);
    }));
  }
  console.log(cases.length, "requisicoes", JSON.stringify(seen));
  return [...broken.keys()];
}
const show = (value: unknown) => JSON.stringify(value)?.slice(0, 40);

it("corpo: campos invalidos em todas as rotas que gravam", async () => {
  const admin = await account("ADMIN");
  const variantId = await product(1_000, 100);
  const category = await ok(api("/store/catalog/categories", { token: admin.token, body: { name: "Categoria", slug: `c-${randomUUID()}` } }), 201);
  const supplier = await ok(api("/store/catalog/suppliers", { token: admin.token, body: { name: "Fornecedor" } }), 201);
  const customer = await newCustomer(admin.token);
  const sale = await ok(sell(admin.token, [{ variantId, quantity: 5 }], 5_000, { customerId: customer.id }), 201);
  const warranty = await ok(api("/store/warranties", { token: admin.token, body: { orderId: sale.id, orderItemId: sale.items[0].id, reason: "Garantia" } }), 201);
  const purchase = await ok(api("/admin/purchases", { token: admin.token, key: randomUUID(), body: { supplierId: supplier.id, items: [{ variantId, quantity: 5, unitCostCents: 1 }] } }), 201);
  const conversation = await ok(api("/chat/conversations", { token: admin.token, body: { title: "Conversa" } }), 201);
  const profile = { legalName: "Loja Teste Ltda", tradeName: "Loja", taxId: "11.222.333/0001-81", stateRegistration: "ISENTO", phone: "82999990000",
    address: { street: "Rua", number: "1", complement: "Sala 1", district: "Centro", city: "Maceio", state: "AL", postalCode: "57000-000" } };
  await ok(api("/store/profile", { method: "PUT", token: admin.token, body: profile }));
  const invoice = await ok(api(`/store/sales/${sale.id}/invoice`, { token: admin.token, body: {} }), 201);
  const address = { recipient: "Fulano", postalCode: "57000-000", street: "Rua", number: "1", district: "Centro", city: "Maceio", state: "AL", recipientPhone: "82999990000" };
  const routes: [string, string, any][] = [
    ["POST", "/store/customers", { name: "Nome", contact: { phone: "82999990000", email: "a@example.test", cpf: cpf() } }],
    ["PATCH", `/store/customers/${customer.id}`, { name: "Nome", contact: { phone: "82999990001", email: "a@example.test", cpf: cpf() } }],
    ["POST", "/store/customers/search", { text: "abc", after: customer.id, limit: 2 }],
    ["POST", "/store/sales", { items: [{ variantId, quantity: 1, unitIds: [] }], method: "CASH", expectedTotalCents: 900, paymentReceived: true, discountCents: 100, customerId: customer.id, paymentReference: "REF-0001" }],
    ["POST", `/store/sales/${sale.id}/returns`, { reason: "Motivo valido", refundCompleted: true, reference: "REF-9999", items: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "RESTOCK" }] }],
    ["POST", "/store/items/scan", { identifier: "ABCDEFGHI", kind: "SERIAL" }],
    ["POST", "/store/cash/discrepancies", { method: "PIX", amountCents: 100, reference: "REF-7777" }],
    ["POST", "/store/catalog/categories", { name: "Outra", slug: "slug-fixo", active: true }],
    ["PATCH", `/store/catalog/categories/${category.id}`, { name: "Outra", active: true }],
    ["POST", "/store/catalog/products", { name: "Outro", slug: "slug-fixo", categoryId: category.id, brand: "Marca", description: "d", active: true }],
    ["POST", "/store/catalog/suppliers", { name: "Forn", contact: { email: "a@example.test", phone: "82999990000" } }],
    ["PATCH", `/store/catalog/suppliers/${supplier.id}`, { name: "Forn", contact: { email: "a@example.test", phone: "82999990000" } }],
    ["PATCH", `/store/catalog/variants/${variantId}`, { name: "Unica", priceCents: 1_000, costCents: 1, minStock: 1 }],
    ["POST", "/store/warranties", { orderId: sale.id, orderItemId: sale.items[0].id, reason: "Garantia" }],
    ["PATCH", `/store/warranties/${warranty.id}/status`, { status: "AWAITING_RECEIPT", resolution: "Resolvido" }],
    ["POST", "/admin/purchases", { supplierId: supplier.id, expectedAt: "2027-01-01T00:00:00Z", notes: "n", items: [{ variantId, quantity: 1, unitCostCents: 1 }] }],
    ["POST", `/admin/purchases/${purchase.id}/receive`, { items: [{ variantId, quantity: 1, identifiers: [] }] }],
    ["POST", `/admin/purchases/${purchase.id}/returns`, { reason: "Motivo valido", items: [{ variantId, quantity: 1, unitIds: [] }] }],
    ["POST", "/admin/inventory/adjustments", { variantId, quantity: 1, reason: "Motivo valido", identifiers: [], unitIds: [] }],
    ["POST", "/admin/inventory/dispositions", { variantId, kind: "LOSS", quantity: 1, reason: "Motivo valido", unitIds: [] }],
    ["POST", "/admin/inventory/counts", { variantId, reason: "Motivo valido", countedQuantity: 1, expectedStockVersion: 0, unitIds: [] }],
    ["POST", "/orders", { items: [{ variantId, quantity: 1 }], address, buyer: { name: "Comprador", email: "b@example.test" } }],
    ["POST", "/chat/conversations", { title: "Titulo", orderId: sale.id }],
    ["POST", `/chat/conversations/${conversation.id}/messages`, { body: "oi" }],
    ["POST", `/chat/conversations/${conversation.id}/participants`, { userId: admin.id }],
    ["POST", "/admin/privacy/erasure-requests", { email: "x@example.test", identityVerified: true }],
    ["PATCH", `/admin/users/${admin.id}/status`, { status: "ACTIVE" }],
    ["PUT", "/store/profile", profile], ["POST", `/store/sales/${sale.id}/invoice`, { taxId: "529.982.247-25" }], ["POST", `/store/invoices/${invoice.id}/cancel`, { reason: "Dados da nota errados" }],
    ["POST", "/store/cash/shifts", { openingCashCents: 0 }],
    ["POST", `/store/cash/shifts/${randomUUID()}/close`, { counted: { CASH: 0, PIX: 0, CARD_DEBIT: 0, CARD_CREDIT: 0 } }],
  ];
  const cases = routes.flatMap(([method, path, valid]) => [...mutate(valid)].map(({ path: field, body }) => ({
    label: `${method} ${path.replace(/[0-9a-f-]{36}/g, ":id")} ${field}=${show(field.split(".").reduce((v: any, k) => v?.[k], body))}`,
    path, options: { method, token: admin.token, key: randomUUID(), body },
  })));
  expect(await sweep(cases)).toEqual([]);
}, 200_000);

it("consulta e caminho: valores invalidos em todas as rotas de leitura", async () => {
  const admin = await account("ADMIN");
  const id = randomUUID();
  const period = "from=2026-01-01T00:00:00Z&to=2026-02-01T00:00:00Z";
  const lists: [string, string[], string?][] = [
    ["/store/items", ["sku", "search", "category", "tracking", "available", "after", "limit"]],
    ["/store/sales", ["number", "sku", "from", "to", "channel", "method", "sellerId", "customerId", "status", "paymentStatus", "after", "limit"]],
    ["/store/finance/summary", ["currency", "channel", "method"], period], ["/store/finance/movements", ["number", "after", "limit", "kind"], period],
    ["/store/team", ["status", "after", "limit"]], ["/store/cash/shifts", ["after", "limit", "status"]], ["/store/warranties", ["orderId", "status", "after", "limit"]],
    ["/store/catalog/categories", ["search", "after", "limit"]], ["/store/catalog/products", ["search", "after", "limit"]], ["/store/catalog/variants", ["search", "productId", "after", "limit"]],
    ["/store/catalog/suppliers", ["search", "after", "limit"]], ["/catalog/products", ["search", "category", "page", "limit"]], ["/orders/mine", ["page"]],
    ["/store/invoices", ["from", "to", "status", "number", "after", "limit"]], ["/admin/inventory/movements", ["from", "to", "variantId", "direction", "after", "limit"]], ["/admin/inventory/movements", ["after", "limit"], period],
    ["/admin/inventory", ["search"]], ["/admin/purchases", ["supplierId", "status", "from", "to", "after", "limit"]], ["/admin/purchases/suppliers", ["search"]],
    ["/admin/webhooks", ["channel", "status", "limit"]], ["/admin/integration-jobs", ["kind", "status"]], ["/admin/privacy/erasure-requests", ["status", "after"]],
    [`/store/customers/${id}/loyalty`, ["after", "limit"]], [`/admin/inventory/variants/${await product(1)}/units`, ["after", "limit"]],
  ];
  const cases = lists.flatMap(([path, fields, base]) => fields.flatMap((field) => badQuery.map((value) => ({
    label: `GET ${path.replace(/[0-9a-f-]{36}/g, ":id")}?${field}=${value.slice(0, 40)}`, path: `${path}?${base ? `${base}&` : ""}${field}=${value}`, options: { token: admin.token },
  }))));
  for (const day of ["0000-01-01T00:00:00Z", "0001-01-01T00:00:00Z", "9999-12-30T00:00:00Z", "2026-02-30T00:00:00Z"]) {
    const to = day.replace(/-\d\dT/, "-28T").replace("-30T", "-31T");
    for (const path of ["/store/sales", "/store/invoices", "/admin/inventory/movements", "/store/finance/summary", "/store/finance/movements", "/store/finance/movements?kind=REFUND"]) {
      cases.push({ label: `GET ${path} from=${day}`, path: `${path}${path.includes("?") ? "&" : "?"}from=${day}&to=${day.startsWith("9999") ? "9999-12-31T00:00:00Z" : to}`, options: { token: admin.token } });
    }
  }
  const singles = ["/store/sales/X", "/store/invoices/X", "/store/customers/X", "/store/customers/X/contact", "/store/customers/X/loyalty", "/store/cash/shifts/X", "/admin/purchases/X", "/admin/purchases/suppliers/X/contact",
    "/admin/webhooks/X", "/admin/orders/X/shipping-address", "/admin/inventory/variants/X/units", "/orders/X", "/chat/conversations/X/messages", "/catalog/products/X"];
  for (const path of singles) for (const value of ["abc", "%00", "%ED%A0%80", "%ZZ", "x".repeat(3_000), "1'%20OR%201=1", id]) {
    cases.push({ label: `GET ${path} X=${value.slice(0, 20)}`, path: path.replace("X", value), options: { token: admin.token } });
  }
  expect(await sweep(cases)).toEqual([]);
}, 200_000);

it("corpo bruto: JSON malformado, codificacao e compactacao", async () => {
  const { token } = await account("STAFF");
  const got: Record<string, unknown> = {};
  const send = async (name: string, raw: string, headers: Record<string, string> = {}) => {
    const { status, body } = await api("/store/customers", { token, raw, headers }); got[name] = [status, body.error?.code];
  };
  await send("malformado", "{\"name\":"); await send("null", "null"); await send("lista", "[]"); await send("texto", "\"a\""); await send("vazio", "");
  await send("gzip falso", "{\"name\":\"Ana\"}", { "Content-Encoding": "gzip" });
  await send("utf-16", "{}", { "Content-Type": "application/json; charset=utf-16" });
  await send("grande", JSON.stringify({ name: "x".repeat(1_100_000) }));
  await send("form", "name=a", { "Content-Type": "application/x-www-form-urlencoded" });
  await send("proto", "{\"name\":\"Ana\",\"__proto__\":{\"role\":\"ADMIN\"}}");
  console.log(JSON.stringify(got));
  expect(Object.entries(got).filter(([, value]) => (value as number[])[0]! >= 500)).toEqual([]);
});
