import type { Movement, Sale, StockMovement } from '@/api/types'
import { sum, type Cents } from './money'
import { addDays, instantFromLocal, localDateOf, type LocalDate } from './time'

/** O primeiro dia do mês desta data. */
export const monthStart = (date: LocalDate): LocalDate => `${date.slice(0, 7)}-01`

export function shiftMonth(date: LocalDate, by: number): LocalDate {
  const [year, month] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 + by, 1)).toISOString().slice(0, 10)
}

const weekdayOf = (date: LocalDate) => new Date(`${date}T12:00:00Z`).getUTCDay()

/** As semanas do mês, de domingo a sábado. `null` é a casa de outro mês. */
export function monthWeeks(date: LocalDate): (LocalDate | null)[][] {
  const first = monthStart(date)
  const next = shiftMonth(first, 1)
  const cells: (LocalDate | null)[] = Array.from({ length: weekdayOf(first) }, () => null)
  for (let day = first; day < next; day = addDays(day, 1)) cells.push(day)
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
}

/** Do primeiro instante do mês ao primeiro do mês seguinte, no fuso da loja. */
export const monthPeriod = (date: LocalDate) => ({ from: instantFromLocal(monthStart(date), '00:00'), to: instantFromLocal(shiftMonth(date, 1), '00:00') })

export interface SalesDay { sales: Sale[]; /** O que entrou pelas vendas do dia, como no painel: a devolução conta no dia em que foi feita. */ soldCents: Cents; count: number; refundedCents: Cents }
export interface StockDay { movements: StockMovement[]; in: number; out: number }

const paid = (sale: Sale) => sale.payment?.status === 'PAID' || sale.payment?.status === 'REFUNDED'

export function salesByDay(sales: Sale[], refunds: Movement[] = []): Map<LocalDate, SalesDay> {
  const days = new Map<LocalDate, SalesDay>()
  const at = (day: LocalDate) => {
    let found = days.get(day)
    if (!found) days.set(day, (found = { sales: [], soldCents: 0, count: 0, refundedCents: 0 }))
    return found
  }
  for (const sale of sales) {
    const day = at(localDateOf(sale.createdAt))
    day.sales.push(sale)
    if (!paid(sale)) continue
    day.soldCents += sale.totalCents
    day.count += 1
  }
  for (const refund of refunds) at(localDateOf(refund.occurredAt)).refundedCents += refund.amountCents
  return days
}

export function stockByDay(movements: StockMovement[]): Map<LocalDate, StockDay> {
  return new Map([...Map.groupBy(movements, (m) => localDateOf(m.createdAt))].map(([day, list]) => [day, {
    movements: list, in: sum(list.map((m) => Math.max(0, m.quantity))), out: sum(list.map((m) => Math.max(0, -m.quantity))),
  }]))
}

const oneDecimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })
const whole = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 })
/** Valor que cabe na casa do dia: `280`, `3,4 mil`, `13 mil`, `1,2 mi`. */
export function shortMoney(cents: Cents): string {
  const reais = cents / 100
  // Arredondar primeiro: 999,60 é "1 mil", não "1.000".
  if (Math.round(reais) < 1_000) return whole.format(reais)
  if (reais < 9_950) return `${oneDecimal.format(reais / 1_000)} mil`
  if (reais < 999_500) return `${whole.format(reais / 1_000)} mil`
  return `${oneDecimal.format(reais / 1_000_000)} mi`
}
export const wholeMoney = (cents: Cents): string => `R$ ${whole.format(cents / 100)}`
