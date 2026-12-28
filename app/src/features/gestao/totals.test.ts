import { describe, expect, it } from 'vitest'
import { byMethod, formatBigCents, instants, periodDays, share } from './totals'

describe('financeiro', () => {
  it('escreve centavos grandes sem perder precisão', () => {
    expect(formatBigCents('900719925474099312')).toBe('R$\u00a09.007.199.254.740.993,12')
    expect(formatBigCents('-5')).toBe('-R$\u00a00,05')
    expect(formatBigCents(0n)).toBe('R$\u00a00,00')
  })
  it('monta os períodos com a ponta final incluída', () => {
    expect(periodDays('7', '2026-12-26', '', '')).toMatchObject({ from: '2026-12-20', to: '2026-12-26' })
    expect(periodDays('hoje', '2026-12-26', '', '')).toMatchObject({ from: '2026-12-26' })
    expect(instants('2026-12-26', '2026-12-26')).toEqual({ from: '2026-12-26T03:00:00.000Z', to: '2026-12-27T03:00:00.000Z' })
  })
  it('recusa período invertido ou maior que 366 dias', () => {
    expect(periodDays('datas', '2026-12-26', '2026-12-26', '2026-12-25').problem).toBeTruthy()
    expect(periodDays('datas', '2026-12-26', '2025-12-26', '2026-12-26').problem).toBeNull()
    expect(periodDays('datas', '2026-12-26', '2025-12-25', '2026-12-26').problem).toBeTruthy()
  })
  it('soma os canais por forma de pagamento', () => {
    const g = { provider: 'x', receipts: 1, refunds: 0, refundedCents: '0' }
    const totals = byMethod([{ ...g, channel: 'COUNTER', method: 'PIX', receivedCents: '100' }, { ...g, channel: 'ONLINE', method: 'PIX', receivedCents: '50' }, { ...g, channel: 'ONLINE', method: null, receivedCents: '900' }])
    expect(totals.map((t) => [t.method, t.received, t.receipts])).toEqual([[null, 900n, 1], ['PIX', 150n, 2]])
    expect(share(150n, 900n)).toBeCloseTo(16.6)
    expect(share(0n, 0n)).toBe(0)
  })
})
