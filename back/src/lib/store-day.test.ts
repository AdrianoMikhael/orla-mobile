import { expect, it } from "vitest";
import { storeDay } from "./store-day.js";

it("usa o dia da loja mesmo depois da meia-noite em UTC", () => {
  expect(storeDay("America/Sao_Paulo", new Date("2027-01-02T01:00:00Z"))).toEqual({
    from: new Date("2027-01-01T03:00:00Z"),
    to: new Date("2027-01-02T03:00:00Z"),
  });
});

it("calcula cada limite do dia no próprio deslocamento de fuso", () => {
  expect(storeDay("America/New_York", new Date("2027-03-14T20:00:00Z"))).toEqual({
    from: new Date("2027-03-14T05:00:00Z"),
    to: new Date("2027-03-15T04:00:00Z"),
  });
});
