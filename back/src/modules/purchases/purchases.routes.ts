import { Router } from "express";
import { PurchaseOrderStatus, UserRole } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { escapeLike } from "../../lib/text.js";
import { readPrivateJson } from "../../lib/private-fields.js";
import { allowRoles, requireAuth } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { cancelPurchase, createPurchase, presentPurchase, purchaseView, receivePurchase, returnPurchaseItems } from "./purchases.service.js";

export const purchasesRouter = Router();
purchasesRouter.use(requireAuth, allowRoles(UserRole.MANAGER, UserRole.ADMIN));

const params = z.object({ id: z.uuid() });
const quantity = z.number().int().min(1).max(10_000);
const identifiers = z.array(z.string().trim().min(8).max(80)).max(1_000);
const keySchema = z.string().min(8).max(120);

const createSchema = z.object({ body: z.object({
  supplierId: z.uuid(),
  expectedAt: z.iso.datetime().optional(),
  notes: z.string().trim().max(2000).optional(),
  items: z.array(z.object({
    variantId: z.uuid(), quantity, unitCostCents: z.number().int().min(0).max(100_000_000),
  }).strict()).min(1).max(100),
}).strict() });

purchasesRouter.post("/", validate(createSchema), async (request, response) => {
  const raw = request.get("idempotency-key")?.trim();
  if ((env.staffOnly || raw !== undefined) && !/^[A-Za-z0-9_-]{8,120}$/.test(raw ?? "")) {
    throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Informe Idempotency-Key para criar a compra.");
  }
  const result = await createPurchase({ ...request.body, key: raw }, { userId: request.auth!.userId, ipAddress: request.ip });
  response.status(201).json({ data: presentPurchase(result) });
});

const queryPurchases = z.object({ query: z.object({
  supplierId: z.uuid().optional(), status: z.enum(PurchaseOrderStatus).optional(),
  from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30), after: z.uuid().optional(),
}).strict().refine(({ from, to }) => !from || !to || new Date(from) < new Date(to), { path: ["to"], message: "Periodo invalido." }) });

purchasesRouter.get("/", validate(queryPurchases), async (request, response) => {
  const { supplierId, status, from, to, after, limit } = request.query as unknown as z.infer<typeof queryPurchases>["query"];
  const purchases = await prisma.purchaseOrder.findMany({
    where: { supplierId, status, createdAt: { gte: from ? new Date(from) : undefined, lt: to ? new Date(to) : undefined } },
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    include: { ...purchaseView, items: { include: { variant: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
  });
  const data = purchases.slice(0, limit).map(presentPurchase);
  response.json({ data, meta: { nextCursor: purchases.length > limit ? data.at(-1)!.id : null } });
});

purchasesRouter.get("/suppliers", async (request, response) => {
  const search = escapeLike(z.string().trim().max(120).catch("").parse(request.query.search));
  const suppliers = await prisma.supplier.findMany({
    where: { active: true, name: search ? { contains: search, mode: "insensitive" } : undefined },
    select: { id: true, name: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 100,
  });
  response.json({ data: suppliers });
});

purchasesRouter.get("/suppliers/:id/contact", validate(z.object({ params })), async (request, response) => {
  const { id } = params.parse(request.params);
  const contact = await prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.findUnique({
      where: { id }, select: { contactCiphertext: true, email: true, phone: true },
    });
    if (!supplier) throw new AppError(404, "SUPPLIER_NOT_FOUND", "Fornecedor nao encontrado.");
    const { contactCiphertext, email, phone } = supplier;
    const data = readPrivateJson(`supplier-contact:${id}`, contactCiphertext, { email, phone });
    await tx.auditLog.create({ data: {
      actorUserId: request.auth!.userId, action: "purchase.supplier_contact.read", entity: "Supplier", entityId: id,
    } });
    return data;
  });
  response.json({ data: contact });
});

purchasesRouter.get("/:id", validate(z.object({ params })), async (request, response) => {
  const purchase = await prisma.purchaseOrder.findUniqueOrThrow({ where: params.parse(request.params), include: purchaseView });
  response.json({ data: presentPurchase(purchase) });
});

purchasesRouter.post("/:id/cancel", validate(z.object({ params })), async (request, response) => {
  response.json({ data: presentPurchase(await cancelPurchase(params.parse(request.params).id, {
    userId: request.auth!.userId, ipAddress: request.ip,
  })) });
});

const receiveBody = z.object({
  items: z.array(z.object({ variantId: z.uuid(), quantity, identifiers: identifiers.optional() }).strict()).min(1).max(100).optional(),
  serializedItems: z.array(z.object({ variantId: z.uuid(), identifiers: identifiers.min(1) }).strict()).max(100).default([]),
}).strict().superRefine((body, ctx) => {
  if (body.items && body.serializedItems.length) {
    ctx.addIssue({ code: "custom", path: ["items"], message: "Use apenas um formato de recebimento por requisicao." });
  }
  if ((body.items ?? body.serializedItems).reduce((total, line) => total + (line.identifiers?.length ?? 0), 0) > 3_000) {
    ctx.addIssue({ code: "custom", message: "Envie no maximo 3000 identificadores por recebimento." });
  }
}).default({ serializedItems: [] });

function operationKey(rawKey: string | undefined, required: boolean) {
  if (!required && rawKey === undefined) return "legacy:full";
  const key = keySchema.safeParse(rawKey?.trim());
  if (!key.success) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Envie Idempotency-Key com 8 a 120 caracteres.");
  return `client:${key.data}`;
}

purchasesRouter.post("/:id/receive", validate(z.object({ params, body: receiveBody })), async (request, response) => {
  const body = request.body as z.infer<typeof receiveBody>;
  const result = await receivePurchase({
    ...body, id: params.parse(request.params).id, key: operationKey(request.get("idempotency-key"), Boolean(body.items)),
  }, { userId: request.auth!.userId, ipAddress: request.ip });
  response.json({ data: presentPurchase(result) });
});

const returnSchema = z.object({ params, body: z.object({
  reason: z.string().trim().min(5).max(300),
  items: z.array(z.object({ variantId: z.uuid(), quantity, unitIds: z.array(z.uuid()).max(1_000).optional() }).strict()).min(1).max(100),
}).strict() });

purchasesRouter.post("/:id/returns", validate(returnSchema), async (request, response) => {
  const result = await returnPurchaseItems({
    ...request.body, id: params.parse(request.params).id, key: operationKey(request.get("idempotency-key"), true),
  }, { userId: request.auth!.userId, ipAddress: request.ip });
  response.json({ data: presentPurchase(result) });
});
