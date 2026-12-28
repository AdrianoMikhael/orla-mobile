import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useCustomers } from '@/api/queries'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Back, Empty, Page } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { useDebounced } from '@/lib/debounced'
import { useRouteDialog } from '@/lib/route-dialog'
import { CustomerRow } from './CustomerRow'
import { CustomerDialog } from './dialogs'

/** A última busca, para voltar da página do cliente. Fica só na memória: nome e telefone não vão para o endereço. */
let last = ''

export function Customers() {
  const navigate = useNavigate()
  const [text, setText] = useState(last)
  const search = useDebounced(text.trim())
  const customers = useCustomers(search)
  const [creating, setCreating] = useRouteDialog<true>()
  const rows = customers.data?.pages.flatMap((p) => p.data) ?? []
  const stale = customers.isPlaceholderData || search !== text.trim()
  return (
    <Page
      title="Clientes" lead="Cadastro, compras e pontos." back={<Back to="/app/vendas">Vendas</Back>}
      actions={<Button tone="ouro" size="lg" icon={<Plus aria-hidden />} onClick={() => setCreating(true)}>Novo cliente</Button>}
      art={<GoodArt kind="fone" state="alvo" className="w-full" />}
    >
      <TextField className="mb-5 max-w-[520px]" type="search" label="Buscar cliente" hint="Nome, CPF, telefone com DDD ou os 4 últimos números do telefone." maxLength={100} value={text} onChange={(e) => { last = e.target.value; setText(last) }} />
      <Loading of={customers} what="os clientes" />
      {customers.data && !stale && !rows.length && (search
        ? <Empty title="Nenhum cliente encontrado" action={<Button onClick={() => setCreating(true)}>Cadastrar cliente</Button>}>Confira o nome ou busque pelo CPF.</Empty>
        : <Empty title="Nenhum cliente ainda" action={<Button onClick={() => setCreating(true)}>Cadastrar cliente</Button>}>Toda venda pede um cliente cadastrado.</Empty>)}
      {rows.length > 0 && <ul aria-busy={stale} className={`rounded-painel bg-superficie px-2 py-1 sm:px-3 ${stale ? 'opacity-60' : ''}`}>{rows.map((c) => <CustomerRow key={c.id} customer={c} to={`/app/clientes/${c.id}`} />)}</ul>}
      {customers.hasNextPage && <Button className="mt-4" disabled={customers.isFetchingNextPage} onClick={() => void customers.fetchNextPage()}>{customers.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
      <CustomerDialog open={creating === true} onClose={() => setCreating(null)} onSaved={(id) => void navigate(`/app/clientes/${id}`)} />
    </Page>
  )
}
