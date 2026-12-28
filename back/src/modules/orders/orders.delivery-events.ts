import { type DeliveryStatus, type Prisma } from "@prisma/client";
import type { DeliveryPayload } from "../webhooks/webhook.events.js";
import { applied, ignored, WebhookWorkError, type WebhookOutcome } from "../webhooks/webhook.processing.js";
import { lockOrder, transitionOrder } from "./orders.state.js";

const progress: Record<DeliveryStatus, number> = {
  PENDING: 0, QUOTED: 1, REQUESTED: 2, ACCEPTED: 3, PICKED_UP: 4, IN_TRANSIT: 5,
  DELIVERED: 6, FAILED: 6, CANCELLED: 6,
};
const terminal = new Set<DeliveryStatus>(["DELIVERED", "FAILED", "CANCELLED"]);

export async function applyDeliveryEvent(tx: Prisma.TransactionClient,
  input: DeliveryPayload & { provider: string; occurredAt: Date },
): Promise<WebhookOutcome> {
  const matched = await tx.delivery.findUnique({
    where: { provider_externalId: { provider: input.provider, externalId: input.externalId } },
    select: { orderId: true },
  });
  const orderId = matched?.orderId ?? input.orderId;
  if (!orderId) throw new WebhookWorkError("DELIVERY_REFERENCE_NOT_FOUND", true);
  if (input.orderId && input.orderId !== orderId) throw new WebhookWorkError("DELIVERY_REFERENCE_MISMATCH");
  const order = await lockOrder(tx, orderId);
  const delivery = order.delivery;
  if (!delivery || !delivery.externalId) throw new WebhookWorkError("DELIVERY_REFERENCE_NOT_FOUND", true);
  if (delivery.provider !== input.provider) throw new WebhookWorkError("DELIVERY_REFERENCE_MISMATCH");
  if (delivery.lastWebhookAt && input.occurredAt < delivery.lastWebhookAt) return ignored("STALE_EVENT");
  if (terminal.has(delivery.status)) return ignored("DELIVERY_TERMINAL");

  const confirmedId = input.replacementExternalId ?? input.externalId;
  const reassigned = confirmedId !== delivery.externalId && input.replacementExternalId !== undefined;
  if (delivery.externalId !== input.externalId && delivery.externalId !== confirmedId) {
    throw new WebhookWorkError("DELIVERY_REFERENCE_MISMATCH");
  }
  if (delivery.status === input.status && !reassigned) return ignored("STATE_ALREADY_APPLIED");
  const earlyReassignment = reassigned && input.provider === "99" && progress[delivery.status] <= progress.ACCEPTED;
  if (reassigned && !earlyReassignment) return ignored("DELIVERY_REASSIGNMENT_NOT_ALLOWED");
  if (!earlyReassignment && progress[input.status] <= progress[delivery.status]) return ignored("DELIVERY_REGRESSION");
  // A later event can arrive before the intermediate steps, so accept valid forward jumps.
  await tx.delivery.update({
    where: { id: delivery.id },
    data: {
      externalId: confirmedId, status: input.status, lastWebhookAt: input.occurredAt,
      deliveredAt: input.status === "DELIVERED" ? input.occurredAt : undefined,
    },
  });
  if (input.status === "DELIVERED" && order.status === "SHIPPED") {
    await transitionOrder(tx, order, "DELIVERED", "DELIVERY_WEBHOOK");
  }
  return applied(earlyReassignment ? "DELIVERY_REASSIGNED" : "DELIVERY_UPDATED", order.id);
}
