import { describe, expect, it } from 'vitest'
import { changedText, judge, sameProduct, sameVariant } from './safety'

describe('gravação sem resposta', () => {
  const pending = { version: 3, onHand: 5, at: 0 }
  it('só libera sozinho com o saldo relido e igual', () => {
    expect(judge(pending, undefined)).toBe('unread')
    expect(judge(pending, { stockVersion: 3 })).toBe('same')
    expect(judge(pending, { stockVersion: 4 })).toBe('changed')
  })
  it('diz de quanto para quanto', () => {
    expect(changedText(5, 8)).toBe('O saldo mudou de 5 para 8. A gravação pode já ter valido. Confira antes de repetir.')
    expect(changedText(5, 5)).toContain('está em 5')
  })
})

describe('produto que já existe', () => {
  const products = [{ name: 'Cabo USB', brand: 'Orla' }]
  it('casa nome e marca, sem ligar para maiúscula', () => {
    expect(sameProduct(products, ' cabo usb ', 'ORLA')).toBe(products[0])
    expect(sameProduct(products, 'Cabo USB', 'Outra')).toBeUndefined()
  })
  it('separa a mesma variação de um código ocupado', () => {
    const variant = { sku: 'CB-1', name: 'Preto', priceCents: 100, tracking: 'QUANTITY' }
    expect(sameVariant([variant], { ...variant, sku: 'cb-1' })).toBe(variant)
    expect(sameVariant([variant], { ...variant, name: 'Branco' })).toBe('other')
    expect(sameVariant([variant], { ...variant, sku: 'CB-2' })).toBeUndefined()
  })
})
