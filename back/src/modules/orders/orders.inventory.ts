import { InventoryUnitStatus, Prisma, StockMovementType, StockTracking } from "@prisma/client";
import { AppError } from "../../middlewares/errors.js";
import { lockStockVariants, unitSelection } from "../inventory/inventory.stock.js";
import type { LockedOrder } from "./orders.state.js";

function inconsistentStock() {
  return new AppError(409, "STOCK_INCONSISTENT", "A reserva do pedido precisa de conferencia no estoque.");
}

async function setUnit(
  tx: Prisma.TransactionClient, unitId: string, variantId: string, from: InventoryUnitStatus, to: InventoryUnitStatus,
) {
  const result = await tx.inventoryUnit.updateMany({ where: { id: unitId, variantId, status: from }, data: { status: to } });
  if (result.count !== 1) throw inconsistentStock();
}

async function findAvailableUnit(tx: Prisma.TransactionClient, variantId: string) {
  return tx.inventoryUnit.findFirst({
    where: { variantId, status: "AVAILABLE" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true },
  });
}

export async function reserveItems(tx: Prisma.TransactionClient, grouped: Map<string, number>) {
  const variants = await lockStockVariants(tx, [...grouped.keys()]);
  if (variants.length !== grouped.size) throw new AppError(400, "INVALID_VARIANT", "Um ou mais itens nao existem.");
  const items = [];
  for (const variant of variants) {
    const quantity = grouped.get(variant.id)!;
    if (!variant.active || variant.onHandQuantity - variant.reservedQuantity < quantity) {
      throw new AppError(409, "INSUFFICIENT_STOCK", `Estoque insuficiente para ${variant.sku}.`);
    }
    let unitId: string | undefined;
    if (variant.tracking === StockTracking.SERIALIZED) {
      if (quantity !== 1) throw new AppError(400, "SERIALIZED_QUANTITY", "Itens serializados devem ser adicionados uma unidade por vez.");
      const unit = await findAvailableUnit(tx, variant.id);
      if (!unit) throw new AppError(409, "SERIALIZED_UNIT_MISSING", `Nenhuma unidade disponivel para ${variant.sku}.`);
      await setUnit(tx, unit.id, variant.id, "AVAILABLE", "RESERVED");
      unitId = unit.id;
    }
    await tx.productVariant.update({
      where: { id: variant.id }, data: { reservedQuantity: { increment: quantity } },
    });
    items.push({
      variantId: variant.id, unitId, productName: variant.productName, variantName: variant.name,
      sku: variant.sku, unitPriceCents: variant.priceCents, quantity, totalCents: variant.priceCents * quantity,
    });
  }
  return items;
}

export async function sellCounterItems(
  tx: Prisma.TransactionClient, requested: Array<{ variantId: string; quantity: number; unitIds?: string[] }>,
) {
  const byVariant = new Map(requested.map((item) => [item.variantId, item]));
  const variants = await lockStockVariants(tx, [...byVariant.keys()]);
  if (variants.length !== byVariant.size) throw new AppError(400, "INVALID_VARIANT", "Um ou mais itens nao existem.");
  const sold = [];
  for (const variant of variants) {
    const { quantity, unitIds } = byVariant.get(variant.id)!;
    if (!variant.active || variant.onHandQuantity - variant.reservedQuantity < quantity) {
      throw new AppError(409, "INSUFFICIENT_STOCK", `Estoque insuficiente para ${variant.sku}.`);
    }
    const snapshot = {
      variantId: variant.id, productName: variant.productName, variantName: variant.name,
      sku: variant.sku, unitPriceCents: variant.priceCents,
    };
    if (variant.tracking === "SERIALIZED") {
      const units = unitSelection(unitIds, quantity);
      const result = await tx.inventoryUnit.updateMany({
        where: { id: { in: units }, variantId: variant.id, status: "AVAILABLE" }, data: { status: "SOLD" },
      });
      if (result.count !== units.length) throw new AppError(409, "UNIT_NOT_AVAILABLE", "Uma unidade ja saiu do estoque.");
      sold.push(...units.map((unitId) => ({ ...snapshot, unitId, quantity: 1, totalCents: variant.priceCents })));
    } else {
      if (unitIds?.length) throw new AppError(400, "UNEXPECTED_IDENTIFIERS", "Este item e controlado por quantidade.");
      sold.push({ ...snapshot, unitId: undefined, quantity, totalCents: variant.priceCents * quantity });
    }
    await tx.productVariant.update({
      where: { id: variant.id }, data: { onHandQuantity: { decrement: quantity } }, select: { id: true },
    });
  }
  return sold;
}

type InventoryAction = "SALE_RELEASE" | "SALE" | "RETURN";

export async function moveOrderStock(
  tx: Prisma.TransactionClient, order: LockedOrder, action: InventoryAction, reason: string, actorUserId?: string,
) {
  await lockStockVariants(tx, order.items.map(({ variantId }) => variantId));
  for (const item of order.items) {
    const physicalDelta = action === "SALE" ? -item.quantity : action === "RETURN" ? item.quantity : 0;
    const variantUpdate = await tx.productVariant.updateMany({
      where: {
        id: item.variantId,
        reservedQuantity: action === "RETURN" ? undefined : { gte: item.quantity },
        onHandQuantity: action === "SALE" ? { gte: item.quantity } : undefined,
      },
      data: {
        reservedQuantity: action === "RETURN" ? undefined : { decrement: item.quantity },
        onHandQuantity: physicalDelta ? { increment: physicalDelta } : undefined,
      },
    });
    if (variantUpdate.count !== 1) throw inconsistentStock();

    let unitId = item.unitId;
    if (item.variant.tracking === "SERIALIZED") {
      if (action === "SALE" && !unitId) {
        const legacyUnit = await findAvailableUnit(tx, item.variantId);
        if (!legacyUnit) throw inconsistentStock();
        unitId = legacyUnit.id;
        await setUnit(tx, unitId, item.variantId, "AVAILABLE", "SOLD");
        await tx.orderItem.update({ where: { id: item.id }, data: { unitId } });
      } else if (action === "SALE_RELEASE") {
        if (unitId) await setUnit(tx, unitId, item.variantId, "RESERVED", "AVAILABLE");
      } else {
        if (!unitId) throw inconsistentStock();
        if (action === "SALE") await setUnit(tx, unitId, item.variantId, "RESERVED", "SOLD");
        else await setUnit(tx, unitId, item.variantId, "SOLD", "AVAILABLE");
      }
    }

    await tx.stockMovement.create({
      data: {
        variantId: item.variantId, unitId, createdById: actorUserId, type: StockMovementType[action],
        quantity: action === "SALE" ? physicalDelta : item.quantity, reason, referenceType: "Order", referenceId: order.id,
      },
    });
  }
}
