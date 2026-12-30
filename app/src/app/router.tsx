import type { ComponentType } from 'react'
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router'
import { can, type Action } from '@/domain/rules'
import { Login } from '@/features/acesso/Login'
import { AppShell } from './AppShell'
import { useUser } from './data-context'
import { NoAccess, NotFound, RouteFailure } from './Fallbacks'
import { Root } from './Root'

/** Cada área é baixada quando abre. A tela atual fica até a próxima estar pronta. */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => async () => ({ Component: (await load())[name] })
/** Esconde a tela de quem o servidor recusaria. */
const only = <K extends string>(to: Action, load: () => Promise<Record<K, ComponentType>>, name: K) => async () => {
  const Screen: ComponentType = (await load())[name]
  return { Component: function Guarded() { return can(useUser().role, to) ? <Screen /> : <NoAccess /> } }
}

const appRoutes: RouteObject[] = [
  { index: true, element: <Navigate to="loja" replace /> },
  { path: 'loja', lazy: page(() => import('@/features/loja/Store'), 'Store') },
  { path: 'estoque', lazy: page(() => import('@/features/estoque/Stock'), 'Stock') },
  { path: 'estoque/movimentos', lazy: only('movimentos', () => import('@/features/estoque/Movements'), 'Movements') },
  { path: 'estoque/:variantId', lazy: page(() => import('@/features/estoque/VariantPage'), 'VariantPage') },
  { path: 'compras', lazy: only('comprar', () => import('@/features/compras/Purchases'), 'Purchases') },
  { path: 'compras/:purchaseId', lazy: only('comprar', () => import('@/features/compras/PurchasePage'), 'PurchasePage') },
  { path: 'vendas', lazy: page(() => import('@/features/vendas/Sales'), 'Sales') },
  { path: 'vendas/nova', lazy: page(() => import('@/features/vendas/NewSale'), 'NewSale') },
  { path: 'vendas/:saleId', lazy: page(() => import('@/features/vendas/SalePage'), 'SalePage') },
  { path: 'vendas/:saleId/comprovante', lazy: page(() => import('@/features/vendas/Receipt'), 'Receipt') },
  { path: 'vendas/notas/:invoiceId', lazy: page(() => import('@/features/vendas/InvoicePage'), 'InvoicePage') },
  { path: 'calendario', lazy: page(() => import('@/features/calendario/Calendar'), 'Calendar') },
  { path: 'clientes', lazy: page(() => import('@/features/clientes/Customers'), 'Customers') },
  { path: 'clientes/:customerId', lazy: page(() => import('@/features/clientes/CustomerPage'), 'CustomerPage') },
  { path: 'pos-venda', lazy: page(() => import('@/features/pos-venda/Warranties'), 'Warranties') },
  { path: 'pos-venda/:warrantyId', lazy: page(() => import('@/features/pos-venda/WarrantyPage'), 'WarrantyPage') },
  { path: 'caixa', lazy: page(() => import('@/features/caixa/Cash'), 'Cash') },
  { path: 'gestao', lazy: only('catalogo', () => import('@/features/gestao/Management'), 'Management') },
  { path: 'senha', lazy: page(() => import('@/features/acesso/ChangePassword'), 'ChangePassword') },
  { path: '*', element: <NotFound /> },
]

export const router = createBrowserRouter([
  {
    element: <Root />,
    errorElement: <RouteFailure />,
    HydrateFallback: () => null,
    children: [
      { path: '/', element: <Navigate to="/app/loja" replace /> },
      { path: '/entrar', element: <Login /> },
      { path: '/criar-conta', lazy: page(() => import('@/features/acesso/CreateAccount'), 'CreateAccount') },
      { path: '/esqueci', lazy: page(() => import('@/features/acesso/Forgot'), 'Forgot') },
      { path: '/redefinir', element: <Navigate to="/esqueci" replace /> },
      { path: '/app', element: <AppShell />, children: appRoutes },
      { path: '*', element: <NotFound /> },
    ],
  },
])
