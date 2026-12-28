import { type InventoryUnitStatus, type Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { createSerializedUnits, normalizeIdentifier } from "./inventory.identifiers.js";
import { assertAvailable, assertStockFits, lockStockVariant, recordStockMovement, type LockedVariant, type StockActor, unitSelection } from "./inventory.stock.js";

async function changeUnitStatus(
  tx: Prisma.TransactionClient, variantId: string, unitIds: string[], from: InventoryUnitStatus[], to: InventoryUnitStatus,
) {
  if (!unitIds.length) return;
  const result = await tx.inventoryUnit.updateMany({
    where: { id: { in: unitIds }, variantId, status: { in: from } }, data: { status: to },
  });
  if (result.count !== unitIds.length) {
    throw new AppError(409, "UNIT_NOT_AVAILABLE", "Uma das unidades nao pode passar para o estado solicitado.");
  }
}

function auditInventory(
  tx: Prisma.TransactionClient, variant: LockedVariant, actor: StockActor, action: string, quantity: number,
) {
  return tx.auditLog.create({
    data: {
      actorUserId: actor.userId, action, entity: "ProductVariant", entityId: variant.id, ipAddress: actor.ipAddress,
      metadata: { quantity, onHandBefore: variant.onHandQuantity, onHandAfter: variant.onHandQuantity + quantity },
    },
  });
}

type InventoryInput = { variantId: string; quantity: number; reason: string; unitIds?: string[] };

export function adjustInventory(input: InventoryInput & { identifiers?: string[] }, actor: StockActor) {
  return prisma.$transaction(async (tx) => {
    const variant = await lockStockVariant(tx, input.variantId);
    if (input.quantity < 0) assertAvailable(variant, -input.quantity);
    assertStockFits(variant, input.quantity);
    let unitIds: string[] = [];
    if (variant.tracking === "SERIALIZED" && input.quantity > 0) {
      if (input.identifiers?.length !== input.quantity || input.unitIds?.length) {
        throw new AppError(400, "IDENTIFIERS_REQUIRED", "Informe somente os identificadores das novas unidades.");
      }
      const created = await createSerializedUnits(tx, input.identifiers.map((value) => ({
        variantId: variant.id, identifier: normalizeIdentifier(value, variant.identifierKind),
      })));
      unitIds = created.map(({ id }) => id);
    } else if (variant.tracking === "SERIALIZED") {
      if (input.identifiers?.length) throw new AppError(400, "UNEXPECTED_IDENTIFIERS", "Informe os IDs das unidades a retirar.");
      unitIds = unitSelection(input.unitIds, -input.quantity);
      await changeUnitStatus(tx, variant.id, unitIds, ["AVAILABLE"], "QUARANTINE");
    } else if (input.identifiers?.length || input.unitIds?.length) {
      throw new AppError(400, "UNEXPECTED_IDENTIFIERS", "Este item e controlado por quantidade.");
    }
    const updated = await tx.productVariant.update({
      where: { id: variant.id }, data: { onHandQuantity: { increment: input.quantity } },
    });
    await recordStockMovement(tx, {
      variantId: variant.id, actor, type: "ADJUSTMENT", reason: input.reason, quantity: input.quantity,
      units: unitIds.map((id) => ({ id, quantity: Math.sign(input.quantity) })),
    });
    await auditInventory(tx, variant, actor, "inventory.adjust", input.quantity);
    return updated;
  });
}

export function recordDisposition(input: InventoryInput & { kind: "LOSS" | "DAMAGE" | "RECOVERY" }, actor: StockActor) {
  return prisma.$transaction(async (tx) => {
    const variant = await lockStockVariant(tx, input.variantId);
    const recovery = input.kind === "RECOVERY";
    if (!recovery) assertAvailable(variant, input.quantity);
    const delta = recovery ? input.quantity : -input.quantity;
    assertStockFits(variant, delta);
    let unitIds: string[] = [];
    if (variant.tracking === "SERIALIZED") {
      unitIds = unitSelection(input.unitIds, input.quantity);
      const next = recovery ? "AVAILABLE" : input.kind === "LOSS" ? "LOST" : "QUARANTINE";
      await changeUnitStatus(tx, variant.id, unitIds, recovery ? ["LOST", "QUARANTINE"] : ["AVAILABLE"], next);
    } else if (input.unitIds?.length || recovery) {
      throw new AppError(400, "INVALID_DISPOSITION", "Para itens por quantidade, informe perda ou avaria. Use ajuste para repor unidades conferidas.");
    }
    const updated = await tx.productVariant.update({
      where: { id: variant.id }, data: { onHandQuantity: { increment: delta } },
    });
    await recordStockMovement(tx, {
      variantId: variant.id, actor, type: input.kind, reason: input.reason, quantity: delta,
      units: unitIds.map((id) => ({ id, quantity: Math.sign(delta) })),
    });
    await auditInventory(tx, variant, actor, `inventory.${input.kind.toLowerCase()}`, delta);
    return updated;
  });
}

export function applyInventoryCount(input: {
  variantId: string; countedQuantity: number; expectedStockVersion: number;
  unitIds?: string[]; reason: string;
}, actor: StockActor) {
  return prisma.$transaction(async (tx) => {
    const variant = await lockStockVariant(tx, input.variantId);
    if (input.expectedStockVersion !== variant.stockVersion) {
      throw new AppError(409, "INVENTORY_COUNT_STALE", "O saldo mudou. Consulte o estoque antes de registrar a contagem.");
    }
    if (input.countedQuantity < variant.reservedQuantity) {
      throw new AppError(409, "COUNT_BELOW_RESERVED", "A contagem nao pode excluir unidades ja reservadas.");
    }
    let missing: string[] = [];
    if (variant.tracking === "SERIALIZED") {
      if (variant.onHandQuantity > 10_000) {
        throw new AppError(409, "INVENTORY_COUNT_TOO_LARGE", "Esta variacao excede o limite de contagem serializada em um lote.");
      }
      const counted = new Set(unitSelection(input.unitIds, input.countedQuantity));
      const units = await tx.inventoryUnit.findMany({
        where: { variantId: variant.id, status: { in: ["AVAILABLE", "RESERVED"] } },
        take: 10_001, select: { id: true, status: true },
      });
      if (units.length !== variant.onHandQuantity || units.filter(({ status }) => status === "RESERVED").length !== variant.reservedQuantity) {
        throw new AppError(409, "STOCK_INCONSISTENT", "Concilie as unidades cadastradas e as reservas antes de registrar a contagem.");
      }
      const active = new Map(units.map(({ id, status }) => [id, status]));
      if ([...counted].some((id) => !active.has(id))) {
        throw new AppError(409, "UNIT_NOT_AVAILABLE", "Cadastre ou recupere unidades fora do estoque antes da contagem.");
      }
      missing = units.filter(({ id }) => !counted.has(id)).map(({ id }) => id);
      await changeUnitStatus(tx, variant.id, missing, ["AVAILABLE"], "LOST");
    } else if (input.unitIds?.length) {
      throw new AppError(400, "UNEXPECTED_IDENTIFIERS", "Este item e controlado por quantidade.");
    }
    const delta = input.countedQuantity - variant.onHandQuantity;
    const updated = await tx.productVariant.update({
      where: { id: variant.id }, data: { onHandQuantity: input.countedQuantity },
    });
    await recordStockMovement(tx, {
      variantId: variant.id, actor, type: "INVENTORY_COUNT", reason: input.reason, quantity: delta,
      units: missing.map((id) => ({ id, quantity: -1 })),
    });
    await auditInventory(tx, variant, actor, "inventory.count", delta);
    return updated;
  });
}
