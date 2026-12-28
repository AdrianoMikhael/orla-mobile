import { Plus, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { cx } from './cx'

/** Parte da ficha. A parte atual nasce aberta. */
export function Fold({ id, icon: Icon, title, brief, current, children }: { id: string; icon: LucideIcon; title: string; brief: ReactNode; current?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(current ?? false)
  return (
    <section className="border-t border-linha first:border-t-0">
      <h2>
        <button type="button" aria-expanded={open} aria-controls={`parte-${id}`} onClick={() => setOpen(!open)} className="group flex min-h-16 w-full items-center gap-3.5 rounded-[20px] px-2 py-2.5 text-left font-sans tracking-normal hover:bg-fundo/70">
          <span aria-hidden className={cx('grid size-10 shrink-0 place-items-center rounded-[14px]', current ? 'bg-azul-claro text-tinta' : 'bg-fundo text-tinta-2')}><Icon className="size-[19px]" /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-titulo text-[17px] leading-tight font-bold">{title}</span>
            <span className="line-clamp-1 text-[14px] font-normal text-tinta-2">{brief}</span>
          </span>
          <Plus aria-hidden className={cx('mr-1 size-5 text-tinta-2 transition-transform duration-200', open && 'rotate-45')} />
        </button>
      </h2>
      <div id={`parte-${id}`} hidden={!open} className="px-2 pb-5 sm:pl-[62px]">{children}</div>
    </section>
  )
}

export const Fact = ({ label, children }: { label: string; children: ReactNode }) => <div><dt className="text-[13px] text-tinta-2">{label}</dt><dd className="nums flex min-h-6 items-center font-medium">{children}</dd></div>

/** Números grandes no alto de uma página. */
export const BigFacts = ({ items }: { items: [label: string, value: string, danger?: boolean][] }) => (
  <dl className="nums flex flex-wrap gap-x-10 gap-y-4">
    {items.map(([label, value, danger]) => <div key={label} className={cx(danger && 'text-perigo')}><dt className="text-[13px] text-tinta-2">{label}</dt><dd className="font-titulo text-[28px] leading-tight font-bold sm:text-[32px]">{value}</dd></div>)}
  </dl>
)
