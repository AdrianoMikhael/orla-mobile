import { useSyncExternalStore } from 'react'
import * as engine from '@/components/liquid-glass/engine'
import * as controls from '@/components/liquid-glass/controls/glass/runtime'
import * as gather from '@/components/liquid-glass/glass-gather'
import * as sweep from '@/components/liquid-glass/glass-sweep'
import * as waves from '@/components/liquid-glass/glass-wave-renderer'
import type { ShaderJob } from './glass-worker'

/*
 * O kit pergunta se o shader compilou logo depois de pedir, e essa pergunta segura a página até a
 * placa responder: até 15 s na primeira visita, em Windows com vídeo integrado. Um worker compila o
 * mesmo shader antes, enquanto a abertura prepara os dados. Se der tempo, a primeira tela já nasce
 * com o vidro. Se não der, ela abre com a versão em CSS do próprio kit, e o worker termina por trás:
 * o navegador guarda o resultado e a próxima abertura tem o vidro.
 */

/** Quanto a abertura espera pelo vidro. Com o shader já guardado, ele fica pronto bem antes disto. */
const GIVE_UP_MS = 1_500

/*
 * O clarão do toque multiplica a luz do que já está na tela. No azul, a força original clareia
 * o botão e o texto branco some. Estes são os números que o motor lê a cada quadro; o efeito é o mesmo.
 */
for (const glow of [engine.GLOW, engine.GLOW_SMALL]) Object.assign(glow, { amount: 0.1, stack: 1 })

/*
 * Sem fusão entre vidros vizinhos. O motor guarda onde cada vidro estava e não refaz a conta quando o
 * painel rola: a pílula e a bolinha ficavam grudadas numa posição antiga, com um bico ou uma mordida fixa.
 */
engine.COHESION.on = false

let ready = false
const listeners = new Set<() => void>()

/** Desfaz `openWithoutGlass`. */
let allowGlass: (() => void) | null = null

/**
 * Abre sem o vidro. O kit usa a versão em CSS quando não há WebGL, e é isso que ele passa a ver.
 * Ligar antes de o worker terminar pararia a página; quando ele termina, `glassArrived` libera.
 */
function openWithoutGlass(): void {
  if (ready) return
  const original = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, kind: string, options?: unknown) => RenderingContext | null
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: unknown) {
    return kind.startsWith('webgl') ? null : original.call(this, kind, options)
  } as typeof HTMLCanvasElement.prototype.getContext
  allowGlass = () => { HTMLCanvasElement.prototype.getContext = original as typeof HTMLCanvasElement.prototype.getContext }
  forceGlass()
}

/** Tudo compilado depois de abrir sem vidro: o que for montado daqui em diante já o usa. O que está na tela fica como está. */
function glassArrived(): void {
  if (!allowGlass) return
  allowGlass()
  allowGlass = null
  document.documentElement.dataset.vidro = 'pronto'
  engine.retryGlassEngine()
  controls.retryRuntime()
}

/** Libera a primeira tela. */
export function forceGlass(): void {
  if (ready) return
  ready = true
  document.documentElement.dataset.vidro = allowGlass ? 'simples' : 'pronto'
  for (const listener of listeners) listener()
}

export function useGlassReady(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    () => ready,
  )
}

function jobs(): ShaderJob[] {
  // Exportados na montagem por `vite-glass-shaders.ts`.
  const of = (module: object) => (module as { __shaders: Record<string, string> }).__shaders as Record<string, string>
  const main = of(engine)
  const small = of(controls)
  const search = of(gather)
  const band = of(sweep)
  const wave = of(waves)
  const pair = (set: Record<string, string>, vertex: string, fragment: string, bind?: Record<string, number>): ShaderJob['pairs'][number] => [set[vertex] ?? '', set[fragment] ?? '', bind]
  const dots = { aPos: 0, aDot: 0 }
  return [
    { kind: 'webgl2', pairs: [pair(main, 'VERTEX', 'FRAGMENT'), pair(small, 'VERTEX', 'FRAGMENT', { aPos: 0, aUv: 1 }), pair(main, 'VERTEX', 'MIX')] },
    // Efeitos de busca e de confirmação, usados só depois de um toque.
    { kind: 'webgl2', pairs: [pair(search, 'VERTEX', 'FRAGMENT')] },
    { kind: 'webgl2', pairs: [pair(wave, 'VERT', 'MAIN_FRAG', dots), pair(wave, 'VERT', 'BLUR_FRAG', dots), pair(wave, 'VERT', 'COPY_FRAG', dots), pair(wave, 'DOT_VERT', 'DOT_FRAG', dots)] },
    { kind: 'webgl', pairs: [pair(band, 'VERTEX', 'FRAGMENT')] },
  ]
}

let started = false

export function warmGlass(): void {
  if (started) return
  started = true
  if (typeof OffscreenCanvas === 'undefined') {
    requestAnimationFrame(() => setTimeout(forceGlass))
    return
  }
  const worker = new Worker(new URL('./glass-worker.ts', import.meta.url), { type: 'module' })
  const list = jobs()
  let left = list.length
  worker.onmessage = () => {
    forceGlass()
    if (--left === 0) glassArrived()
  }
  worker.onerror = forceGlass
  setTimeout(openWithoutGlass, GIVE_UP_MS)
  worker.postMessage(list)
}
