import { Ban, CircleCheck } from 'lucide-react'
import { useTeam } from '@/api/queries'
import { useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { Status } from '@/components/ui/Bits'
import { roleLabel } from '@/domain/labels'

/** Só o proprietário entra. Quem já trabalhou no sistema fica na lista, porque as vendas e o caixa antigos são dessas pessoas. */
export function Team() {
  const me = useUser()
  const query = useTeam()
  const enters = (p: { role: string; status: string }) => p.role === 'ADMIN' && p.status === 'ACTIVE'
  const people = [...(query.data?.data ?? [])].sort((a, b) => Number(enters(b)) - Number(enters(a)) || a.name.localeCompare(b.name, 'pt-BR'))
  return (
    <>
      <h2 className="text-[22px] font-bold">Pessoas</h2>
      <p className="mt-1 mb-4 text-tinta-2">Só proprietários entram. Os outros nomes ficam para mostrar quem fez as vendas antigas.</p>
      <Loading of={query} what="a equipe" />
      {query.data && (
        <ul className="rounded-painel bg-superficie px-4 py-1 sm:px-5">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-linha py-3.5 last:border-b-0">
              <div className="min-w-0 flex-1 basis-56">
                <p className="leading-tight font-bold wrap-anywhere">{p.name}{p.id === me.id && <span className="font-normal text-tinta-2"> (você)</span>}</p>
                <p className="text-[13px] wrap-anywhere text-tinta-2">{p.email}</p>
              </div>
              <p className="w-28 text-[14px] font-medium">{roleLabel[p.role]}</p>
              <Status icon={enters(p) ? CircleCheck : Ban} tone={enters(p) ? 'ok' : 'neutro'} className="w-40">{enters(p) ? 'Entra no sistema' : 'Sem acesso'}</Status>
            </li>
          ))}
        </ul>
      )}
      {query.data?.more && <p className="mt-3 text-[13px] text-tinta-2">Há mais pessoas fora desta lista.</p>}
    </>
  )
}
