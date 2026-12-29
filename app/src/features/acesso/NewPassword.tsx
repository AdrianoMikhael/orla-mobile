import { useNavigate } from 'react-router'
import { resetPassword } from '@/app/session'
import { FormError, Notice } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { TextField } from '@/components/ui/Field'
import { passwordProblem } from '@/domain/rules'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { AccessPage } from './AccessPage'
import { PASSWORD_HINT } from './password-hint'

/** Segunda parte da recuperação: o código que chegou no e-mail e a senha nova. */
export function NewPassword({ email, onBack }: { email: string; onBack: () => void }) {
  const navigate = useNavigate()
  const state = useFormErrors()
  const { form, general, check, fail } = state
  const { f, field } = useFields({ code: '', newPassword: '', again: '' }, state)
  return (
    <AccessPage title="Criar nova senha" lead="Ao salvar, os aparelhos conectados saem do sistema.">
      <form ref={form} noValidate onSubmit={(e) => e.preventDefault()} className="space-y-5">
        {/* O servidor não diz se a conta existe; a tela também não. */}
        <Notice tone="azul">Se houver uma conta com {email}, um código de seis números chega em instantes. Ele vale por 10 minutos. Não chegou? Olhe a caixa de spam ou volte e peça outro depois de um minuto. São no máximo cinco por dia.</Notice>
        <TextField label="Código" inputMode="numeric" autoComplete="one-time-code" maxLength={12} autoFocus {...field('code')} />
        <TextField label="Nova senha" type="password" autoComplete="new-password" hint={PASSWORD_HINT} {...field('newPassword')} />
        <TextField label="Repita a senha" type="password" autoComplete="new-password" {...field('again')} />
        <FormError error={general} />
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmAction
            pendingLabel="Salvando" successLabel="Senha criada" onError={fail}
            onFinished={() => void navigate('/entrar', { replace: true, state: { aviso: 'Senha criada. Entre com ela.' } })}
            onRun={async () => {
              const code = f.code.replace(/\s/g, '')
              check({
                code: !/^\d{6}$/.test(code) && 'Digite os seis números do e-mail.',
                newPassword: passwordProblem(f.newPassword), again: f.again !== f.newPassword && 'As duas senhas não são iguais.',
              })
              await resetPassword({ email, code, newPassword: f.newPassword })
            }}
          >
            Salvar senha
          </ConfirmAction>
          <Button tone="texto" onClick={onBack}>Voltar</Button>
        </div>
      </form>
    </AccessPage>
  )
}
