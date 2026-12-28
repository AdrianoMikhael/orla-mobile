import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyMockSignature, verifyNinetyNineSignature, verifyStripeSignature } from "./webhook.signatures.js";

const now = 1_780_000_000;
const tolerance = 300;
const body = Buffer.from('{"id":"evento-ficticio","message":"ação"}');
const secret = "chave-ficticia-de-teste";

function signed(timestamp: number, bytes = body) {
  return createHmac("sha256", secret).update(`${timestamp}.`).update(bytes).digest("hex");
}

describe("Verificação de assinaturas de webhook", () => {
  it("valida o mock somente com os bytes e a hora assinados", () => {
    const valid = { body, secret, now, tolerance, timestamp: String(now), signature: signed(now) };
    expect(verifyMockSignature(valid)).toBe(true);
    expect(verifyMockSignature({ ...valid, body: Buffer.concat([body, Buffer.from(" ")]) })).toBe(false);
    expect(verifyMockSignature({ ...valid, timestamp: String(now + 1) })).toBe(false);
    expect(verifyMockSignature({ ...valid, secret: "outra-chave-ficticia" })).toBe(false);
    for (const time of [now - 301, now + 301]) {
      expect(verifyMockSignature({ ...valid, timestamp: String(time), signature: signed(time) })).toBe(false);
    }
  });

  it("aceita a assinatura v1 do Stripe junto a outras versões e exige uma hora única", () => {
    const check = (header: string) => verifyStripeSignature({ body, header, secret, now, tolerance });
    const signature = signed(now);
    expect(check(`v1=${"a".repeat(64)},t=${now},v1=${signature},unknown=value`)).toBe(true);
    expect(check(`t=${now},v0=${signature}`)).toBe(false);
    expect(check(`t=${now},t=${now},v1=${signature}`)).toBe(false);
    expect(check(`t=${now},v1=${signature}=extra`)).toBe(false);
    expect(check(`t=${now - 301},v1=${signed(now - 301)}`)).toBe(false);
  });

  it("verifica a 99Entrega na codificação configurada, sem aceitar outra implicitamente", () => {
    const hex = createHmac("sha256", secret).update(body).digest("hex");
    const base64 = Buffer.from(hex, "hex").toString("base64");
    const input = { body, secret };
    expect(verifyNinetyNineSignature({ ...input, signature: base64, encoding: "base64" })).toBe(true);
    expect(verifyNinetyNineSignature({ ...input, signature: hex, encoding: "hex" })).toBe(true);
    expect(verifyNinetyNineSignature({ ...input, signature: hex, encoding: "base64" })).toBe(false);
    expect(verifyNinetyNineSignature({ ...input, signature: base64.slice(0, -1), encoding: "base64" })).toBe(false);
  });
});
