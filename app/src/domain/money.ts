/** Dinheiro em centavos inteiros. */
export type Cents = number

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

export const formatCents = (value: Cents): string => brl.format(value / 100)

/** Texto do campo de valor, sem símbolo nem sinal: `123456` → `1.234,56`. */
export const centsToInput = (value: Cents): string => {
  const abs = Math.abs(value)
  return `${String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, '.')},${String(abs % 100).padStart(2, '0')}`
}

/** Cem milhões de reais, o teto dos comandos, têm onze algarismos com os centavos. */
const MAX_DIGITS = 11
/**
 * O que o campo mostra depois de cada tecla: os algarismos entram pela direita e a vírgula anda sozinha.
 * Apagar até sobrar só zero esvazia o campo, porque vazio quer dizer "não informado".
 */
export function maskMoney(typed: string, before: string, erasing = false): string {
  const digits = typed.replace(/\D/g, '').replace(/^0+/, '')
  if (digits.length > MAX_DIGITS) return before
  if (digits) return centsToInput(Number(digits))
  return erasing || !/\d/.test(typed) ? '' : '0,00'
}
/** Texto colado: `1.234,56`, `1234,56`, `R$ 50` e `12.50` valem o que dizem. O que não é valor não entra. */
export function pasteMoney(text: string): string | null {
  const cents = parseCents(text.replace(/\s/g, ''))
  return cents === null || String(cents).length > MAX_DIGITS ? null : centsToInput(cents)
}

/**
 * Lê um valor digitado em pt-BR direto para centavos, sem passar por ponto flutuante.
 * Aceita `1.234,56`, `1234,5`, `1234` e `12.50` (teclado que só oferece ponto).
 * Devolve `null` para vazio, negativo, letras ou mais de duas casas.
 */
export function parseCents(text: string): Cents | null {
  const raw = text.trim().replace(/^R\$\s*/i, '')
  let whole: string
  let fraction: string
  let m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{0,2}))?$/.exec(raw)
  if (m) {
    whole = m[1].replaceAll('.', '')
    fraction = m[2] ?? ''
  } else {
    m = /^(\d+)\.(\d{1,2})$/.exec(raw)
    if (!m) return null
    whole = m[1]
    fraction = m[2]
  }
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0') || 0)
  return Number.isSafeInteger(cents) ? cents : null
}

export const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0)

/** Divide sem perder centavo: a sobra vai, de um em um, para as primeiras parcelas. */
export function split(total: Cents, count: number): Cents[] {
  const base = Math.floor(total / count)
  const rest = total - base * count
  return Array.from({ length: count }, (_, i) => base + (i < rest ? 1 : 0))
}
