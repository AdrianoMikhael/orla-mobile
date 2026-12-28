import { randomUUID } from "node:crypto";
import type { Prisma, ReturnDisposition } from "@prisma/client";
import { refundedShare } from "../../lib/money.js";
import { prisma } from "../../lib/prisma.js";
import { personalFingerprint, sealPersonalData } from "../../lib/privacy.crypto.js";
import { AppError } from "../../middlewares/errors.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import type { AccessContext } from "../auth/auth.tokens.js";
import { assertStockFits, lockStockVariants } from "../inventory/inventory.stock.js";
import { lockOrder, transitionOrder } from "../orders/orders.state.js";
import { checkCashReference, openShiftFor, paymentReference } from "./store.cash.js";
import { reverseSalePoints } from "./store.loyalty.js";
import { findSale } from "./store.sales.js";

type Line = { orderItemId: string; quantity: number; disposition: ReturnDisposition };
type Input = { id: string; key: string; reason: string; reference?: string; items?: Line[] };
const publicRefund = {
  id: true, orderId: true, shiftId: true, method: true, amountCents: true, createdAt: true,
  referenceLastFour: true, refundItems: { select: { orderItemId: true, quantity: true, disposition: true } },
} satisfies Prisma.CashMovementSelect;

export async function recordCounterReturn(input: Input, actor: AccessContext, ipAddress?: string) {
  const refund = await prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, ["ADMIN"]);
    const order = await lockOrder(tx, input.id);
    if (order.channel !== "COUNTER") {
      throw new AppError(409, "COUNTER_SALE_REQUIRED", "Use a devolucao de pedidos online.");
    }
    const operationHash = personalFingerprint("counter-refund", input.key);
    const requested = input.items?.slice().sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
    const requestHash = personalFingerprint("counter-refund", JSON.stringify({ reason: input.reason, reference: input.reference, items: requested }));
    const previous = await tx.cashMovement.findUnique({
      where: { orderId_operationHash: { orderId: order.id, operationHash } }, select: { id: true, requestHash: true },
    });
    if (previous) {
      if (requested && previous.requestHash !== requestHash) {
        throw new AppError(409, "IDEMPOTENCY_CONFLICT", "Esta chave ja foi usada para outra devolucao.");
      }
      return tx.cashMovement.findUniqueOrThrow({ where: { id: previous.id }, select: publicRefund });
    }
    if (!requested && order.status === "REFUNDED") return null;
    const payment = order.payment;
    if (order.status !== "DELIVERED" || payment?.status !== "PAID" || !payment.counterMethod) {
      throw new AppError(409, "SALE_CANNOT_REFUND", "Venda indisponivel para estorno.");
    }

    const shiftId = await openShiftFor(tx, actor.userId);
    const reference = input.reference ? paymentReference("REFUND", payment.counterMethod, input.reference) : undefined;
    if (reference) await checkCashReference(tx, reference.referenceHash);
    const totals = await tx.cashRefundItem.groupBy({
      by: ["orderItemId"], where: { movement: { orderId: order.id } }, _sum: { quantity: true },
    });
    const returned = new Map(totals.map((row) => [row.orderItemId, row._sum.quantity ?? 0]));
    if (!requested && returned.size) {
      throw new AppError(409, "PARTIAL_REFUND_EXISTS", "Use a devolucao por item para registrar o saldo restante.");
    }
    const lines = requested ?? order.items.map((item) => ({
      orderItemId: item.id, quantity: item.quantity, disposition: "RESTOCK" as const,
    }));
    const byId = new Map(order.items.map((item) => [item.id, item]));
    const changes = lines.map((line) => {
      const item = byId.get(line.orderItemId);
      if (!item || line.quantity + (returned.get(line.orderItemId) ?? 0) > item.quantity) {
        throw new AppError(409, "RETURN_EXCEEDS_SALE", "A quantidade excede o saldo do item vendido.");
      }
      return { item, line };
    });
    const variants = new Map((await lockStockVariants(tx, changes.map(({ item }) => item.variantId))).map((variant) => [variant.id, variant]));
    // Com desconto, devolve a parte proporcional do que foi pago. Sem desconto, e o preco cheio de cada item.
    const refunds = await tx.cashMovement.aggregate({ where: { orderId: order.id, kind: "REFUND" }, _sum: { amountCents: true } });
    const refundedBefore = refunds._sum.amountCents ?? 0;
    const returnedCents = order.items.reduce((sum, item) => sum + item.unitPriceCents * (returned.get(item.id) ?? 0), 0)
      + changes.reduce((sum, { item, line }) => sum + item.unitPriceCents * line.quantity, 0);
    const amountCents = refundedShare(order, returnedCents) - refundedBefore;
    const id = randomUUID();
    const movement = await tx.cashMovement.create({
      data: {
        id, shiftId, orderId: order.id, kind: "REFUND", method: payment.counterMethod, amountCents,
        ...reference, operationHash, requestHash, reasonCiphertext: sealPersonalData(`counter-refund:${id}`, input.reason),
        refundItems: { create: lines },
      },
      select: publicRefund,
    });
    const stockChanges: Prisma.StockMovementCreateManyInput[] = [];
    for (const { item, line } of changes) {
      const restock = line.disposition === "RESTOCK";
      if (item.variant.tracking === "SERIALIZED") {
        const unit = item.unitId && await tx.inventoryUnit.updateMany({
          where: { id: item.unitId, variantId: item.variantId, status: "SOLD" },
          data: { status: restock ? "AVAILABLE" : "QUARANTINE" },
        });
        if (!unit || unit.count !== 1) throw new AppError(409, "STOCK_INCONSISTENT", "Confira a unidade devolvida.");
      }
      if (restock) {
        // A mesma variacao pode vir em varias linhas, uma por unidade: a conta segue o saldo ja somado.
        const variant = variants.get(item.variantId)!;
        assertStockFits(variant, line.quantity);
        variant.onHandQuantity += line.quantity;
        await tx.productVariant.update({
          where: { id: item.variantId }, data: { onHandQuantity: { increment: line.quantity } }, select: { id: true },
        });
      }
      stockChanges.push({
        variantId: item.variantId, unitId: item.unitId, createdById: actor.userId,
        type: restock ? "RETURN" : "QUARANTINE", quantity: restock ? line.quantity : 0,
        reason: "COUNTER_REFUND", referenceType: "Order", referenceId: order.id,
      });
      returned.set(item.id, (returned.get(item.id) ?? 0) + line.quantity);
    }
    await tx.stockMovement.createMany({ data: stockChanges });
    await reverseSalePoints(tx, order, movement.id, refundedBefore + amountCents);
    if (order.items.every((item) => returned.get(item.id) === item.quantity)) {
      await tx.payment.update({ where: { id: payment.id }, data: { status: "REFUNDED", refundedAt: new Date() } });
      await transitionOrder(tx, order, "REFUNDED", "COUNTER_REFUND", actor.userId);
    }
    await tx.auditLog.create({
      data: { actorUserId: actor.userId, action: "store.sale.refund", entity: "Order", entityId: order.id, ipAddress,
        metadata: { movementId: movement.id } },
    });
    return movement;
  });
  return { refund, sale: await findSale(input.id, actor) };
}
