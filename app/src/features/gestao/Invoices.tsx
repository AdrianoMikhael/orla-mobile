import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { useInvoices, useStoreProfile } from '@/api/queries'
import { useNow, useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { Empty, Notice, Stamp } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Panel } from '@/components/ui/Panel'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { fiscalLabel, methodLabel } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { can } from '@/domain/rules'
import { formatCnpj } from '@/domain/tax-id'
import { localDateOf } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'
import { useRouteDialog } from '@/lib/route-dialog'
import { ProfileDialog } from './ProfileDialog'
import { instants, periodDays } from './totals'

const periods = ['hoje', '7', '30', 'tudo'] as const
const periodLabel = { hoje: 'Hoje', 7: '7 dias', 30: '30 dias', tudo: 'Tudo' } as const
const views = ['todas', 'valendo', 'canceladas'] as const
const statusOf = { todas: undefined, valendo: 'ISSUED', canceladas: 'CANCELLED' } as const

export function Invoices() {
  const owner = can(useUser().role, 'dadosLoja')
  const today = localDateOf(useNow())
  const profile = useStoreProfile()
  const [editing, setEditing] = useRouteDialog<true>()
  const { values, set } = useFilters({ ver: 'todas', periodo: '30', numero: '' })
  const view = oneOf(values.ver, views, 'todas')
  const period = oneOf(values.periodo, periods, '30')
  const number = /^[1-9]\d{0,8}$/.test(values.numero) ? Number(values.numero) : undefined
  const days = period === 'tudo' ? null : periodDays(period, today, '', '')
  // Quem procura pelo número quer a nota, de qualquer dia.
  const query = useInvoices({ status: statusOf[view], ...(number ? { number } : days && instants(days.from, days.to)) })
  const rows = query.data?.pages.flatMap((p) => p.data) ?? []
  const stale = query.isPlaceholderData
  const edit = owner && <Button onClick={() => setEditing(true)}>{profile.data ? 'Mudar dados da loja' : 'Preencher dados da loja'}</Button>
  return (
    <>
      <Panel title="Dados da loja" className="mb-6">
        <Loading of={profile} what="os dados da loja" />
        {profile.data && <p className="mb-3 wrap-anywhere"><span className="font-semibold">{profile.data.tradeName ?? profile.data.legalName}</span>, <span className="nums">CNPJ {formatCnpj(profile.data.taxId)}</span>, {profile.data.address.city}/{profile.data.address.state}</p>}
        {profile.data === null && <div className="mb-3"><Notice>{owner ? 'Preencha os dados da loja para emitir a primeira nota.' : 'Faltam os dados da loja. Só o proprietário preenche.'}</Notice></div>}
        {profile.data !== undefined && edit}
        <p className="mt-3 text-[13px] text-tinta-2">As notas daqui são da loja e não têm valor fiscal. Uma mudança nos dados vale para as próximas.</p>
      </Panel>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <ViewTabs label="Situação" value={view} onChange={(v) => set('ver', v)} options={[{ value: 'todas', label: 'Todas' }, { value: 'valendo', label: 'Valendo' }, { value: 'canceladas', label: 'Canceladas' }]} />
        <ViewTabs label="Período" value={period} onChange={(v) => set('periodo', v)} options={periods.map((value) => ({ value, label: periodLabel[value] }))} />
        <TextField className="w-full sm:ml-auto sm:w-44" label="Número da nota" optional inputMode="numeric" maxLength={9} value={values.numero} onChange={(e) => set('numero', e.target.value.replace(/\D/g, ''))} />
      </div>
      <Loading of={query} what="as notas" />
      {query.data && !rows.length && <Empty title="Nenhuma nota aqui">Para emitir, abra uma venda e toque em Emitir nota.</Empty>}
      {rows.length > 0 && (
        <ul aria-busy={stale} className={`rounded-painel bg-superficie px-2 py-1 sm:px-3 ${stale ? 'opacity-60' : ''}`}>
          {rows.map((row) => (
            <li key={row.id} className="border-b border-linha last:border-b-0">
              <Link to={`/app/vendas/notas/${row.id}`} className="flex min-h-14 items-center gap-3 rounded-[18px] px-2 py-2.5 hover:bg-fundo/70">
                <span className="min-w-0 flex-1">
                  <span className="nums block font-semibold">Nota {row.number}</span>
                  <span className="block text-[13px] text-tinta-2"><Stamp at={row.issuedAt} />{row.sale.method && `, ${methodLabel[row.sale.method]}`}</span>
                </span>
                <span className="text-right"><span className={`nums block font-semibold ${row.status === 'CANCELLED' ? 'line-through' : ''}`}>{formatCents(row.sale.totalCents)}</span>
                  <span className={`block text-[13px] ${row.status === 'CANCELLED' ? 'font-semibold text-perigo' : 'text-tinta-2'}`}>{row.status === 'CANCELLED' ? 'Cancelada' : row.fiscalStatus === 'NOT_REQUESTED' ? 'Valendo' : fiscalLabel[row.fiscalStatus]}</span></span>
                <ChevronRight aria-hidden className="size-4 shrink-0 text-tinta-2" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {query.hasNextPage && <Button className="mt-4" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
      <ProfileDialog open={!!editing && owner} seen={profile.data ?? null} onClose={() => setEditing(null)} />
    </>
  )
}
