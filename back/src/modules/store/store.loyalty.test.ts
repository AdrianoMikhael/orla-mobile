import { describe, expect, it } from "vitest";
import { pointsFor } from "./store.loyalty.js";

describe("pontos", () => {
  it("um ponto a cada R$ 10,00, sem fracao", () => {
    expect([999, 1_000, 1_999, 25_050, 0, -5].map(pointsFor)).toEqual([0, 1, 1, 25, 0, 0]);
  });
});
