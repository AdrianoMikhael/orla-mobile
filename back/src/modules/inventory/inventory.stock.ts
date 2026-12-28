import { Prisma, type InventoryIdentifierKind, type StockMovementType, type StockTracking } from "@prisma/client";
import { MAX_INT4 } from "../../lib/money.js";
import { AppError } from "../../middlewares/errors.js";

export type LockedVariant = {
  id: string; sku: string; name: string; priceCents: number; tracking: StockTracking;
  identifierKind: InventoryIdentifierKind; onHandQuantity: number; reservedQuantity: number;
  stockVersion: number; productName: string; active: boolean;
};

export function lockStockVariants(tx: Prisma.TransactionClient, variantIds: string[]) {
  const ids = [...new Set(variantIds.map((id) => id.toLowerCase()))];
  if (!ids.length) return Promise.resolve([]);
  return tx.$queryRaw<LockedVariant[]>`
    SELECT v.id, v.sku, v.name, v."priceCents", v.tracking, v."identifierKind", v."onHandQuantity", v."reservedQuantity", v."stockVersion",
      p.name AS "productName", (v.active AND p.active AND c.active AND p."deletedAt" IS NULL) AS active
    FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId" JOIN "Category" c ON c.id = p."categoryId"
    WHERE v.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY v.id FOR UPDATE OF v`;
}

export async function lockStockVariant(tx: Prisma.TransactionClient, variantId: string) {
  const [variant] = await lockStockVariants(tx, [variantId]);
  if (!variant) throw new AppError(404, "VARIANT_NOT_FOUND", "Variacao nao encontrada.");
  return variant;
}

export function assertAvailable(variant: LockedVariant, quantity: number) {
  if (quantity > variant.onHandQuantity - variant.reservedQuantity) {
    throw new AppError(409, "INSUFFICIENT_STOCK", "Operacao excede o estoque disponivel.");
  }
}

/** Entrada de estoque: o saldo precisa caber na coluna. */
export function assertStockFits(variant: { onHandQuantity: number }, quantity: number) {
  if (variant.onHandQuantity + quantity > MAX_INT4) {
    throw new AppError(409, "STOCK_LIMIT_EXCEEDED", "O saldo passaria do limite do sistema. Confira a quantidade.");
  }
}

export function unitSelection(ids: string[] | undefined, quantity: number) {
  const normalized = ids?.map((id) => id.toLowerCase());
  if (!normalized || normalized.length !== quantity || new Set(normalized).size !== quantity) {
    throw new AppError(400, "UNIT_IDS_REQUIRED", "Selecione uma unidade diferente para cada item informado.");
  }
  return normalized;
}

export type StockActor = { userId: string; ipAddress?: string };

export function recordStockMovement(tx: Prisma.TransactionClient, data: {
  variantId: string; actor: StockActor; type: StockMovementType; quantity: number; reason?: string;
  referenceType?: string; referenceId?: string; units?: Array<{ id: string; quantity: number }>;
}) {
  const base = {
    variantId: data.variantId, createdById: data.actor.userId, type: data.type, reason: data.reason,
    referenceType: data.referenceType, referenceId: data.referenceId,
  };
  return tx.stockMovement.createMany({
    data: data.units?.length
      ? data.units.map(({ id, quantity }) => ({ ...base, unitId: id, quantity }))
      : [{ ...base, quantity: data.quantity }],
  });
}
