import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useRefundsIn, useSalesIn, useStockIn } from '@/api/queries'
import { useNow, useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Notice, Page } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { monthStart, monthWeeks, salesByDay, shiftMonth, shortMoney, stockByDay, wholeMoney, type SalesDay, type StockDay } from '@/domain/calendar'
import { count, units } from '@/domain/labels'
import { formatCents, sum } from '@/domain/money'
import { can } from '@/domain/rules'
import { addDays, formatDay, formatMonth, isLocalDate, localDateOf, relativeDay, type LocalDate } from '@/domain/time'
import { MovementRow } from '@/features/estoque/Movements'
import { SaleRow } from '@/features/vendas/Sales'
import { oneOf, useFilters } from '@/lib/filters'

const weekdays = [['dom', 'domingo'], ['seg', 'segunda'], ['ter', 'terça'], ['qua', 'quarta'], ['qui', 'quinta'], ['sex', 'sexta'], ['sáb', 'sábado']] as const
/** O que cada tecla faz com o dia escolhido. */
const steps: Record<string, (day: LocalDate) => LocalDate> = {
  ArrowLeft: (d) => addDays(d, -1), ArrowRight: (d) => addDays(d, 1), ArrowUp: (d) => addDays(d, -7), ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => sameDay(d, -1), PageDown: (d) => sameDay(d, 1),
}
/** O mesmo dia em outro mês, ou o último dele quando não existe. */
function sameDay(day: LocalDate, by: number): LocalDate {
  const last = addDays(shiftMonth(day, by + 1), -1)
  const wanted = `${last.slice(0, 8)}${day.slice(8)}`
  return wanted > last ? last : wanted
}

interface Cell { /** O que a casa mostra. */ face: ReactNode; /** O mesmo, dito por inteiro. */ said: string; /** De 0 a 1, perto do melhor dia do mês. */ weight: number }

/** Quanto a loja vendeu e o que andou no estoque, dia por dia. */
export function Calendar() {
  const { role } = useUser()
  const today = localDateOf(useNow())
  const { values, set } = useFilters({ ver: 'vendas', dia: today })
  const canStock = can(role, 'movimentos')
  const view = oneOf(values.ver, canStock ? (['vendas', 'estoque'] as const) : (['vendas'] as const), 'vendas')
  const day = isLocalDate(values.dia) && values.dia <= today ? values.dia : today
  const month = monthStart(day)
  const current = month === monthStart(today)

  const sales = useSalesIn(month, view === 'vendas')
  const refunds = useRefundsIn(month, view === 'vendas')
  const stock = useStockIn(month, view === 'estoque')
  const reads = view === 'vendas' ? (can(role, 'financeiro') ? [sales, refunds] : [sales]) : [stock]
  const ready = reads.every((q) => q.data)
  const partial = reads.some((q) => q.data?.more)
  const sold = view === 'vendas' && ready ? salesByDay(sales.data?.data ?? [], refunds.data?.data) : new Map<LocalDate, SalesDay>()
  const moved = view === 'estoque' && ready ? stockByDay(stock.data?.data ?? []) : new Map<LocalDate, StockDay>()

  const go = (to: LocalDate) => set('dia', to > today ? today : to)
  const heading = useRef<HTMLHeadingElement>(null)
  /** No celular a lista fica abaixo do mês: o toque traz o começo dela para a tela. */
  function choose(to: LocalDate) {
    go(to)
    requestAnimationFrame(() => heading.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }))
  }
  const cells = view === 'vendas' ? saleCells(sold) : stockCells(moved)

  return (
    <Page
      title="Calendário"
      lead={role === 'STAFF' ? 'As vendas de balcão que você registrou, dia por dia.' : 'O que a loja vendeu e o que andou no estoque, dia por dia.'}
      actions={<ButtonLink tone="ouro" size="lg" icon={<Plus aria-hidden />} to="/app/vendas/nova">Nova venda</ButtonLink>}
      art={<GoodArt kind="caixa" state="alvo" className="w-full" />}
    >
      {canStock && <ViewTabs className="mb-5" label="O que mostrar" value={view} onChange={(v) => set('ver', v)} options={[{ value: 'vendas', label: 'Vendas' }, { value: 'estoque', label: 'Entradas e saídas' }]} />}
      <div className="grid items-start gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1.35fr)_minmax(340px,1fr)]">
        <section aria-labelledby="mes" className="min-w-0 rounded-painel bg-superficie p-3 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2 px-1">
            <h2 id="mes" aria-live="polite" className="mr-auto text-[22px] font-bold first-letter:uppercase">{formatMonth(month)}</h2>
            {day !== today && <Button onClick={() => go(today)}>Hoje</Button>}
            <Button aria-label="Mês anterior" icon={<ChevronLeft aria-hidden />} onClick={() => go(addDays(month, -1))} />
            <Button aria-label="Próximo mês" icon={<ChevronRight aria-hidden />} disabled={current} onClick={() => go(shiftMonth(month, 1))} />
          </div>
          {ready && (view === 'vendas' ? <SalesTotals days={[...sold.values()]} refunds={can(role, 'financeiro')} /> : <StockTotals days={[...moved.values()]} />)}
          <Month weeks={monthWeeks(month)} {...{ day, today, cells, go, choose }} />
          <Loading of={reads} what={view === 'vendas' ? 'as vendas do mês' : 'as entradas e saídas do mês'} />
          {partial && <Notice tone="atencao">Este mês tem registros demais para uma tela. Os primeiros dias podem estar incompletos.</Notice>}
        </section>
        <section aria-labelledby="dia" className="min-w-0">
          <h2 ref={heading} id="dia" aria-live="polite" className="scroll-mb-[260px] text-[22px] leading-tight font-bold first-letter:uppercase">{relativeDay(day, today) ?? formatDay(day)}</h2>
          {relativeDay(day, today) && <p className="text-[14px] text-tinta-2 first-letter:uppercase">{formatDay(day)}</p>}
          {ready && (view === 'vendas' ? <DaySales of={sold.get(day)} /> : <DayStock of={moved.get(day)} />)}
        </section>
      </div>
    </Page>
  )
}

function saleCells(days: Map<LocalDate, SalesDay>): Map<LocalDate, Cell> {
  const best = Math.max(1, ...[...days.values()].map((d) => d.soldCents))
  return new Map([...days].map(([date, d]) => [date, {
    weight: d.soldCents / best,
    said: [d.count > 0 && `${count(d.count, 'venda', 'vendas')}, ${formatCents(d.soldCents)}`, d.refundedCents > 0 && `${formatCents(d.refundedCents)} devolvidos`].filter(Boolean).join(', '),
    face: <>
      {d.count > 0 && <><span className="font-bold sm:hidden">{shortMoney(d.soldCents)}</span><span className="font-bold max-sm:hidden">{wholeMoney(d.soldCents)}</span><span className="text-tinta-2 max-sm:hidden">{count(d.count, 'venda', 'vendas')}</span></>}
      {d.refundedCents > 0 && <span className="text-perigo"><span className="sm:hidden">−{shortMoney(d.refundedCents)}</span><span className="max-sm:hidden">−{wholeMoney(d.refundedCents)}</span></span>}
    </>,
  }]))
}

function stockCells(days: Map<LocalDate, StockDay>): Map<LocalDate, Cell> {
  const most = Math.max(1, ...[...days.values()].map((d) => d.in + d.out))
  return new Map([...days].map(([date, d]) => [date, {
    weight: (d.in + d.out) / most,
    said: [d.in > 0 && `${units(d.in)} entrando`, d.out > 0 && `${units(d.out)} saindo`].filter(Boolean).join(', '),
    face: <>{d.in > 0 && <span className="font-bold text-ok">+{d.in.toLocaleString('pt-BR')}</span>}{d.out > 0 && <span className="font-bold">−{d.out.toLocaleString('pt-BR')}</span>}</>,
  }]))
}

/** O mês em semanas. As setas andam entre os dias; Page Up e Page Down, entre os meses. */
function Month({ weeks, day, today, cells, go, choose }: { weeks: (LocalDate | null)[][]; day: LocalDate; today: LocalDate; cells: Map<LocalDate, Cell>; go: (to: LocalDate) => void; choose: (to: LocalDate) => void }) {
  const table = useRef<HTMLTableElement>(null)
  const typed = useRef(false)
  function onKey(e: KeyboardEvent) {
    const step = steps[e.key]
    if (!step || e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()
    typed.current = true
    go(step(day))
  }
  // O foco segue o dia só depois que a tela troca: antes disso a casa dele pode nem existir.
  useEffect(() => {
    if (typed.current) table.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
    typed.current = false
  }, [day])
  return (
    <table ref={table} onKeyDown={onKey} aria-labelledby="mes" className="nums w-full table-fixed border-separate border-spacing-[3px] sm:border-spacing-1">
      <thead><tr>{weekdays.map(([short, long]) => <th key={short} scope="col" abbr={long} className="pb-1 text-[12px] font-medium text-tinta-2 sm:text-[13px]">{short}</th>)}</tr></thead>
      <tbody>
        {weeks.map((week, i) => (
          <tr key={week.find(Boolean) ?? i}>
            {week.map((date, j) => (
              <td key={weekdays[j][0]} className="p-0 align-top">
                {date && <Day {...{ date, choose }} cell={cells.get(date)} chosen={date === day} now={date === today} ahead={date > today} />}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Day({ date, cell, chosen, now, ahead, choose }: { date: LocalDate; cell?: Cell; chosen: boolean; now: boolean; /** Ainda não chegou. */ ahead: boolean; choose: (to: LocalDate) => void }) {
  return (
    <button
      type="button" disabled={ahead} tabIndex={chosen ? 0 : -1} aria-pressed={chosen} aria-current={now ? 'date' : undefined} onClick={() => choose(date)}
      style={cell && { backgroundColor: `color-mix(in oklab, var(--color-azul) ${Math.round(4 + cell.weight * 12)}%, var(--color-superficie))` }}
      className={cx(
        'relative flex min-h-[62px] w-full flex-col items-start gap-0.5 rounded-[12px] px-1 py-1 text-left text-[10.5px] leading-tight whitespace-nowrap transition-shadow sm:min-h-[84px] sm:rounded-[16px] sm:px-2 sm:py-1.5 sm:text-[12px]',
        ahead ? 'text-tinta-2/70' : 'hover:shadow-[inset_0_0_0_1.5px_var(--color-borda)]', !cell && !ahead && 'bg-fundo', chosen && 'shadow-[inset_0_0_0_2px_var(--color-azul)]!',
      )}
    >
      <span className="sr-only">{`${formatDay(date)}${now ? ', hoje' : ''}: ${cell?.said || (ahead ? 'ainda não chegou' : 'sem registros')}`}</span>
      <span aria-hidden className={cx('mb-auto grid min-w-6 place-items-center rounded-full px-1 text-[13px] leading-6 font-semibold sm:text-[14px]', now && 'bg-azul text-white')}>{Number(date.slice(8))}</span>
      {cell && <span aria-hidden className="flex flex-col gap-0.5">{cell.face}</span>}
    </button>
  )
}

const Totals = ({ children }: { children: ReactNode }) => <dl className="nums mb-4 flex flex-wrap gap-x-8 gap-y-2 px-1">{children}</dl>
const Total = ({ label, children }: { label: string; children: ReactNode }) => <div><dt className="text-[13px] text-tinta-2">{label}</dt><dd className="font-titulo text-[20px] leading-tight font-bold sm:text-[24px]">{children}</dd></div>

function SalesTotals({ days, refunds }: { days: SalesDay[]; refunds: boolean }) {
  return (
    <Totals>
      <Total label="Vendido no mês">{formatCents(sum(days.map((d) => d.soldCents)))}</Total>
      <Total label="Vendas">{sum(days.map((d) => d.count)).toLocaleString('pt-BR')}</Total>
      {refunds && <Total label="Devolvido">{formatCents(sum(days.map((d) => d.refundedCents)))}</Total>}
    </Totals>
  )
}
const StockTotals = ({ days }: { days: StockDay[] }) => <Totals><Total label="Entrou no mês">{units(sum(days.map((d) => d.in)))}</Total><Total label="Saiu no mês">{units(sum(days.map((d) => d.out)))}</Total></Totals>

const list = 'mt-3 rounded-painel bg-superficie px-2 py-1 sm:px-3'
const Nothing = ({ children }: { children: ReactNode }) => <p className="mt-3 rounded-painel bg-superficie px-5 py-6 text-tinta-2">{children}</p>

function DaySales({ of }: { of?: SalesDay }) {
  if (!of) return <Nothing>Nenhuma venda neste dia.</Nothing>
  return (
    <>
      <p className="nums mt-1">
        <strong>{count(of.count, 'venda', 'vendas')}, {formatCents(of.soldCents)}</strong>
        {of.refundedCents > 0 && <span className="text-perigo">, {formatCents(of.refundedCents)} devolvidos</span>}
      </p>
      {of.sales.length > 0 && <ul className={list}>{of.sales.map((sale) => <SaleRow key={sale.id} sale={sale} />)}</ul>}
    </>
  )
}

function DayStock({ of }: { of?: StockDay }) {
  if (!of) return <Nothing>Nada entrou nem saiu neste dia.</Nothing>
  return (
    <>
      <p className="nums mt-1"><strong className="text-ok">Entrou {units(of.in)}</strong>, <strong>saiu {units(of.out)}</strong></p>
      <ul className={list}>{of.movements.map((m) => <MovementRow key={m.id} movement={m} named />)}</ul>
    </>
  )
}
