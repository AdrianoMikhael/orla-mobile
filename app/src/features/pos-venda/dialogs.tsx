import { useCommands } from '@/api/commands'
import type { Warranty, WarrantyStatus } from '@/api/types'
import { DialogForm } from '@/components/ui/DialogForm'
import { TextAreaField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'

export type Closing = Extract<WarrantyStatus, 'COMPLETED' | 'REJECTED' | 'CANCELLED'>

const texts: Record<Closing, { title: string; description: string; label: string; slide: string; pending: string; done: string }> = {
  COMPLETED: { title: 'Concluir garantia', description: 'Conte como o atendimento terminou. Depois de encerrar, não muda.', label: 'O que foi feito', slide: 'Deslize para concluir', pending: 'Concluindo', done: 'Concluída' },
  REJECTED: { title: 'Recusar garantia', description: 'A recusa não pode ser desfeita.', label: 'Motivo da recusa', slide: 'Deslize para recusar', pending: 'Recusando', done: 'Recusada' },
  CANCELLED: { title: 'Cancelar garantia', description: 'O cancelamento não pode ser desfeito.', label: 'Motivo do cancelamento', slide: 'Deslize para cancelar', pending: 'Cancelando', done: 'Cancelada' },
}

export const CloseWarrantyDialog = ({ warranty, to, onClose }: { warranty: Warranty; to: Closing | null; onClose: () => void }) => (
  <Modal open={to !== null} onClose={onClose} title={to ? texts[to].title : ''} description={to && texts[to].description}>
    {to && <Body id={warranty.id} to={to} />}
  </Modal>
)

function Body({ id, to }: { id: string; to: Closing }) {
  const { moveWarranty } = useCommands()
  const state = useFormErrors()
  const { f, field } = useFields({ resolution: '' }, state)
  const text = texts[to]
  async function save() {
    const resolution = f.resolution.trim()
    state.check({ resolution: (resolution.length < 5 || resolution.length > 500) && 'Escreva com 5 a 500 letras.' })
    await moveWarranty(id, to, resolution)
  }
  return (
    <DialogForm state={state} save={save} notice={[`Garantia ${text.done.toLocaleLowerCase('pt-BR')}`]} action={{ label: text.slide, pendingLabel: text.pending, successLabel: text.done, tone: to === 'COMPLETED' ? 'tinta' : 'perigo', slide: true }}>
      <TextAreaField label={text.label} hint="Não anote senha nem documento." rows={4} maxLength={500} {...field('resolution')} />
    </DialogForm>
  )
}
