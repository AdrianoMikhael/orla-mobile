import { useState } from 'react'
import { useLocation } from 'react-router'

/** Diálogo preso ao endereço em que abriu: voltar no navegador o fecha, em vez de deixá-lo sobre outra tela. */
export function useRouteDialog<T>(): [T | null, (value: T | null) => void] {
  const { pathname, search } = useLocation()
  const here = pathname + search
  const [open, setOpen] = useState<{ at: string; value: T } | null>(null)
  if (open && open.at !== here) setOpen(null)
  return [open?.at === here ? open.value : null, (value) => setOpen(value === null ? null : { at: here, value })]
}
