import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { allPages, ApiError, call } from '@/api/client'
import { useCommands } from '@/api/commands'
import { useCategories, useUnits } from '@/api/queries'
import type { Category, InventoryRow, Product, Unit, UnitStatus, Variant } from '@/api/types'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Notice, noticeAction } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { DialogForm } from '@/components/ui/DialogForm'
import { CheckField, FieldError, MoneyField, NumberField, SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { goodOf } from '@/domain/goods'
import { count, joinName, slugOf, unitStatusLabel, units } from '@/domain/labels'
import { centsToInput, parseCents } from '@/domain/money'
import { formatFullDate, localDateOf } from '@/domain/time'
import { useFields, wholeNumber } from '@/lib/fields'
import { plain } from '@/lib/filters'
import { InvalidForm, useFormErrors } from '@/lib/form'
import { notify } from '@/lib/notify'
import { countDifference, parseCodes } from './codes'
import { changedText, judge, sameProduct, sameVariant, type Pending } from './safety'

const reasonProblem = (text: string) => { const n = text.trim().length; return (n < 5 || n > 300) && 'Escreva o motivo, de 5 a 300 letras.' }
const amountProblem = (cents: number | null) => (cents === null ? 'Informe o valor. Pode ser 0,00.' : cents > 100_000_000 && 'O máximo é R$ 1.000.000,00.')
const stockLine = (row: InventoryRow) => `Físico ${row.onHandQuantity}, reservado ${row.reservedQuantity}, livre ${row.availableQuantity}.`

// Produto novo

export const NewProductDialog = ({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (variantId: string) => void }) => (
  <Modal open={open} onClose={onClose} wide title="Novo produto" description="O produto e a primeira variação."><NewProductForm onSaved={onSaved} /></Modal>
)

const NEW_CATEGORY = 'nova'

function NewProductForm({ onSaved }: { onSaved: (variantId: string) => void }) {
  const { createCategory, createProduct, createVariant } = useCommands()
  const categories = useCategories()
  const state = useFormErrors()
  const { f, field, pick, set } = useFields({ name: '', brand: '', categoryId: '', categoryName: '', variantName: '', sku: '', priceCents: '', costCents: '', minStock: '1', tracking: 'QUANTITY', identifierKind: 'IMEI' }, state)
  const active = categories.data?.data.filter((c) => c.active) ?? []
  // Loja nova não tem categoria: o nome é pedido direto, sem uma lista vazia.
  const none = !!categories.data && !active.length
  const naming = none || f.categoryId === NEW_CATEGORY
  // Se só a variação falhar, repetir usa o produto já criado.
  const [made, setMade] = useState<Product | null>(null)
  // Ref: o aviso de fim é chamado por um fechamento anterior à gravação e precisa do id novo.
  const variantId = useRef('')
  const [saved, setSaved] = useState(false)

  // Relê a lista antes: repetir depois de uma falha usa a categoria já criada.
  async function makeCategory() {
    const name = f.categoryName.trim()
    const lookUp = async () => {
      const found = (await allPages<Category>('/store/catalog/categories')).data.find((c) => plain(c.name) === plain(name) || c.slug === slugOf(name))
      state.check({ categoryName: found && !found.active && 'Esta categoria existe, mas está inativa. Reative em Gestão, Catálogo.' })
      return found
    }
    const existing = await lookUp()
    if (existing) return existing.id
    try {
      return (await createCategory({ name, slug: slugOf(name) })).id
    } catch (error) {
      const other = error instanceof ApiError && error.code === 'CONFLICT' ? await lookUp() : undefined
      if (!other) throw error
      return other.id
    }
  }

  // Antes de criar, procura: uma tentativa sem resposta (mesmo com o painel já fechado) pode ter gravado.
  async function makeProduct() {
    const categoryId = naming ? await makeCategory() : f.categoryId
    // Daqui em diante ela está na lista: repetir já parte dela.
    if (naming) set('categoryId', categoryId)
    const input = { name: f.name.trim(), brand: f.brand.trim(), categoryId }
    const lookUp = async () => sameProduct((await allPages<Product>('/store/catalog/products', { search: input.name.slice(0, 100) })).data, input.name, input.brand)
    const existing = await lookUp()
    if (existing) return existing
    const slug = slugOf(input.name)
    try {
      return await createProduct({ ...input, slug })
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'CONFLICT') throw error
      // A tentativa sem resposta pode ter terminado só agora; senão, o endereço é de outro produto.
      return await lookUp() ?? await createProduct({ ...input, slug: `${slug.slice(0, 133)}-${crypto.randomUUID().slice(0, 6)}` })
    }
  }

  async function save() {
    const price = parseCents(f.priceCents)
    const cost = parseCents(f.costCents)
    const min = wholeNumber(f.minStock)
    state.check({
      name: !made && (f.name.trim().length < 2 || slugOf(f.name).length < 2) && 'Informe o nome do produto.',
      brand: !made && f.brand.trim().length < 2 && 'Informe a marca.',
      categoryId: !made && !naming && !f.categoryId && 'Escolha a categoria.',
      categoryName: !made && naming && (f.categoryName.trim().length < 2 || slugOf(f.categoryName).length < 2) && 'Informe a categoria, com 2 letras ou mais.',
      variantName: f.variantName.trim().length < 2 && 'Informe a variação, como cor e memória.',
      sku: f.sku.trim().length < 2 && 'Informe o código, com 2 letras ou mais.',
      priceCents: amountProblem(price),
      costCents: amountProblem(cost),
      minStock: Number.isNaN(min) && 'Use um número inteiro, zero ou mais.',
    })
    const product = made ?? await makeProduct()
    setMade(product)
    const base = { name: f.variantName.trim(), sku: f.sku.trim(), priceCents: price ?? 0, costCents: cost ?? 0, minStock: min }
    const taken = () => state.check({ sku: 'Este código já está em uso.' })
    const existing = sameVariant((await allPages<Variant>('/store/catalog/variants', { productId: product.id })).data, { ...base, tracking: f.tracking })
    if (existing === 'other') taken()
    else if (existing) variantId.current = existing.id
    else {
      try {
        const variant = await createVariant(product.id, f.tracking === 'SERIALIZED' ? { ...base, tracking: 'SERIALIZED', identifierKind: f.identifierKind === 'SERIAL' ? 'SERIAL' : 'IMEI' } : { ...base, tracking: 'QUANTITY' })
        variantId.current = variant.id
      } catch (error) {
        if (error instanceof ApiError && error.code === 'CONFLICT') taken()
        throw error
      }
    }
    setSaved(true)
    notify('Produto criado', 'Para pôr unidades, use Ajustar.')
  }

  return (
    <DialogForm state={state} save={save} action={{ label: made ? 'Criar variação' : 'Criar produto', pendingLabel: 'Criando', successLabel: 'Criado' }} onSaved={() => onSaved(variantId.current)}>
      <Loading of={categories} what="as categorias" />
      {made && !saved && <Notice>O produto {made.name} já foi criado. Falta só a variação; se fechar agora, ele fica sem ela.</Notice>}
      <fieldset disabled={!!made} className="grid min-w-0 items-start gap-x-3 gap-y-5 sm:grid-cols-2">
        <TextField label="Nome do produto" maxLength={180} {...field('name')} />
        <TextField label="Marca" maxLength={120} {...field('brand')} />
        {!none && <SelectField label="Categoria" className="sm:col-span-2" {...pick('categoryId')} options={[...active.map((c) => ({ value: c.id, label: c.name })), { value: NEW_CATEGORY, label: 'Criar nova categoria' }]} />}
        {naming && <TextField label={none ? 'Categoria' : 'Nome da nova categoria'} hint="Por exemplo, Celulares ou Acessórios." className="sm:col-span-2" maxLength={120} {...field('categoryName')} />}
      </fieldset>
      <div className="grid items-start gap-x-3 gap-y-5 sm:grid-cols-2">
        <TextField label="Variação" hint="Cor, memória ou tamanho." maxLength={180} {...field('variantName')} />
        <TextField label="Código (SKU)" maxLength={80} autoCapitalize="characters" {...field('sku')} />
        <MoneyField label="Preço de venda" {...field('priceCents')} />
        <MoneyField label="Custo" {...field('costCents')} />
        <NumberField label="Estoque mínimo" digits={4} {...field('minStock')} />
        <SelectField label="Controle" {...pick('tracking')} options={[{ value: 'QUANTITY', label: 'Por quantidade' }, { value: 'SERIALIZED', label: 'Por unidade, com código' }]} />
        {f.tracking === 'SERIALIZED' && <SelectField label="Código de cada unidade" {...pick('identifierKind')} options={[{ value: 'IMEI', label: 'IMEI' }, { value: 'SERIAL', label: 'Número de série' }]} />}
      </div>
    </DialogForm>
  )
}

// Ações de uma variação

export type StockAction = 'ajustar' | 'contar' | 'baixa' | 'editar'
const titles: Record<StockAction, string> = { ajustar: 'Ajustar estoque', contar: 'Contar estoque', baixa: 'Perda ou avaria', editar: 'Editar' }

export function VariantDialog({ action, row, category, onAction, onClose }: { action: StockAction | null; row: InventoryRow; category: string; onAction: (action: StockAction) => void; onClose: () => void }) {
  return (
    <Modal
      open={!!action} onClose={onClose} title={action ? titles[action] : ''} description={`${joinName(row.product.name, row.name)}, ${row.sku}`}
      art={<GoodArt kind={goodOf(category, row.product.name)} state="alvo" className="claro w-full" />}
    >
      {action === 'ajustar' && <AdjustForm row={row} />}
      {action === 'contar' && <CountForm live={row} onAction={onAction} />}
      {action === 'baixa' && <DisposeForm row={row} />}
      {action === 'editar' && <EditForm row={row} />}
    </Modal>
  )
}

/** Lista para marcar unidades, com busca pelo final do código. */
function UnitPicker({ list, partial, chosen, locked, label, error, onChange }: { list: Unit[]; /** Há unidades que não vieram. */ partial: boolean; chosen: string[]; /** Já vêm marcadas e não saem. */ locked?: (unit: Unit) => boolean; label: string; error?: string; onChange: (ids: string[]) => void }) {
  const [find, setFind] = useState('')
  const shown = list.filter((u) => u.identifierLastFour.toLowerCase().includes(find.trim().toLowerCase()))
  const open = list.filter((u) => !locked?.(u)).map((u) => u.id)
  const all = open.length > 0 && open.every((id) => chosen.includes(id))
  return (
    <div data-campo="unitIds" role="group" aria-label={label} className="min-w-0">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-4">
        <p className="text-sm font-medium">{label} <span className="nums text-tinta-2">({chosen.length} de {list.length})</span></p>
        {open.length > 1 && <button type="button" className="min-h-11 text-sm font-semibold text-azul-texto underline underline-offset-2" onClick={() => onChange(all ? chosen.filter((id) => !open.includes(id)) : [...new Set([...chosen, ...open])])}>{all ? 'Desmarcar todas' : 'Marcar todas'}</button>}
      </div>
      {list.length > 8 && <TextField label="Final do código" className="mb-2" value={find} onChange={(e) => setFind(e.target.value)} />}
      {partial && <p className="mb-2 text-[13px] text-tinta-2">A lista mostra só parte das unidades deste produto. A que você procura pode não estar aqui.</p>}
      {list.length === 0
        ? <p className="text-tinta-2">{partial ? 'Nenhuma entre as unidades carregadas.' : 'Nenhuma unidade para escolher.'}</p>
        : (
          <ul className="max-h-56 overflow-y-auto rounded-[20px] border border-linha px-3">
            {shown.map((u) => {
              const fixed = locked?.(u)
              return (
                <li key={u.id} className="border-b border-linha last:border-b-0">
                  <label className="flex min-h-12 items-center gap-3">
                    <input type="checkbox" className="size-5 shrink-0 accent-azul" disabled={fixed} checked={fixed || chosen.includes(u.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, u.id] : chosen.filter((id) => id !== u.id))} />
                    <span className="nums font-medium">Final {u.identifierLastFour}</span>
                    <span className="ml-auto text-right text-[13px] text-tinta-2">{unitStatusLabel[u.status]}, {formatFullDate(localDateOf(u.createdAt))}</span>
                  </label>
                </li>
              )
            })}
            {!shown.length && <li className="py-3 text-tinta-2">{partial ? 'Nenhum código carregado com esse final.' : 'Nenhum código com esse final.'}</li>}
          </ul>
        )}
      {error && <FieldError>{error}</FieldError>}
    </div>
  )
}

/** Unidades nos estados pedidos; avisa quando a lista vem cortada. */
function useUnitsIn(row: InventoryRow, statuses: UnitStatus[]) {
  const query = useUnits(row.id, row.tracking === 'SERIALIZED')
  return { query, more: query.data?.more ?? false, list: query.data?.data.filter((u) => statuses.includes(u.status)) ?? [] }
}

const pendingPlace = (id: string) => `orla-mobile-duvida:${id}`
function readPending(id: string): Pending | null {
  try { return JSON.parse(sessionStorage.getItem(pendingPlace(id)) ?? 'null') as Pending | null } catch { return null }
}
function writePending(id: string, value: Pending | null) {
  try {
    if (value) sessionStorage.setItem(pendingPlace(id), JSON.stringify(value))
    else sessionStorage.removeItem(pendingPlace(id))
  } catch { /* Sem armazenamento, vale enquanto o painel estiver aberto. */ }
}

/**
 * Ajuste, perda e avaria não têm chave no servidor: depois de uma resposta perdida, repetir pode somar
 * duas vezes. Relê o saldo e só libera sozinho se nada mudou.
 */
function useUnanswered(row: InventoryRow, onAccept: (fresh: InventoryRow) => void) {
  const [pending, setPending] = useState(() => readPending(row.id))
  const query = useQuery({
    queryKey: ['estoque', 'conferir', row.id, pending?.at], enabled: !!pending, staleTime: 0, gcTime: 0,
    queryFn: async () => {
      const found = (await call<{ data: InventoryRow[] }>('/admin/inventory', { query: { search: row.sku } })).data.find((v) => v.id === row.id)
      if (!found) throw new ApiError(0, 'NETWORK', 'Saldo não lido.')
      return found
    },
  })
  const fresh = query.isFetching || query.isError ? undefined : query.data
  const verdict = pending ? judge(pending, fresh) : 'same'
  const keep = (value: Pending | null) => { writePending(row.id, value); setPending(value) }

  async function guard(seen: InventoryRow, write: () => Promise<unknown>) {
    try {
      await write()
      keep(null)
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 0) throw error
      keep({ version: seen.stockVersion, onHand: seen.onHandQuantity, at: Date.now() })
      // O aviso abaixo explica; a mensagem geral de rede mandaria repetir.
      throw new InvalidForm()
    }
  }

  const notice = !pending ? null
    : query.isFetching ? <Notice>Sem resposta do servidor. Lendo o saldo.</Notice>
      : verdict === 'unread' ? <Notice tone="perigo" action={<button type="button" className={noticeAction} onClick={() => void query.refetch()}>Tentar ler o saldo</button>}>Sem resposta do servidor. Não dá para saber se gravou.</Notice>
        : verdict === 'same' ? <Notice>Sem resposta do servidor. O saldo não mudou; pode tentar de novo.</Notice>
          : <Notice tone="perigo" action={<button type="button" className={noticeAction} onClick={() => { if (fresh) onAccept(fresh); keep(null) }}>Conferi, quero repetir</button>}>{changedText(pending.onHand, fresh?.onHandQuantity ?? pending.onHand)}</Notice>
  return { guard, notice, blocked: verdict !== 'same' }
}

function AdjustForm({ row }: { row: InventoryRow }) {
  const { adjustStock } = useCommands()
  const state = useFormErrors()
  const [seen, setSeen] = useState(row)
  const [way, setWay] = useState<'entrada' | 'saida'>('entrada')
  const [chosen, setChosen] = useState<string[]>([])
  const { f, field } = useFields({ quantity: '', identifiers: '', reason: '' }, state)
  const serialized = seen.tracking === 'SERIALIZED'
  const out = way === 'saida'
  const { query, list, more } = useUnitsIn(seen, ['AVAILABLE'])
  const [kept, setKept] = useState<Unit[] | null>(null)
  const unanswered = useUnanswered(row, (fresh) => { setSeen(fresh); setChosen([]); setKept(null); state.clear() })
  const kind = seen.identifierKind === 'IMEI' ? 'IMEI' : 'número de série'
  const read = parseCodes(f.identifiers, seen.identifierKind)

  async function save() {
    const n = !serialized ? wholeNumber(f.quantity) : out ? chosen.length : read.codes.length
    state.check({
      quantity: !serialized && (!(n >= 1 && n <= 1000) ? 'Use de 1 a 1.000.' : out && n > seen.availableQuantity && `Só há ${units(seen.availableQuantity)} livres.`),
      identifiers: serialized && !out && read.problem,
      unitIds: serialized && out && !chosen.length && 'Escolha as unidades que saem.',
      reason: reasonProblem(f.reason),
    })
    setKept(list)
    await unanswered.guard(seen, () => adjustStock({ variantId: seen.id, quantity: out ? -n : n, reason: f.reason.trim(), ...(serialized && (out ? { unitIds: chosen } : { identifiers: read.codes })) }))
      .catch((error: unknown) => { setKept(null); throw error })
  }

  return (
    <DialogForm state={state} save={save} action={{ label: out ? 'Registrar saída' : 'Registrar entrada', pendingLabel: 'Ajustando', successLabel: 'Ajustado', disabled: unanswered.blocked }} notice={['Estoque ajustado', joinName(seen.product.name, seen.name)]}>
      <p className="nums text-tinta-2">{stockLine(seen)} Compra de fornecedor entra pelo recebimento da compra.</p>
      <ViewTabs label="Movimento" value={way} onChange={(v) => { setWay(v); state.clear() }} options={[{ value: 'entrada', label: 'Entrada' }, { value: 'saida', label: 'Saída' }]} />
      {!serialized && <NumberField label="Quantidade" digits={4} {...field('quantity')} />}
      {serialized && !out && <TextAreaField label={`Um ${kind} por linha`} hint={f.identifiers.trim() ? count(read.codes.length, 'código válido', 'códigos válidos') : 'Pode colar várias linhas.'} rows={4} spellCheck={false} {...field('identifiers')} />}
      {serialized && out && <>
        <Loading of={query} what="as unidades" />
        {query.data && <UnitPicker label="Unidades que saem" partial={more} list={kept ?? list} chosen={chosen} error={state.errors.unitIds} onChange={(ids) => { setChosen(ids); state.clear('unitIds') }} />}
        <p className="text-[13px] text-tinta-2">Elas ficam separadas e podem ser recuperadas depois.</p>
      </>}
      <TextField label="Motivo" maxLength={300} {...field('reason')} />
      {unanswered.notice}
    </DialogForm>
  )
}

function CountForm({ live, onAction }: { live: InventoryRow; onAction: (action: StockAction) => void }) {
  const { countStock } = useCommands()
  const client = useQueryClient()
  const state = useFormErrors()
  const [seen, setSeen] = useState(live)
  const [saved, setSaved] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const { f, field } = useFields({ countedQuantity: '', reason: '' }, state)
  const serialized = seen.tracking === 'SERIALIZED'
  const { query, list, more } = useUnitsIn(seen, ['AVAILABLE', 'RESERVED'])
  const [kept, setKept] = useState<Unit[] | null>(null)
  const shown = kept ?? list
  // Reservada não pode faltar na contagem: já vem marcada.
  const found = shown.filter((u) => u.status === 'RESERVED' || chosen.includes(u.id)).map((u) => u.id)
  const counted = serialized ? found.length : wholeNumber(f.countedQuantity)
  const difference = Number.isNaN(counted) || (serialized && !query.data) ? null : countDifference(seen.onHandQuantity, counted)

  async function save() {
    state.check({
      countedQuantity: !serialized && (Number.isNaN(counted) ? 'Digite quantas unidades você contou.' : counted < seen.reservedQuantity && `Há ${units(seen.reservedQuantity)} reservadas; a contagem não pode ser menor.`),
      unitIds: serialized && !query.data && 'Espere a lista de unidades carregar.',
      reason: reasonProblem(f.reason),
    })
    setKept(list)
    try {
      await countStock({ variantId: seen.id, countedQuantity: counted, expectedStockVersion: seen.stockVersion, reason: f.reason.trim(), ...(serialized && { unitIds: found }) })
      setSaved(true)
    } catch (error) {
      setKept(null)
      if (error instanceof ApiError && error.code === 'INVENTORY_COUNT_STALE') void client.invalidateQueries({ queryKey: ['estoque'] })
      throw error
    }
  }

  // A contagem serializada dá como perdida toda unidade sem marca: sem a lista inteira, não se conta.
  if (serialized && more) return (
    <div className="space-y-4">
      <p>Este produto tem unidades demais para contar aqui: a lista não vem inteira, e contar só uma parte daria o resto como perdido.</p>
      <p className="text-tinta-2">Para acertar uma diferença, registre a entrada ou a saída no ajuste, ou a perda das unidades.</p>
      <div className="flex flex-wrap gap-3">
        <Button tone="tinta" onClick={() => onAction('ajustar')}>Ir para o ajuste</Button>
        <Button onClick={() => onAction('baixa')}>Perda ou avaria</Button>
      </div>
    </div>
  )

  return (
    <DialogForm
      state={state} save={save} changed={!saved && live.stockVersion !== seen.stockVersion} sync={() => { setSeen(live); state.clear() }}
      action={{ label: 'Salvar contagem', pendingLabel: 'Salvando', successLabel: 'Contado' }} notice={['Contagem salva', joinName(seen.product.name, seen.name)]}
    >
      <p className="nums">No sistema: <strong>{units(seen.onHandQuantity)}</strong>{seen.reservedQuantity > 0 && `, sendo ${seen.reservedQuantity} reservadas`}.</p>
      {!serialized && <NumberField label="Unidades contadas" digits={4} {...field('countedQuantity')} />}
      {serialized && <>
        <Loading of={query} what="as unidades" />
        {query.data && <UnitPicker label="Unidades encontradas" partial={false} list={shown} chosen={found} locked={(u) => u.status === 'RESERVED'} error={state.errors.unitIds} onChange={(ids) => { setChosen(ids); state.clear('unitIds') }} />}
        <p className="text-[13px] text-tinta-2">As que ficarem sem marca serão dadas como perdidas.</p>
      </>}
      <p role="status" className="nums min-h-6 font-semibold">{difference?.text}</p>
      <TextField label="Motivo" maxLength={300} {...field('reason')} />
    </DialogForm>
  )
}

type DisposalKind = 'LOSS' | 'DAMAGE' | 'RECOVERY'
const disposal: Record<DisposalKind, { label: string; done: string; from: UnitStatus[]; pick: string }> = {
  LOSS: { label: 'Deslize para registrar a perda', done: 'Perda registrada', from: ['AVAILABLE'], pick: 'Unidades perdidas' },
  DAMAGE: { label: 'Deslize para registrar a avaria', done: 'Avaria registrada', from: ['AVAILABLE'], pick: 'Unidades avariadas' },
  RECOVERY: { label: 'Recuperar', done: 'Unidades recuperadas', from: ['QUARANTINE', 'LOST'], pick: 'Unidades que voltam' },
}

function DisposeForm({ row }: { row: InventoryRow }) {
  const { disposeStock } = useCommands()
  const state = useFormErrors()
  const [seen, setSeen] = useState(row)
  const serialized = seen.tracking === 'SERIALIZED'
  const [kind, setKind] = useState<DisposalKind>('LOSS')
  const [chosen, setChosen] = useState<string[]>([])
  const { f, field } = useFields({ quantity: '', reason: '' }, state)
  const { query, list, more } = useUnitsIn(seen, disposal[kind].from)
  const [kept, setKept] = useState<Unit[] | null>(null)
  const unanswered = useUnanswered(row, (fresh) => { setSeen(fresh); setChosen([]); setKept(null); state.clear() })
  const recovery = kind === 'RECOVERY'

  async function save() {
    const n = serialized ? chosen.length : wholeNumber(f.quantity)
    state.check({
      quantity: !serialized && (!(n >= 1 && n <= 1000) ? 'Use de 1 a 1.000.' : n > seen.availableQuantity && `Só há ${units(seen.availableQuantity)} livres.`),
      unitIds: serialized && !chosen.length && 'Escolha as unidades.',
      reason: reasonProblem(f.reason),
    })
    setKept(list)
    await unanswered.guard(seen, () => disposeStock({ variantId: seen.id, kind, quantity: n, reason: f.reason.trim(), ...(serialized && { unitIds: chosen }) }))
      .catch((error: unknown) => { setKept(null); throw error })
  }

  return (
    <DialogForm
      state={state} save={save} notice={[disposal[kind].done, joinName(seen.product.name, seen.name)]}
      action={{ label: disposal[kind].label, pendingLabel: 'Registrando', successLabel: 'Registrado', slide: !recovery, tone: recovery ? 'tinta' : 'perigo', disabled: unanswered.blocked }}
    >
      <p className="nums text-tinta-2">{stockLine(seen)}</p>
      <ViewTabs label="Tipo" value={kind} onChange={(v) => { setKind(v); setChosen([]); state.clear() }} options={[{ value: 'LOSS', label: 'Perda' }, { value: 'DAMAGE', label: 'Avaria' }, ...(serialized ? [{ value: 'RECOVERY' as const, label: 'Recuperação' }] : [])]} />
      {serialized
        ? <>
          <Loading of={query} what="as unidades" />
          {query.data && <UnitPicker label={disposal[kind].pick} partial={more} list={kept ?? list} chosen={chosen} error={state.errors.unitIds} onChange={(ids) => { setChosen(ids); state.clear('unitIds') }} />}
        </>
        : <NumberField label="Quantidade" digits={4} {...field('quantity')} />}
      <TextField label="Motivo" maxLength={300} {...field('reason')} />
      {unanswered.notice}
    </DialogForm>
  )
}

function EditForm({ row }: { row: InventoryRow }) {
  const { updateVariant } = useCommands()
  const state = useFormErrors()
  const [seen] = useState(row)
  const { f, field } = useFields({ name: seen.name, priceCents: centsToInput(seen.priceCents), costCents: seen.costCents === undefined ? '' : centsToInput(seen.costCents), minStock: String(seen.minStock) }, state)
  const [active, setActive] = useState(seen.active)

  async function save() {
    const price = parseCents(f.priceCents)
    const cost = parseCents(f.costCents)
    const min = wholeNumber(f.minStock)
    state.check({
      name: f.name.trim().length < 2 && 'Informe o nome da variação.',
      priceCents: amountProblem(price),
      costCents: amountProblem(cost),
      minStock: Number.isNaN(min) && 'Use um número inteiro, zero ou mais.',
    })
    const name = f.name.trim()
    // Só o que mudou vai ao servidor, para não desfazer o que outra pessoa gravou.
    await updateVariant(seen.id, {
      ...(name !== seen.name && { name }),
      ...(price !== seen.priceCents && { priceCents: price ?? 0 }),
      ...(cost !== seen.costCents && { costCents: cost ?? 0 }),
      ...(min !== seen.minStock && { minStock: min }),
      ...(active !== seen.active && { active }),
    })
  }

  return (
    <DialogForm state={state} save={save} action={{ label: 'Salvar', pendingLabel: 'Salvando', successLabel: 'Salvo' }} notice={['Alterações salvas', joinName(seen.product.name, seen.name)]}>
      <TextField label="Variação" maxLength={180} {...field('name')} />
      <div className="grid items-start gap-x-3 gap-y-5 sm:grid-cols-2">
        <MoneyField label="Preço de venda" {...field('priceCents')} />
        <MoneyField label="Custo" {...field('costCents')} />
        <NumberField label="Estoque mínimo" digits={4} {...field('minStock')} />
      </div>
      <CheckField label="Ativo" hint="Desmarcado, não aparece na venda." checked={active} onValue={setActive} />
    </DialogForm>
  )
}
