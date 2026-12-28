import { describe, expect, it } from 'vitest'
import type { Item } from '@/api/types'
import { addItem, addUnit, cartProblem, changeCents, confirmPayment, knownItems, LIMITS, reviewPayment, loadCart, loadTerms, noTerms, readCode, removeUnit, saleBody, saveCart, saveTerms, setQuantity, totalCents, type Cart } from './cart'

const item = (id: string, over: Partial<Item> = {}): Item => ({ id, sku: id, name: id, priceCents: 1000, tracking: 'QUANTITY', identifierKind: 'SERIAL', availableQuantity: 5, product: { name: id, brand: 'x', category: { name: 'c', slug: 'c' } }, ...over })
const cable = item('cabo')
const phone = item('fone', { tracking: 'SERIALIZED', priceCents: 90_000, availableQuantity: 2 })
const unit = (n: number) => ({ id: `u${n}`, end: `000${n}` })

describe('carrinho', () => {
  it('soma o mesmo produto numa linha só e para no livre', () => {
    let cart: Cart = []
    for (let i = 0; i < 6; i++) cart = addItem(cart, cable).cart
    expect(cart).toHaveLength(1)
    expect(cart[0].quantity).toBe(5)
    expect(addItem(cart, cable).problem).toBe('Só há 5 livres.')
  })
  it('deixa diminuir quando o livre caiu e tira a linha no zero', () => {
    const cart = setQuantity([], cable, 4).cart
    const less = { ...cable, availableQuantity: 1 }
    expect(setQuantity(cart, less, 3).cart[0].quantity).toBe(3)
    expect(setQuantity(cart, less, 0).cart).toEqual([])
  })
  it('limita 100 por linha, 30 linhas e sem estoque', () => {
    const many = item('m', { availableQuantity: 500 })
    expect(setQuantity([], many, LIMITS.perLine + 1).problem).toMatch('100')
    let cart: Cart = []
    for (let i = 0; i < LIMITS.lines; i++) cart = addItem(cart, item(`p${i}`)).cart
    expect(addItem(cart, item('extra')).problem).toMatch('30')
    expect(addItem(cart, item('p0')).problem).toBeUndefined()
    expect(addItem([], item('z', { availableQuantity: 0 })).cart).toEqual([])
  })
  it('recusa unidade repetida, além do livre e além de 25', () => {
    let cart = addUnit([], phone, unit(1)).cart
    expect(addUnit(cart, phone, unit(1)).problem).toMatch('já está')
    cart = addUnit(cart, phone, unit(2)).cart
    expect(addUnit(cart, phone, unit(3)).problem).toMatch('Não há outra')
    expect(removeUnit(cart, 'fone', 'u1')[0].units).toEqual([unit(2)])
    const big = { ...phone, availableQuantity: 99 }
    let full: Cart = []
    for (let i = 0; i < LIMITS.units; i++) full = addUnit(full, big, unit(i)).cart
    expect(addUnit(full, big, unit(99)).problem).toMatch('25')
  })
  it('calcula total, troco e monta o corpo da venda', () => {
    let cart = setQuantity([], cable, 2).cart
    cart = addUnit(cart, phone, unit(1)).cart
    const items = [cable, phone]
    expect(totalCents(cart, items)).toBe(92_000)
    expect(changeCents(92_000, 100_000)).toBe(8000)
    expect(changeCents(92_000, 90_000)).toBe(-2000)
    expect(saleBody(cart, items, 'CASH', 'ignorada')).toEqual({ method: 'CASH', paymentReceived: true, expectedTotalCents: 92_000, customerId: '', items: [{ variantId: 'cabo', quantity: 2 }, { variantId: 'fone', quantity: 1, unitIds: ['u1'] }] })
    expect(saleBody(cart, items, 'PIX', ' abc123 ').paymentReference).toBe('abc123')
    expect(saleBody(cart, items, 'PIX', ' ')).not.toHaveProperty('paymentReference')
  })
  it('aponta o que falta antes de vender', () => {
    expect(cartProblem([], [])).toMatch('ao menos')
    expect(cartProblem(addItem([], phone).cart, [phone])).toMatch('unidade')
    expect(cartProblem(addItem([], cable).cart, [])).toMatch('saiu da loja')
    expect(cartProblem(addItem([], cable).cart, [{ ...cable, availableQuantity: 0 }])).toBeNull()
  })
  it('desfaz a forma de pagamento escolhida quando o total muda', () => {
    const paid = confirmPayment(1000)
    expect(reviewPayment(paid, 1000)).toBe(paid)
    const stale = reviewPayment(paid, 2000)
    expect(stale).toEqual({ total: null, was: 1000 })
    expect(reviewPayment(stale, 1000)).toEqual({ total: null, was: 1000 })
    // Escolhida antes de pôr produto: pede de novo, sem falar em total anterior.
    expect(reviewPayment(confirmPayment(0), 1000)).toEqual({ total: null, was: null })
  })
  it('usa o produto lido só quando a lista veio cortada', () => {
    expect(knownItems([cable], true, [phone, cable])).toEqual([cable, phone])
    expect(knownItems([cable], false, [phone])).toEqual([cable])
  })
  it('separa IMEI de número de série', () => {
    expect(readCode('35 693803 564380 9')).toEqual({ identifier: '356938035643809', kind: 'IMEI' })
    expect(readCode(' SN-ABC12345 ')).toEqual({ identifier: 'SN-ABC12345', kind: 'SERIAL' })
  })
  it('guarda o carrinho por usuário', () => {
    const data = new Map<string, string>()
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) }
    const cart = addItem([], cable).cart
    saveCart(store, 'a', cart)
    expect(loadCart(store, 'a')).toEqual(cart)
    expect(loadCart(store, 'b')).toEqual([])
    saveCart(store, 'a', [])
    expect(data.size).toBe(0)
    data.set('orla-mobile-carrinho', 'lixo')
    expect(loadCart(store, 'a')).toEqual([])
  })
})

describe('cliente e desconto na venda', () => {
  const cart = setQuantity([], cable, 2).cart
  it('manda o total já com desconto, e só o que foi escolhido', () => {
    const terms = { customerId: 'c1', discount: { unit: 'percent' as const, text: '10' } }
    expect(saleBody(cart, [cable], 'CASH', '', terms)).toMatchObject({ expectedTotalCents: 1800, discountCents: 200, customerId: 'c1' })
    expect(Object.keys(saleBody(cart, [cable], 'CASH', ''))).toEqual(['method', 'paymentReceived', 'expectedTotalCents', 'customerId', 'items'])
  })
  it('sobrevive a recarregar e é de quem montou a venda', () => {
    const box = new Map<string, string>()
    const store = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k) }
    const terms = { customerId: 'c1', discount: { unit: 'value' as const, text: '5,00' } }
    saveTerms(store, 'ana', terms)
    expect(loadTerms(store, 'ana')).toEqual(terms)
    expect(loadTerms(store, 'bia')).toEqual(noTerms)
    saveTerms(store, 'ana', noTerms)
    expect(box.size).toBe(0)
  })
})
