import { useState, type ReactNode } from 'react'
import type { useFormErrors } from '@/lib/form'
import { notify } from '@/lib/notify'
import { Changed, FormError } from './Bits'
import { Button } from './Button'
import { ConfirmAction, type ConfirmActionProps } from './ConfirmAction'
import { useModal } from './Modal'

type Notice = [title: string, description?: string]
export type FormState = ReturnType<typeof useFormErrors>

/** Moldura dos diálogos: segura o painel durante a gravação e só o fecha com o vidro em repouso. */
export function DialogForm({ state: { form, general, fail }, changed = false, sync, save, action, dismiss = 'Voltar', notice, onSaved, children }: {
  state: FormState
  /** O registro mudou no servidor com o painel aberto; `sync` adota os dados atuais. */
  changed?: boolean
  sync?: () => void
  /** Deve rejeitar quando nada foi gravado. */
  save: () => Promise<unknown>
  action: Pick<ConfirmActionProps, 'icon' | 'pendingLabel' | 'successLabel' | 'tone' | 'disabled' | 'slide' | 'sweep'> & { label: string }
  dismiss?: string
  /** Aviso no alto da tela depois de gravar: o que aconteceu e com quê. */
  notice?: Notice | (() => Notice)
  /** Depois de fechar, já com o efeito terminado. */
  onSaved?: () => void
  children: ReactNode
}) {
  const { hold, close } = useModal()
  const [done, setDone] = useState(false)
  const { label, ...rest } = action
  return (
    <form ref={form} noValidate onSubmit={(e) => e.preventDefault()}>
      {changed && <div className="mb-5"><Changed show onSync={() => sync?.()} /></div>}
      <fieldset disabled={done} className="min-w-0 space-y-5">{children}</fieldset>
      {/* Preso ao rodapé: em tela baixa, a ação não fica escondida depois da rolagem. */}
      <div className="sticky -bottom-[calc(20px+env(safe-area-inset-bottom))] z-20 sm:-bottom-7 -mx-5 mt-2 -mb-[calc(20px+env(safe-area-inset-bottom))] space-y-4 bg-linear-to-t from-superficie from-80% to-transparent px-5 pt-5 pb-[calc(16px+env(safe-area-inset-bottom))] sm:-mx-7 sm:-mb-7 sm:px-7 sm:pb-5">
        <FormError error={general} />
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmAction
            {...rest}
            onRun={async () => {
              hold(true)
              await save()
              setDone(true)
            }}
            onError={(e) => { hold(false); fail(e) }}
            onFinished={() => { close(); if (notice) notify(...(typeof notice === 'function' ? notice() : notice)); onSaved?.() }}
          >
            {label}
          </ConfirmAction>
          {!done && <Button tone="texto" onClick={close}>{dismiss}</Button>}
        </div>
      </div>
    </form>
  )
}
