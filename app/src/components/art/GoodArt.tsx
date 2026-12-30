import type { ReactNode } from 'react'
import { cx } from '@/components/ui/cx'
import type { GoodKind, GoodState } from '@/domain/goods'
import { Planet, at, Block, floor, matrix, on, path, round, rounded, type P } from './iso'
import { scenes } from './scenes'

/** O item deitado: planos finos ficam mais legíveis no chão do que em pé. */
const O: P = [0, 0]
const lay = (z: number) => floor(O, 0, 0, z)
const down = (depth: number): P => [0, depth]

const flat = {
  celular: (
    <Block shape={rounded(0, 0, 196, 96, 19)} plane={lay(11)} by={down(11)}>
      <path d={path(rounded(5, 5, 186, 86, 14))} className="risco" />
      <rect x={13} y={35} width={9} height={26} rx={4.5} className="miolo" />
      <path d="M52 82 92 14M72 82l40-68" className="risco" />
      <g transform="translate(100 48) rotate(-90) translate(-24 16)"><Planet x={0} y={0} size={48} /></g>
      <path d="M185 34v28" className="traco grosso" />
    </Block>
  ),
  capa: (
    <>
      <Block shape={rounded(0, 0, 196, 98, 23)} plane={lay(17)} by={down(17)}>
        <path d={path(rounded(7, 7, 182, 84, 17))} className="risco" />
        <path d={path(rounded(14, 14, 50, 46, 14))} className="poco" />
        {[[28, 27], [28, 47], [48, 37]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={6} className="miolo" />)}
        <circle cx={118} cy={49} r={30} className="risco" /><circle cx={118} cy={49} r={23} className="risco" />
        <g transform="translate(118 49) rotate(-90) translate(-13 -13)"><Planet x={0} y={-1} size={26} /></g>
      </Block>
      <path d="M70 0h22M104 0h36" transform={matrix({ a: [0.92, 0.27], b: [0, 1], o: at(O, 0, 98, 9) })} className="traco grosso" />
    </>
  ),
  pelicula: (
    <>
      <Block shape={rounded(0, 0, 196, 96, 18)} plane={lay(0)} by={down(2.5)} face="corpo"><path d={path(rounded(5, 5, 186, 86, 13))} className="risco tracejado" /></Block>
      <Block shape={rounded(0, 0, 196, 96, 18)} plane={lay(30)} by={down(2.5)} face="lamina">
        <path d={path(rounded(5, 5, 186, 86, 13))} className="risco" />
        <rect x={13} y={33} width={11} height={30} rx={5.5} className="risco" />
        <path d="M60 84 102 12M78 84l42-72M134 84l24-41" className="traco" />
        <path d="M196 34h12a5 5 0 0 1 5 5v18a5 5 0 0 1-5 5h-12Z" className="miolo" />
      </Block>
    </>
  ),
  relogio: (
    <>
      <Block shape={rounded(-86, 17, 90, 36, 13)} plane={lay(4)} by={down(4)}>{[-72, -60, -48, -36, -24].map((x) => <ellipse key={x} cx={x} cy={35} rx={3} ry={3.6} className="poco" />)}</Block>
      <Block shape={rounded(74, 17, 84, 36, 6)} plane={lay(4)} by={down(4)}><path d="M88 22h58M88 48h58" className="risco tracejado" /></Block>
      <path d={path(rounded(150, 12, 14, 46, 4).map((p) => on(lay(6), p)))} className="traco grosso" />
      <Block shape={round(41, 74, 7, 4)} plane={lay(12)} by={down(6)} />
      <Block shape={rounded(0, 0, 80, 70, 23)} plane={lay(19)} by={down(18)}>
        <path d={path(rounded(6, 6, 68, 58, 18))} className="risco" />
        {Array.from({ length: 12 }, (_, i) => <path key={i} d={`M40 11v${i % 3 ? 3 : 6}`} transform={`rotate(${i * 30} 40 35)`} className="traco" />)}
        <path d="M40 35 28 26M40 35l15-13" className="traco grosso" /><circle cx={40} cy={35} r={3.4} className="miolo" />
      </Block>
    </>
  ),
} satisfies Partial<Record<GoodKind, ReactNode>>

/** Moldura de cada desenho, para todos ocuparem o mesmo espaço. */
const frame: Record<GoodKind, readonly [x: number, y: number, w: number, h: number]> = {
  celular: [-51, -9, 225, 97], capa: [-50, -14, 222, 102], pelicula: [-51, -28, 245, 119], relogio: [-106, -19, 249, 83], perfume: [97, 44, 144, 226],
  fone: [68, 97, 204, 159], carregador: [101, 60, 150, 180], cabo: [68, 60, 254, 204], som: [67, 101, 218, 150], caixa: [61, 76, 216, 189],
}

/** Um item sozinho, em volume e com a cor do estado. */
export function GoodArt({ kind, state = 'neutro', className }: { kind: GoodKind; state?: GoodState; className?: string }): ReactNode {
  const [x, y, w, h] = frame[kind]
  const scale = Math.min(200 / w, 120 / h)
  const art = kind in flat ? flat[kind as keyof typeof flat] : scenes[kind as keyof typeof scenes].art
  return (
    <svg viewBox="0 0 212 132" aria-hidden className={cx('aparelho', className)}>
      <g transform={`translate(${106 - (x + w / 2) * scale} ${66 - (y + h / 2) * scale}) scale(${scale})`} className={cx('solo', state !== 'neutro' && 'acesa')} data-estado={state === 'neutro' ? undefined : state}>{art}</g>
    </svg>
  )
}
