import { useEffect, useRef } from 'react'
import { cx } from '@/components/ui/cx'

/* O planeta fica à direita do palco; as órbitas são o anel da marca, na mesma inclinação. */
const [CX, CY, TILT] = [1120, 170, -18]
const orbits = [[250, 70], [390, 112], [560, 164], [760, 226], [990, 300], [1250, 386]] as const
const ring = ([rx, ry]: readonly [number, number]) => `M${CX - rx} ${CY}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0`
/** Luas: cada uma parada na sua órbita, em graus. */
const moons = [[0, 205], [1, 160], [2, 118], [3, 172], [4, 140]].map(([orbit, degrees]) => {
  const [rx, ry] = orbits[orbit]
  const at = (degrees * Math.PI) / 180
  return [Math.round(CX + rx * Math.cos(at)), Math.round(CY + ry * Math.sin(at))]
})

/** Órbitas atrás dos palcos escuros, com pulsos de luz correndo por elas. */
export function Orbitas({ className }: { className?: string }) {
  const art = useRef<SVGSVGElement>(null)
  // Fora da tela os pulsos param, e seguem de onde estavam quando o palco volta.
  useEffect(() => {
    const el = art.current
    if (!el) return
    const seen = new IntersectionObserver(([entry]) => el.toggleAttribute('data-fora', !entry.isIntersecting))
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  return (
    <svg ref={art} viewBox="0 0 1440 420" preserveAspectRatio="xMidYMid slice" aria-hidden className={cx('orbitas', className)}>
      <g transform={`rotate(${TILT} ${CX} ${CY})`}>
        {orbits.map((o) => <path key={o[0]} d={ring(o)} />)}
        {orbits.map((o, i) => <path key={`p${o[0]}`} d={ring(o)} pathLength={100} className="pulso" style={{ animationDelay: `${-i * 2.3}s`, animationDuration: `${8 + (i % 3) * 2}s` }} />)}
        {moons.map(([x, y]) => <circle key={x} cx={x} cy={y} r={2.5} />)}
      </g>
    </svg>
  )
}
