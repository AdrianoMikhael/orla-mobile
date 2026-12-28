export type TaxIdKind = "CPF" | "CNPJ";

/** Tira pontos, barras, hifens e espacos. O CNPJ pode ter letras desde julho de 2026. */
export const normalizeTaxId = (text: string) => text.replace(/[\s./-]/g, "").toUpperCase();

const digit = (sum: number) => { const rest = sum % 11; return rest < 2 ? 0 : 11 - rest; };

/** O peso anda de 2 ate `top`, da direita para a esquerda, e recomeca. O valor da letra e o codigo dela menos 48. */
function check(body: string, top: number) {
  return digit([...body].reverse().reduce((sum, char, index) => sum + (char.charCodeAt(0) - 48) * (2 + index % (top - 1)), 0));
}

/** Diz se e CPF ou CNPJ valido, com os digitos de controle conferidos. */
export function taxIdKind(value: string): TaxIdKind | null {
  if (/^(.)\1+$/.test(value)) return null;
  const [kind, top] = /^\d{11}$/.test(value) ? ["CPF", 11] as const : /^[0-9A-Z]{12}\d{2}$/.test(value) ? ["CNPJ", 9] as const : [null, 0] as const;
  if (!kind) return null;
  const body = value.slice(0, -2);
  const first = check(body, top);
  return value.endsWith(`${first}${check(`${body}${first}`, top)}`) ? kind : null;
}
