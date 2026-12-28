/** CPF e CNPJ como o servidor aceita. O CNPJ pode ter letras desde julho de 2026. */
export const normalizeTaxId = (text: string): string => text.replace(/[\s./-]/g, '').toUpperCase()

function digitOf(body: string, top: number): number {
  // O peso anda de 2 até `top`, da direita para a esquerda, e recomeça.
  const rest = [...body].reverse().reduce((sum, char, i) => sum + (char.charCodeAt(0) - 48) * (2 + (i % (top - 1))), 0) % 11
  return rest < 2 ? 0 : 11 - rest
}

export function taxIdKind(value: string): 'CPF' | 'CNPJ' | null {
  if (/^(.)\1+$/.test(value)) return null
  const kind = /^\d{11}$/.test(value) ? 'CPF' : /^[0-9A-Z]{12}\d{2}$/.test(value) ? 'CNPJ' : null
  if (!kind) return null
  const top = kind === 'CPF' ? 11 : 9
  const body = value.slice(0, -2)
  const first = digitOf(body, top)
  return value.endsWith(`${first}${digitOf(`${body}${first}`, top)}`) ? kind : null
}

export const formatCnpj = (value: string): string => value.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5')
/** CPF com a pontuação no lugar, também enquanto a pessoa digita. */
export const formatCpf = (text: string): string => text.replace(/\D/g, '').slice(0, 11).replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(.{7})(\d)/, '$1.$2').replace(/^(.{11})(\d)/, '$1-$2')
export const formatPostalCode = (value: string): string => value.replace(/^(\d{5})(\d{3})$/, '$1-$2')
