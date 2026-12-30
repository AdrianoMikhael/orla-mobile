import { Ban } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { useCommands } from '@/api/commands'
import { usePersonName, useWarranties } from '@/api/queries'
import type { Warranty, WarrantyStatus } from '@/api/types'
import { useFrozen, useMediaQuery, useUser } from '@/app/data-context'
import { Loading, Missing } from '@/app/Fallbacks'
import { Product } from '@/components/art/Product'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { Back, FormError, PageTitle, Row, Stage, Stamp, WarrantyTag } from '@/components/ui/Bits'
import { BlurText } from '@/components/ui/BlurText'
import { Button } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { SwitchField } from '@/components/ui/Field'
import { Fact } from '@/components/ui/Fold'
import { Panel } from '@/components/ui/Panel'
import { partLabel, partOf } from '@/domain/goods'
import { shortNumber, warrantyLabel } from '@/domain/labels'
import { can, warrantySteps } from '@/domain/rules'
import { toUserError, type UserError } from '@/lib/user-error'
import { useRouteDialog } from '@/lib/route-dialog'
import { CloseWarrantyDialog, type Closing } from './dialogs'
import { useWarrantyItem, WarrantyTrail } from './warranty'

/** Não há leitura de uma garantia só: ela é achada na lista. */
export function WarrantyPage() {
  const { warrantyId = '' } = useParams()
  const list = useWarranties()
  const warranty = list.data?.data.find((w) => w.id === warrantyId)
  if (warranty) return <Sheet key={warranty.id} warranty={warranty} />
  if (list.data) return <Missing what="Esta garantia" to="/app/pos-venda" label="Ir para o pós-venda" />
  return <div className="mx-auto w-full max-w-[1400px] px-4 pt-32 md:px-6 xl:px-8"><Loading of={list} what="a garantia" /></div>
}

function Sheet({ warranty }: { warranty: Warranty }) {
  const person = usePersonName()
  const phone = useMediaQuery('(max-width: 767px)')
  const { sale, line, name, kind } = useWarrantyItem(warranty)
  const [closing, setClosing] = useRouteDialog<Closing>()
  const seller = sale.data?.sellerId
  const { role } = useUser()
  const [xray, setXray] = useState(true)
  const part = kind === 'celular' ? partOf(warranty.reason) : null
  const next = can(role, 'garantia') ? warrantySteps[warranty.status] : []
  return (
    <>
      <Stage quiet className="relative">
        <div className="grid gap-x-10 pb-7 md:grid-cols-[minmax(0,1fr)_minmax(280px,400px)] lg:gap-x-14">
          <div className="min-w-0">
            <Back to={warranty.closedAt ? '/app/pos-venda?ver=encerradas' : '/app/pos-venda'}>Pós-venda</Back>
            <PageTitle name={`Garantia, ${name}`} className="text-[32px] leading-[1.06] font-bold wrap-anywhere lg:text-[44px]"><BlurText key={name}>{name}</BlurText></PageTitle>
            <p className="mt-1.5 line-clamp-2 text-[#c8d3e6] wrap-anywhere">{warranty.reason}</p>
            <WarrantyTrail large status={warranty.status} className="mt-6 max-w-[620px]" />
            <StepPanel warranty={warranty} phone={phone} onClosing={setClosing} />
          </div>
          <div className="flex flex-col justify-center max-md:hidden">
            <Product kind={kind} state="alvo" part={part} open={xray} label={[part ? partLabel[part] : name.split(',')[0], warrantyLabel[warranty.status]]} className="mx-auto max-h-[340px] w-full" />
            <div className="mx-auto"><SwitchField dark label="Raio-X" checked={xray} onValue={setXray} /></div>
          </div>
        </div>
      </Stage>
      <div className="mx-auto w-full max-w-[1400px] px-4 pt-6 pb-16 max-md:pb-32 md:px-6 xl:px-8">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <dl className="mr-auto flex flex-wrap items-center gap-x-8 gap-y-3 text-[15px]">
            <Fact label="Situação"><WarrantyTag status={warranty.status} className="text-[15px]!" /></Fact>
            <Fact label="Pedida em"><Stamp at={warranty.createdAt} /></Fact>
            {seller && <Fact label="Vendedor">{person(seller)}</Fact>}
            {sale.data?.customer && <Fact label="Cliente"><Link to={`/app/clientes/${sale.data.customer.id}`} className="font-medium underline decoration-borda underline-offset-3 wrap-anywhere">{sale.data.customer.name}</Link></Fact>}
          </dl>
          <div className="flex flex-wrap items-center gap-2.5">
            {next.includes('REJECTED') && <Button tone="perigo" icon={<Ban aria-hidden />} onClick={() => setClosing('REJECTED')}>Recusar</Button>}
            {next.includes('CANCELLED') && <Button tone="perigo" icon={<Ban aria-hidden />} onClick={() => setClosing('CANCELLED')}>Cancelar garantia</Button>}
          </div>
        </div>
        <div className="mb-6 empty:hidden"><Loading of={sale} what="a venda" /></div>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Panel title="Atendimento">
            <dl>
              <Row label="Motivo">{warranty.reason}</Row>
              {warranty.resolution && <Row label="Resolução">{warranty.resolution}</Row>}
              {!warranty.closedAt && warranty.updatedAt !== warranty.createdAt && <Row label="Última mudança"><Stamp at={warranty.updatedAt} /></Row>}
              {warranty.closedAt && <Row label="Encerrada em"><Stamp at={warranty.closedAt} /></Row>}
            </dl>
          </Panel>
          {sale.data && (
            <Panel title="Item e venda">
              <dl>
                <Row label="Item">{name}</Row>
                {line && <Row label="Código">{line.sku}</Row>}
                {line?.unit && <Row label="Final do IMEI ou série">{line.unit.identifierLastFour}</Row>}
                <Row label="Venda"><Link to={`/app/vendas/${sale.data.id}`} title={sale.data.number} className="inline-flex min-h-11 items-center font-bold text-azul-texto underline underline-offset-3">{shortNumber(sale.data.number)}</Link></Row>
                <Row label="Data da venda"><Stamp at={sale.data.createdAt} /></Row>
              </dl>
            </Panel>
          )}
        </div>
      </div>
      <CloseWarrantyDialog warranty={warranty} to={closing} onClose={() => setClosing(null)} />
    </>
  )
}

const about: Record<WarrantyStatus, [title: string, detail: string]> = {
  REQUESTED: ['Pedido de garantia', 'Peça o produto ao cliente, ou recuse.'],
  AWAITING_RECEIPT: ['Aguardando o produto', 'Marque quando o produto chegar.'],
  IN_REVIEW: ['Em análise', 'Teste o produto e encerre o atendimento.'],
  COMPLETED: ['Garantia concluída', 'Nada pendente.'],
  REJECTED: ['Garantia recusada', 'Nada pendente.'],
  CANCELLED: ['Garantia cancelada', 'Nada pendente.'],
}
const advance = {
  AWAITING_RECEIPT: ['Pedir o produto', 'Gravando', 'Aguardando produto'],
  IN_REVIEW: ['Marcar que chegou', 'Gravando', 'Em análise'],
} as const

/** A próxima ação. No celular, a principal fica presa ao rodapé. */
function StepPanel({ warranty, phone, onClosing }: { warranty: Warranty; phone: boolean; onClosing: (to: Closing) => void }) {
  const { role } = useUser()
  const { moveWarranty } = useCommands()
  const [error, setError] = useState<UserError | null>(null)
  const manager = can(role, 'garantia')
  const next = manager ? warrantySteps[warranty.status] : []
  // Enquanto o vidro mostra o sucesso, o botão segura o passo que acabou de ser gravado.
  const { shown, freeze, thaw } = useFrozen(next[0])
  const action = shown === 'AWAITING_RECEIPT' || shown === 'IN_REVIEW' ? (
    <ConfirmAction
      key={shown} tone="ouro" pendingLabel={advance[shown][1]} successLabel={advance[shown][2]}
      onRun={async () => { setError(null); freeze(); await moveWarranty(warranty.id, shown) }}
      onError={(e) => { thaw(); setError(toUserError(e)) }}
      onFinished={thaw}
    >
      {advance[shown][0]}
    </ConfirmAction>
  ) : shown === 'COMPLETED' ? <Button tone="ouro" size="lg" onClick={() => onClosing('COMPLETED')}>Concluir garantia</Button> : null
  const [title, detail] = about[warranty.status]
  return (
    <section aria-label="Próxima ação" className="mt-6 max-w-[620px]">
      <GlassCard tint={0.5} className="rounded-[30px] p-5 text-fundo">
        <p className="text-[21px] leading-tight font-semibold">{title}</p>
        <p className="mt-1 text-[#c8d3e6]">{manager || warranty.closedAt ? detail : 'Quem avança a garantia é o gerente ou o proprietário.'}</p>
        {!phone && action && <div className="mt-4">{action}</div>}
      </GlassCard>
      {error && <div className="mt-4"><FormError error={error} /></div>}
      {phone && action && <div className="barra-acao fixed inset-x-0 bottom-0 z-20 flex justify-center px-4 bg-linear-to-t from-fundo via-fundo/80 to-transparent pt-8 pointer-events-none [&>*]:pointer-events-auto pb-[calc(14px+env(safe-area-inset-bottom))] [&_a]:w-full [&_button]:w-full">{action}</div>}
    </section>
  )
}
