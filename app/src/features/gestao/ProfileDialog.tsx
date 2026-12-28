import { useCommands } from '@/api/commands'
import type { StoreProfile } from '@/api/types'
import { DialogForm } from '@/components/ui/DialogForm'
import { TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { formatCnpj, formatPostalCode, normalizeTaxId, taxIdKind } from '@/domain/tax-id'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'

export const ProfileDialog = ({ open, seen, onClose }: { open: boolean; seen: StoreProfile | null; onClose: () => void }) => (
  <Modal wide open={open} onClose={onClose} title="Dados da loja" description="Saem no alto de cada nota."><Form seen={seen} /></Modal>
)

function Form({ seen }: { seen: StoreProfile | null }) {
  const { saveStoreProfile } = useCommands()
  const state = useFormErrors()
  const at = seen?.address
  const { f, field } = useFields({
    legalName: seen?.legalName ?? '', tradeName: seen?.tradeName ?? '', taxId: seen ? formatCnpj(seen.taxId) : '', stateRegistration: seen?.stateRegistration ?? '', phone: seen?.phone ?? '',
    street: at?.street ?? '', number: at?.number ?? '', complement: at?.complement ?? '', district: at?.district ?? '', city: at?.city ?? '', state: at?.state ?? '', postalCode: at ? formatPostalCode(at.postalCode) : '',
  }, state)
  async function save() {
    const v = Object.fromEntries(Object.entries(f).map(([key, text]) => [key, text.trim()])) as typeof f
    const taxId = normalizeTaxId(v.taxId)
    const postalCode = v.postalCode.replace('-', '')
    state.check({
      legalName: v.legalName.length < 2 && 'Escreva a razão social.',
      taxId: taxIdKind(taxId) !== 'CNPJ' && 'Confira o CNPJ: são 14 caracteres, e os dois últimos precisam bater.',
      stateRegistration: v.stateRegistration !== '' && !/^(?:ISENTO|[0-9A-Z./-]{2,20})$/i.test(v.stateRegistration) && 'Use só números, ou escreva ISENTO.',
      phone: v.phone !== '' && !/^[+()\d\s-]{8,}$/.test(v.phone) && 'Confira o telefone.',
      street: !v.street && 'Escreva a rua.', number: !v.number && 'Escreva o número, ou S/N.', district: !v.district && 'Escreva o bairro.', city: !v.city && 'Escreva a cidade.',
      state: !/^[A-Za-z]{2}$/.test(v.state) && 'Use a sigla, como AL.', postalCode: !/^\d{8}$/.test(postalCode) && 'O CEP tem 8 números.',
    })
    await saveStoreProfile({
      legalName: v.legalName, tradeName: v.tradeName || null, taxId, stateRegistration: v.stateRegistration.toUpperCase() || null, phone: v.phone || null,
      address: { street: v.street, number: v.number, ...(v.complement && { complement: v.complement }), district: v.district, city: v.city, state: v.state.toUpperCase(), postalCode },
    })
  }
  return (
    <DialogForm state={state} save={save} notice={['Dados da loja salvos']} action={{ label: 'Salvar', pendingLabel: 'Salvando', successLabel: 'Salvo' }}>
      <TextField label="Razão social" maxLength={160} {...field('legalName')} />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField label="Nome da loja" optional maxLength={160} {...field('tradeName')} />
        <TextField label="CNPJ" maxLength={18} autoComplete="off" {...field('taxId')} />
        <TextField label="Inscrição estadual" optional hint="Ou ISENTO." maxLength={20} {...field('stateRegistration')} />
        <TextField label="Telefone" type="tel" optional maxLength={20} {...field('phone')} />
        <TextField label="Rua" maxLength={160} {...field('street')} />
        <TextField label="Número" maxLength={20} {...field('number')} />
        <TextField label="Complemento" optional maxLength={80} {...field('complement')} />
        <TextField label="Bairro" maxLength={80} {...field('district')} />
        <TextField label="Cidade" maxLength={80} {...field('city')} />
        <TextField label="Estado" maxLength={2} {...field('state')} />
        <TextField label="CEP" inputMode="numeric" maxLength={9} {...field('postalCode')} />
      </div>
    </DialogForm>
  )
}
