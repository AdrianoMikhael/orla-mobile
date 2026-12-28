import { useEffect, useState } from 'react'

/** O valor depois de uma pausa na digitação: uma busca por palavra, e não por letra. */
export function useDebounced<T>(value: T, ms = 350): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}
