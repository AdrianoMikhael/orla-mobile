import { expect, test, vi } from 'vitest'
import { createBoot, SLOW_MS } from './boot'

const setup = (prepare: () => Promise<void>) => createBoot({ prepare, intro: Promise.resolve(), reveal: () => Promise.resolve() })

test('abre a tela só depois de conferir a sessão e tira a marca só com a tela desenhada', async () => {
  const boot = setup(() => Promise.resolve())
  const opening = boot.start()
  expect(boot.get().opened).toBe(false)
  await vi.waitFor(() => expect(boot.get().opened).toBe(true))
  expect(boot.get().phase).toBe('booting')
  boot.routeReady()
  await opening
  expect(boot.get().phase).toBe('ready')
})

test('sem servidor, mostra erro e tenta de novo a pedido', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const prepare = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('fora')).mockResolvedValueOnce()
  const boot = setup(prepare)
  boot.routeReady()
  await boot.start()
  expect(boot.get().phase).toBe('error')
  await boot.retry()
  expect(boot.get().phase).toBe('ready')
  expect(prepare).toHaveBeenCalledTimes(2)
})

test('separa endereço recusado e excesso de entradas de servidor fora do ar', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const refused = async (error: object) => {
    const boot = setup(() => Promise.reject(Object.assign(new Error('recusado'), error)))
    await boot.start()
    const { phase, limited, denied } = boot.get()
    return { phase, limited, denied }
  }
  expect(await refused({ status: 403, code: 'ORIGIN_NOT_ALLOWED' })).toEqual({ phase: 'error', limited: false, denied: true })
  expect(await refused({ status: 429, code: 'AUTH_RATE_LIMITED' })).toEqual({ phase: 'error', limited: true, denied: false })
  expect(await refused({ status: 0, code: 'NETWORK' })).toEqual({ phase: 'error', limited: false, denied: false })
})

test('avisa quando demora', () => {
  vi.useFakeTimers()
  const boot = setup(() => new Promise(() => {}))
  void boot.start()
  vi.advanceTimersByTime(SLOW_MS)
  expect(boot.get().slow).toBe(true)
  vi.useRealTimers()
})
