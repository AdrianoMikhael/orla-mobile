import { AppError } from "../middlewares/errors.js";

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
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) {
    throw new AppError(400, "INVALID_MONEY", "Total monetario invalido.");
  }
  return { subtotalCents, discountCents, shippingCents, totalCents };
}
