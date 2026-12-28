import { randomUUID } from "node:crypto";
import { type PaymentActionKind, Prisma } from "@prisma/client";
import { paymentGateway } from "../../integrations/gateways.js";
import { GatewayError, nextAttempt, withDeadline } from "../../integrations/transport.js";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { queueAttempts } from "../../monitoring/metrics.js";
import { lockOrder, transitionOrder } from "./orders.state.js";

export function queuePaymentAction(tx: Prisma.TransactionClient, paymentId: string, kind: PaymentActionKind) {
  return tx.paymentAction.createMany({ data: [{ paymentId, kind, nextAttemptAt: new Date() }], skipDuplicates: true });
}

function dueAction(now: Date): Prisma.PaymentActionWhereInput {
  return { OR: [
    { status: "PENDING", nextAttemptAt: { lte: now } },
    { status: "PROCESSING", leaseUntil: { lte: now } },
  ] };
}

async function processPaymentAction(id: string) {
  const now = new Date();
  const leaseId = randomUUID();
  const claimed = await prisma.paymentAction.updateMany({
    where: { id, ...dueAction(now) },
    data: { status: "PROCESSING", leaseId, leaseUntil: new Date(now.getTime() + 60_000), attempts: { increment: 1 } },
  });
  if (!claimed.count) return;
  const action = await prisma.paymentAction.findUniqueOrThrow({ where: { id }, include: { payment: true } });
  if (action.leaseId !== leaseId) return;
  try {
    if (action.attempts > 6) throw new GatewayError("REJECTED");
    const payment = action.payment;
    if (action.kind === "REFUND" && payment.status !== "REFUNDED") {
      if (payment.status !== "PAID" || !payment.externalId || payment.provider !== paymentGateway.name) {
        throw new GatewayError("NOT_CONFIGURED");
      }
      const externalId = payment.externalId;
      await withDeadline((signal) => paymentGateway.refund({
        externalId, amountCents: payment.amountCents, idempotencyKey: id, signal,
      }), env.INTEGRATION_TIMEOUT_MS);
    } else if (action.kind === "CANCEL_CHECKOUT" && payment.status !== "PAID" && payment.status !== "REFUNDED") {
      if (!payment.externalId || payment.provider !== paymentGateway.name) throw new GatewayError("NOT_CONFIGURED");
      const externalId = payment.externalId;
      await withDeadline((signal) => paymentGateway.cancelCheckout({ externalId, idempotencyKey: id, signal }), env.INTEGRATION_TIMEOUT_MS);
    }

    const recorded = await prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, payment.orderId);
      const completed = await tx.paymentAction.updateMany({
        where: { id, leaseId, status: "PROCESSING" },
        data: { status: "COMPLETED", completedAt: new Date(), leaseId: null, leaseUntil: null },
      });
      if (!completed.count) return false;
      if (action.kind !== "REFUND") return true;
      await tx.payment.update({
        where: { id: payment.id }, data: { status: "REFUNDED", checkoutUrl: null, refundedAt: order.payment?.refundedAt ?? new Date() },
      });
      if (order.status === "CANCELLED" || (order.status === "DELIVERED" && order.returnRequest?.status === "RECEIVED")) {
        await transitionOrder(tx, order, "REFUNDED", "REFUND_CONFIRMED");
      }
      return true;
    });
    if (recorded) {
      queueAttempts.inc({ queue: "PAYMENT_ACTION", outcome: "COMPLETED" });
      logger.info({ actionId: id, orderId: payment.orderId, kind: action.kind }, "Operacao de pagamento finalizada");
    }
  } catch (error) {
    const review = action.attempts >= 6 || (error instanceof GatewayError && !error.retryable);
    const recorded = await prisma.paymentAction.updateMany({
      where: { id, leaseId, status: "PROCESSING" },
      data: {
        status: review ? "NEEDS_REVIEW" : "PENDING", nextAttemptAt: nextAttempt(action.attempts, error), leaseId: null, leaseUntil: null,
      },
    });
    if (recorded.count) {
      queueAttempts.inc({ queue: "PAYMENT_ACTION", outcome: review ? "NEEDS_REVIEW" : "RETRY" });
      logger.warn({ actionId: id, orderId: action.payment.orderId, kind: action.kind, attempts: action.attempts, review }, "Falha na operacao de pagamento");
    }
  }
}

export async function processDuePaymentActions() {
  const actions = await prisma.paymentAction.findMany({
    where: dueAction(new Date()), orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: 20, select: { id: true },
  });
  // Keep a bounded number of external calls in flight.
  for (let offset = 0; offset < actions.length; offset += 4) {
    await Promise.all(actions.slice(offset, offset + 4).map(({ id }) => processPaymentAction(id)));
  }
}
