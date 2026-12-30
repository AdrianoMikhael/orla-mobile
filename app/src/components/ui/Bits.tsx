import { Ban, ChevronLeft, CircleAlert, CircleCheck, Hourglass, PackageCheck, PackageOpen, PackageSearch, Send, ShieldCheck, Truck, Undo2, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import type { PurchaseStatus, SaleStatus, WarrantyStatus } from '@/api/types'
import { Orbitas } from '@/components/art/Orbitas'
import { GlassPopover, GlassPopoverClose, GlassPopoverContent, GlassPopoverDescription, GlassPopoverTitle, GlassPopoverTrigger } from '@/components/liquid-glass/glass-popover'
import { purchaseLabel, saleStatusLabel, warrantyLabel } from '@/domain/labels'
import { formatDayLabel, formatDateTime, type LocalDate } from '@/domain/time'
import type { UserError } from '@/lib/user-error'
import { BlurText } from './BlurText'
import { cx } from './cx'

export type Tone = 'neutro' | 'azul' | 'ok' | 'atencao' | 'perigo'
const toneClass: Record<Tone, string> = { neutro: 'text-tinta-2', azul: 'text-azul-texto', ok: 'text-ok', atencao: 'text-atencao', perigo: 'text-perigo' }

/** Estado em texto, com ícone: a cor nunca é a única pista. */
export function Status({ icon: Icon, tone, children, className }: { icon: LucideIcon; tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 text-sm font-semibold', toneClass[tone], className)}>
      <Icon aria-hidden className="size-4 shrink-0" strokeWidth={2.3} />
      {children}
    </span>
  )
}

const saleLook: Record<SaleStatus, [LucideIcon, Tone]> = { PENDING_PAYMENT: [Hourglass, 'atencao'], PAID: [PackageOpen, 'atencao'], PACKING: [PackageSearch, 'atencao'], READY_FOR_DELIVERY: [Send, 'atencao'], SHIPPED: [Truck, 'neutro'], DELIVERED: [CircleCheck, 'ok'], CANCELLED: [Ban, 'perigo'], REFUNDED: [Undo2, 'perigo'] }
const warrantyLook: Record<WarrantyStatus, [LucideIcon, Tone]> = { REQUESTED: [ShieldCheck, 'atencao'], AWAITING_RECEIPT: [PackageOpen, 'atencao'], IN_REVIEW: [PackageSearch, 'neutro'], COMPLETED: [CircleCheck, 'ok'], REJECTED: [Ban, 'perigo'], CANCELLED: [Ban, 'neutro'] }
const purchaseLook: Record<PurchaseStatus, [LucideIcon, Tone]> = { DRAFT: [Hourglass, 'neutro'], ORDERED: [Truck, 'atencao'], PARTIALLY_RECEIVED: [PackageOpen, 'atencao'], RECEIVED: [PackageCheck, 'ok'], CANCELLED: [Ban, 'perigo'] }
/** Situação com ícone próprio: continua legível em escala de cinza. */
export function SaleTag({ status, className }: { status: SaleStatus; className?: string }) {
  const [icon, tone] = saleLook[status]
  return <Status {...{ icon, tone, className }}>{saleStatusLabel[status]}</Status>
}
export function WarrantyTag({ status, className }: { status: WarrantyStatus; className?: string }) {
  const [icon, tone] = warrantyLook[status]
  return <Status {...{ icon, tone, className }}>{warrantyLabel[status]}</Status>
}
export function PurchaseTag({ status, className }: { status: PurchaseStatus; className?: string }) {
  const [icon, tone] = purchaseLook[status]
  return <Status {...{ icon, tone, className }}>{purchaseLabel[status]}</Status>
}

export function Due({ date, today, done, named, className }: { date: LocalDate; today: LocalDate; /** Sem cabeçalho de coluna por perto, o valor diz o que é. */ named?: boolean; /** Já terminou: o prazo não corre mais. */ done?: boolean; className?: string }) {
  const late = !done && date < today
  const label = formatDayLabel(date, today)
  return <span className={cx('nums whitespace-nowrap', late && 'font-semibold text-perigo', className)}>{late ? `Venceu ${/^\p{Lu}/u.test(label) ? label.toLocaleLowerCase('pt-BR') : label}` : named ? `Prazo ${/^\p{Lu}/u.test(label) ? label.toLocaleLowerCase('pt-BR') : label}` : label}</span>
}

/** Tempo parado numa etapa, com o limite que ela costuma ter. */
export interface Idle { ms: number; days: number; /** Em dias. */ limit: number; over: boolean }
export function idleSince(at: string, now: Date, limit: number): Idle {
  const ms = Math.max(0, now.getTime() - Date.parse(at))
  return { ms, days: ms / 86_400_000, limit, over: ms > limit * 86_400_000 }
}
export function idleText(idle: Pick<Idle, 'ms' | 'days'>): string {
  if (idle.ms < 60_000) return 'agora'
  if (idle.ms < 3_600_000) return `${Math.floor(idle.ms / 60_000)} min`
  if (idle.days < 1) return `${Math.floor(idle.ms / 3_600_000)} h`
  const days = Math.floor(idle.days)
  return `${days} ${days === 1 ? 'dia' : 'dias'}`
}
const SCALE = 10
/** Tempo na etapa atual, na escala de 0 a 10 dias. O que passa do limite fica hachurado. */
export function IdleRuler({ idle, className }: { idle: Idle; className?: string }) {
  const at = (days: number) => `${Math.min(100, (days / SCALE) * 100)}%`
  return (
    <span aria-hidden className={cx('regua', className)}>
      <i style={{ width: at(Math.min(idle.days, idle.limit)) }} />
      {idle.over && <i className="excesso" style={{ left: at(idle.limit), width: `max(4px, calc(${at(idle.days)} - ${at(idle.limit)}))` }} />}
      <b style={{ left: at(idle.limit) }} />
    </span>
  )
}

/** Título da tela. Recebe foco ao trocar de rota para a mudança ser anunciada. */
export function PageTitle({ children, className, name }: { children: ReactNode; className?: string; name: string }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const { pathname } = useLocation()
  const last = useRef(pathname)
  useEffect(() => {
    // Na abertura quem cuida do foco é a própria entrada do aplicativo.
    if (document.getElementById('abertura')) return
    if (document.activeElement === document.body || last.current !== pathname) heading.current?.focus({ preventScroll: true })
    last.current = pathname
  }, [pathname])
  return (
    <>
      <title>{`${name} · Planeta Imports`}</title>
      <h1 ref={heading} tabIndex={-1} className={cx('wrap-anywhere', className ?? 'text-[32px] leading-[1.1] font-bold')}>{children}</h1>
    </>
  )
}

/** Alto escuro da tela, por trás da navegação. */
export function Stage({ children, className, quiet }: { children: ReactNode; className?: string; /** Sem os pulsos de luz, para telas de leitura e preenchimento. */ quiet?: boolean }) {
  return (
    <div className="palco escuro nao-imprime" data-theme="dark" data-quieto={quiet || undefined}>
      <Orbitas />
      <div className={cx('mx-auto w-full max-w-[1400px] px-4 pt-[calc(var(--topo)+env(safe-area-inset-top))] md:px-6 xl:px-8', className)}>{children}</div>
    </div>
  )
}

/** Página comum: palco com título, ações e desenho; o conteúdo vem no claro. */
export function Page({ title, lead, actions, art, back, children }: { title: string; lead?: ReactNode; actions?: ReactNode; art?: ReactNode; back?: ReactNode; children: ReactNode }) {
  return (
    <>
      <Stage quiet className="relative">
        <div className="flex min-h-[188px] items-center gap-x-8 py-6 max-sm:min-h-0">
          <header className="min-w-0 flex-1">
            {back}
            <PageTitle name={title} className="text-[34px] leading-[1.05] font-bold lg:text-[46px]"><BlurText key={title}>{title}</BlurText></PageTitle>
            {lead && <div className="mt-2 max-w-xl text-[#c8d3e6]">{lead}</div>}
            {actions && <div className="mt-4 flex flex-wrap items-center gap-3">{actions}</div>}
          </header>
          {art && <div aria-hidden className="w-[250px] shrink-0 self-center xl:mr-10 max-md:hidden">{art}</div>}
        </div>
      </Stage>
      <div className="mx-auto w-full max-w-[1400px] px-4 pt-7 pb-20 max-md:pb-32 md:px-6 xl:px-8">{children}</div>
    </>
  )
}

/** Volta para a lista de onde a tela saiu. */
export const Back = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="-ml-1 inline-flex min-h-11 items-center gap-1 text-[15px] font-medium text-[#c8d3e6] hover:text-white"><ChevronLeft aria-hidden className="size-[18px]" />{children}</Link>
)

export interface Step { label: string; icon: LucideIcon }
/** O caminho de um registro. A etapa atual cresce e mostra o ícone; as outras são pontos, ou têm nome na versão grande. */
export function Trail({ label, steps, at, done, stopped, large, className }: { label: string; steps: Step[]; /** Posição da etapa atual. */ at: number; /** O caminho terminou bem: todas as etapas ficam cheias. */ done?: boolean; /** Parou aqui (recusado, cancelado). */ stopped?: boolean; large?: boolean; className?: string }) {
  return (
    <ol aria-label={label} className={cx('trilha', large && 'grande', className)} data-parada={stopped || undefined}>
      {steps.map(({ label: name, icon: Icon }, i) => (
        <li key={name} data-ponto={i < at || done ? 'feito' : i === at ? 'agora' : 'falta'} aria-current={i === at ? 'step' : undefined}>
          <span aria-hidden className="ponto">{(large || i === at) && <Icon strokeWidth={2.2} />}</span>
          <span className={large ? 'nome' : 'sr-only'}>{name}</span>
        </li>
      ))}
    </ol>
  )
}

/** Quanto tempo parado; tocar abre a conta. */
export function IdlePopover({ idle, order, children }: { idle: Idle; /** Compra: o tempo corre desde o pedido, sem recomeçar. */ order?: boolean; children?: ReactNode }) {
  const said = `${order ? 'Pedida' : 'Parado'} há ${idleText(idle).replace('agora', 'instantes')}`
  const days = (n: number) => `${n} ${n === 1 ? 'dia' : 'dias'}`
  return (
    <GlassPopover tempo="quick">
      <GlassPopoverTrigger className={cx('nums px-4!', idle.over && 'text-[#ffb3aa]!')} aria-label={`${said}. Ver a conta`}>{said}</GlassPopoverTrigger>
      <GlassPopoverContent className="w-[290px]">
        <GlassPopoverTitle>{idle.over ? `${days(Math.floor(idle.days) - idle.limit)} além do normal` : 'Dentro do normal'}</GlassPopoverTitle>
        <IdleRuler idle={idle} className="mx-1 h-2.5! w-auto!" />
        <GlassPopoverDescription>{order ? `O esperado era chegar em até ${days(idle.limit)}. Conta desde o pedido.` : `Esta etapa costuma levar até ${days(idle.limit)}. A contagem recomeça a cada etapa.`}</GlassPopoverDescription>
        {children}
        <GlassPopoverClose>Fechar</GlassPopoverClose>
      </GlassPopoverContent>
    </GlassPopover>
  )
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-1 py-8">
      <p className="text-lg font-bold">{title}</p>
      {children && <p className="max-w-sm text-tinta-2">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

export function Notice({ tone = 'atencao', children, action }: { tone?: 'atencao' | 'perigo' | 'azul' | 'ok'; children: ReactNode; action?: ReactNode }) {
  const look = { atencao: 'bg-atencao-claro text-[#6f3a06]', perigo: 'bg-perigo-claro text-[#8a1c31]', azul: 'bg-azul-claro text-tinta', ok: 'bg-ok-claro text-ok' }
  return (
    <div role={tone === 'perigo' ? 'alert' : undefined} className={cx('flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[22px] px-4 py-3 text-[15px]', look[tone])}>
      <CircleAlert aria-hidden className="size-5 shrink-0" />
      <div className="min-w-0 flex-1 basis-52">{children}</div>
      {action}
    </div>
  )
}

/** Erro de gravação ou de regra, junto da ação que falhou. */
export const FormError = ({ error }: { error: UserError | null }) => (error ? <Notice tone="perigo">{error.message}</Notice> : null)

export const noticeAction = 'min-h-11 font-bold underline underline-offset-2'
/** O registro mudou no servidor enquanto o formulário estava aberto. */
export function Changed({ show, what = 'Este registro', onSync }: { show: boolean; what?: string; onSync: () => void }) {
  if (!show) return null
  return (
    <Notice action={<button type="button" className={noticeAction} onClick={onSync}>Continuar com os dados atuais</button>}>
      {what} mudou em outro aparelho. A tela já mostra os dados atuais, e o que você escreveu foi mantido.
    </Notice>
  )
}

export function Row({ label, children, strong }: { label: ReactNode; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-linha py-2.5 last:border-b-0">
      <dt className="min-w-[35%] flex-1 text-tinta-2">{label}</dt>
      <dd className={cx('nums min-w-0 text-right font-medium wrap-anywhere', strong && 'text-lg font-bold')}>{children}</dd>
    </div>
  )
}

export const Stamp = ({ at }: { at: string }) => <time dateTime={at} className="nums whitespace-nowrap">{formatDateTime(at)}</time>
