import type { Channel, FiscalStatus, Item, Method, PaymentStatus, PurchaseStatus, Role, SaleStatus, StockMovementType, UnitStatus, WarrantyStatus } from '@/api/types'

export const roleLabel: Record<Role, string> = { STAFF: 'Vendedor', MANAGER: 'Gerente', ADMIN: 'Proprietário' }
export const methodLabel: Record<Method, string> = { CASH: 'Dinheiro', PIX: 'Pix', CARD_DEBIT: 'Cartão de débito', CARD_CREDIT: 'Cartão de crédito' }
export const methods: Method[] = ['CASH', 'PIX', 'CARD_DEBIT', 'CARD_CREDIT']
export const channelLabel: Record<Channel, string> = { COUNTER: 'Balcão', ONLINE: 'Online' }
export const saleStatusLabel: Record<SaleStatus, string> = { PENDING_PAYMENT: 'Aguardando pagamento', PAID: 'Pago', PACKING: 'Em separação', READY_FOR_DELIVERY: 'Pronto para envio', SHIPPED: 'Enviado', DELIVERED: 'Entregue', CANCELLED: 'Cancelado', REFUNDED: 'Devolvido' }
export const paymentStatusLabel: Record<PaymentStatus, string> = { PENDING: 'Pendente', AUTHORIZED: 'Autorizado', PAID: 'Pago', FAILED: 'Recusado', CANCELLED: 'Cancelado', REFUNDED: 'Estornado' }
export const warrantyLabel: Record<WarrantyStatus, string> = { REQUESTED: 'Solicitada', AWAITING_RECEIPT: 'Aguardando produto', IN_REVIEW: 'Em análise', COMPLETED: 'Concluída', REJECTED: 'Recusada', CANCELLED: 'Cancelada' }
export const purchaseLabel: Record<PurchaseStatus, string> = { DRAFT: 'Rascunho', ORDERED: 'Pedida', PARTIALLY_RECEIVED: 'Recebida em parte', RECEIVED: 'Recebida', CANCELLED: 'Cancelada' }
export const unitStatusLabel: Record<UnitStatus, string> = { AVAILABLE: 'Livre', RESERVED: 'Reservada', SOLD: 'Vendida', QUARANTINE: 'Separada', SERVICE: 'Em serviço', LOST: 'Perdida', RETURNED_TO_SUPPLIER: 'Devolvida ao fornecedor' }
export const movementLabel: Record<StockMovementType, string> = { PURCHASE_RECEIPT: 'Compra recebida', SALE: 'Venda', RETURN: 'Devolução do cliente', ADJUSTMENT: 'Ajuste', QUARANTINE: 'Separado para conferir', LOSS: 'Perda', DAMAGE: 'Avaria', INVENTORY_COUNT: 'Contagem', RECOVERY: 'Recuperado', SUPPLIER_RETURN: 'Devolução ao fornecedor' }
/** O que a pessoa escreveu ao registrar. Códigos do servidor, como `COUNTER_SALE`, não vão para a tela. */
export const movementNote = (reason: string | null): string | null => (reason && !/^[A-Z][A-Z_]+$/.test(reason) ? reason : null)
export const fiscalLabel: Record<FiscalStatus, string> = { NOT_REQUESTED: 'Não enviada', PENDING: 'Aguardando resposta', AUTHORIZED: 'Autorizada', REJECTED: 'Recusada', CANCELLED: 'Cancelada no governo' }

export const count = (n: number, one: string, many: string): string => `${n.toLocaleString('pt-BR')} ${Math.abs(n) === 1 ? one : many}`
export const units = (n: number): string => count(n, 'unidade', 'unidades')
/** Códigos do servidor têm 32 caracteres; a tela mostra os 6 últimos e o completo fica no título. */
export const shortNumber = (number: string): string => (/^[A-Z]{3}-[A-F0-9]{32}$/.test(number) ? `${number.slice(0, 4)}${number.slice(-6)}` : number)
/** "Galaxy A16, 128 GB preto", sem repetir quando a variação já traz o nome do produto. */
export const itemName = (item: Pick<Item, 'name'> & { product: { name: string } }): string => joinName(item.product.name, item.name)
export const joinName = (product: string, variant: string): string => (variant.toLocaleLowerCase('pt-BR').startsWith(product.toLocaleLowerCase('pt-BR')) ? variant : `${product}, ${variant}`)
/** Endereço a partir do nome: `Capa iPhone 15` vira `capa-iphone-15`. */
export const slugOf = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 140)
