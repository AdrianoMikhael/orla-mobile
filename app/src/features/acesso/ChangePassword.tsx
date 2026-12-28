import { session } from '@/app/session'
import { FormError, Notice, Page } from '@/components/ui/Bits'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { TextField } from '@/components/ui/Field'
import { passwordProblem } from '@/domain/rules'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { PASSWORD_HINT } from './password-hint'

export function ChangePassword() {
  const state = useFormErrors()
  const { form, general, check, fail } = state
  const { f, field } = useFields({ currentPassword: '', newPassword: '', again: '' }, state)
  return (
    <Page title="Trocar senha">
      <form ref={form} noValidate onSubmit={(e) => e.preventDefault()} className="max-w-[460px] space-y-5 rounded-painel bg-superficie p-5 sm:p-7">
        <Notice>Ao trocar, você sai de todos os aparelhos e entra de novo.</Notice>
        <TextField label="Senha atual" type="password" autoComplete="current-password" {...field('currentPassword')} />
        <TextField label="Nova senha" type="password" autoComplete="new-password" hint={PASSWORD_HINT} {...field('newPassword')} />
        <TextField label="Repita a nova senha" type="password" autoComplete="new-password" {...field('again')} />
        <FormError error={general} />
        <ConfirmAction
          pendingLabel="Trocando" successLabel="Senha trocada" onError={fail} onFinished={() => session.end('Senha trocada. Entre com a nova.')}
          onRun={async () => {
            check({
              currentPassword: !f.currentPassword && 'Digite a senha atual.', again: f.again !== f.newPassword && 'As duas senhas não são iguais.',
              newPassword: f.newPassword === f.currentPassword ? 'Escolha uma senha diferente da atual.' : passwordProblem(f.newPassword),
            })
            await session.changePassword({ currentPassword: f.currentPassword, newPassword: f.newPassword })
          }}
        >
          Trocar senha
        </ConfirmAction>
      </form>
    </Page>
  )
}
