import { describe, expect, it } from 'vitest'
import { centsToInput, maskMoney, parseCents, pasteMoney } from './money'

/** Digita uma tecla por vez, como no aparelho. */
const type = (keys: string, from = '') => [...keys].reduce((shown, key) => maskMoney(shown + key, shown), from)
const erase = (shown: string) => maskMoney(shown.slice(0, -1), shown, true)

describe('campo de dinheiro', () => {
  it('os algarismos entram pela direita', () => {
    expect(type('1')).toBe('0,01')
    expect(type('12345')).toBe('123,45')
    expect(type('123456')).toBe('1.234,56')
    expect(type('999999999')).toBe('9.999.999,99')
  })
  it('letra, sinal e excesso não entram', () => {
    expect(type('1a2-b3')).toBe('1,23')
    expect(type('abc')).toBe('')
    const most = type('10000000000')
    expect(parseCents(most)).toBe(100_000_000_00)
    expect(type('9', most)).toBe(most)
  })
  it('apagar tudo volta a vazio; zero digitado fica zero', () => {
    expect(erase('12,34')).toBe('1,23')
    expect(erase('0,01')).toBe('')
    expect(maskMoney('', '12,00', true)).toBe('')
    expect(type('0')).toBe('0,00')
    expect(type('005')).toBe('0,05')
    expect(erase('0,00')).toBe('')
  })
  it('colar vale o que está escrito', () => {
    for (const text of ['1.234,56', '1234,56', 'R$ 1.234,56', ' 1234.56 ', 'R$\u00a01.234,56']) expect(pasteMoney(text)).toBe('1.234,56')
    expect(pasteMoney('R$ 50')).toBe('50,00')
    expect(pasteMoney('50')).toBe('50,00')
    for (const text of ['abc', '-5', '1,234', '', '999999999999']) expect(pasteMoney(text)).toBeNull()
  })
  it('valor salvo aparece formatado e volta igual', () => {
    for (const cents of [0, 5, 100, 123_456, 100_000_000_00]) expect(parseCents(centsToInput(cents))).toBe(cents)
    expect(centsToInput(-123_456)).toBe('1.234,56')
  })
})
