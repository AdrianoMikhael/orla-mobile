import { useEffect, useRef, useState } from 'react'
import { ApiError } from '@/api/client'
import { useCommands, useIntentKey } from '@/api/commands'
import { readCustomerContact } from '@/api/queries'
import type { Customer, CustomerContact } from '@/api/types'
import { FormError, Notice } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { DialogForm } from '@/components/ui/DialogForm'
import { TextField } from '@/components/ui/Field'
import { Modal, useModal } from '@/components/ui/Modal'
import { formatCpf, normalizeTaxId, taxIdKind } from '@/domain/tax-id'
import { isEmail } from '@/features/gestao/checks'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { toUserError, type UserError } from '@/lib/user-error'
import { hasAreaCode } from './customer'

const inUse: Record<string, { field: 'cpf' | 'phone'; what: string }> = { CUSTOMER_CPF_IN_USE: { field: 'cpf', what: 'Este CPF' }, CUSTOMER_PHONE_IN_USE: { field: 'phone', what: 'Este telefone' } }

/** Cadastrar, ou editar quando recebe `seen`. `onSaved` também recebe quem já tinha o CPF ou o telefone, se a pessoa preferir esse cadastro. */
export const CustomerDialog = ({ open, seen, onClose, onSaved }: { open: boolean; seen?: Customer; onClose: () => void; onSaved?: (id: string) => void }) => (
  <Modal open={open} onClose={onClose} title={!seen ? 'Novo cliente' : seen.complete ? 'Editar cliente' : 'Completar cadastro'}><Form seen={seen} onSaved={onSaved} /></Modal>
)

function Form({ seen, onSaved }: { seen?: Customer; onSaved?: (id: string) => void }) {
  const { createCustomer, updateCustomer } = useCommands()
  const { close } = useModal()
  // Repetir depois de uma resposta perdida devolve o mesmo cadastro, e não um aviso de CPF repetido.
  const once = useIntentKey('cliente')
  const state = useFormErrors()
  const { f, field, set } = useFields({ name: seen?.name ?? '', phone: '', email: '', cpf: '' }, state)
  // Ler o contato fica registrado: só quando pedido.
  const [contact, setContact] = useState<CustomerContact | null>(seen ? null : {})
  const [reading, setReading] = useState(false)
  const [failed, setFailed] = useState<UserError | null>(null)
  const saved = useRef(seen?.id ?? '')
  const [owner, setOwner] = useState<{ id: string; name: string; field: 'cpf' | 'phone'; value: string } | null>(null)

  async function open(id: string) {
    setReading(true)
    setFailed(null)
    try {
      const found = await readCustomerContact(id)
      set('email', found.email ?? '')
      set('phone', found.phone ?? '')
      set('cpf', formatCpf(found.cpf ?? ''))
      setContact(found)
    } catch (error) {
      setFailed(toUserError(error))
    }
    setReading(false)
  }
  // Quem abre um cadastro incompleto veio preencher o que falta: o contato já aparece.
  const missing = useRef(seen && !seen.complete ? seen.id : null)
  useEffect(() => {
    if (missing.current) void open(missing.current)
    missing.current = null
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só ao abrir
  }, [])

  async function save() {
    const name = f.name.trim()
    const cpf = normalizeTaxId(f.cpf)
    state.check({
      name: name.length < 2 && 'Informe o nome.',
      ...(contact && {
        phone: !hasAreaCode(f.phone) && 'Informe o telefone com DDD.',
        email: !isEmail(f.email) && 'Informe um e-mail válido.',
        cpf: taxIdKind(cpf) !== 'CPF' && (cpf ? 'Confira o CPF: algum número não bate.' : 'Informe o CPF.'),
      }),
    })
    const next = { phone: f.phone.trim(), email: f.email.trim().toLowerCase(), cpf }
    try {
      if (seen) {
        await updateCustomer(seen.id, {
          ...(name !== seen.name && { name }),
          ...(contact && (contact.phone !== next.phone || contact.email !== next.email || contact.cpf !== next.cpf) && { contact: next }),
        })
      } else saved.current = (await once((key) => createCustomer({ name, contact: next }, key))).id
    } catch (error) {
      const taken = error instanceof ApiError ? inUse[error.code] : undefined
      if (taken) {
        const found = ((error as ApiError).details as { customer?: { id: string; name: string } } | undefined)?.customer
        setOwner(found ? { ...found, field: taken.field, value: f[taken.field] } : null)
        state.check({ [taken.field]: `${taken.what} já é de ${found?.name ?? 'outro cliente'}.` })
      }
      throw error
    }
  }

  return (
    <DialogForm
      state={state} save={save} notice={[seen ? 'Cliente salvo' : 'Cliente cadastrado', f.name.trim()]} onSaved={() => onSaved?.(saved.current)}
      action={seen ? { label: 'Salvar', disabled: reading, pendingLabel: 'Salvando', successLabel: 'Salvo' } : { label: 'Cadastrar', pendingLabel: 'Cadastrando', successLabel: 'Cadastrado' }}
    >
      <TextField label="Nome" maxLength={160} autoComplete="off" {...field('name')} />
      {contact
        ? <>
          <TextField label="CPF" inputMode="numeric" hint="Fica protegido e sai na nota pela metade." maxLength={18} {...field('cpf')} onChange={(e) => set('cpf', e.target.selectionEnd === e.target.value.length ? formatCpf(e.target.value) : e.target.value)} onBlur={() => { if (formatCpf(f.cpf) !== f.cpf) set('cpf', formatCpf(f.cpf)) }} />
          <TextField label="Telefone" type="tel" hint="Com DDD." maxLength={30} {...field('phone')} />
          <TextField label="E-mail" type="email" maxLength={320} {...field('email')} />
          {onSaved && owner && f[owner.field] === owner.value && <Notice action={<Button onClick={() => { close(); onSaved(owner.id) }}>Usar este cadastro</Button>}>{owner.name} já está no cadastro.</Notice>}
        </>
        : seen && <div className="space-y-2">
          <Button disabled={reading} onClick={() => void open(seen.id)}>{reading ? 'Abrindo contato' : 'Ver e mudar contato'}</Button>
          <p className="text-[13px] text-tinta-2">A consulta fica na auditoria.</p>
          <FormError error={failed} />
        </div>}
    </DialogForm>
  )
}

export const EraseDialog = ({ customer, open, onClose }: { customer: Customer; open: boolean; onClose: () => void }) => (
  <Modal open={open} onClose={onClose} title="Remover cliente" description={customer.name}><Erase customer={customer} /></Modal>
)

function Erase({ customer }: { customer: Customer }) {
  const { eraseCustomer } = useCommands()
  const state = useFormErrors()
  return (
    <DialogForm state={state} save={() => eraseCustomer(customer.id)} notice={['Dados removidos']} action={{ label: 'Deslize para remover', pendingLabel: 'Removendo', successLabel: 'Removido', tone: 'perigo', slide: true }}>
      <Notice tone="perigo">Nome, CPF, telefone e e-mail serão apagados. Não dá para desfazer.</Notice>
      <p className="text-tinta-2">As vendas continuam, sem dizer de quem são.</p>
    </DialogForm>
  )
}
