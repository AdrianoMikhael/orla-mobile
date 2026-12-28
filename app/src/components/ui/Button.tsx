import type { ComponentProps, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router'
import { GlassButton, type GlassButtonProps } from '@/components/liquid-glass/glass-button'
import { cx } from './cx'

export type Tone = 'tinta' | 'ouro' | 'papel' | 'perigo' | 'noite'
/** Vidro tingido: a cor é da marca, o material e o movimento são do kit. */
const tones: Record<Tone, string> = {
  tinta: 'bg-tinta text-fundo',
  ouro: 'bg-azul-luz text-tinta',
  papel: 'bg-[#e4ebf6] text-tinta',
  perigo: 'bg-perigo-claro text-perigo',
  noite: 'bg-[#2b4478] text-fundo',
}
const plainText = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-3 text-[15px] font-semibold text-azul-texto transition-[background-color,scale] duration-[140ms] hover:bg-azul-claro active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-[18px] [&_svg]:shrink-0'

type Shape = Pick<GlassButtonProps, 'size' | 'icon' | 'iconPosition'>

/** Botão de vidro. `texto` é a única forma sem vidro, para o que é menos importante. */
export function Button({ tone = 'papel', size = 'md', icon, iconPosition = 'start', className, children, type = 'button', ...rest }: Omit<ComponentProps<'button'>, 'className'> & Shape & { tone?: Tone | 'texto'; className?: string }) {
  if (tone === 'texto') return <button type={type} className={cx(plainText, className)} {...rest}>{icon}{children}</button>
  return <GlassButton type={type} material="tinted" size={size} icon={icon} iconPosition={iconPosition} className={cx(tones[tone], className)} {...(rest as object)}>{children}</GlassButton>
}

export function ButtonLink({ tone = 'papel', size = 'md', icon, iconPosition = 'start', className, children, ...rest }: Omit<LinkProps, 'className'> & Shape & { tone?: Tone | 'texto'; className?: string }) {
  if (tone === 'texto') return <Link className={cx(plainText, className)} {...rest}>{icon}{children}</Link>
  return (
    <GlassButton asChild material="tinted" size={size} icon={icon} iconPosition={iconPosition} className={cx(tones[tone], className)}>
      <Link {...rest}>{children as ReactNode}</Link>
    </GlassButton>
  )
}

/** A ação principal da tela. */
export const PrimaryButton = (props: ComponentProps<typeof Button>) => <Button tone="tinta" size="lg" {...props} />
export const PrimaryLink = (props: ComponentProps<typeof ButtonLink>) => <ButtonLink tone="tinta" size="lg" {...props} />
