import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { useStockMovements } from '@/api/queries'
import type { StockMovement } from '@/api/types'
import { useNow } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Back, Empty, Page } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { Panel } from '@/components/ui/Panel'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { joinName, movementLabel, movementNote, shortNumber, units } from '@/domain/labels'
import { addDays, formatDateTime, formatDayLabel, instantFromLocal, localDateOf, localTimeOf } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'

const periods = [['hoje', 'Hoje', 0], ['7', '7 dias', 6], ['30', '30 dias', 29], ['365', '1 ano', 364]] as const
const sides = [['tudo', 'Tudo'], ['entrou', 'Entrou'], ['saiu', 'Saiu']] as const
const directionOf = { tudo: undefined, entrou: 'in', saiu: 'out' } as const

export function Movements() {
  const today = localDateOf(useNow())
  const { values, set } = useFilters({ ver: 'tudo', periodo: '7' })
  const side = oneOf(values.ver, sides.map(([value]) => value), 'tudo')
  const period = oneOf(values.periodo, periods.map(([value]) => value), '7')
  const days = periods.find(([value]) => value === period)?.[2] ?? 6
  const query = useStockMovements({ from: instantFromLocal(addDays(today, -days), '00:00'), to: instantFromLocal(addDays(today, 1), '00:00'), direction: directionOf[side] })
  const rows = query.data?.pages.flatMap((p) => p.data) ?? []
  const totals = query.data?.pages[0].meta.totals
  const stale = query.isPlaceholderData
  return (
    <Page title="Entradas e saídas" back={<Back to="/app/estoque">Estoque</Back>} lead="O que entrou e o que saiu do estoque, da mais nova para a mais antiga." actions={<ButtonLink tone="noite" size="lg" icon={<CalendarDays aria-hidden />} to="/app/calendario?ver=estoque">Ver no calendário</ButtonLink>} art={<GoodArt kind="caixa" state="alvo" className="w-full" />}>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <ViewTabs label="Sentido" value={side} onChange={(v) => set('ver', v)} options={sides.map(([value, label]) => ({ value, label }))} />
        <ViewTabs label="Período" value={period} onChange={(v) => set('periodo', v)} options={periods.map(([value, label]) => ({ value, label }))} />
      </div>
      <Loading of={query} what="as entradas e saídas" />
      <div aria-busy={stale} className={stale ? 'opacity-60' : undefined}>
        {totals && (
          <dl className="nums mb-6 flex flex-wrap gap-x-12 gap-y-4 rounded-painel bg-superficie px-6 py-5">
            <Total label="Entrou" value={totals.in} /><Total label="Saiu" value={totals.out} />
          </dl>
        )}
        {query.data && !rows.length && <Empty title="Nada neste período">Escolha um período maior para ver mais.</Empty>}
        {[...Map.groupBy(rows, (m) => localDateOf(m.createdAt))].map(([day, list]) => (
          <section key={day} className="mb-5">
            <h2 className="mb-2 text-[18px] font-bold first-letter:uppercase">{formatDayLabel(day, today)}</h2>
            <ul className="rounded-painel bg-superficie px-2 py-1 sm:px-3">{list.map((m) => <MovementRow key={m.id} movement={m} named />)}</ul>
          </section>
        ))}
      </div>
      {query.hasNextPage && <Button disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
    </Page>
  )
}

const Total = ({ label, value }: { label: string; value: number }) => <div><dt className="text-[13px] text-tinta-2">{label}</dt><dd className="font-titulo text-[32px] leading-tight font-bold">{units(value)}</dd></div>

/** Tocar abre a venda ou a compra. Ajuste, perda e contagem levam ao produto. */
export function MovementRow({ movement: m, named }: { movement: StockMovement; /** Mostra o produto; na página dele não é preciso. */ named?: boolean }) {
  const entered = m.quantity > 0
  const note = movementNote(m.reason)
  const to = m.reference ? `/app/${m.reference.kind === 'SALE' ? 'vendas' : 'compras'}/${m.reference.id}` : named ? `/app/estoque/${m.variant.id}` : null
  const Icon = entered ? ArrowDownLeft : ArrowUpRight
  const about = [movementLabel[m.type], note, m.reference && shortNumber(m.reference.number), m.unit && `final ${m.unit.identifierLastFour}`].filter(Boolean).join(', ')
  const body = (
    <>
      <span className={cx('grid size-9 shrink-0 place-items-center rounded-full bg-fundo', entered ? 'text-ok' : 'text-tinta-2')}><Icon aria-hidden className="size-[18px]" /></span>
      <span className="min-w-0 flex-1">
        {named && <span className="block font-semibold wrap-anywhere">{joinName(m.variant.product.name, m.variant.name)}</span>}
        <span className={cx('block wrap-anywhere', named ? 'text-[14px]' : 'font-medium')}>{about}</span>
        <span className="block text-[13px] text-tinta-2"><time dateTime={m.createdAt} className="nums">{named ? localTimeOf(m.createdAt) : formatDateTime(m.createdAt)}</time>, {m.actor?.name ?? 'Sistema'}</span>
      </span>
      <span className={cx('nums text-right text-[18px] font-bold', entered && 'text-ok')}>{entered ? '+' : '−'}{Math.abs(m.quantity).toLocaleString('pt-BR')}<span className="sr-only">{entered ? ' entrou' : ' saiu'}</span></span>
      {to ? <ChevronRight aria-hidden className="size-4 shrink-0 text-tinta-2" /> : <span aria-hidden className="w-4 shrink-0" />}
    </>
  )
  const look = 'flex min-h-14 items-center gap-3 rounded-[18px] px-2 py-2.5'
  return <li className="border-b border-linha last:border-b-0">{to ? <Link to={to} className={cx(look, 'hover:bg-fundo/70')}>{body}</Link> : <div className={look}>{body}</div>}</li>
}

/** Histórico de um produto só, na página dele. */
export function VariantMovements({ variantId }: { variantId: string }) {
  const query = useStockMovements({ variantId }, 10)
  const rows = query.data?.pages.flatMap((p) => p.data) ?? []
  return (
    <Panel title="Entradas e saídas">
      <Loading of={query} what="as entradas e saídas" />
      {query.data && !rows.length && <p className="py-3 text-tinta-2">Nada entrou nem saiu ainda.</p>}
      <ul className="-mx-2">{rows.map((m) => <MovementRow key={m.id} movement={m} />)}</ul>
      <div className="mt-2 flex flex-wrap gap-2 empty:hidden">
        {query.hasNextPage && <Button disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
        {rows.length > 0 && <ButtonLink tone="texto" to="/app/estoque/movimentos">Ver de todos os produtos</ButtonLink>}
      </div>
    </Panel>
  )
}
