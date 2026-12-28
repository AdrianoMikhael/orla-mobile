import { INTRO_MS, introSeen, REVEAL_MS, type Boot } from './boot'

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** O que resta da introdução, contado da primeira pintura e não do fim do download. */
export function introPromise(): Promise<void> {
  if (introSeen() || reduced()) return Promise.resolve()
  const painted = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? performance.now()
  return wait(Math.max(0, painted + INTRO_MS - performance.now()))
}

const box = () => document.getElementById('abertura')

/** Some por opacidade e sai do documento: a marca não volta ao trocar de tela. */
export async function revealApp(): Promise<void> {
  const splash = box()
  const root = document.getElementById('root')
  if (splash && !reduced() && document.visibilityState === 'visible') {
    const fade = splash.animate([{ opacity: 1 }, { opacity: 0 }], { duration: REVEAL_MS, fill: 'forwards' })
    // Uma aba que vai para segundo plano para de animar; o aplicativo abre do mesmo jeito.
    await Promise.race([fade.finished.catch(() => undefined), wait(REVEAL_MS + 220)])
  }
  splash?.remove()
  root?.removeAttribute('inert')
  root?.removeAttribute('aria-busy')
  const title = root?.querySelector<HTMLElement>('h1')
  if (title && (document.activeElement === document.body || !document.activeElement)) title.focus({ preventScroll: true })
}

/** Mostra demora ou falha na própria abertura, com uma ação só. */
export function describeBoot(boot: Boot): void {
  const area = box()?.querySelector('.aviso')
  if (!area) return
  const show = (lines: [strong: string, text: string] | null) => {
    if (!lines) return area.replaceChildren()
    const title = Object.assign(document.createElement('strong'), { textContent: `${lines[0]} ` })
    const text = document.createElement('p')
    text.append(title, lines[1])
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Tentar novamente' })
    button.addEventListener('click', () => void boot.retry())
    area.replaceChildren(text, button)
  }
  let shown = ''
  const update = () => {
    const { phase, slow, limited, denied } = boot.get()
    const next = phase === 'error' ? (limited ? 'limite' : denied ? 'endereco' : 'erro') : slow ? 'demora' : ''
    if (next === shown) return
    shown = next
    if (next === 'erro') show(['O servidor não respondeu.', 'Confira a conexão e se o sistema está ligado. Nada foi perdido.'])
    else if (next === 'endereco') show(['O servidor não aceita este endereço.', 'Abra pelo endereço de costume ou peça a quem cuida do sistema para liberar este.'])
    else if (next === 'limite') show(['Muitas entradas nesta rede.', 'O servidor pede uma pausa. Espere alguns minutos e tente de novo.'])
    else if (next === 'demora') show(['Está demorando mais que o normal.', 'Ainda estou esperando o servidor.'])
    else show(null)
  }
  update()
  boot.subscribe(update)
}
