import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo, useRef } from 'react'
import { useUser } from '@/app/data-context'
import type { Cents } from '@/domain/money'
import { ApiError, call } from './client'
import type { Topic } from './queries'
import type { Category, Counts, Customer, CustomerContact, Discrepancy, IdentifierKind, Invoice, Method, NewPurchase, NewReturn, NewSale, NewVariant, Product, Purchase, Refund, Sale, SaleDetail, Scan, Shift, StoreProfile, Supplier, Variant, Warranty, WarrantyStatus } from './types'

/**
 * Tudo o que grava. Cada comando rejeita quando nada foi confirmado pelo servidor e, no sucesso,
 * manda reler os assuntos que mudaram. Onde há `key`, use `useIntentKey`.
 */
export function useCommands() {
  const client = useQueryClient()
  return useMemo(() => {
    const save = async <T>(path: string, options: Parameters<typeof call>[1], ...topics: Topic[]): Promise<T> => {
      // Sem esperar a releitura: o que importa para quem opera é a gravação.
      const reread = () => { for (const topic of [...topics, 'auditoria' as const]) void client.invalidateQueries({ queryKey: [topic] }) }
      const result = await call<{ data: T }>(path, options).catch((error: unknown) => {
        // Sem resposta, pode ter gravado: a tela precisa mostrar o que ficou.
        if (error instanceof ApiError && error.status === 0) reread()
        throw error
      })
      reread()
      return result?.data
    }
    const post = (body?: unknown, key?: string) => ({ method: 'POST' as const, body, key })
    const patch = (body: unknown) => ({ method: 'PATCH' as const, body })
    const stock = ['itens', 'estoque', 'catalogo', 'painel'] as const
    const money = ['vendas', 'clientes', 'caixa', 'financeiro', ...stock] as const
    return {
      sell: (sale: NewSale, key: string) => save<SaleDetail>('/store/sales', post(sale, key), ...money),
      /** Devolve parte ou tudo. Só o proprietário, com caixa próprio aberto. */
      returnSale: (saleId: string, input: NewReturn, key: string) => save<{ refund: Refund | null; sale: SaleDetail }>(`/store/sales/${saleId}/returns`, post(input, key), ...money, 'garantias', 'notas'),
      /** Emite a nota da venda. Repetir devolve a mesma. */
      issueInvoice: (saleId: string, taxId: string | null) => save<Invoice>(`/store/sales/${saleId}/invoice`, post(taxId ? { taxId } : {}), 'notas', 'vendas'),
      cancelInvoice: (id: string, reason: string) => save<Invoice>(`/store/invoices/${id}/cancel`, post({ reason }), 'notas', 'vendas'),
      /** Envia ao governo. Só funciona com um serviço fiscal ligado no servidor. */
      authorizeInvoice: (id: string) => save<Invoice>(`/store/invoices/${id}/fiscal/authorize`, post(), 'notas'),
      saveStoreProfile: (input: StoreProfile) => save<StoreProfile>('/store/profile', { method: 'PUT', body: input }, 'loja'),
      advanceOrder: (orderId: string, status: 'PACKING' | 'READY_FOR_DELIVERY' | 'SHIPPED' | 'DELIVERED') => save<Sale>(`/admin/orders/${orderId}/status`, patch({ status }), 'vendas', ...stock),

      createCustomer: (input: { name: string; contact: Required<CustomerContact> }, key: string) => save<Customer>('/store/customers', post(input, key), 'clientes'),
      updateCustomer: (id: string, input: { name?: string; contact?: Required<CustomerContact> }) => save<Customer>(`/store/customers/${id}`, patch(input), 'clientes', 'vendas'),
      /** Apaga os dados pessoais. Vendas e pontos ficam. */
      eraseCustomer: (id: string) => save<undefined>(`/store/customers/${id}`, { method: 'DELETE' }, 'clientes', 'vendas', 'notas'),

      openShift: (openingCashCents: Cents) => save<Shift>('/store/cash/shifts', post({ openingCashCents }), 'caixa'),
      closeShift: (id: string, counted: Counts) => save<Shift & { expected: Counts; counted: Counts }>(`/store/cash/shifts/${id}/close`, post({ counted }), 'caixa'),
      reviewShift: (id: string) => save<Shift>(`/store/cash/shifts/${id}/review`, post(), 'caixa'),
      reportDiscrepancy: (input: { method: Method; amountCents: Cents; reference: string }) => save<Discrepancy>('/store/cash/discrepancies', post(input), 'caixa'),
      resolveDiscrepancy: (id: string, resolution: 'RECORDED' | 'REVERSED') => save<Discrepancy>(`/store/cash/discrepancies/${id}/resolve`, post({ resolution, verified: true }), 'caixa'),

      openWarranty: (input: { orderId: string; orderItemId: string; reason: string }) => save<Warranty>('/store/warranties', post(input), 'garantias', 'painel'),
      moveWarranty: (id: string, status: WarrantyStatus, resolution?: string) => save<Warranty>(`/store/warranties/${id}/status`, patch({ status, resolution }), 'garantias', 'painel'),

      adjustStock: (input: { variantId: string; quantity: number; reason: string; identifiers?: string[]; unitIds?: string[] }) => save<Variant>('/admin/inventory/adjustments', post(input), ...stock),
      disposeStock: (input: { variantId: string; kind: 'LOSS' | 'DAMAGE' | 'RECOVERY'; quantity: number; reason: string; unitIds?: string[] }) => save<Variant>('/admin/inventory/dispositions', post(input), ...stock),
      countStock: (input: { variantId: string; countedQuantity: number; expectedStockVersion: number; reason: string; unitIds?: string[] }) => save<Variant>('/admin/inventory/counts', post(input), ...stock),

      createCategory: (input: { name: string; slug: string }) => save<Category>('/store/catalog/categories', post(input), 'catalogo'),
      updateCategory: (id: string, input: { name?: string; active?: boolean }) => save<Category>(`/store/catalog/categories/${id}`, patch(input), ...stock),
      createProduct: (input: { name: string; slug: string; categoryId: string; brand: string; description?: string | null }) => save<Product>('/store/catalog/products', post(input), 'catalogo'),
      updateProduct: (id: string, input: { name?: string; categoryId?: string; brand?: string; description?: string | null; active?: boolean }) => save<Product>(`/store/catalog/products/${id}`, patch(input), ...stock),
      createVariant: (productId: string, input: NewVariant) => save<Variant>(`/store/catalog/products/${productId}/variants`, post(input), ...stock),
      updateVariant: (id: string, input: { name?: string; priceCents?: Cents; costCents?: Cents; minStock?: number; active?: boolean }) => save<Variant>(`/store/catalog/variants/${id}`, patch(input), ...stock),
      createSupplier: (input: { name: string; contact?: { email?: string; phone?: string } | null }) => save<Supplier>('/store/catalog/suppliers', post(input), 'catalogo'),
      updateSupplier: (id: string, input: { name?: string; active?: boolean; contact?: { email?: string; phone?: string } | null }) => save<Supplier>(`/store/catalog/suppliers/${id}`, patch(input), 'catalogo', 'compras'),

      buy: (input: NewPurchase, key: string) => save<Purchase>('/admin/purchases', post(input, key), 'compras'),
      receivePurchase: (id: string, items: { variantId: string; quantity: number; identifiers?: string[] }[], key: string) => save<Purchase>(`/admin/purchases/${id}/receive`, post({ items }, key), 'compras', ...stock),
      returnPurchase: (id: string, input: { reason: string; items: { variantId: string; quantity: number; unitIds?: string[] }[] }, key: string) => save<Purchase>(`/admin/purchases/${id}/returns`, post(input, key), 'compras', ...stock),
      cancelPurchase: (id: string) => save<Purchase>(`/admin/purchases/${id}/cancel`, post(), 'compras'),

    }
  }, [client])
}
export type Commands = ReturnType<typeof useCommands>

/** Procura uma unidade pelo IMEI ou número de série lido no balcão. Não grava. */
export const scanUnit = (identifier: string, kind: IdentifierKind) => call<{ data: Scan }>('/store/items/scan', { method: 'POST', body: { identifier, kind } }).then((r) => r.data)

const placeOf = (userId: string, intent: string) => `orla-mobile-chave:${userId}:${intent}`
export const forgetIntent = (userId: string, intent: string) => writeKey(placeOf(userId, intent), null)
/** Uma tentativa sem resposta ainda pode ser repetida com a mesma chave dentro deste prazo. */
const KEY_LIFE = 12 * 60 * 60_000
type Saved = { key: string; at: number }
function readKey(place: string): string | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(place) ?? 'null') as Saved | null
    return saved && Date.now() - saved.at < KEY_LIFE ? saved.key : null
  } catch {
    return null
  }
}
function writeKey(place: string, key: string | null) {
  try {
    if (key) sessionStorage.setItem(place, JSON.stringify({ key, at: Date.now() } satisfies Saved))
    else sessionStorage.removeItem(place)
  } catch { /* Sem armazenamento, a chave vale enquanto a tela estiver aberta. */ }
}

/**
 * Chave de uma intenção. Só muda depois do sucesso: repetir após uma queda de rede devolve
 * a mesma venda, em vez de gravar outra.
 *
 * `intent` faz a chave sobreviver a fechar o painel ou recarregar. Ele precisa identificar o que
 * se está gravando, inclusive a situação de partida: `recebimento:<compra>:<já recebido>`.
 * Use `forgetIntent` quando a pessoa desiste e começa outra coisa.
 */
export function useIntentKey(intent?: string) {
  const user = useUser()
  const place = intent ? placeOf(user.id, intent) : null
  const key = useRef<string>(null)
  return useCallback(async <T>(run: (key: string) => Promise<T>): Promise<T> => {
    const keep = (value: string | null) => { key.current = value; if (place) writeKey(place, value) }
    const current = (place ? readKey(place) : null) ?? key.current ?? crypto.randomUUID()
    keep(current)
    try {
      const result = await run(current)
      keep(null)
      return result
    } catch (error) {
      // A tentativa anterior foi gravada com outros dados. O aviso manda conferir; insistir depois disso é outra intenção.
      if (error instanceof ApiError && error.code === 'IDEMPOTENCY_CONFLICT') keep(null)
      throw error
    }
  }, [place])
}
