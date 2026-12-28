import { useEffect, useRef, useState } from 'react'

const DURATION = 900
/** O número anda até o valor novo, junto com o desenho. Com movimento reduzido ou aba escondida, chega direto. */
export function useCount(target: number, from = 0): number {
  const [shown, setShown] = useState(from)
  const at = useRef(from)
  useEffect(() => {
    const start = at.current
    if (start === target) return
    const still = document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0
    let begin = 0
    const step = (now: number) => {
      begin ||= now
      const t = still ? 1 : Math.min(1, (now - begin) / DURATION)
      at.current = t === 1 ? target : start + (target - start) * (1 - (1 - t) ** 3)
      setShown(at.current)
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    // Sem quadros, a aba em segundo plano ficaria com o número antigo.
    const late = setTimeout(() => { cancelAnimationFrame(frame); at.current = target; setShown(target) }, DURATION + 400)
    return () => { cancelAnimationFrame(frame); clearTimeout(late) }
  }, [target])
  return shown
}
