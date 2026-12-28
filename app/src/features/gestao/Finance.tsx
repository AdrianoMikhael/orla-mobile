import { useFinance } from '@/api/queries'
import type { Method } from '@/api/types'
import { useNow } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { Empty, Notice } from '@/components/ui/Bits'
import { TextField } from '@/components/ui/Field'
import { BigFacts } from '@/components/ui/Fold'
import { Panel } from '@/components/ui/Panel'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { count, methodLabel } from '@/domain/labels'
import { formatFullDate, localDateOf } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'
import { byMethod, formatBigCents, instants, periodDays, periods, share, type Period } from './totals'

const periodLabel: Record<Period, string> = { hoje: 'Hoje', 7: '7 dias', 30: '30 dias', datas: 'Escolher datas' }
const nameOf = (method: Method | null) => (method ? methodLabel[method] : 'Sem forma registrada')

export function Finance() {
  const today = localDateOf(useNow())
  const { values, set } = useFilters({ periodo: 'hoje', de: '', ate: '' })
  const period = oneOf(values.periodo, periods, 'hoje')
  const days = periodDays(period, today, values.de, values.ate)
  return (
    <>
      <ViewTabs className="mb-4" label="Período" value={period} onChange={(v) => set('periodo', v)} options={periods.map((value) => ({ value, label: periodLabel[value] }))} />
      {period === 'datas' && (
        <div className="mb-4 grid max-w-md items-start gap-3 sm:grid-cols-2">
          <TextField label="De" type="date" max={today} value={days.from} onChange={(e) => set('de', e.target.value)} />
          <TextField label="Até" type="date" max={today} value={days.to} onChange={(e) => set('ate', e.target.value)} />
        </div>
      )}
      {days.problem ? <Notice>{days.problem}</Notice> : <Totals from={days.from} to={days.to} />}
    </>
  )
}

function Totals({ from, to }: { from: string; to: string }) {
  const query = useFinance(instants(from, to))
  const data = query.data
  const totals = data ? byMethod(data.groups) : []
  const top = totals[0]?.received ?? 0n
  return (
    <>
      <Loading of={query} what="o financeiro" />
      {data && (
        <div aria-busy={query.isPlaceholderData} className="space-y-6">
          <Panel title={from === to ? formatFullDate(from) : `${formatFullDate(from)} a ${formatFullDate(to)}`}>
            <BigFacts items={[['Entrou', formatBigCents(data.receivedCents)], ['Devolvido', formatBigCents(data.refundedCents)], ['Entrou menos devolvido', formatBigCents(data.netCents), data.netCents.startsWith('-')]]} />
            <dl className="mt-4 max-w-xl space-y-1 text-[14px] text-tinta-2">
              <div><dt className="inline font-semibold text-tinta">Entrou: </dt><dd className="inline">pagamentos recebidos nestes dias.</dd></div>
              <div><dt className="inline font-semibold text-tinta">Devolvido: </dt><dd className="inline">dinheiro devolvido nestes dias, mesmo de venda anterior.</dd></div>
              <div><dt className="inline font-semibold text-tinta">Entrou menos devolvido: </dt><dd className="inline">a diferença entre os dois. Não é lucro: falta tirar o custo das mercadorias e as despesas.</dd></div>
            </dl>
          </Panel>
          {data.historicalRefundsWithoutDate > 0 && <Notice>{count(data.historicalRefundsWithoutDate, 'devolução antiga não tem data', 'devoluções antigas não têm data')} e não aparece em Devolvido.</Notice>}
          {totals.length === 0 ? <Empty title="Nada neste período">Escolha outros dias.</Empty> : (
            <div className="grid items-start gap-6 lg:grid-cols-2">
              <Panel title="Entrou por forma de pagamento">
                <ul className="space-y-3">
                  {totals.map((t) => (
                    <li key={t.method ?? 'online'}>
                      <p className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-medium">{nameOf(t.method)}</span><span className="nums font-semibold">{formatBigCents(t.received)}</span></p>
                      <span aria-hidden className="mt-1 block h-3 rounded-full bg-sulco"><span className="block h-full rounded-full bg-azul" style={{ width: `${share(t.received, top)}%` }} /></span>
                    </li>
                  ))}
                </ul>
              </Panel>
              <Panel title="Em tabela">
                <table className="nums w-full text-[14px]">
                  <caption className="sr-only">Recebido e devolvido por forma de pagamento</caption>
                  <thead><tr className="border-b border-linha text-left text-tinta-2"><th scope="col" className="py-2 font-medium">Forma</th><th scope="col" className="py-2 pl-2 text-right font-medium">Entrou</th><th scope="col" className="py-2 pl-2 text-right font-medium">Devolvido</th></tr></thead>
                  <tbody>
                    {totals.map((t) => (
                      <tr key={t.method ?? 'online'} className="border-b border-linha last:border-b-0">
                        <th scope="row" className="py-2.5 text-left font-medium">{nameOf(t.method)}</th>
                        <td className="py-2.5 pl-2 text-right">{formatBigCents(t.received)}<span className="block text-[12px] text-tinta-2">{count(t.receipts, 'vez', 'vezes')}</span></td>
                        <td className="py-2.5 pl-2 text-right">{formatBigCents(t.refunded)}<span className="block text-[12px] text-tinta-2">{count(t.refunds, 'vez', 'vezes')}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            </div>
          )}
        </div>
      )}
    </>
  )
}
