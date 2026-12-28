import { useState } from 'react'
import { forgotPassword } from '@/app/session'
import { FormError, Notice } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { TextField } from '@/components/ui/Field'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { AccessPage } from './AccessPage'

export function Forgot() {
  const state = useFormErrors()
  const { form, general, check, fail } = state
  const { f, field } = useFields({ email: '' }, state)
  const [sent, setSent] = useState(false)
  if (sent) {
    return (
      <AccessPage title="Confira seu e-mail">
        {/* O servidor não diz se a conta existe; a tela também não. */}
        <Notice tone="azul">Se houver uma conta com {f.email.trim()}, o link para criar uma nova senha chega em instantes. Ele vale por 20 minutos.</Notice>
        <p className="mt-4 text-tinta-2">Não chegou? Olhe a caixa de spam ou peça de novo depois de um minuto.</p>
        <div className="mt-6 flex flex-wrap items-center gap-3"><ButtonLink tone="tinta" size="lg" to="/entrar">Voltar para a entrada</ButtonLink><Button tone="texto" onClick={() => setSent(false)}>Pedir de novo</Button></div>
      </AccessPage>
    )
  }
  return (
    <AccessPage title="Esqueci a senha" lead="Digite o e-mail do proprietário. Mandamos um link para criar uma nova senha.">
      <form ref={form} noValidate onSubmit={(e) => e.preventDefault()} className="space-y-5">
        <TextField label="E-mail" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} {...field('email')} />
        <FormError error={general} />
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmAction
            pendingLabel="Enviando" successLabel="Pedido feito" onError={fail} onFinished={() => setSent(true)}
            onRun={async () => {
              check({ email: !/^\S+@\S+\.\S+$/.test(f.email.trim()) && 'Digite o seu e-mail.' })
              await forgotPassword(f.email.trim())
            }}
          >
            Enviar link
          </ConfirmAction>
          <ButtonLink tone="texto" to="/entrar">Voltar</ButtonLink>
        </div>
      </form>
    </AccessPage>
  )
}
