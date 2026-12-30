import { Package, Receipt, ShieldCheck, UserRound, Zap } from 'lucide-react'
import { useMemo } from 'react'
import { useNavigate } from 'react-router'
import { useCustomers, useItems, useSales, useWarranties } from '@/api/queries'
import { GlassSearch, type GlassSearchLayer } from '@/components/liquid-glass/glass-search'
import { itemName, saleStatusLabel, shortNumber, units, warrantyLabel } from '@/domain/labels'
import { pointsText } from '@/domain/discount'
import { formatCents } from '@/domain/money'
import { can } from '@/domain/rules'
import { formatDateTime } from '@/domain/time'
import { useUser } from './data-context'

/** Busca de tudo: produtos, vendas e clientes recentes, garantias e atalhos. O resultado abre a tela. */
export function Finder({ arrive, className, onDone }: { arrive?: boolean; className?: string; onDone?: () => void }) {
  const user = useUser()
  const navigate = useNavigate()
  const items = useItems().data
  const sales = useSales().data
  const warranties = useWarranties().data
  const customers = useCustomers('', 50).data
  const layers = useMemo((): GlassSearchLayer[] => [
    { value: 'produtos', label: 'Produtos', icon: <Package />, items: (items?.data ?? []).map((i) => ({ value: `/app/estoque/${i.id}`, label: itemName(i), description: `${i.sku}, ${formatCents(i.priceCents)}, ${units(i.availableQuantity)}`, keywords: [i.sku, i.product.brand, i.product.category.name] })) },
    { value: 'vendas', label: 'Vendas', icon: <Receipt />, items: (sales?.pages.flatMap((p) => p.data) ?? []).map((s) => ({ value: `/app/vendas/${s.id}`, label: `${shortNumber(s.number)}, ${formatCents(s.totalCents)}`, description: `${formatDateTime(s.createdAt)}, ${saleStatusLabel[s.status].toLocaleLowerCase('pt-BR')}`, keywords: [s.number] })) },
    { value: 'clientes', label: 'Clientes', icon: <UserRound />, items: (customers?.pages.flatMap((p) => p.data) ?? []).map((c) => ({ value: `/app/clientes/${c.id}`, label: c.name, description: `${c.phoneLastFour ? `Final ${c.phoneLastFour}, ` : ''}${pointsText(c.points)}`, keywords: c.phoneLastFour ? [c.phoneLastFour] : [] })) },
    { value: 'garantias', label: 'Garantias', icon: <ShieldCheck />, items: (warranties?.data ?? []).map((w) => ({ value: `/app/pos-venda/${w.id}`, label: w.reason, description: warrantyLabel[w.status], keywords: [] })) },
    {
      value: 'atalhos', label: 'Atalhos', icon: <Zap />,
      items: [
        { value: '/app/vendas/nova', label: 'Nova venda', description: 'Registrar uma venda de balcão' },
        { value: '/app/calendario', label: 'Calendário', description: 'Vendas e movimentações de cada dia' },
        { value: '/app/clientes', label: 'Clientes', description: 'Cadastro, compras e pontos' },
        { value: '/app/caixa', label: 'Meu caixa', description: 'Abrir, conferir ou fechar' },
        ...(can(user.role, 'comprar') ? [{ value: '/app/compras', label: 'Compras', description: 'Pedidos a fornecedores' }] : []),
        ...(can(user.role, 'catalogo') ? [{ value: '/app/gestao', label: 'Gestão', description: 'Catálogo, equipe e resultados' }] : []),
      ],
    },
  ], [items, sales, customers, warranties, user])
  return (
    <GlassSearch
      tempo="quick" label="Buscar produto, venda ou cliente" placeholder="Buscar" empty="Nada encontrado. Tente o código ou o modelo." limit={12} material="tinted" {...{ layers, arrive, className }}
      onAction={(item) => { onDone?.(); void navigate(item.value) }}
    />
  )
}
