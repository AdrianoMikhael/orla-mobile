import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { GlassTabs } from '@/components/liquid-glass/glass-tabs'
import { cx } from './cx'

/** Escolha local na aba de vidro do kit. No celular a faixa rola de lado. */
export function ViewTabs<T extends string>({ label, value, onChange, options, className }: { label: string; value: T; onChange: (value: T) => void; options: { value: T; label: ReactNode; icon?: ReactNode }[]; className?: string }) {
  const strip = useRef<HTMLDivElement>(null)
  // Aberta pelo endereço, a aba escolhida pode estar fora da faixa.
  // Lida no próximo quadro, antes de pintar: medir aqui faria o navegador montar a página duas vezes.
  useLayoutEffect(() => {
    const next = requestAnimationFrame(() => {
      const box = strip.current
      const tab = box?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], [role="radio"][aria-checked="true"]')
      if (!box || !tab || box.scrollWidth <= box.clientWidth) return
      const [a, b] = [box.getBoundingClientRect(), tab.getBoundingClientRect()]
      if (b.left < a.left + 16) box.scrollLeft -= a.left + 16 - b.left
      else if (b.right > a.right - 16) box.scrollLeft += b.right - a.right + 16
    })
    return () => cancelAnimationFrame(next)
  }, [value])
  return (
    <div ref={strip} className={cx('faixa -mx-4 overflow-x-auto px-4 py-1 md:mx-0 md:px-0', className)}>
      <GlassTabs<T> aria-label={label} size="lg" className="abas-vidro bg-tinta/[0.07]!" highlightClassName="bg-superficie shadow-[0_1px_3px_rgb(20_33_58/0.18)]" value={value} onValueChange={onChange} options={options} />
    </div>
  )
}
