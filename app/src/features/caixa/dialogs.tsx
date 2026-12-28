import { CircleCheck, TriangleAlert } from 'lucide-react'
import { useRef, useState } from 'react'
import { useCommands } from '@/api/commands'
import { useShift } from '@/api/queries'
import type { Counts, Discrepancy, ShiftDetail } from '@/api/types'
import { Notice } from '@/components/ui/Bits'
import { cx } from '@/components/ui/cx'
import { DialogForm } from '@/components/ui/DialogForm'
import { CheckField, MoneyField, SelectField, TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { methodLabel, methods } from '@/domain/labels'
import { formatCents, parseCents } from '@/domain/money'
import { referenceProblem } from '@/domain/rules'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { countedOf, differencesOf, differenceText, MAX_CENTS, summarize, verdictOf, type Verdict } from './count'

const verdictClass: Record<Verdict, string> = { confere: 'text-ok', falta: 'text-perigo', sobra: 'text-atencao' }

/** Diferença em texto e ícone: a cor nunca é a única pista. */
export function Difference({ verdict, children, className }: { verdict: Verdict; children: string; className?: string }) {
  const Icon = verdict === 'confere' ? CircleCheck : TriangleAlert
  return <span className={cx('inline-flex items-center gap-1.5 text-sm font-semibold', verdictClass[verdict], className)}><Icon aria-hidden className="size-4 shrink-0" />{children}</span>
}

/** `shift` é o turno como estava ao abrir o diálogo: fechar muda os dados na hora. */
export const CloseDialog = ({ shift, onClose }: { shift: ShiftDetail | null; onClose: () => void }) => (
  <Modal wide open={shift !== null} onClose={onClose} title="Fechar caixa" description="Conte o dinheiro e confira os comprovantes. Depois de fechar, a contagem não muda.">
    {shift && <CloseBody shift={shift} />}
  </Modal>
)

function CloseBody({ shift }: { shift: ShiftDetail }) {
  const { closeShift } = useCommands()
  const live = useShift(shift.id).data
  const state = useFormErrors()
  const { f, field } = useFields({ CASH: '', PIX: '', CARD_DEBIT: '', CARD_CREDIT: '' }, state)
  const result = useRef<string>(undefined)
  const [expected, setExpected] = useState(shift.expected)
  const changed = Boolean(live && !live.closedAt && methods.some((m) => live.expected[m] !== expected[m]))
  const counted = Object.fromEntries(methods.map((m) => [m, countedOf(m, f[m], expected[m])])) as Record<keyof Counts, number | null>
  const ready = methods.every((m) => counted[m] !== null)
  const total = ready ? summarize(differencesOf(counted as Counts, expected)) : null

  async function save() {
    state.check(Object.fromEntries(methods.map((m) => [m, counted[m] === null && 'Informe o valor contado. Pode ser 0,00.'])))
    // O servidor recalcula o esperado: o resultado que vale é o dele.
    const closed = await closeShift(shift.id, counted as Counts)
    result.current = summarize(differencesOf(closed.counted, closed.expected)).text
  }
  return (
    <DialogForm state={state} save={save} changed={changed} sync={() => live && setExpected(live.expected)} notice={() => ['Caixa fechado', result.current]}
      action={{ label: 'Deslize para fechar', pendingLabel: 'Fechando', successLabel: 'Caixa fechado', tone: total && total.verdict !== 'confere' ? 'perigo' : 'tinta', slide: true, sweep: true }}>
      <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
        {methods.map((m) => (
          <div key={m}>
            <MoneyField
              label={m === 'CASH' ? 'Dinheiro na gaveta' : expected[m] < 0 ? `${methodLabel[m]}, quanto saiu` : methodLabel[m]}
              hint={m !== 'CASH' && expected[m] < 0 ? `Esperado: saída de ${formatCents(-expected[m])}` : `Esperado ${formatCents(expected[m])}`}
              {...field(m)}
            />
            <p className="mt-1 min-h-6" aria-live="polite">
              {counted[m] !== null && f[m] !== '' && <Difference verdict={verdictOf(counted[m] - expected[m])}>{differenceText(counted[m] - expected[m])}</Difference>}
            </p>
          </div>
        ))}
      </div>
      <div aria-live="polite" className="tampo flex flex-wrap items-baseline justify-between gap-3 pt-3">
        <p className="text-tinta-2">Resultado da contagem</p>
        {total ? <Difference verdict={total.verdict} className="text-[17px]!">{total.text}</Difference> : <p className="text-tinta-2">Falta preencher</p>}
      </div>
      {total && total.verdict !== 'confere' && <Notice>Conte de novo antes de fechar. A diferença fica gravada para o proprietário revisar.</Notice>}
    </DialogForm>
  )
}

export const ReportDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <Modal open={open} onClose={onClose} title="Registrar ocorrência" description="Para um recebimento que não bate com as vendas. É só um registro: não mexe no dinheiro do caixa.">
    <ReportBody />
  </Modal>
)

function ReportBody() {
  const { reportDiscrepancy } = useCommands()
  const state = useFormErrors()
  const { f, field, pick } = useFields({ method: '', amountCents: '', reference: '' }, state)
  async function save() {
    const cents = parseCents(f.amountCents)
    const method = methods.find((m) => m === f.method)
    state.check({
      method: !method && 'Escolha a forma.',
      amountCents: (cents === null || cents < 1 || cents > MAX_CENTS) && 'Informe o valor.',
      reference: referenceProblem(f.reference),
    })
    if (method && cents !== null) await reportDiscrepancy({ method, amountCents: cents, reference: f.reference.trim() })
  }
  return (
    <DialogForm state={state} save={save} notice={['Ocorrência registrada']} action={{ label: 'Registrar', pendingLabel: 'Registrando', successLabel: 'Registrada' }}>
      <SelectField label="Forma do recebimento" {...pick('method')} options={methods.map((m) => ({ value: m, label: methodLabel[m] }))} />
      <MoneyField label="Valor" {...field('amountCents')} />
      <TextField label="Código da operação" hint="Do comprovante, ou um código seu. De 6 a 98 letras ou números, sem espaço. Nunca o número do cartão." maxLength={98} {...field('reference')} />
    </DialogForm>
  )
}

export const resolutionLabel = { RECORDED: 'Venda registrada', REVERSED: 'Dinheiro devolvido' } as const

export const ResolveDialog = ({ entry, onClose, onSaved }: { entry: Discrepancy | null; onClose: () => void; onSaved: () => void }) => (
  <Modal open={entry !== null} onClose={onClose} title="Resolver ocorrência" description={entry && `${methodLabel[entry.method]}, ${formatCents(entry.amountCents)}, código final ${entry.referenceLastFour}`}>
    {entry && <ResolveBody entry={entry} onSaved={onSaved} />}
  </Modal>
)

function ResolveBody({ entry, onSaved }: { entry: Discrepancy; onSaved: () => void }) {
  const { resolveDiscrepancy } = useCommands()
  const state = useFormErrors()
  const { f, pick } = useFields({ resolution: '' }, state)
  const [checked, setChecked] = useState(false)
  async function save() {
    const resolution = f.resolution === 'RECORDED' || f.resolution === 'REVERSED' ? f.resolution : null
    state.check({ resolution: !resolution && 'Escolha o que aconteceu.', checked: !checked && 'Confirme que você conferiu.' })
    if (resolution) await resolveDiscrepancy(entry.id, resolution)
  }
  return (
    <DialogForm state={state} save={save} notice={['Ocorrência resolvida']} onSaved={onSaved} action={{ label: 'Deslize para resolver', pendingLabel: 'Resolvendo', successLabel: 'Resolvida', slide: true }}>
      <SelectField
        label="O que aconteceu" {...pick('resolution')}
        hint="Venda registrada: existe venda com este código e este valor. Dinheiro devolvido: não existe venda com este código."
        options={[{ value: 'RECORDED', label: resolutionLabel.RECORDED }, { value: 'REVERSED', label: resolutionLabel.REVERSED }]}
      />
      <CheckField name="checked" label="Conferi no extrato ou na gaveta" checked={checked} error={state.errors.checked} onValue={(on) => { setChecked(on); state.clear('checked') }} />
    </DialogForm>
  )
}

export const ReviewDialog = ({ shift, onClose, onSaved }: { shift: ShiftDetail | null; onClose: () => void; onSaved: () => void }) => (
  <Modal open={shift !== null} onClose={onClose} title="Revisar caixa" description="Confirma que você viu a contagem deste turno.">
    {shift && <ReviewBody shift={shift} onSaved={onSaved} />}
  </Modal>
)

function ReviewBody({ shift, onSaved }: { shift: ShiftDetail; onSaved: () => void }) {
  const { reviewShift } = useCommands()
  const state = useFormErrors()
  const total = shift.differences && summarize(shift.differences)
  return (
    <DialogForm state={state} save={() => reviewShift(shift.id)} notice={['Caixa revisado']} onSaved={onSaved} action={{ label: 'Deslize para revisar', pendingLabel: 'Gravando', successLabel: 'Revisado', slide: true }}>
      {total && <Difference verdict={total.verdict} className="text-[17px]!">{total.text}</Difference>}
    </DialogForm>
  )
}
