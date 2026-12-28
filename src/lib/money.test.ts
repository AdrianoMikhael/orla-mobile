import { describe, expect, it } from "vitest";
import { orderTotals } from "./money.js";

describe("orderTotals", () => {
  it("calcula tudo em centavos sem ponto flutuante", () => {
    expect(orderTotals([{ unitPriceCents: 4_599_00, quantity: 1 }], 1_990, 990)).toEqual({
      subtotalCents: 4_599_00,
      discountCents: 990,
      shippingCents: 1_990,
      totalCents: 4_609_00,
    });
  });

  it("rejeita quantidade invalida", () => {
    expect(() => orderTotals([{ unitPriceCents: 100, quantity: 0 }], 0)).toThrow("Valores monetarios invalidos");
  });
});
