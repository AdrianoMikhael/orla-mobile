import { useRef, useState, type ReactNode } from 'react'
import { GlassActionButton } from '@/components/liquid-glass/glass-action-button'
import { GlassSlideToConfirm } from '@/components/liquid-glass/glass-slide-to-confirm'
import { InvalidForm } from '@/lib/form'
import { glassAtRest } from '@/lib/glass-rest'
import { turnPage } from '@/lib/turn'
import { cx } from './cx'

export interface ConfirmActionProps {
  children: string
  pendingLabel: string
  successLabel: string
  errorLabel?: string
  icon?: ReactNode
  tone?: 'tinta' | 'ouro' | 'perigo'
  disabled?: boolean
  /** Pede um deslize em vez de um toque: para o que não pode acontecer sem querer. */
  slide?: boolean
  /** Fim de um fluxo: a tela seguinte aparece atrás de uma onda. */
  sweep?: boolean
  /** Deve rejeitar quando nada foi gravado: o vidro só mostra sucesso depois do commit. */
  onRun: () => Promise<void>
  onError: (error: unknown) => void
  /** Chamado quando o efeito de sucesso terminou, só se a pessoa ainda estiver na tela. É a hora de fechar ou navegar. */
  onFinished: () => void
  className?: string
}
const fill = { tinta: 'bg-tinta text-fundo', ouro: 'bg-azul-luz text-tinta', perigo: 'bg-perigo text-white' }
/** Tempo para o visto do deslize ser lido antes de a tela mudar. */
const READ_MS = 850

/** A confirmação de um contexto: toque ou deslize, com o mesmo contrato. */
export function ConfirmAction({ children, onRun, onError, onFinished, errorLabel = 'Tentar de novo', tone = 'tinta', slide, sweep, className, icon, pendingLabel, successLabel, disabled }: ConfirmActionProps) {
  const slot = useRef<HTMLSpanElement>(null)
  // Campo faltando não é falha: o botão volta a dizer o que faz, em vez de "Tentar de novo".
  const [invalid, setInvalid] = useState(false)
  const failed = (error: unknown) => {
    setInvalid(error instanceof InvalidForm)
    onError(error)
  }
  const retry = invalid ? children : errorLabel
  const leave = (host: Element | null | undefined) => {
    if (!slot.current) return
    if (sweep && host) turnPage(host, onFinished)
    else onFinished()
  }
  return (
    <span ref={slot} className={slide ? 'block w-full' : 'contents'}>
      {slide ? (
        <GlassSlideToConfirm
          size="lg" className={cx('w-full max-w-[420px]', className)} fillClassName={fill[tone]} errorLabel={retry} {...{ pendingLabel, successLabel, disabled }}
          onConfirm={async () => {
            await onRun()
            setTimeout(() => leave(slot.current?.querySelector('[role="slider"]')), READ_MS)
          }}
          onConfirmError={failed}
        >
          {children}
        </GlassSlideToConfirm>
      ) : (
        <GlassActionButton
          type="submit" size="lg" material="tinted" errorLabel={retry} className={cx(fill[tone], className)} {...{ icon, pendingLabel, successLabel, disabled }}
          onAction={async () => {
            await onRun()
            const host = slot.current?.querySelector('button')
            // Sem `await`: o vidro só passa ao estado de sucesso quando esta ação termina.
            if (host) void glassAtRest(host).then(() => leave(host))
            else leave(null)
          }}
          onActionError={failed}
        >
          {children}
        </GlassActionButton>
      )}
    </span>
  )
}
