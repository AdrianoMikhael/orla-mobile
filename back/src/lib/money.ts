import { AppError } from "../middlewares/errors.js";

/** Maior valor das colunas INTEGER do banco. */
export const MAX_INT4 = 2_147_483_647;

export function orderTotals(
  items: Array<{ unitPriceCents: number; quantity: number }>,
  shippingCents: number,
  discountCents = 0,
) {
  const values = [...items.flatMap((item) => [item.unitPriceCents, item.quantity]), shippingCents, discountCents];
  if (!values.every(Number.isSafeInteger) || items.some((item) => item.unitPriceCents < 0 || item.quantity < 1)) {
    throw new AppError(400, "INVALID_MONEY", "Valores monetarios invalidos.");
  }
  const subtotalCents = items.reduce((total, item) => total + item.unitPriceCents * item.quantity, 0);
  const totalCents = subtotalCents + shippingCents - discountCents;
  if (totalCents < 0 || subtotalCents > MAX_INT4 || totalCents > MAX_INT4) {
    throw new AppError(400, "INVALID_MONEY", "Total monetario invalido.");
  }
  return { subtotalCents, discountCents, shippingCents, totalCents };
}

/** Parte do total que cabe aos itens ja devolvidos. O desconto e repartido e a ultima devolucao leva o arredondamento. */
export function refundedShare(order: { subtotalCents: number; totalCents: number }, returnedCents: number) {
  if (returnedCents >= order.subtotalCents) return order.totalCents;
  return Number(BigInt(order.totalCents) * BigInt(returnedCents) / BigInt(order.subtotalCents));
}
