import { Link } from 'react-router'
import { useAudit, useCategories, useItems, usePersonName, useProducts, useSuppliers, useTeam } from '@/api/queries'
import { useNow } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { Empty } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { formatCents } from '@/domain/money'
import { itemName } from '@/domain/labels'
import { formatDayLabel, localDateOf, localTimeOf } from '@/domain/time'
import { oneOf, useFilters } from '@/lib/filters'
import { actionLabel, isAccess } from './actions'

const views = ['tudo', 'mudancas', 'descontos', 'acessos'] as const
const asked = { tudo: undefined, mudancas: 'changes', descontos: 'discounts', acessos: 'access' } as const

export function Audit() {
  const person = usePersonName()
  const today = localDateOf(useNow())
  const { values, set } = useFilters({ ver: 'tudo' })
  const view = oneOf(values.ver, views, 'tudo')
  const query = useAudit(asked[view])
  // Nome do que foi mexido, quando a lista dele está à mão.
  const team = useTeam().data?.data
  const categories = useCategories().data?.data
  const products = useProducts().data?.data
  const suppliers = useSuppliers().data?.data
  const items = useItems().data?.data
  const names = new Map<string, string>([...(team ?? []), ...(categories ?? []), ...(products ?? []), ...(suppliers ?? [])].map((r) => [r.id, r.name]))
  for (const item of items ?? []) names.set(item.id, itemName(item))

  const all = query.data?.pages.flatMap((p) => p.data) ?? []
  const stale = query.isPlaceholderData
  const byDay = Map.groupBy(all, (log) => localDateOf(log.createdAt))

  return (
    <>
      <ViewTabs className="mb-4" label="Tipo de ação" value={view} onChange={(v) => set('ver', v)} options={[{ value: 'tudo', label: 'Tudo' }, { value: 'mudancas', label: 'Mudanças' }, { value: 'descontos', label: 'Descontos' }, { value: 'acessos', label: 'Entradas e senhas' }]} />
      <Loading of={query} what="a auditoria" />
      {query.data && !all.length && <Empty title="Nenhum registro aqui" />}
      <div aria-busy={stale} className={stale ? 'opacity-60' : undefined}>
      {[...byDay].map(([day, list]) => (
        <section key={day} className="mb-5">
          <h2 className="mb-2 text-[18px] font-bold first-letter:uppercase">{formatDayLabel(day, today)}</h2>
          <ul className="rounded-painel bg-superficie px-4 py-1 sm:px-5">
            {list.map((log) => {
              const subject = log.entityId === log.actorUserId ? undefined : names.get(log.entityId)
              return (
                <li key={log.id} className="flex items-baseline gap-4 border-b border-linha py-3 last:border-b-0">
                  <time dateTime={log.createdAt} className="nums w-12 shrink-0 text-[14px] text-tinta-2">{localTimeOf(log.createdAt)}</time>
                  <p className="min-w-0 flex-1 wrap-anywhere">
                    <span className="font-semibold">{actionLabel(log.action)}</span>{subject && <>: {subject}</>}
                    {log.discountCents !== null && <>{' com '}<Link className="font-semibold text-azul-texto underline underline-offset-2" to={`/app/vendas/${log.entityId}`}><span className="nums">{formatCents(log.discountCents)}</span> de desconto</Link></>}
                    <span className="block text-[13px] text-tinta-2">{log.actorUserId ? person(log.actorUserId) : isAccess(log.action) ? 'Sem conta identificada' : 'Sistema'}</span>
                  </p>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      </div>
      {query.hasNextPage && <Button disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
    </>
  )
}
