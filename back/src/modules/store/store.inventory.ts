import type { Prisma } from "@prisma/client";
import { sha256 } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { escapeLike } from "../../lib/text.js";
import { AppError } from "../../middlewares/errors.js";
import { normalizeIdentifier, stockFingerprint } from "../inventory/inventory.identifiers.js";
import type { ItemScan, ItemSearch } from "./store.schemas.js";

const variantSelect = {
  id: true, sku: true, name: true, priceCents: true, tracking: true, identifierKind: true,
  onHandQuantity: true, reservedQuantity: true,
  product: { select: { name: true, brand: true, category: { select: { name: true, slug: true } } } },
} satisfies Prisma.ProductVariantSelect;

function itemView({ onHandQuantity, reservedQuantity, ...item }: Prisma.ProductVariantGetPayload<{ select: typeof variantSelect }>) {
  return { ...item, availableQuantity: Math.max(0, onHandQuantity - reservedQuantity) };
}

export async function findStoreItems(input: ItemSearch) {
  const prefix = input.search && escapeLike(input.search);
  const search = prefix ? { startsWith: prefix, mode: "insensitive" as const } : undefined;
  const stock = prisma.productVariant.fields.reservedQuantity;
  const rows = await prisma.productVariant.findMany({
    where: {
      id: input.after ? { gt: input.after } : undefined,
      active: true, sku: input.sku, tracking: input.tracking,
      onHandQuantity: input.available === undefined ? undefined : input.available ? { gt: stock } : { lte: stock },
      product: { active: true, deletedAt: null, category: { active: true, slug: input.category } },
      OR: search ? [{ sku: search }, { name: search }, { product: { name: search } }, { product: { brand: search } }] : undefined,
    },
    select: variantSelect, orderBy: { id: "asc" }, take: input.limit + 1,
  });
  const page = rows.slice(0, input.limit);
  return { data: page.map(itemView), meta: { nextCursor: rows.length > input.limit ? page.at(-1)!.id : null } };
}

export async function scanInventoryUnit(input: ItemScan) {
  const identifier = normalizeIdentifier(input.identifier, input.kind);
  const unit = await prisma.inventoryUnit.findFirst({
    where: {
      identifierHash: { in: [stockFingerprint("identifier", identifier), sha256(identifier)] },
      variant: { active: true, identifierKind: input.kind, product: { active: true, deletedAt: null, category: { active: true } } },
    },
    select: { id: true, status: true, identifierLastFour: true, variant: { select: variantSelect } },
  });
  if (!unit) throw new AppError(404, "UNIT_NOT_FOUND", "Unidade nao encontrada.");
  return {
    unitId: unit.id, status: unit.status, identifier: `****${unit.identifierLastFour}`, item: itemView(unit.variant),
  };
}
