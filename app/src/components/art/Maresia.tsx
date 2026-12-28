import { cx } from '@/components/ui/cx'

/** Uma linha de orla: arcos em sequência que perdem altura longe da praia. `up` inverte a crista. */
const shore = (y: number, start: number, width: number, height: number, count: number) =>
  `M${start} ${y}${Array.from({ length: count }, (_, i) => {
    const rise = height * (0.55 + 0.45 * Math.sin((i + 1) * 1.7) ** 2)
    return `c${width * 0.22} ${-rise} ${width * 0.72} ${-rise} ${width} 0`
  }).join('')}`

/* Da linha do horizonte (arcos curtos e rasos) até a praia (largos e altos). */
const lines = [
  shore(58, -60, 176, 22, 9), shore(104, -150, 212, 32, 8), shore(160, -40, 256, 44, 7), shore(226, -190, 304, 58, 6), shore(302, -70, 362, 74, 5), shore(392, -240, 430, 92, 5),
]
/** Faróis: pequenas boias no encontro de dois arcos. */
const buoys = [[116 + 176 * 4, 58], [62 + 212 * 5, 104], [216 + 256 * 1, 160], [114 + 304 * 3, 226], [292 + 362 * 1, 302]]

/** Linhas de orla atrás dos palcos escuros, com pulsos de luz correndo pela crista. */
export function Maresia({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1440 420" preserveAspectRatio="xMidYMid slice" aria-hidden className={cx('maresia', className)}>
      {lines.map((d) => <path key={d} d={d} />)}
      {lines.map((d, i) => <path key={`p${d}`} d={d} pathLength={100} className="pulso" style={{ animationDelay: `${-i * 2.3}s`, animationDuration: `${8 + (i % 3) * 2}s` }} />)}
      {buoys.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={2.5} />)}
    </svg>
  )
}
