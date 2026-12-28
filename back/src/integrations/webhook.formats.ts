import { z } from "zod";

const externalId = z.string().min(1).max(180);
export const mockEventSchema = z.object({
  id: externalId, type: z.string().min(1).max(120),
  occurredAt: z.number().int().positive().optional(),
  data: z.object({
    externalId, status: z.string().min(1).max(60), orderId: z.uuid().optional(),
    amountCents: z.number().int().nonnegative().optional(), currency: z.string().regex(/^[A-Za-z]{3}$/).optional(),
  }),
});

const stripe = z.object({
  id: externalId, type: z.string(), created: z.number().int().nonnegative(), livemode: z.boolean(),
  data: z.object({ object: z.unknown() }),
});
const checkout = z.object({
  id: externalId, client_reference_id: z.uuid(),
  metadata: z.object({ orla_order_id: z.uuid() }),
  amount_total: z.number().int().nonnegative(),
  currency: z.literal("brl"),
  payment_status: z.enum(["paid", "unpaid", "no_payment_required"]),
});

// The receiver must verify the original signed bytes before calling a format mapper.
export function normalizeStripeEvent(value: unknown) {
  const event = stripe.parse(value);
  const statuses = {
    "checkout.session.completed": "PAID",
    "checkout.session.async_payment_succeeded": "PAID",
    "checkout.session.async_payment_failed": "FAILED",
    "checkout.session.expired": "CANCELLED",
  } as const;
  if (!Object.hasOwn(statuses, event.type)) return null;
  const session = checkout.parse(event.data.object);
  if (session.client_reference_id !== session.metadata.orla_order_id) {
    throw new Error("Referencias do pedido diferentes no evento Stripe.");
  }
  const status = statuses[event.type as keyof typeof statuses];
  if (status === "PAID" && session.payment_status !== "paid") return null;
  return {
    provider: "stripe" as const, id: event.id, type: event.type, occurredAt: event.created, live: event.livemode,
    externalId: session.id, orderId: session.client_reference_id, amountCents: session.amount_total, currency: "BRL" as const, status,
  };
}

export const delivery99EventSchema = z.object({
  event: z.string(), event_id: externalId, message: z.string().max(32_000),
  timestamp: z.number().int().nonnegative(),
});

export function normalizeNinetyNineEvent(value: unknown) {
  const event = delivery99EventSchema.parse(value);
  const states = {
    DriverAccepted: "ACCEPTED", DriverArrived: "ACCEPTED", DriverBeginCharge: "IN_TRANSIT",
    DriverCanceled: "REQUESTED", BroadcastTimeout: "FAILED", OrderCompleted: "DELIVERED", OrderClosed: "CANCELLED",
  } as const;
  if (!Object.hasOwn(states, event.event)) return null;
  const data = JSON.parse(event.message) as unknown;
  const base = { provider: "99" as const, id: event.event_id, type: event.event, occurredAt: event.timestamp };
  if (event.event === "DriverCanceled") {
    const reassignment = z.object({
      old_order_id: externalId, new_order_id: z.string().max(180), external_order_id: z.uuid().optional(),
    }).parse(data);
    return {
      ...base, status: reassignment.new_order_id ? "REQUESTED" as const : "CANCELLED" as const,
      externalId: reassignment.old_order_id, orderId: reassignment.external_order_id,
      replacementExternalId: reassignment.new_order_id || undefined,
    };
  }
  const message = z.object({ order_id: externalId, external_order_id: z.uuid().optional() }).parse(data);
  return {
    ...base, status: states[event.event as keyof typeof states], externalId: message.order_id, orderId: message.external_order_id,
  };
}
