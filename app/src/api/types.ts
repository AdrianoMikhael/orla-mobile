import type { Cents } from '@/domain/money'
import type { Instant } from '@/domain/time'

/** Formatos do backend (`/api/v1`). Só o que a tela usa. */
export type Role = 'STAFF' | 'MANAGER' | 'ADMIN'
export interface User { id: string; name: string; email: string; role: Role; status: 'ACTIVE' | 'BLOCKED' | 'PENDING_VERIFICATION' }

export interface Page<T> { data: T[]; meta: { nextCursor: string | null } }
/** Lista lida até o fim. `more` diz que o limite de páginas cortou o resto. */
export interface All<T> { data: T[]; more: boolean }

export type Method = 'CASH' | 'PIX' | 'CARD_DEBIT' | 'CARD_CREDIT'
export type Channel = 'ONLINE' | 'COUNTER'
export type Tracking = 'QUANTITY' | 'SERIALIZED'
export type IdentifierKind = 'IMEI' | 'SERIAL'
export type SaleStatus = 'PENDING_PAYMENT' | 'PAID' | 'PACKING' | 'READY_FOR_DELIVERY' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'REFUNDED'
export type PaymentStatus = 'PENDING' | 'AUTHORIZED' | 'PAID' | 'FAILED' | 'CANCELLED' | 'REFUNDED'

export interface Item {
  /** Id da variação: é o que se vende, conta e compra. */
  id: string; sku: string; name: string; priceCents: Cents; tracking: Tracking; identifierKind: IdentifierKind; availableQuantity: number
  product: { name: string; brand: string; category: { name: string; slug: string } }
}
export type UnitStatus = 'AVAILABLE' | 'RESERVED' | 'SOLD' | 'QUARANTINE' | 'SERVICE' | 'LOST' | 'RETURNED_TO_SUPPLIER'
export interface Unit { id: string; identifierLastFour: string; identifier: string; status: UnitStatus; createdAt: Instant }
export interface Scan { unitId: string; status: UnitStatus; identifier: string; item: Item }
export interface Variant {
  id: string; productId: string; sku: string; name: string; priceCents: Cents; /** Ausente para o vendedor. */ costCents?: Cents; minStock: number
  onHandQuantity: number; reservedQuantity: number; stockVersion: number; tracking: Tracking; identifierKind: IdentifierKind; active: boolean; createdAt: Instant; updatedAt: Instant
}
export interface InventoryRow extends Variant { availableQuantity: number; product: { name: string; brand: string }; /** As 50 mais novas; a lista toda vem de `useUnits`. */ inventoryUnits: Unit[] }

/** Cliente do balcão. O contato só vem na leitura própria, que fica na auditoria. */
export interface Customer { id: string; name: string; phoneLastFour: string | null; cpfLastFour: string | null; /** Tem telefone, e-mail e CPF: sem isso não entra em venda. */ complete: boolean; createdAt: Instant; /** Dados pessoais apagados: sobra só o registro das compras. */ erasedAt: Instant | null; points: number; salesCount: number; lastSaleAt: Instant | null }
export interface LoyaltyEntry { id: string; kind: 'EARN' | 'REVERSE'; points: number; createdAt: Instant; /** Nulo para o vendedor quando a venda é de outra pessoa. */ order: { id: string; number: string } | null }

export interface Sale {
  id: string; number: string; channel: Channel; status: SaleStatus; currency: string; totalCents: Cents; discountCents: Cents; createdAt: Instant; /** Só em venda de balcão. */ sellerId: string | null; customer: { id: string; name: string } | null
  payment: { status: PaymentStatus; provider: string; counterMethod: Method | null; paidAt: Instant | null; refundedAt: Instant | null } | null
}
export interface SaleLine { id: string; variantId: string; unitId: string | null; sku: string; productName: string; variantName: string; quantity: number; returnedQuantity: number; unitPriceCents: Cents; totalCents: Cents; unit: { identifierLastFour: string } | null }
export interface SaleDetail extends Sale { subtotalCents: Cents; shippingCents: Cents; /** Pontos que a venda vale agora, já sem o que foi devolvido. */ loyaltyPoints: number; /** Nota que vale agora; cancelada não conta. */ invoice: { id: string; series: number; number: number } | null; items: SaleLine[] }
export interface NewSale { method: Method; paymentReference?: string; paymentReceived: true; /** Já com o desconto. */ expectedTotalCents: Cents; discountCents?: Cents; customerId: string; items: { variantId: string; quantity: number; unitIds?: string[] }[] }
export type Disposition = 'RESTOCK' | 'QUARANTINE'
export interface NewReturn { reason: string; refundCompleted: true; reference?: string; items: { orderItemId: string; quantity: number; disposition: Disposition }[] }
export interface Refund { id: string; orderId: string; shiftId: string; method: Method; amountCents: Cents; createdAt: Instant; referenceLastFour: string | null; refundItems: { orderItemId: string; quantity: number; disposition: Disposition }[] }

export type Counts = Record<Method, Cents>
export interface Shift { id: string; cashierId: string; openedAt: Instant; closedAt: Instant | null; reviewedAt: Instant | null; openingCashCents: Cents }
export interface Discrepancy { id: string; shiftId: string; method: Method; amountCents: Cents; referenceLastFour: string; resolution: 'RECORDED' | 'REVERSED' | null; createdAt: Instant; resolvedAt: Instant | null; movementId: string | null }
export interface ShiftDetail extends Shift { expected: Counts; counted: Counts | null; /** Contado menos esperado; nulo com o caixa aberto. */ differences: Counts | null; discrepancies: Discrepancy[] }

export type WarrantyStatus = 'REQUESTED' | 'AWAITING_RECEIPT' | 'IN_REVIEW' | 'COMPLETED' | 'REJECTED' | 'CANCELLED'
export interface Warranty { id: string; orderId: string; orderItemId: string; userId: string; type: string; status: WarrantyStatus; reason: string; resolution: string | null; createdAt: Instant; updatedAt: Instant; closedAt: Instant | null }

export type StockMovementType = 'PURCHASE_RECEIPT' | 'SALE' | 'RETURN' | 'ADJUSTMENT' | 'QUARANTINE' | 'LOSS' | 'DAMAGE' | 'INVENTORY_COUNT' | 'RECOVERY' | 'SUPPLIER_RETURN'
/** Entrada (quantidade positiva) ou saída (negativa) do estoque. */
export interface StockMovement {
  id: string; type: StockMovementType; quantity: number; reason: string | null; createdAt: Instant; unit: { identifierLastFour: string } | null; actor: { id: string; name: string } | null
  variant: { id: string; sku: string; name: string; product: { name: string } }; reference: { kind: 'SALE' | 'PURCHASE'; id: string; number: string } | null
}
export interface StockMovementPage { data: StockMovement[]; meta: { nextCursor: string | null; /** Unidades do período inteiro, dos dois lados. */ totals: { in: number; out: number } } }

/** Dados da loja que saem na nota. */
export interface StoreProfile {
  legalName: string; tradeName: string | null; taxId: string; stateRegistration: string | null; phone: string | null
  address: { street: string; number: string; complement?: string; district: string; city: string; state: string; postalCode: string }
}
export type InvoiceStatus = 'ISSUED' | 'CANCELLED'
/** Situação no governo. Só `AUTHORIZED` tem valor fiscal. */
export type FiscalStatus = 'NOT_REQUESTED' | 'PENDING' | 'AUTHORIZED' | 'REJECTED' | 'CANCELLED'
export interface InvoiceRow { id: string; series: number; number: number; status: InvoiceStatus; issuedAt: Instant; fiscalStatus: FiscalStatus; sale: { id: string; number: string; totalCents: Cents; method: Method | null } }
export interface Invoice {
  id: string; series: number; number: number; status: InvoiceStatus; issuedAt: Instant; cancelledAt: Instant | null; cancelReason: string | null; issuer: StoreProfile
  /** O documento de quem comprou vem mascarado. */
  recipient: { kind: 'CPF' | 'CNPJ'; masked: string } | null
  sale: { id: string; number: string; status: SaleStatus; createdAt: Instant; subtotalCents: Cents; discountCents: Cents; shippingCents: Cents; totalCents: Cents; refundedCents: Cents; method: Method | null; customerName: string | null; items: Omit<SaleLine, 'variantId' | 'unitId' | 'returnedQuantity'>[] }
  fiscal: { status: FiscalStatus; provider: string | null; accessKey: string | null; protocol: string | null; consultUrl: string | null; code: string | null; message: string | null; requestedAt: Instant | null; authorizedAt: Instant | null }
}

export type PurchaseStatus = 'DRAFT' | 'ORDERED' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CANCELLED'
export interface PurchaseLine { id: string; variantId: string; orderedQuantity: number; receivedQuantity: number; returnedQuantity: number; unitCostCents: Cents }
export interface Purchase { id: string; number: string; supplierId: string; supplier: { id: string; name: string; active: boolean }; status: PurchaseStatus; expectedAt: Instant | null; receivedAt: Instant | null; createdAt: Instant; updatedAt: Instant; notes: string | null; items: PurchaseLine[] }
export interface NewPurchase { supplierId: string; expectedAt?: Instant; notes?: string; items: { variantId: string; quantity: number; unitCostCents: Cents }[] }

export interface Category { id: string; name: string; slug: string; active: boolean }
export interface Product { id: string; categoryId: string; name: string; slug: string; description: string | null; brand: string; active: boolean }
export interface Supplier { id: string; name: string; active: boolean; createdAt: Instant; updatedAt: Instant }
export interface Contact { email?: string | null; phone?: string | null }
/** Do cliente. Cadastro antigo pode vir sem algum dado; gravar pede os três. */
export interface CustomerContact { email?: string; phone?: string; cpf?: string }
export type NewVariant = { name: string; sku: string; priceCents: Cents; costCents: Cents; minStock?: number } & ({ tracking: 'QUANTITY' } | { tracking: 'SERIALIZED'; identifierKind: IdentifierKind })

export interface LowStock { id: string; sku: string; name: string; available: number; minStock: number }
export interface Dashboard { salesTodayCents: Cents; refundedTodayCents: Cents; netTodayCents: Cents; paidOrdersToday: number; ordersCreatedToday: number; pendingFulfillment: number; methodsToday: { method: Method; receivedCents: Cents; refundedCents: Cents; receipts: number; refunds: number }[]; lowStock: LowStock[]; recentOrders: { id: string; number: string; status: SaleStatus; totalCents: Cents; createdAt: Instant; payment: { counterMethod: Method | null } | null }[] }
/** Os totais do financeiro vêm como texto (inteiro grande): converta com `Number`. */
export interface FinanceSummary { from: Instant; to: Instant; receivedCents: string; refundedCents: string; netCents: string; historicalRefundsWithoutDate: number; groups: { channel: Channel; method: Method | null; provider: string; receivedCents: string; refundedCents: string; receipts: number; refunds: number }[] }
export interface Movement { id: string; kind: 'RECEIPT' | 'REFUND'; occurredAt: Instant; provider: string; method: Method | null; amountCents: Cents; order: { id: string; number: string; currency: string; channel: Channel } }
export interface AuditLog { id: string; action: string; entity: string; entityId: string; actorUserId: string | null; createdAt: Instant; /** Só em venda com desconto. */ discountCents: Cents | null }
