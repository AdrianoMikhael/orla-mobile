import { describe, expect, it } from 'vitest'
import type { Movement, Sale, StockMovement } from '@/api/types'
import { monthPeriod, monthWeeks, salesByDay, shiftMonth, shortMoney, stockByDay } from './calendar'

const sale = (id: string, createdAt: string, totalCents: number, status: 'PAID' | 'REFUNDED' | 'CANCELLED' | 'PENDING' = 'PAID') =>
  ({ id, createdAt, totalCents, payment: { status } }) as Sale

describe('semanas do mês', () => {
  it('começa no domingo e completa a última semana', () => {
    const weeks = monthWeeks('2026-12-30')
    expect(weeks).toHaveLength(5)
    expect(weeks[0]).toEqual([null, null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'])
    expect(weeks[4]).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null])
  })
  it('conta fevereiro bissexto e o mês que cabe em quatro semanas', () => {
    expect(monthWeeks('2028-02-10').flat().filter(Boolean)).toHaveLength(29)
    expect(monthWeeks('2026-02-10')).toHaveLength(4)
  })
  it('atravessa o ano', () => {
    expect(shiftMonth('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftMonth('2027-01-15', -1)).toBe('2026-12-01')
  })
  it('vai de meia-noite a meia-noite no fuso da loja', () => {
    expect(monthPeriod('2026-12-30')).toEqual({ from: '2026-12-01T03:00:00.000Z', to: '2027-01-01T03:00:00.000Z' })
  })
})

describe('totais do dia', () => {
  it('põe a venda das 23h no dia da loja, e não no dia do servidor', () => {
    const days = salesByDay([sale('a', '2026-12-30T02:30:00.000Z', 1000), sale('b', '2026-12-30T03:00:00.000Z', 500)])
    expect(days.get('2026-12-29')).toMatchObject({ count: 1, soldCents: 1000 })
    expect(days.get('2026-12-30')).toMatchObject({ count: 1, soldCents: 500 })
  })
  it('conta a venda devolvida no dia da venda e a devolução no dia em que foi feita', () => {
    const refund = { occurredAt: '2026-12-30T15:00:00.000Z', amountCents: 700 } as Movement
    const days = salesByDay([sale('a', '2026-12-28T15:00:00.000Z', 700, 'REFUNDED')], [refund])
    expect(days.get('2026-12-28')).toMatchObject({ count: 1, soldCents: 700, refundedCents: 0 })
    expect(days.get('2026-12-30')).toMatchObject({ count: 0, soldCents: 0, refundedCents: 700, sales: [] })
  })
  it('mostra a venda não paga na lista, sem somar', () => {
    const day = salesByDay([sale('a', '2026-12-28T15:00:00.000Z', 700, 'CANCELLED')]).get('2026-12-28')
    expect(day).toMatchObject({ count: 0, soldCents: 0 })
    expect(day?.sales).toHaveLength(1)
  })
  it('separa o que entrou do que saiu do estoque', () => {
    const move = (quantity: number, createdAt: string) => ({ quantity, createdAt }) as StockMovement
    const days = stockByDay([move(10, '2026-12-28T15:00:00.000Z'), move(-3, '2026-12-28T16:00:00.000Z'), move(-1, '2026-12-29T16:00:00.000Z')])
    expect(days.get('2026-12-28')).toMatchObject({ in: 10, out: 3 })
    expect(days.get('2026-12-29')).toMatchObject({ in: 0, out: 1 })
  })
})

it('encurta o valor sem trocar a ordem de grandeza', () => {
  expect([0, 27_980, 99_960, 337_830, 995_100, 1_250_000, 99_960_000, 123_000_000].map(shortMoney)).toEqual(['0', '280', '1 mil', '3,4 mil', '10 mil', '13 mil', '1 mi', '1,2 mi'])
})
