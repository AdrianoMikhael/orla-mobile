import { Printer } from 'lucide-react'
import { useState } from 'react'
import { useParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useCommands } from '@/api/commands'
import { useFiscal, useInvoice } from '@/api/queries'
import type { Invoice } from '@/api/types'
import { useUser } from '@/app/data-context'
import { Loading, Missing } from '@/app/Fallbacks'
import { Mark } from '@/components/art/Mark'
import { Back, FormError, PageTitle, Row, Stage, Stamp } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { fiscalLabel, joinName, methodLabel, shortNumber } from '@/domain/labels'
import { formatCents } from '@/domain/money'
import { can } from '@/domain/rules'
import { formatCnpj, formatPostalCode } from '@/domain/tax-id'
import { useRouteDialog } from '@/lib/route-dialog'
import { toUserError, type UserError } from '@/lib/user-error'
import { CancelInvoice } from './invoice-dialogs'

export function InvoicePage() {
  const { invoiceId = '' } = useParams()
  const query = useInvoice(invoiceId)
  if (query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400)) return <Missing what="Esta nota" to="/app/vendas" label="Ir para as vendas" />
  if (!query.data) return <div className="mx-auto w-full max-w-[760px] px-4 pt-32"><Loading of={query} what="a nota" /></div>
  return <Sheet key={invoiceId} invoice={query.data} />
}

function Sheet({ invoice }: { invoice: Invoice }) {
  const { role } = useUser()
  const [cancelling, setCancelling] = useRouteDialog<true>()
  const { issuer, sale, fiscal } = invoice
  const { address } = issuer
  const cancelled = invoice.status === 'CANCELLED'
  const authorized = fiscal.status === 'AUTHORIZED'
  const money = 'nums py-2 text-right whitespace-nowrap'
  return (
    <>
      <Stage quiet className="max-w-[760px]!">
        <div className="pb-24">
          <Back to={`/app/vendas/${sale.id}`}>Venda {shortNumber(sale.number)}</Back>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button tone="ouro" size="lg" icon={<Printer aria-hidden />} onClick={() => window.print()}>Imprimir</Button>
            {!cancelled && can(role, 'dadosLoja') && <Button tone="noite" size="lg" onClick={() => setCancelling(true)}>Cancelar nota</Button>}
          </div>
        </div>
      </Stage>
      <div className="relative z-10 mx-auto -mt-16 w-full max-w-[760px] px-4 pb-16 md:px-6 print:mt-0 print:max-w-none print:p-0">
        <article className="rounded-painel bg-superficie px-6 py-7 shadow-flutua print:shadow-none sm:px-9 print:border-0 print:bg-transparent print:p-0">
          <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 pb-5">
            <div className="min-w-0">
              <p className="flex items-center gap-2 font-bold wrap-anywhere"><Mark className="size-6 shrink-0" />{issuer.tradeName ?? issuer.legalName}</p>
              <address className="mt-1.5 text-[13px] leading-snug wrap-anywhere text-tinta-2 not-italic">
                {issuer.tradeName && <>{issuer.legalName}<br /></>}
                <span className="nums">CNPJ {formatCnpj(issuer.taxId)}</span>{issuer.stateRegistration && <>, IE {issuer.stateRegistration}</>}<br />
                {address.street}, {address.number}{address.complement && `, ${address.complement}`}, {address.district}<br />
                {address.city}/{address.state}, CEP <span className="nums">{formatPostalCode(address.postalCode)}</span>{issuer.phone && <><br />{issuer.phone}</>}
              </address>
            </div>
            <div className="sm:text-right"><PageTitle name={`Nota ${invoice.number}`} className="nums text-2xl font-bold whitespace-nowrap">Nota nº {invoice.number}</PageTitle><p className="text-[13px] text-tinta-2">Nota da venda, série {invoice.series}</p></div>
          </header>
          {cancelled && <p className="mb-3 rounded-[14px] border-2 border-perigo px-3 py-2 font-bold text-perigo">NOTA CANCELADA{invoice.cancelledAt && <> em <Stamp at={invoice.cancelledAt} /></>}. Motivo: {invoice.cancelReason}</p>}
          <table className="tampo inteiro w-full text-[15px]">
            <thead className="text-left text-[13px] text-tinta-2"><tr><th className="py-2 font-normal">Item</th><th className="w-12 py-2 text-right font-normal">Qtd.</th><th className="w-24 py-2 text-right font-normal max-sm:hidden print:table-cell">Preço</th><th className="w-28 py-2 text-right font-normal">Valor</th></tr></thead>
            <tbody>
              {sale.items.map((line) => (
                <tr key={line.id} className="border-t border-linha align-top">
                  <td className="py-2 pr-3 wrap-anywhere">{joinName(line.productName, line.variantName)}<span className="block text-[13px] text-tinta-2">{line.sku}{line.unit && `, final ${line.unit.identifierLastFour}`}</span></td>
                  <td className="nums py-2 text-right">{line.quantity}</td>
                  <td className={`${money} max-sm:hidden print:table-cell`}>{formatCents(line.unitPriceCents)}</td>
                  <td className={money}>{formatCents(line.totalCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="inteiro mt-2 border-t border-tinta pt-2">
            {sale.discountCents > 0 && <><Row label="Produtos">{formatCents(sale.subtotalCents)}</Row><Row label="Desconto">− {formatCents(sale.discountCents)}</Row></>}
            {sale.shippingCents > 0 && <Row label="Frete">{formatCents(sale.shippingCents)}</Row>}
            <Row label="Total" strong>{formatCents(sale.totalCents)}</Row>
            {sale.refundedCents > 0 && <Row label="Devolvido depois da venda">{formatCents(sale.refundedCents)}</Row>}
            {sale.method && <Row label="Pagamento">{methodLabel[sale.method]}</Row>}
            {sale.customerName && <Row label="Cliente">{sale.customerName}</Row>}
            <Row label={invoice.recipient?.kind ?? 'CPF ou CNPJ'}>{invoice.recipient ? <span className="nums">{invoice.recipient.masked}</span> : 'Não informado'}</Row>
            <Row label="Emitida em"><Stamp at={invoice.issuedAt} /></Row>
            <Row label="Venda">{sale.number}</Row>
          </dl>
          {authorized ? (
            <section className="inteiro mt-6 text-[13px]">
              <h2 className="font-bold">Autorizada pelo governo</h2>
              <p className="nums mt-1 wrap-anywhere">Chave de acesso {fiscal.accessKey?.replace(/(.{4})(?=.)/g, '$1 ')}</p>
              <p className="nums">Protocolo {fiscal.protocol}{fiscal.authorizedAt && <>, <Stamp at={fiscal.authorizedAt} /></>}</p>
              {fiscal.consultUrl && <p className="wrap-anywhere">Consulta: <a className="underline" href={fiscal.consultUrl} target="_blank" rel="noreferrer">{fiscal.consultUrl}</a></p>}
            </section>
          ) : <p className="mt-8 text-center text-[13px] font-medium">Documento sem valor fiscal. Não substitui a NFC-e nem a NF-e.</p>}
        </article>
        {!cancelled && !authorized && can(role, 'notas') && <Government invoice={invoice} />}
      </div>
      <CancelInvoice invoice={invoice} open={!!cancelling} onClose={() => setCancelling(null)} />
    </>
  )
}

/** Envio ao governo. Só aparece o botão quando há um serviço ligado no servidor. */
function Government({ invoice }: { invoice: Invoice }) {
  const { authorizeInvoice } = useCommands()
  const service = useFiscal()
  const [error, setError] = useState<UserError | null>(null)
  const { status, code, message } = invoice.fiscal
  if (!service.data) return null
  return (
    <section className="nao-imprime mt-5 rounded-painel bg-superficie p-5 sm:px-9">
      <h2 className="text-[18px] font-bold">Nota fiscal do governo</h2>
      <p className="mt-1 text-tinta-2">{service.data.configured ? `Situação: ${fiscalLabel[status].toLocaleLowerCase('pt-BR')}.` : 'O envio ainda não está ligado. Quando a loja contratar o serviço, o botão aparece aqui.'}{status === 'REJECTED' && message && ` Motivo ${code}: ${message}`}</p>
      {error && <div className="mt-3"><FormError error={error} /></div>}
      {service.data.configured && <div className="mt-4"><ConfirmAction pendingLabel="Enviando" successLabel="Respondida" onRun={async () => { setError(null); await authorizeInvoice(invoice.id) }} onError={(e) => setError(toUserError(e))} onFinished={() => {}}>Enviar ao governo</ConfirmAction></div>}
    </section>
  )
}
