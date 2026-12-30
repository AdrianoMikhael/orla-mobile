import type { ReactNode } from 'react'
import { cx } from '@/components/ui/cx'
import type { PhonePart } from '@/domain/goods'
import { Planet, back, Block, Guides, Layer, matrix, move, on, path, Rim, rounded, type P, type Plane } from './iso'

/*
 * O celular em pé, um pouco inclinado. As peças são desenhadas planas, com as cores das variáveis
 * --p-traco, --p-face, --p-forte (veja .aparelho em arte.css).
 */
const line = { stroke: 'var(--p-traco)', strokeWidth: 1.3, vectorEffect: 'non-scaling-stroke' as const, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const }
const face = { ...line, fill: 'var(--p-face)' }
const bare = { ...line, fill: 'none' }
const solid = { fill: 'var(--p-forte)' }

const [W, H] = [114, 222]
const front: Plane = { a: [0.92, 0.27], b: [-0.1, 1.03], o: [129, 15] }
const deep = (depth: number) => move(front, back(depth))
const [glass, frame, shell] = [front, deep(4), deep(15)]
const body = rounded(0, 0, W, H, 22)
const corners: P[] = [[6, 6], [W - 6, 6], [6, H - 6], [W - 6, H - 6]]

const screenShift: P = [-99, 22]
const frameShift: P = [0, -40]
const shellShift: P = [88, -90]

/** Peças do miolo: desenho, posição no quadro e tamanho. */
const parts: Record<Exclude<PhonePart, 'tela' | 'traseira'>, { spot: P; size: P; art: ReactNode }> = {
  placa: {
    spot: [11, 12], size: [44, 146],
    art: (
      <>
        <path d="M4 0H40a4 4 0 0 1 4 4V42a4 4 0 0 1-4 4H22V142a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4Z" {...face} />
        <rect x={13} y={11} width={20} height={20} rx={2} {...bare} /><rect x={17} y={15} width={12} height={12} rx={1} {...solid} />
        <path d="M5 8v30M39 8v28M13 36h20M6 52v12M11 52v12M16 52v12" {...bare} />
        <rect x={5} y={72} width={12} height={16} rx={1.5} {...solid} /><rect x={5} y={94} width={12} height={9} rx={1.5} {...bare} />
        <path d="M5 111h12M5 116h12M5 121h12" {...bare} /><circle cx={11} cy={134} r={3} {...bare} />
      </>
    ),
  },
  camera: {
    spot: [61, 11], size: [42, 46],
    art: (
      <>
        <rect width={42} height={46} rx={11} {...face} />
        {[[12.5, 13], [12.5, 33], [30.5, 23]].map(([x, y]) => <g key={`${x}-${y}`}><circle cx={x} cy={y} r={8} {...bare} /><circle cx={x} cy={y} r={3.6} {...solid} /></g>)}
        <circle cx={31} cy={8.5} r={2.4} {...solid} /><path d="M28 38h7" {...bare} />
      </>
    ),
  },
  bateria: {
    spot: [38, 64], size: [65, 94],
    art: (
      <>
        <rect width={65} height={94} rx={5} {...face} />
        <rect x={5} y={5} width={55} height={84} rx={3} {...bare} />
        <path d="M34 30 24 48h16L30 65" {...bare} strokeWidth={2} /><path d="M12 77h41" {...bare} opacity={0.6} />
        <rect x={-5} y={12} width={5} height={14} rx={1} {...solid} />
      </>
    ),
  },
  alto_falante: {
    spot: [69, 170], size: [34, 40],
    art: (
      <>
        <rect width={34} height={40} rx={6} {...face} />
        <rect x={6} y={6} width={22} height={20} rx={5} {...bare} />
        <path d="M11 12v8M15 12v8M19 12v8M23 12v8" {...bare} /><path d="M7 33h20" {...bare} strokeDasharray="2 3" strokeWidth={2} />
      </>
    ),
  },
  conector: {
    spot: [41, 192], size: [24, 21],
    art: (
      <>
        <path d="M3 0h18a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3V3a3 3 0 0 1 3-3Z" {...face} />
        <rect x={4} y={9} width={16} height={7} rx={3.5} {...solid} /><path d="M7 4h10" {...bare} />
      </>
    ),
  },
}
type Inner = keyof typeof parts
const inner = Object.keys(parts) as Inner[]
const centerOf = (spot: P, size: P): P => [spot[0] + size[0] / 2, spot[1] + size[1] / 2]
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]]

/** Onde a etiqueta de cada peça nasce, já com o deslocamento da camada (só vale com o celular aberto). */
export function phoneAnchor(part: PhonePart | null | undefined, open: boolean): P {
  const by = (shift: P): P => (open ? shift : [0, 0])
  if (part === 'tela') return add(on(glass, [W * 0.72, H * 0.5]), by(screenShift))
  if (part === 'traseira') return add(on(shell, [W * 0.75, H * 0.62]), by(shellShift))
  if (part) return add(on(frame, centerOf(parts[part].spot, parts[part].size)), by(frameShift))
  return open ? add(on(shell, [W * 0.75, H * 0.62]), shellShift) : on(glass, [W * 0.8, H * 0.5])
}

/** As três camadas do celular: traseira, quadro com o miolo e tela. `part` acende uma peça. */
export function Phone({ part, state }: { part?: PhonePart | null; state: string }) {
  const lit = (name: PhonePart) => ({ className: cx('peca', part === name && 'acesa'), 'data-estado': part === name ? state : undefined })
  const put = (name: Inner) => <g key={name} transform={`translate(${parts[name].spot.join(' ')})`} {...lit(name)}>{parts[name].art}</g>
  const seeThrough = part && part !== 'tela' && part !== 'traseira'
  const button = (y: number, height: number) => <path d={`M4 ${y}h4v${height}h-4Z`} transform={matrix({ a: back(1), b: front.b, o: on(frame, [W, 0]) })} className="risco" />
  return (
    <>
      <Layer shift={shellShift}>
        <g {...lit('traseira')}>
          <Block shape={body} plane={shell} by={back(4)} face={cx('corpo', part === 'traseira' && 'cheia')}>
            <rect x={60} y={9} width={45} height={49} rx={13} {...bare} />
            {[[73.5, 24], [73.5, 44], [91.5, 34]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={8.5} {...bare} />)}
            {[36, 29].map((r) => <circle key={r} cx={W / 2} cy={118} r={r} {...bare} opacity={0.8} />)}
            <path d={`M${W / 2} 158v26`} {...bare} opacity={0.8} />
            <Planet x={W / 2 - 15} y={103} size={30} />
          </Block>
        </g>
      </Layer>
      <Layer shift={frameShift}>
        <Guides from={corners.map((p) => on(frame, p))} to={[shellShift[0] - frameShift[0], shellShift[1] - frameShift[1]]} />
        <Block shape={body} plane={frame} by={back(10)}>
          <rect x={5} y={5} width={W - 10} height={H - 10} rx={17} className="poco" />
          <rect x={11} y={170} width={24} height={40} rx={5} className="risco" /><path d="M16 176h14v28H16Z" className="risco" />
          {[[57, 14], [31, 163], [106, 163], [66, 183]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={1.8} className="risco" />)}
          {/* A peça acesa é desenhada por último: nada passa na frente dela. */}
          {inner.filter((name) => name !== part).map(put)}
          {seeThrough && put(part)}
        </Block>
        {button(58, 20)}{button(88, 34)}
      </Layer>
      <Layer shift={screenShift}>
        <Guides from={corners.map((p) => on(glass, p))} to={[frameShift[0] - screenShift[0], frameShift[1] - screenShift[1]]} />
        <g {...lit('tela')}>
          {/* Com uma peça de dentro acesa, a tela vira só vidro: a peça aparece mesmo com o celular fechado. */}
          {seeThrough ? <><Rim shape={body} plane={glass} by={back(4)} /><path d={path(body.map((p) => on(glass, p)))} className="vidro" /></> : <Block shape={body} plane={glass} by={back(4)} face={cx('vidro', part === 'tela' && 'cheia')} />}
          <g transform={matrix(glass)}>
            <rect x={5} y={5} width={W - 10} height={H - 10} rx={17} {...bare} />
            <rect x={W / 2 - 15} y={11} width={30} height={9} rx={4.5} {...solid} /><circle cx={W / 2 + 9} cy={15.5} r={2.2} {...bare} />
            <path d="M16 128 66 40M16 156 84 36" {...bare} opacity={0.5} />
            {!seeThrough && <Planet x={W / 2 - 17} y={136} size={34} />}
            <path d={`M${W / 2 - 16} 208h32`} {...bare} strokeWidth={2} />
          </g>
        </g>
      </Layer>
    </>
  )
}
