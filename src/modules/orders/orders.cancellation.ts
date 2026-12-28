import { type PaymentStatus, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { moveOrderStock } from "./orders.inventory.js";
import { queuePaymentAction } from "./orders.payment-actions.js";
import { type LockedOrder, lockOrder, operationalOrderView, orderResponse, transitionOrder } from "./orders.state.js";

type Cancellation = {
  reason: "CUSTOMER_CANCELLED" | "ADMIN_CANCELLED" | "PAYMENT_EXPIRED" | "CHECKOUT_FAILED" | "PAYMENT_DECLINED" | "PAYMENT_REFUNDED";
  actorUserId?: string;
  paymentStatus?: PaymentStatus;
};

export async function cancelLockedOrder(tx: Prisma.TransactionClient, order: LockedOrder, input: Cancellation) {
  if (order.status === "CANCELLED" || (order.status === "REFUNDED" && order.cancelledAt)) return;
  if (order.status !== "PENDING_PAYMENT" && order.status !== "PAID" && order.status !== "PACKING") {
    throw new AppError(409, "ORDER_CANNOT_CANCEL", "O pedido ja saiu da fase de cancelamento. Procure o atendimento.");
  }

  await moveOrderStock(tx, order, "SALE_RELEASE", input.reason, input.actorUserId);
  if (order.delivery && (order.delivery.status === "QUOTED" || order.delivery.status === "PENDING")) {
    await tx.delivery.update({ where: { id: order.delivery.id }, data: { status: "CANCELLED" } });
  }
  if (order.payment) {
    const { id, status, externalId } = order.payment;
    const refund = status === "PAID" && input.paymentStatus !== "REFUNDED";
    const resultingStatus = input.paymentStatus ?? (refund || status === "REFUNDED" ? status : "CANCELLED");
    await tx.payment.update({ where: { id }, data: { status: resultingStatus, checkoutUrl: null } });
    if (refund) await queuePaymentAction(tx, id, "REFUND");
    else if (externalId && (status === "PENDING" || status === "AUTHORIZED")) {
      await queuePaymentAction(tx, id, "CANCEL_CHECKOUT");
    }
  }
  await transitionOrder(tx, order, "CANCELLED", input.reason, input.actorUserId);
}

export async function cancelOrder(input: { id: string; userId: string; administrative?: boolean }) {
  return prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, input.id, input.administrative ? undefined : input.userId);
    await cancelLockedOrder(tx, order, {
      reason: input.administrative ? "ADMIN_CANCELLED" : "CUSTOMER_CANCELLED",
      actorUserId: input.userId,
    });
    if (input.administrative) {
      return tx.order.findUniqueOrThrow({ where: { id: order.id }, omit: orderResponse.omit, include: operationalOrderView });
    }
    return tx.order.findUniqueOrThrow({ where: { id: order.id }, ...orderResponse });
  });
}

export async function expireOrder(id: string, now: Date) {
  await prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, id);
    if (order.status !== "PENDING_PAYMENT" || !order.expiresAt || order.expiresAt > now) return;
    await cancelLockedOrder(tx, order, { reason: "PAYMENT_EXPIRED" });
  });
}
