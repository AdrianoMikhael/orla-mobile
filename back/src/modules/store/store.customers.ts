import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { personalFingerprint } from "../../lib/privacy.crypto.js";
import { normalizeTaxId, taxIdKind } from "../../lib/tax-id.js";
import { escapeLike } from "../../lib/text.js";
import { readPrivateJson, savePrivateJson } from "../../lib/private-fields.js";
import { allowRoles } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { storeRoles } from "../auth/auth.roles.js";
import { email } from "../auth/auth.schemas.js";
import { lockStaffSession } from "../auth/auth.staff.js";

// Clientes do balcao. As rotas ficam atras de requireAuth e allowRoles do storeRouter.
export const customersRouter = Router();
const managers = ["MANAGER", "ADMIN"] as const;

/** So digitos, sem o 55 do Brasil: o mesmo telefone escrito de formas diferentes e um so. */
export const phoneDigits = (text: string) => text.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
export const searchable = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Ha escritas em que tirar o acento aumenta o texto. A coluna guarda 160 caracteres. */
const searchName = (name: string) => [...searchable(name)].slice(0, 160).join("");
const phoneHash = (digits: string) => personalFingerprint("customer-phone", digits);
const cpfHash = (cpf: string) => personalFingerprint("customer-cpf", cpf);

const id = z.uuid().toLowerCase();
const params = z.object({ id });
/** Vai sempre inteiro: assim nenhuma edicao apaga um dos dados. */
const contact = z.object({
  phone: z.string().trim().max(30).regex(/^[+()\d\s-]+$/).refine((value) => /^\d{10,11}$/.test(phoneDigits(value)), {
    message: "Informe o telefone com DDD.",
  }),
  email,
  cpf: z.string().max(30).transform(normalizeTaxId).refine((value) => taxIdKind(value) === "CPF", { message: "CPF invalido." }),
}).strict();
const customer = z.object({ name: z.string().trim().min(2).max(160), contact }).strict();
// Nome e telefone vao no corpo, e nao no endereco, para nao parar em historico e registros de acesso.
const search = z.object({
  text: z.string().trim().min(1).max(100).optional(), after: id.optional(), limit: z.number().int().min(1).max(50).default(20),
}).strict();
const statement = z.object({ after: id.optional(), limit: z.coerce.number().int().min(1).max(50).default(20) }).strict();

type Contact = z.infer<typeof contact>;
const publicCustomer = { id: true, name: true, phoneLastFour: true, cpfLastFour: true, createdAt: true, erasedAt: true } satisfies Prisma.StoreCustomerSelect;
type PublicCustomer = Prisma.StoreCustomerGetPayload<{ select: typeof publicCustomer }>;

const contactContext = (customerId: string) => `store-customer-contact:${customerId}`;
function contactFields(customerId: string, value: Contact) {
  const digits = phoneDigits(value.phone);
  return {
    contactCiphertext: savePrivateJson(contactContext(customerId), value),
    phoneHash: phoneHash(digits), phoneLastFour: digits.slice(-4), cpfHash: cpfHash(value.cpf), cpfLastFour: value.cpf.slice(-4),
  };
}

/** O CPF do cadastro, para a nota. */
export function customerCpf(row: { id: string; contactCiphertext: string | null } | null) {
  return row ? (readPrivateJson(contactContext(row.id), row.contactCiphertext, {}) as Partial<Contact>).cpf : undefined;
}

/** Saldo e compras saem dos registros; nada disso fica gravado no cliente. */
async function withTotals(rows: PublicCustomer[]) {
  const ids = rows.map((row) => row.id);
  const [points, sales] = await Promise.all([
    prisma.loyaltyEntry.groupBy({ by: ["customerId"], where: { customerId: { in: ids } }, _sum: { points: true } }),
    prisma.order.groupBy({ by: ["customerId"], where: { customerId: { in: ids } }, _count: { _all: true }, _max: { createdAt: true } }),
  ]);
  const balance = new Map(points.map((row) => [row.customerId, row._sum.points ?? 0]));
  const orders = new Map(sales.map((row) => [row.customerId, row]));
  return rows.map((row) => ({
    ...row, complete: row.cpfLastFour !== null, points: balance.get(row.id) ?? 0,
    salesCount: orders.get(row.id)?._count._all ?? 0, lastSaleAt: orders.get(row.id)?._max.createdAt ?? null,
  }));
}

const notFound = () => new AppError(404, "CUSTOMER_NOT_FOUND", "Cliente nao encontrado.");

/** Usado na venda: segura o cadastro ate o fim, para nao vender a quem esta sendo removido. Cadastro antigo precisa ser completado antes. */
export async function ensureCustomer(tx: Prisma.TransactionClient, customerId: string) {
  const rows = await tx.$queryRaw<{ complete: boolean }[]>`
    SELECT "cpfHash" IS NOT NULL AS complete FROM "StoreCustomer" WHERE id = ${customerId}::uuid AND "erasedAt" IS NULL FOR SHARE`;
  if (!rows.length) throw notFound();
  if (!rows[0]!.complete) throw new AppError(409, "CUSTOMER_INCOMPLETE", "Complete telefone, e-mail e CPF do cliente antes de vender.");
}

async function lockCustomer(tx: Prisma.TransactionClient, customerId: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "StoreCustomer" WHERE id = ${customerId}::uuid AND "erasedAt" IS NULL FOR UPDATE`;
  if (!rows.length) throw notFound();
}

/** CPF e telefone sao unicos. Repetir um cadastro sem resposta cai aqui e devolve quem ja existe. */
async function uniqueContact<T>(customerId: string, value: Contact | undefined, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (!value || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const select = { id: true, name: true } as const;
    const sameCpf = await prisma.storeCustomer.findUnique({ where: { cpfHash: cpfHash(value.cpf), NOT: { id: customerId } }, select });
    if (sameCpf) throw new AppError(409, "CUSTOMER_CPF_IN_USE", "Este CPF ja e de outro cliente.", { customer: sameCpf });
    const owner = await prisma.storeCustomer.findUnique({ where: { phoneHash: phoneHash(phoneDigits(value.phone)) }, select });
    throw new AppError(409, "CUSTOMER_PHONE_IN_USE", "Este telefone ja e de outro cliente.", owner ? { customer: owner } : undefined);
  }
}

customersRouter.post("/search", validate(z.object({ body: search })), async (request, response) => {
  const { text, after, limit } = request.body as z.infer<typeof search>;
  const digits = text ? phoneDigits(text) : "";
  const onlyPhone = !!text && /^[+()\d\s-]+$/.test(text);
  const cpf = text ? normalizeTaxId(text) : "";
  // Onze numeros podem ser CPF ou celular: procura nos dois.
  const match: Prisma.StoreCustomerWhereInput = !text ? {}
    : taxIdKind(cpf) === "CPF" ? { OR: [{ cpfHash: cpfHash(cpf) }, { phoneHash: phoneHash(cpf) }] }
    : onlyPhone && digits.length === 4 ? { phoneLastFour: digits }
    : onlyPhone ? { phoneHash: phoneHash(digits) }
    : { searchName: { contains: escapeLike(searchable(text)) } };
  const rows = await prisma.storeCustomer.findMany({
    where: { ...match, erasedAt: null }, select: publicCustomer, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1, ...(after && { cursor: { id: after }, skip: 1 }),
  });
  const page = rows.slice(0, limit);
  response.json({ data: await withTotals(page), meta: { nextCursor: rows.length > limit ? page.at(-1)!.id : null } });
});

customersRouter.post("/", validate(z.object({ body: customer })), async (request, response) => {
  const actor = request.auth!;
  const input = request.body as z.infer<typeof customer>;
  const key = request.get("idempotency-key");
  if (key !== undefined && !/^[A-Za-z0-9_-]{8,120}$/.test(key)) {
    throw new AppError(400, "INVALID_IDEMPOTENCY_KEY", "Envie Idempotency-Key com 8 a 120 letras, numeros, hifens ou sublinhados.");
  }
  // So a chave diz que a segunda tentativa e o mesmo cadastro, e nao um CPF repetido.
  const once = key === undefined ? undefined : {
    idempotencyKey: personalFingerprint("customer-key", key),
    requestHash: personalFingerprint("customer-create", JSON.stringify([
      input.name, phoneDigits(input.contact.phone), input.contact.email, input.contact.cpf,
    ])),
  };
  const customerId = randomUUID();
  const { row: data, replayed } = await uniqueContact(customerId, input.contact, () => prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, storeRoles);
    const previous = once && await tx.storeCustomer.findUnique({
      where: { createdById_idempotencyKey: { createdById: actor.userId, idempotencyKey: once.idempotencyKey } },
      select: { ...publicCustomer, requestHash: true },
    });
    if (previous) {
      const { requestHash, ...row } = previous;
      if (requestHash !== once.requestHash) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "Esta chave ja foi usada para outro cadastro.");
      return { row, replayed: true };
    }
    const created = await tx.storeCustomer.create({ data: {
      id: customerId, name: input.name, searchName: searchName(input.name), createdById: actor.userId, ...once, ...contactFields(customerId, input.contact),
    }, select: publicCustomer });
    await tx.auditLog.create({ data: { actorUserId: actor.userId, action: "store.customer.create", entity: "StoreCustomer", entityId: customerId } });
    return { row: created, replayed: false };
  }));
  response.status(replayed ? 200 : 201).json({ data: (await withTotals([data]))[0] });
});

customersRouter.get("/:id", validate(z.object({ params })), async (request, response) => {
  const row = await prisma.storeCustomer.findUnique({ where: params.parse(request.params), select: publicCustomer });
  if (!row) throw notFound();
  response.json({ data: (await withTotals([row]))[0] });
});

customersRouter.get("/:id/contact", validate(z.object({ params })), async (request, response) => {
  const { id: customerId } = params.parse(request.params);
  const data = await prisma.$transaction(async (tx) => {
    const row = await tx.storeCustomer.findUnique({ where: { id: customerId, erasedAt: null }, select: { contactCiphertext: true } });
    if (!row) throw notFound();
    await tx.auditLog.create({ data: {
      actorUserId: request.auth!.userId, action: "store.customer.contact.read", entity: "StoreCustomer", entityId: customerId,
    } });
    return readPrivateJson(contactContext(customerId), row.contactCiphertext, {});
  });
  response.json({ data });
});

customersRouter.get("/:id/loyalty", validate(z.object({ params, query: statement })), async (request, response) => {
  const { id: customerId } = params.parse(request.params);
  const { after, limit } = request.query as unknown as z.infer<typeof statement>;
  const actor = request.auth!;
  if (!await prisma.storeCustomer.findUnique({ where: { id: customerId }, select: { id: true } })) throw notFound();
  const rows = await prisma.loyaltyEntry.findMany({
    where: { customerId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1, ...(after && { cursor: { id: after }, skip: 1 }),
    select: { id: true, kind: true, points: true, createdAt: true, order: { select: { id: true, number: true, userId: true } } },
  });
  const page = rows.slice(0, limit);
  response.json({
    // Atendente so abre as proprias vendas: nas outras ve os pontos, sem o numero.
    data: page.map(({ order: { userId, ...order }, ...entry }) => ({ ...entry, order: actor.role !== "STAFF" || userId === actor.userId ? order : null })),
    meta: { nextCursor: rows.length > limit ? page.at(-1)!.id : null },
  });
});

customersRouter.patch("/:id", validate(z.object({ params, body: customer.partial() })), async (request, response) => {
  const { id: customerId } = params.parse(request.params);
  const actor = request.auth!;
  const input = request.body as Partial<z.infer<typeof customer>>;
  const data = await uniqueContact(customerId, input.contact, () => prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, storeRoles);
    await lockCustomer(tx, customerId);
    const updated = await tx.storeCustomer.update({ where: { id: customerId }, data: {
      ...(input.name && { name: input.name, searchName: searchName(input.name) }), ...(input.contact && contactFields(customerId, input.contact)),
    }, select: publicCustomer });
    await tx.auditLog.create({ data: {
      actorUserId: actor.userId, action: "store.customer.update", entity: "StoreCustomer", entityId: customerId,
      metadata: { contactChanged: input.contact !== undefined },
    } });
    return updated;
  }));
  response.json({ data: (await withTotals([data]))[0] });
});

// Apaga os dados pessoais. Vendas e pontos ficam, sem dizer de quem sao.
customersRouter.delete("/:id", allowRoles(...managers), validate(z.object({ params })), async (request, response) => {
  const { id: customerId } = params.parse(request.params);
  const actor = request.auth!;
  await prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, managers);
    await lockCustomer(tx, customerId);
    const open = await tx.warrantyCase.count({
      where: { order: { customerId }, status: { notIn: ["COMPLETED", "REJECTED", "CANCELLED"] } },
    });
    if (open) throw new AppError(409, "CUSTOMER_HAS_OPEN_WARRANTY", "Encerre a garantia aberta antes de remover o cliente.");
    await tx.storeCustomer.update({ where: { id: customerId }, data: {
      name: "Cliente removido", searchName: "", contactCiphertext: null, phoneHash: null, phoneLastFour: null, cpfHash: null, cpfLastFour: null, requestHash: null, erasedAt: new Date(),
    } });
    // O CPF da nota sai junto. Na nota ja enviada ao governo ele fica, por obrigacao fiscal.
    await tx.invoice.updateMany({ where: { order: { customerId }, fiscalStatus: { in: ["NOT_REQUESTED", "REJECTED"] } }, data: {
      recipientCiphertext: null, recipientLastFour: null, recipientKind: null,
    } });
    await tx.auditLog.create({ data: { actorUserId: actor.userId, action: "store.customer.erase", entity: "StoreCustomer", entityId: customerId } });
  });
  response.status(204).end();
});
