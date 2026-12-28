/** Resposta de erro do backend, ou falha para chegar até ele (`status` 0). */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown
  /** Segundos pedidos pelo servidor antes de tentar de novo. */
  readonly retryAfter: number | null
  constructor(status: number, code: string, message: string, details?: unknown, retryAfter: number | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.retryAfter = retryAfter
  }
}

const BASE = `${(import.meta.env?.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''}/api/v1`
const TIMEOUT_MS = 20_000
type Query = Record<string, string | number | boolean | undefined | null>
interface Options { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown; query?: Query; /** Chave de idempotência: repetir após uma falha não grava duas vezes. */ key?: string }

/** O token de acesso vive só na memória da aba; quem renova é o cookie HttpOnly. */
let token: string | null = null
let onExpired: () => void = () => {}
/** De quem é esta aba. O cookie é do navegador: outra aba pode ter entrado com outra pessoa. */
let owner: string | null = null
let onOwnerChanged: () => void = () => {}
export const setToken = (value: string | null) => { token = value }
export const setOwner = (userId: string | null) => { owner = userId }
export const whenOwnerChanged = (listener: () => void) => { onOwnerChanged = listener }
/** Id de quem o token representa. Só para comparar; quem confere o token é o servidor. */
export function subjectOf(value: string): string | null {
  try {
    const part = value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return (JSON.parse(atob(part)) as { sub?: string }).sub ?? null
  } catch {
    return null
  }
}
export const whenExpired = (listener: () => void) => { onExpired = listener }

async function send<T>(path: string, { method = 'GET', body, query, key }: Options, auth: string | null): Promise<T> {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(query ?? {})) if (value !== undefined && value !== null && value !== '') params.set(name, String(value))
  const search = params.size ? `?${params}` : ''
  let response: Response
  try {
    response = await fetch(`${BASE}${path}${search}`, {
      method, credentials: 'include', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'X-Orla-Session': '1', ...(auth && { Authorization: `Bearer ${auth}` }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(key && { 'Idempotency-Key': key }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Sem resposta do servidor.')
  }
  if (response.status === 204) return undefined as T
  const json = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string; details?: unknown } } | null
  if (response.ok && json) return json as T
  const wait = Number(response.headers.get('Retry-After'))
  // Sem o corpo de erro do backend, quem respondeu foi o proxy: o servidor está fora do ar.
  if (!json?.error) throw new ApiError(response.status >= 500 || response.ok ? 0 : response.status, 'NETWORK', 'Sem resposta do servidor.')
  throw new ApiError(response.status, json.error.code ?? 'UNKNOWN', json.error.message ?? '', json.error.details, wait > 0 ? wait : null)
}

let renewing: Promise<string> | null = null
/**
 * Troca o cookie por um token novo. O cookie só vale uma vez e o reuso derruba a sessão:
 * uma renovação por vez nesta aba, e uma por vez entre abas.
 */
export function renew(): Promise<string> {
  renewing ??= (async () => {
    const run = async () => (await send<{ data: { accessToken: string } }>('/auth/refresh', { method: 'POST' }, null)).data.accessToken
    const next = navigator.locks ? await navigator.locks.request('orla-sessao', run) : await run()
    const subject = subjectOf(next)
    if (owner && subject && subject !== owner) {
      // Repetir a chamada gravaria no nome da outra pessoa.
      token = null
      onOwnerChanged()
      throw new ApiError(409, 'SESSION_CHANGED', 'Outra pessoa entrou neste navegador.')
    }
    token = next
    return next
  })().finally(() => { renewing = null })
  return renewing
}

/** Rota sem sessão: entrar e recuperar senha. */
export const openCall = <T>(path: string, options: Options = {}) => send<T>(path, options, null)

/** Senha atual errada também responde 401, mas a sessão continua valendo. */
const sessionLost = (error: unknown) => error instanceof ApiError && error.status === 401 && error.code !== 'INVALID_CURRENT_PASSWORD'

/** Chamada com sessão. Um 401 renova o token uma vez e repete. */
export async function call<T>(path: string, options: Options = {}): Promise<T> {
  const used = token
  try {
    return await send<T>(path, options, used ?? await renew())
  } catch (error) {
    if (!sessionLost(error)) throw error
    try {
      // Outra chamada pode já ter renovado enquanto esta esperava.
      const next = token && token !== used ? token : await renew()
      return await send<T>(path, options, next)
    } catch (again) {
      if (sessionLost(again)) { token = null; onExpired() }
      throw again
    }
  }
}

const PAGE = 50
/** Lê todas as páginas de uma lista, até o limite, para a tela poder ordenar e contar. */
export async function allPages<T>(path: string, query: Query = {}, maxPages = 40): Promise<{ data: T[]; more: boolean }> {
  const data: T[] = []
  let after: string | null = null
  for (let page = 0; page < maxPages; page++) {
    const result: { data: T[]; meta: { nextCursor: string | null } } = await call(path, { query: { ...query, limit: PAGE, after } })
    data.push(...result.data)
    after = result.meta.nextCursor
    if (!after) return { data, more: false }
  }
  return { data, more: true }
}
