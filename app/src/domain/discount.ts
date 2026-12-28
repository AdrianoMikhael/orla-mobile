import { parseCents, type Cents } from './money'

/** Regras de desconto e de pontos do balcão. O servidor confere tudo de novo. */
export type DiscountUnit = 'percent' | 'value'
export interface Discount { unit: DiscountUnit; /** O que a pessoa digitou. */ text: string }
export const noDiscount: Discount = { unit: 'percent', text: '' }

const HELP = 'Use de 0 a 99,99, com até duas casas.'
/** Desconto em centavos. O percentual arredonda para o centavo mais próximo, sem ponto flutuante. */
export function discountCents(subtotal: Cents, { unit, text }: Discount): { cents: Cents; problem?: string } {
  const raw = text.trim()
  if (!raw) return { cents: 0 }
  let cents: Cents
  if (unit === 'value') {
    const value = parseCents(raw)
    if (value === null) return { cents: 0, problem: 'Informe um valor em reais.' }
    cents = value
  } else {
    const m = /^(\d{1,2})(?:[.,](\d{0,2}))?$/.exec(raw)
    if (!m) return { cents: 0, problem: HELP }
    cents = Number((BigInt(subtotal) * BigInt(Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))) + 5000n) / 10000n)
  }
  // O servidor não registra venda de valor zero.
  if (cents > 0 && cents >= subtotal) return { cents: 0, problem: 'O desconto precisa ser menor que a venda.' }
  return { cents }
}

/** Um ponto a cada R$ 10,00 pagos, sem fração. */
export const pointsFor = (paid: Cents): number => Math.max(0, Math.floor(paid / 1000))
export const pointsText = (n: number): string => `${n.toLocaleString('pt-BR')} ${Math.abs(n) === 1 ? 'ponto' : 'pontos'}`

/** Parte do total que cabe ao que já voltou: o desconto é repartido, e a última devolução leva o arredondamento. */
export function refundedShare(sale: { subtotalCents: Cents; totalCents: Cents }, returned: Cents): Cents {
  if (returned >= sale.subtotalCents) return sale.totalCents
  return Number((BigInt(sale.totalCents) * BigInt(returned)) / BigInt(sale.subtotalCents))
}
