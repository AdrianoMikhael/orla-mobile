import type { FinanceSummary, Method } from '@/api/types'
import { addDays, daysBetween, instantFromLocal, isLocalDate, type LocalDate } from '@/domain/time'

/** Centavos em texto (inteiro grande) para reais, sem passar por `Number`. */
export function formatBigCents(value: bigint | string): string {
  const cents = BigInt(value)
  const abs = cents < 0n ? -cents : cents
  return `${cents < 0n ? '-' : ''}R$\u00a0${(abs / 100n).toLocaleString('pt-BR')},${String(abs % 100n).padStart(2, '0')}`
}

export const periods = ['hoje', '7', '30', 'datas'] as const
export type Period = (typeof periods)[number]

/** Dias escolhidos, com a ponta final incluída. O servidor aceita até 366 dias. */
export function periodDays(period: Period, today: LocalDate, from: string, to: string): { from: LocalDate; to: LocalDate; problem: string | null } {
  if (period !== 'datas') return { from: addDays(today, period === 'hoje' ? 0 : 1 - Number(period)), to: today, problem: null }
  const first = isLocalDate(from) ? from : addDays(today, -29)
  const last = isLocalDate(to) ? to : today
  const span = daysBetween(first, last) + 1
  return { from: first, to: last, problem: span < 1 ? 'A data final vem antes da inicial.' : span > 366 ? 'Escolha no máximo 366 dias.' : null }
}

/** O fim é o primeiro instante do dia seguinte: o servidor não inclui o limite final. */
export const instants = (from: LocalDate, to: LocalDate) => ({ from: instantFromLocal(from, '00:00'), to: instantFromLocal(addDays(to, 1), '00:00') })

export interface MethodTotal { method: Method | null; received: bigint; refunded: bigint; receipts: number; refunds: number }
/** Junta balcão e online na mesma forma de pagamento, da que mais entrou para a que menos. */
export function byMethod(groups: FinanceSummary['groups']): MethodTotal[] {
  const found = new Map<Method | null, MethodTotal>()
  for (const g of groups) {
    const total = found.get(g.method) ?? { method: g.method, received: 0n, refunded: 0n, receipts: 0, refunds: 0 }
    found.set(g.method, { method: g.method, received: total.received + BigInt(g.receivedCents), refunded: total.refunded + BigInt(g.refundedCents), receipts: total.receipts + g.receipts, refunds: total.refunds + g.refunds })
  }
  return [...found.values()].sort((a, b) => (a.received < b.received ? 1 : a.received > b.received ? -1 : 0))
}

/** Largura da barra em porcentagem da maior. */
export const share = (value: bigint, top: bigint): number => (top > 0n ? Number((value * 1000n) / top) / 10 : 0)
