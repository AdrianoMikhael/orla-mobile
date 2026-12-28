import { CircleCheck, CircleSlash, Hourglass, PackageOpen, TriangleAlert, Undo2, Wrench, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { usePurchases, useUnits, useVariant } from '@/api/queries'
import type { InventoryRow, UnitStatus } from '@/api/types'
import { useMediaQuery, useNow, useUser } from '@/app/data-context'
import { Loading, Missing } from '@/app/Fallbacks'
import { Product } from '@/components/art/Product'
import { Back, Notice, Page, PurchaseTag, Status, type Tone } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { SelectField } from '@/components/ui/Field'
import { Panel } from '@/components/ui/Panel'
import { incomingOf } from '@/domain/incoming'
import { goodOf } from '@/domain/goods'
import { joinName, shortNumber, unitStatusLabel, units } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { can, stockLevel, toBuy } from '@/domain/rules'
import { formatFullDate, localDateOf } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'
import { useRouteDialog } from '@/lib/route-dialog'
import { VariantDialog, type StockAction } from './dialogs'
import { VariantMovements } from './Movements'
import { Legend, UnitBar } from './UnitBar'

export function VariantPage() {
  const { variantId = '' } = useParams()
  const found = useVariant(variantId)
  if (found.row) return <Sheet key={variantId} row={found.row} category={found.item?.product.category.name ?? ''} />
  if (!found.isPending && !found.error) return <Missing what="Esta variação" to="/app/estoque" label="Ir para o estoque" />
  return <Page title="Produto" back={<Back to="/app/estoque">Estoque</Back>}><Loading of={found} what="o produto" /></Page>
}

function Sheet({ row, category }: { row: InventoryRow; category: string }) {
  const { role } = useUser()
  const phone = useMediaQuery('(max-width: 767px)')
  const [dialog, setDialog] = useRouteDialog<StockAction>()
  const free = row.availableQuantity
  const level = stockLevel(row)
  const low = row.active && level !== 'em_ordem'
  const need = toBuy(row)
  const coming = incomingOf(usePurchases().data?.data, row.id, localDateOf(useNow()))
  const manage = can(role, 'estoque')
  const buys = can(role, 'comprar')
  const sells = row.active && free > 0
  const margin = row.costCents === undefined ? null : row.priceCents - row.costCents

  const main = sells
    ? <ButtonLink tone="ouro" size="lg" to={`/app/vendas/nova?produto=${row.id}`}>Vender</ButtonLink>
    : buys && row.active ? <ButtonLink tone="ouro" size="lg" to={`/app/compras?nova=${row.id}`}>Comprar</ButtonLink> : null
  const others = <>
    {buys && row.active && sells && <ButtonLink tone="noite" size="lg" to={`/app/compras?nova=${row.id}`}>Comprar</ButtonLink>}
    {manage && ([['ajustar', 'Ajustar'], ['contar', 'Contar'], ['baixa', 'Perda ou avaria'], ['editar', 'Editar']] as const).map(([key, label]) => <Button key={key} tone="noite" size="lg" onClick={() => setDialog(key)}>{label}</Button>)}
  </>
  const hasOthers = manage || (buys && sells)

  return (
    <>
      <Page
        title={joinName(row.product.name, row.name)} back={<Back to="/app/estoque">Estoque</Back>}
        art={<Product kind={goodOf(category, row.product.name)} state={!row.active ? 'neutro' : level === 'zerado' ? 'falta' : level === 'baixo' ? 'baixo' : 'ok'} className="w-full" />}
        lead={<>
          <p className="wrap-anywhere">{row.product.brand}, código {row.sku}, mínimo {row.minStock}</p>
          <p className="nums">Venda {formatCents(row.priceCents)}{row.costCents !== undefined && margin !== null && <>, custo {formatCents(row.costCents)}, margem {formatCents(margin)}{row.priceCents > 0 && ` (${Math.round((margin / row.priceCents) * 100)}%)`}</>}</p>
        </>}
        actions={(main || hasOthers) && <>
          {!phone && main}
          {others}
          {phone && main && <div className="barra-acao pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center bg-linear-to-t from-fundo via-fundo/80 to-transparent px-4 pt-8 pb-[calc(14px+env(safe-area-inset-bottom))] [&>*]:pointer-events-auto [&_a]:w-full">{main}</div>}
        </>}
      >
        {!row.active && <div className="mb-6"><Notice>Produto inativo: não aparece na venda.</Notice></div>}
        <div className="mb-6 flex flex-wrap items-center gap-x-12 gap-y-5 rounded-painel bg-superficie px-6 py-5">
          <dl className="nums flex gap-8 sm:gap-10">
            {([['Físico', row.onHandQuantity], ['Reservado', row.reservedQuantity], ['Livre', free]] as const).map(([label, n]) => <div key={label} className={cx(label === 'Livre' && low && 'text-perigo')}><dt className="text-[13px] text-tinta-2">{label}</dt><dd className="font-titulo text-[40px] leading-none font-bold">{n}</dd></div>)}
          </dl>
          <div className="space-y-2.5"><UnitBar physical={row.onHandQuantity} reserved={row.reservedQuantity} /><Legend /></div>
          {row.active && coming && <p className={cx('max-w-sm font-medium', coming.late && 'text-perigo')}>{units(coming.units)} {coming.late ? 'em compra atrasada' : 'a caminho'}. <Link to={`/app/compras/${coming.purchase.id}`} className="inline-flex min-h-11 items-center font-bold text-azul-texto underline underline-offset-3">Ver compra</Link></p>}
          {row.active && !coming && <p className="max-w-sm font-medium">{level === 'em_ordem' ? 'Em ordem.' : level === 'baixo' && need === 1 ? 'No mínimo.' : `Compre ${units(need)} para passar do mínimo.`}</p>}
        </div>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          {row.tracking === 'SERIALIZED' && <Units variantId={row.id} />}
          {buys && <PurchaseList variantId={row.id} />}
          {can(role, 'movimentos') && <VariantMovements variantId={row.id} />}
        </div>
        {phone && main && <div aria-hidden className="h-16" />}
      </Page>
      <VariantDialog action={dialog} row={row} category={category} onAction={setDialog} onClose={() => setDialog(null)} />
    </>
  )
}

const unitLook: Record<UnitStatus, [LucideIcon, Tone]> = { AVAILABLE: [CircleCheck, 'ok'], RESERVED: [Hourglass, 'atencao'], SOLD: [PackageOpen, 'neutro'], QUARANTINE: [TriangleAlert, 'atencao'], SERVICE: [Wrench, 'neutro'], LOST: [CircleSlash, 'perigo'], RETURNED_TO_SUPPLIER: [Undo2, 'neutro'] }
const statuses = Object.keys(unitLook) as UnitStatus[]
const PAGE = 20

function Units({ variantId }: { variantId: string }) {
  const query = useUnits(variantId)
  const { values, set } = useFilters({ situacao: 'todas' })
  const [limit, setLimit] = useState(PAGE)
  const only = oneOf(values.situacao, ['todas', ...statuses], 'todas')
  const all = [...(query.data?.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const list = all.filter((u) => only === 'todas' || u.status === only)
  return (
    <Panel title="Unidades">
      <Loading of={query} what="as unidades" />
      {query.data && <>
        {all.length > 0 && <SelectField label="Situação" className="mb-2 max-w-[260px]" value={only} onValue={(v) => { set('situacao', v); setLimit(PAGE) }} options={[{ value: 'todas', label: `Todas (${all.length})` }, ...statuses.filter((s) => all.some((u) => u.status === s)).map((s) => ({ value: s, label: `${unitStatusLabel[s]} (${all.filter((u) => u.status === s).length})` }))]} />}
        {!list.length && <p className="py-3 text-tinta-2">{query.data.more ? 'Nenhuma entre as unidades carregadas.' : all.length ? 'Nenhuma unidade nesta situação.' : 'Nenhuma unidade cadastrada.'}</p>}
        <ul>
          {list.slice(0, limit).map((u) => (
            <li key={u.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-linha py-3 last:border-b-0">
              <span className="nums font-medium">Final {u.identifierLastFour}</span>
              <span className="flex items-center gap-4"><Status icon={unitLook[u.status][0]} tone={unitLook[u.status][1]}>{unitStatusLabel[u.status]}</Status><time dateTime={u.createdAt} className="nums text-[13px] text-tinta-2">{formatFullDate(localDateOf(u.createdAt))}</time></span>
            </li>
          ))}
        </ul>
        {list.length > limit && <Button tone="texto" onClick={() => setLimit(limit + PAGE)}>Mostrar mais</Button>}
        {query.data.more && <p className="pt-2 text-[13px] text-tinta-2">Há mais unidades do que cabem nesta lista.</p>}
      </>}
    </Panel>
  )
}

function PurchaseList({ variantId }: { variantId: string }) {
  const query = usePurchases()
  const list = (query.data?.data ?? []).filter((p) => p.items.some((i) => i.variantId === variantId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return (
    <Panel title="Compras">
      <Loading of={query} what="as compras" />
      {query.data && !list.length && <p className="py-3 text-tinta-2">Nenhuma compra com este produto.</p>}
      <ul>
        {list.map((p) => {
          const lines = p.items.filter((i) => i.variantId === variantId)
          const ordered = lines.reduce((n, i) => n + i.orderedQuantity, 0)
          const received = lines.reduce((n, i) => n + i.receivedQuantity, 0)
          return (
            <li key={p.id} className="border-b border-linha py-2 last:border-b-0">
              <div className="flex flex-wrap items-center justify-between gap-x-4">
                <Link to={`/app/compras/${p.id}`} title={p.number} className="nums inline-flex min-h-11 items-center font-medium text-azul-texto underline underline-offset-3">{shortNumber(p.number)}</Link>
                <PurchaseTag status={p.status} />
              </div>
              <p className="text-[15px] text-tinta-2">{p.supplier.name}, {formatFullDate(localDateOf(p.createdAt))}. Pedido {ordered}, recebido {received}.</p>
            </li>
          )
        })}
      </ul>
      {query.data?.more && <p className="pt-2 text-[13px] text-tinta-2">Só as compras mais recentes aparecem aqui.</p>}
    </Panel>
  )
}
