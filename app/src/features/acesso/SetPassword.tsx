import { useLocation, useNavigate } from 'react-router'
import { resetPassword } from '@/app/session'
import { FormError, Notice } from '@/components/ui/Bits'
import { ButtonLink } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { TextField } from '@/components/ui/Field'
import { passwordProblem } from '@/domain/rules'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { AccessPage } from './AccessPage'
import { PASSWORD_HINT } from './password-hint'

/** Cria a senha pelo link do e-mail. O código vem depois do `#`, parte do endereço que não vai para o servidor. */
export function ResetPassword() {
  const token = new URLSearchParams(useLocation().hash.slice(1)).get('codigo') ?? ''
  const navigate = useNavigate()
  const state = useFormErrors()
  const { form, general, check, fail } = state
  const { f, field } = useFields({ newPassword: '', again: '' }, state)
  if (!/^[A-Za-z0-9_-]{64}$/.test(token)) {
    return (
      <AccessPage title="Criar nova senha">
        <Notice>Este endereço está incompleto. Abra o link que chegou no seu e-mail ou peça outro.</Notice>
        <div className="mt-6 flex flex-wrap items-center gap-3"><ButtonLink tone="tinta" size="lg" to="/esqueci">Pedir novo link</ButtonLink><ButtonLink tone="texto" to="/entrar">Voltar</ButtonLink></div>
      </AccessPage>
    )
  }
  return (
    <AccessPage title="Criar nova senha" lead="Ao salvar, os aparelhos conectados saem do sistema.">
      <form ref={form} noValidate onSubmit={(e) => e.preventDefault()} className="space-y-5">
        <TextField label="Nova senha" type="password" autoComplete="new-password" hint={PASSWORD_HINT} {...field('newPassword')} />
        <TextField label="Repita a senha" type="password" autoComplete="new-password" {...field('again')} />
        <FormError error={general} />
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmAction
            pendingLabel="Salvando" successLabel="Senha criada" onError={fail}
            onFinished={() => void navigate('/entrar', { replace: true, state: { aviso: 'Senha criada. Entre com ela.' } })}
            onRun={async () => {
              check({ newPassword: passwordProblem(f.newPassword), again: f.again !== f.newPassword && 'As duas senhas não são iguais.' })
              await resetPassword({ token, newPassword: f.newPassword })
            }}
          >
            Salvar senha
          </ConfirmAction>
          <ButtonLink tone="texto" to="/esqueci">Pedir novo link</ButtonLink>
        </div>
      </form>
    </AccessPage>
  )
}
