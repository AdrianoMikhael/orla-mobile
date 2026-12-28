import type { ReactNode } from 'react'
import { Maresia } from '@/components/art/Maresia'
import { Mark } from '@/components/art/Mark'
import { Product } from '@/components/art/Product'
import { PageTitle } from '@/components/ui/Bits'
import { BlurText } from '@/components/ui/BlurText'

/** Moldura das telas de acesso: palco da marca e a folha com o formulário. */
export function AccessPage({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <main id="conteudo" className="grid min-h-dvh md:grid-cols-[minmax(0,1.1fr)_minmax(400px,1fr)]">
      <div data-theme="dark" className="palco escuro flex flex-col justify-between gap-6 rounded-t-none! px-5 pt-[calc(20px+env(safe-area-inset-top))] pb-8 md:rounded-none! md:p-10 xl:p-14">
        <Maresia />
        <p className="flex items-center gap-2.5 font-titulo text-[20px] font-bold"><Mark light className="size-8" />Orla Mobile</p>
        <Product kind="celular" state="alvo" open className="mx-auto w-full max-w-[520px] max-md:hidden" />
        <p className="max-w-[24ch] font-titulo text-[26px] leading-[1.1] font-bold md:text-[38px]"><BlurText>Vendas, estoque e caixa da loja</BlurText></p>
      </div>
      <div className="flex flex-col justify-center px-5 py-9 md:px-10 xl:px-16">
        <div className="w-full max-w-[420px] max-md:mx-auto">
          <PageTitle name={title} className="text-[30px] leading-[1.1] font-bold">{title}</PageTitle>
          {lead && <p className="mt-2 text-tinta-2">{lead}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </div>
    </main>
  )
}
