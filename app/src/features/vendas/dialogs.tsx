import { Minus, Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { useCommands, useIntentKey } from '@/api/commands'
import { useMyShift, useRefunds, useSale } from '@/api/queries'
import type { Disposition, NewReturn, SaleDetail, SaleLine } from '@/api/types'
import { Loading } from '@/app/Fallbacks'
import { Notice } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { DialogForm } from '@/components/ui/DialogForm'
import { CheckField, TextAreaField, TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { refundedShare } from '@/domain/discount'
import { joinName, methodLabel, units } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { referenceProblem } from '@/domain/rules'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'

export const lineName = (line: SaleLine): string => joinName(line.productName, line.variantName)

export const WarrantyDialog = ({ sale, line, onClose, onSaved }: { sale: SaleDetail; line: SaleLine | undefined; onClose: () => void; onSaved: (warrantyId: string) => void }) => (
  <Modal open={Boolean(line)} onClose={onClose} title="Abrir garantia" description={line && `${lineName(line)}${line.unit ? `, final ${line.unit.identifierLastFour}` : ''}`}>
    {line && <WarrantyBody sale={sale} line={line} onSaved={onSaved} />}
  </Modal>
)

function WarrantyBody({ sale, line, onSaved }: { sale: SaleDetail; line: SaleLine; onSaved: (warrantyId: string) => void }) {
  const { openWarranty } = useCommands()
  const state = useFormErrors()
  const { f, field } = useFields({ reason: '' }, state)
  const created = useRef('')
  async function save() {
    const reason = f.reason.trim()
    state.check({ reason: (reason.length < 5 || reason.length > 500) && 'Conte o problema com 5 a 500 letras.' })
    created.current = (await openWarranty({ orderId: sale.id, orderItemId: line.id, reason })).id
  }
  return (
    <DialogForm state={state} save={save} action={{ label: 'Abrir garantia', pendingLabel: 'Abrindo', successLabel: 'Garantia aberta' }} onSaved={() => onSaved(created.current)}>
      <TextAreaField label="O que o cliente relatou" hint="Não anote senha nem documento." rows={4} maxLength={500} {...field('reason')} />
    </DialogForm>
  )
}

export const refundedCents = (refunds: readonly { amountCents: number }[] | undefined): number => (refunds ?? []).reduce((sum, r) => sum + r.amountCents, 0)

export const ReturnDialog = ({ sale, open, onClose, onOpenShift }: { sale: SaleDetail; open: boolean; onClose: () => void; onOpenShift: () => void }) => (
  <Modal wide open={open} onClose={onClose} title="Devolver" description="Escolha o que voltou.">
    <ReturnBody sale={sale} onOpenShift={onOpenShift} />
  </Modal>
)

interface Choice { quantity: number; disposition: Disposition }

function ReturnBody({ sale, onOpenShift }: { sale: SaleDetail; onOpenShift: () => void }) {
  const { returnSale } = useCommands()
  const refunds = useRefunds(sale)
  const already = refundedCents(refunds.data)
  // O total devolvido quando o diálogo abriu identifica esta devolução: repetir sem resposta usa a mesma chave.
  // O que já tinha voltado também fica parado aí: é a conta de quanto falta devolver.
  const [start, setStart] = useState<{ already: number; returned: Record<string, number> } | null>(null)
  const query = useSale(sale.id)
  const ready = refunds.data && !refunds.isFetching && !query.isFetching
  // Venda e financeiro são lidos à parte: só servem quando contam a mesma história.
  const agree = refundedShare(sale, sale.items.reduce((sum, l) => sum + l.unitPriceCents * l.returnedQuantity, 0)) === already
  if (start === null && ready && agree) setStart({ already, returned: Object.fromEntries(sale.items.map((l) => [l.id, l.returnedQuantity])) })
  const once = useIntentKey(`devolucao:${sale.id}:${start?.already ?? null}`)
  const shift = useMyShift()
  const state = useFormErrors()
  const { f, field } = useFields({ reason: '', reference: '' }, state)
  const [picked, setPicked] = useState<Record<string, Choice>>({})
  const [refunded, setRefunded] = useState(false)
  const [sent, setSent] = useState<number | null>(null)
  const method = sale.payment?.counterMethod ?? 'CASH'
  const items = sale.items.flatMap((line) => (picked[line.id]?.quantity ? [{ orderItemId: line.id, ...picked[line.id] }] : []))
  // Com desconto, volta a parte do que foi pago, como o servidor calcula. Depois de gravar, o valor fica parado.
  const back = sale.items.reduce((sum, line) => sum + line.unitPriceCents * ((start?.returned[line.id] ?? 0) + (picked[line.id]?.quantity ?? 0)), 0)
  const amount = sent ?? (items.length && start ? refundedShare(sale, back) - start.already : 0)
  const choose = (id: string, next: Partial<Choice>) => {
    setPicked((all) => ({ ...all, [id]: { ...(all[id] ?? { quantity: 0, disposition: 'RESTOCK' }), ...next } }))
    setRefunded(false)
    state.clear('items')
  }

  if (start === null && ready && !agree) return <Notice action={<Button onClick={() => { void refunds.refetch(); void query.refetch() }}>Ler de novo</Button>}>Esta venda acabou de mudar em outro aparelho.</Notice>
  if (start === null) return <Loading of={{ isPending: true, error: refunds.error, refetch: refunds.refetch }} what="o que já voltou" />
  if (!shift.data) {
    return shift.data === null
      ? <Notice action={<Button tone="tinta" onClick={onOpenShift}>Abrir caixa</Button>}>A devolução sai do seu caixa, e ele está fechado.</Notice>
      : <Loading of={shift} what="o caixa" />
  }

  async function save() {
    const reason = f.reason.trim()
    state.check({
      items: !items.length && 'Escolha ao menos um item.',
      reason: (reason.length < 5 || reason.length > 300) && 'Escreva o motivo com 5 a 300 letras.',
      reference: method !== 'CASH' && f.reference.trim() !== '' && referenceProblem(f.reference),
      refunded: !refunded && (method === 'CASH' ? 'Confirme a devolução do dinheiro.' : 'Confirme que o estorno foi feito.'),
    })
    const input: NewReturn = { reason, refundCompleted: true, ...(method !== 'CASH' && f.reference.trim() && { reference: f.reference.trim() }), items }
    const saved = await once((key) => returnSale(sale.id, input, key))
    setSent(saved.refund?.amountCents ?? amount)
  }
  const step = 'grid size-11 shrink-0 place-items-center rounded-full bg-sulco/70 hover:bg-sulco disabled:opacity-45'
  return (
    <DialogForm state={state} save={save} notice={['Devolução registrada', formatCents(amount)]} action={{ label: 'Deslize para devolver', pendingLabel: 'Registrando', successLabel: 'Devolvido', tone: 'perigo', slide: true }}>
      <Notice tone="azul">{method === 'CASH' ? 'Registre antes de entregar o dinheiro: o servidor pode recusar a quantidade.' : 'O servidor pode recusar a quantidade. Confira o que já voltou antes de estornar.'}</Notice>
      {sent === null && already > 0 && <Notice>Já devolvido {formatCents(already)} desta venda.{already !== start.already && ' Acabou de mudar: confira antes de repetir.'}</Notice>}
      <fieldset data-campo="items" className="min-w-0">
        <legend className="sr-only">Itens que voltaram</legend>
        <ul>
          {sale.items.map((line) => {
            const { quantity, disposition } = picked[line.id] ?? { quantity: 0, disposition: 'RESTOCK' }
            const name = lineName(line)
            const left = line.quantity - (start.returned[line.id] ?? 0)
            return (
              <li key={line.id} className="border-b border-linha py-3 first:pt-0">
                <p className="font-medium leading-tight wrap-anywhere">{name}{line.unit && <span className="nums text-tinta-2">, final {line.unit.identifierLastFour}</span>}</p>
                <div className="mt-2 flex items-center gap-2">
                  <button type="button" className={step} aria-label={`Devolver menos de ${name}`} disabled={!quantity} onClick={() => choose(line.id, { quantity: quantity - 1 })}><Minus aria-hidden className="size-4" /></button>
                  <span className="nums min-w-16 text-center font-bold" aria-live="polite">{quantity} de {left}</span>
                  <button type="button" className={step} aria-label={`Devolver mais de ${name}`} disabled={quantity >= left} onClick={() => choose(line.id, { quantity: quantity + 1 })}><Plus aria-hidden className="size-4" /></button>
                  <span className="nums ml-auto text-[14px] text-tinta-2">{formatCents(line.unitPriceCents)} cada</span>
                </div>
                {quantity > 0 && (
                  <div role="radiogroup" aria-label={`Destino de ${name}`} className="mt-2 grid grid-cols-2 gap-2">
                    {([['RESTOCK', 'Volta ao estoque'], ['QUARANTINE', 'Separar para conferir']] as const).map(([value, label]) => (
                      <label key={value} className={cx('relative grid min-h-11 place-items-center rounded-[18px] border-2 px-2 text-center text-[13px] font-semibold has-focus-visible:outline-2 has-focus-visible:outline-azul-texto', disposition === value ? 'border-azul bg-azul-claro/60' : 'border-linha')}>
                        <input type="radio" name={`destino-${line.id}`} className="absolute size-px opacity-0" checked={disposition === value} onChange={() => choose(line.id, { disposition: value })} />{label}
                      </label>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        {state.errors.items && <p className="mt-1.5 text-[13px] font-medium text-perigo">{state.errors.items}</p>}
      </fieldset>
      <TextAreaField label="Motivo" rows={2} maxLength={300} {...field('reason')} />
      {method !== 'CASH' && <TextField label="Código do estorno" optional hint="Ajuda a achar o estorno depois. Nunca o número do cartão." {...field('reference')} />}
      <dl className="tampo flex items-end justify-between gap-3 pt-3"><dt className="text-tinta-2">Devolver em {method === 'PIX' ? 'Pix' : methodLabel[method].toLocaleLowerCase('pt-BR')}<span className="block text-[13px]">{units(items.reduce((n, i) => n + i.quantity, 0))}</span></dt><dd className="nums font-titulo text-[30px] leading-none font-bold">{formatCents(amount)}</dd></dl>
      {sale.discountCents > 0 && <p className="text-[13px] text-tinta-2">A venda teve {formatCents(sale.discountCents)} de desconto. Volta só o que foi pago.</p>}
      <CheckField name="refunded" label={method === 'CASH' ? 'Vou entregar este valor ao cliente' : 'O estorno foi feito'} checked={refunded} error={state.errors.refunded} onValue={(on) => { setRefunded(on); state.clear('refunded') }} />
    </DialogForm>
  )
}
