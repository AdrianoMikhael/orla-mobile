import { ArrowDownUp, Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useInventory, useItems, usePurchases } from '@/api/queries'
import type { InventoryRow } from '@/api/types'
import { useNow, useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Empty, Notice, Page } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { SelectField, TextField } from '@/components/ui/Field'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { incomingOf, type Incoming } from '@/domain/incoming'
import { goodOf } from '@/domain/goods'
import { joinName, units } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { can, stockLevel, toBuy } from '@/domain/rules'
import { localDateOf } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'
import { useRouteDialog } from '@/lib/route-dialog'
import { NewProductDialog } from './dialogs'
import { Legend, UnitBar } from './UnitBar'

const views = ['todos', 'repor', 'ordem'] as const

export function Stock() {
  const { role } = useUser()
  const navigate = useNavigate()
  const [creating, setCreating] = useRouteDialog<true>()
  const { values, set } = useFilters({ ver: 'todos', categoria: 'todas', busca: '' })
  // O que está sendo digitado vale só enquanto a URL for a mesma em que começou.
  const [typed, setTyped] = useState<{ base: string; text: string } | null>(null)
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined)
  const search = typed?.base === values.busca ? typed.text : values.busca
  const type = (text: string) => {
    setTyped({ base: values.busca, text })
    clearTimeout(wait.current)
    wait.current = setTimeout(() => set('busca', text), 300)
  }

  const inventory = useInventory(values.busca.trim())
  const items = useItems()
  const purchases = usePurchases()
  const today = localDateOf(useNow())
  const manager = can(role, 'comprar')
  const view = oneOf(values.ver, views, 'todos')

  const categoryOf = new Map(items.data?.data.map((i) => [i.id, i.product.category]))
  const categories = [...new Map(items.data?.data.map((i) => [i.product.category.slug, i.product.category.name])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
  const rows = (inventory.data ?? []).filter((v) => values.categoria === 'todas' || categoryOf.get(v.id)?.slug === values.categoria)
  const byName = (a: InventoryRow, b: InventoryRow) => joinName(a.product.name, a.name).localeCompare(joinName(b.product.name, b.name), 'pt-BR')
  const active = rows.filter((v) => v.active)
  const low = active.filter((v) => stockLevel(v) !== 'em_ordem').sort((a, b) => a.availableQuantity - b.availableQuantity || byName(a, b))
  const fine = active.filter((v) => stockLevel(v) === 'em_ordem').sort(byName)
  const lists = { todos: [...low, ...fine, ...rows.filter((v) => !v.active).sort(byName)], repor: low, ordem: fine }
  const shown = lists[view]
  const tab = (value: (typeof views)[number], label: string) => ({ value, label: <>{label} <span className="nums font-normal">{lists[value].length}</span></> })
  const ready = inventory.data && items.data
  const lead = low[0]

  return (
    <Page
      title="Estoque" art={<GoodArt kind={lead ? goodOf(categoryOf.get(lead.id)?.name ?? '', lead.product.name) : 'celular'} state={lead ? (lead.availableQuantity <= 0 ? 'falta' : 'baixo') : 'ok'} className="w-full" />}
      lead={!ready ? 'O que há na loja e o que precisa repor.' : low.length ? `${low.length} ${low.length === 1 ? 'precisa' : 'precisam'} de reposição.` : inventory.complete ? 'Nada para repor agora.' : 'Nada para repor entre os produtos desta lista.'}
      actions={manager && <><ButtonLink tone="ouro" size="lg" to="/app/compras">Compras</ButtonLink><Button tone="noite" size="lg" icon={<Plus aria-hidden />} onClick={() => setCreating(true)}>Novo produto</Button><ButtonLink tone="noite" size="lg" icon={<ArrowDownUp aria-hidden />} to="/app/estoque/movimentos">Entradas e saídas</ButtonLink></>}
    >
      <div className="mb-4 grid items-end gap-3 sm:grid-cols-[minmax(0,360px)_minmax(0,240px)]">
        <TextField label="Buscar" type="search" placeholder="Nome ou código" value={search} onChange={(e) => type(e.target.value)} />
        <SelectField label="Categoria" value={values.categoria} onValue={(v) => set('categoria', v)} options={[{ value: 'todas', label: 'Todas' }, ...categories.map(([value, label]) => ({ value, label }))]} />
      </div>
      <Loading of={[inventory, items]} what="o estoque" />
      {ready && <>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <ViewTabs label="Situação" value={view} onChange={(v) => set('ver', v)} options={[tab('todos', 'Todos'), tab('repor', 'Repor'), tab('ordem', 'Em ordem')]} />
          <Legend />
        </div>
        {!inventory.complete && <div className="mb-5"><Notice tone="azul">Há mais produtos do que cabem aqui. Busque pelo nome ou código para achar os outros.</Notice></div>}
        {shown.length > 0
          ? <ul aria-busy={inventory.isPlaceholderData} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{shown.map((v) => <Card key={v.id} row={v} category={categoryOf.get(v.id)?.name ?? ''} manager={manager} coming={incomingOf(purchases.data?.data, v.id, today)} />)}</ul>
          : <Empty title={search || values.categoria !== 'todas' ? 'Nada encontrado' : view === 'repor' ? 'Nada para repor' : view === 'ordem' ? 'Nenhum produto em ordem' : 'Nenhum produto cadastrado'}>{search || values.categoria !== 'todas' ? 'Tente outro nome, código ou categoria.' : undefined}</Empty>}
      </>}
      {manager && <NewProductDialog open={!!creating} onClose={() => setCreating(null)} onSaved={(id) => void navigate(`/app/estoque/${id}`)} />}
    </Page>
  )
}

function Card({ row, category, manager, coming }: { row: InventoryRow; category: string; manager: boolean; coming: Incoming | null }) {
  const free = row.availableQuantity
  const level = stockLevel(row)
  const low = row.active && level !== 'em_ordem'
  const name = joinName(row.product.name, row.name)
  const need = toBuy(row)
  return (
    <li className="cartao claro relative flex min-w-0 flex-col rounded-[28px] bg-superficie p-2 shadow-[0_1px_2px_rgb(20_33_58/0.08)] transition-shadow duration-200 hover:shadow-[0_14px_34px_-20px_rgb(20_33_58/0.55)]">
      <div className="relative grid h-[132px] place-items-center rounded-[21px] bg-fundo">
        <GoodArt kind={goodOf(category, row.product.name)} state={!row.active ? 'neutro' : level === 'zerado' ? 'falta' : level === 'baixo' ? 'baixo' : 'ok'} className="h-[112px] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] [.cartao:hover_&]:-translate-y-1" />
        <p className={cx('nums absolute top-3 left-4 font-titulo text-[30px] leading-none font-bold', low && 'text-perigo')}>{free}<span className="block pt-0.5 font-sans text-[12px] font-medium">{free === 1 ? 'livre' : 'livres'}</span></p>
      </div>
      <div className="flex flex-1 flex-col px-2.5 pt-3 pb-1.5">
        <Link to={`/app/estoque/${row.id}`} className="modelo text-[17px] leading-tight wrap-anywhere after:absolute after:inset-0 after:rounded-[28px] after:content-['']">{name}</Link>
        <p className="mt-0.5 text-[13px] wrap-anywhere text-tinta-2">{row.sku}, mínimo {row.minStock}</p>
        <div className="my-2.5"><UnitBar physical={row.onHandQuantity} reserved={row.reservedQuantity} /></div>
        <p className="nums font-semibold">{formatCents(row.priceCents)}</p>
        <p className="mb-3 text-[14px] leading-snug">
          {!row.active ? <span className="text-tinta-2">Inativo: não aparece na venda</span>
            : coming ? <strong className={cx('font-semibold', coming.late && 'text-perigo')}>{units(coming.units)} {coming.late ? 'em compra atrasada' : 'a caminho'}</strong>
            : need > 0 ? <strong className="font-semibold">{level === 'zerado' || need > 1 ? `Compre ${units(need)}` : 'No mínimo'}</strong>
              : <span className="text-tinta-2">Em ordem</span>}
        </p>
        <div className="relative z-10 mt-auto grid empty:hidden">
          {row.active && (low && coming
            ? <ButtonLink tone="tinta" to={`/app/compras/${coming.purchase.id}`} aria-label={`Ver compra de ${name}`}>Ver compra</ButtonLink>
            : manager
            ? <ButtonLink tone={low ? 'tinta' : 'papel'} to={`/app/compras?nova=${row.id}`} aria-label={`Comprar ${name}`}>Comprar</ButtonLink>
            : free > 0 && <ButtonLink to={`/app/vendas/nova?produto=${row.id}`} aria-label={`Vender ${name}`}>Vender</ButtonLink>)}
        </div>
      </div>
    </li>
  )
}
