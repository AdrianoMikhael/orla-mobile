import type { ReactNode } from 'react'
import { cx } from '@/components/ui/cx'
import { goodStateLabel, partLabel, type GoodKind, type GoodState, type PhonePart } from '@/domain/goods'
import type { P } from './iso'
import { Phone, phoneAnchor } from './phone'
import { scenes } from './scenes'

const kindLabel: Record<GoodKind, string> = { celular: 'Celular', relogio: 'Relógio', perfume: 'Perfume', fone: 'Fone de ouvido', carregador: 'Carregador', cabo: 'Cabo', capa: 'Capa', pelicula: 'Película', som: 'Caixa de som', caixa: 'Embalagem' }

/** Quebra um texto em até `rows` linhas de `size` letras; o que não couber vira reticências (o texto inteiro fica no nome acessível). */
function wrap(text: string, size: number, rows = 2): string[] {
  const lines: string[] = ['']
  for (const word of text.trim().split(/\s+/)) {
    const last = lines[lines.length - 1]
    if (!last || last.length + word.length < size) lines[lines.length - 1] = last ? `${last} ${word}` : word
    else lines.push(word)
  }
  const kept = lines.slice(0, rows)
  if (lines.length > rows) kept[rows - 1] += '…'
  return kept.map((line) => (line.length > size + 2 ? `${line.slice(0, size)}…` : line))
}

/**
 * O produto em raio-X. Aberto, as camadas se separam e mostram o miolo; `part` acende uma peça do celular
 * e `state` acende o conjunto (ou a peça, quando há uma).
 */
export function Product({ kind, state = 'neutro', part, open, label, className }: { kind: GoodKind; state?: GoodState; part?: PhonePart | null; open?: boolean; /** Nome ligado ao desenho por uma linha. */ label?: [strong: string, small: string]; className?: string }): ReactNode {
  const piece = kind === 'celular' ? part : null
  const glow = piece && state === 'neutro' ? 'alvo' : state
  const scene = kind === 'celular' ? null : scenes[kind]
  const whole = !piece && state !== 'neutro'
  const [sx, sy, rx, ry] = scene ? scene.shadow : [160, 276, 92, 14]
  const mark: P = scene ? scene.aim[open ? 1 : 0] : phoneAnchor(piece, Boolean(open))
  const name = label ? label.join(', ') : [kindLabel[kind], piece && partLabel[piece].toLowerCase(), glow !== 'neutro' && goodStateLabel[glow]].filter(Boolean).join(', ')
  const [strong, small] = label ? [wrap(label[0], 11, 3), wrap(label[1], 16)] : [[], []]
  return (
    <svg viewBox={label ? '-6 -88 484 392' : open ? '0 -88 340 384' : '0 0 340 296'} role="img" aria-label={name} className={cx('aparelho', className)} data-aberto={open || undefined} data-parte={piece ?? undefined}>
      <ellipse cx={sx} cy={sy} rx={rx} ry={ry} className="sombra-chao" />
      <g className={cx(whole && 'conjunto acesa')} data-estado={whole ? glow : undefined}>{scene ? scene.art : <Phone part={piece} state={glow} />}</g>
      {open && !piece && state === 'neutro' && <path d="M20 0h300" className="varredura" />}
      {label && (
        <g className="etiqueta" data-estado={glow}>
          <circle cx={mark[0]} cy={mark[1]} r={4} />
          <path d={`M${mark[0]} ${mark[1]}L352 ${mark[1]}`} />
          <text x={360} y={mark[1] - 2 - (strong.length - 1) * 22}>{strong.map((line, i) => <tspan key={i} x={360} dy={i && 22}>{line}</tspan>)}</text>
          <text x={360} y={mark[1] + 17} className="menor">{small.map((line, i) => <tspan key={i} x={360} dy={i && 17}>{line}</tspan>)}</text>
        </g>
      )}
    </svg>
  )
}
