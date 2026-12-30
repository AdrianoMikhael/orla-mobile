import { PackageCheck, Phone, Undo2, XCircle } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { ApiError } from '@/api/client'
import { readContact, usePurchase } from '@/api/queries'
import type { Contact, Purchase } from '@/api/types'
import { useMediaQuery, useNow } from '@/app/data-context'
import { Loading, Missing } from '@/app/Fallbacks'
import { Product } from '@/components/art/Product'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { Back, Due, Page, PageTitle, PurchaseTag, Row, Stage, Stamp } from '@/components/ui/Bits'
import { BlurText } from '@/components/ui/BlurText'
import { Button } from '@/components/ui/Button'
import { SwitchField } from '@/components/ui/Field'
import { Fact } from '@/components/ui/Fold'
import { Panel } from '@/components/ui/Panel'
import { count, purchaseLabel, shortNumber, units } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { localDateOf } from '@/domain/time'
import { useRouteDialog } from '@/lib/route-dialog'
import { toUserError } from '@/lib/user-error'
import { PurchaseDialog, type PurchaseAction } from './dialogs'
import { canCancel, isLate, missingOf, missingUnits, returnableOf, tabOf, totalCents } from './purchase'
import { PurchaseTrail } from './trail'
import { useGoods } from './useGoods'

export function PurchasePage() {
  const { purchaseId = '' } = useParams()
  const query = usePurchase(purchaseId)
  if (query.data) return <Sheet key={purchaseId} purchase={query.data} />
  const gone = query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400)
  if (gone) return <Missing what="Esta compra" to="/app/compras" label="Ir para as compras" />
  return <Page title="Compra" back={<Back to="/app/compras">Compras</Back>}><Loading of={query} what="a compra" /></Page>
}

function Sheet({ purchase: p }: { purchase: Purchase }) {
  const { goods } = useGoods()
  const today = localDateOf(useNow())
  const phone = useMediaQuery('(max-width: 767px)')
  const [dialog, setDialog] = useRouteDialog<PurchaseAction>()
  const [xray, setXray] = useState(p.status === 'ORDERED' || p.status === 'PARTIALLY_RECEIVED')
  const open = tabOf(p.status) === 'abertas'
  const receivable = p.status === 'ORDERED' || p.status === 'PARTIALLY_RECEIVED'
  const late = isLate(p, today)
  const missing = missingUnits(p)
  const lead = p.items.find((l) => missingOf(l) > 0) ?? p.items[0]
  const good = goods.get(lead?.variantId ?? '')
  const returnable = p.items.some((l) => returnableOf(l) > 0)
  const receive = receivable && <Button tone="ouro" size="lg" icon={<PackageCheck aria-hidden />} onClick={() => setDialog('receber')}>Receber</Button>

  return (
    <>
      <Stage quiet className="relative">
        <div className="grid gap-x-10 pb-7 md:grid-cols-[minmax(0,1fr)_minmax(280px,400px)] lg:gap-x-14">
          <div className="min-w-0">
            <Back to="/app/compras">Compras</Back>
            <PageTitle name={`Compra ${shortNumber(p.number)}, ${p.supplier.name}`} className="text-[32px] leading-[1.06] font-bold lg:text-[44px]"><BlurText>{p.supplier.name}</BlurText></PageTitle>
            <p className="nums mt-1.5 text-[#c8d3e6]">Compra <span title={p.number}>{shortNumber(p.number)}</span>, {count(p.items.length, 'item', 'itens')}</p>
            <PurchaseTrail large status={p.status} className="mt-6 max-w-[620px]" />
            {receivable && (
              <section aria-label="Próxima ação" className="mt-6 max-w-[620px]">
                <GlassCard tint={0.5} className="rounded-[30px] p-5 text-fundo">
                  <p className="text-[21px] leading-tight font-semibold">{missing === 1 ? 'Falta' : 'Faltam'} {units(missing)}</p>
                  <p className="mt-1 text-[#c8d3e6] wrap-anywhere">{late ? 'A previsão já passou. ' : ''}{good?.name}{p.items.filter((l) => missingOf(l) > 0).length > 1 && ' e outros'}</p>
                  {!phone && <div className="mt-4">{receive}</div>}
                </GlassCard>
              </section>
            )}
          </div>
          <div className="flex flex-col justify-center max-md:hidden">
            <Product kind={good?.kind ?? 'caixa'} state={p.status === 'CANCELLED' ? 'neutro' : late ? 'baixo' : 'ok'} open={xray} label={[good?.name.split(',')[0] ?? 'Produto', late ? 'Atrasada' : purchaseLabel[p.status]]} className="mx-auto max-h-[340px] w-full" />
            <div className="mx-auto"><SwitchField dark label="Raio-X" checked={xray} onValue={setXray} /></div>
          </div>
        </div>
        {phone && receivable && <div className="barra-acao pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center bg-linear-to-t from-fundo via-fundo/80 to-transparent px-4 pt-8 pb-[calc(14px+env(safe-area-inset-bottom))] [&>*]:pointer-events-auto [&_button]:w-full">{receive}</div>}
      </Stage>

      <div className="mx-auto w-full max-w-[1400px] px-4 pt-6 pb-16 max-md:pb-32 md:px-6 xl:px-8">
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <dl className="mr-auto flex flex-wrap items-center gap-x-8 gap-y-3 text-[15px]">
            <Fact label="Situação"><PurchaseTag status={p.status} className="text-[15px]!" /></Fact>
            <Fact label="Previsão">{p.expectedAt ? <Due date={localDateOf(p.expectedAt)} today={today} done={!open} /> : 'Não informada'}</Fact>
            <Fact label="Total">{formatCents(totalCents(p.items))}</Fact>
          </dl>
          <div className="flex flex-wrap items-center gap-2.5">
            {returnable && <Button icon={<Undo2 aria-hidden />} onClick={() => setDialog('devolver')}>Devolver ao fornecedor</Button>}
            {canCancel(p) && <Button tone="perigo" icon={<XCircle aria-hidden />} onClick={() => setDialog('cancelar')}>Cancelar compra</Button>}
          </div>
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <Panel title="Itens">
            <ul>
              {p.items.map((l) => {
                const item = goods.get(l.variantId)
                const left = missingOf(l)
                return (
                  <li key={l.id} className="border-b border-linha py-3 last:border-b-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <Link to={`/app/estoque/${l.variantId}`} className="inline-flex min-h-11 items-center font-semibold underline decoration-borda underline-offset-3 wrap-anywhere">{item?.name ?? 'Produto'}</Link>
                      <p className="nums font-semibold">{formatCents(l.orderedQuantity * l.unitCostCents)}</p>
                    </div>
                    <p className="nums text-[13px] text-tinta-2">{item?.sku && `${item.sku}, `}custo {formatCents(l.unitCostCents)} cada</p>
                    <dl className="nums mt-1.5 flex flex-wrap gap-x-6 text-[15px]">
                      {([['Pedido', l.orderedQuantity], ['Recebido', l.receivedQuantity], ...(open ? [['Falta', left] as const] : []), ...(l.returnedQuantity ? [['Devolvido', l.returnedQuantity] as const] : [])] as const).map(([label, n]) => (
                        <div key={label} className="flex gap-1.5"><dt className="text-tinta-2">{label}</dt><dd className="font-semibold">{n}</dd></div>
                      ))}
                    </dl>
                  </li>
                )
              })}
            </ul>
            <dl className="border-t border-tinta"><Row label="Total" strong>{formatCents(totalCents(p.items))}</Row></dl>
          </Panel>
          <div className="min-w-0 space-y-6">
            <Panel title="Fornecedor"><Supplier purchase={p} /></Panel>
            <Panel title="Registro">
              <p className="border-b border-linha py-2.5"><span className="block text-[13px] text-tinta-2">Número completo</span><span className="nums text-[14px] font-medium break-all">{p.number}</span></p>
              <dl>
                <Row label="Pedida em"><Stamp at={p.createdAt} /></Row>
                {p.receivedAt && <Row label="Recebida por completo em"><Stamp at={p.receivedAt} /></Row>}
              </dl>
              {p.notes && <p className="mt-3 whitespace-pre-line wrap-anywhere"><span className="block text-[13px] text-tinta-2">Observação</span>{p.notes}</p>}
            </Panel>
          </div>
        </div>
      </div>
      <PurchaseDialog action={dialog} purchase={p} onClose={() => setDialog(null)} />
    </>
  )
}

/** O contato só é lido quando pedem: cada leitura fica registrada. */
function Supplier({ purchase: { supplier } }: { purchase: Purchase }) {
  const [contact, setContact] = useState<Contact | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function show() {
    setBusy(true)
    setError('')
    try {
      setContact(await readContact(supplier.id))
    } catch (e) {
      setError(toUserError(e).message)
    }
    setBusy(false)
  }
  const link = 'inline-flex min-h-11 items-center font-medium text-azul-texto underline underline-offset-3 wrap-anywhere'
  return (
    <>
      <p className="font-semibold wrap-anywhere">{supplier.name}</p>
      {!supplier.active && <p className="text-[15px] text-tinta-2">Fornecedor inativo.</p>}
      {!contact && <Button className="mt-3" icon={<Phone aria-hidden />} disabled={busy} onClick={() => void show()}>{busy ? 'Buscando' : 'Ver contato'}</Button>}
      {contact && <div className="mt-1 flex flex-col items-start">
        {contact.phone && <a className={link} href={`tel:${contact.phone.replace(/[^+\d]/g, '')}`}>{contact.phone}</a>}
        {contact.email && <a className={link} href={`mailto:${contact.email}`}>{contact.email}</a>}
        {!contact.phone && !contact.email && <p className="text-tinta-2">Nenhum contato cadastrado.</p>}
      </div>}
      {error && <p role="alert" className="mt-2 text-[15px] text-perigo">{error}</p>}
    </>
  )
}
