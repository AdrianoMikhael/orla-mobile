import { randomUUID } from "node:crypto";
import { type Prisma, type PurchaseStockOperationKind } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { openPersonalData, sealPersonalData } from "../../lib/privacy.crypto.js";
import { AppError } from "../../middlewares/errors.js";
import { createSerializedUnits, normalizeIdentifier, stockFingerprint } from "../inventory/inventory.identifiers.js";
import { assertAvailable, assertStockFits, lockStockVariants, recordStockMovement, type StockActor, unitSelection } from "../inventory/inventory.stock.js";

export const purchaseView = { items: true, supplier: { select: { id: true, name: true, active: true } } } as const;

export function presentPurchase<T extends { id: string; notes: string | null; notesCiphertext: string | null;
  creationKey: string | null; creationHash: string | null }>(purchase: T) {
  const { notes, notesCiphertext, creationKey: _key, creationHash: _hash, ...summary } = purchase;
  return { ...summary, notes: notesCiphertext ? openPersonalData(`purchase-notes:${purchase.id}`, notesCiphertext) : notes };
}

export async function createPurchase(input: {
  supplierId: string; expectedAt?: string; notes?: string; key?: string;
  items: Array<{ variantId: string; quantity: number; unitCostCents: number }>;
}, actor: StockActor) {
  const items = input.items.map((item) => ({ ...item, variantId: item.variantId.toLowerCase() }));
  if (new Set(items.map(({ variantId }) => variantId)).size !== items.length) {
    throw new AppError(400, "DUPLICATE_VARIANT", "Nao repita a mesma variacao na compra.");
  }
  const creationKey = input.key ? stockFingerprint("purchase-operation", `create-key:${input.key}`) : undefined;
  const creationHash = creationKey ? stockFingerprint("purchase-operation", JSON.stringify({
    supplierId: input.supplierId, expectedAt: input.expectedAt, notes: input.notes,
    items: [...items].sort((a, b) => a.variantId.localeCompare(b.variantId)),
  })) : undefined;
  return prisma.$transaction(async (tx) => {
    if (creationKey) {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.userId}::uuid FOR NO KEY UPDATE`;
      const previous = await tx.purchaseOrder.findUnique({
        where: { createdById_creationKey: { createdById: actor.userId, creationKey } }, include: purchaseView,
      });
      if (previous) {
        if (previous.creationHash !== creationHash) throw new AppError(409, "IDEMPOTENCY_CONFLICT", "A chave pertence a outra compra.");
        return previous;
      }
    }
    const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId, active: true }, select: { id: true } });
    if (!supplier) throw new AppError(404, "SUPPLIER_NOT_FOUND", "Fornecedor ativo nao encontrado.");
    const variants = await tx.productVariant.count({
      where: { id: { in: items.map(({ variantId }) => variantId) }, active: true,
        product: { active: true, deletedAt: null, category: { active: true } } },
    });
    if (variants !== items.length) throw new AppError(400, "INVALID_VARIANT", "Use variacoes ativas e cadastradas.");
    const id = randomUUID();
    const purchase = await tx.purchaseOrder.create({
      data: {
        id, number: `CMP-${id.replaceAll("-", "").toUpperCase()}`, supplierId: supplier.id,
        createdById: actor.userId, status: "ORDERED", expectedAt: input.expectedAt,
        creationKey, creationHash,
        notesCiphertext: input.notes ? sealPersonalData(`purchase-notes:${id}`, input.notes) : undefined,
        items: { create: items.map(({ variantId, quantity, unitCostCents }) => ({
          variantId, orderedQuantity: quantity, unitCostCents,
        })) },
      },
      include: purchaseView,
    });
    await auditPurchase(tx, id, actor, "purchase.create", items);
    return purchase;
  });
}

async function lockPurchase(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
  if (!rows.length) throw new AppError(404, "PURCHASE_NOT_FOUND", "Compra nao encontrada.");
  return tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: purchaseView });
}

export function cancelPurchase(id: string, actor: StockActor) {
  return prisma.$transaction(async (tx) => {
    const purchase = await lockPurchase(tx, id);
    if (purchase.status === "CANCELLED") return purchase;
    if ((purchase.status !== "DRAFT" && purchase.status !== "ORDERED") || purchase.items.some((item) => item.receivedQuantity > 0)) {
      throw new AppError(409, "PURCHASE_CANNOT_CANCEL", "Use a devolucao para compras com itens recebidos.");
    }
    const updated = await tx.purchaseOrder.update({ where: { id }, data: { status: "CANCELLED" }, include: purchaseView });
    await auditPurchase(tx, id, actor, "purchase.cancel", []);
    return updated;
  });
}

function auditPurchase(
  tx: Prisma.TransactionClient, id: string, actor: StockActor, action: string, items: Array<{ variantId: string; quantity: number }>,
) {
  return tx.auditLog.create({
    data: {
      actorUserId: actor.userId, action, entity: "PurchaseOrder", entityId: id, ipAddress: actor.ipAddress,
      metadata: { items: items.map(({ variantId, quantity }) => ({ variantId, quantity })) },
    },
  });
}

async function findOperation(
  tx: Prisma.TransactionClient, purchaseId: string, kind: PurchaseStockOperationKind, key: string, requestHash: string,
) {
  const exists = await tx.purchaseStockOperation.findUnique({ where: { purchaseId_kind_key: { purchaseId, kind, key } } });
  if (exists && exists.requestHash !== requestHash) {
    throw new AppError(409, "IDEMPOTENCY_CONFLICT", "Esta chave ja foi usada para uma operacao diferente nesta compra.");
  }
  return !!exists;
}

function normalizeLines<T extends { variantId: string }>(lines: T[]) {
  const normalized = lines.map((line) => ({ ...line, variantId: line.variantId.toLowerCase() }))
    .sort((left, right) => left.variantId.localeCompare(right.variantId));
  if (new Set(normalized.map(({ variantId }) => variantId)).size !== normalized.length) {
    throw new AppError(400, "DUPLICATE_VARIANT", "Nao repita a mesma variacao na operacao.");
  }
  return normalized;
}

type ReceiveLine = { variantId: string; quantity: number; identifiers?: string[] };
type LegacySerials = { variantId: string; identifiers: string[] };

export function receivePurchase(input: {
  id: string; key: string; items?: ReceiveLine[]; serializedItems: LegacySerials[];
}, actor: StockActor) {
  return prisma.$transaction(async (tx) => {
    const current = await lockPurchase(tx, input.id);
    const items = new Map(current.items.map((line) => [line.variantId, line]));
    const requested = normalizeLines<ReceiveLine | LegacySerials>(input.items ?? input.serializedItems);
    if (requested.some(({ variantId }) => !items.has(variantId))) {
      throw new AppError(400, "INVALID_PURCHASE_VARIANT", "Uma variacao informada nao pertence a compra.");
    }
    const variants = await lockStockVariants(tx, [...items.keys()]);
    const byId = new Map(variants.map((variant) => [variant.id, variant]));
    const normalized = requested.map((line) => {
      const variant = byId.get(line.variantId)!;
      if (line.identifiers?.length && variant.tracking !== "SERIALIZED") {
        throw new AppError(400, "UNEXPECTED_SERIALS", "Este item e controlado por quantidade.");
      }
      return {
        variantId: line.variantId, quantity: "quantity" in line ? line.quantity : undefined,
        identifiers: line.identifiers?.map((value) => normalizeIdentifier(value, variant.identifierKind)).sort() ?? [],
      };
    });
    const hash = stockFingerprint("purchase-operation", JSON.stringify({ explicit: Boolean(input.items), items: normalized }));
    if (await findOperation(tx, current.id, "RECEIPT", input.key, hash)) return current;
    if (current.status === "RECEIVED" && !input.items && input.key === "legacy:full") return current;
    if (current.status !== "ORDERED" && current.status !== "PARTIALLY_RECEIVED") {
      throw new AppError(409, "INVALID_PURCHASE_STATUS", "Esta compra nao pode ser recebida.");
    }

    const requestedById = new Map(normalized.map((line) => [line.variantId, line]));
    const lines = variants.flatMap((variant) => {
      const line = items.get(variant.id)!;
      const requestedLine = requestedById.get(variant.id);
      const remaining = line.orderedQuantity - line.receivedQuantity;
      const quantity = input.items ? (requestedLine?.quantity ?? 0) : remaining;
      const identifiers = requestedLine?.identifiers ?? [];
      if (quantity > remaining) {
        throw new AppError(409, "RECEIPT_EXCEEDS_PURCHASE", "A quantidade informada excede o saldo a receber.");
      }
      if (variant.tracking === "SERIALIZED" && identifiers.length !== quantity) {
        throw new AppError(400, "INVALID_SERIALS", "Informe exatamente um identificador por unidade recebida.");
      }
      assertStockFits(variant, quantity);
      return quantity ? [{ line, quantity, identifiers }] : [];
    });
    if (!lines.length) throw new AppError(409, "NOTHING_TO_RECEIVE", "A compra nao tem saldo para esta operacao.");

    const units = await createSerializedUnits(tx, lines.flatMap(({ line, identifiers }) =>
      identifiers.map((identifier) => ({ variantId: line.variantId, sourcePurchaseItemId: line.id, identifier }))));
    for (const { line, quantity } of lines) {
      await tx.productVariant.update({
        where: { id: line.variantId }, data: { onHandQuantity: { increment: quantity }, costCents: line.unitCostCents },
      });
      await tx.purchaseOrderItem.update({ where: { id: line.id }, data: { receivedQuantity: { increment: quantity } } });
      await recordStockMovement(tx, {
        actor, variantId: line.variantId, quantity, type: "PURCHASE_RECEIPT",
        referenceType: "PurchaseOrder", referenceId: current.id,
        units: units.filter(({ variantId }) => variantId === line.variantId).map(({ id }) => ({ id, quantity: 1 })),
      });
    }
    await tx.purchaseStockOperation.create({ data: { purchaseId: current.id, kind: "RECEIPT", key: input.key, requestHash: hash } });
    await auditPurchase(tx, current.id, actor, "purchase.receive", lines.map(({ line, quantity }) => ({ variantId: line.variantId, quantity })));

    const currentBatch = new Map(lines.map(({ line, quantity }) => [line.id, quantity]));
    const complete = current.items.every((line) => line.receivedQuantity + (currentBatch.get(line.id) ?? 0) === line.orderedQuantity);
    return tx.purchaseOrder.update({
      where: { id: current.id },
      data: { status: complete ? "RECEIVED" : "PARTIALLY_RECEIVED", receivedAt: complete ? new Date() : null, receivedById: actor.userId },
      include: purchaseView,
    });
  }, { isolationLevel: "ReadCommitted" });
}

export function returnPurchaseItems(input: {
  id: string; key: string; reason: string; items: Array<{ variantId: string; quantity: number; unitIds?: string[] }>;
}, actor: StockActor) {
  return prisma.$transaction(async (tx) => {
    const purchase = await lockPurchase(tx, input.id);
    const requested = normalizeLines(input.items).map((line) => ({
      ...line, unitIds: line.unitIds?.map((id) => id.toLowerCase()).sort() ?? [],
    }));
    const hash = stockFingerprint("purchase-operation", JSON.stringify({ reason: input.reason, items: requested }));
    if (await findOperation(tx, purchase.id, "SUPPLIER_RETURN", input.key, hash)) return purchase;
    const items = new Map(purchase.items.map((line) => [line.variantId, line]));
    if (requested.some(({ variantId }) => !items.has(variantId))) {
      throw new AppError(400, "INVALID_PURCHASE_VARIANT", "Uma variacao informada nao pertence a compra.");
    }
    const variants = await lockStockVariants(tx, requested.map(({ variantId }) => variantId));
    const requestedById = new Map(requested.map((line) => [line.variantId, line]));
    for (const variant of variants) {
      const line = items.get(variant.id)!;
      const { quantity, unitIds: selected } = requestedById.get(variant.id)!;
      if (quantity > line.receivedQuantity - line.returnedQuantity) {
        throw new AppError(409, "RETURN_EXCEEDS_RECEIPT", "Nao devolva mais unidades do que o saldo recebido nesta compra.");
      }
      let stockTaken = quantity;
      let movements: Array<{ id: string; quantity: number }> = [];
      if (variant.tracking === "SERIALIZED") {
        const ids = unitSelection(selected, quantity);
        const eligible: Prisma.InventoryUnitWhereInput = {
          id: { in: ids }, variantId: variant.id, sourcePurchaseItemId: line.id, status: { in: ["AVAILABLE", "QUARANTINE"] },
        };
        const units = await tx.inventoryUnit.findMany({ where: eligible, select: { id: true, status: true } });
        if (units.length !== quantity) {
          throw new AppError(409, "UNIT_NOT_RETURNABLE", "Use unidades desta compra que estejam disponiveis ou em quarentena.");
        }
        stockTaken = units.filter(({ status }) => status === "AVAILABLE").length;
        const changed = await tx.inventoryUnit.updateMany({ where: eligible, data: { status: "RETURNED_TO_SUPPLIER" } });
        if (changed.count !== quantity) throw new AppError(409, "UNIT_NOT_RETURNABLE", "Uma unidade mudou de estado.");
        movements = units.map(({ id, status }) => ({ id, quantity: status === "AVAILABLE" ? -1 : 0 }));
      } else if (selected.length) {
        throw new AppError(400, "UNEXPECTED_IDENTIFIERS", "Este item e controlado por quantidade.");
      }
      assertAvailable(variant, stockTaken);
      if (stockTaken) await tx.productVariant.update({
        where: { id: variant.id }, data: { onHandQuantity: { decrement: stockTaken } },
      });
      await tx.purchaseOrderItem.update({ where: { id: line.id }, data: { returnedQuantity: { increment: quantity } } });
      await recordStockMovement(tx, {
        actor, variantId: variant.id, quantity: -stockTaken, type: "SUPPLIER_RETURN", reason: input.reason,
        referenceType: "PurchaseOrder", referenceId: purchase.id, units: movements,
      });
    }
    await tx.purchaseStockOperation.create({ data: { purchaseId: purchase.id, kind: "SUPPLIER_RETURN", key: input.key, requestHash: hash } });
    await auditPurchase(tx, purchase.id, actor, "purchase.return", requested);
    return tx.purchaseOrder.findUniqueOrThrow({ where: { id: purchase.id }, include: purchaseView });
  }, { isolationLevel: "ReadCommitted" });
}
