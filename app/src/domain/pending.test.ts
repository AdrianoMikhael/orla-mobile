import { describe, expect, it } from 'vitest'
import type { InventoryRow, Purchase, Sale, Shift, Warranty } from '@/api/types'
import { pendingOf, type Records } from './pending'

const now = new Date('2026-06-10T15:00:00Z')
const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString()
const shift = (over: Partial<Shift> = {}): Shift => ({ id: 's1', cashierId: 'eu', openedAt: ago(2), closedAt: null, reviewedAt: null, openingCashCents: 5000, ...over })
const variant = (id: string, available: number, minStock = 2, over: Partial<InventoryRow> = {}) => ({ id, name: '128 GB', availableQuantity: available, minStock, active: true, product: { name: `Galaxy ${id}`, brand: 'Samsung' }, ...over }) as InventoryRow
const purchase = (id: string, variantId: string, expectedAt: string | null, over: Partial<Purchase> = {}) => ({ id, number: `PUR-${id}`, supplier: { id: 'f', name: 'Fornecedor', active: true }, status: 'ORDERED', expectedAt, createdAt: ago(48), items: [{ id: 'l', variantId, orderedQuantity: 5, receivedQuantity: 0 }], ...over }) as Purchase
const warranty = (id: string, status: Warranty['status'], hours = 1) => ({ id, orderItemId: `i${id}`, orderId: 'o', status, reason: 'Não liga', updatedAt: ago(hours), createdAt: ago(hours) }) as Warranty
const order = (id: string, status: Sale['status']) => ({ id, number: `ORL-${id}`, channel: 'ONLINE', status, totalCents: 1000, createdAt: ago(3), payment: null }) as Sale
const run = (records: Records, role: 'STAFF' | 'MANAGER' | 'ADMIN' = 'MANAGER') => pendingOf(records, role, 'eu', now)
const brief = (records: Records, role?: 'STAFF' | 'MANAGER' | 'ADMIN') => run(records, role).map((p) => [p.id, p.group, p.action.label])

describe('caixa', () => {
  it('fechado pede ação e vem primeiro, na frente de produto zerado', () => {
    const list = run({ shift: null, inventory: [variant('a', 0)] })
    expect(list.map((p) => p.id)).toEqual(['caixa-fechado', 'estoque-a'])
    expect(list[0].action).toMatchObject({ openShift: true, label: 'Abrir caixa' })
  })
  it('sem resposta não inventa caixa', () => expect(run({})).toEqual([]))
  it('aberto anda; há mais de 14 h pede o fechamento', () => {
    expect(brief({ shift: shift() })).toEqual([['caixa-s1', 'andando', 'Ver caixa']])
    expect(brief({ shift: shift({ openedAt: ago(15) }) })).toEqual([['caixa-s1', 'agir', 'Fechar caixa']])
  })
  it('revisão só para o proprietário', () => {
    const records = { closedShifts: [shift({ id: 'x', cashierId: 'b', closedAt: ago(1) }), shift({ id: 'y', closedAt: ago(1), reviewedAt: ago(0) })], personName: () => 'Bia' }
    expect(run(records, 'ADMIN').map((p) => [p.title, p.group])).toEqual([['Caixa de Bia', 'andando']])
    expect(run(records, 'MANAGER')).toEqual([])
  })
})

describe('estoque', () => {
  const inventory = [variant('baixo', 2), variant('zero', 0), variant('bom', 9), variant('fora', 0, 2, { active: false })]
  it('zerado antes de baixo; gerente repõe', () => {
    expect(brief({ inventory })).toEqual([['estoque-zero', 'agir', 'Repor'], ['estoque-baixo', 'agir', 'Repor']])
    expect(run({ inventory })[0].action.to).toBe('/app/compras?nova=zero')
  })
  it('com compra em aberto, o baixo espera e o zerado continua pedindo', () => {
    const list = run({ inventory, purchases: [purchase('1', 'baixo', null), purchase('2', 'zero', null)] }).filter((p) => p.kind === 'estoque')
    expect(list.map((p) => [p.group, p.action.to])).toEqual([['agir', '/app/compras/2'], ['esperando', '/app/compras/1']])
  })
  it('atendente só vê o produto', () => {
    expect(run({ inventory }, 'STAFF').map((p) => [p.action.label, p.action.to])).toEqual([['Ver produto', '/app/estoque/zero'], ['Ver produto', '/app/estoque/baixo']])
  })
  it('ignora o que saiu do catálogo da loja', () => expect(run({ inventory, items: [] })).toEqual([]))
})

describe('compras', () => {
  const list = [purchase('atrasada', 'v', '2026-06-08T15:00:00Z'), purchase('hoje', 'v', '2026-06-10T12:00:00Z'), purchase('fim', 'v', null, { status: 'RECEIVED' })]
  it('atrasada pede recebimento, no prazo espera', () => {
    expect(brief({ purchases: list })).toEqual([['compra-atrasada', 'agir', 'Receber'], ['compra-hoje', 'esperando', 'Ver compra']])
  })
  it('atendente não vê', () => expect(run({ purchases: list }, 'STAFF')).toEqual([]))
})

describe('garantias', () => {
  const warranties = [warranty('r', 'REQUESTED'), warranty('a', 'AWAITING_RECEIPT'), warranty('n', 'IN_REVIEW'), warranty('v', 'IN_REVIEW', 6 * 24), warranty('c', 'COMPLETED')]
  it('gerente age no pedido e na análise parada', () => {
    expect(brief({ warranties })).toEqual([['garantia-v', 'agir', 'Ver análise'], ['garantia-r', 'agir', 'Pedir o produto'], ['garantia-a', 'esperando', 'Ver garantia'], ['garantia-n', 'andando', 'Ver análise']])
  })
  it('atendente só acompanha', () => {
    const list = run({ warranties }, 'STAFF')
    expect(list.map((p) => p.group)).toEqual(['esperando', 'esperando', 'andando', 'andando'])
    expect(new Set(list.map((p) => p.action.label))).toEqual(new Set(['Ver']))
  })
  it('usa o nome do produto vendido', () => {
    expect(run({ warranties: [warranty('r', 'REQUESTED')], warrantyProducts: { ir: { name: 'iPhone 15', variantId: 'x' } } })[0]).toMatchObject({ title: 'iPhone 15', good: { kind: 'celular' } })
  })
})

describe('pedidos online', () => {
  const orders = [order('s', 'SHIPPED'), order('p', 'PAID'), order('k', 'PACKING'), order('r', 'READY_FOR_DELIVERY'), order('d', 'DELIVERED'), order('w', 'PENDING_PAYMENT')]
  it('com a loja online desligada, ninguém vê', () => {
    for (const role of ['STAFF', 'MANAGER', 'ADMIN'] as const) expect(run({ orders }, role)).toEqual([])
  })
})

it('ordena por grupo antes do assunto', () => {
  const list = run({ shift: shift(), warranties: [warranty('a', 'AWAITING_RECEIPT')], inventory: [variant('zero', 0)] })
  expect(list.map((p) => p.group)).toEqual(['agir', 'esperando', 'andando'])
})
