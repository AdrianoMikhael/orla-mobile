import { describe, expect, it } from 'vitest'
import { discountCents, pointsFor, refundedShare } from './discount'

describe('desconto', () => {
  it('calcula percentual em centavos exatos', () => {
    expect(discountCents(3990, { unit: 'percent', text: '10' })).toEqual({ cents: 399 })
    expect(discountCents(3995, { unit: 'percent', text: '12,5' })).toEqual({ cents: 499 })
    expect(discountCents(1005, { unit: 'percent', text: '10' })).toEqual({ cents: 101 })
    expect(discountCents(1000, { unit: 'percent', text: ' ' })).toEqual({ cents: 0 })
  })
  it('recusa percentual inválido e desconto do tamanho da venda', () => {
    for (const text of ['100', '-1', 'dez', '10,555', '1e1']) expect(discountCents(1000, { unit: 'percent', text }).problem, text).toBeTruthy()
    expect(discountCents(1000, { unit: 'value', text: '10,00' }).problem).toMatch('menor')
    expect(discountCents(10, { unit: 'percent', text: '99' }).problem).toMatch('menor')
    expect(discountCents(1000, { unit: 'value', text: '9,99' })).toEqual({ cents: 999 })
    expect(discountCents(0, { unit: 'percent', text: '10' })).toEqual({ cents: 0 })
  })
})

describe('pontos e devolução', () => {
  it('um ponto a cada dez reais pagos', () => expect([999, 1000, 25_050, -1].map(pointsFor)).toEqual([0, 1, 25, 0]))
  it('reparte o desconto e fecha no total', () => {
    expect([333, 666, 1000].map((n) => refundedShare({ subtotalCents: 1000, totalCents: 899 }, n))).toEqual([299, 598, 899])
    expect(refundedShare({ subtotalCents: 1000, totalCents: 1000 }, 300)).toBe(300)
  })
})
