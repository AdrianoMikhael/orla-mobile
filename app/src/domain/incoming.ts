import type { Purchase } from '@/api/types'
import { isPurchaseOpen } from './rules'
import { localDateOf, type LocalDate } from './time'

export interface Incoming { purchase: Purchase; units: number; late: boolean }

/** O que já foi comprado e ainda não chegou de uma variação. Loja e Estoque decidem daqui, para não mandar comprar duas vezes. */
export function incomingOf(purchases: readonly Purchase[] | undefined, variantId: string, today: LocalDate): Incoming | null {
  const open = (purchases ?? []).flatMap((purchase) => {
    if (!isPurchaseOpen(purchase.status)) return []
    const units = purchase.items.filter((l) => l.variantId === variantId).reduce((n, l) => n + Math.max(0, l.orderedQuantity - l.receivedQuantity), 0)
    return units ? [{ purchase, units, late: purchase.expectedAt !== null && localDateOf(purchase.expectedAt) < today }] : []
  })
  if (!open.length) return null
  // A atrasada é a que pede ação.
  return { ...(open.find((p) => p.late) ?? open[0]), units: open.reduce((n, p) => n + p.units, 0) }
}
