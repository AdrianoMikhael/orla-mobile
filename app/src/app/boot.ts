/** Tempos da abertura. O primeiro vale só na primeira entrada da aba e sem movimento reduzido. */
export const INTRO_MS = 400
export const REVEAL_MS = 180
export const SLOW_MS = 8_000

export type Phase = 'booting' | 'revealing' | 'ready' | 'error'
export interface BootState { phase: Phase; slow: boolean; /** O servidor respondeu, mas pediu para esperar: muitas entradas nesta rede. */ limited: boolean; /** O servidor respondeu, mas não aceita o endereço por onde a página foi aberta. */ denied: boolean; /** A sessão já foi conferida: a primeira tela pode ser montada. */ opened: boolean }
const SEEN_KEY = 'orla-mobile-abertura'

export interface BootOptions {
  /** Confere a sessão. Rejeita só quando não há resposta do servidor. */
  prepare: () => Promise<void>
  /** Espera ornamental, já resolvida quando não há abertura a mostrar. */
  intro: Promise<void>
  /** Tira a marca da frente. Só visual. */
  reveal: () => Promise<void>
}

/** Prontidão do aplicativo. Uma tentativa por vez; o resultado de uma tentativa abandonada é ignorado. */
export function createBoot({ prepare, intro, reveal }: BootOptions) {
  let state: BootState = { phase: 'booting', slow: false, limited: false, denied: false, opened: false }
  const listeners = new Set<() => void>()
  let attempt = 0
  let running: Promise<void> | null = null
  let slowTimer: ReturnType<typeof setTimeout> | undefined
  let routeReady: () => void = () => {}
  const routed = new Promise<void>((resolve) => { routeReady = resolve })

  const set = (patch: Partial<BootState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }

  async function open(mine: number) {
    await prepare()
    if (mine !== attempt) return
    clearTimeout(slowTimer)
    set({ opened: true, slow: false })
    await Promise.all([intro, routed])
    if (mine !== attempt) return
    set({ phase: 'revealing' })
    await reveal()
    set({ phase: 'ready' })
  }

  function start(): Promise<void> {
    const mine = ++attempt
    set({ phase: 'booting', slow: false })
    clearTimeout(slowTimer)
    slowTimer = setTimeout(() => mine === attempt && state.phase === 'booting' && set({ slow: true }), SLOW_MS)
    running = open(mine).catch((error: unknown) => {
      if (mine !== attempt) return
      clearTimeout(slowTimer)
      console.error(error)
      const { status, code } = (error ?? {}) as { status?: number; code?: string }
      set({ phase: 'error', slow: false, limited: status === 429, denied: code === 'ORIGIN_NOT_ALLOWED' })
    })
    return running
  }

  return {
    start,
    /** Encerra a tentativa anterior antes de abrir outra: nunca há duas em paralelo. */
    async retry(): Promise<void> {
      if (state.phase === 'ready' || state.phase === 'revealing') return
      const before = running
      const mine = ++attempt
      set({ phase: 'booting', slow: false })
      await before
      if (mine === attempt) return start()
    },
    /** A primeira tela já foi desenhada por trás da marca. */
    routeReady: () => routeReady(),
    get: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
export type Boot = ReturnType<typeof createBoot>

/** Já visto nesta aba? Sem `sessionStorage`, responde que não e segue. */
export function introSeen(): boolean {
  try {
    const seen = sessionStorage.getItem(SEEN_KEY) !== null
    sessionStorage.setItem(SEEN_KEY, '1')
    return seen
  } catch {
    return false
  }
}
