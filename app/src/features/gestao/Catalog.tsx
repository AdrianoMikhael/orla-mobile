import { PackagePlus, Plus, TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useCategories, useProducts, useSuppliers, useVariants } from '@/api/queries'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Empty, Status } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { goodOf } from '@/domain/goods'
import { count } from '@/domain/labels'
import { oneOf, plain, useFilters } from '@/lib/filters'
import { useRouteDialog } from '@/lib/route-dialog'
import { CatalogDialog, type CatalogTarget } from './catalog-dialogs'

const views = ['produtos', 'categorias', 'fornecedores'] as const
const PAGE = 30

export function Catalog() {
  const { values, set } = useFilters({ ver: 'produtos' })
  const view = oneOf(values.ver, views, 'produtos')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [dialog, setDialog] = useRouteDialog<CatalogTarget>()
  const categories = useCategories()
  const products = useProducts()
  const variants = useVariants()
  const suppliers = useSuppliers()

  const match = (...texts: string[]) => plain(texts.join(' ')).includes(plain(search))
  const byName = <T extends { name: string; active: boolean }>(list: T[] = []) => [...list].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'pt-BR'))
  const categoryName = new Map(categories.data?.data.map((c) => [c.id, c.name]))
  const variantsOf = Map.groupBy(variants.data?.data ?? [], (v) => v.productId)
  // Com a lista cortada não dá para afirmar que falta variação.
  const known = variants.data && !variants.data.more
  const bare = (id: string) => known && !variantsOf.has(id)

  const reads = view === 'produtos' ? [products, categories, variants] : view === 'categorias' ? [categories] : [suppliers]
  const ready = reads.every((q) => q.data)
  const rows: ReactNode[] = view === 'produtos'
    // Sem variação vem primeiro: é o que pede atenção.
    ? byName(products.data?.data).sort((a, b) => Number(bare(b.id)) - Number(bare(a.id))).filter((p) => match(p.name, p.brand, categoryName.get(p.categoryId) ?? '', ...(variantsOf.get(p.id)?.map((v) => v.sku) ?? []))).map((p) => (
      <Line key={p.id} name={p.name} active={p.active} art={<GoodArt kind={goodOf(categoryName.get(p.categoryId) ?? '', p.name)} state={bare(p.id) ? 'baixo' : p.active ? 'ok' : 'neutro'} className="w-full" />}
        detail={<>{p.brand}, {categoryName.get(p.categoryId) ?? 'sem categoria'}{known && variantsOf.has(p.id) && `, ${count(variantsOf.get(p.id)?.length ?? 0, 'variação', 'variações')}`}</>}
        warning={bare(p.id) && 'Sem variação: não dá para vender nem contar.'}
      >
        {bare(p.id) && <Button tone="tinta" aria-label={`Criar variação de ${p.name}`} onClick={() => setDialog({ key: 'variacao', item: p })}>Criar variação</Button>}
        <Button aria-label={`Editar ${p.name}`} onClick={() => setDialog({ key: 'produto', item: p })}>Editar</Button>
      </Line>
    ))
    : view === 'categorias'
      ? byName(categories.data?.data).filter((c) => match(c.name)).map((c) => (
        <Line key={c.id} name={c.name} active={c.active}><Button aria-label={`Editar ${c.name}`} onClick={() => setDialog({ key: 'categoria', item: c })}>Editar</Button></Line>
      ))
      : byName(suppliers.data?.data).filter((s) => match(s.name)).map((s) => (
        <Line key={s.id} name={s.name} active={s.active}><Button aria-label={`Editar ${s.name}`} onClick={() => setDialog({ key: 'fornecedor', item: s })}>Editar</Button></Line>
      ))

  return (
    <>
      <ViewTabs className="mb-4" label="O que cadastrar" value={view} onChange={(v) => { set('ver', v); setSearch(''); setLimit(PAGE) }} options={[{ value: 'produtos', label: 'Produtos' }, { value: 'categorias', label: 'Categorias' }, { value: 'fornecedores', label: 'Fornecedores' }]} />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <TextField label="Buscar" type="search" placeholder={view === 'produtos' ? 'Nome, marca ou código' : 'Nome'} className="w-full sm:max-w-[360px]" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE) }} />
        {view === 'produtos' && <ButtonLink tone="tinta" size="lg" to="/app/estoque" icon={<PackagePlus aria-hidden />}>Novo produto no Estoque</ButtonLink>}
        {view === 'categorias' && <Button tone="tinta" size="lg" icon={<Plus aria-hidden />} onClick={() => setDialog({ key: 'categoria' })}>Nova categoria</Button>}
        {view === 'fornecedores' && <Button tone="tinta" size="lg" icon={<Plus aria-hidden />} onClick={() => setDialog({ key: 'fornecedor' })}>Novo fornecedor</Button>}
      </div>
      <Loading of={reads} what="o catálogo" />
      {ready && (rows.length
        ? <ul className="rounded-painel bg-superficie px-4 py-1 sm:px-5">{rows.slice(0, limit)}</ul>
        : <Empty title={search ? 'Nada encontrado' : 'Nada cadastrado'}>{search ? 'Tente outro nome.' : undefined}</Empty>)}
      {ready && rows.length > limit && <Button className="mt-4" onClick={() => setLimit(limit + PAGE)}>Mostrar mais</Button>}
      {ready && reads.some((q) => q.data?.more) && <p className="mt-3 text-[13px] text-tinta-2">Há mais cadastros do que os mostrados aqui.</p>}
      <CatalogDialog target={dialog} onClose={() => setDialog(null)} />
    </>
  )
}

function Line({ name, active, art, detail, warning, children }: { name: string; active: boolean; art?: ReactNode; detail?: ReactNode; warning?: ReactNode; children: ReactNode }) {
  return (
    <li className="claro flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-linha py-3 last:border-b-0">
      {art && <span aria-hidden className="w-16 shrink-0">{art}</span>}
      <div className="min-w-0 flex-1 basis-40">
        <p className="leading-tight font-bold wrap-anywhere">{name}</p>
        {detail && <p className="text-[13px] wrap-anywhere text-tinta-2">{detail}</p>}
        {!active && <p className="text-[13px] font-semibold text-tinta-2">Inativo</p>}
        {warning && <Status icon={TriangleAlert} tone="atencao">{warning}</Status>}
      </div>
      <div className="ml-auto flex flex-wrap justify-end gap-2">{children}</div>
    </li>
  )
}
