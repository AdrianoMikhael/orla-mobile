import { ArrowUpRight, ClipboardCheck, Plus, TriangleAlert, WalletCards } from 'lucide-react'
import { motion } from 'motion/react'
import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useMediaQuery, useNow, useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Product } from '@/components/art/Product'
import { GlassBadge } from '@/components/liquid-glass/glass-badge'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { GlassCounter } from '@/components/liquid-glass/glass-counter'
import { Empty, IdlePopover, IdleRuler, idleSince, idleText, PageTitle, PurchaseTag, SaleTag, Stage, Status, WarrantyTag } from '@/components/ui/Bits'
import { BlurText } from '@/components/ui/BlurText'
import { Button, ButtonLink, type Tone } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { SwitchField } from '@/components/ui/Field'
import { ViewTabs } from '@/components/ui/ViewTabs'
import type { Pending, Tab } from '@/domain/pending'
import { can, type Action } from '@/domain/rules'
import { oneOf, useFilters } from '@/lib/filters'
import { useRemembered } from '@/lib/remember'
import { useRouteDialog } from '@/lib/route-dialog'
import { OpenShift } from '../caixa/OpenShift'
import { DayLine } from './DayLine'
import { PendingTrail } from './trail'
import { useQueue } from './useQueue'

type Filter = 'tudo' | Tab
const tabs: { key: Filter; label: string; needs?: Action }[] = [
  { key: 'tudo', label: 'Tudo' }, { key: 'estoque', label: 'Estoque' }, { key: 'compras', label: 'Compras', needs: 'comprar' },
  { key: 'pos-venda', label: 'Pós-venda' }, { key: 'pedidos', label: 'Pedidos', needs: 'online' }, { key: 'caixa', label: 'Caixa' },
]

interface CardProps { row: Pending; onOpenShift: () => void }

export function Store() {
  const user = useUser()
  const { rows: all, reads, loading, complete } = useQueue()
  const { values, set, reset, active } = useFilters({ fila: 'tudo' })
  const options = tabs.filter((t) => !t.needs || can(user.role, t.needs))
  const filter = oneOf(values.fila, options.map((t) => t.key), 'tudo') as Filter
  const [shiftDialog, setShiftDialog] = useRouteDialog<true>()
  const [xray, setXray] = useRemembered('raio-x', false)
  const inTab = (tab: Filter) => (row: Pending) => tab === 'tudo' || row.tab === tab
  const rows = loading ? [] : all.filter(inTab(filter))
  const urgent = all.filter((r) => r.group === 'agir').length
  const failed = reads.some((q) => q.error)
  const list = useRef<HTMLDivElement>(null)
  // Só gravação muda a fila com movimento; o filtro reordena na hora.
  const saved = all.map((r) => `${r.id}:${r.group}`).join()
  const [first, ...others] = rows
  const act = others.filter((r) => r.group === 'agir')
  const calm = [
    { key: 'esperando', title: 'Esperando', hint: 'cliente ou fornecedor', rows: others.filter((r) => r.group === 'esperando') },
    { key: 'andando', title: 'Andando', hint: 'na mão da equipe', rows: others.filter((r) => r.group === 'andando') },
  ]
  const openShift = () => setShiftDialog(true)
  const headline = loading ? 'Olhando a loja' : urgent === 0 ? (failed || !complete ? 'A fila está incompleta' : 'Nada urgente agora') : urgent === 1 ? 'pede ação agora' : 'pedem ação agora'

  /** Atalhos de uma letra só com o foco dentro da fila. */
  function onListKey(e: KeyboardEvent) {
    const key = e.key.toLowerCase()
    if (e.ctrlKey || e.metaKey || e.altKey || !['j', 'k', 'a'].includes(key) || (e.target as HTMLElement).closest('[role="dialog"], input')) return
    const links = [...(list.current?.querySelectorAll<HTMLElement>('[data-link]') ?? [])]
    const item = (e.target as HTMLElement).closest('[data-item]')
    const at = links.findIndex((l) => item?.contains(l))
    if (key === 'a') item?.querySelector<HTMLElement>('[data-acao]')?.click()
    else links[Math.min(links.length - 1, Math.max(0, at + (key === 'j' ? 1 : -1)))]?.focus()
    e.preventDefault()
  }

  return (
    <div ref={list} onKeyDown={onListKey} data-raio-x={xray}>
      <Stage className="relative">
        <div className="grid items-center gap-x-6 pb-6 md:min-h-[290px] md:grid-cols-[minmax(0,1fr)_minmax(300px,440px)] lg:gap-x-12">
          <div className="min-w-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <PageTitle name="Loja" className="text-[30px] leading-[1.06] font-bold sm:text-[38px] lg:text-[44px]">
                  {!loading && urgent > 0 && <><GlassCounter value={urgent} />{' '}</>}
                  <BlurText key={headline}>{headline}</BlurText>
                </PageTitle>
                <DayLine />
              </div>
              <ButtonLink tone="ouro" size="lg" className="md:hidden" to="/app/vendas/nova" icon={<Plus aria-hidden />}>Nova venda</ButtonLink>
            </div>
            {first && <Lead key={first.id} row={first} onOpenShift={openShift} />}
          </div>
          {first && <div className="max-md:hidden"><Product open={!xray} label={[first.drawn ?? first.title.split(',')[0], first.short]} kind={first.good.kind} state={first.good.state} className="mx-auto max-h-[300px] w-full" /></div>}
        </div>
      </Stage>

      <div className="mx-auto w-full max-w-[1400px] px-4 pt-4 pb-20 max-md:pb-32 md:px-6 xl:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <ViewTabs label="Filas" value={filter} onChange={(v) => set('fila', v)} options={options.map((t) => ({ value: t.key, label: <>{t.label} {!loading && <span className="nums font-normal">{all.filter(inTab(t.key)).length}</span>}</> }))} />
          <SwitchField label="Raio-X" checked={xray} onValue={setXray} />
        </div>

        <div className="mt-2 empty:hidden"><Loading of={reads} what="a fila da loja" /></div>

        {act.length > 0 && (
          <section aria-labelledby="grupo-agir" className="mt-4">
            <GroupTitle id="grupo-agir" title="Agir agora" count={act.length} hint="atrasou, acabou ou o cliente espera" />
            <ul className={cx('grid gap-4 sm:grid-cols-2', act.length > 2 && (act.length === 3 ? 'xl:grid-cols-3' : 'xl:grid-cols-4'))}>{act.map((row) => <Moving key={row.id} saved={saved}><BigCard wide={act.length < 3} row={row} onOpenShift={openShift} /></Moving>)}</ul>
          </section>
        )}
        {calm.map((g) => g.rows.length > 0 && (
          <section key={g.key} aria-labelledby={`grupo-${g.key}`} className="mt-6">
            <GroupTitle id={`grupo-${g.key}`} title={g.title} count={g.rows.length} hint={g.hint} />
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{g.rows.map((row) => <Moving key={row.id} saved={saved}><SmallCard row={row} onOpenShift={openShift} /></Moving>)}</ul>
          </section>
        ))}
        {!loading && !failed && !rows.length && (all.length === 0 || !active
          ? <Empty title="Nada para resolver" action={<ButtonLink tone="tinta" to="/app/vendas/nova">Nova venda</ButtonLink>}>Quando algo pedir atenção, aparece aqui.</Empty>
          : <Empty title="Nada nesta fila" action={<Button onClick={reset}>Ver tudo</Button>}>Não há pendência deste assunto.</Empty>)}
        <p className="mt-8 text-[13px] text-tinta-2 max-lg:hidden">Ctrl+K busca. J e K andam entre os itens, A abre a próxima ação.</p>
      </div>
      <OpenShift open={shiftDialog === true} onClose={() => setShiftDialog(null)} />
    </div>
  )
}

const GroupTitle = ({ id, title, count, hint }: { id: string; title: string; count: number; hint: string }) => (
  <h2 id={id} className="mb-2.5 flex flex-wrap items-baseline gap-x-2 text-[19px] font-bold">{title}<span className="nums font-semibold text-azul-texto">{count}</span><span className="font-sans text-[13px] font-normal tracking-normal text-tinta-2 max-md:hidden">{hint}</span></h2>
)

const Moving = ({ saved, children }: { saved: string; children: ReactNode }) => (
  <motion.li layout="position" layoutDependency={saved} transition={{ type: 'spring', bounce: 0, duration: 0.45 }} data-item className="grid">{children}</motion.li>
)

/** O botão de vidro da próxima ação, igual em todos os cartões. */
function Act({ row: { action }, tone = 'tinta', size = 'md', onOpenShift, className }: CardProps & { tone?: Tone; size?: 'md' | 'lg'; className?: string }) {
  if (action.openShift) return <Button data-acao tone={tone} size={size} onClick={onOpenShift} className={className}>{action.label}</Button>
  return <ButtonLink data-acao tone={tone} size={size} to={action.to} className={className}>{action.label}</ButtonLink>
}

/** Há quanto tempo, com a régua só quando a etapa tem um prazo costumeiro. */
function useIdle({ since, limit }: Pending) {
  const now = useNow()
  return since ? idleSince(since, now, limit ?? Infinity) : null
}
const ago = (text: string) => (text === 'agora' ? 'há instantes' : `há ${text}`)

const Title = ({ row, className }: { row: Pending; className: string }) => <Link data-link to={row.to} title={row.full} className={cx('modelo', className)}>{row.title}</Link>

/** O primeiro da fila, no palco. */
function Lead({ row, onOpenShift }: CardProps) {
  const phone = useMediaQuery('(max-width: 767px)')
  const idle = useIdle(row)
  return (
    <GlassCard data-item tint={0.5} className="mt-4 max-w-[600px] rounded-[30px] p-4 text-fundo sm:p-5">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[20px] leading-tight font-semibold sm:text-[22px]">{row.detail}</p>
          <p className="mt-1.5 text-[15px] text-[#c8d3e6] wrap-anywhere"><Title row={row} className="text-white underline decoration-white/35 underline-offset-4 hover:decoration-white" /></p>
          <p className="mt-0.5 line-clamp-2 text-[14px] text-[#c8d3e6]" title={row.full}>{row.note}</p>
        </div>
        {phone && <Product kind={row.good.kind} state={row.good.state} className="w-[112px] shrink-0" />}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Act row={row} tone="ouro" size="lg" onOpenShift={onOpenShift} />
        {idle && row.limit !== undefined && <IdlePopover idle={idle} order={row.kind === 'compra'} />}
        {idle && row.limit === undefined && <p className="nums text-[14px] text-[#c8d3e6]">Aberto {ago(idleText(idle))}</p>}
        {row.stock && <p className="nums text-[14px] text-[#c8d3e6]">{row.stock.free} livres, mínimo {row.stock.min}</p>}
      </div>
    </GlassCard>
  )
}

/** O número grande do canto: tempo parado ou, no estoque, livres e mínimo. */
function Measure({ row }: { row: Pending }) {
  const idle = useIdle(row)
  const [value, label] = row.stock ? [`${row.stock.free}/${row.stock.min}`, 'livres/mínimo'] : idle ? [idleText(idle), row.kind === 'caixa' ? 'aberto' : row.kind === 'compra' ? 'desde o pedido' : 'parado'] : ['Fechado', 'caixa']
  return (
    <div className="absolute top-3 left-3.5 z-10">
      <p className={cx('nums font-titulo text-[26px] leading-none font-bold', (idle?.over || row.stock?.free === 0) && 'text-[#ffb3aa]')}>{value}</p>
      <p className="mt-0.5 text-[12px] text-[#c8d3e6]">{label}</p>
      {idle && row.limit !== undefined && <IdleRuler idle={idle} className="mt-2 w-[72px]!" />}
    </div>
  )
}

/** O que pede ação: desenho no alto, motivo e botão embaixo. */
function BigCard({ row, onOpenShift, wide }: CardProps & { /** Poucos cartões na linha: desenho ao lado do texto. */ wide?: boolean }) {
  return (
    <article className={cx('cartao relative flex flex-col rounded-[28px] bg-superficie p-2 shadow-[0_1px_2px_rgb(20_33_58/0.08),0_10px_30px_-18px_rgb(20_33_58/0.45)] transition-[translate] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5', wide && 'xl:grid xl:grid-cols-[270px_minmax(0,1fr)]')}>
      <div data-theme="dark" className={cx('palco escuro relative h-[118px] overflow-hidden rounded-[21px]!', wide && 'xl:h-[152px]')}>
        <Measure row={row} />
        {row.trail && <PendingTrail trace={row.trail} className="absolute bottom-2.5 left-3.5 z-10" />}
        <Product kind={row.good.kind} state={row.good.state} className="absolute -right-5 -bottom-9 w-[212px] rotate-[4deg] transition-transform duration-300 [.cartao:hover_&]:rotate-0" />
      </div>
      <div className="flex flex-1 flex-col px-2.5 pt-2.5 pb-1.5">
        <Title row={row} className="line-clamp-1 text-[18px] leading-tight wrap-anywhere after:absolute after:inset-0 after:rounded-[28px] after:content-['']" />
        <p className="mt-0.5 line-clamp-1 text-[13px] text-tinta-2" title={row.full}>{row.note}</p>
        <p className="mt-1.5 mb-2.5 line-clamp-2 leading-snug font-medium">{row.detail}</p>
        <div className="relative z-10 mt-auto grid"><Act row={row} onOpenShift={onOpenShift} /></div>
      </div>
    </article>
  )
}

/** A etapa, com ícone e cor. */
function Phase({ row }: { row: Pending }) {
  const className = 'mt-1 text-[13px]!'
  if (row.trail?.type === 'garantia') return <WarrantyTag status={row.trail.status} className={className} />
  if (row.trail?.type === 'compra') return <PurchaseTag status={row.trail.status} className={className} />
  if (row.trail?.type === 'pedido') return <SaleTag status={row.trail.status} className={className} />
  if (row.kind === 'estoque') return <Status icon={TriangleAlert} tone="atencao" className={className}>{row.short}</Status>
  return <Status icon={row.kind === 'revisao' ? ClipboardCheck : WalletCards} tone={row.kind === 'revisao' ? 'atencao' : 'ok'} className={className}>{row.short}</Status>
}

/** Sem pressa: miniatura, etapa e ação na mesma linha. */
function SmallCard({ row, onOpenShift }: CardProps) {
  const now = useNow()
  const idle = useIdle(row)
  const fresh = row.kind === 'pedido' && row.since !== undefined && now.getTime() - Date.parse(row.since) < 86_400_000
  return (
    <article className="cartao claro relative grid grid-cols-[86px_minmax(0,1fr)] content-between items-center gap-x-3 gap-y-2.5 rounded-[24px] bg-superficie p-3 shadow-[0_1px_2px_rgb(20_33_58/0.08)] transition-shadow duration-200 hover:shadow-[0_10px_30px_-18px_rgb(20_33_58/0.5)]">
      <GoodArt kind={row.good.kind} state={row.good.state} className="w-[86px]" />
      <div className="min-w-0">
        <div className="flex items-center gap-2"><Title row={row} className="line-clamp-1 text-[16px] leading-tight wrap-anywhere after:absolute after:inset-0 after:rounded-[24px] after:content-['']" />{fresh && <GlassBadge className="shrink-0 bg-azul-luz! text-tinta!">Novo</GlassBadge>}</div>
        <p className="line-clamp-1 text-[13px] text-tinta-2" title={row.full}>{row.note}{idle && <>, <span className={cx('nums', idle.over && 'font-semibold text-perigo')}>{ago(idleText(idle))}</span></>}</p>
        <Phase row={row} />
      </div>
      <div className="relative z-10 col-span-full flex items-center justify-between gap-3 border-t border-linha pt-2.5">
        <p className="min-w-0 text-[13px] leading-snug text-tinta-2">{row.detail}</p>
        <Act row={row} onOpenShift={onOpenShift} className="shrink-0" />
      </div>
      <ArrowUpRight aria-hidden className="absolute top-3 right-3 size-4 text-tinta-2 opacity-0 transition-opacity [.cartao:hover_&]:opacity-100" />
    </article>
  )
}
