import { useSearchParams } from 'react-router'

/** Filtros na URL: voltar, avançar e recarregar mantêm a mesma lista. */
export function useFilters<K extends string>(defaults: Record<K, string>) {
  const [params, setParams] = useSearchParams()
  const values = Object.fromEntries((Object.keys(defaults) as K[]).map((k) => [k, params.get(k) ?? defaults[k]])) as Record<K, string>
  const set = (key: K, value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (value === defaults[key]) next.delete(key)
      else next.set(key, value)
      return next
    }, { replace: true, preventScrollReset: true })
  const reset = () =>
    setParams((current) => {
      const next = new URLSearchParams(current)
      for (const key of Object.keys(defaults)) next.delete(key)
      return next
    }, { replace: true, preventScrollReset: true })
  const active = (Object.keys(defaults) as K[]).some((k) => values[k] !== defaults[k])
  return { values, set, reset, active }
}

/** Aceita da URL só valores conhecidos; o resto vira o padrão. */
export const oneOf = <T extends string>(value: string, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(value) ? (value as T) : fallback

/** Texto para comparar na busca, sem acento nem maiúscula. */
export const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim()
