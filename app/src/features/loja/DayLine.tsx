import { Link } from 'react-router'
import { useDashboard, useSales } from '@/api/queries'
import { useNow, useUser } from '@/app/data-context'
import { count } from '@/domain/labels'
import { formatCents, sum } from '@/domain/money'
import { can } from '@/domain/rules'
import { addDays, instantFromLocal, localDateOf } from '@/domain/time'

const Line = ({ children }: { children: React.ReactNode }) => (
  <p className="nums mt-1 min-h-6 text-[#c8d3e6]">{children} <Link to="/app/calendario" className="inline-block py-1 font-semibold whitespace-nowrap text-azul-luz underline-offset-4 hover:underline">Ver no calendário</Link></p>
)

const day = (n: number, cents: number, who: string, more?: boolean) =>
  n === 0 ? `${who}: nenhuma venda hoje` : `${who} hoje: ${more ? 'mais de ' : ''}${count(n, 'venda', 'vendas')}${more ? '' : `, ${formatCents(cents)}`}`

function StoreDay() {
  const { data, error } = useDashboard()
  return <Line>{data ? day(data.paidOrdersToday, data.salesTodayCents, 'Loja') : error ? 'Não deu para ler as vendas de hoje.' : ''}</Line>
}

function MyDay() {
  const today = localDateOf(useNow())
  const { data, error, hasNextPage } = useSales({ from: instantFromLocal(today, '00:00'), to: instantFromLocal(addDays(today, 1), '00:00') }, 50)
  const sales = (data?.pages.flatMap((p) => p.data) ?? []).filter((s) => s.status !== 'CANCELLED' && s.status !== 'REFUNDED')
  return <Line>{data ? day(sales.length, sum(sales.map((s) => s.totalCents)), 'Suas vendas', hasNextPage) : error ? 'Não deu para ler suas vendas de hoje.' : ''}</Line>
}

/** Quanto a loja vendeu hoje. O atendente vê só as próprias vendas. */
export const DayLine = () => (can(useUser().role, 'painel') ? <StoreDay /> : <MyDay />)
