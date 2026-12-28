const MAX = 12
/** Uma caixa por unidade física: cheia está reservada, vazada está livre. */
export function UnitBar({ physical, reserved }: { physical: number; reserved: number }) {
  const shown = Math.min(MAX, physical)
  // Com muitas unidades, a proporção vale mais que a contagem.
  const held = physical <= MAX ? reserved : Math.min(MAX - (physical > reserved ? 1 : 0), Math.ceil((reserved / physical) * MAX))
  return (
    <span aria-hidden className="flex min-h-5 flex-wrap items-center gap-1">
      {shown === 0 && <span className="h-0 w-10 border-t-[1.5px] border-dashed border-borda" />}
      {Array.from({ length: shown }, (_, i) => <span key={i} className="unidade" data-presa={i < held} />)}
      {physical > MAX && <span className="nums text-[13px] text-tinta-2">+{physical - MAX}</span>}
    </span>
  )
}

export const Legend = () => (
  <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-tinta-2"><span className="flex items-center gap-2"><span aria-hidden className="unidade" data-presa="true" />Reservada</span><span className="flex items-center gap-2"><span aria-hidden className="unidade" data-presa="false" />Livre</span></p>
)
