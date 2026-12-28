// Toda venda pede cliente com cadastro completo. Isto da um a cada teste que nao trata de cliente.
import { randomInt, randomUUID } from "node:crypto";
import { personalFingerprint } from "../../src/lib/privacy.crypto.js";
import { savePrivateJson } from "../../src/lib/private-fields.js";
import { prisma } from "../../src/lib/prisma.js";

/** CPF ficticio com os digitos de controle certos. */
export function cpf() {
  let text = String(randomInt(1, 999_999_998)).padStart(9, "0");
  if (/^(.)\1+$/.test(text)) text = "123456780";
  for (const size of [10, 11]) {
    const rest = [...text].reduce((sum, digit, index) => sum + Number(digit) * (size - index), 0) % 11;
    text += rest < 2 ? 0 : 11 - rest;
  }
  return text;
}
export const fullContact = (changes: object = {}) => ({
  phone: `82 9${String(randomInt(100_000_000)).padStart(8, "0")}`, email: `${randomUUID()}@example.test`, cpf: cpf(), ...changes,
});

let saved: Promise<string> | undefined;
/** O mesmo comprador para o arquivo inteiro. */
export const buyer = () => saved ??= (async () => {
  const id = randomUUID();
  const contact = fullContact();
  const digits = contact.phone.replace(/\D/g, "");
  await prisma.storeCustomer.create({ data: {
    id, name: "Comprador Teste", searchName: "comprador teste", contactCiphertext: savePrivateJson(`store-customer-contact:${id}`, contact),
    phoneHash: personalFingerprint("customer-phone", digits), phoneLastFour: digits.slice(-4),
    cpfHash: personalFingerprint("customer-cpf", contact.cpf), cpfLastFour: contact.cpf.slice(-4),
  } });
  return id;
})();
