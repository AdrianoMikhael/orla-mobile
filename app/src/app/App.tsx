import { QueryClientProvider } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { RouterProvider } from 'react-router/dom'
import { queryClient } from '@/api/queries'
import { GlassToaster } from '@/components/liquid-glass/glass-toast'
import { NowContext } from './data-context'
import { router } from './router'
import { boot } from './runtime'

export function App() {
  const { opened } = useSyncExternalStore(boot.subscribe, boot.get)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => setNow(new Date())
    const timer = setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  // Enquanto a sessão é conferida, a marca que veio no HTML continua na frente.
  if (!opened) return null
  return (
    <MotionConfig reducedMotion="user">
      <QueryClientProvider client={queryClient}>
        <NowContext value={now}><RouterProvider router={router} /></NowContext>
      </QueryClientProvider>
      <GlassToaster aria-label="Avisos" align="center" offset={88} title="Avisos" labels={{ less: 'Mostrar menos', clear: 'Limpar' }} />
    </MotionConfig>
  )
}
