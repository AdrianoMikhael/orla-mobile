import { useSyncExternalStore } from 'react'
import { Navigate, useLocation } from 'react-router'
import { session } from '@/app/session'
import { FormError, Notice } from '@/components/ui/Bits'
import { ButtonLink } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { TextField } from '@/components/ui/Field'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { AccessPage } from './AccessPage'

/** Só caminhos da própria área: um endereço de fora nunca é destino. */
const safe = (from: unknown) => (typeof from === 'string' && from.startsWith('/app/') ? from : '/app/loja')

export function Login() {
  const { user, expired, notice } = useSyncExternalStore(session.subscribe, session.get)
  const { state } = useLocation() as { state: { from?: string; aviso?: string } | null }
  const errors = useFormErrors()
  const { form, general, check, fail } = errors
  const { f, field } = useFields({ email: '', password: '' }, errors)
  if (user) return <Navigate to={safe(state?.from)} replace />

  async function enter() {
    check({ email: !/^\S+@\S+\.\S+$/.test(f.email.trim()) && 'Digite o seu e-mail.', password: !f.password && 'Digite a sua senha.' })
    await session.enter({ email: f.email.trim(), password: f.password })
  }
  return (
    <AccessPage title="Entrar" lead="Acesso do proprietário da loja.">
      <form ref={form} noValidate onSubmit={(e) => e.preventDefault()} className="space-y-5">
        {(notice ?? state?.aviso) ? <Notice tone="ok">{notice ?? state?.aviso}</Notice> : expired && <Notice>Sua sessão terminou. Entre de novo para continuar de onde parou.</Notice>}
        <TextField label="E-mail" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} {...field('email')} />
        <TextField label="Senha" type="password" autoComplete="current-password" {...field('password')} />
        <FormError error={general} />
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmAction pendingLabel="Entrando" successLabel="Pronto" onRun={enter} onFinished={() => undefined} onError={fail}>Entrar</ConfirmAction>
          <ButtonLink tone="texto" to="/esqueci">Esqueci a senha</ButtonLink>
        </div>
      </form>
    </AccessPage>
  )
}
