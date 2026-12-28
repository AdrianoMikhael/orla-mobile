import { PackageCheck, PackageOpen, Truck } from 'lucide-react'
import type { PurchaseStatus } from '@/api/types'
import { Trail } from '@/components/ui/Bits'

const steps = [{ label: 'Pedida', icon: Truck }, { label: 'Recebida em parte', icon: PackageOpen }, { label: 'Recebida', icon: PackageCheck }]
const at: Record<PurchaseStatus, number> = { DRAFT: 0, ORDERED: 0, CANCELLED: 0, PARTIALLY_RECEIVED: 1, RECEIVED: 2 }

export const PurchaseTrail = ({ status, large, className }: { status: PurchaseStatus; large?: boolean; className?: string }) => (
  <Trail label="Caminho da compra" steps={steps} at={at[status]} done={status === 'RECEIVED'} stopped={status === 'CANCELLED'} large={large} className={className} />
)
