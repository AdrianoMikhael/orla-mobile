import type { Prisma } from "@prisma/client";

/** Um ponto a cada R$ 10,00 pagos, sem fracao. Nao ha resgate. */
export const CENTS_PER_POINT = 1_000;
export const pointsFor = (paidCents: number) => Math.max(0, Math.floor(paidCents / CENTS_PER_POINT));

type Sale = { id: string; customerId?: string | null; totalCents: number };

export async function creditSalePoints(tx: Prisma.TransactionClient, sale: Sale) {
  const points = sale.customerId ? pointsFor(sale.totalCents) : 0;
  if (sale.customerId && points) {
    await tx.loyaltyEntry.create({ data: { customerId: sale.customerId, orderId: sale.id, kind: "EARN", points } });
  }
  return points;
}

/** Deixa a venda valendo os pontos do que ficou pago. Chame com o pedido ja bloqueado. */
export async function reverseSalePoints(tx: Prisma.TransactionClient, sale: Sale, movementId: string, refundedCents: number) {
  if (!sale.customerId) return;
  const { _sum } = await tx.loyaltyEntry.aggregate({ where: { orderId: sale.id }, _sum: { points: true } });
  const points = pointsFor(sale.totalCents - refundedCents) - (_sum.points ?? 0);
  if (points < 0) {
    await tx.loyaltyEntry.create({ data: { customerId: sale.customerId, orderId: sale.id, movementId, kind: "REVERSE", points } });
  }
}
