import { describe, expect, it } from "vitest";
import { normalizeTaxId, taxIdKind } from "./tax-id.js";

describe("CPF e CNPJ", () => {
  it("aceita com ou sem pontuacao, inclusive o CNPJ com letras", () => {
    expect(taxIdKind(normalizeTaxId("529.982.247-25"))).toBe("CPF");
    expect(taxIdKind(normalizeTaxId("11.222.333/0001-81"))).toBe("CNPJ");
    // Exemplo publicado pela Receita Federal para o formato novo.
    expect(taxIdKind(normalizeTaxId("12.abc.345/01de-35"))).toBe("CNPJ");
  });
  it("recusa digito errado, repetido e tamanho errado", () => {
    for (const value of ["52998224724", "11111111111", "11222333000182", "00000000000000", "12ABC34501DE36", "123", ""]) expect(taxIdKind(value), value).toBeNull();
  });
});
