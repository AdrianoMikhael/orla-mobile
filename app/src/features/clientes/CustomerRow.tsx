import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import type { Customer } from '@/api/types'
import { pointsText } from '@/domain/discount'
import { formatDateTime } from '@/domain/time'
import { initials, phoneEnd, purchases } from './customer'

/** Uma linha de cliente: abre a página dele ou, na venda, escolhe. */
export function CustomerRow({ customer, to, onPick }: { customer: Customer; to?: string; onPick?: () => void }) {
  const inside = (
    <>
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-azul-claro text-[14px] font-bold text-azul-texto">{initials(customer.name)}</span>
      <span className="min-w-0 flex-1">
        <span className="modelo line-clamp-2 text-[16px] leading-tight wrap-anywhere">{customer.name}</span>
        <span className="nums block text-[13px] text-tinta-2">{phoneEnd(customer)}, {purchases(customer.salesCount).toLocaleLowerCase('pt-BR')}{to && customer.lastSaleAt && <span className="max-sm:hidden">, última em {formatDateTime(customer.lastSaleAt)}</span>}</span>
        {!customer.complete && <span className="block text-[13px] font-medium text-atencao">Falta completar o cadastro</span>}
      </span>
      <span className="nums shrink-0 text-[15px] font-bold whitespace-nowrap">{pointsText(customer.points)}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-tinta-2 max-sm:hidden" />
    </>
  )
  const look = 'flex min-h-[68px] w-full items-center gap-3 rounded-[20px] px-2 py-2.5 text-left hover:bg-fundo/70'
  return <li className="border-b border-linha last:border-b-0">{to ? <Link to={to} className={look}>{inside}</Link> : <button type="button" onClick={onPick} className={look}>{inside}</button>}</li>
}
