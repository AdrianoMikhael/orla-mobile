import { CircleCheck, PackageOpen, PackageSearch, ShieldCheck } from 'lucide-react'
import { useItems, useSale } from '@/api/queries'
import type { Warranty, WarrantyStatus } from '@/api/types'
import { Trail, type Step } from '@/components/ui/Bits'
import { goodOf } from '@/domain/goods'
import { joinName } from '@/domain/labels'
import { kindOfLine } from '@/features/vendas/kind'

const steps: Step[] = [{ label: 'Solicitada', icon: ShieldCheck }, { label: 'Aguardando', icon: PackageOpen }, { label: 'Análise', icon: PackageSearch }, { label: 'Concluída', icon: CircleCheck }]
// Recusada ou cancelada: o servidor não diz em que etapa parou, então a trilha só afirma o pedido.
const at: Record<WarrantyStatus, number> = { REQUESTED: 0, AWAITING_RECEIPT: 1, IN_REVIEW: 2, COMPLETED: 3, REJECTED: 0, CANCELLED: 0 }

export const WarrantyTrail = ({ status, large, className }: { status: WarrantyStatus; large?: boolean; className?: string }) => (
  <Trail label="Caminho da garantia" steps={steps} at={status === 'COMPLETED' && !large ? -1 : at[status]} done={status === 'COMPLETED'} stopped={status === 'REJECTED' || status === 'CANCELLED'} large={large} className={className} />
)

/** A garantia só traz códigos: o produto vem da venda. `ask` segura a busca fora da parte visível da lista. */
export function useWarrantyItem(warranty: Warranty, ask = true) {
  const sale = useSale(ask ? warranty.orderId : undefined)
  const items = useItems().data?.data
  const line = sale.data?.items.find((l) => l.id === warranty.orderItemId)
  return {
    sale, line,
    name: line ? joinName(line.productName, line.variantName) : 'Garantia',
    kind: line ? kindOfLine(line, items) : goodOf('', ''),
  }
}
