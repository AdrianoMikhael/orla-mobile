import { useSyncExternalStore } from 'react'
import { Navigate, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { UserContext } from './data-context'
import { session } from './session'
import { TopBar } from './TopBar'

/** Área da equipe. Sem sessão, leva à entrada e guarda para onde a pessoa ia. */
export function AppShell() {
  const { user } = useSyncExternalStore(session.subscribe, session.get)
  const { pathname, search } = useLocation()
  if (!user) return <Navigate to="/entrar" replace state={{ from: pathname + search }} />
  return (
    <UserContext value={user}>
      <div className="flex min-h-dvh flex-col print:block">
        <a href="#conteudo" className="nao-imprime fixed top-2 left-2 z-[60] -translate-y-20 rounded-campo bg-superficie px-4 py-3 font-medium text-tinta focus:translate-y-0">Pular para o conteúdo</a>
        <TopBar />
        <main id="conteudo" tabIndex={-1} className="flex flex-1 flex-col outline-none!">
          <Outlet />
        </main>
        {/* Carga direta não tem chave própria: sem o caminho, uma tela herdaria a rolagem de outra. */}
        <ScrollRestoration getKey={(location) => (location.key === 'default' ? location.pathname : location.key)} />
      </div>
    </UserContext>
  )
}
