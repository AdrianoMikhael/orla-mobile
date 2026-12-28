import { createContext, use, useEffect, useState } from 'react'
import type { User } from '@/api/types'

/** Relógio da tela, atualizado para "hoje" e "há 5 min" não ficarem parados. */
export const NowContext = createContext<Date | null>(null)
export function useNow(): Date {
  const now = use(NowContext)
  if (!now) throw new Error('useNow fora do provedor')
  return now
}

export const UserContext = createContext<User | null>(null)
/** Quem entrou. Só existe dentro de `/app`. */
export function useUser(): User {
  const user = use(UserContext)
  if (!user) throw new Error('useUser fora da área da equipe')
  return user
}

/** Segura a última imagem de um painel enquanto o efeito de confirmação termina: gravar muda os dados na hora. */
export function useFrozen<T>(live: T) {
  const [held, setHeld] = useState<{ value: T } | null>(null)
  return { shown: held ? held.value : live, freeze: () => setHeld({ value: live }), thaw: () => setHeld(null) }
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [query])
  return matches
}
