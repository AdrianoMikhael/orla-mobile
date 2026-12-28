import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { X } from 'lucide-react'
import { createContext, use, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const ModalContext = createContext<{ hold: (held: boolean) => void; close: () => void } | null>(null)

/** `hold(true)` impede fechar enquanto a gravação e o efeito de sucesso estão em curso. */
export function useModal() {
  const modal = use(ModalContext)
  if (!modal) throw new Error('useModal fora de um Modal')
  return modal
}

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  /** Desenho do assunto, no alto do painel. */
  art?: ReactNode
  children: ReactNode
  wide?: boolean
}

/** Folha que sobe do rodapé no celular; janela central nas telas maiores. */
export function Modal({ open, onClose, wide, ...content }: ModalProps) {
  const [held, setHeld] = useState(false)
  const close = useCallback(() => {
    setHeld(false)
    onClose()
  }, [onClose])
  const context = useMemo(() => ({ hold: setHeld, close }), [close])
  // Enquanto a janela sai, ela mostra o que mostrava: o dono já esqueceu o assunto.
  const [last, setLast] = useState(content)
  if (open && (last.title !== content.title || last.children !== content.children || last.description !== content.description)) setLast(content)
  const { title, description, art, children } = open ? content : last
  const veil = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  // No celular a folha tapa quase toda a tela. Assentada, o véu fica só com a faixa que aparece: o desfoque
  // deixa de ser refeito, a cada quadro, embaixo dela. Ao fechar, volta a cobrir tudo antes de a folha descer.
  useLayoutEffect(() => {
    if (!open || !window.matchMedia('(max-width: 639px)').matches) return
    const fit = () => { if (veil.current && sheet.current) veil.current.style.bottom = `${Math.max(0, sheet.current.offsetHeight - 48)}px` }
    let watch: ResizeObserver | undefined
    const settled = setTimeout(() => {
      if (!sheet.current) return
      watch = new ResizeObserver(fit)
      watch.observe(sheet.current)
    }, 450)
    return () => {
      clearTimeout(settled)
      watch?.disconnect()
      // O React limpa a referência antes de sair do documento, mas não na saída animada.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      veil.current?.style.removeProperty('bottom')
    }
  }, [open])
  // Direto no `body`: dentro de um bloco fora da área do campo, o vidro nem chegaria a ver o painel.
  return createPortal(
    <Dialog open={open} onOpenChange={(next, details) => { if (next) return; if (held) details.cancel(); else close() }} closeOnOutsidePress={!held}>
      <DialogBackdrop ref={veil} data-glass-skip="" className="painel-fundo fixed inset-0 m-0 size-auto border-0 bg-tinta/45 p-0 backdrop-blur-[3px] transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
      {/* O painel entra na imagem que o vidro refrata: sem ele, a lista mostrava a página de trás. */}
      <DialogContent
        ref={sheet}
        className={`painel fixed inset-x-0 bottom-0 m-0 flex max-h-[92dvh] w-full max-w-none flex-col overflow-hidden rounded-t-painel border-0 bg-superficie p-0 text-tinta shadow-flutua outline-none transition-[opacity,translate,scale] duration-[360ms] ease-[cubic-bezier(0.22,1,0.36,1)] data-[ending-style]:duration-[190ms] max-sm:data-[ending-style]:translate-y-full max-sm:data-[starting-style]:translate-y-full sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[88dvh] sm:rounded-painel sm:data-[ending-style]:scale-[0.97] sm:data-[ending-style]:opacity-0 sm:data-[starting-style]:scale-[0.94] sm:data-[starting-style]:opacity-0 ${wide ? 'sm:max-w-2xl' : 'sm:max-w-[500px]'}`}
      >
        <div className="flex items-center gap-4 px-5 pt-5 sm:px-7 sm:pt-6">
          {art && <div className="grid h-[76px] w-[92px] shrink-0 place-items-center rounded-[20px] bg-fundo p-1.5">{art}</div>}
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-[22px] leading-tight font-bold">{title}</DialogTitle>
            {description && <DialogDescription className="mt-1 text-[14px] text-tinta-2">{description}</DialogDescription>}
          </div>
          <DialogClose className="-mr-2 grid size-11 shrink-0 place-items-center self-start rounded-full bg-sulco/70 text-tinta-2 hover:bg-sulco hover:text-tinta" aria-label="Fechar" disabled={held}>
            <X aria-hidden className="size-5" />
          </DialogClose>
        </div>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain scroll-pb-24 px-5 pt-5 pb-[calc(20px+env(safe-area-inset-bottom))] sm:px-7 sm:pb-7">
          <ModalContext value={context}>{children}</ModalContext>
        </div>
      </DialogContent>
    </Dialog>,
    document.body,
  )
}
