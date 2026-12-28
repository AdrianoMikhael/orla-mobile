import { Banknote, CircleCheck, FileText, Package, PackageCheck, PackageOpen, PackageSearch, Receipt as ReceiptIcon, ShieldCheck, Truck, Undo2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useCommands } from '@/api/commands'
import { useItems, usePersonName, useRefunds, useSale, useWarranties } from '@/api/queries'
import type { SaleDetail, SaleStatus } from '@/api/types'
import { useFrozen, useMediaQuery, useUser } from '@/app/data-context'
import { Loading, Missing } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Product } from '@/components/art/Product'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { Back, FormError, PageTitle, Row, SaleTag, Stage, Stamp, Trail, WarrantyTag, type Step } from '@/components/ui/Bits'
import { BlurText } from '@/components/ui/BlurText'
import { Button, ButtonLink } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { SwitchField } from '@/components/ui/Field'
import { Panel } from '@/components/ui/Panel'
import { channelLabel, methodLabel, paymentStatusLabel, saleStatusLabel, shortNumber, units } from '@/domain/labels'
import { pointsText } from '@/domain/discount'
import { formatCents } from '@/domain/money'
import { can, nextOrderStatus } from '@/domain/rules'
import { OpenShift } from '@/features/caixa/OpenShift'
import { useRouteDialog } from '@/lib/route-dialog'
import { toUserError, type UserError } from '@/lib/user-error'
import { lineName, refundedCents, ReturnDialog, WarrantyDialog } from './dialogs'
import { IssueInvoice } from './invoice-dialogs'
import { kindOfLine } from './kind'

export function SalePage() {
  const { saleId = '' } = useParams()
  const sale = useSale(saleId)
  // Endereço com código malformado volta como dado inválido: para quem lê, é o mesmo que não existir.
  if (sale.error instanceof ApiError && (sale.error.status === 404 || sale.error.status === 400)) return <Missing what="Esta venda" to="/app/vendas" label="Ir para as vendas" />
  if (!sale.data) return <div className="mx-auto w-full max-w-[1400px] px-4 pt-32 md:px-6 xl:px-8"><Loading of={sale} what="a venda" /></div>
  return <Sheet key={saleId} sale={sale.data} />
}

const counterSteps: Step[] = [{ label: 'Itens', icon: Package }, { label: 'Pagamento', icon: Banknote }, { label: 'Entregue', icon: CircleCheck }]
const onlineSteps: Step[] = [{ label: 'Pago', icon: Banknote }, { label: 'Separação', icon: PackageSearch }, { label: 'Pronto', icon: PackageCheck }, { label: 'Enviado', icon: Truck }, { label: 'Entregue', icon: CircleCheck }]
const onlineAt: Record<SaleStatus, number> = { PENDING_PAYMENT: -1, PAID: 0, PACKING: 1, READY_FOR_DELIVERY: 2, SHIPPED: 3, DELIVERED: 4, CANCELLED: 0, REFUNDED: 4 }

type Dialog = { key: 'garantia'; itemId: string } | { key: 'devolver' } | { key: 'nota' } | { key: 'caixa' }

function Sheet({ sale }: { sale: SaleDetail }) {
  const { role } = useUser()
  const person = usePersonName()
  const navigate = useNavigate()
  const items = useItems().data?.data
  const warranties = useWarranties({ orderId: sale.id })
  const [dialog, setDialog] = useRouteDialog<Dialog>()
  const [params, setParams] = useSearchParams()
  const refunded = refundedCents(useRefunds(sale).data)
  const phone = useMediaQuery('(max-width: 767px)')
  const [xray, setXray] = useState(true)

  const counter = sale.channel === 'COUNTER'
  const stopped = sale.status === 'CANCELLED' || sale.status === 'REFUNDED'
  const delivered = sale.status === 'DELIVERED'
  const asked = params.get('garantia')
  const warrantyId = dialog?.key === 'garantia' ? dialog.itemId : !dialog && delivered ? asked : null
  const closeDialog = () => {
    setDialog(null)
    if (asked) setParams((p) => { const next = new URLSearchParams(p); next.delete('garantia'); return next }, { replace: true, preventScrollReset: true })
  }
  const first = sale.items[0]
  const number = shortNumber(sale.number)
  const title = first ? `${lineName(first)}${sale.items.length > 1 ? ` e mais ${sale.items.length - 1}` : ''}` : number
  const openFor = (itemId: string) => warranties.data?.data.find((w) => w.orderItemId === itemId && !w.closedAt)
  const payment = sale.payment

  return (
    <>
      <Stage quiet className="relative">
        <div className="grid gap-x-10 pb-7 md:grid-cols-[minmax(0,1fr)_minmax(280px,400px)] lg:gap-x-14">
          <div className="min-w-0">
            <Back to="/app/vendas">Vendas</Back>
            <PageTitle name={`Venda ${number}, ${title}`} className="text-[32px] leading-[1.06] font-bold wrap-anywhere lg:text-[44px]"><BlurText>{title}</BlurText></PageTitle>
            <p className="mt-1.5 text-[#c9d5ec]"><span className="nums" title={sale.number}>{number}</span>, {counter ? 'venda no balcão' : 'pedido pela internet'}, {units(sale.items.reduce((n, l) => n + l.quantity, 0))}</p>
            <Trail large label="Caminho da venda" steps={counter ? counterSteps : onlineSteps} at={counter ? 2 : onlineAt[sale.status]} done={delivered || (counter && !stopped)} stopped={stopped} className="mt-6 max-w-[620px]" />
            <StepPanel sale={sale} phone={phone} />
          </div>
          <div className="flex flex-col justify-center max-md:hidden">
            {first && <Product kind={kindOfLine(first, items)} state="alvo" open={xray} label={[lineName(first).split(',')[0], saleStatusLabel[sale.status]]} className="mx-auto max-h-[340px] w-full" />}
            <div className="mx-auto"><SwitchField dark label="Raio-X" checked={xray} onValue={setXray} /></div>
          </div>
        </div>
      </Stage>
      <div className="mx-auto w-full max-w-[1400px] px-4 pt-6 pb-16 max-md:pb-32 md:px-6 xl:px-8">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <dl className="mr-auto flex flex-wrap items-center gap-x-8 gap-y-3 text-[15px]">
            <Fact label="Situação"><SaleTag status={sale.status} className="text-[15px]!" /></Fact>
            <Fact label="Total"><span className="nums">{formatCents(sale.totalCents)}</span></Fact>
            {refunded > 0 && <Fact label="Já devolvido"><span className="nums text-perigo">{formatCents(refunded)}</span></Fact>}
            <Fact label="Vendedor">{counter ? person(sale.sellerId) : 'Pela internet'}</Fact>
            {sale.customer && <Fact label="Cliente"><Link to={`/app/clientes/${sale.customer.id}`} className="font-medium underline decoration-borda underline-offset-3 wrap-anywhere">{sale.customer.name}</Link></Fact>}
            <Fact label="Data"><Stamp at={sale.createdAt} /></Fact>
          </dl>
          <div className="flex flex-wrap items-center gap-2.5">
            {!(counter && delivered) && <ButtonLink icon={<ReceiptIcon aria-hidden />} to={`/app/vendas/${sale.id}/comprovante`}>Comprovante</ButtonLink>}
            {sale.invoice
              ? <ButtonLink icon={<FileText aria-hidden />} to={`/app/vendas/notas/${sale.invoice.id}`}>Ver nota {sale.invoice.number}</ButtonLink>
              : delivered && <Button icon={<FileText aria-hidden />} onClick={() => setDialog({ key: 'nota' })}>Emitir nota</Button>}
            {counter && delivered && can(role, 'devolver') && <Button tone="perigo" icon={<Undo2 aria-hidden />} onClick={() => setDialog({ key: 'devolver' })}>Devolver</Button>}
          </div>
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <Panel title="Itens">
            <ul>
              {sale.items.map((line) => {
                const warranty = openFor(line.id)
                return (
                  <li key={line.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-linha py-3 last:border-b-0">
                    <GoodArt kind={kindOfLine(line, items)} className="claro w-20 shrink-0" />
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="font-medium leading-tight wrap-anywhere">{lineName(line)}</p>
                      <p className="text-[13px] text-tinta-2 wrap-anywhere">{line.sku}{line.unit && <span className="nums">, final {line.unit.identifierLastFour}</span>}</p>
                      <p className="nums text-[13px] text-tinta-2">{line.quantity} × {formatCents(line.unitPriceCents)}{line.returnedQuantity > 0 && <span className="text-perigo">, {line.returnedQuantity} {line.returnedQuantity === 1 ? 'devolvido' : 'devolvidos'}</span>}</p>
                    </div>
                    <p className="nums ml-auto font-bold whitespace-nowrap">{formatCents(line.totalCents)}</p>
                    {delivered && (
                      <div className="flex w-full justify-end">
                        {warranty
                          ? <ButtonLink tone="texto" icon={<ShieldCheck aria-hidden />} to={`/app/pos-venda/${warranty.id}`}>Ver garantia aberta</ButtonLink>
                          : <Button tone="texto" icon={<ShieldCheck aria-hidden />} onClick={() => setDialog({ key: 'garantia', itemId: line.id })}>Abrir garantia</Button>}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </Panel>
          <div className="grid gap-6">
            <Panel title="Pagamento">
              <dl>
                <Row label="Forma">{payment?.counterMethod ? methodLabel[payment.counterMethod] : channelLabel[sale.channel]}</Row>
                <Row label="Situação">{payment ? paymentStatusLabel[payment.status] : 'Pendente'}</Row>
                {payment?.paidAt && <Row label="Pago em"><Stamp at={payment.paidAt} /></Row>}
                {payment?.refundedAt && <Row label="Devolvido em"><Stamp at={payment.refundedAt} /></Row>}
                {sale.shippingCents > 0 && <Row label="Frete">{formatCents(sale.shippingCents)}</Row>}
                {sale.discountCents > 0 && <><Row label="Produtos">{formatCents(sale.subtotalCents)}</Row><Row label="Desconto">− {formatCents(sale.discountCents)}</Row></>}
                <Row label="Total" strong>{formatCents(sale.totalCents)}</Row>
                {refunded > 0 && <Row label="Já devolvido">{formatCents(refunded)}</Row>}
                {sale.customer && <Row label="Vale para o cliente">{pointsText(sale.loyaltyPoints)}</Row>}
              </dl>
            </Panel>
            <Panel title="Garantias">
              <Loading of={warranties} what="as garantias" />
              {warranties.data && (warranties.data.data.length ? (
                <ul>
                  {warranties.data.data.map((w) => (
                    <li key={w.id} className="border-b border-linha last:border-b-0">
                      <Link to={`/app/pos-venda/${w.id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 py-2">
                        <span className="min-w-0 font-medium underline decoration-borda underline-offset-3">{sale.items.find((l) => l.id === w.orderItemId)?.productName ?? 'Item'}</span>
                        <WarrantyTag status={w.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-tinta-2">Nenhuma garantia nesta venda.</p>)}
            </Panel>
          </div>
        </div>
      </div>
      <WarrantyDialog sale={sale} line={sale.items.find((l) => l.id === warrantyId)} onClose={closeDialog} onSaved={(id) => void navigate(`/app/pos-venda/${id}`)} />
      <ReturnDialog sale={sale} open={dialog?.key === 'devolver'} onClose={closeDialog} onOpenShift={() => setDialog({ key: 'caixa' })} />
      <IssueInvoice sale={sale} open={dialog?.key === 'nota'} onClose={closeDialog} onIssued={(id) => void navigate(`/app/vendas/notas/${id}`)} />
      <OpenShift open={dialog?.key === 'caixa'} onClose={() => setDialog(null)} onSaved={() => setDialog({ key: 'devolver' })} />
    </>
  )
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => <div><dt className="text-[13px] text-tinta-2">{label}</dt><dd className="flex min-h-6 items-center font-medium">{children}</dd></div>

const stepLabel = {
  PACKING: ['Começar a separar', 'Separando', 'Em separação'], READY_FOR_DELIVERY: ['Marcar como pronto', 'Marcando', 'Pronto'],
  SHIPPED: ['Marcar como enviado', 'Marcando', 'Enviado'], DELIVERED: ['Confirmar entrega', 'Confirmando', 'Entregue'],
} as const
const about: Record<SaleStatus, [title: string, detail: string]> = {
  PENDING_PAYMENT: ['Aguardando pagamento', 'O pedido segue quando o pagamento for confirmado.'],
  PAID: ['Pagamento confirmado', 'Separe os itens do pedido.'],
  PACKING: ['Em separação', 'Quando estiver embalado, marque como pronto.'],
  READY_FOR_DELIVERY: ['Pronto para envio', 'Marque como enviado quando sair da loja.'],
  SHIPPED: ['A caminho', 'Confirme quando a entrega acontecer.'],
  DELIVERED: ['Venda entregue', 'Nada pendente.'],
  CANCELLED: ['Venda cancelada', 'Nada a fazer aqui.'],
  REFUNDED: ['Venda devolvida', 'O valor voltou para o cliente.'],
}

/** A próxima ação da venda. No celular, fica presa ao rodapé. */
function StepPanel({ sale, phone }: { sale: SaleDetail; phone: boolean }) {
  const { role } = useUser()
  const { advanceOrder } = useCommands()
  const [error, setError] = useState<UserError | null>(null)
  const counter = sale.channel === 'COUNTER'
  const next = !counter && can(role, 'online') ? nextOrderStatus[sale.status] : undefined
  // Enquanto o vidro mostra o sucesso, o botão segura o passo que acabou de ser gravado.
  const { shown, freeze, thaw } = useFrozen(next)
  const action = shown ? (
    <ConfirmAction
      key={shown} tone="ouro" pendingLabel={stepLabel[shown][1]} successLabel={stepLabel[shown][2]}
      onRun={async () => { setError(null); freeze(); await advanceOrder(sale.id, shown) }}
      onError={(e) => { thaw(); setError(toUserError(e)) }}
      onFinished={thaw}
    >
      {stepLabel[shown][0]}
    </ConfirmAction>
  ) : counter ? <ButtonLink tone="ouro" size="lg" icon={<ReceiptIcon aria-hidden />} to={`/app/vendas/${sale.id}/comprovante`}>Ver comprovante</ButtonLink> : null
  const [title, detail] = about[sale.status]
  return (
    <section aria-label="Próxima ação" className="mt-6 max-w-[620px]">
      <GlassCard tint={0.5} className="rounded-[30px] p-5 text-fundo">
        <p className="flex items-center gap-2 text-[21px] leading-tight font-semibold"><PackageOpen aria-hidden className="size-5" />{title}</p>
        <p className="mt-1 text-[#c9d5ec]">{detail}</p>
        {!phone && action && <div className="mt-4 flex flex-wrap items-center gap-3">{action}</div>}
      </GlassCard>
      {error && <div className="mt-4"><FormError error={error} /></div>}
      {phone && action && <div className="barra-acao fixed inset-x-0 bottom-0 z-20 flex justify-center px-4 bg-linear-to-t from-fundo via-fundo/80 to-transparent pt-8 pointer-events-none [&>*]:pointer-events-auto pb-[calc(14px+env(safe-area-inset-bottom))] [&_a]:w-full [&_button]:w-full">{action}</div>}
    </section>
  )
}
