import { cx } from '@/components/ui/cx'

/** Marca da Orla: dois arcos de onda e o traço vermelho. `light` é a versão para o palco escuro. */
export function Mark({ className, light }: { className?: string; light?: boolean }) {
  return (
    <svg viewBox="0 0 30 30" fill="none" strokeWidth={3.4} strokeLinecap="round" aria-hidden className={cx('shrink-0', className)}>
      <path d="M3 12C8 5 20 5 26 12" stroke={light ? '#F3F6FB' : '#2455C7'} />
      <path d="M3 20C8 13 20 13 26 20" stroke={light ? '#86B0FF' : '#2455C7'} />
      <path d="M22 26h5" stroke={light ? '#FF6B7D' : '#B83A4B'} />
    </svg>
  )
}
