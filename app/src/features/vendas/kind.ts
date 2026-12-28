import type { Item, SaleLine } from '@/api/types'
import { goodOf, type GoodKind } from '@/domain/goods'
import { itemName, joinName } from '@/domain/labels'

export const kindOfItem = (item: Item): GoodKind => goodOf(item.product.category.name, itemName(item))
/** A linha vendida não traz a categoria: ela vem do produto atual, quando ele ainda está à venda. */
export const kindOfLine = (line: SaleLine, items: readonly Item[] = []): GoodKind =>
  goodOf(items.find((i) => i.id === line.variantId)?.product.category.name ?? '', joinName(line.productName, line.variantName))
