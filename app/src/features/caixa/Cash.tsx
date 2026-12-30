import { ChevronRight, CircleCheck, Hourglass, LockOpen, TriangleAlert, Wallet } from 'lucide-react'
import { useState } from 'react'
import { useMyShift, usePersonName, useShift, useShifts } from '@/api/queries'
import type { Discrepancy, Shift, ShiftDetail } from '@/api/types'
import { useNow, useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { Product } from '@/components/art/Product'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { Empty, PageTitle, Row, Stage, Stamp, Status } from '@/components/ui/Bits'
import { BlurText } from '@/components/ui/BlurText'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { Panel } from '@/components/ui/Panel'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { count, methodLabel, methods } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { can } from '@/domain/rules'
import { formatDayLabel, formatDateTime, localDateOf, localTimeOf } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'
import { useRouteDialog } from '@/lib/route-dialog'
import { differenceText, summarize, verdictOf } from './count'
import { CloseDialog, Difference, ReportDialog, resolutionLabel, ResolveDialog, ReviewDialog } from './dialogs'
import { OpenShift } from './OpenShift'

type Dialog =
  | { key: 'abrir' } | { key: 'ocorrencia' } | { key: 'fechar'; shift: ShiftDetail }
  | { key: 'turno'; id: string } | { key: 'resolver'; entry: Discrepancy } | { key: 'revisar'; shift: ShiftDetail }

const PAGE = 10

export function Cash() {
  const { role } = useUser()
  const reviewer = can(role, 'revisar')
  const mine = useMyShift()
  const detail = useShift(mine.data?.id)
  const all = useShifts()
  const today = localDateOf(useNow())
  const [dialog, setDialog] = useRouteDialog<Dialog>()
  const { values, set } = useFilters({ ver: reviewer ? 'revisar' : 'todos' })
  const view = oneOf(values.ver, ['revisar', 'revisados', 'abertos', 'todos'] as const, reviewer ? 'revisar' : 'todos')
  const [limit, setLimit] = useState(PAGE)

  const history = (all.data?.data ?? []).filter((s) => s.id !== mine.data?.id)
  const lists = { revisar: history.filter((s) => s.closedAt && !s.reviewedAt), revisados: history.filter((s) => s.reviewedAt), abertos: history.filter((s) => !s.closedAt), todos: history }
  const rows = reviewer ? lists[view] : history
  const byDay = Map.groupBy(rows.slice(0, limit), (s) => localDateOf(s.openedAt))
  const tab = (value: keyof typeof lists, label: string) => ({ value, label: <>{label} <span className="nums font-normal">{lists[value].length}</span></> })

  const open = mine.data
  const shift = open ? detail.data : undefined
  const close = () => setDialog(null)
  const back = (id: string) => setDialog({ key: 'turno', id })

  return (
    <>
      <Stage className="relative">
        <div className="grid items-center gap-x-6 pb-6 md:min-h-[290px] md:grid-cols-[minmax(0,1fr)_minmax(260px,400px)] lg:gap-x-12">
          <div className="min-w-0">
            <PageTitle name="Caixa" className="text-[30px] leading-[1.06] font-bold sm:text-[38px] lg:text-[44px]"><BlurText key={String(Boolean(open))}>{open === undefined ? 'Seu caixa' : open ? 'Caixa aberto' : 'Caixa fechado'}</BlurText></PageTitle>
            <p className="mt-1 text-[#c8d3e6]">{open ? <>Desde <span className="nums">{formatDateTime(open.openedAt)}</span></> : 'Cada pessoa tem o seu. Venda no balcão precisa dele aberto.'}</p>
            {open !== undefined && (
              <GlassCard tint={0.5} className="mt-4 max-w-[600px] rounded-[30px] p-5 text-fundo">
                {open ? (
                  <>
                    <p className="text-[15px] text-[#c8d3e6]">Dinheiro esperado na gaveta</p>
                    <p className="nums font-titulo text-[40px] leading-tight font-bold wrap-anywhere sm:text-[52px]">{shift ? formatCents(shift.expected.CASH) : '...'}</p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <Button tone="ouro" size="lg" disabled={!shift} onClick={() => shift && setDialog({ key: 'fechar', shift })}>Fechar caixa</Button>
                      <Button tone="noite" size="lg" icon={<TriangleAlert aria-hidden />} onClick={() => setDialog({ key: 'ocorrencia' })}>Registrar ocorrência</Button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-[20px] leading-tight font-semibold">Abra o caixa para vender.</p>
                    <p className="mt-1 text-[#c8d3e6]">Conte o dinheiro da gaveta antes.</p>
                    <Button className="mt-4" tone="ouro" size="lg" icon={<LockOpen aria-hidden />} onClick={() => setDialog({ key: 'abrir' })}>Abrir caixa</Button>
                  </>
                )}
              </GlassCard>
            )}
          </div>
          <div aria-hidden className="max-md:hidden"><Product open={Boolean(open)} kind="caixa" className="mx-auto max-h-[300px] w-full" /></div>
        </div>
      </Stage>

      <div className="mx-auto w-full max-w-[1400px] px-4 pt-6 pb-20 max-md:pb-32 md:px-6 xl:px-8">
        <Loading of={mine} what="o seu caixa" />
        {open && <Loading of={detail} what="o turno" />}
        {shift && (
          <div className="mb-8 grid items-start gap-6 lg:grid-cols-2">
            <Panel title="Neste turno">
              <dl>
                <Row label="Dinheiro na abertura">{formatCents(shift.openingCashCents)}</Row>
                <Row label="Vendas em dinheiro">{formatCents(shift.expected.CASH - shift.openingCashCents)}</Row>
                {methods.filter((m) => m !== 'CASH').map((m) => <Row key={m} label={`Vendas em ${m === 'PIX' ? methodLabel[m] : methodLabel[m].toLocaleLowerCase('pt-BR')}`}>{formatCents(shift.expected[m])}</Row>)}
                <Row label="Dinheiro esperado na gaveta" strong>{formatCents(shift.expected.CASH)}</Row>
              </dl>
              <p className="mt-2 text-[13px] text-tinta-2">As vendas já estão sem as devoluções.</p>
            </Panel>
            <Panel title="Ocorrências deste turno">
              <Entries entries={shift.discrepancies} onResolve={reviewer ? (entry) => setDialog({ key: 'resolver', entry }) : undefined} />
            </Panel>
          </div>
        )}

        <section aria-labelledby="anteriores">
          <h2 id="anteriores" className="mb-2.5 text-[22px] font-bold">{reviewer ? 'Caixas da loja' : 'Caixas anteriores'}</h2>
          <Loading of={all} what="os caixas" />
          {reviewer && all.data && <ViewTabs className="mb-4" label="Situação dos caixas" value={view} onChange={(v) => { set('ver', v); setLimit(PAGE) }} options={[tab('revisar', 'Para revisar'), tab('revisados', 'Revisados'), tab('abertos', 'Abertos'), tab('todos', 'Todos')]} />}
          {all.data && !rows.length && (history.length
            ? <Empty title={view === 'revisar' ? 'Nada para revisar' : 'Nenhum caixa aqui'} />
            : <Empty title="Nenhum caixa anterior">O primeiro turno fechado aparece aqui.</Empty>)}
          {[...byDay].map(([day, list]) => (
            <section key={day} className="mb-5">
              <h3 className="mb-2 text-[18px] font-bold first-letter:uppercase">{formatDayLabel(day, today)}</h3>
              <ul className="rounded-painel bg-superficie px-2 py-1 sm:px-3">{list.map((s) => <ShiftRow key={s.id} shift={s} onOpen={() => back(s.id)} />)}</ul>
            </section>
          ))}
          {rows.length > limit && <Button onClick={() => setLimit(limit + PAGE)}>Mostrar mais</Button>}
          {all.data?.more && <p className="mt-3 text-[13px] text-tinta-2">A lista está incompleta: há caixas demais para mostrar de uma vez.</p>}
        </section>
      </div>

      <OpenShift open={dialog?.key === 'abrir'} onClose={close} />
      <ReportDialog open={dialog?.key === 'ocorrencia'} onClose={close} />
      <CloseDialog shift={dialog?.key === 'fechar' ? dialog.shift : null} onClose={close} />
      <ShiftDialog id={dialog?.key === 'turno' ? dialog.id : null} reviewer={reviewer} onClose={close} onResolve={(entry) => setDialog({ key: 'resolver', entry })} onReview={(s) => setDialog({ key: 'revisar', shift: s })} onFinish={(s) => setDialog({ key: 'fechar', shift: s })} />
      <ResolveDialog entry={dialog?.key === 'resolver' ? dialog.entry : null} onClose={close} onSaved={() => { if (dialog?.key === 'resolver') back(dialog.entry.shiftId) }} />
      <ReviewDialog shift={dialog?.key === 'revisar' ? dialog.shift : null} onClose={close} onSaved={() => { if (dialog?.key === 'revisar') back(dialog.shift.id) }} />
    </>
  )
}

function State({ shift }: { shift: Shift }) {
  if (!shift.closedAt) return <Status icon={LockOpen} tone="azul">Aberto</Status>
  if (shift.reviewedAt) return <Status icon={CircleCheck} tone="ok">Revisado</Status>
  return <Status icon={Hourglass} tone="atencao">Para revisar</Status>
}

/** A lista não traz a diferença: ela vem do detalhe, só das linhas que estão na tela. */
function ShiftRow({ shift, onOpen }: { shift: Shift; onOpen: () => void }) {
  const person = usePersonName()
  const detail = useShift(shift.id).data
  const total = detail?.differences && summarize(detail.differences)
  const pending = detail?.discrepancies.filter((d) => !d.resolution).length ?? 0
  return (
    <li className="border-b border-linha last:border-b-0">
      <button type="button" onClick={onOpen} className="flex min-h-[68px] w-full items-center gap-3 rounded-[20px] px-2 py-2.5 text-left hover:bg-fundo/70">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-fundo text-tinta-2"><Wallet className="size-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block leading-tight font-bold wrap-anywhere">{person(shift.cashierId)}</span>
          <span className="nums block text-[13px] text-tinta-2">{localTimeOf(shift.openedAt)}{shift.closedAt ? ` às ${localTimeOf(shift.closedAt)}` : ', ainda aberto'}</span>
          {pending > 0 && <span className="block text-[13px] font-semibold text-atencao">{count(pending, 'ocorrência aberta', 'ocorrências abertas')}</span>}
        </span>
        <span className="flex flex-col items-end gap-0.5 sm:flex-row-reverse sm:items-center sm:gap-6">
          <State shift={shift} />
          {total && <Difference verdict={total.verdict}>{total.text}</Difference>}
        </span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-tinta-2 max-sm:hidden" />
      </button>
    </li>
  )
}

function Entries({ entries, onResolve }: { entries: Discrepancy[]; onResolve?: (entry: Discrepancy) => void }) {
  if (!entries.length) return <p className="text-tinta-2">Nenhuma ocorrência.</p>
  return (
    <ul>
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-linha py-2.5 last:border-b-0">
          <div className="min-w-0 flex-1 basis-44">
            <p className="nums font-medium">{methodLabel[entry.method]}, {formatCents(entry.amountCents)}</p>
            <p className="text-[13px] text-tinta-2">Código final {entry.referenceLastFour}, <Stamp at={entry.createdAt} /></p>
            {entry.resolution
              ? <Status icon={CircleCheck} tone="ok">{resolutionLabel[entry.resolution]}</Status>
              : <Status icon={TriangleAlert} tone="atencao">Sem solução</Status>}
          </div>
          {!entry.resolution && onResolve && <Button aria-label={`Resolver ocorrência de ${formatCents(entry.amountCents)}`} onClick={() => onResolve(entry)}>Resolver</Button>}
        </li>
      ))}
    </ul>
  )
}

interface ShiftDialogProps { id: string | null; reviewer: boolean; onClose: () => void; onResolve: (entry: Discrepancy) => void; onReview: (shift: ShiftDetail) => void; onFinish: (shift: ShiftDetail) => void }

const ShiftDialog = ({ id, ...props }: ShiftDialogProps) => (
  <Modal wide open={id !== null} onClose={props.onClose} title="Caixa do turno">
    {id && <ShiftBody id={id} {...props} />}
  </Modal>
)

function ShiftBody({ id, reviewer, onResolve, onReview, onFinish }: Omit<ShiftDialogProps, 'id' | 'onClose'> & { id: string }) {
  const person = usePersonName()
  const query = useShift(id)
  const shift = query.data
  if (!shift) return <Loading of={query} what="o caixa" />
  const pending = shift.discrepancies.some((d) => !d.resolution)
  const { differences } = shift
  return (
    <div className="space-y-5">
      <State shift={shift} />
      <dl>
        <Row label="Pessoa">{person(shift.cashierId)}</Row>
        <Row label="Aberto em"><Stamp at={shift.openedAt} /></Row>
        {shift.closedAt && <Row label="Fechado em"><Stamp at={shift.closedAt} /></Row>}
        {shift.reviewedAt && <Row label="Revisado em"><Stamp at={shift.reviewedAt} /></Row>}
        <Row label="Dinheiro na abertura">{formatCents(shift.openingCashCents)}</Row>
      </dl>
      <ul className="grid gap-2 sm:grid-cols-2">
        {methods.map((m) => (
          <li key={m} className="rounded-[20px] bg-fundo p-3">
            <h3 className="font-sans text-[15px] font-bold tracking-normal">{methodLabel[m]}</h3>
            <p className="nums text-[14px] text-tinta-2">Esperado {formatCents(shift.expected[m])}</p>
            {shift.counted && <p className="nums text-[14px] text-tinta-2">Contado {formatCents(shift.counted[m])}</p>}
            {differences && <Difference verdict={verdictOf(differences[m])}>{differenceText(differences[m])}</Difference>}
          </li>
        ))}
      </ul>
      <div>
        <h3 className="mb-1 text-[17px] font-bold">Ocorrências</h3>
        <Entries entries={shift.discrepancies} onResolve={reviewer ? onResolve : undefined} />
      </div>
      {/* Quem saiu da loja com o caixa aberto não consegue fechar: o proprietário fecha. */}
      {reviewer && !shift.closedAt && <Button tone="tinta" size="lg" onClick={() => onFinish(shift)}>Fechar este caixa</Button>}
      {reviewer && shift.closedAt && !shift.reviewedAt && (
        <div>
          <Button tone="tinta" size="lg" disabled={pending} onClick={() => onReview(shift)}>Marcar como revisado</Button>
          {pending && <p className="mt-2 text-[13px] text-tinta-2">Resolva as ocorrências antes de revisar.</p>}
        </div>
      )}
    </div>
  )
}
