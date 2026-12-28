import type { PurchaseStatus, Role, SaleStatus, WarrantyStatus } from '@/api/types'

export type Action = 'comprar' | 'catalogo' | 'estoque' | 'garantia' | 'devolver' | 'online' | 'painel' | 'financeiro' | 'equipe' | 'auditoria' | 'revisar' | 'removerCliente' | 'movimentos' | 'notas' | 'dadosLoja'
const managers: readonly Role[] = ['MANAGER', 'ADMIN']
const owner: readonly Role[] = ['ADMIN']
/** A loja online está desligada no servidor (`ONLINE_STORE_ENABLED`). Ao ligar lá, volte `online` para `managers`. */
const nobody: readonly Role[] = []
/** Quem pode o quê. O servidor decide de novo a cada chamada; aqui só se esconde o que ele recusaria. */
const allowed: Record<Action, readonly Role[]> = {
  comprar: managers, catalogo: managers, estoque: managers, garantia: managers, online: nobody, painel: managers, removerCliente: managers, movimentos: managers, notas: managers,
  devolver: owner, financeiro: owner, equipe: owner, auditoria: owner, revisar: owner, dadosLoja: owner,
}
export const can = (role: Role, action: Action): boolean => allowed[action].includes(role)

/** Próximo passo de um pedido online. Pagamento confirmado é pré-requisito do servidor. */
export const nextOrderStatus: Partial<Record<SaleStatus, 'PACKING' | 'READY_FOR_DELIVERY' | 'SHIPPED' | 'DELIVERED'>> = { PAID: 'PACKING', PACKING: 'READY_FOR_DELIVERY', READY_FOR_DELIVERY: 'SHIPPED', SHIPPED: 'DELIVERED' }

/** Para onde a garantia pode ir. O primeiro destino é o caminho normal. */
export const warrantySteps: Record<WarrantyStatus, WarrantyStatus[]> = {
  REQUESTED: ['AWAITING_RECEIPT', 'REJECTED', 'CANCELLED'], AWAITING_RECEIPT: ['IN_REVIEW', 'CANCELLED'], IN_REVIEW: ['COMPLETED', 'REJECTED'], COMPLETED: [], REJECTED: [], CANCELLED: [],
}
export const isWarrantyOpen = (status: WarrantyStatus): boolean => warrantySteps[status].length > 0
/** Encerrar pede um texto de resolução. */
export const needsResolution = (status: WarrantyStatus): boolean => !isWarrantyOpen(status)

export const isPurchaseOpen = (status: PurchaseStatus): boolean => status === 'ORDERED' || status === 'PARTIALLY_RECEIVED'

export type StockLevel = 'zerado' | 'baixo' | 'em_ordem'
/** Baixo é igual ou abaixo do mínimo, como no painel do servidor. */
export const stockLevel = ({ availableQuantity, minStock }: { availableQuantity: number; minStock: number }): StockLevel =>
  availableQuantity <= 0 ? 'zerado' : availableQuantity <= minStock ? 'baixo' : 'em_ordem'
export const toBuy = ({ availableQuantity, minStock }: { availableQuantity: number; minStock: number }): number => Math.max(0, minStock + 1 - availableQuantity)

/** Senha aceita pelo servidor. Devolve o que falta, ou `null`. */
export function passwordProblem(password: string): string | null {
  if (password.length < 12) return 'Use pelo menos 12 caracteres.'
  if (password.length > 128) return 'Use no máximo 128 caracteres.'
  const missing = [[/[a-z]/, 'uma letra minúscula'], [/[A-Z]/, 'uma letra maiúscula'], [/\d/, 'um número'], [/[^A-Za-z0-9]/, 'um símbolo']] as const
  const lacks = missing.filter(([test]) => !test.test(password)).map(([, name]) => name)
  return lacks.length ? `Falta ${lacks.join(' e ')}.` : null
}

/** Referência do recebimento eletrônico, como o servidor aceita. Devolve o problema, ou `null`. */
export function referenceProblem(reference: string): string | null {
  const text = reference.trim()
  if (/^\d{13,19}$/.test(text)) return 'Isto parece número de cartão. Use o código da operação no comprovante.'
  if (text.length < 6 || text.length > 98) return 'Use de 6 a 98 caracteres.'
  return /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(text) ? null : 'Use só letras, números, ponto, hífen e dois-pontos.'
}
