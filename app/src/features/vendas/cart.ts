/** Regras do carrinho do balcão, sem tela. Preço e disponibilidade vêm sempre do item atual do servidor. */
import type { Item, Method, NewSale } from '@/api/types'
import { discountCents, noDiscount, type Discount } from '@/domain/discount'
import type { Cents } from '@/domain/money'

export const LIMITS = { lines: 30, perLine: 100, units: 25 }

export interface CartUnit { id: string; /** Final do IMEI ou da série, para a pessoa conferir. */ end: string }
/** Uma linha por variação. No produto serializado valem as unidades; `quantity` fica para o resto. */
export interface Line { variantId: string; quantity: number; units: CartUnit[] }
export type Cart = Line[]
export interface Change { cart: Cart; problem?: string }

export const lineQuantity = (line: Line, item: Pick<Item, 'tracking'>): number => (item.tracking === 'SERIALIZED' ? line.units.length : line.quantity)
export const maxQuantity = (item: Pick<Item, 'tracking' | 'availableQuantity'>): number =>
  Math.min(item.availableQuantity, item.tracking === 'SERIALIZED' ? LIMITS.units : LIMITS.perLine)

export const removeLine = (cart: Cart, variantId: string): Cart => cart.filter((l) => l.variantId !== variantId)
const put = (cart: Cart, line: Line): Cart => (cart.some((l) => l.variantId === line.variantId) ? cart.map((l) => (l.variantId === line.variantId ? line : l)) : [...cart, line])
const full = (cart: Cart, variantId: string) => cart.length >= LIMITS.lines && !cart.some((l) => l.variantId === variantId)
const FULL = `Uma venda leva no máximo ${LIMITS.lines} produtos diferentes.`

/** Põe o produto na venda. Por quantidade, soma um; serializado, abre a linha para escolher a unidade. */
export function addItem(cart: Cart, item: Item): Change {
  const line = cart.find((l) => l.variantId === item.id)
  if (item.availableQuantity < 1) return { cart, problem: 'Este produto está sem unidades livres.' }
  if (full(cart, item.id)) return { cart, problem: FULL }
  if (item.tracking === 'SERIALIZED') return { cart: line ? cart : [...cart, { variantId: item.id, quantity: 0, units: [] }] }
  return setQuantity(cart, item, (line?.quantity ?? 0) + 1)
}

/** Quantidade de um produto contado. Zero tira a linha; o que passa do livre ou do limite é recusado. */
export function setQuantity(cart: Cart, item: Item, quantity: number): Change {
  if (quantity < 1) return { cart: removeLine(cart, item.id) }
  if (full(cart, item.id)) return { cart, problem: FULL }
  const now = cart.find((l) => l.variantId === item.id)?.quantity ?? 0
  const max = maxQuantity(item)
  // Diminuir sempre pode: o livre pode ter caído depois que o item entrou.
  if (quantity > max && quantity > now) return { cart, problem: max >= LIMITS.perLine ? `Máximo de ${LIMITS.perLine} por produto.` : `Só há ${max} ${max === 1 ? 'livre' : 'livres'}.` }
  return { cart: put(cart, { variantId: item.id, quantity, units: [] }) }
}

export function addUnit(cart: Cart, item: Item, unit: CartUnit): Change {
  const units = cart.find((l) => l.variantId === item.id)?.units ?? []
  if (units.some((u) => u.id === unit.id)) return { cart, problem: 'Esta unidade já está na venda.' }
  if (full(cart, item.id)) return { cart, problem: FULL }
  if (units.length >= LIMITS.units) return { cart, problem: `Máximo de ${LIMITS.units} unidades por produto.` }
  if (units.length >= item.availableQuantity) return { cart, problem: 'Não há outra unidade livre deste produto.' }
  return { cart: put(cart, { variantId: item.id, quantity: 0, units: [...units, unit] }) }
}

export const removeUnit = (cart: Cart, variantId: string, unitId: string): Cart =>
  cart.map((l) => (l.variantId === variantId ? { ...l, units: l.units.filter((u) => u.id !== unitId) } : l))

const itemsOf = (cart: Cart, items: readonly Item[]) => cart.flatMap((line) => {
  const item = items.find((i) => i.id === line.variantId)
  return item ? [{ line, item, quantity: lineQuantity(line, item) }] : []
})

export const totalCents = (cart: Cart, items: readonly Item[]): Cents => itemsOf(cart, items).reduce((sum, { item, quantity }) => sum + item.priceCents * quantity, 0)

/** O que impede a venda de ser montada. Falta de estoque não entra: quem decide é o servidor, e repetir uma venda já gravada tem de passar. */
export function cartProblem(cart: Cart, items: readonly Item[]): string | null {
  if (!cart.length) return 'Escolha ao menos um produto.'
  const known = itemsOf(cart, items)
  if (known.length < cart.length) return 'Tire o produto que saiu da loja.'
  return known.some((k) => k.quantity < 1) ? 'Escolha a unidade de cada produto.' : null
}

/** Tocar na forma de pagamento registra o recebimento, e só para o total que estava na tela nessa hora. `was` guarda o que deixou de valer. */
export interface Confirmation { total: Cents | null; was: Cents | null }
export const unconfirmed: Confirmation = { total: null, was: null }
export const confirmPayment = (total: Cents): Confirmation => ({ total, was: null })
export const reviewPayment = (c: Confirmation, total: Cents): Confirmation => (c.total !== null && c.total !== total ? { total: null, was: c.total || null } : c)

/** Com a lista cortada, o produto achado pela leitura do código vale pelo que o servidor devolveu na leitura. */
export const knownItems = (items: Item[], more: boolean, scanned: readonly Item[]): Item[] =>
  (more ? [...items, ...scanned.filter((s) => !items.some((i) => i.id === s.id))] : items)

/** Troco em centavos; negativo é o que ainda falta. */
export const changeCents = (total: Cents, received: Cents): Cents => received - total

/** De quem é a compra e quanto se tira do preço. */
export interface Terms { customerId: string | null; discount: Discount }
export const noTerms: Terms = { customerId: null, discount: noDiscount }

export function saleBody(cart: Cart, items: readonly Item[], method: Method, reference: string, terms: Terms = noTerms): NewSale {
  const subtotal = totalCents(cart, items)
  const discount = discountCents(subtotal, terms.discount).cents
  return {
    method, paymentReceived: true, expectedTotalCents: subtotal - discount,
    ...(discount > 0 && { discountCents: discount }), customerId: terms.customerId ?? '',
    ...(method !== 'CASH' && reference.trim() && { paymentReference: reference.trim() }),
    items: itemsOf(cart, items).map(({ line, item, quantity }) => ({ variantId: item.id, quantity, ...(item.tracking === 'SERIALIZED' && { unitIds: line.units.map((u) => u.id) }) })),
  }
}

/** 15 dígitos é IMEI; o resto é número de série. */
export function readCode(text: string): { identifier: string; kind: 'IMEI' | 'SERIAL' } {
  const digits = text.replace(/[\s-]/g, '')
  return /^\d{15}$/.test(digits) ? { identifier: digits, kind: 'IMEI' } : { identifier: text.trim(), kind: 'SERIAL' }
}

export const CART_KEY = 'orla-mobile-carrinho'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const isLine = (l: unknown): l is Line => {
  const line = l as Line | null
  return typeof line?.variantId === 'string' && Number.isInteger(line.quantity) && Array.isArray(line.units) && line.units.every((u) => typeof u?.id === 'string' && typeof u.end === 'string')
}

/** O carrinho é de quem o montou: outra pessoa na mesma aba começa vazia. */
export function loadCart(store: Store, userId: string): Cart {
  try {
    const saved = JSON.parse(store.getItem(CART_KEY) ?? 'null') as { userId?: unknown; lines?: unknown } | null
    return saved?.userId === userId && Array.isArray(saved.lines) ? saved.lines.filter(isLine).slice(0, LIMITS.lines) : []
  } catch {
    return []
  }
}

export function saveCart(store: Store, userId: string, cart: Cart): void {
  try {
    if (cart.length) store.setItem(CART_KEY, JSON.stringify({ userId, lines: cart }))
    else store.removeItem(CART_KEY)
  } catch { /* sem armazenamento, o carrinho vale só enquanto a tela está aberta */ }
}

/** Cliente e desconto também sobrevivem a recarregar: repetir uma venda sem resposta exige os mesmos dados. */
export const TERMS_KEY = 'orla-mobile-carrinho-condicoes'
export function loadTerms(store: Store, userId: string): Terms {
  try {
    const saved = JSON.parse(store.getItem(TERMS_KEY) ?? 'null') as { userId?: unknown; customerId?: unknown; discount?: { unit?: unknown; text?: unknown } } | null
    if (saved?.userId !== userId) return noTerms
    const { customerId, discount } = saved
    return {
      customerId: typeof customerId === 'string' ? customerId : null,
      discount: (discount?.unit === 'percent' || discount?.unit === 'value') && typeof discount.text === 'string' ? { unit: discount.unit, text: discount.text } : noDiscount,
    }
  } catch {
    return noTerms
  }
}
export function saveTerms(store: Store, userId: string, terms: Terms): void {
  try {
    if (terms.customerId || terms.discount.text) store.setItem(TERMS_KEY, JSON.stringify({ userId, ...terms }))
    else store.removeItem(TERMS_KEY)
  } catch { /* como o carrinho */ }
}
