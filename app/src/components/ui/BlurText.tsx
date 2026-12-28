import { useState } from 'react'

/**
 * Letras que entram em foco, uma onda só. Portado do Blur Reveal da Spell UI (MIT) para CSS.
 * Terminada a entrada, sobra o texto comum: seleção, busca do navegador e leitura ficam normais.
 */
export function BlurText({ children }: { children: string }) {
  const [settled, setSettled] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  if (settled) return children
  let n = 0
  const last = children.replaceAll(' ', '').length - 1
  return (
    <>
      <span className="sr-only">{children}</span>
      <span aria-hidden className="letras">
        {children.split(' ').map((word, w) => (
          <span key={w}>
            {w > 0 && ' '}
            <span className="inline-block whitespace-nowrap">
              {[...word].map((letter, i) => {
                const at = n++
                return <span key={i} className="letra" style={{ animationDelay: `${Math.min(at * 16, 420)}ms` }} onAnimationEnd={at === last ? () => setSettled(true) : undefined}>{letter}</span>
              })}
            </span>
          </span>
        ))}
      </span>
    </>
  )
}
