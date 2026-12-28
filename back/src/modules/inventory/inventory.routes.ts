import { Router } from "express";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { escapeLike } from "../../lib/text.js";
import { allowRoles, requireAuth } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { dateFields, periodError, saleCursor, validPeriod } from "../store/store.schemas.js";
import { findStockMovements, type StockMovementSearch } from "./inventory.movements.js";
import { adjustInventory, applyInventoryCount, recordDisposition } from "./inventory.service.js";

export const inventoryRouter = Router();
inventoryRouter.use(requireAuth, allowRoles(UserRole.STAFF, UserRole.MANAGER, UserRole.ADMIN));
const manage = allowRoles(UserRole.MANAGER, UserRole.ADMIN);
const unitSelect = { id: true, identifierLastFour: true, status: true, createdAt: true } as const;
const reason = z.string().trim().min(5).max(300);
const unitIds = z.array(z.uuid()).max(1_000);
const variantParams = z.object({ id: z.uuid() });

function maskUnit<T extends { identifierLastFour: string }>(unit: T) {
  return { ...unit, identifier: `****${unit.identifierLastFour}` };
}

inventoryRouter.get("/", async (request, response) => {
  const search = escapeLike(z.string().trim().max(120).catch("").parse(request.query.search));
  const items = await prisma.productVariant.findMany({
    where: search ? { OR: [
      { sku: { contains: search, mode: "insensitive" } },
      { name: { contains: search, mode: "insensitive" } },
      { product: { name: { contains: search, mode: "insensitive" } } },
    ] } : undefined,
    include: {
      product: { select: { name: true, brand: true } },
      inventoryUnits: { select: unitSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50 },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 100,
  });
  response.json({ data: items.map((item) => ({
    ...item, costCents: request.auth!.role === UserRole.STAFF ? undefined : item.costCents,
    availableQuantity: item.onHandQuantity - item.reservedQuantity,
    inventoryUnits: item.inventoryUnits.map(maskUnit),
  })) });
});

inventoryRouter.get("/variants/:id/units", validate(z.object({
  params: variantParams, query: z.object({ after: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }),
})), async (request, response) => {
  const { id } = variantParams.parse(request.params);
  const { after, limit } = request.query as unknown as { after?: string; limit: number };
  if (!await prisma.productVariant.findUnique({ where: { id }, select: { id: true } })) {
    throw new AppError(404, "VARIANT_NOT_FOUND", "Variacao nao encontrada.");
  }
  const rows = await prisma.inventoryUnit.findMany({
    where: { variantId: id, id: after ? { gt: after } : undefined },
    orderBy: { id: "asc" }, select: unitSelect, take: limit + 1,
  });
  const page = rows.slice(0, limit);
  response.json({ data: page.map(maskUnit), meta: { nextCursor: rows.length > limit ? page.at(-1)?.id : null } });
});

const movementSchema = z.object({ query: z.object({
  ...dateFields, after: saleCursor.optional(), variantId: z.uuid().toLowerCase().optional(),
  direction: z.enum(["in", "out"]).optional(), limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict().refine(validPeriod, { message: periodError, path: ["to"] }) });

inventoryRouter.get("/movements", manage, validate(movementSchema), async (request, response) => {
  response.json(await findStockMovements(request.query as unknown as StockMovementSearch));
});

const adjustmentSchema = z.object({ body: z.object({
  variantId: z.uuid(), quantity: z.number().int().min(-1_000).max(1_000).refine((value) => value !== 0), reason,
  identifiers: z.array(z.string().trim().min(8).max(80)).max(1_000).optional(), unitIds: unitIds.optional(),
}).strict() });

inventoryRouter.post("/adjustments", ...(env.staffOnly ? [manage] : []), validate(adjustmentSchema), async (request, response) => {
  const data = await adjustInventory(request.body, { userId: request.auth!.userId, ipAddress: request.ip });
  response.status(201).json({ data: { ...data, costCents: request.auth!.role === UserRole.STAFF ? undefined : data.costCents } });
});

const dispositionSchema = z.object({ body: z.object({
  variantId: z.uuid(), kind: z.enum(["LOSS", "DAMAGE", "RECOVERY"]),
  quantity: z.number().int().min(1).max(1_000), reason, unitIds: unitIds.optional(),
}).strict() });

inventoryRouter.post("/dispositions", manage, validate(dispositionSchema), async (request, response) => {
  const data = await recordDisposition(request.body, { userId: request.auth!.userId, ipAddress: request.ip });
  response.status(201).json({ data });
});

const countSchema = z.object({ body: z.object({
  variantId: z.uuid(), reason, unitIds: z.array(z.uuid()).max(10_000).optional(),
  countedQuantity: z.number().int().nonnegative().max(2_147_483_647),
  expectedStockVersion: z.number().int().nonnegative().max(2_147_483_647),
}).strict() });

inventoryRouter.post("/counts", manage, validate(countSchema), async (request, response) => {
  const data = await applyInventoryCount(request.body, { userId: request.auth!.userId, ipAddress: request.ip });
  response.status(201).json({ data });
});
