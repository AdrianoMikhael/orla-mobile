import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { escapeLike } from "../../lib/text.js";
import { savePrivateJson } from "../../lib/private-fields.js";
import { allowRoles } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { email } from "../auth/auth.schemas.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import type { AccessContext } from "../auth/auth.tokens.js";
import { lockStockVariant } from "../inventory/inventory.stock.js";

export const catalogAdminRouter = Router();
const managers = ["MANAGER", "ADMIN"] as const;
catalogAdminRouter.use(allowRoles(...managers));

const name = z.string().trim().min(2).max(180);
const slug = z.string().trim().min(2).max(140).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const id = z.object({ id: z.uuid().toLowerCase() });
const active = z.boolean().optional();
const amount = z.number().int().min(0).max(100_000_000);
const category = z.object({ name: name.max(120), slug, active }).strict();
const product = z.object({
  name, slug, active, categoryId: z.uuid(), brand: name.max(120),
  description: z.string().trim().max(2_000).nullable().optional(),
}).strict();
const variantFields = z.object({ name, active, priceCents: amount, costCents: amount, minStock: z.number().int().min(0).max(1_000_000).optional() });
const variant = z.discriminatedUnion("tracking", [
  variantFields.extend({
    tracking: z.literal("QUANTITY"), sku: z.string().trim().min(2).max(80).toUpperCase(),
  }).strict(),
  variantFields.extend({
    tracking: z.literal("SERIALIZED"), sku: z.string().trim().min(2).max(80).toUpperCase(), identifierKind: z.enum(["IMEI", "SERIAL"]),
  }).strict(),
]);
const supplier = z.object({
  name, active, contact: z.object({
    email: email.optional(), phone: z.string().trim().min(8).max(30).regex(/^[+()\d\s-]+$/).optional(),
  }).strict().nullable().optional(),
}).strict();
const search = z.object({ query: z.object({
  search: z.string().trim().min(1).max(100).optional(), productId: z.uuid().optional(),
  after: z.uuid().toLowerCase().optional(), limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict() });
type Search = z.infer<typeof search>["query"];
const safeSupplier = { id: true, name: true, active: true, createdAt: true, updatedAt: true } as const;

function page<T extends { id: string }>(items: T[], limit: number) {
  const data = items.slice(0, limit);
  return { data, meta: { nextCursor: items.length > limit ? data.at(-1)!.id : null } };
}

function searchArgs(query: Search) {
  const text = query.search && escapeLike(query.search);
  return {
    args: { orderBy: { id: "asc" as const }, take: query.limit + 1 },
    where: { id: query.after ? { gt: query.after } : undefined,
      name: text ? { startsWith: text, mode: "insensitive" as const } : undefined },
  };
}

function mutation<T extends { id: string }>(
  actor: AccessContext, entity: string, action: string,
  work: (tx: Prisma.TransactionClient) => Promise<{ data: T; metadata?: Prisma.InputJsonObject }>,
) {
  return prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, managers);
    const { data, metadata } = await work(tx);
    await tx.auditLog.create({ data: { actorUserId: actor.userId, entity, entityId: data.id, action, metadata } });
    return data;
  });
}

async function ensureCategory(tx: Prisma.TransactionClient, categoryId?: string) {
  if (categoryId && !await tx.category.findUnique({ where: { id: categoryId }, select: { id: true } })) {
    throw new AppError(404, "CATEGORY_NOT_FOUND", "Categoria nao encontrada.");
  }
}

catalogAdminRouter.get("/categories", validate(search), async (request, response) => {
  const query = request.query as unknown as Search;
  const { args, where } = searchArgs(query);
  response.json(page(await prisma.category.findMany({ ...args, where }), query.limit));
});

catalogAdminRouter.post("/categories", validate(z.object({ body: category })), async (request, response) => {
  const data = await mutation(request.auth!, "Category", "catalog.category.create", async (tx) => ({
    data: await tx.category.create({ data: request.body }),
  }));
  response.status(201).json({ data });
});

catalogAdminRouter.patch("/categories/:id", validate(z.object({ params: id, body: category.omit({ slug: true }).partial() })), async (request, response) => {
  const data = await mutation(request.auth!, "Category", "catalog.category.update", async (tx) => ({
    data: await tx.category.update({ where: id.parse(request.params), data: request.body }),
  }));
  response.json({ data });
});

catalogAdminRouter.get("/products", validate(search), async (request, response) => {
  const query = request.query as unknown as Search;
  const { args, where } = searchArgs(query);
  response.json(page(await prisma.product.findMany({ ...args, where: { ...where, deletedAt: null } }), query.limit));
});

catalogAdminRouter.post("/products", validate(z.object({ body: product })), async (request, response) => {
  const data = await mutation(request.auth!, "Product", "catalog.product.create", async (tx) => {
    await ensureCategory(tx, request.body.categoryId);
    return { data: await tx.product.create({ data: request.body }) };
  });
  response.status(201).json({ data });
});

catalogAdminRouter.patch("/products/:id", validate(z.object({ params: id, body: product.omit({ slug: true }).partial() })), async (request, response) => {
  const data = await mutation(request.auth!, "Product", "catalog.product.update", async (tx) => {
    await ensureCategory(tx, request.body.categoryId);
    return { data: await tx.product.update({ where: { ...id.parse(request.params), deletedAt: null }, data: request.body }) };
  });
  response.json({ data });
});

catalogAdminRouter.get("/variants", validate(search), async (request, response) => {
  const query = request.query as unknown as Search;
  const { args, where } = searchArgs(query);
  response.json(page(await prisma.productVariant.findMany({ ...args, where: { ...where, productId: query.productId } }), query.limit));
});

catalogAdminRouter.post("/products/:id/variants", validate(z.object({ params: id, body: variant })), async (request, response) => {
  const productId = id.parse(request.params).id;
  const data = await mutation(request.auth!, "ProductVariant", "catalog.variant.create", async (tx) => {
    if (!await tx.product.findUnique({ where: { id: productId, deletedAt: null }, select: { id: true } })) {
      throw new AppError(404, "PRODUCT_NOT_FOUND", "Produto nao encontrado.");
    }
    const created = await tx.productVariant.create({ data: { ...request.body, productId } });
    return { data: created, metadata: { priceCents: created.priceCents } };
  });
  response.status(201).json({ data });
});

catalogAdminRouter.patch("/variants/:id", validate(z.object({ params: id, body: variantFields.partial().strict() })), async (request, response) => {
  const variantId = id.parse(request.params).id;
  const data = await mutation(request.auth!, "ProductVariant", "catalog.variant.update", async (tx) => {
    const before = await lockStockVariant(tx, variantId);
    const updated = await tx.productVariant.update({ where: { id: variantId }, data: request.body });
    return { data: updated, metadata: { previousPriceCents: before.priceCents, priceCents: updated.priceCents } };
  });
  response.json({ data });
});

catalogAdminRouter.get("/suppliers", validate(search), async (request, response) => {
  const query = request.query as unknown as Search;
  const { args, where } = searchArgs(query);
  response.json(page(await prisma.supplier.findMany({ ...args, where, select: safeSupplier }), query.limit));
});

catalogAdminRouter.post("/suppliers", validate(z.object({ body: supplier })), async (request, response) => {
  const { contact, ...input } = request.body as z.infer<typeof supplier>;
  const supplierId = randomUUID();
  const data = await mutation(request.auth!, "Supplier", "catalog.supplier.create", async (tx) => ({
    data: await tx.supplier.create({ data: {
      ...input, id: supplierId, contactCiphertext: contact ? savePrivateJson(`supplier-contact:${supplierId}`, contact) : null,
    }, select: safeSupplier }),
  }));
  response.status(201).json({ data });
});

catalogAdminRouter.patch("/suppliers/:id", validate(z.object({ params: id, body: supplier.partial() })), async (request, response) => {
  const { contact, ...input } = request.body as Partial<z.infer<typeof supplier>>;
  const supplierId = id.parse(request.params).id;
  const contactData = contact === undefined ? {} : {
    contactCiphertext: contact ? savePrivateJson(`supplier-contact:${supplierId}`, contact) : null, email: null, phone: null,
  };
  const data = await mutation(request.auth!, "Supplier", "catalog.supplier.update", async (tx) => ({
    data: await tx.supplier.update({ where: { id: supplierId }, data: { ...input, ...contactData }, select: safeSupplier }),
    metadata: { contactChanged: contact !== undefined },
  }));
  response.json({ data });
});
