import { useQueries } from '@tanstack/react-query'
import { call, allPages } from '@/api/client'
import { useInventory, useItems, useMyShift, usePersonName, usePurchases, useShifts, useWarranties } from '@/api/queries'
import type { Sale, SaleDetail, SaleStatus } from '@/api/types'
import { useNow, useUser } from '@/app/data-context'
import { joinName } from '@/domain/labels'
import { pendingOf, type Records } from '@/domain/pending'
import { can, isWarrantyOpen } from '@/domain/rules'

const openOrders: SaleStatus[] = ['PAID', 'PACKING', 'READY_FOR_DELIVERY', 'SHIPPED']

/** Lê os registros e devolve a fila da loja, com o que ainda falta ou falhou. */
export function useQueue() {
  const user = useUser()
  const now = useNow()
  const owner = can(user.role, 'revisar')
  const shift = useMyShift()
  const closed = useShifts('CLOSED')
  const inventory = useInventory()
  const items = useItems()
  const warranties = useWarranties()
  const purchases = usePurchases()
  const personName = usePersonName()
  // Uma leitura por situação: o histórico de entregues não precisa vir. Com a loja online desligada, nada é consultado.
  const online = useQueries({
    queries: (can(user.role, 'online') ? openOrders : []).map((status) => ({
      queryKey: ['vendas', 'fila', status], refetchInterval: 60_000,
      queryFn: () => allPages<Sale>('/store/sales', { channel: 'ONLINE', status }, 3),
    })),
  })
  // A garantia só traz o id da linha vendida: a venda diz qual é o produto. Sem ela, o cartão diz "Garantia".
  const saleIds = [...new Set((warranties.data?.data ?? []).filter((w) => isWarrantyOpen(w.status)).map((w) => w.orderId))].slice(0, 12)
  const sales = useQueries({
    queries: saleIds.map((id) => ({
      queryKey: ['vendas', 'uma', id], retry: false, staleTime: 5 * 60_000,
      queryFn: () => call<{ data: SaleDetail }>(`/store/sales/${id}`).then((r) => r.data),
    })),
  })
  const warrantyProducts: NonNullable<Records['warrantyProducts']> = {}
  for (const sale of sales) for (const line of sale.data?.items ?? []) warrantyProducts[line.id] = { name: joinName(line.productName, line.variantName), variantId: line.variantId }

  const rows = pendingOf({
    shift: shift.data, closedShifts: owner ? closed.data?.data : undefined, inventory: inventory.data, items: items.data?.data,
    warranties: warranties.data?.data, warrantyProducts, purchases: purchases.data?.data, personName,
    orders: online.flatMap((q) => q.data?.data ?? []),
  }, user.role, user.id, now)

  // Consulta desligada pelo papel fica "pendente" para sempre: só entram as que rodam.
  const reads = [shift, inventory, items, warranties, ...(can(user.role, 'comprar') ? [purchases] : []), ...(owner ? [closed] : []), ...online]
  return { rows, reads, complete: inventory.complete, loading: reads.some((q) => q.isPending) }
}
