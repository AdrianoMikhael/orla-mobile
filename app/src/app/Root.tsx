import { useEffect } from 'react'
import { Outlet } from 'react-router'
import { useGlassReady } from '@/lib/glass-ready'
import { boot } from './runtime'

/**
 * Monta a primeira tela quando o vidro está compilado: antes disso, cada peça de vidro pararia a página.
 * Enquanto isso a abertura segue na frente, e avisa quando a tela já está desenhada.
 */
export function Root() {
  const ready = useGlassReady()
  useEffect(() => { if (ready) boot.routeReady() }, [ready])
  return ready ? <Outlet /> : null
}
