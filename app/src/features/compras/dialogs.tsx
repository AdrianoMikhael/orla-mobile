import { useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { ApiError } from '@/api/client'
import { useCommands, useIntentKey } from '@/api/commands'
import { useUnits } from '@/api/queries'
import type { Purchase } from '@/api/types'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Notice, noticeAction } from '@/components/ui/Bits'
import { DialogForm } from '@/components/ui/DialogForm'
import { FieldError, NumberField, TextAreaField, TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { count, shortNumber, unitStatusLabel, units } from '@/domain/labels'
import { formatFullDate, localDateOf } from '@/domain/time'
import { useFormErrors } from '@/lib/form'
import { parseCodes } from '../estoque/codes'
import { completes, missingOf, missingUnits, receivedTotal, receiveBody, receiveProblems, returnableOf, returnBody, returnedTotal, returnProblems, type ReceiveRow, type ReturnRow } from './purchase'
import { useGoods, type Good } from './useGoods'

export type PurchaseAction = 'receber' | 'devolver' | 'cancelar'
const titles: Record<PurchaseAction, string> = { receber: 'Receber', devolver: 'Devolver ao fornecedor', cancelar: 'Cancelar compra' }

export function PurchaseDialog({ action, purchase, onClose }: { action: PurchaseAction | null; purchase: Purchase; onClose: () => void }) {
  return (
    <Modal
      open={!!action} onClose={onClose} wide={action !== 'cancelar'} title={action ? titles[action] : ''} description={`${purchase.supplier.name}, ${shortNumber(purchase.number)}`}
      art={<GoodArt kind="caixa" state="alvo" className="claro w-full" />}
    >
      {action === 'receber' && <WithGoods>{(goods) => <Restartable>{(restart) => <ReceiveForm purchase={purchase} goods={goods} restart={restart} />}</Restartable>}</WithGoods>}
      {action === 'devolver' && <WithGoods>{(goods) => <Restartable>{(restart) => <ReturnForm purchase={purchase} goods={goods} restart={restart} />}</Restartable>}</WithGoods>}
      {action === 'cancelar' && <CancelForm purchase={purchase} />}
    </Modal>
  )
}

function WithGoods({ children }: { children: (goods: Map<string, Good>) => ReactNode }) {
  const { goods, reads, ready } = useGoods()
  return ready ? children(goods) : <Loading of={reads} what="os produtos" />
}

/** Recomeça o formulário com os dados atuais. */
function Restartable({ children }: { children: (restart: () => void) => ReactNode }) {
  const [round, setRound] = useState(0)
  return <div key={round}>{children(() => setRound(round + 1))}</div>
}

/**
 * A chave nasce da compra e do que já foi movimentado: fechar, reabrir ou recarregar depois de uma
 * resposta perdida repete a mesma operação. Se o total mudou, avisa antes de mandar outra.
 */
function useOperation(intent: string, purchase: Purchase, total: (p: Purchase) => number) {
  const client = useQueryClient()
  const [start] = useState(() => total(purchase))
  const [saved, setSaved] = useState(false)
  const once = useIntentKey(`${intent}:${purchase.id}:${start}`)
  const now = total(purchase)
  return {
    start, now, moved: !saved && now !== start,
    async run(write: (key: string) => Promise<unknown>) {
      try {
        await once(write)
        setSaved(true)
      } catch (error) {
        if (error instanceof ApiError && error.code === 'IDEMPOTENCY_CONFLICT') void client.invalidateQueries({ queryKey: ['compras'] })
        throw error
      }
    },
  }
}

const Moved = ({ what, from, to, restart }: { what: string; from: number; to: number; restart?: () => void }) => (
  <Notice tone="perigo" action={restart && <button type="button" className={noticeAction} onClick={restart}>Conferi, continuar</button>}>
    {`A quantidade ${what} mudou de ${from} para ${to}. A gravação pode já ter valido. Confira antes de repetir.`}
  </Notice>
)

/** Sem saber se o produto tem código por unidade, não se manda nada dele. */
const Unknown = () => <p className="text-[15px] text-perigo">Este produto não está no catálogo carregado. Recarregue a tela antes de movimentar.</p>

function ReceiveForm({ purchase, goods, restart }: { purchase: Purchase; goods: Map<string, Good>; restart: () => void }) {
  const { receivePurchase } = useCommands()
  const operation = useOperation('recebimento', purchase, receivedTotal)
  const state = useFormErrors()
  // O formulário começa com o que falta e não muda se a tela reler: repetir manda o mesmo pedido.
  const [rows, setRows] = useState<ReceiveRow[]>(() => purchase.items.filter((l) => missingOf(l) > 0).map((l) => {
    const good = goods.get(l.variantId)
    return { variantId: l.variantId, missing: missingOf(l), kind: good?.tracking === 'SERIALIZED' ? good.identifierKind : null, quantity: good ? String(missingOf(l)) : '', codes: '' }
  }))
  const full = completes(rows)
  const set = (at: string, patch: Partial<ReceiveRow>, field: string) => { setRows((all) => all.map((r) => (r.variantId === at ? { ...r, ...patch } : r))); state.clear(field); state.clear('items') }

  async function save() {
    state.check(receiveProblems(rows))
    await operation.run((key) => receivePurchase(purchase.id, receiveBody(rows), key))
  }

  return (
    <DialogForm
      // Com o total mudado, o aviso próprio vale mais que o "tente de novo" da rede.
      state={operation.moved ? { ...state, general: null } : state} save={save} notice={[full ? 'Compra recebida' : 'Recebimento salvo', 'O estoque foi atualizado.']}
      action={{ label: full ? 'Receber tudo' : 'Receber parte', pendingLabel: 'Recebendo', successLabel: 'Recebido', sweep: full, disabled: operation.moved }}
    >
      <p className="text-tinta-2">Confira o que chegou. O que não chegou continua em aberto.</p>
      <div data-campo="items" className="space-y-3">
        {rows.map((r) => {
          const read = r.kind ? parseCodes(r.codes, r.kind) : null
          const name = goods.get(r.variantId)?.name ?? 'Produto'
          return (
            <div key={r.variantId} role="group" aria-label={name} className="rounded-[22px] border border-linha p-3">
              <p className="mb-2 font-semibold wrap-anywhere">{name}<span className="nums block text-[13px] font-normal text-tinta-2">{r.missing === 1 ? 'Falta' : 'Faltam'} {units(r.missing)}</span></p>
              {!goods.has(r.variantId) ? <Unknown /> : <NumberField label="Chegaram" digits={5} className="max-w-[180px]" name={`q-${r.variantId}`} value={r.quantity} error={state.errors[`q-${r.variantId}`]} onChange={(e) => set(r.variantId, { quantity: e.target.value }, `q-${r.variantId}`)} />}
              {r.kind && (
                <TextAreaField
                  className="mt-3" label={`Um ${r.kind === 'IMEI' ? 'IMEI' : 'número de série'} por linha`} rows={4} spellCheck={false} name={`s-${r.variantId}`} value={r.codes} error={state.errors[`s-${r.variantId}`]}
                  hint={r.codes.trim() ? count(read?.codes.length ?? 0, 'código válido', 'códigos válidos') : 'Pode colar várias linhas.'}
                  onChange={(e) => set(r.variantId, { codes: e.target.value }, `s-${r.variantId}`)}
                />
              )}
            </div>
          )
        })}
        {state.errors.items && <FieldError>{state.errors.items}</FieldError>}
      </div>
      {operation.moved && <Moved what="recebida" from={operation.start} to={operation.now} restart={purchase.items.some((l) => missingOf(l) > 0) ? restart : undefined} />}
    </DialogForm>
  )
}

function ReturnForm({ purchase, goods, restart }: { purchase: Purchase; goods: Map<string, Good>; restart: () => void }) {
  const { returnPurchase } = useCommands()
  const operation = useOperation('devolucao', purchase, returnedTotal)
  const state = useFormErrors()
  const [rows, setRows] = useState<ReturnRow[]>(() => purchase.items.filter((l) => returnableOf(l) > 0).map((l) => {
    const good = goods.get(l.variantId)
    return { variantId: l.variantId, returnable: returnableOf(l), free: good?.free ?? 0, serialized: good?.tracking === 'SERIALIZED', quantity: '', unitIds: [] }
  }))
  const [reason, setReason] = useState('')
  const set = (at: string, patch: Partial<ReturnRow>) => { setRows((all) => all.map((r) => (r.variantId === at ? { ...r, ...patch } : r))); state.clear(`q-${at}`); state.clear('items') }

  async function save() {
    state.check(returnProblems(rows, reason))
    await operation.run((key) => returnPurchase(purchase.id, returnBody(rows, reason), key))
  }

  return (
    <DialogForm state={operation.moved ? { ...state, general: null } : state} save={save} notice={['Devolução registrada', 'O estoque foi atualizado.']} action={{ label: 'Deslize para devolver', pendingLabel: 'Devolvendo', successLabel: 'Devolvido', slide: true, tone: 'perigo', disabled: operation.moved }}>
      <p>O que você devolver sai do estoque e não volta a ser esperado nesta compra.</p>
      <div data-campo="items" className="space-y-3">
        {rows.map((r) => {
          const name = goods.get(r.variantId)?.name ?? 'Produto'
          return (
            <div key={r.variantId} role="group" aria-label={name} className="rounded-[22px] border border-linha p-3">
              <p className="mb-2 font-semibold wrap-anywhere">{name}<span className="nums block text-[13px] font-normal text-tinta-2">Até {units(r.returnable)} desta compra</span></p>
              {!goods.has(r.variantId) ? <Unknown />
                : r.serialized
                ? <Units row={r} since={purchase.createdAt} error={state.errors[`q-${r.variantId}`]} onChange={(unitIds) => set(r.variantId, { unitIds })} />
                : <NumberField label="Quantidade a devolver" digits={5} className="max-w-[220px]" name={`q-${r.variantId}`} value={r.quantity} error={state.errors[`q-${r.variantId}`]} onChange={(e) => set(r.variantId, { quantity: e.target.value })} />}
            </div>
          )
        })}
        {state.errors.items && <FieldError>{state.errors.items}</FieldError>}
      </div>
      <TextField label="Motivo" maxLength={300} name="reason" value={reason} error={state.errors.reason} onChange={(e) => { setReason(e.target.value); state.clear('reason') }} />
      {operation.moved && <Moved what="devolvida" from={operation.start} to={operation.now} restart={purchase.items.some((l) => returnableOf(l) > 0) ? restart : undefined} />}
    </DialogForm>
  )
}

/** O servidor não diz de qual compra é cada unidade: saem da lista as anteriores ao pedido, e ele confere o resto. */
function Units({ row, since, error, onChange }: { row: ReturnRow; since: string; error?: string; onChange: (ids: string[]) => void }) {
  const query = useUnits(row.variantId)
  // A lista é a do momento em que abriu: gravar muda as situações na hora.
  const [kept, setKept] = useState(query.data)
  if (!kept && query.data) setKept(query.data)
  const list = (kept?.data ?? []).filter((u) => (u.status === 'AVAILABLE' || u.status === 'QUARANTINE') && u.createdAt >= since).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return (
    <div data-campo={`q-${row.variantId}`}>
      <Loading of={query} what="as unidades" />
      {kept && !list.length && <p className="text-tinta-2">{kept.more ? 'Nenhuma entre as unidades carregadas. Há unidades que não vieram.' : 'Nenhuma unidade livre desta compra.'}</p>}
      {list.length > 0 && <>
        <p className="mb-1 text-[13px] text-tinta-2">Marque pelo final do código. {row.unitIds.length} marcadas.</p>
        <ul className="max-h-52 overflow-y-auto rounded-[20px] border border-linha px-3">
          {list.map((u) => (
            <li key={u.id} className="border-b border-linha last:border-b-0">
              <label className="flex min-h-12 items-center gap-3">
                <input type="checkbox" className="size-5 shrink-0 accent-azul" checked={row.unitIds.includes(u.id)} onChange={(e) => onChange(e.target.checked ? [...row.unitIds, u.id] : row.unitIds.filter((id) => id !== u.id))} />
                <span className="nums font-medium">Final {u.identifierLastFour}</span>
                <span className="ml-auto text-right text-[13px] text-tinta-2">{unitStatusLabel[u.status]}, {formatFullDate(localDateOf(u.createdAt))}</span>
              </label>
            </li>
          ))}
        </ul>
      </>}
      {kept?.more && <p className="pt-1 text-[13px] text-tinta-2">Há mais unidades do que cabem nesta lista.</p>}
      {error && <FieldError>{error}</FieldError>}
    </div>
  )
}

function CancelForm({ purchase }: { purchase: Purchase }) {
  const { cancelPurchase } = useCommands()
  const state = useFormErrors()
  const [missing] = useState(() => missingUnits(purchase))
  return (
    <DialogForm state={state} save={() => cancelPurchase(purchase.id)} notice={['Compra cancelada']} dismiss="Manter compra" action={{ label: 'Deslize para cancelar', pendingLabel: 'Cancelando', successLabel: 'Cancelada', slide: true, tone: 'perigo' }}>
      <p>{missing === 1 ? 'A unidade pedida deixa' : `As ${missing} unidades pedidas deixam`} de ser esperadas. O estoque não muda, e não dá para reabrir.</p>
    </DialogForm>
  )
}
