import { describe, expect, it } from 'vitest'
import type { Purchase, PurchaseLine, PurchaseStatus } from '@/api/types'
import { buyBody, buyProblems, canCancel, completes, missingUnits, receivedTotal, receiveBody, receiveProblems, returnBody, returnedTotal, returnProblems, sortPurchases, totalCents, type ReceiveRow, type ReturnRow } from './purchase'

const line = (ordered: number, received = 0, cost = 100): PurchaseLine => ({ id: 'l', variantId: 'v', orderedQuantity: ordered, receivedQuantity: received, returnedQuantity: 0, unitCostCents: cost })
const purchase = (id: string, status: PurchaseStatus, expectedAt: string | null, items = [line(2)]): Purchase => ({ id, number: id, supplierId: 's', supplier: { id: 's', name: 'F', active: true }, status, expectedAt, receivedAt: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', notes: null, items })
const passed = (found: Record<string, string | false>) => Object.values(found).every((v) => !v)

describe('contas da compra', () => {
  it('soma falta e total', () => {
    expect(missingUnits(purchase('a', 'PARTIALLY_RECEIVED', null, [line(5, 2), line(1)]))).toBe(4)
    expect(totalCents([line(3, 0, 250), line(2, 0, 100)])).toBe(950)
  })
  it('marca a situação de partida', () => {
    const p = purchase('a', 'PARTIALLY_RECEIVED', null, [line(5, 2), { ...line(3, 3), returnedQuantity: 1 }])
    expect([receivedTotal(p), returnedTotal(p)]).toEqual([5, 1])
  })
  it('atrasadas primeiro, sem previsão por último', () => {
    const list = [purchase('semData', 'ORDERED', null), purchase('futura', 'ORDERED', '2026-02-01T15:00:00Z'), purchase('atrasada', 'ORDERED', '2026-01-02T15:00:00Z'), purchase('pronta', 'RECEIVED', null)]
    expect(sortPurchases(list, 'abertas', '2026-01-10').map((p) => p.id)).toEqual(['atrasada', 'futura', 'semData'])
  })
  it('cancela só antes do primeiro recebimento', () => {
    expect(canCancel(purchase('a', 'ORDERED', null))).toBe(true)
    expect(canCancel(purchase('a', 'PARTIALLY_RECEIVED', null, [line(2, 1)]))).toBe(false)
  })
})

describe('nova compra', () => {
  const draft = { supplierId: 's', expected: '2026-01-10', notes: '  ', lines: [{ variantId: 'v', quantity: '3', cost: '1.234,50' }] }
  it('monta o corpo sem campos vazios', () => {
    expect(passed(buyProblems(draft, '2026-01-10'))).toBe(true)
    expect(buyBody(draft)).toEqual({ supplierId: 's', expectedAt: '2026-01-10T15:00:00.000Z', items: [{ variantId: 'v', quantity: 3, unitCostCents: 123450 }] })
  })
  it('recusa o que o servidor recusaria', () => {
    const found = buyProblems({ supplierId: '', expected: '2026-01-01', notes: '', lines: [{ variantId: 'v', quantity: '10001', cost: '' }] }, '2026-01-10')
    expect([found.supplierId, found.expected, found['q-v'], found['c-v']].every(Boolean)).toBe(true)
    expect(buyProblems({ ...draft, lines: [] }, '2026-01-10').items).toBeTruthy()
  })
})

describe('recebimento', () => {
  const plain: ReceiveRow = { variantId: 'a', missing: 3, kind: null, quantity: '3', codes: '' }
  const serial: ReceiveRow = { variantId: 'b', missing: 2, kind: 'SERIAL', quantity: '2', codes: 'abc12345\nabc12346' }
  it('manda um código por unidade e sabe quando fecha a compra', () => {
    expect(passed(receiveProblems([plain, serial]))).toBe(true)
    expect(receiveBody([plain, serial])[1]).toEqual({ variantId: 'b', quantity: 2, identifiers: ['ABC12345', 'ABC12346'] })
    expect(completes([plain, serial])).toBe(true)
    expect(completes([{ ...plain, quantity: '1' }])).toBe(false)
  })
  it('deixa de fora a linha zerada', () => {
    expect(receiveBody([{ ...plain, quantity: '0' }, { ...serial, quantity: '', codes: '' }])).toEqual([])
    expect(receiveProblems([{ ...plain, quantity: '' }]).items).toBeTruthy()
  })
  it('aponta excesso, falta de código e repetição', () => {
    expect(receiveProblems([{ ...plain, quantity: '4' }])['q-a']).toBeTruthy()
    expect(receiveProblems([{ ...serial, codes: 'abc12345' }])['s-b']).toBeTruthy()
    expect(receiveProblems([serial, { ...serial, variantId: 'c' }])['s-c']).toBeTruthy()
  })
})

describe('devolução', () => {
  const plain: ReturnRow = { variantId: 'a', returnable: 3, free: 2, serialized: false, quantity: '2', unitIds: [] }
  const serial: ReturnRow = { variantId: 'b', returnable: 1, free: 5, serialized: true, quantity: '', unitIds: ['u1'] }
  it('conta as unidades marcadas', () => {
    expect(passed(returnProblems([plain, serial], 'Veio com defeito'))).toBe(true)
    expect(returnBody([plain, serial], ' Veio com defeito ')).toEqual({ reason: 'Veio com defeito', items: [{ variantId: 'a', quantity: 2 }, { variantId: 'b', quantity: 1, unitIds: ['u1'] }] })
  })
  it('limita pelo recebido e pelo estoque livre', () => {
    expect(returnProblems([{ ...plain, quantity: '3' }], 'Defeito')['q-a']).toBeTruthy()
    expect(returnProblems([{ ...serial, unitIds: ['u1', 'u2'] }], 'Defeito')['q-b']).toBeTruthy()
    const empty = returnProblems([{ ...plain, quantity: '' }], 'oi')
    expect(Boolean(empty.items && empty.reason)).toBe(true)
  })
})
