import { useState } from 'react'

/** Preferência de tela guardada neste navegador. Sem armazenamento, vale até recarregar. */
export function useRemembered(key: string, initial: boolean): [boolean, (value: boolean) => void] {
  const name = `orla-mobile-${key}`
  const [value, setValue] = useState(() => {
    try {
      return (localStorage.getItem(name) ?? String(initial)) === 'true'
    } catch {
      return initial
    }
  })
  return [value, (next) => {
    setValue(next)
    try {
      localStorage.setItem(name, String(next))
    } catch {
      // Só a lembrança se perde.
    }
  }]
}
