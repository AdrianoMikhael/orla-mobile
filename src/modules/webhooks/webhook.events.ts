import { randomUUID } from "node:crypto";
import { DeliveryStatus, PaymentStatus, type WebhookChannel } from "@prisma/client";
import { z } from "zod";
import { sha256 } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";

const references = {
  externalId: z.string().min(1).max(180),
  orderId: z.uuid().optional(),
};
export const paymentPayloadSchema = z.object({
  ...references, status: z.enum(PaymentStatus),
  amountCents: z.number().int().nonnegative().max(2_147_483_647).optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  live: z.boolean().optional(),
});
export const deliveryPayloadSchema = z.object({
  ...references, status: z.enum(DeliveryStatus), replacementExternalId: references.externalId.optional(),
});

export type PaymentPayload = z.infer<typeof paymentPayloadSchema>;
export type DeliveryPayload = z.infer<typeof deliveryPayloadSchema>;
type Receipt = { id: string; outcome: "queued" | "duplicate" | "conflict" };

export async function enqueueWebhook(input: {
  channel: WebhookChannel; provider: string; eventId: string; type: string; occurredAt: number;
  payload: PaymentPayload | DeliveryPayload;
}): Promise<Receipt> {
  // The timestamp of a delivery attempt can be renewed by the provider.
  // The first authenticated copy owns the saved event time and payload.
  const payloadHash = sha256(JSON.stringify([input.type, input.payload]));
  return prisma.$transaction(async (tx) => {
    const id = randomUUID();
    const { count } = await tx.webhookEvent.createMany({
      data: [{
        id, channel: input.channel, provider: input.provider, externalId: input.eventId, type: input.type,
        occurredAt: new Date(input.occurredAt * 1000), payload: input.payload, payloadHash, nextAttemptAt: new Date(),
      }],
      skipDuplicates: true,
    });
    if (count) return { id, outcome: "queued" };
    const where = { channel_provider_externalId: { channel: input.channel, provider: input.provider, externalId: input.eventId } };
    const saved = await tx.webhookEvent.findUniqueOrThrow({ where, select: { id: true, payloadHash: true } });
    const conflict = Boolean(saved.payloadHash && saved.payloadHash !== payloadHash);
    await tx.webhookEvent.update({
      where: { id: saved.id },
      data: {
        duplicateCount: { increment: 1 },
        conflictCount: conflict ? { increment: 1 } : undefined,
      },
    });
    return { id: saved.id, outcome: conflict ? "conflict" : "duplicate" };
  });
}
