import { useRef } from 'react'
import { useCommands } from '@/api/commands'
import { useCustomer, useStoreProfile } from '@/api/queries'
import type { Invoice, SaleDetail } from '@/api/types'
import { useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { Notice } from '@/components/ui/Bits'
import { ButtonLink } from '@/components/ui/Button'
import { DialogForm } from '@/components/ui/DialogForm'
import { TextAreaField, TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { can } from '@/domain/rules'
import { normalizeTaxId, taxIdKind } from '@/domain/tax-id'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'

export const IssueInvoice = ({ sale, open, onClose, onIssued }: { sale: SaleDetail; open: boolean; onClose: () => void; onIssued: (invoiceId: string) => void }) => (
  <Modal open={open} onClose={onClose} title="Emitir nota" description="Nota da loja, com número próprio."><IssueForm sale={sale} onIssued={onIssued} /></Modal>
)

function IssueForm({ sale, onIssued }: { sale: SaleDetail; onIssued: (invoiceId: string) => void }) {
  const { role } = useUser()
  const { issueInvoice } = useCommands()
  const profile = useStoreProfile()
  const buyer = useCustomer(sale.customer?.id)
  const state = useFormErrors()
  const { f, field } = useFields({ taxId: '' }, state)
  const issued = useRef('')
  if (profile.data === undefined) return <Loading of={profile} what="os dados da loja" />
  if (sale.customer && buyer.data === undefined) return <Loading of={buyer} what="o cliente" />
  const end = buyer.data?.cpfLastFour
  if (profile.data === null) {
    return can(role, 'dadosLoja')
      ? <Notice action={<ButtonLink tone="tinta" to="/app/gestao?aba=notas">Preencher dados da loja</ButtonLink>}>Antes da primeira nota, preencha o CNPJ e o endereço da loja.</Notice>
      : <Notice>Faltam os dados da loja. Peça ao proprietário para preencher em Gestão, Notas.</Notice>
  }
  async function save() {
    const taxId = normalizeTaxId(f.taxId)
    const kind = taxIdKind(taxId)
    state.check({ taxId: taxId !== '' && (!kind ? 'Confira o número: algum dígito não bate.' : !!end && kind !== 'CNPJ' && 'O CPF já vem do cadastro. Aqui, só CNPJ.') })
    issued.current = (await issueInvoice(sale.id, taxId || null)).id
  }
  return (
    <DialogForm state={state} save={save} notice={['Nota emitida']} onSaved={() => onIssued(issued.current)} action={{ label: 'Emitir nota', pendingLabel: 'Emitindo', successLabel: 'Emitida' }}>
      {end && <p>A nota sai com o CPF do cadastro, final {end.slice(0, 2)}-{end.slice(2)}.</p>}
      <TextField label={end ? 'CNPJ' : 'CPF ou CNPJ do cliente'} optional hint={end ? 'Só se a compra for de uma empresa. Entra no lugar do CPF.' : 'Só se a pessoa pedir. Fica protegido e sai na nota pela metade.'} autoComplete="off" maxLength={30} {...field('taxId')} />
      <p className="text-[13px] text-tinta-2">Esta nota é da loja e não tem valor fiscal.</p>
    </DialogForm>
  )
}

export const CancelInvoice = ({ invoice, open, onClose }: { invoice: Invoice; open: boolean; onClose: () => void }) => (
  <Modal open={open} onClose={onClose} title={`Cancelar nota ${invoice.number}`} description="A nota fica guardada como cancelada. A venda continua valendo e pode receber outra."><CancelForm invoice={invoice} /></Modal>
)

function CancelForm({ invoice }: { invoice: Invoice }) {
  const { cancelInvoice } = useCommands()
  const state = useFormErrors()
  const { f, field } = useFields({ reason: '' }, state)
  async function save() {
    const reason = f.reason.trim()
    state.check({ reason: (reason.length < 15 || reason.length > 255) && 'Escreva o motivo com 15 a 255 letras.' })
    await cancelInvoice(invoice.id, reason)
  }
  return (
    <DialogForm state={state} save={save} notice={['Nota cancelada']} action={{ label: 'Cancelar nota', pendingLabel: 'Cancelando', successLabel: 'Cancelada', tone: 'perigo' }}>
      <TextAreaField label="Motivo" rows={3} maxLength={255} {...field('reason')} />
    </DialogForm>
  )
}
