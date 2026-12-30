import { useId, type ReactNode } from 'react'
import type { GoodKind } from '@/domain/goods'
import { Planet, at, back, Block, flank, floor, Guides, hull, Layer, matrix, move, on, path, Rim, round, rounded, solid, U, wall, type P } from './iso'

/** Cada cena é desenhada fechada; `aim` diz onde a etiqueta nasce com o produto fechado e aberto. */
export interface Scene { shadow: readonly [cx: number, cy: number, rx: number, ry: number]; aim: readonly [closed: P, open: P]; art: ReactNode }

const down = (depth: number): P => [0, depth]
const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]]
const dash = 'risco tracejado'

// Relógio
const R: P = [119, 76]
const face = wall(R)
const [RW, RH] = [104, 116]
const caseShape = rounded(0, 0, RW, RH, 32)
/** Pulseira: sai da caixa e curva para trás. */
const strapEdge = (x: number, side: 1 | -1, inset: number): P[] => Array.from({ length: 13 }, (_, i) => {
  const turn = (i / 12) * 1.35
  const y = (side < 0 ? 8 : RH - 8) + side * 68 * Math.sin(turn)
  const depth = 8 + 46 * (1 - Math.cos(turn))
  return add(on(face, [x + inset * (i / 12), y]), back(depth))
})
const strap = (side: 1 | -1) => {
  const [left, right] = [strapEdge(19, side, 5), strapEdge(RW - 19, side, -5)]
  const thick = right.map((p) => add(p, back(6)))
  return { top: path([...left, ...right.toReversed()]), side: path([...right, ...thick.toReversed()]), end: path(hull([left[12], right[12], thick[12], add(left[12], back(6))])), mid: left.map((p, i): P => [(p[0] + right[i][0]) / 2, (p[1] + right[i][1]) / 2]) }
}
const [strapUp, strapDown] = [strap(-1), strap(1)]
const watchBody: P = [0, -26]
const watchGlass: P = [-88, 26]
const watchSensor: P = [94, -78]
const watch: Scene = {
  shadow: [168, 270, 78, 14],
  aim: [on(face, [RW * 0.7, RH * 0.5]), add(on(face, [RW * 0.72, RH * 0.42]), watchBody)],
  art: (
    <>
      <Layer shift={watchSensor}>
        <Block shape={round(RW / 2, RH / 2, 42)} plane={move(face, back(22))} by={back(6)}>
          <circle cx={RW / 2} cy={RH / 2} r={34} className="risco" /><circle cx={RW / 2} cy={RH / 2} r={17} className="risco" />
          {[0, 90, 180, 270].map((turn) => <circle key={turn} cx={RW / 2} cy={RH / 2 - 9} r={4} className="miolo" transform={`rotate(${turn} ${RW / 2} ${RH / 2})`} />)}
          {[45, 135, 225, 315].map((turn) => <circle key={turn} cx={RW / 2} cy={RH / 2 - 25.5} r={2.2} className="risco" transform={`rotate(${turn} ${RW / 2} ${RH / 2})`} />)}
        </Block>
      </Layer>
      <Layer shift={watchBody}>
        <Guides from={[on(face, [RW / 2, 16]), on(face, [RW / 2, RH - 16])]} to={[watchSensor[0] - watchBody[0], watchSensor[1] - watchBody[1]]} />
        {[strapDown, strapUp].map((s) => <g key={s.top}><path d={s.side} className="lado" /><path d={s.end} className="lado" /><path d={s.top} className="corpo" /></g>)}
        {[3, 5, 7].map((i) => strapDown.mid[i]).map(([x, y]) => <ellipse key={y} cx={x} cy={y} rx={3.4} ry={2.2} className="poco" />)}
        <path d={path(strapUp.mid.slice(4), true)} className={dash} />
        <Block shape={caseShape} plane={move(face, back(3))} by={back(19)}>
          <rect x={6} y={6} width={RW - 12} height={RH - 12} rx={27} className="poco" />
          <rect x={20} y={48} width={48} height={48} rx={6} className="miolo-face" /><path d="M46 57 38 71h12L42 86" className="traco" />
          <rect x={20} y={18} width={34} height={24} rx={4} className="miolo-face" /><rect x={26} y={23} width={14} height={14} rx={2} className="miolo" /><path d="M45 23v14M49 23v14" className="risco" />
          <path d="M62 20h12a10 10 0 0 1 10 10v8H62Z" className="miolo-face" /><path d="M75 48v48M80 48v44M85 48v38" className="risco" />
        </Block>
        <Block shape={round(10, 42, 6.5, 9)} plane={move({ ...flank(R), o: on(face, [RW, 0]) }, back(2))} by={[U[0] * 6, U[1] * 6]}><path d="M6 38v8M10 36v12M14 38v8" className="risco" /></Block>
      </Layer>
      <Layer shift={watchGlass}>
        <Guides from={[on(face, [RW / 2, 10]), on(face, [RW / 2, RH - 10])]} to={[watchBody[0] - watchGlass[0], watchBody[1] - watchGlass[1]]} />
        <Block shape={caseShape} plane={face} by={back(3)} face="vidro">
          <rect x={6} y={6} width={RW - 12} height={RH - 12} rx={27} className="risco" />
          {Array.from({ length: 12 }, (_, i) => <path key={i} d={`M${RW / 2} 20v${i % 3 ? 5 : 9}`} transform={`rotate(${i * 30} ${RW / 2} ${RH / 2})`} className="traco" />)}
          <path d={`M${RW / 2} ${RH / 2}L${RW / 2 - 15} ${RH / 2 - 11}M${RW / 2} ${RH / 2}L${RW / 2 + 17} ${RH / 2 - 20}`} className="traco grosso" /><circle cx={RW / 2} cy={RH / 2} r={3.4} className="miolo" />
        </Block>
      </Layer>
    </>
  ),
}

// Perfume
const F: P = [126, 214]
const [FW, FD, FH] = [128, 52, 138]
const bottle = rounded(0, 0, FW, FD, 10)
const juice = rounded(8, 8, FW - 16, FD - 16, 6)
const neck: P = [FW / 2, FD / 2]
const capShift: P = [0, -94]
const pumpShift: P = [0, -42]
const top = (z: number) => floor(F, 0, 0, z)
const perfume: Scene = {
  shadow: [172, 266, 104, 17],
  aim: [at(F, FW * 0.86, FD, 76), at(F, FW * 0.86, FD, 76)],
  art: (
    <>
      <path d={solid(bottle, top(FH), down(FH)).side} className="lado" />
      <Block shape={juice} plane={top(92)} by={down(80)} face="liquido-topo" side="liquido" />
      <Layer shift={pumpShift}><path d={path([at(F, neck[0], neck[1], FH), at(F, neck[0], neck[1], 60), at(F, neck[0] + 6, neck[1], 22)], true)} className="tubo" /><path d={path([at(F, neck[0], neck[1], FH), at(F, neck[0], neck[1], 60), at(F, neck[0] + 6, neck[1], 22)], true)} className="tubo-luz" /></Layer>
      <Block shape={bottle} plane={top(FH)} by={down(FH)} face="vidro" side="vidro" />
      <g transform={matrix(wall(F, 0, FD, FH))}>
        <rect x={27} y={52} width={74} height={58} rx={4} className="rotulo" /><Planet x={47} y={55} size={34} /><path d="M44 90h40M52 98h24" className="risco" />
        <path d="M14 20v88M20 16v40" className="risco" />
      </g>
      <Guides from={[at(F, neck[0] - 19, neck[1], FH), at(F, neck[0] + 19, neck[1], FH)]} to={capShift} />
      <Layer shift={pumpShift}>
        <Block shape={round(neck[0], neck[1], 17)} plane={top(FH + 7)} by={down(7)} />
        <Block shape={round(neck[0], neck[1], 8)} plane={top(FH + 17)} by={down(10)} />
        <Block shape={round(neck[0], neck[1], 12)} plane={top(FH + 32)} by={down(15)}><circle cx={neck[0]} cy={neck[1]} r={7} className="risco" /></Block>
        <circle cx={at(F, neck[0] - 2, neck[1] + 12, FH + 25)[0]} cy={at(F, neck[0] - 2, neck[1] + 12, FH + 25)[1]} r={2.4} className="miolo" />
      </Layer>
      <Layer shift={capShift}>
        <Block shape={round(neck[0], neck[1], 25)} plane={top(FH + 46)} by={down(45)}><circle cx={neck[0]} cy={neck[1]} r={18} className="risco" /></Block>
      </Layer>
    </>
  ),
}

// Fone: estojo com tampa e dois fones
const E: P = [118, 176]
const [EW, ED, EH, EL] = [178, 100, 52, 34]
const pod = rounded(0, 0, EW, ED, 46, 10)
const wells: P[] = [[60, 48], [122, 48]]
const lidShift: P = [40, -152]
const budShift: P = [0, -50]
function Buds() {
  const id = useId()
  const rim = floor(E, 0, 0, EH)
  return (
    <>
      <clipPath id={id}>{wells.map(([u, v]) => {
        // O fone só aparece acima da borda do poço: o resto está dentro do estojo.
        const edge = round(u, v, 25, 21).map((p) => on(rim, p))
        const [xs, middle] = [edge.map((p) => p[0]), on(rim, [u, v])[1]]
        return <path key={u} d={path(hull([...edge, [Math.min(...xs), middle - 260], [Math.max(...xs), middle - 260]]))} />
      })}</clipPath>
      <g clipPath={`url(#${id})`}>
        <Layer shift={budShift}>
          {wells.map(([u, v], i) => {
            const [x, y] = on(rim, [u, v])
            const turn = i ? 1 : -1
            return (
              <g key={u} transform={`translate(${x} ${y - 14}) scale(${turn} 1)`}>
                <path d="M-3 4h15v42a7.5 7.5 0 0 1-15 0Z" className="lado" transform="translate(3 -1)" />
                <path d="M-3 4h15v42a7.5 7.5 0 0 1-15 0Z" className="corpo" />
                <ellipse cx={-17} cy={5} rx={8} ry={10} transform="rotate(24 -17 5)" className="lado" />
                <circle r={17} className="corpo" /><ellipse cx={-13} cy={4} rx={6} ry={9} transform="rotate(24 -13 4)" className="risco" />
                <path d="M3-10a11 11 0 0 1 7 8" className="traco" /><circle cx={4.5} cy={2} r={3} className="miolo" /><path d="M4.5 24v14" className="risco" />
              </g>
            )
          })}
        </Layer>
      </g>
    </>
  )
}
const earbuds: Scene = {
  shadow: [170, 258, 116, 18],
  aim: [at(E, EW * 0.8, ED, 40), at(E, EW * 0.84, ED * 0.8, 24)],
  art: (
    <>
      <Block shape={pod} plane={floor(E, 0, 0, EH)} by={down(EH)}>
        <path d={path(rounded(7, 7, EW - 14, ED - 14, 39, 10))} className="risco" />
        {wells.map(([u, v]) => <g key={u}><ellipse cx={u} cy={v} rx={25} ry={21} className="poco" /><ellipse cx={u} cy={v} rx={18} ry={14} className="risco" /></g>)}
      </Block>
      <Buds />
      <Guides from={[at(E, 4, ED / 2, EH), at(E, EW - 4, ED / 2, EH)]} to={lidShift} />
      <g transform={matrix(wall(E, 0, ED, EH))}><circle cx={EW / 2} cy={17} r={2.6} className="miolo" /></g>
      <Layer shift={lidShift}>
        <Block shape={pod} plane={floor(E, 0, 0, EH + EL)} by={down(EL)}><path d={path(rounded(12, 12, EW - 24, ED - 24, 34, 10))} className="risco" /><Planet x={EW / 2 - 24} y={ED / 2 - 26} size={48} /></Block>
      </Layer>
    </>
  ),
}

// Caixa: embalagem com berço e tampa
const C: P = [131, 180]
const [CW, CD, CH] = [152, 106, 96]
const trayShift: P = [0, -66]
const boxLid: P = [0, -150]
const crate: Scene = {
  shadow: [170, 254, 118, 19],
  aim: [at(C, CW * 0.86, CD, 44), at(C, CW * 0.86, CD, 44)],
  art: (
    <>
      <path d={path([at(C, 0, 0, CH), at(C, CW, 0, CH), at(C, CW, CD, CH), at(C, 0, CD, CH)])} className="poco" />
      <path d={path([at(C, 0, 0, CH), at(C, 0, 0, CH - 60)], true)} className="risco" />
      <Layer shift={trayShift}>
        <Block shape={rounded(7, 7, CW - 14, CD - 14, 4)} plane={floor(C, 0, 0, CH - 26)} by={down(16)}>
          <rect x={22} y={20} width={CW - 44} height={CD - 40} rx={12} className="poco" />
        </Block>
        <Block shape={rounded(30, 27, CW - 60, CD - 54, 9)} plane={floor(C, 0, 0, CH - 16)} by={down(10)}><rect x={36} y={33} width={CW - 72} height={CD - 66} rx={5} className="risco" /><Planet x={CW / 2 - 12} y={CD / 2 - 13} size={24} /></Block>
      </Layer>
      <path d={path([at(C, 0, CD, CH), at(C, CW, CD, CH), at(C, CW, CD, 0), at(C, 0, CD, 0)])} className="corpo" />
      <path d={path([at(C, CW, CD, CH), at(C, CW, 0, CH), at(C, CW, 0, 0), at(C, CW, CD, 0)])} className="lado" />
      <g transform={matrix(wall(C, 0, CD, CH))}><path d="M14 64h44M14 72h30M14 80h36" className="risco" /><path d="M112 62v20M116 62v20M121 62v20M124 62v20M129 62v20M134 62v20" className="traco" /></g>
      <Guides from={[at(C, 0, CD, CH), at(C, CW, CD, CH), at(C, CW, 0, CH)]} to={boxLid} />
      <Layer shift={boxLid}>
        <Block shape={rounded(-4, -4, CW + 8, CD + 8, 2, 2)} plane={floor(C, 0, 0, CH + 5)} by={down(34)}><Planet x={CW / 2 - 32} y={CD / 2 - 34} size={64} /></Block>
        <path d={path([at(C, CW + 4, CD + 4, CH + 5), at(C, CW + 4, CD + 4, CH - 29)], true)} className="risco" />
      </Layer>
    </>
  ),
}

// Carregador: placa dos pinos, miolo e corpo com as portas
const K: P = [103, 78]
const plug = wall(K)
const [KW, KH] = [122, 134]
const brick = rounded(0, 0, KW, KH, 28)
const plateShift: P = [-82, 26]
const coreShift: P = [0, -30]
const brickShift: P = [82, -84]
const pins: P[] = [[KW / 2 - 23, 62], [KW / 2, 74], [KW / 2 + 23, 62]]
const charger: Scene = {
  shadow: [168, 254, 86, 15],
  aim: [on(plug, [KW * 0.8, KH * 0.72]), add(on(move(plug, back(12)), [KW * 0.8, KH * 0.62]), brickShift)],
  art: (
    <>
      <Layer shift={brickShift}>
        <Block shape={brick} plane={move(plug, back(12))} by={back(44)}><path d={path(rounded(8, 8, KW - 16, KH - 16, 21))} className="poco" /><path d="M20 36v62M102 36v62" className="risco" /></Block>
        <g transform={matrix({ a: back(1), b: [0, 1], o: on(move(plug, back(12)), [KW, 0]) })}>{[40, 74].map((y) => <g key={y}><rect x={17} y={y} width={10} height={24} rx={5} className="poco" /><path d={`M22 ${y + 7}v10`} className="traco" /></g>)}</g>
      </Layer>
      <Layer shift={coreShift}>
        <Guides from={[on(plug, [14, 14]), on(plug, [KW - 14, KH - 14])]} to={[brickShift[0] - coreShift[0], brickShift[1] - coreShift[1]]} />
        <Block shape={rounded(12, 12, KW - 24, KH - 24, 10)} plane={move(plug, back(24))} by={back(3)}><path d="M20 100h40v10M84 20v14h16M20 26h14v14" className="risco" /></Block>
        <Block shape={rounded(26, 40, 44, 46, 4)} plane={move(plug, back(8))} by={back(16)}>{[48, 54, 60, 66, 72, 78].map((y) => <path key={y} d={`M32 ${y}h32`} className="traco" />)}</Block>
        <Block shape={round(88, 38, 12)} plane={move(plug, back(8))} by={back(16)}><path d="M82 38h12M88 32v12" className="risco" /></Block>
        <Block shape={round(88, 68, 9)} plane={move(plug, back(12))} by={back(12)} />
        <Block shape={rounded(76, 88, 26, 14, 2)} plane={move(plug, back(18))} by={back(6)}><rect x={80} y={91} width={8} height={8} className="miolo" /></Block>
      </Layer>
      <Layer shift={plateShift}>
        <Guides from={[on(plug, [14, 14]), on(plug, [KW - 14, KH - 14])]} to={[coreShift[0] - plateShift[0], coreShift[1] - plateShift[1]]} />
        <Block shape={brick} plane={plug} by={back(12)}>
          <path d="M22 66 38 40H84L100 66 84 92H38Z" className="poco" strokeLinejoin="round" /><Planet x={KW / 2 - 11} y={100} size={22} />
        </Block>
        {pins.map((p) => <Block key={p[0]} shape={round(p[0], p[1], 6)} plane={move(plug, back(-30))} by={back(30)} face="pino" />)}
      </Layer>
    </>
  ),
}

// Cabo: voltas soltas e as duas pontas
const L: P = [170, 214]
const ring = (r: number, z: number, from = 0, to = 360) => Array.from({ length: 61 }, (_, i): P => {
  const angle = ((from + ((to - from) * i) / 60) * Math.PI) / 180
  return at(L, r * Math.cos(angle), r * Math.sin(angle), z)
})
const Tube = ({ d }: { d: string }) => <><path d={d} className="tubo-fora" /><path d={d} className="tubo-dentro" /><path d={d} className="tubo-brilho" /></>
/** Ponta do cabo, de pé: alívio, corpo e plugue. */
const Tip = ({ x, y, turn = 0, wide = false }: { x: number; y: number; turn?: number; wide?: boolean }) => (
  <g transform={`translate(${x} ${y}) rotate(${turn})`}>
    <path d="M-5 0v-13h10V0Z" className="lado" /><path d="M-5-4h10M-5-8h10" className="risco" />
    <path d={path(rounded(-11, -46, 26, 34, 5))} className="lado" /><path d={path(rounded(-14, -45, 26, 34, 5))} className="corpo" />
    <path d={path(wide ? rounded(-10, -67, 18, 22, 1.5) : rounded(-9, -60, 16, 15, 5))} className="pino" />
    {wide ? <path d="M-6-61h4v5h-4ZM0-61h4v5h-4Z" className="poco" /> : <path d="M-4-53h6" className="traco" />}
    <Planet x={-8} y={-37} size={14} />
  </g>
)
const cable: Scene = {
  shadow: [170, 222, 122, 30],
  aim: [at(L, 80, 30, 6), at(L, 80, 30, 6)],
  art: (
    <>
      <Tube d={path(ring(88, 0), false)} />
      <Tube d={`${path(ring(88, 0, 200, 380), true)}C${at(L, 60, 120, 0).join(' ')} 268 252 292 214S300 186 298 176`} />
      <Tip x={298} y={178} turn={4} />
      <Layer shift={[0, -44]}><Tube d={path(ring(84, 12))} /></Layer>
      <Layer shift={[0, -92]}>
        <Tube d={path(ring(86, 24))} />
        <Tube d={`${path(ring(86, 24, -60, 175), true)}C${at(L, -84, -40, 26).map((x) => x.toFixed(1)).join(' ')} 116 168 124 128`} />
        <Tip x={124} y={130} turn={-4} wide />
      </Layer>
      <Guides from={[at(L, 88, 0, 0), at(L, -88, 0, 0)]} to={[0, -104]} />
    </>
  ),
}

// Capa: a capa de frente (as costas do conjunto), o forro e o aparelho que ela veste
const S: P = [124, 18]
const cover = wall(S)
const [SW, SH] = [120, 222]
const coverShift: P = [-86, 24]
const coverMid: P = [0, -36]
const coverBack: P = [86, -88]
const hole = rounded(12, 12, 48, 52, 15)
const lenses: P[] = [[27, 28], [27, 48], [46, 38]]
const cover2 = rounded(0, 0, SW, SH, 26)
const skin = (inset: number, r: number) => rounded(inset, inset, SW - 2 * inset, SH - 2 * inset, r)
const cover3: Scene = {
  shadow: [172, 276, 88, 14],
  aim: [on(cover, [SW * 0.82, SH * 0.55]), add(on(move(cover, back(14)), [SW * 0.8, SH * 0.6]), coverBack)],
  art: (
    <>
      <Layer shift={coverBack}>
        <Block shape={skin(5, 21)} plane={move(cover, back(12))} by={back(9)}>
          <path d={path(rounded(15, 15, 42, 46, 12))} className="risco" />
          {lenses.map(([x, y]) => <g key={`${x}-${y}`}><circle cx={x} cy={y} r={8} className="risco" /><circle cx={x} cy={y} r={3.4} className="miolo" /></g>)}
          <Planet x={SW / 2 - 16} y={108} size={32} />
        </Block>
      </Layer>
      <Layer shift={coverMid}>
        <Guides from={[on(cover, [14, 14]), on(cover, [SW - 14, SH - 14])]} to={[coverBack[0] - coverMid[0], coverBack[1] - coverMid[1]]} />
        <path d={`${path(skin(6, 20))}${path(hole)}`} fillRule="evenodd" transform={matrix(move(cover, back(9)))} className="corpo" />
        <g transform={matrix(move(cover, back(9)))}>{Array.from({ length: 18 }, (_, i) => <path key={i} d="M0-38v8" transform={`translate(${SW / 2} 128) rotate(${i * 20})`} className="traco" />)}<circle cx={SW / 2} cy={128} r={41} className="risco" /><circle cx={SW / 2} cy={128} r={27} className="risco" /><path d={`M${SW / 2} 174v26`} className="traco" /></g>
      </Layer>
      <Layer shift={coverShift}>
        <Guides from={[on(cover, [14, 14]), on(cover, [SW - 14, SH - 14])]} to={[coverMid[0] - coverShift[0], coverMid[1] - coverShift[1]]} />
        <Rim shape={cover2} plane={cover} by={back(16)} />
        <path d={`${path(cover2)}${path(hole)}`} fillRule="evenodd" transform={matrix(cover)} className="vidro" />
        <g transform={matrix(cover)}><path d={path(rounded(8, 8, 56, 60, 18))} className="risco" /><path d={path(rounded(5, 5, SW - 10, SH - 10, 21))} className="risco" /><Planet x={SW / 2 - 12} y={108} size={36} /><path d="M18 200 34 172M18 184l8-14" className="risco" /></g>
        <g transform={matrix({ a: back(1), b: [0, 1], o: on(cover, [SW, 0]) })}><path d="M5 62h6v22H5ZM5 94h6v36H5Z" className="risco" /></g>
      </Layer>
    </>
  ),
}

// Película: vidro, cola e o celular que ela protege
const film: Scene = {
  shadow: [172, 276, 88, 14],
  aim: [on(cover, [SW * 0.82, SH * 0.5]), add(on(move(cover, back(14)), [SW * 0.8, SH * 0.6]), coverBack)],
  art: (
    <>
      <Layer shift={coverBack}>
        <Block shape={skin(3, 23)} plane={move(cover, back(10))} by={back(11)}>
          <path d={path(skin(8, 18))} className="poco" /><rect x={SW / 2 - 15} y={14} width={30} height={9} rx={4.5} className="miolo" /><Planet x={SW / 2 - 18} y={92} size={36} /><path d={`M${SW / 2 - 16} 206h32`} className="traco" />
        </Block>
      </Layer>
      <Layer shift={coverMid}>
        <Guides from={[on(cover, [14, 14]), on(cover, [SW - 14, SH - 14])]} to={[coverBack[0] - coverMid[0], coverBack[1] - coverMid[1]]} />
        <path d={path(skin(7, 19))} transform={matrix(move(cover, back(5)))} className="vidro tracejado" />
        <path d="M22 62h76M22 92h76M22 122h76M22 152h76M22 182h76" transform={matrix(move(cover, back(5)))} className={dash} />
      </Layer>
      <Layer shift={coverShift}>
        <Guides from={[on(cover, [14, 14]), on(cover, [SW - 14, SH - 14])]} to={[coverMid[0] - coverShift[0], coverMid[1] - coverShift[1]]} />
        <Block shape={skin(4, 22)} plane={cover} by={back(3)} face="vidro">
          <path d={path(skin(8, 18))} className="risco" /><rect x={SW / 2 - 17} y={13} width={34} height={11} rx={5.5} className="risco" />
          <path d="M20 150 78 48M20 180 100 40M62 188 98 124" className="traco" opacity={0.7} />
          <path d={`M${SW / 2 - 12} ${SH - 4}v12a4 4 0 0 0 4 4h16a4 4 0 0 0 4-4v-12Z`} className="miolo-face" />
        </Block>
      </Layer>
    </>
  ),
}

// Som: caixa cilíndrica deitada
const B: P = [92, 150]
const BL = 178
/** Corte do cilindro em `u`: o círculo fica no plano lateral. */
const slice = (u: number) => flank(B, u, 0, 0)
const along = (length: number): P => [U[0] * length, U[1] * length]
const grilleShift: P = [-12, -116]
const capRight: P = [34, 10]
const speaker: Scene = {
  shadow: [168, 254, 122, 18],
  aim: [at(B, BL * 0.8, 40, 0), at(B, BL * 0.62, 40, 0)],
  art: (
    <>
      <Block shape={round(0, 0, 40)} plane={slice(BL - 8)} by={along(-(BL - 16))} face="lado" side="corpo" />
      {[40, 122].map((u) => <g key={u} transform={matrix(move(wall(B, u, 0, 0), [-22, 10]))}><circle r={27} className="poco" /><circle r={20} className="risco" /><circle r={9} className="miolo" /></g>)}
      <Layer shift={capRight}>
        <Block shape={round(0, 0, 47)} plane={slice(BL)} by={along(-10)}><circle r={37} className="poco" /><circle r={27} className="risco" /><circle r={13} className="miolo-face" /><Planet x={-8} y={-9} size={16} /></Block>
      </Layer>
      <Guides from={[at(B, 14, 0, 44), at(B, BL - 14, 0, 44)]} to={grilleShift} />
      <Layer shift={grilleShift}>
        <Block shape={round(0, 0, 46)} plane={slice(BL - 10)} by={along(-(BL - 14))} face="vidro" side="vidro" />
        <g transform={matrix(move(wall(B, 0, 0, 0), [-22, 10]))}>
          {Array.from({ length: 5 }, (_, row) => <path key={row} d={`M${20 + (row % 2) * 4} ${-24 + row * 12}H${BL - 22}`} className="malha" />)}
          <Planet x={BL / 2 - 26} y={-19} size={40} />
        </g>
        <g transform={matrix(floor(B, 0, 0, 44))}><path d="M58 0h12M64-6v12M84 0h12" className="traco" /><circle cx={112} cy={0} r={5} className="risco" /></g>
      </Layer>
    </>
  ),
}

export const scenes: Record<Exclude<GoodKind, 'celular'>, Scene> = { relogio: watch, perfume, fone: earbuds, caixa: crate, carregador: charger, cabo: cable, capa: cover3, pelicula: film, som: speaker }
