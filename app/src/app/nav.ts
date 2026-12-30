import { Package, Receipt, ShieldCheck, Store, Wallet, type LucideIcon } from 'lucide-react'

export interface NavItem { to: string; label: string; icon: LucideIcon }
export const nav: NavItem[] = [
  { to: '/app/loja', label: 'Loja', icon: Store },
  { to: '/app/estoque', label: 'Estoque', icon: Package },
  { to: '/app/vendas', label: 'Vendas', icon: Receipt },
  { to: '/app/pos-venda', label: 'Pós-venda', icon: ShieldCheck },
  { to: '/app/caixa', label: 'Caixa', icon: Wallet },
]
/** Compras abastecem o estoque e clientes e calendário são das vendas: a aba acesa é a da área. */
export const isCurrent = (pathname: string, to: string): boolean =>
  pathname === to || pathname.startsWith(`${to}/`) || (to === '/app/estoque' && pathname.startsWith('/app/compras')) || (to === '/app/vendas' && /^\/app\/(clientes|calendario)(\/|$)/.test(pathname))
