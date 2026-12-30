import { Banknote, CalendarDays, ChevronRight, CreditCard, Globe, Plus, QrCode, UsersRound, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import { usePersonName, useSales, type SaleFilters } from '@/api/queries'
import type { Method, Sale } from '@/api/types'
import { useNow, useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Empty, Page, SaleTag } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { SelectField } from '@/components/ui/Field'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { count, methodLabel, methods, shortNumber } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { can } from '@/domain/rules'
import { addDays, formatDateTime, formatDayLabel, instantFromLocal, localDateOf, localTimeOf } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'

/** Quantos dias antes de hoje entram; `null` não filtra. */
const periods = [['hoje', 'Hoje', 0], ['7', '7 dias', 6], ['30', '30 dias', 29], ['tudo', 'Tudo', null]] as const
type Period = (typeof periods)[number][0]
const shortMethod: Record<Method, string> = { CASH: 'Dinheiro', PIX: 'Pix', CARD_DEBIT: 'Débito', CARD_CREDIT: 'Crédito' }
const methodIcon: Record<Method, LucideIcon> = { CASH: Banknote, PIX: QrCode, CARD_DEBIT: CreditCard, CARD_CREDIT: CreditCard }

export function Sales() {
  const { role } = useUser()
  const today = localDateOf(useNow())
  const { values, set, reset, active } = useFilters({ ver: 'todas', periodo: '30', forma: 'todas' })
  const online = can(role, 'online')
  const view = oneOf(values.ver, online ? (['todas', 'balcao', 'online', 'devolvidas'] as const) : (['todas', 'balcao', 'devolvidas'] as const), 'todas')
  const period = oneOf<Period>(values.periodo, periods.map(([value]) => value), '30')
  // O servidor não filtra pedido online por forma de pagamento.
  const method = view === 'online' ? 'todas' : oneOf(values.forma, ['todas', ...methods] as const, 'todas')
  const days = periods.find(([value]) => value === period)?.[2] ?? null
  const filters: SaleFilters = {
    ...(days !== null && { from: instantFromLocal(addDays(today, -days), '00:00'), to: instantFromLocal(addDays(today, 1), '00:00') }),
    ...(view === 'balcao' && { channel: 'COUNTER' }), ...(view === 'online' && { channel: 'ONLINE' }), ...(view === 'devolvidas' && { status: 'REFUNDED' }),
    ...(method !== 'todas' && { method }),
  }
  const sales = useSales(filters)
  const rows = sales.data?.pages.flatMap((p) => p.data) ?? []
  const byDay = Map.groupBy(rows, (s) => localDateOf(s.createdAt))
  const stale = sales.isPlaceholderData
  return (
    <Page
      title="Vendas"
      lead={<>
        {sales.data && !stale && <p className="nums font-semibold text-white">{count(rows.length, 'venda', 'vendas')}{sales.hasNextPage ? ' na tela, há mais' : period === 'tudo' ? ' no total' : ' no período'}</p>}
        <p>{role === 'STAFF' ? 'Você vê só as vendas de balcão que você registrou.' : 'Da mais nova para a mais antiga.'}</p>
      </>}
      actions={<><ButtonLink tone="ouro" size="lg" icon={<Plus aria-hidden />} to="/app/vendas/nova">Nova venda</ButtonLink><ButtonLink tone="noite" size="lg" icon={<UsersRound aria-hidden />} to="/app/clientes">Clientes</ButtonLink><ButtonLink tone="noite" size="lg" icon={<CalendarDays aria-hidden />} to="/app/calendario">Calendário</ButtonLink></>}
      art={<GoodArt kind="celular" state="alvo" className="w-full" />}
    >
      <ViewTabs className="mb-3" label="Tipo de venda" value={view} onChange={(v) => set('ver', v)} options={[{ value: 'todas', label: 'Todas' }, { value: 'balcao', label: 'Balcão' }, ...(online ? [{ value: 'online' as const, label: 'Online' }] : []), { value: 'devolvidas', label: 'Devolvidas' }]} />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <ViewTabs label="Período" value={period} onChange={(v) => set('periodo', v)} options={periods.map(([value, label]) => ({ value, label }))} />
        {view !== 'online' && <SelectField className="w-full sm:ml-auto sm:w-60" label="Pagamento" value={method} onValue={(v) => set('forma', v)} options={[{ value: 'todas', label: 'Todas as formas' }, ...methods.map((m) => ({ value: m, label: methodLabel[m] }))]} />}
      </div>

      <Loading of={sales} what="as vendas" />
      {sales.data && !rows.length && (active
        ? <Empty title="Nenhuma venda com estes filtros" action={<Button onClick={reset}>Limpar filtros</Button>}>Tire um filtro para ver mais.</Empty>
        : <Empty title="Nenhuma venda nos últimos 30 dias" action={<Button onClick={() => set('periodo', 'tudo')}>Ver tudo</Button>}>A próxima venda aparece aqui.</Empty>)}
      <div aria-busy={stale} className={stale ? 'opacity-60' : undefined}>
        {[...byDay].map(([day, list]) => (
          <section key={day} className="mb-5">
            <h2 className="mb-2 text-[18px] font-bold first-letter:uppercase">{formatDayLabel(day, today)}</h2>
            <ul className="rounded-painel bg-superficie px-2 py-1 sm:px-3">{list.map((sale) => <SaleRow key={sale.id} sale={sale} />)}</ul>
          </section>
        ))}
      </div>
      {sales.hasNextPage && <Button disabled={sales.isFetchingNextPage} onClick={() => void sales.fetchNextPage()}>{sales.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
    </Page>
  )
}

export function SaleRow({ sale, dated }: { sale: Sale; /** Na página do cliente: dia junto da hora, e sem repetir o nome dele. */ dated?: boolean }) {
  const person = usePersonName()
  const method = sale.payment?.counterMethod
  const Icon = method ? methodIcon[method] : Globe
  const how = method ? methodLabel[method] : 'Online'
  return (
    <li className="border-b border-linha last:border-b-0">
      <Link to={`/app/vendas/${sale.id}`} className="flex min-h-[68px] items-center gap-3 rounded-[20px] px-2 py-2.5 hover:bg-fundo/70">
        <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-fundo text-tinta-2"><Icon aria-hidden className="size-5" /><span className="sr-only">{how}</span></span>
        <span className="min-w-0 flex-1">
          <span className="modelo nums block text-[16px] leading-tight" title={sale.number}>{shortNumber(sale.number)}</span>
          <span className="block text-[13px] text-tinta-2"><span className="nums">{dated ? formatDateTime(sale.createdAt) : localTimeOf(sale.createdAt)}</span>, {sale.channel === 'ONLINE' ? 'pela internet' : person(sale.sellerId)}{!dated && sale.customer && `, para ${sale.customer.name}`}{method && <>, {shortMethod[method]}</>}{sale.discountCents > 0 && <>, <span className="nums">{formatCents(sale.discountCents)}</span> de desconto</>}</span>
        </span>
        <span className="flex flex-col items-end gap-0.5 sm:flex-row-reverse sm:items-center sm:gap-6">
          <span className="nums font-bold whitespace-nowrap sm:w-32 sm:text-right">{formatCents(sale.totalCents)}</span>
          <SaleTag status={sale.status} />
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-tinta-2 max-sm:hidden" />
      </Link>
    </li>
  )
}
