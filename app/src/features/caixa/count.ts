import type { Counts, Method } from '@/api/types'
import { methods } from '@/domain/labels'
import { formatCents, parseCents, sum, type Cents } from '@/domain/money'

/** Maior valor que o servidor guarda. */
export const MAX_CENTS = 2_147_483_647

/**
 * Valor contado, como o servidor aceita. Vazio vale zero só quando nada era esperado.
 * No Pix e no cartão, quando saiu mais do que entrou, o que se digita é o que saiu e vai negativo.
 * Dinheiro na gaveta nunca é negativo.
 */
export function countedOf(method: Method, text: string, expected: Cents): Cents | null {
  const cents = text.trim() === '' && expected === 0 ? 0 : parseCents(text)
  if (cents === null || cents > MAX_CENTS) return null
  return method !== 'CASH' && expected < 0 && cents > 0 ? -cents : cents
}

/** Contado menos esperado: negativo é falta, positivo é sobra. */
export const differencesOf = (counted: Counts, expected: Counts): Counts =>
  Object.fromEntries(methods.map((m: Method) => [m, counted[m] - expected[m]])) as Counts

export type Verdict = 'confere' | 'falta' | 'sobra'
export const verdictOf = (difference: Cents): Verdict => (difference === 0 ? 'confere' : difference < 0 ? 'falta' : 'sobra')
export const differenceText = (difference: Cents): string =>
  difference === 0 ? 'Confere' : `${difference < 0 ? 'Falta' : 'Sobra'} ${formatCents(Math.abs(difference))}`

/** Resumo do turno. Falta numa forma não apaga sobra em outra. */
export function summarize(differences: Counts): { verdict: Verdict; text: string } {
  const values = methods.map((m) => differences[m])
  const short = sum(values.filter((v) => v < 0))
  const over = sum(values.filter((v) => v > 0))
  if (!short && !over) return { verdict: 'confere', text: 'Sem diferença' }
  const text = [short && differenceText(short), over && differenceText(over)].filter(Boolean).join(', ')
  return { verdict: short ? 'falta' : 'sobra', text }
}
