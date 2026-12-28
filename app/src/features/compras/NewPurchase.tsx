import { Plus, X } from 'lucide-react'
import { useRef, useState, type KeyboardEvent } from 'react'
import { useCommands, useIntentKey } from '@/api/commands'
import { useSuppliers } from '@/api/queries'
import type { Supplier } from '@/api/types'
import { useNow } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { Button } from '@/components/ui/Button'
import { DialogForm } from '@/components/ui/DialogForm'
import { FieldError, MoneyField, NumberField, SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { centsToInput, formatCents } from '@/domain/money'
import { localDateOf } from '@/domain/time'
import { plain } from '@/lib/filters'
import { useFormErrors } from '@/lib/form'
import { toUserError } from '@/lib/user-error'
import { buyBody, buyProblems, draftLines, MAX_LINES, totalCents, type DraftLine } from './purchase'
import { useGoods, type Good } from './useGoods'

interface Props { open: boolean; /** Produto que já entra na compra. */ variantId: string; onClose: () => void; onSaved: (purchaseId: string) => void }

export function NewPurchaseDialog({ open, variantId, onClose, onSaved }: Props) {
  return (
    <Modal open={open} onClose={onClose} wide title="Nova compra" description="O pedido ao fornecedor. O estoque só muda ao receber.">
      <Body variantId={variantId} onSaved={onSaved} />
    </Modal>
  )
}

function Body({ variantId, onSaved }: Pick<Props, 'variantId' | 'onSaved'>) {
  const { goods, reads, ready } = useGoods()
  const suppliers = useSuppliers()
  if (!ready || !suppliers.data) return <Loading of={[...reads, suppliers]} what="os produtos" />
  return <Form goods={goods} suppliers={suppliers.data.data} variantId={variantId} onSaved={onSaved} />
}

const lineOf = (good: Good, quantity: number): DraftLine => ({ variantId: good.id, quantity: String(quantity), cost: good.costCents === undefined ? '' : centsToInput(good.costCents) })

function Form({ goods, suppliers, variantId, onSaved }: { goods: Map<string, Good>; suppliers: Supplier[] } & Pick<Props, 'variantId' | 'onSaved'>) {
  const { buy } = useCommands()
  const once = useIntentKey('compra')
  const state = useFormErrors()
  const today = localDateOf(useNow())
  const active = suppliers.filter((s) => s.active).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const [draft, setDraft] = useState(() => {
    const asked = goods.get(variantId)
    return { supplierId: active.length === 1 ? active[0].id : '', expected: '', notes: '', lines: asked?.active ? [lineOf(asked, Math.max(1, asked.need))] : ([] as DraftLine[]) }
  })
  const [adding, setAdding] = useState(false)
  const id = useRef('')
  const change = (patch: Partial<typeof draft>, field: string) => { setDraft((d) => ({ ...d, ...patch })); state.clear(field) }
  const setLine = (at: string, patch: Partial<DraftLine>, field: string) => change({ lines: draft.lines.map((l) => (l.variantId === at ? { ...l, ...patch } : l)) }, field)

  async function save() {
    state.check(buyProblems(draft, today))
    const purchase = await once((key) => buy(buyBody(draft), key))
    id.current = purchase.id
  }

  return (
    <DialogForm state={state} save={save} action={{ label: 'Registrar compra', pendingLabel: 'Registrando', successLabel: 'Registrada' }} notice={['Compra registrada', 'Receba quando a mercadoria chegar.']} onSaved={() => onSaved(id.current)}>
      <div className="space-y-2">
        {active.length > 0
          ? <SelectField label="Fornecedor" name="supplierId" value={draft.supplierId} error={state.errors.supplierId} onValue={(v) => change({ supplierId: v }, 'supplierId')} options={active.map((s) => ({ value: s.id, label: s.name }))} />
          : <p data-campo="supplierId">Nenhum fornecedor ativo. {state.errors.supplierId && <FieldError>{state.errors.supplierId}</FieldError>}</p>}
        {adding || !active.length
          ? <NewSupplier onCreated={(supplier) => { change({ supplierId: supplier.id }, 'supplierId'); setAdding(false) }} />
          : <Button tone="texto" icon={<Plus aria-hidden />} onClick={() => setAdding(true)}>Novo fornecedor</Button>}
      </div>
      <TextField label="Previsão de chegada" optional type="date" name="expected" min={today} value={draft.expected} error={state.errors.expected} onChange={(e) => change({ expected: e.target.value }, 'expected')} />

      <div role="group" aria-label="Produtos" data-campo="items" className="min-w-0 space-y-3">
        {draft.lines.map((line) => {
          const good = goods.get(line.variantId)
          if (!good) return null
          return (
            <div key={line.variantId} className="rounded-[22px] border border-linha p-3">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="min-w-0 font-semibold wrap-anywhere">{good.name}<span className="block text-[13px] font-normal text-tinta-2">{good.sku}, {good.free} {good.free === 1 ? 'livre' : 'livres'}</span></p>
                <button type="button" aria-label={`Tirar ${good.name}`} onClick={() => change({ lines: draft.lines.filter((l) => l !== line) }, 'items')} className="grid size-11 shrink-0 place-items-center rounded-full text-tinta-2 hover:bg-sulco hover:text-tinta"><X aria-hidden className="size-5" /></button>
              </div>
              <div className="grid grid-cols-2 items-start gap-3">
                <NumberField label="Quantidade" digits={5} name={`q-${line.variantId}`} value={line.quantity} error={state.errors[`q-${line.variantId}`]} onChange={(e) => setLine(line.variantId, { quantity: e.target.value }, `q-${line.variantId}`)} />
                <MoneyField label="Custo de cada" name={`c-${line.variantId}`} value={line.cost} error={state.errors[`c-${line.variantId}`]} onChange={(e) => setLine(line.variantId, { cost: e.target.value }, `c-${line.variantId}`)} />
              </div>
            </div>
          )
        })}
        {draft.lines.length < MAX_LINES && <Search goods={[...goods.values()].filter((g) => g.active && !draft.lines.some((l) => l.variantId === g.id))} onPick={(good) => change({ lines: [...draft.lines, lineOf(good, Math.max(1, good.need))] }, 'items')} />}
        {state.errors.items && <FieldError>{state.errors.items}</FieldError>}
      </div>
      <TextAreaField label="Observação" optional name="notes" maxLength={2000} rows={2} value={draft.notes} error={state.errors.notes} onChange={(e) => change({ notes: e.target.value }, 'notes')} />
      <p role="status" className="flex items-baseline justify-between gap-4 border-t border-linha pt-3"><span className="text-tinta-2">Total</span><strong className="nums font-titulo text-[28px] leading-none">{formatCents(totalCents(draftLines(draft.lines)))}</strong></p>
    </DialogForm>
  )
}

const SHOWN = 6

function Search({ goods, onPick }: { goods: Good[]; onPick: (good: Good) => void }) {
  const [text, setText] = useState('')
  const wanted = plain(text)
  const found = wanted ? goods.filter((g) => plain(`${g.name} ${g.sku}`).includes(wanted)).sort((a, b) => b.need - a.need || a.name.localeCompare(b.name, 'pt-BR')) : []
  const pick = (good: Good) => { onPick(good); setText('') }
  // Enter aqui escolhe o primeiro, em vez de registrar a compra.
  const onKey = (e: KeyboardEvent) => { if (e.key !== 'Enter') return; e.preventDefault(); if (found[0]) pick(found[0]) }
  return (
    <div>
      <TextField label="Adicionar produto" type="search" placeholder="Nome ou código" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
      {wanted && (
        <ul aria-label="Produtos encontrados" className="mt-2 rounded-[20px] border border-linha px-3">
          {found.slice(0, SHOWN).map((g) => (
            <li key={g.id} className="border-b border-linha last:border-b-0">
              <button type="button" onClick={() => pick(g)} className="flex min-h-12 w-full items-center justify-between gap-3 py-1.5 text-left">
                <span className="min-w-0 font-medium wrap-anywhere">{g.name}<span className="block text-[13px] font-normal text-tinta-2">{g.sku}</span></span>
                <Plus aria-hidden className="size-5 shrink-0 text-azul-texto" />
              </button>
            </li>
          ))}
          {!found.length && <li className="py-3 text-tinta-2">Nenhum produto ativo com esse nome ou código.</li>}
          {found.length > SHOWN && <li className="py-2 text-[13px] text-tinta-2">Há mais. Digite um pouco mais.</li>}
        </ul>
      )}
    </div>
  )
}

/** Cadastro curto, sem sair da compra. Fica dentro do formulário, por isso não é outro `form`. */
function NewSupplier({ onCreated }: { onCreated: (supplier: Supplier) => void }) {
  const { createSupplier } = useCommands()
  const [f, setF] = useState({ name: '', phone: '', email: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function add() {
    if (busy) return
    const name = f.name.trim()
    const phone = f.phone.trim()
    const email = f.email.trim()
    if (name.length < 2) return setError('Informe o nome do fornecedor.')
    if (phone && !/^[+()\d\s-]{8,30}$/.test(phone)) return setError('Telefone com 8 a 30 números.')
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError('Confira o e-mail.')
    setBusy(true)
    setError('')
    try {
      onCreated(await createSupplier({ name, ...((phone || email) && { contact: { ...(phone && { phone }), ...(email && { email }) } }) }))
    } catch (e) {
      setError(toUserError(e).message)
      setBusy(false)
    }
  }
  const field = (key: keyof typeof f) => ({ value: f[key], onChange: (e: { target: { value: string } }) => { setF((all) => ({ ...all, [key]: e.target.value })); setError('') }, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void add() } } })
  return (
    <div role="group" aria-label="Novo fornecedor" className="space-y-3 rounded-[22px] bg-fundo p-3">
      <TextField label="Nome do fornecedor" maxLength={120} {...field('name')} />
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <TextField label="Telefone" optional type="tel" maxLength={30} {...field('phone')} />
        <TextField label="E-mail" optional type="email" maxLength={254} {...field('email')} />
      </div>
      {error && <FieldError>{error}</FieldError>}
      <Button tone="tinta" disabled={busy} onClick={() => void add()}>{busy ? 'Salvando' : 'Salvar fornecedor'}</Button>
    </div>
  )
}
