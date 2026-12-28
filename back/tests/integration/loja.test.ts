// A loja como ela roda de fato: sem pedidos online, pagamento registrado a mao, entradas e saidas e nota.
import { randomInt, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { UserRole } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { env } from "../../src/config/env.js";
import { fiscalGateway } from "../../src/integrations/fiscal.js";
import { GatewayError } from "../../src/integrations/transport.js";
import { prisma } from "../../src/lib/prisma.js";
import { buyer, fullContact } from "./buyer.js";
import { startSession } from "../../src/modules/auth/auth.sessions.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
// Estes testes tambem conferem vendedor e gerente, que na loja nao entram (access.test.ts).
vi.hoisted(() => { process.env.STAFF_ACCESS_ENABLED = "true"; });

let server: Server;
let origin: string;
beforeEach(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }));
afterAll(() => prisma.$disconnect());

type Options = { method?: string; token?: string; body?: unknown; key?: string };
async function api(path: string, { method, token, body, key }: Options = {}): Promise<{ status: number; body: any }> {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (key) headers.set("Idempotency-Key", key);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(`${origin}/api/v1${path}`, { method: method ?? (body === undefined ? "GET" : "POST"), headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}
async function ok(result: ReturnType<typeof api>, status = 200) {
  const { status: got, body } = await result;
  expect(got, JSON.stringify(body)).toBe(status);
  return body.data;
}
async function fails(result: ReturnType<typeof api>, status: number, code: string) {
  const { status: got, body } = await result;
  expect([got, body.error?.code]).toEqual([status, code]);
}
async function account(role: UserRole, name = "Equipe") {
  const user = await prisma.user.create({ data: {
    name, email: `teste-${randomUUID()}@example.test`, passwordHash: "sem-login", role, status: "ACTIVE", emailVerifiedAt: new Date(),
  } });
  const session = await prisma.$transaction((tx) => startSession(tx, { role, userId: user.id }));
  await ok(api("/store/cash/shifts", { token: session.accessToken, body: { openingCashCents: 0 } }));
  return { id: user.id, token: session.accessToken };
}
async function product(priceCents: number, quantity = 0, tracking: "QUANTITY" | "SERIALIZED" = "QUANTITY") {
  const slug = `teste-${randomUUID()}`;
  const created = await prisma.product.create({ data: {
    slug, name: slug, brand: "Teste", category: { create: { slug, name: "Teste" } },
    variants: { create: { name: "Unica", sku: slug.toUpperCase(), priceCents, costCents: 777, onHandQuantity: quantity, tracking, identifierKind: tracking === "SERIALIZED" ? "IMEI" : "SERIAL" } },
  }, include: { variants: true } });
  return created.variants[0]!.id;
}
function imei() {
  const base = `35${String(randomInt(1_000_000_000_000)).padStart(12, "0")}`;
  const sum = [...base].reduce((total, digit, index) => { const value = Number(digit) * (index % 2 === 0 ? 1 : 2); return total + (value > 9 ? value - 9 : value); }, 0);
  return base + (10 - sum % 10) % 10;
}
const sell = async (token: string, variantId: string, quantity: number, total: number, extra: object = {}) => api("/store/sales", {
  token, key: randomUUID(), body: { items: [{ variantId, quantity }], method: "CASH", paymentReceived: true, expectedTotalCents: total, customerId: await buyer(), ...extra },
});
const balance = async (id: string) => (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).onHandQuantity;

describe("sem loja online", () => {
  it("nao existe pedido, chat nem webhook, e o resto responde", async () => {
    expect(env.ONLINE_STORE_ENABLED).toBe(false);
    const { token } = await account("ADMIN");
    const id = randomUUID();
    for (const [method, path] of [
      ["GET", "/orders/mine"], ["POST", "/orders"], ["GET", `/orders/${id}`], ["GET", "/chat/conversations"], ["POST", "/chat/conversations"],
      ["POST", "/webhooks/payments/stripe"], ["POST", "/webhooks/deliveries/99"], ["GET", "/admin/webhooks"], ["POST", `/admin/webhooks/${id}/retry`],
      ["PATCH", `/admin/orders/${id}/status`], ["GET", `/admin/orders/${id}/shipping-address`], ["POST", `/admin/orders/${id}/cancel`],
      ["POST", `/admin/orders/${id}/return/receive`], ["POST", `/admin/orders/${id}/request-delivery`],
    ] as const) {
      const result = await api(path, { method, token, ...(method !== "GET" && { body: {} }) });
      expect([path, result.status, result.body.error?.code]).toEqual([path, 404, "ROUTE_NOT_FOUND"]);
    }
    for (const path of ["/admin/integration-jobs", "/admin/dashboard", "/store/sales", "/store/items", "/admin/inventory", "/catalog/products"]) {
      expect([path, (await api(path, { token })).status]).toEqual([path, 200]);
    }
  });
});

describe("pagamento manual", () => {
  it("basta escolher a forma: grava no banco, no caixa, na venda e no painel", async () => {
    const owner = await account("ADMIN");
    const variantId = await product(1_000, 50);
    const before = await ok(api("/admin/dashboard", { token: owner.token }));
    const start = (method: string) => before.methodsToday.find((m: any) => m.method === method) ?? { receivedCents: 0, refundedCents: 0, receipts: 0, refunds: 0 };
    for (const [index, method] of ["CASH", "PIX", "CARD_DEBIT", "CARD_CREDIT"].entries()) {
      const quantity = index + 1;
      const sale = await ok(sell(owner.token, variantId, quantity, quantity * 1_000, { method }), 201);
      expect(sale.payment).toMatchObject({ status: "PAID", provider: "orla-counter", counterMethod: method });
      expect(await prisma.payment.findUniqueOrThrow({ where: { orderId: sale.id } })).toMatchObject({ counterMethod: method, amountCents: quantity * 1_000, externalId: null });
      expect(await prisma.cashMovement.findFirstOrThrow({ where: { orderId: sale.id } })).toMatchObject({ method, kind: "RECEIPT", referenceHash: null });
      if (method === "PIX") {
        const { refund } = await ok(api(`/store/sales/${sale.id}/returns`, { token: owner.token, key: randomUUID(), body: {
          reason: "Cliente desistiu", refundCompleted: true, items: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "RESTOCK" }],
        } }));
        expect(refund).toMatchObject({ method: "PIX", amountCents: 1_000, referenceLastFour: null });
      }
    }
    const after = await ok(api("/admin/dashboard", { token: owner.token }));
    const now = (method: string) => after.methodsToday.find((m: any) => m.method === method);
    expect(now("CASH").receivedCents - start("CASH").receivedCents).toBe(1_000);
    expect(now("PIX").receivedCents - start("PIX").receivedCents).toBe(2_000);
    expect(now("PIX").refundedCents - start("PIX").refundedCents).toBe(1_000);
    expect(now("CARD_DEBIT").receivedCents - start("CARD_DEBIT").receivedCents).toBe(3_000);
    expect(now("CARD_CREDIT")).toMatchObject({ receivedCents: start("CARD_CREDIT").receivedCents + 4_000, receipts: start("CARD_CREDIT").receipts + 1 });
    expect(after.methodsToday.reduce((sum: number, m: any) => sum + m.receivedCents, 0)).toBe(after.salesTodayCents);
    expect(after.recentOrders[0].payment.counterMethod).toBe("CARD_CREDIT");
  });

  it("com codigo, continua impedindo o mesmo codigo duas vezes; sem forma, nao vende", async () => {
    const { token } = await account("STAFF");
    const variantId = await product(1_000, 5);
    const paymentReference = `PIX-${randomUUID()}`;
    await ok(sell(token, variantId, 1, 1_000, { method: "PIX", paymentReference }), 201);
    await fails(sell(token, variantId, 1, 1_000, { method: "PIX", paymentReference }), 409, "PAYMENT_REFERENCE_IN_USE");
    await fails(sell(token, variantId, 1, 1_000, { method: undefined }), 400, "VALIDATION_ERROR");
    await fails(sell(token, variantId, 1, 1_000, { method: "STRIPE" }), 400, "VALIDATION_ERROR");
    expect(await balance(variantId)).toBe(4);
  });
});

describe("entradas e saidas", () => {
  it("compra, venda, devolucao, ajuste, perda e contagem entram com o sinal certo e somam o saldo", async () => {
    const owner = await account("ADMIN", "Dona da Loja");
    const variantId = await product(1_000);
    const supplier = await ok(api("/store/catalog/suppliers", { token: owner.token, body: { name: "Fornecedor" } }), 201);
    const purchase = await ok(api("/admin/purchases", { token: owner.token, key: randomUUID(), body: { supplierId: supplier.id, items: [{ variantId, quantity: 20, unitCostCents: 5 }] } }), 201);
    await ok(api(`/admin/purchases/${purchase.id}/receive`, { token: owner.token, key: randomUUID(), body: { items: [{ variantId, quantity: 20 }] } }));
    const sale = await ok(sell(owner.token, variantId, 6, 6_000), 201);
    await ok(api(`/store/sales/${sale.id}/returns`, { token: owner.token, key: randomUUID(), body: { reason: "Cliente trocou", refundCompleted: true, items: [{ orderItemId: sale.items[0].id, quantity: 2, disposition: "RESTOCK" }] } }));
    // Separada para conferir nao volta ao saldo: nao e entrada.
    await ok(api(`/store/sales/${sale.id}/returns`, { token: owner.token, key: randomUUID(), body: { reason: "Veio com defeito", refundCompleted: true, items: [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "QUARANTINE" }] } }));
    await ok(api("/admin/inventory/adjustments", { token: owner.token, body: { variantId, quantity: 5, reason: "Achado na gaveta" } }), 201);
    await ok(api("/admin/inventory/dispositions", { token: owner.token, body: { variantId, kind: "LOSS", quantity: 3, reason: "Caiu e quebrou" } }), 201);
    const { stockVersion } = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } });
    await ok(api("/admin/inventory/counts", { token: owner.token, body: { variantId, countedQuantity: 15, expectedStockVersion: stockVersion, reason: "Contagem do mes" } }), 201);
    await prisma.stockMovement.create({ data: { variantId, type: "SALE_RESERVATION", quantity: 9 } });

    const { status, body } = await api(`/admin/inventory/movements?variantId=${variantId}`, { token: owner.token });
    expect(status).toBe(200);
    expect(body.data.map((m: any) => [m.type, m.quantity]).reverse()).toEqual([
      ["PURCHASE_RECEIPT", 20], ["SALE", -6], ["RETURN", 2], ["ADJUSTMENT", 5], ["LOSS", -3], ["INVENTORY_COUNT", -3],
    ]);
    expect(await balance(variantId)).toBe(15);
    expect(body.data.reduce((sum: number, m: any) => sum + m.quantity, 0)).toBe(15);
    expect(body.meta).toEqual({ nextCursor: null, totals: { in: 27, out: 12 } });
    const [received, sold] = body.data.slice().reverse();
    expect(received).toMatchObject({ reference: { kind: "PURCHASE", id: purchase.id, number: purchase.number }, actor: { id: owner.id, name: "Dona da Loja" } });
    expect(sold.reference).toEqual({ kind: "SALE", id: sale.id, number: sale.number });
    expect(JSON.stringify(body)).not.toMatch(/cost|777|identifierEncrypted|email/i);

    const only = async (query: string) => (await api(`/admin/inventory/movements?variantId=${variantId}&${query}`, { token: owner.token })).body;
    expect((await only("direction=in")).data.map((m: any) => m.quantity)).toEqual([5, 2, 20]);
    const out = await only("direction=out");
    expect(out.data.map((m: any) => m.quantity)).toEqual([-3, -3, -6]);
    expect(out.meta.totals).toEqual({ in: 27, out: 12 });
    const seen: string[] = [];
    for (let after = "";;) {
      const page = await only(`limit=2${after && `&after=${encodeURIComponent(after)}`}`);
      seen.push(...page.data.map((m: any) => m.id));
      if (!page.meta.nextCursor) break;
      after = page.meta.nextCursor;
    }
    expect(seen).toEqual(body.data.map((m: any) => m.id));
    expect((await only("from=2020-01-01T00:00:00Z&to=2020-02-01T00:00:00Z")).data).toEqual([]);
    await fails(api("/admin/inventory/movements?from=2020-01-01T00:00:00Z&to=2022-01-01T00:00:00Z", { token: owner.token }), 400, "VALIDATION_ERROR");
  });

  it("unidade com IMEI mostra so o final, e o vendedor nao consulta", async () => {
    const manager = await account("MANAGER");
    const variantId = await product(1_000, 0, "SERIALIZED");
    const identifier = imei();
    await ok(api("/admin/inventory/adjustments", { token: manager.token, body: { variantId, quantity: 1, identifiers: [identifier], reason: "Entrada de teste" } }), 201);
    const result = await api(`/admin/inventory/movements?variantId=${variantId}`, { token: manager.token });
    expect(result.body.data).toHaveLength(1);
    expect(result.body.data[0]).toMatchObject({ quantity: 1, unit: { identifierLastFour: identifier.slice(-4) } });
    expect(JSON.stringify(result.body)).not.toContain(identifier);
    await fails(api("/admin/inventory/movements", { token: (await account("STAFF")).token }), 403, "FORBIDDEN");
  });
});

const profile = {
  legalName: "Loja Teste Ltda", tradeName: "Loja Teste", taxId: "11.222.333/0001-81", stateRegistration: "ISENTO", phone: "(82) 99999-0000",
  address: { street: "Rua do Teste", number: "10", district: "Centro", city: "Maceio", state: "al", postalCode: "57000-000" },
};
const invoiceOf = (token: string, saleId: string, body: object = {}) => api(`/store/sales/${saleId}/invoice`, { token, body });

describe("nota da venda", () => {
  it("exige os dados da loja, que so o proprietario grava", async () => {
    const owner = await account("ADMIN");
    const seller = await account("STAFF");
    await prisma.storeProfile.update({ where: { id: 1 }, data: { taxId: null } });
    const sale = await ok(sell(seller.token, await product(1_000, 5), 1, 1_000), 201);
    expect(await ok(api("/store/profile", { token: seller.token }))).toBeNull();
    await fails(invoiceOf(seller.token, sale.id), 409, "STORE_PROFILE_REQUIRED");
    await fails(api("/store/profile", { method: "PUT", token: seller.token, body: profile }), 403, "FORBIDDEN");
    await fails(api("/store/profile", { method: "PUT", token: owner.token, body: { ...profile, taxId: "11.222.333/0001-82" } }), 400, "VALIDATION_ERROR");
    await fails(api("/store/profile", { method: "PUT", token: owner.token, body: { ...profile, lastInvoiceNumber: 0 } }), 400, "VALIDATION_ERROR");
    expect(await ok(api("/store/profile", { method: "PUT", token: owner.token, body: profile }))).toMatchObject({ taxId: "11222333000181", address: { state: "AL", postalCode: "57000000" } });
    expect((await ok(invoiceOf(seller.token, sale.id), 201)).issuer.legalName).toBe("Loja Teste Ltda");
  });

  it("numera em sequencia mesmo com emissoes juntas, e repetir devolve a mesma nota", async () => {
    const owner = await account("ADMIN");
    await ok(api("/store/profile", { method: "PUT", token: owner.token, body: profile }));
    const variantId = await product(1_000, 50);
    const sales: Array<{ id: string }> = [];
    for (let i = 0; i < 6; i++) sales.push(await ok(sell(owner.token, variantId, 1, 1_000, { method: "PIX" }), 201));
    const first = (await prisma.storeProfile.findUniqueOrThrow({ where: { id: 1 } })).lastInvoiceNumber;
    const issued = await Promise.all(sales.map(({ id }) => ok(invoiceOf(owner.token, id), 201)));
    expect(issued.map(({ number }) => number).sort((a, b) => a - b)).toEqual(sales.map((_, i) => first + 1 + i));
    const same = await Promise.all([0, 0, 0].map(() => ok(invoiceOf(owner.token, sales[0]!.id))));
    expect(new Set(same.map(({ id }) => id))).toEqual(new Set([issued[0].id]));
    const again = await ok(sell(owner.token, variantId, 1, 1_000), 201);
    const race = await Promise.all([1, 2, 3].map(() => invoiceOf(owner.token, again.id)));
    expect(race.map(({ status }) => status).sort()).toEqual([200, 200, 201]);
    expect(await prisma.invoice.count({ where: { orderId: again.id } })).toBe(1);
    expect((await ok(api(`/store/sales/${sales[0]!.id}`, { token: owner.token }))).invoice).toEqual({ id: issued[0].id, series: 1, number: issued[0].number });
    expect(issued[0]).toMatchObject({ status: "ISSUED", sale: { method: "PIX", totalCents: 1_000 }, fiscal: { status: "NOT_REQUESTED", accessKey: null } });
  });

  it("CPF vem do cadastro, fica cifrado, sai mascarado e some com os dados do cliente", async () => {
    const owner = await account("ADMIN");
    await ok(api("/store/profile", { method: "PUT", token: owner.token, body: profile }));
    const customer = await ok(api("/store/customers", { token: owner.token, body: { name: "Cliente da Nota", contact: fullContact({ cpf: "529.982.247-25" }) } }), 201);
    const sale = await ok(sell(owner.token, await product(1_000, 5), 1, 1_000, { customerId: customer.id }), 201);
    await fails(invoiceOf(owner.token, sale.id, { taxId: "52998224724" }), 400, "VALIDATION_ERROR");
    const invoice = await ok(invoiceOf(owner.token, sale.id), 201);
    expect(invoice.recipient).toEqual({ kind: "CPF", masked: "***.***.*47-25" });
    expect(JSON.stringify(invoice)).not.toMatch(/52998224725|Ciphertext/);
    const saved = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(saved.recipientCiphertext).toMatch(/^v2\./);
    await ok(invoiceOf(owner.token, sale.id, { taxId: "52998224725" }));
    await fails(invoiceOf(owner.token, sale.id, { taxId: "11222333000181" }), 409, "INVOICE_ALREADY_ISSUED");
    expect((await api(`/store/customers/${customer.id}`, { method: "DELETE", token: owner.token })).status).toBe(204);
    expect(await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).toMatchObject({ recipientCiphertext: null, recipientLastFour: null });
    const read = await ok(api(`/store/invoices/${invoice.id}`, { token: owner.token }));
    expect([read.recipient, read.sale.customerName]).toEqual([null, "Cliente removido"]);
    // A empresa continua podendo pedir a nota no CNPJ.
    const company = await ok(sell(owner.token, await product(1_000, 5), 1, 1_000), 201);
    expect((await ok(invoiceOf(owner.token, company.id, { taxId: "11.222.333/0001-81" }), 201)).recipient).toEqual({ kind: "CNPJ", masked: "**.***.***/**01-81" });
  });

  it("vendedor so alcanca as notas das proprias vendas; venda devolvida nao recebe nota", async () => {
    const owner = await account("ADMIN");
    const [ana, bia] = [await account("STAFF"), await account("STAFF")];
    await ok(api("/store/profile", { method: "PUT", token: owner.token, body: profile }));
    const variantId = await product(1_000, 9);
    const sale = await ok(sell(ana.token, variantId, 1, 1_000), 201);
    await fails(invoiceOf(bia.token, sale.id), 404, "SALE_NOT_FOUND");
    const invoice = await ok(invoiceOf(ana.token, sale.id), 201);
    await fails(api(`/store/invoices/${invoice.id}`, { token: bia.token }), 404, "INVOICE_NOT_FOUND");
    expect(await ok(api("/store/invoices", { token: bia.token }))).toEqual([]);
    expect((await ok(api("/store/invoices", { token: ana.token }))).map((row: any) => row.id)).toEqual([invoice.id]);
    expect((await ok(api(`/store/invoices?number=${invoice.number}`, { token: owner.token }))).map((row: any) => row.id)).toEqual([invoice.id]);
    const returned = await ok(sell(owner.token, variantId, 1, 1_000), 201);
    await ok(api(`/store/sales/${returned.id}/returns`, { token: owner.token, key: randomUUID(), body: { reason: "Cliente desistiu", refundCompleted: true, items: [{ orderItemId: returned.items[0].id, quantity: 1, disposition: "RESTOCK" }] } }));
    await fails(invoiceOf(owner.token, returned.id), 409, "SALE_NOT_INVOICEABLE");
  });

  it("cancelar guarda o registro e libera outra nota, com outro numero", async () => {
    const owner = await account("ADMIN");
    await ok(api("/store/profile", { method: "PUT", token: owner.token, body: profile }));
    const sale = await ok(sell(owner.token, await product(1_000, 5), 1, 1_000), 201);
    const first = await ok(invoiceOf(owner.token, sale.id), 201);
    const cancel = () => api(`/store/invoices/${first.id}/cancel`, { token: owner.token, body: { reason: "CPF digitado errado" } });
    expect(await ok(cancel())).toMatchObject({ status: "CANCELLED", cancelReason: "CPF digitado errado", number: first.number });
    expect((await ok(cancel())).status).toBe("CANCELLED");
    expect((await ok(api(`/store/sales/${sale.id}`, { token: owner.token }))).invoice).toBeNull();
    expect((await ok(invoiceOf(owner.token, sale.id), 201)).number).toBe(first.number + 1);
    expect((await ok(api("/store/invoices?status=CANCELLED", { token: owner.token }))).some((row: any) => row.id === first.id)).toBe(true);
  });
});

describe("servico do governo", () => {
  const accessKey = () => `27${randomUUID().replaceAll("-", "").toUpperCase()}`.padEnd(44, "0");
  async function invoice() {
    const owner = await account("ADMIN");
    await ok(api("/store/profile", { method: "PUT", token: owner.token, body: profile }));
    const sale = await ok(sell(owner.token, await product(1_500, 5), 2, 2_800, { method: "CARD_CREDIT", discountCents: 200 }), 201);
    const { id } = await ok(invoiceOf(owner.token, sale.id, { taxId: "52998224725" }), 201);
    return { owner, sale, id, send: () => api(`/store/invoices/${id}/fiscal/authorize`, { method: "POST", token: owner.token }) };
  }
  /** Servico falso, que so existe neste teste. */
  const original = { ...fiscalGateway };
  afterEach(() => { Object.assign(fiscalGateway, original); });
  function service(authorize: typeof fiscalGateway.authorize, cancel: typeof fiscalGateway.cancel = async () => {}) {
    const spies = { authorize: vi.fn(authorize), cancel: vi.fn(cancel) };
    Object.assign(fiscalGateway, { name: "teste", configured: true, ...spies });
    return spies;
  }
  const authorized = async () => ({ status: "AUTHORIZED" as const, accessKey: accessKey(), protocol: "135260000000001", consultUrl: "https://nfce.example/consulta" });
  const later = (id: string) => prisma.invoice.update({ where: { id }, data: { fiscalRequestedAt: new Date(Date.now() - 61_000) } });

  it("sem servico escolhido avisa que falta configurar e nada vira autorizado", async () => {
    const { owner, id, send } = await invoice();
    expect(await ok(api("/store/fiscal", { token: owner.token }))).toEqual({ provider: "none", configured: false });
    await fails(send(), 409, "FISCAL_NOT_CONFIGURED");
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id } })).fiscalStatus).toBe("NOT_REQUESTED");
    await expect(prisma.invoice.update({ where: { id }, data: { fiscalStatus: "AUTHORIZED" } })).rejects.toThrow();
  });

  it("autoriza uma vez so, manda os dados certos e cancela no governo antes de cancelar aqui", async () => {
    const { owner, sale, id, send } = await invoice();
    const calls = service(authorized);
    const first = await ok(send());
    expect(first.fiscal).toMatchObject({ status: "AUTHORIZED", provider: "teste", protocol: "135260000000001", consultUrl: "https://nfce.example/consulta" });
    expect((await ok(send())).fiscal.accessKey).toBe(first.fiscal.accessKey);
    expect(calls.authorize).toHaveBeenCalledTimes(1);
    expect(calls.authorize.mock.calls[0]![0]).toMatchObject({
      id, issuer: { taxId: "11222333000181" }, recipient: { kind: "CPF", taxId: "52998224725" }, payment: { method: "CARD_CREDIT", amountCents: 2_800 },
      subtotalCents: 3_000, discountCents: 200, totalCents: 2_800, items: [{ quantity: 2, unitPriceCents: 1_500, totalCents: 3_000 }],
    });
    // Se o governo nao aceita, a nota continua valendo.
    const cancel = () => api(`/store/invoices/${id}/cancel`, { token: owner.token, body: { reason: "Venda registrada errada" } });
    service(authorized, async () => { throw new GatewayError("TEMPORARY"); });
    await fails(cancel(), 502, "FISCAL_UNAVAILABLE");
    expect(await prisma.invoice.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "ISSUED", fiscalStatus: "AUTHORIZED", activeOrderId: sale.id });
    const last = service(authorized);
    expect(await ok(cancel())).toMatchObject({ status: "CANCELLED", fiscal: { status: "CANCELLED", accessKey: first.fiscal.accessKey } });
    expect(last.cancel.mock.calls[0]![0]).toMatchObject({ id, accessKey: first.fiscal.accessKey, protocol: "135260000000001", reason: "Venda registrada errada" });
  });

  it("recusa mostra o motivo e pode ser reenviada; sem resposta fica pendente e nao duplica", async () => {
    const { owner, id, send } = await invoice();
    service(async () => ({ status: "REJECTED", code: "778", message: "NCM inexistente" }));
    expect((await ok(send())).fiscal).toMatchObject({ status: "REJECTED", code: "778", message: "NCM inexistente", accessKey: null });
    const down = service(async () => { throw new GatewayError("TIMEOUT"); });
    await fails(send(), 502, "FISCAL_UNAVAILABLE");
    await fails(send(), 409, "FISCAL_PENDING");
    expect(down.authorize).toHaveBeenCalledTimes(1);
    await fails(api(`/store/invoices/${id}/cancel`, { token: owner.token, body: { reason: "Tentando cancelar antes" } }), 409, "FISCAL_PENDING");
    await later(id);
    // Resposta sem a chave de 44 caracteres nao vira autorizacao.
    service(async () => ({ status: "AUTHORIZED", accessKey: "123", protocol: "1" }));
    await fails(send(), 502, "FISCAL_UNAVAILABLE");
    await later(id);
    service(authorized);
    const results = await Promise.all([send(), send(), send()]);
    expect(results.filter(({ status }) => status === 200).length).toBeGreaterThanOrEqual(1);
    expect(results.every(({ status, body }) => status === 200 || body.error.code === "FISCAL_PENDING")).toBe(true);
    expect((await ok(send())).fiscal.status).toBe("AUTHORIZED");
  });
});
