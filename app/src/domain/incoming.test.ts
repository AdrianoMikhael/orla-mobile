import { expect, test } from 'vitest'
import type { Purchase } from '@/api/types'
import { incomingOf } from './incoming'
import type { LocalDate } from './time'

const today = '2026-12-26' as LocalDate
const buy = (id: string, status: Purchase['status'], ordered: number, received: number, expectedAt: string | null) => ({ id, status, expectedAt, items: [{ variantId: 'v', orderedQuantity: ordered, receivedQuantity: received }] }) as unknown as Purchase

test('soma o que falta chegar e aponta a compra atrasada', () => {
  const list = [buy('a', 'ORDERED', 6, 0, '2026-12-30T12:00:00Z'), buy('b', 'PARTIALLY_RECEIVED', 5, 3, '2026-12-20T12:00:00Z')]
  expect(incomingOf(list, 'v', today)).toMatchObject({ units: 8, late: true, purchase: { id: 'b' } })
})
test('compra recebida, cancelada ou de outro produto não conta', () => {
  expect(incomingOf([buy('a', 'RECEIVED', 2, 2, null), buy('b', 'CANCELLED', 2, 0, null)], 'v', today)).toBeNull()
  expect(incomingOf([buy('a', 'ORDERED', 2, 0, null)], 'outra', today)).toBeNull()
  expect(incomingOf(undefined, 'v', today)).toBeNull()
})
