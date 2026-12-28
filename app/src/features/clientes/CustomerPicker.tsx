import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useCustomers } from '@/api/queries'
import type { Customer } from '@/api/types'
import { Loading } from '@/app/Fallbacks'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useDebounced } from '@/lib/debounced'
import { CustomerRow } from './CustomerRow'

/** Escolha do cliente durante a venda. */
export const CustomerPicker = ({ open, onClose, onPick, onNew }: { open: boolean; onClose: () => void; onPick: (customer: Customer) => void; onNew: () => void }) => (
  <Modal open={open} onClose={onClose} title="Escolher cliente"><Body onPick={onPick} onNew={onNew} /></Modal>
)

function Body({ onPick, onNew }: { onPick: (customer: Customer) => void; onNew: () => void }) {
  const [text, setText] = useState('')
  const search = useDebounced(text.trim())
  const customers = useCustomers(search, 10)
  const rows = customers.data?.pages.flatMap((p) => p.data) ?? []
  const stale = customers.isPlaceholderData || search !== text.trim()
  return (
    <div>
      <TextField type="search" label="Buscar cliente" hint="Nome, CPF, telefone com DDD ou os 4 últimos números do telefone." maxLength={100} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-3"><Loading of={customers} what="os clientes" /></div>
      <p role="status" className="py-2 text-tinta-2 empty:hidden">{customers.data && !stale && !rows.length ? 'Nenhum cliente encontrado.' : null}</p>
      <ul aria-busy={stale} className={stale ? 'opacity-60' : undefined}>{rows.map((c) => <CustomerRow key={c.id} customer={c} onPick={() => onPick(c)} />)}</ul>
      <div className="mt-3 flex flex-wrap gap-3">
        <Button tone="tinta" icon={<Plus aria-hidden />} onClick={onNew}>Novo cliente</Button>
        {customers.hasNextPage && <Button disabled={customers.isFetchingNextPage} onClick={() => void customers.fetchNextPage()}>{customers.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
      </div>
    </div>
  )
}
