import { useState } from 'react'
import { forgotPassword } from '@/app/session'
import { FormError } from '@/components/ui/Bits'
import { ButtonLink } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { TextField } from '@/components/ui/Field'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { AccessPage } from './AccessPage'
import { NewPassword } from './NewPassword'

export function Forgot() {
  const state = useFormErrors()
  const { form, general, check, fail } = state
  const { f, field } = useFields({ email: '' }, state)
  const [sent, setSent] = useState(false)
  if (sent) return <NewPassword email={f.email.trim()} onBack={() => setSent(false)} />
  return (
    <AccessPage title="Esqueci a senha" lead="Digite o e-mail do proprietário. Mandamos um código para criar uma nova senha.">
      <form ref={form} noValidate onSubmit={(e) => e.preventDefault()} className="space-y-5">
        <TextField label="E-mail" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} {...field('email')} />
        <FormError error={general} />
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmAction
            pendingLabel="Enviando" successLabel="Código enviado" onError={fail} onFinished={() => setSent(true)}
            onRun={async () => {
              check({ email: !/^\S+@\S+\.\S+$/.test(f.email.trim()) && 'Digite o seu e-mail.' })
              await forgotPassword(f.email.trim())
            }}
          >
            Enviar código
          </ConfirmAction>
          <ButtonLink tone="texto" to="/entrar">Voltar</ButtonLink>
        </div>
      </form>
    </AccessPage>
  )
}
