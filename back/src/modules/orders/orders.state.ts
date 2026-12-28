import { OrderStatus, Prisma } from "@prisma/client";
import { openPersonalData } from "../../lib/privacy.crypto.js";
import { AppError } from "../../middlewares/errors.js";

export const orderView = {
  items: true,
  payment: {
    omit: { metadata: true },
    include: { actions: { select: { kind: true, status: true, completedAt: true } } },
  },
  delivery: { omit: { metadata: true } },
  returnRequest: { omit: { reasonCiphertext: true, reason: true } },
} satisfies Prisma.OrderInclude;

export const orderResponse = {
  include: orderView, omit: { requestHash: true, idempotencyKey: true, addressSnapshot: true, addressCiphertext: true },
} as const;

export const operationalOrderView = {
  items: true,
  payment: { select: {
    id: true, status: true, amountCents: true, paidAt: true, actions: orderView.payment.include.actions,
  } },
  delivery: { select: { id: true, status: true, quoteCents: true, requestedAt: true, deliveredAt: true } },
  returnRequest: orderView.returnRequest,
} satisfies Prisma.OrderInclude;

export function presentReturn<T extends { orderId: string; reason: string; reasonCiphertext: string | null }>(record: T) {
  const { reasonCiphertext, reason, ...entry } = record;
  return { ...entry, reason: reasonCiphertext ? openPersonalData(`order-return:${record.orderId}`, reasonCiphertext) : reason };
}

export async function lockOrderRow(tx: Prisma.TransactionClient, id: string, ownerId?: string) {
  const owner = ownerId ? Prisma.sql`AND "userId" = ${ownerId}::uuid` : Prisma.empty;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Order" WHERE id = ${id}::uuid ${owner} FOR UPDATE`;
  if (!rows.length) throw new AppError(404, "ORDER_NOT_FOUND", "Pedido nao encontrado.");
}

export async function lockOrder(tx: Prisma.TransactionClient, id: string, ownerId?: string) {
  await lockOrderRow(tx, id, ownerId);
  return readOrderForTransition(tx, id);
}

export function readOrderForTransition(tx: Prisma.TransactionClient, id: string) {
  return tx.order.findUniqueOrThrow({
    where: { id },
    include: {
      items: { include: { variant: { select: { tracking: true } } } },
      payment: true, delivery: true, returnRequest: true,
    },
  });
}

export type LockedOrder = Awaited<ReturnType<typeof lockOrder>>;

export async function transitionOrder(
  tx: Prisma.TransactionClient, order: { id: string; status: OrderStatus },
  toStatus: OrderStatus, reason: string, actorUserId?: string,
) {
  if (order.status === toStatus) return;
  await tx.order.update({
    where: { id: order.id },
    data: { status: toStatus, cancelledAt: toStatus === OrderStatus.CANCELLED ? new Date() : undefined },
  });
  await tx.orderStatusHistory.create({
    data: { orderId: order.id, fromStatus: order.status, toStatus, reason, actorUserId },
  });
}
