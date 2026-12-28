import { ChevronRight, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useSale, useSales, useWarranties } from '@/api/queries'
import type { Sale, Warranty } from '@/api/types'
import { useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Empty, Page, Stamp, WarrantyTag } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { count, joinName, shortNumber } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { isWarrantyOpen } from '@/domain/rules'
import { formatDateTime } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'
import { useRouteDialog } from '@/lib/route-dialog'
import { useWarrantyItem, WarrantyTrail } from './warranty'

/** Cada nome de produto custa uma leitura de venda, e o servidor limita as chamadas por minuto. */
const NAMED = 12

export function Warranties() {
  const { role } = useUser()
  const list = useWarranties()
  const { values, set } = useFilters({ ver: 'abertas' })
  const view = oneOf(values.ver, ['abertas', 'aguardando', 'analise', 'encerradas'] as const, 'abertas')
  const [picking, setPicking] = useRouteDialog<true>()
  const [named, setNamed] = useState(NAMED)
  const all = list.data?.data ?? []
  const open = all.filter((w) => isWarrantyOpen(w.status))
  const lists = { abertas: open, aguardando: open.filter((w) => w.status === 'AWAITING_RECEIPT'), analise: open.filter((w) => w.status === 'IN_REVIEW'), encerradas: all.filter((w) => !isWarrantyOpen(w.status)) }
  const rows = lists[view]
  const requested = open.filter((w) => w.status === 'REQUESTED').length
  const tab = (value: keyof typeof lists, label: string) => ({ value, label: <>{label} {list.data && <span className="nums font-normal">{lists[value].length}</span>}</> })
  return (
    <Page
      title="Pós-venda"
      lead={<>
        {list.data && <p className="nums font-semibold text-white">{count(open.length, 'garantia aberta', 'garantias abertas')}{requested > 0 && `, ${count(requested, 'pedido novo', 'pedidos novos')}`}</p>}
        <p>{role === 'STAFF' ? 'Você vê só as garantias das suas vendas.' : 'Da mais nova para a mais antiga.'}</p>
      </>}
      actions={<Button tone="ouro" size="lg" icon={<ShieldCheck aria-hidden />} onClick={() => setPicking(true)}>Abrir garantia</Button>}
      art={<GoodArt kind="celular" state="alvo" className="w-full" />}
    >
      <ViewTabs className="mb-5" label="Situação" value={view} onChange={(v) => { set('ver', v); setNamed(NAMED) }} options={[tab('abertas', 'Abertas'), tab('aguardando', 'Aguardando'), tab('analise', 'Em análise'), tab('encerradas', 'Encerradas')]} />
      <Loading of={list} what="as garantias" />
      {list.data && !rows.length && (all.length
        ? <Empty title="Nada aqui" action={view !== 'abertas' && <Button onClick={() => set('ver', 'abertas')}>Ver abertas</Button>} />
        : <Empty title="Nenhuma garantia" action={<ButtonLink tone="tinta" to="/app/vendas">Ver as vendas</ButtonLink>}>A garantia é aberta a partir de uma venda entregue.</Empty>)}
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{rows.map((w, i) => <Card key={w.id} warranty={w} ask={i < named} />)}</ul>
      {rows.length > named && <Button className="mt-4" onClick={() => setNamed(named + NAMED)}>Mostrar mais</Button>}
      {list.data?.more && <p className="mt-3 text-[13px] text-tinta-2">A lista está incompleta: há garantias demais para mostrar de uma vez.</p>}
      <Modal open={picking === true} onClose={() => setPicking(null)} title="Abrir garantia" description="Escolha a venda entregue. Depois toque em Abrir garantia no item.">
        <Recent />
      </Modal>
    </Page>
  )
}

function Card({ warranty, ask }: { warranty: Warranty; ask: boolean }) {
  const { name, kind, line, sale } = useWarrantyItem(warranty, ask)
  return (
    <li className="cartao claro relative grid grid-cols-[86px_minmax(0,1fr)] content-between items-center gap-x-3 gap-y-3 rounded-[28px] bg-superficie p-4 shadow-[0_1px_2px_rgb(20_33_58/0.08)] transition-shadow duration-200 hover:shadow-[0_10px_30px_-18px_rgb(20_33_58/0.5)]">
      <GoodArt kind={kind} className="w-[86px]" />
      <div className="min-w-0">
        <Link to={`/app/pos-venda/${warranty.id}`} className="modelo line-clamp-2 text-[16px] leading-tight wrap-anywhere after:absolute after:inset-0 after:rounded-[28px] after:content-['']">{name}</Link>
        {sale.data && <p className="nums text-[13px] text-tinta-2">{shortNumber(sale.data.number)}{line?.unit && `, final ${line.unit.identifierLastFour}`}</p>}
        <p className="line-clamp-2 text-[13px] text-tinta-2 wrap-anywhere">{warranty.reason}</p>
      </div>
      <div className="col-span-full flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-linha pt-3">
        <WarrantyTag status={warranty.status} />
        <WarrantyTrail status={warranty.status} />
        <p className="w-full text-[13px] text-tinta-2">{warranty.closedAt ? 'Encerrada em' : 'Pedida em'} <Stamp at={warranty.closedAt ?? warranty.createdAt} /></p>
      </div>
    </li>
  )
}

/** As vendas entregues mais novas. Só as primeiras, para não passar do limite de chamadas. */
function Recent() {
  const sales = useSales({ status: 'DELIVERED' }, 10)
  const rows = sales.data?.pages[0]?.data ?? []
  return (
    <div>
      <Loading of={sales} what="as vendas" />
      {sales.data && !rows.length && <p className="text-tinta-2">Nenhuma venda entregue.</p>}
      <ul>{rows.map((sale) => <Choice key={sale.id} sale={sale} />)}</ul>
      <ButtonLink tone="texto" className="mt-2" to="/app/vendas">Procurar em todas as vendas</ButtonLink>
    </div>
  )
}

function Choice({ sale }: { sale: Sale }) {
  const items = useSale(sale.id).data?.items
  return (
    <li className="border-b border-linha last:border-b-0">
      <Link to={`/app/vendas/${sale.id}`} className="flex min-h-16 items-center gap-3 rounded-[18px] px-2 py-2 hover:bg-fundo/70">
        <span className="min-w-0 flex-1">
          <span className="line-clamp-1 font-semibold wrap-anywhere">{items ? items.map((l) => joinName(l.productName, l.variantName)).join(', ') : shortNumber(sale.number)}</span>
          <span className="nums block text-[13px] text-tinta-2" title={sale.number}>{shortNumber(sale.number)}, {formatDateTime(sale.createdAt)}</span>
        </span>
        <span className="nums font-bold whitespace-nowrap">{formatCents(sale.totalCents)}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-tinta-2" />
      </Link>
    </li>
  )
}
