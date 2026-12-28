import { describe, expect, it } from "vitest";
import { orderTotals, refundedShare } from "./money.js";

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

  it("recusa subtotal que nao cabe no banco, mesmo com o desconto trazendo o total para baixo", () => {
    expect(() => orderTotals([{ unitPriceCents: 100_000_000, quantity: 30 }], 0, 2_000_000_000)).toThrow("Total monetario invalido");
    expect(orderTotals([{ unitPriceCents: 2_147_483_647, quantity: 1 }], 0).totalCents).toBe(2_147_483_647);
  });
});

describe("refundedShare", () => {
  it("sem desconto devolve o preco cheio do que voltou", () => {
    expect(refundedShare({ subtotalCents: 1_000, totalCents: 1_000 }, 300)).toBe(300);
  });

  it("reparte o desconto e fecha no total, em qualquer ordem", () => {
    const order = { subtotalCents: 1_000, totalCents: 899 };
    const steps = [333, 666, 1_000].map((returned) => refundedShare(order, returned));
    expect(steps).toEqual([299, 598, 899]);
  });

  it("nao perde precisao em valores grandes", () => {
    expect(refundedShare({ subtotalCents: 2_147_483_647, totalCents: 2_147_483_646 }, 2_147_483_646)).toBe(2_147_483_645);
  });
});
