import { keepPreviousData, QueryClient, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useUser } from '@/app/data-context'
import { monthPeriod } from '@/domain/calendar'
import { can } from '@/domain/rules'
import type { LocalDate } from '@/domain/time'
import { ApiError, allPages, call } from './client'
import type { AuditLog, Category, Channel, Contact, Customer, CustomerContact, Dashboard, FinanceSummary, InventoryRow, Invoice, InvoiceRow, InvoiceStatus, Item, LoyaltyEntry, Method, Movement, Page, Product, Purchase, PurchaseStatus, Sale, SaleDetail, SaleStatus, Shift, ShiftDetail, StockMovement, StockMovementPage, StoreProfile, Supplier, Unit, User, Variant, Warranty, WarrantyStatus } from './types'

/** Assuntos do cache: a primeira parte de cada chave. Os comandos dizem quais mudaram. */
export type Topic = 'itens' | 'estoque' | 'vendas' | 'clientes' | 'caixa' | 'garantias' | 'compras' | 'catalogo' | 'painel' | 'financeiro' | 'equipe' | 'auditoria' | 'notas' | 'loja'

/** O servidor aceita 200 chamadas por minuto por rede: a tela relê ao voltar para a aba, e não a cada foco de componente. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 20_000, gcTime: 10 * 60_000, retry: (count, error) => count < 1 && error instanceof ApiError && error.status === 0, refetchOnWindowFocus: true },
    mutations: { retry: false },
  },
})

const get = <T>(path: string, query?: Parameters<typeof call>[1]) => call<{ data: T }>(path, query).then((r) => r.data)
const LIVE = 60_000
const YEAR = 365 * 86_400_000
/** Lista longa são muitas chamadas: relê com menos frequência. */
const calmer = (query: { state: { data?: { data: unknown[] } } }) => ((query.state.data?.data.length ?? 0) > 200 ? 10 * LIVE : LIVE)

/** Todas as variações ativas, com categoria e preço. Base de nomes e desenhos. */
export const useItems = () => useQuery({ queryKey: ['itens'], queryFn: () => allPages<Item>('/store/items'), staleTime: 60_000 })
/** A consulta de estoque do servidor para aqui. */
const STOCK_LIMIT = 100
async function readStock(search: string, manager: boolean): Promise<{ rows: InventoryRow[]; complete: boolean }> {
  const rows = await get<InventoryRow[]>('/admin/inventory', { query: { search } })
  if (rows.length < STOCK_LIMIT) return { rows, complete: true }
  if (search || !manager) return { rows, complete: false }
  // Loja grande: o resto vem do catálogo, que é paginado.
  const [variants, products] = await Promise.all([allPages<Variant>('/store/catalog/variants'), allPages<Product>('/store/catalog/products')])
  const known = new Set(rows.map((r) => r.id))
  const product = new Map(products.data.map((p) => [p.id, p]))
  for (const v of variants.data) {
    const { name, brand } = product.get(v.productId) ?? { name: '', brand: '' }
    if (!known.has(v.id)) rows.push({ ...v, availableQuantity: v.onHandQuantity - v.reservedQuantity, product: { name, brand }, inventoryUnits: [] })
  }
  return { rows, complete: !variants.more }
}
/**
 * Estoque com mínimo, reservado e versão. `search` procura no servidor em nome e código.
 * `complete` falso quer dizer que há linhas de fora: não afirme que nada falta.
 */
export function useInventory(search = '') {
  const manager = can(useUser().role, 'catalogo')
  const { data, ...rest } = useQuery({ queryKey: ['estoque', 'lista', search], queryFn: () => readStock(search, manager), placeholderData: keepPreviousData })
  return { ...rest, data: data?.rows, complete: data?.complete ?? true }
}
/** Uma variação. Se ela não está entre as 100 mais recentes, procura pelo código. */
export function useVariant(id: string) {
  const list = useInventory()
  const items = useItems()
  const near = list.data?.find((v) => v.id === id)
  const sku = items.data?.data.find((i) => i.id === id)?.sku ?? ''
  const far = useQuery({ queryKey: ['estoque', 'lista', sku], queryFn: () => readStock(sku, false), enabled: list.isSuccess && !near && sku !== '' })
  const row = near ?? far.data?.rows.find((v) => v.id === id)
  return { row, item: items.data?.data.find((i) => i.id === id), isPending: !row && (list.isPending || items.isPending || far.isLoading), error: row ? null : (list.error ?? items.error ?? far.error), refetch: () => Promise.all([list.refetch(), items.refetch()]) }
}
export const useUnits = (variantId: string, enabled = true) => useQuery({ queryKey: ['estoque', 'unidades', variantId], queryFn: () => allPages<Unit>(`/admin/inventory/variants/${variantId}/units`), enabled })

export interface StockMovementFilters { from?: string; to?: string; variantId?: string; direction?: 'in' | 'out' }
/** Entradas e saídas do estoque, da mais nova para a mais antiga. Só gerente e proprietário. */
export const useStockMovements = (filters: StockMovementFilters, limit = 20) => useInfiniteQuery({
  queryKey: ['estoque', 'movimentos', filters, limit], initialPageParam: null as string | null, placeholderData: keepPreviousData,
  queryFn: ({ pageParam }) => call<StockMovementPage>('/admin/inventory/movements', { query: { ...filters, limit, after: pageParam } }), getNextPageParam: (last) => last.meta.nextCursor,
})

export interface InvoiceFilters { from?: string; to?: string; status?: InvoiceStatus; number?: number }
export const useInvoices = (filters: InvoiceFilters = {}) => useInfiniteQuery({
  queryKey: ['notas', 'lista', filters], initialPageParam: null as string | null, placeholderData: keepPreviousData,
  queryFn: ({ pageParam }) => call<Page<InvoiceRow>>('/store/invoices', { query: { ...filters, limit: 20, after: pageParam } }), getNextPageParam: (last) => last.meta.nextCursor,
})
export const useInvoice = (id: string) => useQuery({ queryKey: ['notas', 'uma', id], queryFn: () => get<Invoice>(`/store/invoices/${id}`) })
/** Nulo enquanto o proprietário não preencher os dados da loja. */
export const useStoreProfile = () => useQuery({ queryKey: ['loja', 'dados'], queryFn: () => get<StoreProfile | null>('/store/profile'), staleTime: 60_000 })
/** Se já há um serviço do governo ligado no servidor. */
export const useFiscal = () => useQuery({ queryKey: ['loja', 'fiscal'], queryFn: () => get<{ provider: string; configured: boolean }>('/store/fiscal'), staleTime: 10 * 60_000 })

export interface SaleFilters { from?: string; to?: string; channel?: Channel; method?: Method; number?: string; sku?: string; sellerId?: string; customerId?: string; status?: SaleStatus }
/** Vendas da mais nova para a mais antiga, uma página por vez. `from` e `to` andam juntos (até 366 dias). */
export const useSales = (filters: SaleFilters = {}, limit = 20) => useInfiniteQuery({
  queryKey: ['vendas', 'lista', filters, limit], initialPageParam: null as string | null, placeholderData: keepPreviousData, refetchInterval: LIVE,
  queryFn: ({ pageParam }) => call<Page<Sale>>('/store/sales', { query: { ...filters, limit, after: pageParam } }), getNextPageParam: (last) => last.meta.nextCursor,
})
export const useSale = (id: string | undefined) => useQuery({ queryKey: ['vendas', 'uma', id], queryFn: () => get<SaleDetail>(`/store/sales/${id}`), enabled: Boolean(id) })

/** O mês do calendário, inteiro. O mês passado já não muda sozinho: fica guardado por mais tempo. */
const monthOptions = (month: LocalDate) => ({ staleTime: Date.parse(monthPeriod(month).to) < Date.now() ? 10 * 60_000 : 20_000 })
export const useSalesIn = (month: LocalDate, enabled = true) => useQuery({ queryKey: ['vendas', 'mes', month], queryFn: () => allPages<Sale>('/store/sales', monthPeriod(month)), enabled, ...monthOptions(month) })
export const useStockIn = (month: LocalDate, enabled = true) => useQuery({ queryKey: ['estoque', 'mes', month], queryFn: () => allPages<StockMovement>('/admin/inventory/movements', monthPeriod(month)), enabled, ...monthOptions(month) })
/** Devoluções feitas no mês, de vendas de qualquer data. Só o proprietário. */
export function useRefundsIn(month: LocalDate, enabled = true) {
  const user = useUser()
  return useQuery({ queryKey: ['financeiro', 'devolucoes-mes', month], queryFn: () => allPages<Movement>('/store/finance/movements', { kind: 'REFUND', ...monthPeriod(month) }), enabled: enabled && can(user.role, 'financeiro'), ...monthOptions(month) })
}

/** Clientes do mais novo para o mais antigo. A busca vai no corpo do pedido: nome e telefone não ficam no endereço. */
export const useCustomers = (search = '', limit = 20) => useInfiniteQuery({
  queryKey: ['clientes', 'lista', search, limit], initialPageParam: null as string | null, placeholderData: keepPreviousData,
  queryFn: ({ pageParam }) => call<Page<Customer>>('/store/customers/search', { method: 'POST', body: { limit, ...(search && { text: search }), ...(pageParam && { after: pageParam }) } }), getNextPageParam: (last) => last.meta.nextCursor,
})
export const useCustomer = (id: string | undefined) => useQuery({ queryKey: ['clientes', 'um', id], queryFn: () => get<Customer>(`/store/customers/${id}`), enabled: Boolean(id) })
export const useLoyalty = (id: string) => useInfiniteQuery({
  queryKey: ['clientes', 'pontos', id], initialPageParam: null as string | null,
  queryFn: ({ pageParam }) => call<Page<LoyaltyEntry>>(`/store/customers/${id}/loyalty`, { query: { limit: 20, after: pageParam } }), getNextPageParam: (last) => last.meta.nextCursor,
})
/** Lê o contato do cliente. Fica na auditoria: chame só quando a pessoa pedir. */
export const readCustomerContact = (id: string) => get<CustomerContact>(`/store/customers/${id}/contact`)

/** Turnos de caixa, do mais novo para o mais antigo. Vendedor e gerente só recebem os próprios. */
export const useShifts = (status?: 'OPEN' | 'CLOSED') => useQuery({
  queryKey: ['caixa', 'lista', status ?? 'todos'], refetchInterval: calmer,
  queryFn: async () => { const all = await allPages<Shift>('/store/cash/shifts', { status }); return { ...all, data: all.data.sort((a, b) => b.openedAt.localeCompare(a.openedAt)) } },
})
/** O caixa aberto de quem está usando. `data` nulo quer dizer fechado. */
export function useMyShift() {
  const user = useUser()
  const { data, ...rest } = useShifts('OPEN')
  return { ...rest, data: data ? (data.data.find((s) => s.cashierId === user.id) ?? null) : undefined }
}
export const useShift = (id: string | undefined) => useQuery({ queryKey: ['caixa', 'um', id], queryFn: () => get<ShiftDetail>(`/store/cash/shifts/${id}`), enabled: Boolean(id) })

export const useWarranties = (filters: { orderId?: string; status?: WarrantyStatus } = {}) => useQuery({
  queryKey: ['garantias', filters], refetchInterval: calmer,
  queryFn: async () => { const all = await allPages<Warranty>('/store/warranties', filters); return { ...all, data: all.data.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) } },
})

/** Compras: só gerente e proprietário. Para os outros a consulta nem sai. */
export function usePurchases(filters: { supplierId?: string; status?: PurchaseStatus } = {}) {
  const user = useUser()
  return useQuery({ queryKey: ['compras', 'lista', filters], queryFn: () => allPages<Purchase>('/admin/purchases', { ...filters }), enabled: can(user.role, 'comprar') })
}
export const usePurchase = (id: string | undefined) => useQuery({ queryKey: ['compras', 'uma', id], queryFn: () => get<Purchase>(`/admin/purchases/${id}`), enabled: Boolean(id) })
/** Lê o contato do fornecedor. Fica na auditoria: chame só quando a pessoa pedir. */
export const readContact = (supplierId: string) => get<Contact>(`/admin/purchases/suppliers/${supplierId}/contact`)

function useCatalog<T>(kind: 'categories' | 'products' | 'variants' | 'suppliers') {
  const user = useUser()
  return useQuery({ queryKey: ['catalogo', kind], queryFn: () => allPages<T>(`/store/catalog/${kind}`), enabled: can(user.role, 'catalogo'), staleTime: 60_000 })
}
export const useCategories = () => useCatalog<Category>('categories')
export const useProducts = () => useCatalog<Product>('products')
/** Inclui as variações inativas, que `useItems` não traz. */
export const useVariants = () => useCatalog<Variant>('variants')
export const useSuppliers = () => useCatalog<Supplier>('suppliers')

export function useDashboard() {
  const user = useUser()
  return useQuery({ queryKey: ['painel'], queryFn: () => get<Dashboard>('/admin/dashboard'), enabled: can(user.role, 'painel'), refetchInterval: LIVE })
}
export interface FinanceFilters { from: string; to: string; channel?: Channel; method?: Method }
export const useFinance = (filters: FinanceFilters) => useQuery({ queryKey: ['financeiro', 'resumo', filters], queryFn: () => get<FinanceSummary>('/store/finance/summary', { query: { ...filters } }), placeholderData: keepPreviousData })
export const useMovements = (filters: FinanceFilters & { kind: 'RECEIPT' | 'REFUND' }) => useInfiniteQuery({
  queryKey: ['financeiro', 'lancamentos', filters], initialPageParam: null as string | null, placeholderData: keepPreviousData,
  queryFn: ({ pageParam }) => call<Page<Movement>>('/store/finance/movements', { query: { ...filters, limit: 20, after: pageParam } }), getNextPageParam: (last) => last.meta.nextCursor,
})
/** Devoluções já feitas de uma venda. O detalhe da venda não as traz; o financeiro, só para o proprietário. */
export function useRefunds(sale: Sale | undefined) {
  const user = useUser()
  const from = sale?.createdAt ?? ''
  return useQuery({
    queryKey: ['financeiro', 'devolucoes', sale?.number], enabled: Boolean(sale) && can(user.role, 'financeiro'),
    queryFn: async () => {
      // O servidor aceita até 366 dias por consulta, e a devolução pode vir depois disso.
      const all: Movement[] = []
      let start = Date.parse(from)
      do {
        const query = { kind: 'REFUND', number: sale?.number, from: new Date(start).toISOString(), to: new Date(start + YEAR).toISOString() }
        all.push(...(await allPages<Movement>('/store/finance/movements', query)).data)
        start += YEAR
      } while (start <= Date.now())
      return all
    },
  })
}
export function useTeam() {
  const user = useUser()
  return useQuery({ queryKey: ['equipe'], queryFn: () => allPages<User>('/store/team'), enabled: can(user.role, 'equipe'), staleTime: 5 * 60_000 })
}
/** Nome de uma pessoa da equipe. Só o proprietário recebe a lista; para os outros, "Outro vendedor". */
export function usePersonName(): (id: string | null | undefined) => string {
  const user = useUser()
  const { data } = useTeam()
  return (id) => (!id ? 'Sistema' : id === user.id ? 'Você' : (data?.data.find((p) => p.id === id)?.name ?? 'Outro vendedor'))
}
/** O que foi feito, do mais novo para o mais antigo, uma página por vez. O filtro é do servidor. */
export const useAudit = (view?: 'access' | 'changes' | 'discounts') => useInfiniteQuery({
  queryKey: ['auditoria', view ?? 'tudo'], initialPageParam: null as string | null, placeholderData: keepPreviousData,
  queryFn: ({ pageParam }) => call<Page<AuditLog>>('/admin/audit-logs', { query: { view, limit: 20, after: pageParam } }), getNextPageParam: (last) => last.meta.nextCursor,
})
