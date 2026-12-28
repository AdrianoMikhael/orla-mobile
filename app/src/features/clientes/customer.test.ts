import { describe, expect, it } from 'vitest'
import { hasAreaCode, initials, purchases } from './customer'

describe('cliente', () => {
  it('monta as iniciais', () => expect(['Maria da Silva', 'Ágata', ' joão  neto '].map(initials)).toEqual(['MS', 'Á', 'JN']))
  it('pede DDD, com ou sem o 55', () => {
    expect(['(82) 99999-1234', '8233334444', '+55 82 99999-1234'].map(hasAreaCode)).toEqual([true, true, true])
    expect(['99999-1234', 'telefone', '', '1234567890123456'].map(hasAreaCode)).toEqual([false, false, false, false])
  })
  it('conta as compras', () => expect([0, 1, 2].map(purchases)).toEqual(['Nenhuma compra', '1 compra', '2 compras']))
})
