import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { allPages, ApiError, call, renew, setOwner, setToken, whenExpired, whenOwnerChanged } from './client'

const reply = (status: number, body?: unknown, headers?: Record<string, string>) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers })
const refused = (status: number, code: string) => reply(status, { error: { code, message: code } })
const http = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const auth = (at: number) => (http.mock.calls[at][1].headers as Record<string, string>).Authorization

beforeEach(() => { http.mockReset(); vi.stubGlobal('fetch', http); setToken(null); whenExpired(() => {}) })
afterEach(() => vi.unstubAllGlobals())

test('sem token, renova antes da chamada e só uma vez para chamadas simultâneas', async () => {
  http.mockImplementation(async (url) => (url.endsWith('/auth/refresh') ? reply(200, { data: { accessToken: 'novo' } }) : reply(200, { data: 1 })))
  await Promise.all([call('/a'), call('/b'), renew()])
  expect(http.mock.calls.filter(([url]) => url.endsWith('/auth/refresh'))).toHaveLength(1)
  expect(auth(1)).toBe('Bearer novo')
})

test('token vencido: renova e repete com o mesmo corpo e a mesma chave', async () => {
  setToken('velho')
  http.mockResolvedValueOnce(refused(401, 'UNAUTHORIZED')).mockResolvedValueOnce(reply(200, { data: { accessToken: 'novo' } })).mockResolvedValueOnce(reply(201, { data: 'ok' }))
  await expect(call('/store/sales', { method: 'POST', body: { a: 1 }, key: 'chave-123' })).resolves.toEqual({ data: 'ok' })
  expect(http.mock.calls[2][1].body).toBe(http.mock.calls[0][1].body)
  expect((http.mock.calls[2][1].headers as Record<string, string>)['Idempotency-Key']).toBe('chave-123')
})

test('sem sessão, avisa que ela terminou', async () => {
  const ended = vi.fn()
  whenExpired(ended)
  setToken('velho')
  http.mockResolvedValueOnce(refused(401, 'UNAUTHORIZED')).mockResolvedValueOnce(refused(401, 'INVALID_REFRESH_TOKEN'))
  await expect(call('/a')).rejects.toMatchObject({ status: 401 })
  expect(ended).toHaveBeenCalledOnce()
})

test('limite de tentativas ou queda de rede na renovação não derruba a sessão', async () => {
  const ended = vi.fn()
  whenExpired(ended)
  setToken('velho')
  http.mockResolvedValueOnce(refused(401, 'UNAUTHORIZED')).mockResolvedValueOnce(refused(429, 'AUTH_RATE_LIMITED'))
  await expect(call('/a')).rejects.toMatchObject({ status: 429 })
  expect(ended).not.toHaveBeenCalled()
})

test('senha atual errada não encerra a sessão nem repete a chamada', async () => {
  setToken('bom')
  http.mockResolvedValueOnce(refused(401, 'INVALID_CURRENT_PASSWORD'))
  await expect(call('/auth/change-password', { method: 'POST', body: {} })).rejects.toMatchObject({ code: 'INVALID_CURRENT_PASSWORD' })
  expect(http).toHaveBeenCalledOnce()
})

test('sem resposta, ou resposta que não veio do backend, vira falha de rede', async () => {
  setToken('bom')
  http.mockRejectedValueOnce(new TypeError('failed'))
  await expect(call('/a')).rejects.toBeInstanceOf(ApiError)
  http.mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }))
  await expect(call('/a')).rejects.toMatchObject({ status: 0, code: 'NETWORK' })
})

test('lê as páginas até o fim e diz quando cortou', async () => {
  setToken('bom')
  http.mockImplementation(async (url) => reply(200, { data: [url.includes('after=') ? 2 : 1], meta: { nextCursor: url.includes('after=') ? null : 'x' } }))
  await expect(allPages('/l')).resolves.toEqual({ data: [1, 2], more: false })
  await expect(allPages('/l', {}, 1)).resolves.toEqual({ data: [1], more: true })
})

test('outra pessoa entrou em outra aba: não repete a chamada no nome dela', async () => {
  const token = (sub: string) => `x.${btoa(JSON.stringify({ sub }))}.y`
  const changed = vi.fn()
  whenOwnerChanged(changed)
  setOwner('ana')
  setToken(token('ana'))
  http.mockResolvedValueOnce(refused(401, 'UNAUTHORIZED')).mockResolvedValueOnce(reply(200, { data: { accessToken: token('bruno') } }))
  await expect(call('/store/sales', { method: 'POST', body: {} })).rejects.toMatchObject({ code: 'SESSION_CHANGED' })
  expect(changed).toHaveBeenCalledOnce()
  expect(http).toHaveBeenCalledTimes(2)
  setOwner(null)
})
