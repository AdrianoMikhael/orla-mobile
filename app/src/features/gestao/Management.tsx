import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { useUser } from '@/app/data-context'
import { GoodArt } from '@/components/art/GoodArt'
import { Page } from '@/components/ui/Bits'
import { ViewTabs } from '@/components/ui/ViewTabs'
import { can, type Action } from '@/domain/rules'
import { oneOf } from '@/lib/filters'
import { Audit } from './Audit'
import { Catalog } from './Catalog'
import { Finance } from './Finance'
import { Invoices } from './Invoices'
import { Summary } from './Summary'
import { Team } from './Team'

const tabs = [
  { value: 'resumo', label: 'Resumo', needs: 'painel', lead: 'O dia da loja em números.', View: Summary },
  { value: 'financeiro', label: 'Financeiro', needs: 'financeiro', lead: 'O que entrou e o que voltou em cada período.', View: Finance },
  { value: 'notas', label: 'Notas', needs: 'notas', lead: 'As notas emitidas e os dados da loja que saem nelas.', View: Invoices },
  { value: 'catalogo', label: 'Catálogo', needs: 'catalogo', lead: 'Categorias, fornecedores e produtos.', View: Catalog },
  { value: 'equipe', label: 'Equipe', needs: 'equipe', lead: 'Quem entra no sistema e quem já trabalhou nele.', View: Team },
  { value: 'auditoria', label: 'Auditoria', needs: 'auditoria', lead: 'Quem fez o quê, e quando.', View: Audit },
] as const satisfies readonly { value: string; label: string; needs: Action; lead: string; View: () => ReactNode }[]

export function Management() {
  const { role } = useUser()
  const [params, setParams] = useSearchParams()
  const allowed = tabs.filter((t) => can(role, t.needs))
  const current = oneOf(params.get('aba') ?? '', allowed.map((t) => t.value), 'resumo')
  const { lead, View } = allowed.find((t) => t.value === current) ?? allowed[0]
  return (
    <Page title="Gestão" lead={lead} art={<GoodArt kind="caixa" state="alvo" className="w-full" />}>
      {/* Trocar de aba descarta os filtros da anterior. */}
      <ViewTabs className="mb-5" label="Áreas da gestão" value={current} onChange={(aba) => setParams(aba === 'resumo' ? {} : { aba }, { preventScrollReset: true })} options={allowed.map(({ value, label }) => ({ value, label }))} />
      <View />
    </Page>
  )
}
