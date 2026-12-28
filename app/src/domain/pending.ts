import type { InventoryRow, Item, Purchase, Role, Sale, Shift, Warranty, WarrantyStatus } from '@/api/types'
import { goodOf, type GoodKind, type GoodState } from './goods'
import { incomingOf } from './incoming'
import { count, joinName, shortNumber, units } from './labels'
import { formatCents } from './money'
import { can, isPurchaseOpen, isWarrantyOpen, stockLevel } from './rules'
import { daysBetween, formatShortDate, localDateOf, type Instant } from './time'

export type Group = 'agir' | 'esperando' | 'andando'
export type Tab = 'estoque' | 'compras' | 'pos-venda' | 'pedidos' | 'caixa'

export type Trace =
  | { type: 'garantia'; status: WarrantyStatus }
  | { type: 'compra'; status: Purchase['status'] }
  | { type: 'pedido'; status: Sale['status'] }

export interface Pending {
  id: string
  kind: 'caixa' | 'pedido' | 'garantia' | 'compra' | 'estoque' | 'revisao'
  group: Group
  tab: Tab
  title: string
  /** Número completo, quando o título ou a nota mostram o curto. */
  full?: string
  /** O que o desenho mostra, quando não é o título. */
  drawn?: string
  /** Uma palavra para a etiqueta do desenho. */
  short: string
  /** O que há para fazer. */
  detail: string
  note: string
  since?: Instant
  /** Dias que a etapa costuma levar. Sem isto, não há régua. */
  limit?: number
  /** Estoque não tem data de início: mostra livres e mínimo no lugar do tempo. */
  stock?: { free: number; min: number }
  trail?: Trace
  good: { kind: GoodKind; state: GoodState }
  to: string
  action: { label: string; to: string; openShift?: boolean }
}

export interface Records {
  /** Nulo é caixa fechado; ausente é consulta sem resposta. */
  shift?: Shift | null
  closedShifts?: Shift[]
  inventory?: InventoryRow[]
  items?: Item[]
  warranties?: Warranty[]
  /** Linha da venda de cada garantia, para dizer qual é o produto. */
  warrantyProducts?: Record<string, { name: string; variantId: string }>
  purchases?: Purchase[]
  /** Pedidos online ainda em andamento. */
  orders?: Sale[]
  personName?: (id: string) => string
}

const HOUR = 3_600_000
const DAY = 24 * HOUR
const groupRank: Record<Group, number> = { agir: 0, esperando: 1, andando: 2 }
const kindRank: Record<Pending['kind'], number> = { caixa: 0, pedido: 1, garantia: 2, compra: 3, estoque: 4, revisao: 5 }
/** O caixa fechado vem antes de tudo: sem ele não se vende. */
const rank = (p: Pending) => (p.id === 'caixa-fechado' ? -1 : groupRank[p.group] * 10 + kindRank[p.kind])

export function pendingOf(records: Records, role: Role, userId: string, now: Date): Pending[] {
  const list = [
    ...cash(records, role, userId, now),
    ...stock(records, role, now),
    ...(can(role, 'comprar') ? purchases(records, now) : []),
    ...warranties(records, role, now),
    ...(can(role, 'online') ? orders(records) : []),
  ]
  // Dentro do mesmo grupo e assunto: zerado antes de baixo, depois o que espera há mais tempo.
  return list.sort((a, b) =>
    rank(a) - rank(b)
    || (a.stock?.free ?? 0) - (b.stock?.free ?? 0)
    || (a.since ?? '').localeCompare(b.since ?? '')
    || a.title.localeCompare(b.title, 'pt-BR'))
}

function cash({ shift, closedShifts, personName }: Records, role: Role, userId: string, now: Date): Pending[] {
  const found: Pending[] = []
  const base = { kind: 'caixa', tab: 'caixa', to: '/app/caixa' } as const
  if (shift === null) {
    found.push({ ...base, id: 'caixa-fechado', group: 'agir', title: 'Seu caixa', short: 'Fechado', detail: 'Abra o caixa para vender.', note: 'Caixa fechado', good: { kind: 'caixa', state: 'falta' }, action: { label: 'Abrir caixa', to: '/app/caixa', openShift: true } })
  } else if (shift) {
    const long = now.getTime() - Date.parse(shift.openedAt) > 14 * HOUR
    found.push({
      ...base, id: `caixa-${shift.id}`, group: long ? 'agir' : 'andando', title: 'Seu caixa', short: 'Aberto',
      detail: long ? 'Aberto há mais de 14 horas. Feche o caixa.' : 'Caixa aberto e vendendo.',
      note: `Começou com ${formatCents(shift.openingCashCents)}`, since: shift.openedAt,
      good: { kind: 'caixa', state: long ? 'baixo' : 'ok' }, action: { label: long ? 'Fechar caixa' : 'Ver caixa', to: '/app/caixa' },
    })
  }
  if (!can(role, 'revisar')) return found
  for (const closed of closedShifts ?? []) {
    if (!closed.closedAt || closed.reviewedAt) continue
    const who = closed.cashierId === userId ? 'Você' : (personName?.(closed.cashierId) ?? 'Outro vendedor')
    found.push({
      ...base, kind: 'revisao', id: `revisao-${closed.id}`, group: 'andando', title: who === 'Você' ? 'Seu caixa fechado' : `Caixa de ${who}`, short: 'Sem revisão',
      detail: 'Fechado. Falta a revisão.', note: `Fechado em ${formatShortDate(localDateOf(closed.closedAt))}`, since: closed.closedAt, limit: 2,
      good: { kind: 'caixa', state: 'neutro' }, action: { label: 'Revisar', to: '/app/caixa' },
    })
  }
  return found
}

function stock({ inventory, items, purchases: bought }: Records, role: Role, now: Date): Pending[] {
  const manager = can(role, 'comprar')
  const catalog = items && new Map(items.map((i) => [i.id, i]))
  return (inventory ?? []).flatMap((row): Pending[] => {
    const item = catalog?.get(row.id)
    // Variação, produto ou categoria desativados não pedem reposição.
    if (!row.active || (catalog && !item)) return []
    const level = stockLevel(row)
    if (level === 'em_ordem') return []
    const coming = manager ? incomingOf(bought, row.id, localDateOf(now)) : null
    const open = coming?.purchase
    const out = level === 'zerado'
    const to = !manager ? `/app/estoque/${row.id}` : open ? `/app/compras/${open.id}` : `/app/compras?nova=${row.id}`
    return [{
      id: `estoque-${row.id}`, kind: 'estoque', tab: 'estoque', group: out || !open ? 'agir' : 'esperando',
      title: joinName(row.product.name, row.name), short: out ? 'Zerado' : 'Estoque baixo',
      detail: out ? 'Acabou. Não há unidade para vender.' : `${row.availableQuantity === 1 ? 'Resta' : 'Restam'} ${units(row.availableQuantity)}, o mínimo é ${row.minStock}.`,
      note: open ? `Compra ${shortNumber(open.number)} ${coming?.late ? 'atrasada' : 'a caminho'}` : row.product.brand, full: open?.number,
      stock: { free: Math.max(0, row.availableQuantity), min: row.minStock },
      good: { kind: goodOf(item?.product.category.name ?? '', `${row.product.name} ${row.name}`), state: out ? 'falta' : 'baixo' },
      to: `/app/estoque/${row.id}`, action: { label: !manager ? 'Ver produto' : open ? 'Ver compra' : 'Repor', to },
    }]
  })
}

function purchases({ purchases: list, inventory, items }: Records, now: Date): Pending[] {
  const today = localDateOf(now)
  return (list ?? []).filter((p) => isPurchaseOpen(p.status)).map((p) => {
    const due = p.expectedAt ? localDateOf(p.expectedAt) : null
    const late = due !== null && due < today
    const missing = p.items.reduce((n, l) => n + Math.max(0, l.orderedQuantity - l.receivedQuantity), 0)
    const first = p.items.find((l) => l.receivedQuantity < l.orderedQuantity) ?? p.items[0]
    const row = inventory?.find((v) => v.id === first?.variantId)
    const item = items?.find((i) => i.id === first?.variantId)
    const to = `/app/compras/${p.id}`
    return {
      id: `compra-${p.id}`, kind: 'compra', tab: 'compras', group: late ? 'agir' : 'esperando',
      title: p.supplier.name, drawn: row?.product.name ?? item?.product.name, short: late ? 'Atrasada' : 'A caminho', full: p.number,
      detail: `${late ? 'Atrasada. ' : ''}${missing === 1 ? 'Falta' : 'Faltam'} ${units(missing)}${due ? `, previsão ${formatShortDate(due)}` : ''}.`,
      note: `Compra ${shortNumber(p.number)}${p.items.length > 1 ? `, ${count(p.items.length, 'item', 'itens')}` : ''}`,
      since: p.createdAt, limit: due ? Math.max(1, daysBetween(localDateOf(p.createdAt), due) + 1) : 7,
      trail: { type: 'compra', status: p.status },
      good: { kind: goodOf(item?.product.category.name ?? '', row ? `${row.product.name} ${row.name}` : (item?.product.name ?? '')), state: late ? 'baixo' : 'ok' },
      to, action: { label: late ? 'Receber' : 'Ver compra', to },
    }
  })
}

const warrantyText: Partial<Record<WarrantyStatus, { detail: string; action: string; limit: number; short: string }>> = {
  REQUESTED: { detail: 'Cliente pediu garantia. Peça o produto.', action: 'Pedir o produto', limit: 2, short: 'Nova garantia' },
  AWAITING_RECEIPT: { detail: 'Aguardando o produto chegar.', action: 'Ver garantia', limit: 7, short: 'Aguardando' },
  IN_REVIEW: { detail: 'Produto em análise.', action: 'Ver análise', limit: 5, short: 'Em análise' },
}

function warranties({ warranties: list, warrantyProducts, items }: Records, role: Role, now: Date): Pending[] {
  const manager = can(role, 'garantia')
  return (list ?? []).flatMap((w): Pending[] => {
    const text = warrantyText[w.status]
    if (!isWarrantyOpen(w.status) || !text) return []
    const stale = w.status === 'IN_REVIEW' && now.getTime() - Date.parse(w.updatedAt) > 5 * DAY
    const group: Group = w.status === 'AWAITING_RECEIPT' ? 'esperando'
      : w.status === 'REQUESTED' ? (manager ? 'agir' : 'esperando')
        : stale && manager ? 'agir' : 'andando'
    const product = warrantyProducts?.[w.orderItemId]
    const category = items?.find((i) => i.id === product?.variantId)?.product.category.name
    const to = `/app/pos-venda/${w.id}`
    return [{
      id: `garantia-${w.id}`, kind: 'garantia', tab: 'pos-venda', group,
      title: product?.name ?? 'Garantia', short: text.short,
      detail: stale ? 'Análise parada há mais de 5 dias.' : w.status === 'REQUESTED' && !manager ? 'Garantia enviada para a gerência.' : text.detail,
      note: w.reason.replace(/\.$/, ''), since: w.updatedAt, limit: text.limit, trail: { type: 'garantia', status: w.status },
      good: { kind: goodOf(category ?? '', product?.name ?? ''), state: 'alvo' },
      to, action: { label: manager ? text.action : 'Ver', to },
    }]
  })
}

const orderText: Partial<Record<Sale['status'], { detail: string; action: string; short: string }>> = {
  PAID: { detail: 'Pago. Separe os produtos.', action: 'Separar', short: 'Pago' },
  PACKING: { detail: 'Em separação. Termine o pacote.', action: 'Liberar envio', short: 'Separando' },
  READY_FOR_DELIVERY: { detail: 'Pronto. Falta enviar.', action: 'Enviar', short: 'Pronto' },
  SHIPPED: { detail: 'Enviado. Aguardando a entrega.', action: 'Ver pedido', short: 'Enviado' },
}

function orders({ orders: list }: Records): Pending[] {
  return (list ?? []).flatMap((o): Pending[] => {
    const text = orderText[o.status]
    if (o.channel !== 'ONLINE' || !text) return []
    const shipped = o.status === 'SHIPPED'
    const to = `/app/vendas/${o.id}`
    return [{
      id: `pedido-${o.id}`, kind: 'pedido', tab: 'pedidos', group: shipped ? 'esperando' : 'agir',
      title: `Pedido ${shortNumber(o.number)}`, full: o.number, short: text.short, detail: text.detail, note: `${formatCents(o.totalCents)}, online`,
      since: o.payment?.paidAt ?? o.createdAt, limit: shipped ? 5 : 1, trail: { type: 'pedido', status: o.status },
      good: { kind: 'caixa', state: shipped ? 'ok' : 'alvo' }, to, action: { label: text.action, to },
    }]
  })
}
