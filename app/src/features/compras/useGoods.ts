import { useInventory, useItems, useProducts, useVariants } from '@/api/queries'
import type { IdentifierKind, Tracking } from '@/api/types'
import { goodOf, type GoodKind } from '@/domain/goods'
import { joinName } from '@/domain/labels'
import type { Cents } from '@/domain/money'
import { toBuy } from '@/domain/rules'

export interface Good { id: string; name: string; sku: string; kind: GoodKind; tracking: Tracking; identifierKind: IdentifierKind; costCents?: Cents; free: number; need: number; active: boolean }

/** Nome e desenho das variações: a compra só traz o código interno. Inclui as inativas. */
export function useGoods() {
  const variants = useVariants()
  const products = useProducts()
  const items = useItems()
  const inventory = useInventory()
  const productName = new Map(products.data?.data.map((p) => [p.id, p.name]))
  const item = new Map(items.data?.data.map((i) => [i.id, i]))
  const rows = new Map(inventory.data?.map((r) => [r.id, r]))
  const goods = new Map((variants.data?.data ?? []).map((v): [string, Good] => {
    // O estoque é relido depois de cada recebimento; o catálogo, não.
    const now = rows.get(v.id) ?? v
    const product = item.get(v.id)?.product.name ?? productName.get(v.productId) ?? ''
    const free = now.onHandQuantity - now.reservedQuantity
    return [v.id, {
      id: v.id, name: joinName(product, v.name), sku: v.sku, kind: goodOf(item.get(v.id)?.product.category.name ?? '', `${product} ${v.name}`),
      tracking: v.tracking, identifierKind: v.identifierKind, costCents: now.costCents, free,
      need: toBuy({ availableQuantity: free, minStock: now.minStock }), active: item.has(v.id),
    }]
  }))
  const reads = [variants, products, items, inventory]
  return { goods, reads, ready: reads.every((q) => q.data !== undefined) }
}
