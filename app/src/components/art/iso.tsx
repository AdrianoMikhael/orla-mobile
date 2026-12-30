import type { CSSProperties, ReactNode } from 'react'

/*
 * Projeção: `u` corre para a direita, `v` vem para a frente e `z` sobe. Todo desenho é plano e só muda
 * de plano; o volume é a silhueta desse plano empurrada numa direção da tela.
 */
export type P = readonly [x: number, y: number]
export interface Plane { a: P; b: P; o: P }

export const U: P = [0.92, 0.27]
export const V: P = [-0.6, 0.4]
/** Para o fundo, a partir de um plano em pé. */
export const back = (depth: number): P => [-V[0] * depth, -V[1] * depth]
export const at = ([ox, oy]: P, u: number, v: number, z: number): P => [ox + U[0] * u + V[0] * v, oy + U[1] * u + V[1] * v - z]

export const floor = (o: P, u = 0, v = 0, z = 0): Plane => ({ a: U, b: V, o: at(o, u, v, z) })
export const wall = (o: P, u = 0, v = 0, z = 0): Plane => ({ a: U, b: [0, 1], o: at(o, u, v, z) })
/** Lateral direita, lida da frente para o fundo. */
export const flank = (o: P, u = 0, v = 0, z = 0): Plane => ({ a: back(1), b: [0, 1], o: at(o, u, v, z) })
export const move = (plane: Plane, [x, y]: P): Plane => ({ ...plane, o: [plane.o[0] + x, plane.o[1] + y] })

const n = (value: number) => String(Math.round(value * 100) / 100)
export const matrix = ({ a, b, o }: Plane) => `matrix(${[...a, ...b, ...o].map(n).join(' ')})`
export const on = ({ a, b, o }: Plane, [x, y]: P): P => [o[0] + a[0] * x + b[0] * y, o[1] + a[1] * x + b[1] * y]
export const path = (points: readonly P[], open = false) => `M${points.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}${open ? '' : 'Z'}`

const range = (count: number) => Array.from({ length: count }, (_, i) => i)
/** Contorno de um retângulo de cantos redondos, em pontos. */
export function rounded(x: number, y: number, w: number, h: number, r: number, steps = 7): P[] {
  const corners: [number, number, number][] = [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]]
  return corners.flatMap(([cx, cy, from]) => range(steps + 1).map((i): P => {
    const angle = ((from + (i / steps) * 90) * Math.PI) / 180
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)]
  }))
}
export const round = (cx: number, cy: number, r: number, ry = r): P[] => range(40).map((i): P => [cx + r * Math.cos((i / 40) * 2 * Math.PI), cy + ry * Math.sin((i / 40) * 2 * Math.PI)])

const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
/** Envoltória convexa: a silhueta de um volume é a dos seus dois extremos. */
export function hull(points: readonly P[]): P[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: readonly P[]) => {
    const out: P[] = []
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop()
      out.push(p)
    }
    return out.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.reverse())]
}

/** Volume convexo: face, silhueta e a tira lateral que recebe luz (a de cima ou a da frente). */
export function solid(outline: readonly P[], plane: Plane, by: P) {
  const face = outline.map((p) => on(plane, p))
  const far = face.map(([x, y]): P => [x + by[0], y + by[1]])
  const size = outline.length
  const middle: P = [face.reduce((sum, p) => sum + p[0], 0) / size, face.reduce((sum, p) => sum + p[1], 0) / size]
  const lit = outline.map((p, i) => {
    const next = (i + 1) % size
    const [dx, dy] = [outline[next][0] - p[0], outline[next][1] - p[1]]
    const [q, r] = [face[i], face[next]]
    let normal: P = [r[1] - q[1], q[0] - r[0]]
    if (normal[0] * ((q[0] + r[0]) / 2 - middle[0]) + normal[1] * ((q[1] + r[1]) / 2 - middle[1]) < 0) normal = [-normal[0], -normal[1]]
    return Math.abs(dx) > Math.abs(dy) && normal[0] * by[0] + normal[1] * by[1] > 0
  })
  const start = lit.findIndex((yes, i) => yes && !lit[(i + size - 1) % size])
  const strip: number[] = []
  if (start >= 0) for (let i = start; lit[i % size] && strip.length < size; i++) strip.push(i % size)
  const edge = strip.length ? [...strip, (strip[strip.length - 1] + 1) % size] : []
  return { side: path(hull([...face, ...far])), light: edge.length ? path([...edge.map((i) => face[i]), ...edge.map((i) => far[i]).reverse()]) : '', face: path(face) }
}

/** Borda de um volume oco: só a lateral, para a face deixar ver o que há atrás. */
export function Rim({ shape, plane, by }: { shape: readonly P[]; plane: Plane; by: P }) {
  const near = shape.map((p) => on(plane, p))
  return <path d={`${path(hull([...near, ...near.map(([x, y]): P => [x + by[0], y + by[1]])]))}${path(near)}`} fillRule="evenodd" className="lado" />
}

/** Bloco com lateral, luz e face; o conteúdo é desenhado no plano da face. */
export function Block({ shape, plane, by, face = 'corpo', side = 'lado', children }: { shape: readonly P[]; plane: Plane; by: P; face?: string; side?: string; children?: ReactNode }) {
  const drawn = solid(shape, plane, by)
  return (
    <>
      <path d={drawn.side} className={side} />
      {drawn.light && <path d={drawn.light} className="luz" />}
      <path d={drawn.face} className={face} />
      {children && <g transform={matrix(plane)}>{children}</g>}
    </>
  )
}

/** Camada que se afasta do corpo conforme `--abre` vai de 0 a 1. */
export const Layer = ({ shift: [x, y], children }: { shift: P; children: ReactNode }) => <g className="camada" style={{ '--dx': `${x}px`, '--dy': `${y}px` } as CSSProperties}>{children}</g>
/** Linhas de montagem: ligam os cantos de uma camada aos da vizinha e crescem junto com a abertura. */
export const Guides = ({ from, to }: { from: readonly P[]; to: P }) => <>{from.map(([x, y]) => <g key={`${x}-${y}`} transform={`translate(${n(x)} ${n(y)})`}><path d={`M0 0L${to[0]} ${to[1]}`} className="guia" /></g>)}</>
/** O planeta e o anel da marca, no plano em que estiverem. */
export const Planet = ({ x, y, size }: { x: number; y: number; size: number }) => <path d="M6.8 13A8 8 0 0 1 21.6 10.8M9.4 20.7A8 8 0 0 0 22.1 16.8M21.8 8.7A13 4.4 -18 1 1 5.2 14.1" transform={`translate(${x} ${y}) scale(${n(size / 29)})`} className="arcos" />
