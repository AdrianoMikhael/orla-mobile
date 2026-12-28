// Clientes, fidelidade e desconto no balcao.
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { UserRole } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import { prisma } from "../../src/lib/prisma.js";
import { buyer, cpf, fullContact } from "./buyer.js";
import { startSession } from "../../src/modules/auth/auth.sessions.js";

// Estes testes tambem conferem vendedor e gerente, que na loja nao entram (access.test.ts).
vi.hoisted(() => { process.env.STAFF_ACCESS_ENABLED = "true"; });

let server: Server;
let origin: string;
beforeEach(async () => {
  server = createServer(createApp());
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => new Promise<void>((resolve) => { server.close(() => resolve()); }));
afterAll(() => prisma.$disconnect());

type Body = { data?: any; meta?: { nextCursor: string | null }; error?: { code: string; details?: any } }; // eslint-disable-line
async function api(path: string, options: { method?: string; token?: string; body?: object; key?: string } = {}) {
  const headers = new Headers({ Authorization: `Bearer ${options.token}` });
  if (options.key) headers.set("Idempotency-Key", options.key);
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(`${origin}/api/v1${path}`, { method: options.method ?? "GET", headers, body: JSON.stringify(options.body) });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : {}) as Body };
}
async function ok(result: ReturnType<typeof api>, status = 200) {
  const { status: got, body } = await result;
  expect(got, JSON.stringify(body)).toBe(status);
  return body.data;
}
async function fails(result: ReturnType<typeof api>, status: number, code: string) {
  const { status: got, body } = await result;
  expect([got, body.error?.code]).toEqual([status, code]);
  return body.error?.details;
}

async function account(role: UserRole) {
  const user = await prisma.user.create({ data: {
    name: "Equipe Teste", email: `cliente-${randomUUID()}@example.test`, passwordHash: "sem-login", role, status: "ACTIVE", emailVerifiedAt: new Date(),
  } });
  const session = await prisma.$transaction((tx) => startSession(tx, { role, userId: user.id }));
  await ok(api("/store/cash/shifts", { token: session.accessToken, method: "POST", body: { openingCashCents: 0 } }));
  return { id: user.id, token: session.accessToken };
}
async function product(priceCents: number, quantity = 10) {
  const slug = `cliente-${randomUUID()}`;
  const created = await prisma.product.create({ data: {
    slug, name: slug, brand: "Teste", category: { create: { slug, name: "Teste" } },
    variants: { create: { name: "Unica", sku: slug.toUpperCase(), priceCents, costCents: 1, onHandQuantity: quantity } },
  }, include: { variants: true } });
  return created.variants[0]!.id;
}
const phone = () => `82 9${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const newCustomer = (token: string, name = "Maria Exemplo", number = phone(), document = cpf()) =>
  ok(api("/store/customers", { token, method: "POST", body: { name, contact: { phone: number, email: "maria@example.test", cpf: document } } }), 201);
const sell = async (token: string, items: object[], total: number, extra: object = {}, key: string = randomUUID()) =>
  api("/store/sales", { token, method: "POST", key, body: { items, method: "CASH", expectedTotalCents: total, paymentReceived: true, customerId: await buyer(), ...extra } });
const giveBack = (token: string, saleId: string, items: object[], key: string = randomUUID()) =>
  api(`/store/sales/${saleId}/returns`, { token, method: "POST", key, body: { reason: "Devolucao de teste", refundCompleted: true, items } });

describe("clientes", () => {
  it("cadastra, protege o contato, busca e nao repete telefone nem CPF", async () => {
    const staff = await account("STAFF");
    const number = phone();
    const digits = number.replace(/\D/g, "");
    const document = cpf();
    const dotted = document.replace(/^(...)(...)(...)(..)$/, "$1.$2.$3-$4");
    const created = await newCustomer(staff.token, "José da Conceição", number, dotted);
    expect(created).toMatchObject({ name: "José da Conceição", phoneLastFour: digits.slice(-4), cpfLastFour: document.slice(-4), complete: true, points: 0, salesCount: 0 });
    expect(JSON.stringify(created)).not.toMatch(new RegExp(`${digits}|${document}|Hash|Ciphertext`));
    const stored = await prisma.storeCustomer.findUniqueOrThrow({ where: { id: created.id } });
    for (const text of ["maria@example.test", document, dotted, digits]) expect(JSON.stringify(stored)).not.toContain(text);

    const search = async (text: string) => (await ok(api("/store/customers/search", { token: staff.token, method: "POST", body: { text } }))).map((c: { id: string }) => c.id);
    for (const text of ["jose da conceicao", "CONCEIÇÃO", number, `+55 (${digits.slice(0, 2)}) ${digits.slice(2)}`, digits.slice(-4), document, dotted]) {
      expect(await search(text), text).toContain(created.id);
    }
    expect(await search("%")).toEqual([]);

    const details = await fails(api("/store/customers", { token: staff.token, method: "POST", body: { name: "Outra Pessoa", contact: fullContact({ phone: digits }) } }), 409, "CUSTOMER_PHONE_IN_USE");
    expect(details).toEqual({ customer: { id: created.id, name: "José da Conceição" } });
    expect(await fails(api("/store/customers", { token: staff.token, method: "POST", body: { name: "Outra Pessoa", contact: fullContact({ cpf: document }) } }), 409, "CUSTOMER_CPF_IN_USE")).toEqual(details);
    const complete = fullContact();
    const refused: object[] = [
      { name: "Sem contato" }, { name: "Nulo", contact: null }, { name: "Sem DDD", contact: { ...complete, phone: "99999-1234" } },
      ...Object.keys(complete).map((field) => ({ name: `Sem ${field}`, contact: { ...complete, [field]: undefined } })),
      ...["111.111.111-11", "529.982.247-24", "11222333000181", "", "123"].map((value) => ({ name: "CPF ruim", contact: { ...complete, cpf: value } })),
    ];
    for (const body of refused) await fails(api("/store/customers", { token: staff.token, method: "POST", body }), 400, "VALIDATION_ERROR");

    expect(await ok(api(`/store/customers/${created.id}/contact`, { token: staff.token }))).toEqual({ phone: number, email: "maria@example.test", cpf: document });
    expect(await prisma.auditLog.count({ where: { entityId: created.id, action: "store.customer.contact.read" } })).toBe(1);
    const edit = (body: object) => api(`/store/customers/${created.id}`, { token: staff.token, method: "PATCH", body });
    for (const contact of [null, { ...complete, cpf: undefined }, { ...complete, phone: undefined }, { ...complete, email: undefined }]) await fails(edit({ contact }), 400, "VALIDATION_ERROR");
    // Gravar o proprio CPF de novo nao e repeticao; o de outra pessoa e.
    await ok(edit({ contact: { ...complete, cpf: document } }));
    const neighbor = await newCustomer(staff.token);
    expect(await fails(api(`/store/customers/${neighbor.id}`, { token: staff.token, method: "PATCH", body: { contact: fullContact({ cpf: document }) } }), 409, "CUSTOMER_CPF_IN_USE"))
      .toEqual({ customer: { id: created.id, name: "José da Conceição" } });
    expect(await ok(edit({ name: "Ana Nova" }))).toMatchObject({ name: "Ana Nova", complete: true, cpfLastFour: document.slice(-4) });
    expect(await search("ana nova")).toContain(created.id);
  });

  it("venda exige cliente, e cadastro antigo so vende depois de completo", async () => {
    const staff = await account("STAFF");
    const variantId = await product(1_000);
    const items = [{ variantId, quantity: 1 }];
    await fails(sell(staff.token, items, 1_000, { customerId: undefined }), 400, "VALIDATION_ERROR");
    await fails(sell(staff.token, items, 1_000, { customerId: null }), 400, "VALIDATION_ERROR");
    const old = await prisma.storeCustomer.create({ data: { name: "Cadastro Antigo", searchName: "cadastro antigo", phoneHash: randomUUID().repeat(2).slice(0, 64), phoneLastFour: "1234" } });
    expect(await ok(api(`/store/customers/${old.id}`, { token: staff.token }))).toMatchObject({ complete: false, cpfLastFour: null });
    const key = randomUUID();
    await fails(sell(staff.token, items, 1_000, { customerId: old.id }, key), 409, "CUSTOMER_INCOMPLETE");
    expect(await prisma.order.count({ where: { customerId: old.id } })).toBe(0);
    expect((await prisma.productVariant.findUniqueOrThrow({ where: { id: variantId } })).onHandQuantity).toBe(10);
    // Mudar so o nome continua valendo, e nao completa o cadastro.
    expect(await ok(api(`/store/customers/${old.id}`, { token: staff.token, method: "PATCH", body: { name: "Cadastro Renomeado" } }))).toMatchObject({ complete: false });
    expect(await ok(api(`/store/customers/${old.id}`, { token: staff.token, method: "PATCH", body: { contact: fullContact() } }))).toMatchObject({ complete: true });
    expect(await ok(sell(staff.token, items, 1_000, { customerId: old.id }, key), 201)).toMatchObject({ customer: { id: old.id } });
  });

  it("CPF nao aparece na auditoria nem na resposta da venda", async () => {
    const staff = await account("STAFF");
    const document = cpf();
    const customer = await newCustomer(staff.token, "Discreta", phone(), document);
    await ok(api(`/store/customers/${customer.id}/contact`, { token: staff.token }));
    const sale = await ok(sell(staff.token, [{ variantId: await product(1_000), quantity: 1 }], 1_000, { customerId: customer.id }), 201);
    const found = await api("/store/customers/search", { token: staff.token, method: "POST", body: { text: document } });
    const audit = await prisma.auditLog.findMany({ where: { actorUserId: staff.id }, select: { action: true, entityId: true, metadata: true } });
    expect(audit.length).toBeGreaterThan(2);
    expect(found.body.data).toHaveLength(1);
    expect(JSON.stringify([sale, audit, found.body])).not.toContain(document);
  });

  it("pagina do mais novo para o mais antigo, sem repetir", async () => {
    const staff = await account("STAFF");
    const tag = randomUUID();
    for (const n of [1, 2, 3]) await ok(api("/store/customers", { token: staff.token, method: "POST", body: { name: `${tag} ${n}`, contact: fullContact() } }), 201);
    const page = (after?: string) => api("/store/customers/search", { token: staff.token, method: "POST", body: { text: tag, limit: 2, ...(after && { after }) } });
    const first = (await page()).body;
    const second = (await page(first.meta!.nextCursor!)).body;
    expect([...first.data, ...second.data].map((c: { name: string }) => c.name.at(-1))).toEqual(["3", "2", "1"]);
    expect(second.meta!.nextCursor).toBeNull();
  });

  it("so gerente e proprietario removem, e a venda fica sem os dados da pessoa", async () => {
    const [staff, manager] = [await account("STAFF"), await account("MANAGER")];
    const [customer, variantId] = [await newCustomer(staff.token), await product(2_000)];
    const sale = await ok(sell(staff.token, [{ variantId, quantity: 1 }], 2_000, { customerId: customer.id }), 201);
    const remove = (token: string) => api(`/store/customers/${customer.id}`, { token, method: "DELETE" });
    expect((await remove(staff.token)).status).toBe(403);
    const warranty = await ok(api("/store/warranties", { token: staff.token, method: "POST", body: { orderId: sale.id, orderItemId: sale.items[0].id, reason: "Teste de garantia" } }), 201);
    await fails(remove(manager.token), 409, "CUSTOMER_HAS_OPEN_WARRANTY");
    await ok(api(`/store/warranties/${warranty.id}/status`, { token: manager.token, method: "PATCH", body: { status: "CANCELLED", resolution: "Cancelada no teste" } }));
    expect((await remove(manager.token)).status).toBe(204);
    expect(await prisma.storeCustomer.findUniqueOrThrow({ where: { id: customer.id } }))
      .toMatchObject({ name: "Cliente removido", contactCiphertext: null, phoneHash: null, phoneLastFour: null, cpfHash: null, cpfLastFour: null });
    expect((await ok(api(`/store/sales/${sale.id}`, { token: staff.token }))).customer.name).toBe("Cliente removido");
    await fails(sell(staff.token, [{ variantId, quantity: 1 }], 2_000, { customerId: customer.id }), 404, "CUSTOMER_NOT_FOUND");
    await fails(api(`/store/customers/${customer.id}`, { token: staff.token, method: "PATCH", body: { name: "Voltou" } }), 404, "CUSTOMER_NOT_FOUND");
  });
});

describe("desconto e pontos", () => {
  it("cobra o total com desconto, credita pontos do que foi pago e nao repete na mesma chave", async () => {
    const staff = await account("STAFF");
    const [customer, variantId] = [await newCustomer(staff.token), await product(5_500)];
    const items = [{ variantId, quantity: 2 }];
    const extra = { customerId: customer.id, discountCents: 1_001 };
    expect(await fails(sell(staff.token, items, 11_000, extra), 409, "SALE_PRICE_CHANGED")).toEqual({ totalCents: 9_999, subtotalCents: 11_000, currency: "BRL" });
    await fails(sell(staff.token, items, 1, { discountCents: 11_000 }), 409, "DISCOUNT_TOO_HIGH");
    const key = randomUUID();
    const sale = await ok(sell(staff.token, items, 9_999, extra, key), 201);
    expect(sale).toMatchObject({ subtotalCents: 11_000, discountCents: 1_001, totalCents: 9_999, loyaltyPoints: 9, customer: { id: customer.id } });
    expect(await ok(sell(staff.token, items, 9_999, extra, key))).toMatchObject({ id: sale.id, loyaltyPoints: 9 });
    await fails(sell(staff.token, items, 9_999, { ...extra, customerId: await buyer() }, key), 409, "IDEMPOTENCY_CONFLICT");

    expect(await ok(api(`/store/customers/${customer.id}`, { token: staff.token }))).toMatchObject({ points: 9, salesCount: 1 });
    expect((await prisma.cashMovement.findFirstOrThrow({ where: { orderId: sale.id } })).amountCents).toBe(9_999);
    expect((await prisma.payment.findUniqueOrThrow({ where: { orderId: sale.id } })).amountCents).toBe(9_999);
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entityId: sale.id, action: "store.sale.record" } })).metadata).toEqual({ discountCents: 1_001 });
    expect(await ok(api(`/store/sales?customerId=${customer.id}`, { token: staff.token }))).toHaveLength(1);
    const other = await account("STAFF");
    expect(await ok(api(`/store/sales?customerId=${customer.id}`, { token: other.token }))).toHaveLength(0);
    expect(await ok(api(`/store/customers/${customer.id}/loyalty`, { token: other.token }))).toMatchObject([{ kind: "EARN", points: 9, order: null }]);
  });

  it("na devolucao parcial reparte o desconto e estorna os pontos ate zerar", async () => {
    const owner = await account("ADMIN");
    const [customer, variantId] = [await newCustomer(owner.token), await product(1_000)];
    const sale = await ok(sell(owner.token, [{ variantId, quantity: 3 }], 2_999, { customerId: customer.id, discountCents: 1 }), 201);
    expect(sale.loyaltyPoints).toBe(2);
    const line = [{ orderItemId: sale.items[0].id, quantity: 1, disposition: "RESTOCK" }];
    const amounts: number[] = [];
    const points: number[] = [];
    for (let turn = 0; turn < 3; turn++) {
      const key = randomUUID();
      const result = await ok(giveBack(owner.token, sale.id, line, key));
      const again = await ok(giveBack(owner.token, sale.id, line, key));
      expect(again.refund.id).toBe(result.refund.id);
      amounts.push(result.refund.amountCents);
      points.push(result.sale.loyaltyPoints);
      expect(result.sale.items[0].returnedQuantity).toBe(turn + 1);
    }
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(2_999);
    expect(amounts).toEqual([999, 1_000, 1_000]);
    expect(points).toEqual([2, 1, 0]);
    await fails(giveBack(owner.token, sale.id, line), 409, "SALE_CANNOT_REFUND");
    const statement = await ok(api(`/store/customers/${customer.id}/loyalty`, { token: owner.token }));
    expect(statement.map((e: { points: number }) => e.points)).toEqual([-1, -1, 2]);
    expect((await ok(api(`/store/customers/${customer.id}`, { token: owner.token }))).points).toBe(0);
  });

  it("no estorno total devolve o que foi pago e estorna os pontos", async () => {
    const owner = await account("ADMIN");
    const variantId = await product(10_000);
    const sale = await ok(sell(owner.token, [{ variantId, quantity: 1 }], 7_500, { discountCents: 2_500 }), 201);
    expect(sale).toMatchObject({ loyaltyPoints: 7, customer: { id: await buyer() } });
    await ok(api(`/store/sales/${sale.id}/refund`, { token: owner.token, method: "POST", body: { reason: "Devolucao de teste", refundCompleted: true, itemsReceivedAndSellable: true } }));
    expect((await prisma.cashMovement.findFirstOrThrow({ where: { orderId: sale.id, kind: "REFUND" } })).amountCents).toBe(7_500);
    expect((await prisma.loyaltyEntry.aggregate({ where: { orderId: sale.id }, _sum: { points: true } }))._sum.points).toBe(0);
  });
});
