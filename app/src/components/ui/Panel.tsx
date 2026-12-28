import type { ReactNode } from 'react'
import { cx } from './cx'

/** Folha clara com título, para listas e textos das telas internas. */
export const Panel = ({ title, children, className }: { title: string; children: ReactNode; className?: string }) => (
  <section className={cx('min-w-0 rounded-painel bg-superficie p-5 sm:p-6', className)}><h2 className="mb-2 text-[20px] font-bold">{title}</h2>{children}</section>
)
