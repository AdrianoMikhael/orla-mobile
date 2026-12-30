import { KeyRound, LogOut, Plus, Search, Settings2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useInventory } from '@/api/queries'
import { BrandName, Mark } from '@/components/art/Mark'
import { GlassLens } from '@/components/liquid-glass/glass-lens'
import { GlassPopover, GlassPopoverClose, GlassPopoverContent, GlassPopoverDescription, GlassPopoverTitle, GlassPopoverTrigger } from '@/components/liquid-glass/glass-popover'
import { Button, ButtonLink } from '@/components/ui/Button'
import { cx } from '@/components/ui/cx'
import { roleLabel } from '@/domain/labels'
import { can, stockLevel } from '@/domain/rules'
import { firstName } from '@/domain/text'
import { useMediaQuery, useUser } from './data-context'
import { Finder } from './Finder'
import { isCurrent, nav } from './nav'
import { session } from './session'

/** Peças soltas de vidro flutuando sobre o palco: marca, navegação com lente, busca e quem está usando. */
export function TopBar() {
  const { pathname } = useLocation()
  const phone = useMediaQuery('(max-width: 767px)')
  const roomy = useMediaQuery('(min-width: 1360px)')
  const [searching, setSearching] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k' || document.querySelector('[role="dialog"]')) return
      e.preventDefault()
      const field = document.querySelector<HTMLInputElement>('[data-busca] input')
      if (field) field.focus()
      else setSearching(true)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  // Nestas telas o rodapé do celular é da ação principal.
  const hasAction = /^\/app\/(estoque|vendas|pos-venda|compras)\/./.test(pathname)
  return (
    <>
      <header data-theme="dark" className="escuro nao-imprime pointer-events-none sticky top-0 z-30 -mb-[calc(var(--topo)+env(safe-area-inset-top))] h-[calc(var(--topo)+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] text-fundo [&>*>*]:pointer-events-auto">
        <div className="mx-auto flex h-full max-w-[1400px] items-center gap-3 px-4 md:gap-2 min-[860px]:px-6 md:max-[859px]:gap-1.5 xl:gap-3 xl:px-8">
          <Link to="/app/loja" className="capsula flex h-12 items-center gap-2.5 rounded-full pr-5 pl-3.5 font-titulo text-[17px] font-bold whitespace-nowrap md:max-[1099px]:pr-3.5">
            <Mark light className="h-7 w-[43px]" /><span className="md:max-[1099px]:sr-only"><BrandName light /></span>
          </Link>
          {!phone && <Tabs className="mx-auto" />}
          <div className="flex items-center gap-3 max-md:ml-auto md:max-xl:gap-2">
            {roomy ? <div data-busca className="relative h-12 w-[250px] min-[1500px]:w-[300px]"><Finder className="absolute! top-0 right-0 w-full! max-w-none! transition-[width] duration-200 ease-out focus-within:z-20 focus-within:w-[420px]! has-data-[state=open]:w-[420px]! motion-reduce:transition-none" /></div> : !phone && <RoundButton label="Buscar" onClick={() => setSearching(true)} />}
            {!phone && <ButtonLink tone="ouro" size="lg" to="/app/vendas/nova" className="md:max-[859px]:px-4! md:max-[859px]:[&_svg]:hidden" icon={<Plus aria-hidden />}>Nova venda</ButtonLink>}
            <Person />
          </div>
        </div>
      </header>
      {phone && !hasAction && (
        <div data-theme="dark" className="escuro nao-imprime fixed inset-x-0 bottom-0 z-30 flex items-center justify-center gap-2.5 px-4 pb-[calc(14px+env(safe-area-inset-bottom))] text-fundo">
          <Tabs stacked className="flex-1" />
          <RoundButton label="Buscar" large onClick={() => setSearching(true)} />
        </div>
      )}
      {searching && <SearchLayer onClose={() => setSearching(false)} />}
    </>
  )
}

const RoundButton = ({ label, large, onClick }: { label: string; large?: boolean; onClick: () => void }) => (
  <button type="button" aria-label={label} onClick={onClick} className={cx('capsula grid shrink-0 place-items-center rounded-full transition-transform duration-150 active:scale-95', large ? 'size-[60px]' : 'size-12')}><Search aria-hidden className="size-5" /></button>
)

/** Abas de navegação. A lente do kit escorrega até a tela atual e pode ser arrastada. */
function Tabs({ stacked, className }: { stacked?: boolean; className?: string }) {
  const { pathname } = useLocation()
  const alerts = useInventory().data?.filter((v) => v.active && stockLevel(v) !== 'em_ordem').length ?? 0
  const current = nav.find((item) => isCurrent(pathname, item.to))?.to ?? null
  return (
    <nav aria-label="Principal" className={className}>
      {/* Fora da lente: o vidro copia o texto que está dentro das abas. */}
      <span id="estoque-baixo" hidden>{alerts} no mínimo ou abaixo</span>
      <div role="tablist" data-glass-host="" className={cx('capsula relative isolate flex rounded-full p-1', stacked ? 'h-[60px]' : 'h-12 gap-0.5')}>
        <GlassLens value={current} orientation="horizontal" />
        {nav.map(({ to, label, icon: Icon }) => {
          const on = to === current
          return (
            <Link
              key={to} to={to} role="tab" aria-describedby={to === '/app/estoque' && alerts > 0 ? 'estoque-baixo' : undefined} aria-selected={on} aria-current={on ? 'page' : undefined} draggable={false}
              className={cx('relative flex items-center justify-center rounded-full font-semibold whitespace-nowrap outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2', stacked ? 'min-w-0 flex-1 flex-col gap-0.5 text-[11px]' : 'gap-2 px-4 text-[15px] max-xl:px-3 max-lg:px-2.5 max-[859px]:px-1.5', on ? 'text-white' : 'text-[#bcc8dc] hover:text-white')}
            >
              {on && <span data-glass-highlight="" aria-hidden className="absolute inset-0 rounded-full bg-[#0b55dc] [[data-glass-moving]_&]:opacity-0" />}
              <Icon aria-hidden className={cx('relative z-20', stacked ? 'size-[21px]' : 'size-[18px] md:max-lg:hidden')} strokeWidth={2.1} />
              <span className="relative z-20">{label}</span>
              {to === '/app/estoque' && alerts > 0 && <span aria-hidden className={cx('nums relative z-20 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-azul-luz px-1 text-[11px] leading-none font-bold text-tinta', stacked && 'absolute! top-0.5 left-[calc(50%+7px)]')}>{alerts}</span>}
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

/** Quem entrou, com os atalhos da conta. */
function Person() {
  const user = useUser()
  const navigate = useNavigate()
  const line = 'h-12! w-full justify-start! gap-3! px-4!'
  return (
    <GlassPopover tempo="quick">
      {/* O vidro toma a cor do fundo opaco mais próximo: sem este, ele sai claro sobre o azul. */}
      <span data-conta="" className="flex rounded-full bg-[#0d1730]"><GlassPopoverTrigger aria-label={`Sua conta: ${user.name}, ${roleLabel[user.role]}`} className="max-w-[150px] px-4!"><span className="truncate">{firstName(user.name)}</span></GlassPopoverTrigger></span>
      <GlassPopoverContent align="end" sideOffset={10} className="w-[280px] dark:text-white">
        <GlassPopoverTitle className="wrap-anywhere">{user.name}</GlassPopoverTitle>
        <GlassPopoverDescription className="wrap-anywhere">{roleLabel[user.role]}, {user.email}</GlassPopoverDescription>
        <div className="grid gap-1.5">
          {can(user.role, 'catalogo') && <GlassPopoverClose onClick={() => void navigate('/app/gestao')} className={line}><Settings2 aria-hidden className="size-[18px]" />Gestão</GlassPopoverClose>}
          <GlassPopoverClose onClick={() => void navigate('/app/senha')} className={line}><KeyRound aria-hidden className="size-[18px]" />Trocar senha</GlassPopoverClose>
          <GlassPopoverClose onClick={() => void session.leave()} className={line}><LogOut aria-hidden className="size-[18px]" />Sair</GlassPopoverClose>
        </div>
      </GlassPopoverContent>
    </GlassPopover>
  )
}

/** Busca chamada por botão ou por Ctrl+K, onde o campo não cabe na barra. */
function SearchLayer({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    const before = document.activeElement
    const field = box.current?.querySelector('input')
    field?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !field?.value) close.current() }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <div className="nao-imprime fixed inset-0 z-40 bg-[#03050b]/40 px-4 pt-[calc(20px+env(safe-area-inset-top))] backdrop-blur-[4px]" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} data-busca className="mx-auto flex max-w-[520px] items-start gap-2.5 max-md:flex-col-reverse max-md:items-end">
        <Finder arrive className="w-full! min-w-0 md:w-auto! md:flex-1" onDone={onClose} />
        <Button size="lg" onClick={onClose}>Fechar</Button>
      </div>
    </div>
  )
}
