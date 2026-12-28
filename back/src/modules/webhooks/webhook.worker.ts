import { randomUUID } from "node:crypto";
import { Prisma, type WebhookAttemptOutcome, type WebhookEvent, type WebhookStatus } from "@prisma/client";
import { env } from "../../config/env.js";
import { NinetyNineDeliveryGateway } from "../../integrations/delivery.99.js";
import { deliveryGateway } from "../../integrations/gateways.js";
import { GatewayError, nextAttempt, withDeadline } from "../../integrations/transport.js";
import { logger } from "../../lib/logger.js";
import { runWithWorkerLease } from "../../lib/redis.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { applyDeliveryEvent } from "../orders/orders.delivery-events.js";
import { applyPaymentEvent } from "../orders/orders.payment-events.js";
import { deliveryPayloadSchema, paymentPayloadSchema, type DeliveryPayload } from "./webhook.events.js";
import { WebhookWorkError } from "./webhook.processing.js";
import { businessIncidents, observeWorker, queueAttempts } from "../../monitoring/metrics.js";

const attemptsPerCycle = 5;
export const retryableWebhookCodes = [
  "PAYMENT_REFERENCE_NOT_FOUND", "PAYMENT_AWAITING_CONFIRMATION", "DELIVERY_REFERENCE_NOT_FOUND",
  "ORDER_NOT_FOUND", "DELIVERY_RECONCILIATION_PENDING", "WEBHOOK_PROVIDER_UNAVAILABLE",
  "WEBHOOK_PROVIDER_NOT_CONFIGURED", "WEBHOOK_PROCESSING_ERROR", "ATTEMPTS_EXHAUSTED",
] as const;

function due(now: Date): Prisma.WebhookEventWhereInput {
  return { OR: [
    { status: "PENDING", nextAttemptAt: { lte: now } },
    { status: "PROCESSING", leaseUntil: { lte: now } },
  ] };
}

async function claim(id: string) {
  const now = new Date();
  const leaseId = randomUUID();
  return prisma.$transaction(async (tx) => {
    const update = await tx.webhookEvent.updateMany({
      where: { id, ...due(now) },
      data: { status: "PROCESSING", leaseId, leaseUntil: new Date(now.getTime() + 60_000), attempts: { increment: 1 } },
    });
    if (!update.count) return null;
    const event = await tx.webhookEvent.findUniqueOrThrow({ where: { id } });
    await tx.webhookAttempt.updateMany({
      where: { eventId: id, outcome: "PROCESSING" },
      data: { outcome: "RETRY", code: "LEASE_EXPIRED", finishedAt: now },
    });
    await tx.webhookAttempt.create({ data: { eventId: id, number: event.attempts } });
    return event;
  });
}

async function reconcileNinetyNine(payload: DeliveryPayload): Promise<DeliveryPayload> {
  const gateway = deliveryGateway;
  if (!(gateway instanceof NinetyNineDeliveryGateway)) throw new WebhookWorkError("WEBHOOK_PROVIDER_NOT_CONFIGURED");
  const snapshot = await withDeadline((signal) => gateway.webhookSnapshot({
    externalId: payload.externalId, orderId: payload.orderId, signal,
  }), env.INTEGRATION_TIMEOUT_MS);
  const finalStates = ["DELIVERED", "FAILED", "CANCELLED"];
  if (finalStates.includes(payload.status) && !finalStates.includes(snapshot.status) && snapshot.externalId === payload.externalId) {
    throw new WebhookWorkError("DELIVERY_RECONCILIATION_PENDING", true);
  }
  return {
    ...payload, status: snapshot.status, orderId: snapshot.orderId,
    replacementExternalId: snapshot.externalId !== payload.externalId ? snapshot.externalId : undefined,
  };
}

async function finish(
  tx: Prisma.TransactionClient, event: WebhookEvent, status: WebhookStatus,
  outcome: WebhookAttemptOutcome, code: string, retryAt?: Date,
) {
  const now = new Date();
  const success = status === "PROCESSED" || status === "IGNORED";
  const updated = await tx.webhookEvent.updateMany({
    where: { id: event.id, leaseId: event.leaseId, status: "PROCESSING" },
    data: {
      status, result: success ? code : null, error: success ? null : code,
      nextAttemptAt: retryAt, processedAt: success ? now : null, leaseId: null, leaseUntil: null,
    },
  });
  if (updated.count) {
    await tx.webhookAttempt.update({
      where: { eventId_number: { eventId: event.id, number: event.attempts } },
      data: { outcome, code, finishedAt: now },
    });
  }
  return updated.count > 0;
}

function classify(error: unknown) {
  if (error instanceof WebhookWorkError) return error;
  if (error instanceof GatewayError) {
    if (error.code === "NOT_CONFIGURED") return new WebhookWorkError("WEBHOOK_PROVIDER_NOT_CONFIGURED");
    return new WebhookWorkError(error.retryable ? "WEBHOOK_PROVIDER_UNAVAILABLE" : "WEBHOOK_PROVIDER_REJECTED", error.retryable);
  }
  if (error instanceof AppError && error.code === "ORDER_NOT_FOUND") return new WebhookWorkError("ORDER_NOT_FOUND", true);
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return new WebhookWorkError("WEBHOOK_REFERENCE_CONFLICT");
  }
  return new WebhookWorkError("WEBHOOK_PROCESSING_ERROR", true);
}

async function processEvent(id: string) {
  const event = await claim(id);
  if (!event) return;
  const maxAttempts = (event.manualRetries + 1) * attemptsPerCycle;
  try {
    if (event.attempts > maxAttempts) throw new WebhookWorkError("ATTEMPTS_EXHAUSTED");
    if (!event.occurredAt) throw new WebhookWorkError("LEGACY_PAYLOAD");
    const activeProvider = event.channel === "PAYMENT" ? env.PAYMENT_PROVIDER : env.DELIVERY_PROVIDER;
    if (event.provider !== activeProvider || (event.provider === "mock" && !env.allowMocks)) {
      throw new WebhookWorkError("WEBHOOK_PROVIDER_NOT_CONFIGURED");
    }
    const occurredAt = event.occurredAt;
    const parsed = event.channel === "PAYMENT"
      ? { channel: "PAYMENT" as const, ...paymentPayloadSchema.safeParse(event.payload) }
      : { channel: "DELIVERY" as const, ...deliveryPayloadSchema.safeParse(event.payload) };
    if (!parsed.success) throw new WebhookWorkError("INVALID_SAVED_PAYLOAD");
    if (parsed.channel === "PAYMENT" && event.provider === "stripe" && parsed.data.live !== env.PAYMENT_WEBHOOK_LIVE_MODE) {
      throw new WebhookWorkError("WEBHOOK_MODE_MISMATCH");
    }
    const dispatch = parsed.channel === "DELIVERY"
      ? event.provider === "99" ? await reconcileNinetyNine(parsed.data) : parsed.data
      : undefined;

    const processed = await prisma.$transaction(async (tx) => {
      const lease = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "WebhookEvent" WHERE id = ${id}::uuid AND "leaseId" = ${event.leaseId}::uuid
          AND status = 'PROCESSING' FOR UPDATE`;
      if (!lease.length) return;
      const result = parsed.channel === "PAYMENT"
        ? await applyPaymentEvent(tx, { ...parsed.data, provider: event.provider, occurredAt })
        : await applyDeliveryEvent(tx, { ...dispatch!, provider: event.provider, occurredAt });
      const outcome = result.applied ? "APPLIED" : "IGNORED";
      if (await finish(tx, event, result.applied ? "PROCESSED" : "IGNORED", outcome, result.code)) return { result, outcome };
    });
    if (processed) {
      queueAttempts.inc({ queue: `WEBHOOK_${event.channel}`, outcome: processed.outcome });
      if (processed.result.code === "PAYMENT_DECLINED") businessIncidents.inc({ kind: "payment_declined" });
      if (processed.result.code === "LATE_PAYMENT_REFUND_QUEUED") businessIncidents.inc({ kind: "late_payment" });
      if (processed.result.applied && dispatch?.status === "FAILED") businessIncidents.inc({ kind: "delivery_failed" });
      logger.info({ eventId: id, orderId: processed.result.orderId, channel: event.channel, code: processed.result.code,
        outcome: processed.outcome }, "Processamento de webhook");
    }
  } catch (error) {
    const classified = classify(error);
    const retry = classified.retryable && event.attempts < maxAttempts;
    const outcome = retry ? "RETRY" : "FAILED";
    const recorded = await prisma.$transaction((tx) => finish(tx, event, retry ? "PENDING" : "FAILED", outcome,
      classified.code, retry ? nextAttempt(event.attempts - event.manualRetries * attemptsPerCycle, error) : undefined));
    if (recorded) {
      queueAttempts.inc({ queue: `WEBHOOK_${event.channel}`, outcome });
      logger.warn({ eventId: id, channel: event.channel, code: classified.code, outcome }, "Falha ao processar webhook");
    }
  }
}

export async function runWebhookWorker() {
  const events = await prisma.webhookEvent.findMany({
    where: due(new Date()), orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: 24, select: { id: true },
  });
  for (let offset = 0; offset < events.length; offset += 4) {
    await Promise.all(events.slice(offset, offset + 4).map(({ id }) => processEvent(id)));
  }
}

export function startWebhookWorker() {
  let running: Promise<void> | undefined;
  function run() {
    if (running) return;
    running = observeWorker("webhooks", () => runWithWorkerLease("webhooks", runWebhookWorker)).catch(() => {
      logger.error("Falha no processamento da fila de webhooks");
    }).finally(() => { running = undefined; });
  }
  const interval = setInterval(run, 5000).unref();
  run();
  return async () => {
    clearInterval(interval);
    await running;
  };
}
