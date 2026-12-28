import { CircleCheck, PackageCheck, PackageOpen, PackageSearch, Send, ShieldCheck, Truck } from 'lucide-react'
import { Trail, type Step } from '@/components/ui/Bits'
import type { Trace } from '@/domain/pending'

const paths: Record<Trace['type'], { label: string; at: string[]; steps: Step[] }> = {
  garantia: { label: 'Caminho da garantia', at: ['REQUESTED', 'AWAITING_RECEIPT', 'IN_REVIEW', 'COMPLETED'], steps: [{ label: 'Solicitada', icon: ShieldCheck }, { label: 'Aguardando produto', icon: PackageOpen }, { label: 'Em análise', icon: PackageSearch }, { label: 'Concluída', icon: CircleCheck }] },
  compra: { label: 'Caminho da compra', at: ['ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED'], steps: [{ label: 'Pedida', icon: Truck }, { label: 'Recebida em parte', icon: PackageOpen }, { label: 'Recebida', icon: PackageCheck }] },
  pedido: { label: 'Caminho do pedido', at: ['PAID', 'PACKING', 'READY_FOR_DELIVERY', 'SHIPPED', 'DELIVERED'], steps: [{ label: 'Pago', icon: PackageOpen }, { label: 'Em separação', icon: PackageSearch }, { label: 'Pronto para envio', icon: Send }, { label: 'Enviado', icon: Truck }, { label: 'Entregue', icon: CircleCheck }] },
}

export function PendingTrail({ trace, className }: { trace: Trace; className?: string }) {
  const path = paths[trace.type]
  return <Trail label={path.label} steps={path.steps} at={path.at.indexOf(trace.status)} className={className} />
}
