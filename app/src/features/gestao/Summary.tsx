import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { useDashboard, useItems } from '@/api/queries'
import { Loading } from '@/app/Fallbacks'
import { SaleTag, Stamp } from '@/components/ui/Bits'
import { ButtonLink } from '@/components/ui/Button'
import { BigFacts } from '@/components/ui/Fold'
import { Panel } from '@/components/ui/Panel'
import { count, itemName, methodLabel, methods, shortNumber, units } from '@/domain/labels'
import { formatCents } from '@/domain/money'

const row = 'flex min-h-14 items-center gap-3 rounded-[18px] px-2 py-2 hover:bg-fundo/70'

export function Summary() {
  const query = useDashboard()
  const data = query.data
  // O painel traz só o nome da variação; o do produto vem da lista de itens.
  const items = useItems().data?.data
  const fullName = new Map(items?.map((i) => [i.id, itemName(i)]))
  return (
    <>
      <Loading of={query} what="o resumo" />
      {data && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Panel title="Dinheiro de hoje" className="lg:col-span-2">
            <BigFacts items={[['Entrou', formatCents(data.salesTodayCents)], ['Devolvido', formatCents(data.refundedTodayCents)], ['Entrou menos devolvido', formatCents(data.netTodayCents), data.netTodayCents < 0], ['Recebimentos', String(data.paidOrdersToday)]]} />
            <p className="mt-3 text-[14px] text-tinta-2">Não é lucro: o custo das mercadorias e as despesas não saem daqui.</p>
            <ButtonLink className="mt-3" to="/app/vendas">Ver vendas</ButtonLink>
          </Panel>
          <Panel title="Formas de pagamento hoje">
            <ul>
              {methods.map((method) => {
                const total = data.methodsToday.find((m) => m.method === method)
                return (
                  <li key={method} className="flex items-baseline justify-between gap-3 border-b border-linha py-2.5 last:border-b-0">
                    <span><span className="font-medium">{methodLabel[method]}</span><span className="block text-[13px] text-tinta-2">{total?.receipts ? count(total.receipts, 'recebimento', 'recebimentos') : 'Nada hoje'}{total?.refundedCents ? `, devolvido ${formatCents(total.refundedCents)}` : ''}</span></span>
                    <span className="nums font-semibold">{formatCents(total?.receivedCents ?? 0)}</span>
                  </li>
                )
              })}
            </ul>
          </Panel>
          <Panel title="Estoque baixo">
            {data.lowStock.length === 0 ? <p className="text-tinta-2">Nada no mínimo ou abaixo dele.</p> : (
              <ul className="-mx-2">
                {data.lowStock.slice(0, 5).map((v) => (
                  <li key={v.id} className="border-b border-linha last:border-b-0">
                    <Link to={`/app/estoque/${v.id}`} className={row}>
                      <span className="min-w-0 flex-1"><span className="block font-semibold wrap-anywhere">{fullName.get(v.id) ?? v.name}</span><span className="block text-[13px] wrap-anywhere text-tinta-2">{v.sku}</span></span>
                      <span className={`nums text-right text-[14px] font-semibold ${v.available <= 0 ? 'text-perigo' : 'text-atencao'}`}>{v.available <= 0 ? 'Zerado' : units(v.available)}<span className="block text-[12px] font-normal text-tinta-2">mínimo {v.minStock}</span></span>
                      <ChevronRight aria-hidden className="size-4 shrink-0 text-tinta-2" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <ButtonLink className="mt-3" to="/app/estoque?ver=repor">Ver estoque</ButtonLink>
          </Panel>
          <Panel title="Últimas vendas" className="lg:col-span-2">
            {data.recentOrders.length === 0 ? <p className="text-tinta-2">Nenhuma venda ainda.</p> : (
              <ul className="-mx-2">
                {data.recentOrders.slice(0, 5).map((o) => (
                  <li key={o.id} className="border-b border-linha last:border-b-0">
                    <Link to={`/app/vendas/${o.id}`} className={row}>
                      <span className="min-w-0 flex-1">
                        <span className="nums block font-semibold" title={o.number}>{shortNumber(o.number)}</span>
                        <span className="block text-[13px] text-tinta-2"><Stamp at={o.createdAt} />{o.payment?.counterMethod && `, ${methodLabel[o.payment.counterMethod]}`}</span>
                      </span>
                      <span className="flex flex-col items-end gap-0.5 sm:flex-row-reverse sm:items-center sm:gap-6"><SaleTag status={o.status} /><span className="nums font-semibold">{formatCents(o.totalCents)}</span></span>
                      <ChevronRight aria-hidden className="size-4 shrink-0 text-tinta-2 max-sm:hidden" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}
    </>
  )
}
