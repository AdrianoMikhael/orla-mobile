import { expect, test } from 'vitest'
import type { WarrantyStatus } from '@/api/types'
import { shortNumber, slugOf } from './labels'
import { can, isWarrantyOpen, nextOrderStatus, passwordProblem, referenceProblem, stockLevel, toBuy, warrantySteps } from './rules'

test('papéis: só o proprietário devolve, vê o financeiro e cuida da equipe', () => {
  for (const action of ['devolver', 'financeiro', 'equipe', 'auditoria', 'revisar', 'dadosLoja'] as const) expect([can('STAFF', action), can('MANAGER', action), can('ADMIN', action)]).toEqual([false, false, true])
  for (const action of ['comprar', 'catalogo', 'estoque', 'garantia', 'painel', 'movimentos', 'notas'] as const) expect([can('STAFF', action), can('MANAGER', action), can('ADMIN', action)]).toEqual([false, true, true])
  // Loja online desligada: ninguém vê pedido pela internet.
  for (const role of ['STAFF', 'MANAGER', 'ADMIN'] as const) expect(can(role, 'online')).toBe(false)
})
test('garantia: recusar em análise sim, com o produto a caminho não; o fim não tem volta', () => {
  expect(warrantySteps.IN_REVIEW).toContain('REJECTED')
  expect(warrantySteps.AWAITING_RECEIPT).not.toContain('REJECTED')
  for (const end of ['COMPLETED', 'REJECTED', 'CANCELLED'] as WarrantyStatus[]) expect(isWarrantyOpen(end)).toBe(false)
})
test('pedido online anda uma etapa por vez', () => {
  expect([nextOrderStatus.PAID, nextOrderStatus.SHIPPED, nextOrderStatus.DELIVERED, nextOrderStatus.PENDING_PAYMENT]).toEqual(['PACKING', 'DELIVERED', undefined, undefined])
})
test('estoque: no mínimo já é baixo, e a sugestão de compra sai dele', () => {
  const at = (availableQuantity: number) => ({ availableQuantity, minStock: 3 })
  expect([at(0), at(3), at(4)].map(stockLevel)).toEqual(['zerado', 'baixo', 'em_ordem'])
  expect([at(0), at(3), at(4)].map(toBuy)).toEqual([4, 1, 0])
})
test('senha e referência seguem o servidor', () => {
  expect(passwordProblem('curta')).toMatch(/12/)
  expect(passwordProblem('tudominusculo')).toMatch(/maiúscula.*número.*símbolo/)
  expect(passwordProblem('Exemplo-valida-9')).toBeNull()
  expect(referenceProblem('4111111111111111')).toMatch(/cartão/)
  expect(referenceProblem('E123-ABC')).toBeNull()
  expect(referenceProblem('com espaço')).not.toBeNull()
})
test('números curtos e endereços', () => {
  expect(shortNumber('ORL-0123456789ABCDEF0123456789ABCDEF')).toBe('ORL-ABCDEF')
  expect(slugOf('Película 3D: iPhone 15 ')).toBe('pelicula-3d-iphone-15')
})
