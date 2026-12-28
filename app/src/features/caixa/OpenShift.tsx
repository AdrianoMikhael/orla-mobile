import { useCommands } from '@/api/commands'
import { DialogForm } from '@/components/ui/DialogForm'
import { MoneyField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { parseCents } from '@/domain/money'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'

/** Abre o caixa de quem está usando. Vender, devolver e registrar ocorrência dependem dele. */
export const OpenShift = ({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved?: () => void }) => (
  <Modal open={open} onClose={onClose} title="Abrir caixa" description="Conte o dinheiro da gaveta antes de começar."><Body onSaved={onSaved} /></Modal>
)

function Body({ onSaved }: { onSaved?: () => void }) {
  const { openShift } = useCommands()
  const state = useFormErrors()
  const { f, field } = useFields({ openingCashCents: '' }, state)
  async function save() {
    const cents = parseCents(f.openingCashCents)
    state.check({ openingCashCents: cents === null && 'Informe o valor da gaveta. Pode ser 0,00.' })
    await openShift(cents ?? 0)
  }
  return (
    <DialogForm state={state} save={save} action={{ label: 'Abrir caixa', pendingLabel: 'Abrindo', successLabel: 'Caixa aberto' }} onSaved={onSaved}>
      <MoneyField label="Dinheiro na gaveta" hint="Só notas e moedas. Pix e cartão começam em zero." {...field('openingCashCents')} />
    </DialogForm>
  )
}
