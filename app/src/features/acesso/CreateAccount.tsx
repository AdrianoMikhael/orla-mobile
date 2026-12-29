import { useQuery } from '@tanstack/react-query'
import { useState, useSyncExternalStore } from 'react'
import { Navigate } from 'react-router'
import { session, signup, signupStatus, type Challenge } from '@/app/session'
import { FormError, Notice } from '@/components/ui/Bits'
import { ButtonLink } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { TextField } from '@/components/ui/Field'
import { passwordProblem } from '@/domain/rules'
import { useFields } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { AccessPage } from './AccessPage'
import { CodeStep } from './CodeStep'
import { PASSWORD_HINT } from './password-hint'

/** Cadastro do proprietário. O servidor aceita duas contas e pede o código da loja; a tela só acompanha. */
export function CreateAccount() {
  const { user } = useSyncExternalStore(session.subscribe, session.get)
  const { data: status } = useQuery(signupStatus)
  const state = useFormErrors()
  const { form, general, check, fail } = state
  const { f, field } = useFields({ name: '', email: '', password: '', again: '', setupCode: '' }, state)
  const [sent, setSent] = useState<Challenge | null>(null)
  const [step, setStep] = useState(false)
  if (user) return <Navigate to="/app/loja" replace />
  if (sent && step) return <CodeStep email={f.email.trim()} challenge={sent} onBack={() => setStep(false)} />
  if (status && !status.open) {
    return (
      <AccessPage title="Criar conta">
        <Notice>O cadastro está fechado: a loja já tem as duas contas permitidas ou o envio de e-mail ainda não foi ligado.</Notice>
        <div className="mt-6"><ButtonLink tone="tinta" size="lg" to="/entrar">Ir para a entrada</ButtonLink></div>
      </AccessPage>
    )
  }
  return (
    <AccessPage title="Criar conta" lead={status?.first ? 'Comece criando a conta do proprietário. A loja aceita duas contas.' : 'Conta de proprietário. A loja aceita duas contas.'}>
      <form ref={form} noValidate onSubmit={(e) => e.preventDefault()} className="space-y-5">
        <TextField label="Nome" autoComplete="name" maxLength={160} {...field('name')} />
        <TextField label="E-mail" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} {...field('email')} />
        <TextField label="Senha" type="password" autoComplete="new-password" hint={PASSWORD_HINT} {...field('password')} />
        <TextField label="Repita a senha" type="password" autoComplete="new-password" {...field('again')} />
        <TextField label="Código da loja" type="password" autoComplete="off" hint="Quem publicou o sistema tem este código." {...field('setupCode')} />
        <FormError error={general} />
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmAction
            pendingLabel="Enviando" successLabel="Código enviado" onError={fail} onFinished={() => setStep(true)}
            onRun={async () => {
              check({
                name: f.name.trim().length < 2 && 'Digite o seu nome.', email: !/^\S+@\S+\.\S+$/.test(f.email.trim()) && 'Digite o seu e-mail.',
                password: passwordProblem(f.password), again: f.again !== f.password && 'As duas senhas não são iguais.',
                setupCode: !f.setupCode.trim() && 'Digite o código da loja.',
              })
              setSent(await signup({ name: f.name.trim(), email: f.email.trim(), password: f.password, setupCode: f.setupCode.trim() }))
            }}
          >
            Criar conta
          </ConfirmAction>
          {!status?.first && <ButtonLink tone="texto" to="/entrar">Já tenho conta</ButtonLink>}
        </div>
      </form>
    </AccessPage>
  )
}
