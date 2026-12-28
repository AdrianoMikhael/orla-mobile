import { Plus } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { usePurchases } from '@/api/queries'
import type { Purchase } from '@/api/types'
import { useNow } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Back, Due, Empty, Notice, Page, PurchaseTag } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { count, shortNumber, units } from '@/domain/labels'
import { formatCents, sum } from '@/domain/money'
import { localDateOf, type LocalDate } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'
import { NewPurchaseDialog } from './NewPurchase'
import { isLate, missingOf, missingUnits, sortPurchases, tabOf, totalCents, type Tab } from './purchase'
import { PurchaseTrail } from './trail'
import { useGoods } from './useGoods'

const tabs: { value: Tab; label: string; empty: string }[] = [
  { value: 'abertas', label: 'Abertas', empty: 'Nenhuma compra em aberto' },
  { value: 'recebidas', label: 'Recebidas', empty: 'Nenhuma compra recebida' },
  { value: 'canceladas', label: 'Canceladas', empty: 'Nenhuma compra cancelada' },
]

export function Purchases() {
  const query = usePurchases()
  const { goods } = useGoods()
  const today = localDateOf(useNow())
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { values, set } = useFilters({ ver: 'abertas' })
  const view = oneOf(values.ver, tabs.map((t) => t.value), 'abertas')
  const all = query.data?.data ?? []
  const open = all.filter((p) => tabOf(p.status) === 'abertas')
  const late = open.filter((p) => isLate(p, today)).length
  const pending = sum(open.map(missingUnits))
  const shown = sortPurchases(all, view, today)
  const nova = params.get('nova')
  const openNew = (value: string | null) => setParams((current) => {
    const next = new URLSearchParams(current)
    if (value === null) next.delete('nova')
    else next.set('nova', value)
    return next
  }, { replace: true, preventScrollReset: true })
  const create = <Button tone="ouro" size="lg" icon={<Plus aria-hidden />} onClick={() => openNew('')}>Nova compra</Button>
  const first = shown[0]?.items[0]

  return (
    <Page
      title="Compras" back={<Back to="/app/estoque">Estoque</Back>}
      art={<GoodArt kind={(first && goods.get(first.variantId)?.kind) || 'caixa'} state={late ? 'baixo' : 'ok'} className="w-full" />}
      lead={!query.data ? 'O que foi pedido aos fornecedores.' : !open.length ? 'Nada a receber agora.'
        : <p className="nums">{count(open.length, 'compra aberta', 'compras abertas')}, {units(pending)} a receber.{late > 0 && ` ${count(late, 'atrasada', 'atrasadas')}.`}</p>}
      actions={create}
    >
      <Loading of={query} what="as compras" />
      {query.data && <>
        <ViewTabs
          label="Situação" className="mb-5" value={view} onChange={(v) => set('ver', v)}
          options={tabs.map((t) => ({ value: t.value, label: <>{t.label} <span className="nums font-normal">{all.filter((p) => tabOf(p.status) === t.value).length}</span></> }))}
        />
        {query.data.more && <div className="mb-5"><Notice tone="azul">Só as compras mais recentes aparecem aqui.</Notice></div>}
        {shown.length > 0
          ? <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{shown.map((p) => <li key={p.id} className="grid"><Card purchase={p} today={today} kind={goods.get((p.items.find((l) => missingOf(l) > 0) ?? p.items[0])?.variantId ?? '')?.kind ?? 'caixa'} /></li>)}</ul>
          : <Empty title={tabs.find((t) => t.value === view)?.empty ?? ''} action={view === 'abertas' && <Button tone="tinta" onClick={() => openNew('')}>Nova compra</Button>}>{view === 'abertas' ? 'Quando pedir a um fornecedor, registre aqui.' : undefined}</Empty>}
      </>}
      <NewPurchaseDialog open={nova !== null} variantId={nova ?? ''} onClose={() => openNew(null)} onSaved={(id) => void navigate(`/app/compras/${id}`, { replace: true })} />
    </Page>
  )
}

function Card({ purchase: p, today, kind }: { purchase: Purchase; today: LocalDate; kind: Parameters<typeof GoodArt>[0]['kind'] }) {
  const open = tabOf(p.status) === 'abertas'
  const late = isLate(p, today)
  const missing = missingUnits(p)
  const receive = p.status === 'ORDERED' || p.status === 'PARTIALLY_RECEIVED'
  return (
    <article className="cartao claro relative grid grid-cols-[86px_minmax(0,1fr)] content-between items-center gap-x-3 gap-y-2.5 rounded-[24px] bg-superficie p-3 shadow-[0_1px_2px_rgb(20_33_58/0.08)] transition-shadow duration-200 hover:shadow-[0_10px_30px_-18px_rgb(20_33_58/0.5)]">
      <GoodArt kind={kind} state={p.status === 'CANCELLED' ? 'neutro' : late ? 'baixo' : 'ok'} className="w-[86px]" />
      <div className="min-w-0">
        <Link to={`/app/compras/${p.id}`} className="modelo line-clamp-1 text-[16px] leading-tight wrap-anywhere after:absolute after:inset-0 after:rounded-[24px] after:content-['']">{p.supplier.name}</Link>
        <p className="nums text-[13px] text-tinta-2"><span title={p.number}>{shortNumber(p.number)}</span>, {count(p.items.length, 'item', 'itens')}</p>
        <p className="nums mt-1 text-[13px] font-semibold">{!open ? <PurchaseTag status={p.status} /> : `${missing === 1 ? 'Falta' : 'Faltam'} ${units(missing)}`}</p>
        {open && <p className="text-[13px] text-tinta-2">{p.expectedAt ? <>{!late && 'Previsão: '}<Due date={localDateOf(p.expectedAt)} today={today} /></> : 'Sem previsão'}</p>}
      </div>
      <PurchaseTrail status={p.status} className="col-span-full" />
      <div className="relative z-10 col-span-full flex items-center justify-between gap-3 border-t border-linha pt-2.5">
        <p className="nums font-semibold">{formatCents(totalCents(p.items))}</p>
        <ButtonLink tone={receive ? 'tinta' : 'papel'} to={`/app/compras/${p.id}`} aria-label={`${receive ? 'Receber' : 'Ver'} compra ${shortNumber(p.number)} de ${p.supplier.name}`}>{receive ? 'Receber' : 'Ver'}</ButtonLink>
      </div>
    </article>
  )
}
