/** Se a aba for para segundo plano no meio do efeito, os quadros param; não segure a tela para sempre. */
const GIVE_UP_MS = 4000

/**
 * Resolve quando o botão de vidro terminou de mostrar o sucesso.
 *
 * O kit não oferece callback de fim. Os dois sinais usados são os que ele documenta no código:
 * o rótulo e o visto entram por animação CSS, e enquanto o vidro está cheio o hospedeiro carrega
 * `--glass-bend` (removido ao repousar). Sem WebGL ou com movimento reduzido a propriedade nunca
 * aparece, e basta o fim das animações CSS.
 */
export async function glassAtRest(host: HTMLElement): Promise<void> {
  const giveUp = new Promise<void>((resolve) => setTimeout(resolve, GIVE_UP_MS))
  await Promise.race([settled(host), giveUp])
}

async function settled(host: HTMLElement): Promise<void> {
  // Dois quadros: o React já pintou o estado de sucesso e o vidro já começou a crescer.
  await nextFrame()
  await nextFrame()
  const finite = host
    .getAnimations({ subtree: true })
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
  await Promise.allSettled(finite.map((a) => a.finished))
  await new Promise<void>((resolve) => {
    const swollen = () => host.isConnected && host.style.getPropertyValue('--glass-bend') !== ''
    if (!swollen()) return resolve()
    const observer = new MutationObserver(() => {
      if (swollen()) return
      observer.disconnect()
      resolve()
    })
    observer.observe(host, { attributes: true, attributeFilter: ['style'] })
  })
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
