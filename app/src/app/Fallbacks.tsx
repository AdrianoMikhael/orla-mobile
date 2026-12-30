import { LoaderCircle } from 'lucide-react'
import { useEffect } from 'react'
import { useRouteError } from 'react-router'
import { Notice, noticeAction } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { toUserError } from '@/lib/user-error'
import { boot } from './runtime'

export function NotFound() {
  return (
    <div className="mx-auto max-w-md px-6 pt-32 pb-20">
      <title>Página não encontrada · Planeta Imports</title>
      <h1 className="text-2xl font-bold">Esta página não existe</h1>
      <p className="mt-2 text-tinta-2">O endereço pode ter mudado.</p>
      <ButtonLink to="/app/loja" className="mt-5">Ir para a loja</ButtonLink>
    </div>
  )
}

export function RouteFailure() {
  const error = useRouteError()
  // Uma falha na primeira tela também encerra a abertura: a mensagem precisa aparecer.
  useEffect(() => { console.error(error); boot.routeReady() }, [error])
  return (
    <main role="alert" className="mx-auto max-w-md px-6 py-20">
      <h1 className="text-2xl font-bold">Esta tela falhou ao abrir</h1>
      <p className="mt-2 text-tinta-2">O que foi gravado continua no servidor. Recarregue para tentar de novo.</p>
      <Button className="mt-5" onClick={() => window.location.reload()}>Recarregar</Button>
    </main>
  )
}

/** O registro do endereço não existe, ou não é de quem está usando. */
export function Missing({ what, to, label }: { what: string; to: string; label: string }) {
  return (
    <div className="mx-auto max-w-md px-6 pt-32 pb-16">
      <h1 className="text-2xl font-bold">{what} não foi encontrada</h1>
      <p className="mt-2 text-tinta-2">O endereço pode estar errado, ou o registro é de outra pessoa.</p>
      <ButtonLink to={to} className="mt-5">{label}</ButtonLink>
    </div>
  )
}

/** Tela que o papel de quem entrou não abre. */
export function NoAccess() {
  return (
    <div className="mx-auto max-w-md px-6 pt-32 pb-16">
      <h1 className="text-2xl font-bold">Seu acesso não abre esta tela</h1>
      <p className="mt-2 text-tinta-2">Se precisar dela, fale com o proprietário.</p>
      <ButtonLink to="/app/loja" className="mt-5">Ir para a loja</ButtonLink>
    </div>
  )
}

interface Reading { isPending: boolean; error: unknown; refetch: () => unknown }
/**
 * Estado de uma leitura: carregando, falha com nova tentativa, ou nada (os dados estão prontos).
 * Com dados antigos na tela, a falha vira só um aviso.
 */
export function Loading({ of, what }: { of: Reading | Reading[]; what: string }) {
  const all = Array.isArray(of) ? of : [of]
  const failed = all.filter((q) => q.error)
  if (failed.length) return <Notice tone="perigo" action={<button type="button" className={noticeAction} onClick={() => failed.forEach((q) => void q.refetch())}>Tentar de novo</button>}>{`Não deu para carregar ${what}. ${toUserError(failed[0].error).message.replace(' O formulário foi mantido; confira', ' Confira')}`}</Notice>
  if (!all.some((q) => q.isPending)) return null
  return <p role="status" className="flex items-center gap-2.5 py-8 text-tinta-2"><LoaderCircle aria-hidden className="size-5 motion-safe:animate-spin" />Carregando {what}</p>
}
