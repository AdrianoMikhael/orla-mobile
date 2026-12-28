import { flushSync } from 'react-dom'
import { sweepFrom, sweepPage } from '@/components/liquid-glass/glass-sweep'

/** Azul da marca, do rastro para a frente da onda. */
const colors = ['#10285e', '#2455c7', '#86b0ff', '#e6efff']

/** A onda cobre a tela bem antes disto. */
const STUCK_MS = 2_500

/**
 * No WebKit (Safari e todo navegador do iPhone), a página cai quando a transição do kit fotografa um painel
 * aberto na camada do topo. Lá o painel fecha primeiro e a onda passa em seguida, do mesmo ponto.
 */
const webkit = typeof navigator !== 'undefined' && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent)

/** Troca a tela atrás de uma onda que sai do controle. Sem suporte ou com movimento reduzido, troca direto. */
export function turnPage(control: Element, change: () => void): void {
  const root = document.documentElement
  let done = false
  const apply = () => {
    if (done) return
    done = true
    root.dataset.virada = ''
    flushSync(change)
    setTimeout(() => delete root.dataset.virada, 400)
  }
  // Uma aba que saiu da frente não desenha a onda: a tela muda do mesmo jeito.
  if (document.hidden) return change()
  if (webkit && control.closest('[role=dialog]')) {
    const { at, span, above, from } = sweepFrom(control, 'center')
    apply()
    const wave = (tries: number) => {
      if (document.querySelector('[role=dialog]')) { if (tries > 0) requestAnimationFrame(() => wave(tries - 1)); return }
      sweepPage({ at, span, above, from, colors, work: Promise.resolve(), change: () => undefined })
    }
    requestAnimationFrame(() => wave(30))
    return
  }
  setTimeout(apply, STUCK_MS)
  if (!sweepPage({ ...sweepFrom(control, 'center'), colors, work: Promise.resolve(), change: apply })) apply()
}
