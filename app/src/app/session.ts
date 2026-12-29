import { ApiError, call, openCall, renew, setOwner, setToken, subjectOf, whenExpired, whenOwnerChanged } from '@/api/client'
import { queryClient } from '@/api/queries'
import type { User } from '@/api/types'

/** Quem está usando. O perfil fica na aba para recarregar sem gastar uma consulta a mais; o servidor confere tudo de novo. */
const KEY = 'orla-mobile-perfil'
/** Saída que o servidor ainda não confirmou. Enquanto existir, o cookie antigo não reabre a conta. */
const LEAVING = 'orla-mobile-saida'
/** Quem usa este navegador agora. As outras abas escutam a mudança: o cookie é um só para todas. */
const ACCOUNT = 'orla-mobile-conta'
export interface SessionState { user: User | null; /** A sessão caiu no meio do uso, e não por escolha. */ expired: boolean; /** Recado para a tela de entrada. */ notice?: string }

interface Entered { accessToken: string; user: User }
/** Código de seis números que o servidor mandou por e-mail e espera de volta. */
export interface Challenge { challengeId: string; expiresAt: string }

let state: SessionState = { user: null, expired: false }
const listeners = new Set<() => void>()
function set(next: SessionState) {
  state = next
  setOwner(next.user?.id ?? null)
  for (const listener of listeners) listener()
}
function remember(user: User | null) {
  try {
    if (user) sessionStorage.setItem(KEY, JSON.stringify(user))
    else sessionStorage.removeItem(KEY)
  } catch { /* Sem armazenamento, a próxima carga consulta o servidor. */ }
}
function remembered(): User | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as User | null
    return saved?.id && saved.role ? saved : null
  } catch {
    return null
  }
}
function drop(expired: boolean, notice?: string) {
  setToken(null)
  remember(null)
  queryClient.clear()
  set({ user: null, expired, notice })
}
function leaving(on?: boolean): boolean {
  try {
    if (on === true) localStorage.setItem(LEAVING, '1')
    if (on === false) localStorage.removeItem(LEAVING)
    return localStorage.getItem(LEAVING) === '1'
  } catch {
    return false
  }
}
function announce(id: string | null) {
  try {
    if (id) localStorage.setItem(ACCOUNT, id)
    else localStorage.removeItem(ACCOUNT)
  } catch { /* Sem armazenamento, a próxima renovação percebe a troca. */ }
}
/** Encerra a sessão no servidor. Diz se ele confirmou. */
async function logout(): Promise<boolean> {
  leaving(true)
  try {
    await openCall('/auth/logout', { method: 'POST' })
    leaving(false)
    return true
  } catch (error) {
    console.error(error)
    return false
  }
}
const PENDING = 'O servidor não confirmou a saída. Abra esta tela de novo quando a conexão voltar.'
// Recarregar tira da memória os dados da pessoa anterior e abre com os da atual.
function swap() {
  remember(null)
  window.location.replace('/app/loja')
}
whenOwnerChanged(swap)
globalThis.window?.addEventListener('storage', ({ key, newValue }) => {
  if (key !== ACCOUNT || !state.user || newValue === state.user.id) return
  if (newValue) swap()
  else drop(false, 'A saída foi feita em outra aba.')
})
whenExpired(() => { if (state.user) drop(true) })

export const session = {
  get: () => state,
  subscribe: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener) },
  /** Retoma a sessão do cookie. Sem sessão não é erro: abre a tela de entrada. */
  async restore(): Promise<void> {
    if (leaving()) {
      const done = await logout()
      return drop(false, done ? undefined : PENDING)
    }
    try {
      const id = subjectOf(await renew())
      const saved = remembered()
      const user = saved && saved.id === id ? saved : (await call<{ data: User }>('/auth/me')).data
      remember(user)
      announce(user.id)
      set({ user, expired: false })
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return drop(false)
      throw error
    }
  },
  /** Confere a senha. Com a segunda etapa ligada, devolve o pedido do código em vez de abrir a sessão. */
  async enter(input: { email: string; password: string }): Promise<Challenge | null> {
    const { data } = await openCall<{ data: Entered | Challenge }>('/auth/login', { method: 'POST', body: input })
    if ('challengeId' in data) return data
    await this.open(data)
    return null
  },
  async confirm(input: { challengeId: string; code: string }): Promise<void> {
    await this.open((await openCall<{ data: Entered }>('/auth/confirm-code', { method: 'POST', body: input })).data)
  },
  async open(data: Entered): Promise<void> {
    if ((data.user.role as string) === 'CUSTOMER') {
      // Conta de cliente não usa este sistema: encerra a sessão que o servidor acabou de abrir.
      await openCall('/auth/logout', { method: 'POST' }).catch(() => undefined)
      throw new ApiError(403, 'FORBIDDEN', '')
    }
    leaving(false)
    setToken(data.accessToken)
    remember(data.user)
    announce(data.user.id)
    set({ user: data.user, expired: false })
  },
  /** Sai mesmo sem resposta do servidor: a conta não reabre, e a próxima carga termina a saída. */
  async leave(): Promise<void> {
    const done = await logout()
    announce(null)
    drop(false, done ? undefined : PENDING)
  },
  /** Trocar a senha encerra todas as sessões, inclusive esta. */
  async changePassword(input: { currentPassword: string; newPassword: string }): Promise<void> {
    await call('/auth/change-password', { method: 'POST', body: input })
  },
  end: (notice: string) => drop(false, notice),
}
/** Se ainda cabe conta de proprietário, e se esta seria a primeira. */
export const signupStatus = {
  queryKey: ['cadastro'], staleTime: 0,
  queryFn: () => openCall<{ data: { open: boolean; first: boolean } }>('/auth/signup').then((r) => r.data),
}
export const signup = (input: { name: string; email: string; password: string; setupCode: string }) =>
  openCall<{ data: Challenge }>('/auth/signup', { method: 'POST', body: input }).then((r) => r.data)
export const forgotPassword = (email: string) => openCall('/auth/forgot-password', { method: 'POST', body: { email } })
export const resetPassword = (input: { email: string; code: string; newPassword: string }) => openCall('/auth/reset-password', { method: 'POST', body: input })
