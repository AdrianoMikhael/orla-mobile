import { Printer } from 'lucide-react'
import { useParams } from 'react-router'
import { ApiError } from '@/api/client'
import { usePersonName, useRefunds, useSale } from '@/api/queries'
import { useUser } from '@/app/data-context'
import { Loading, Missing } from '@/app/Fallbacks'
import { BrandName, Mark } from '@/components/art/Mark'
import { Back, PageTitle, Row, Stage, Stamp } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { channelLabel, methodLabel, shortNumber } from '@/domain/labels'
import { pointsText } from '@/domain/discount'
import { formatCents } from '@/domain/money'
import { lineName, refundedCents } from './dialogs'

export function Receipt() {
  const { saleId = '' } = useParams()
  const query = useSale(saleId)
  const person = usePersonName()
  const user = useUser()
  const refunded = refundedCents(useRefunds(query.data).data)
  if (query.error instanceof ApiError && (query.error.status === 404 || query.error.status === 400)) return <Missing what="Esta venda" to="/app/vendas" label="Ir para as vendas" />
  const sale = query.data
  if (!sale) return <div className="mx-auto w-full max-w-[760px] px-4 pt-32"><Loading of={query} what="o comprovante" /></div>
  const number = shortNumber(sale.number)
  const method = sale.payment?.counterMethod
  return (
    <>
      <Stage quiet className="max-w-[760px]!">
        <div className="pb-24">
          <Back to={`/app/vendas/${sale.id}`}>Venda {number}</Back>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button tone="ouro" size="lg" icon={<Printer aria-hidden />} onClick={() => window.print()}>Imprimir</Button>
            <ButtonLink tone="noite" size="lg" to="/app/vendas/nova">Nova venda</ButtonLink>
          </div>
        </div>
      </Stage>
      <div className="relative z-10 mx-auto -mt-16 w-full max-w-[760px] px-4 pb-16 md:px-6 print:mt-0 print:max-w-none print:p-0">
        <article className="rounded-painel bg-superficie px-6 py-7 shadow-flutua print:shadow-none sm:px-9 print:border-0 print:bg-transparent print:p-0">
          <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 pb-5">
            <p className="flex items-center gap-2 font-bold"><Mark className="h-6 w-[37px]" /><span><BrandName /></span></p>
            <div className="text-right"><PageTitle name={`Comprovante ${number}`} className="nums text-2xl font-bold whitespace-nowrap">{number}</PageTitle><p className="text-[13px] text-tinta-2">Comprovante de venda</p></div>
          </header>
          {sale.status === 'REFUNDED' && <p className="mb-3 font-bold">Venda devolvida.</p>}
          <table className="tampo inteiro w-full text-[15px]">
            <thead className="text-left text-[13px] text-tinta-2"><tr><th className="py-2 font-normal">Item</th><th className="w-12 py-2 text-right font-normal">Qtd.</th><th className="w-28 py-2 text-right font-normal">Valor</th></tr></thead>
            <tbody>
              {sale.items.map((line) => (
                <tr key={line.id} className="border-t border-linha align-top">
                  <td className="py-2 pr-3 wrap-anywhere">{lineName(line)}<span className="block text-[13px] text-tinta-2">{line.sku}{line.unit && `, final ${line.unit.identifierLastFour}`}</span></td>
                  <td className="nums py-2 text-right">{line.quantity}</td>
                  <td className="nums py-2 text-right whitespace-nowrap">{formatCents(line.totalCents)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {sale.discountCents > 0 && (
                <>
                  <tr className="border-t border-tinta"><th colSpan={2} className="pt-2 text-left font-normal">Produtos</th><td className="nums pt-2 text-right whitespace-nowrap">{formatCents(sale.subtotalCents)}</td></tr>
                  <tr><th colSpan={2} className="pb-1 text-left font-normal">Desconto</th><td className="nums pb-1 text-right whitespace-nowrap">− {formatCents(sale.discountCents)}</td></tr>
                </>
              )}
              <tr className="border-t border-tinta"><th colSpan={2} className="py-2 text-left font-semibold">Total</th><td className="nums py-2 text-right text-lg font-bold whitespace-nowrap">{formatCents(sale.totalCents)}</td></tr>
            </tfoot>
          </table>
          <dl className="inteiro mt-4">
            <Row label="Pagamento">{method ? methodLabel[method] : channelLabel[sale.channel]}</Row>
            {refunded > 0 && <Row label="Já devolvido">{formatCents(refunded)}</Row>}
            {sale.customer && <Row label="Cliente">{sale.customer.name}</Row>}
            {sale.customer && <Row label="Pontos desta compra">{pointsText(sale.loyaltyPoints)}</Row>}
            <Row label="Data"><Stamp at={sale.createdAt} /></Row>
            {sale.channel === 'COUNTER' && <Row label="Atendido por">{sale.sellerId === user.id ? user.name : person(sale.sellerId)}</Row>}
            <Row label="Número completo">{sale.number}</Row>
          </dl>
          <p className="mt-8 text-center text-[13px] font-medium">Não é documento fiscal.</p>
        </article>
      </div>
    </>
  )
}
