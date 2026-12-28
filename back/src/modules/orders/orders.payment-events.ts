import type { Prisma } from "@prisma/client";
import { cancelLockedOrder } from "./orders.cancellation.js";
import { queuePaymentAction } from "./orders.payment-actions.js";
import { lockOrder, transitionOrder } from "./orders.state.js";
import type { PaymentPayload } from "../webhooks/webhook.events.js";
import { applied, ignored, WebhookWorkError, type WebhookOutcome } from "../webhooks/webhook.processing.js";

export async function applyPaymentEvent(tx: Prisma.TransactionClient,
  input: PaymentPayload & { provider: string; occurredAt: Date },
): Promise<WebhookOutcome> {
  const matched = await tx.payment.findUnique({
    where: { provider_externalId: { provider: input.provider, externalId: input.externalId } },
    select: { orderId: true },
  });
  const orderId = matched?.orderId ?? input.orderId;
  if (!orderId) throw new WebhookWorkError("PAYMENT_REFERENCE_NOT_FOUND", true);
  if (input.orderId && input.orderId !== orderId) throw new WebhookWorkError("PAYMENT_REFERENCE_MISMATCH");
  const order = await lockOrder(tx, orderId);
  let payment = order.payment;
  if (!payment) throw new WebhookWorkError("PAYMENT_REFERENCE_NOT_FOUND", true);
  if (payment.provider !== input.provider || (payment.externalId && payment.externalId !== input.externalId)) {
    throw new WebhookWorkError("PAYMENT_REFERENCE_MISMATCH");
  }
  if ((input.amountCents !== undefined && input.amountCents !== payment.amountCents)
    || (input.currency !== undefined && input.currency !== order.currency)) throw new WebhookWorkError("PAYMENT_AMOUNT_MISMATCH");
  if (payment.status === "REFUNDED") return ignored("PAYMENT_TERMINAL");
  if (payment.status === input.status) return ignored("STATE_ALREADY_APPLIED");
  if (payment.lastWebhookAt && input.occurredAt < payment.lastWebhookAt && input.status !== "PAID") return ignored("STALE_EVENT");
  if (input.status === "REFUNDED" && payment.status !== "PAID") throw new WebhookWorkError("PAYMENT_AWAITING_CONFIRMATION", true);
  const lastWebhookAt = payment.lastWebhookAt && payment.lastWebhookAt > input.occurredAt ? payment.lastWebhookAt : input.occurredAt;

  if (!payment.externalId) {
    // A verified provider event can arrive before the checkout response, after a timeout or restart.
    payment = await tx.payment.update({ where: { id: payment.id }, data: { externalId: input.externalId } });
    order.payment = payment;
  }

  if (input.status === "PAID") {
    const expired = order.status === "PENDING_PAYMENT" && !!order.expiresAt && order.expiresAt <= input.occurredAt;
    if (expired) await cancelLockedOrder(tx, order, { reason: "PAYMENT_EXPIRED" });
    await tx.payment.update({
      where: { id: payment.id }, data: { status: "PAID", paidAt: input.occurredAt, checkoutUrl: null, lastWebhookAt },
    });
    if (expired || order.status === "CANCELLED") {
      await queuePaymentAction(tx, payment.id, "REFUND");
    } else if (order.status === "PENDING_PAYMENT") {
      await transitionOrder(tx, order, "PAID", "PAYMENT_CONFIRMED");
    }
    return applied(expired || order.status === "CANCELLED" ? "LATE_PAYMENT_REFUND_QUEUED" : "PAYMENT_CONFIRMED", order.id);
  }

  if (input.status === "REFUNDED" && payment.status === "PAID") {
    if (order.status === "PENDING_PAYMENT" || order.status === "PAID" || order.status === "PACKING") {
      await cancelLockedOrder(tx, order, { reason: "PAYMENT_REFUNDED", paymentStatus: "REFUNDED" });
      await tx.payment.update({ where: { id: payment.id }, data: { lastWebhookAt, refundedAt: input.occurredAt } });
      await transitionOrder(tx, { id: order.id, status: "CANCELLED" }, "REFUNDED", "REFUND_CONFIRMED");
    } else {
      await tx.payment.update({
        where: { id: payment.id }, data: { status: "REFUNDED", checkoutUrl: null, lastWebhookAt, refundedAt: input.occurredAt },
      });
      if (order.status === "CANCELLED" || (order.status === "DELIVERED" && order.returnRequest?.status === "RECEIVED")) {
        await transitionOrder(tx, order, "REFUNDED", "REFUND_CONFIRMED");
      }
    }
    return applied("REFUND_CONFIRMED", order.id);
  }

  if (order.status !== "PENDING_PAYMENT" || (payment.status !== "PENDING" && payment.status !== "AUTHORIZED")) return ignored("PAYMENT_REGRESSION");
  if (input.status === "FAILED" || input.status === "CANCELLED") {
    await cancelLockedOrder(tx, order, { reason: "PAYMENT_DECLINED", paymentStatus: input.status });
    await tx.payment.update({ where: { id: payment.id }, data: { lastWebhookAt } });
    return applied("PAYMENT_DECLINED", order.id);
  } else if (input.status === "AUTHORIZED") {
    await tx.payment.update({ where: { id: payment.id }, data: { status: "AUTHORIZED", lastWebhookAt } });
    return applied("PAYMENT_AUTHORIZED", order.id);
  }
  return ignored("PAYMENT_REGRESSION");
}
