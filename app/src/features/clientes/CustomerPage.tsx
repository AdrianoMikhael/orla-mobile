import { Pencil, Phone, Plus, UserRoundX } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { ApiError } from '@/api/client'
import { readCustomerContact, useCustomer, useLoyalty, useSales } from '@/api/queries'
import type { Customer, CustomerContact } from '@/api/types'
import { useUser } from '@/app/data-context'
import { Loading, Missing } from '@/app/Fallbacks'
import { Back, FormError, Notice, PageTitle, Row, Stage, Stamp } from '@/components/ui/Bits'
import { BlurText } from '@/components/ui/BlurText'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Fact } from '@/components/ui/Fold'
import { Panel } from '@/components/ui/Panel'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { pointsText } from '@/domain/discount'
import { shortNumber } from '@/domain/labels'
import { can } from '@/domain/rules'
import { formatCpf } from '@/domain/tax-id'
import { SaleRow } from '@/features/vendas/Sales'
import { useRouteDialog } from '@/lib/route-dialog'
import { toUserError, type UserError } from '@/lib/user-error'
import { phoneEnd, purchases } from './customer'
import { CustomerDialog, EraseDialog } from './dialogs'

export function CustomerPage() {
  const { customerId = '' } = useParams()
  const customer = useCustomer(customerId)
  if (customer.error instanceof ApiError && (customer.error.status === 404 || customer.error.status === 400)) return <Missing what="Este cliente" to="/app/clientes" label="Ir para os clientes" />
  if (!customer.data) return <div className="mx-auto w-full max-w-[1400px] px-4 pt-32 md:px-6 xl:px-8"><Loading of={customer} what="o cliente" /></div>
  return <Sheet key={customerId} customer={customer.data} />
}

function Sheet({ customer }: { customer: Customer }) {
  const { role } = useUser()
  const [dialog, setDialog] = useRouteDialog<'editar' | 'remover'>()
  const erased = customer.erasedAt !== null
  return (
    <>
      <Stage quiet className="relative">
        <div className="grid items-end gap-x-10 gap-y-5 pb-7 md:grid-cols-[minmax(0,1fr)_minmax(260px,340px)]">
          <div className="min-w-0">
            <Back to="/app/clientes">Clientes</Back>
            <PageTitle name={customer.name} className="text-[32px] leading-[1.06] font-bold wrap-anywhere lg:text-[44px]"><BlurText key={customer.name}>{customer.name}</BlurText></PageTitle>
            <p className="nums mt-1.5 text-[#c8d3e6]">{erased ? 'Os dados pessoais foram apagados.' : `${phoneEnd(customer)}, ${purchases(customer.salesCount).toLocaleLowerCase('pt-BR')}`}</p>
            {!erased && <div className="mt-5 flex flex-wrap items-center gap-3">
              <ButtonLink tone="ouro" size="lg" icon={<Plus aria-hidden />} to={`/app/vendas/nova?cliente=${customer.id}`}>Vender</ButtonLink>
              <Button tone="noite" size="lg" icon={<Pencil aria-hidden />} onClick={() => setDialog('editar')}>Editar</Button>
            </div>}
          </div>
          <GlassCard tint={0.5} className="rounded-[30px] p-5 text-fundo">
            <p className="text-[#c8d3e6]">Saldo</p>
            <p className="nums font-titulo text-[38px] leading-tight font-bold">{pointsText(customer.points)}</p>
            <p className="mt-1 text-[14px] text-[#c8d3e6]">1 ponto a cada R$ 10,00 pagos.</p>
          </GlassCard>
        </div>
      </Stage>
      <div className="mx-auto w-full max-w-[1400px] px-4 pt-6 pb-20 max-md:pb-32 md:px-6 xl:px-8">
        {!erased && !customer.complete && <div className="mb-6"><Notice action={<Button tone="tinta" onClick={() => setDialog('editar')}>Completar cadastro</Button>}>Para vender a este cliente, faltam dados: telefone, e-mail e CPF são obrigatórios.</Notice></div>}
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <dl className="mr-auto flex flex-wrap items-center gap-x-8 gap-y-3 text-[15px]">
            <Fact label="No cadastro desde"><Stamp at={customer.createdAt} /></Fact>
            {customer.lastSaleAt && <Fact label="Última compra"><Stamp at={customer.lastSaleAt} /></Fact>}
          </dl>
          {!erased && can(role, 'removerCliente') && <Button tone="perigo" icon={<UserRoundX aria-hidden />} onClick={() => setDialog('remover')}>Remover</Button>}
        </div>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <Purchases customer={customer} />
          <div className="grid gap-6">
            {!erased && <ContactPanel id={customer.id} />}
            <Points id={customer.id} />
          </div>
        </div>
      </div>
      <CustomerDialog open={dialog === 'editar'} seen={customer} onClose={() => setDialog(null)} />
      <EraseDialog open={dialog === 'remover'} customer={customer} onClose={() => setDialog(null)} />
    </>
  )
}

function Purchases({ customer }: { customer: Customer }) {
  const { role } = useUser()
  const sales = useSales({ customerId: customer.id })
  const rows = sales.data?.pages.flatMap((p) => p.data) ?? []
  return (
    <Panel title="Compras">
      <Loading of={sales} what="as compras" />
      {sales.data && !rows.length && <p className="text-tinta-2">{customer.salesCount ? 'As compras foram com outro vendedor.' : 'As compras aparecem aqui.'}</p>}
      <ul className="-mx-2">{rows.map((sale) => <SaleRow key={sale.id} sale={sale} dated />)}</ul>
      {role === 'STAFF' && rows.length > 0 && rows.length < customer.salesCount && !sales.hasNextPage && <p className="mt-2 text-[13px] text-tinta-2">Você vê só as vendas que registrou.</p>}
      {sales.hasNextPage && <Button className="mt-3" disabled={sales.isFetchingNextPage} onClick={() => void sales.fetchNextPage()}>{sales.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
    </Panel>
  )
}

/** O contato só aparece quando pedido, porque a leitura fica na auditoria. */
function ContactPanel({ id }: { id: string }) {
  const [contact, setContact] = useState<CustomerContact | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<UserError | null>(null)
  async function read() {
    setBusy(true)
    setFailed(null)
    try { setContact(await readCustomerContact(id)) } catch (error) { setFailed(toUserError(error)) }
    setBusy(false)
  }
  return (
    <Panel title="Contato">
      {contact
        ? contact.phone || contact.email || contact.cpf
          ? <dl>
            {contact.phone && <Row label="Telefone"><a className="underline underline-offset-3" href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}>{contact.phone}</a></Row>}
            {contact.email && <Row label="E-mail"><a className="underline underline-offset-3" href={`mailto:${contact.email}`}>{contact.email}</a></Row>}
            {contact.cpf && <Row label="CPF">{formatCpf(contact.cpf)}</Row>}
          </dl>
          : <p className="text-tinta-2">Nenhum contato no cadastro.</p>
        : <>
          <Button icon={<Phone aria-hidden />} disabled={busy} onClick={() => void read()}>{busy ? 'Abrindo contato' : 'Ver contato'}</Button>
          <p className="mt-2 text-[13px] text-tinta-2">A consulta fica na auditoria.</p>
          <div className="mt-3 empty:hidden"><FormError error={failed} /></div>
        </>}
    </Panel>
  )
}

function Points({ id }: { id: string }) {
  const entries = useLoyalty(id)
  const rows = entries.data?.pages.flatMap((p) => p.data) ?? []
  return (
    <Panel title="Pontos">
      <Loading of={entries} what="os pontos" />
      {entries.data && !rows.length && <p className="text-tinta-2">Nenhum ponto ainda.</p>}
      <ul>
        {rows.map((entry) => (
          <li key={entry.id} className="flex items-center justify-between gap-3 border-b border-linha py-2.5 last:border-b-0">
            <div className="min-w-0">
              <p className="font-medium">{entry.kind === 'EARN' ? 'Compra' : 'Devolução'}{entry.order && <>, <Link to={`/app/vendas/${entry.order.id}`} className="nums underline decoration-borda underline-offset-3" title={entry.order.number}>{shortNumber(entry.order.number)}</Link></>}</p>
              <p className="text-[13px] text-tinta-2"><Stamp at={entry.createdAt} /></p>
            </div>
            <p className={`nums shrink-0 font-bold ${entry.points > 0 ? 'text-ok' : 'text-perigo'}`}>{entry.points > 0 ? '+' : '−'}{Math.abs(entry.points).toLocaleString('pt-BR')}</p>
          </li>
        ))}
      </ul>
      {entries.hasNextPage && <Button className="mt-3" disabled={entries.isFetchingNextPage} onClick={() => void entries.fetchNextPage()}>{entries.isFetchingNextPage ? 'Carregando' : 'Mostrar mais'}</Button>}
    </Panel>
  )
}
