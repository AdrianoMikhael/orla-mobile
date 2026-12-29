import { session, type Challenge } from '@/app/session'
import { FormError, Notice } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { TextField } from '@/components/ui/Field'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { AccessPage } from './AccessPage'

/** Segunda etapa: o código de seis números que chega no e-mail. Serve para entrar e para confirmar a conta nova. */
export function CodeStep({ email, challenge, onBack }: { email: string; challenge: Challenge; onBack: () => void }) {
  const state = useFormErrors()
  const { form, general, check, fail } = state
  const { f, field } = useFields({ code: '' }, state)
  return (
    <AccessPage title="Digite o código" lead={`Mandamos seis números para ${email}.`}>
      <form ref={form} noValidate onSubmit={(e) => e.preventDefault()} className="space-y-5">
        <Notice tone="azul">O código vale por 10 minutos. Não chegou? Olhe a caixa de spam ou volte e peça outro depois de um minuto.</Notice>
        <TextField label="Código" inputMode="numeric" autoComplete="one-time-code" maxLength={12} autoFocus {...field('code')} />
        <FormError error={general} />
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmAction
            pendingLabel="Conferindo" successLabel="Pronto" onError={fail} onFinished={() => undefined}
            onRun={async () => {
              const code = f.code.replace(/\s/g, '')
              check({ code: !/^\d{6}$/.test(code) && 'Digite os seis números do e-mail.' })
              await session.confirm({ challengeId: challenge.challengeId, code })
            }}
          >
            Confirmar
          </ConfirmAction>
          <Button tone="texto" onClick={onBack}>Voltar</Button>
        </div>
      </form>
    </AccessPage>
  )
}
