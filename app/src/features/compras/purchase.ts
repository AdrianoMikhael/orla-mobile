import type { IdentifierKind, NewPurchase, Purchase, PurchaseLine, PurchaseStatus } from '@/api/types'
import { units } from '@/domain/labels'
import { parseCents, sum, type Cents } from '@/domain/money'
import { instantFromLocal, localDateOf, type LocalDate } from '@/domain/time'
import { parseCodes } from '../estoque/codes'

/** Limites do servidor. */
export const MAX_LINES = 100
export const MAX_QUANTITY = 10_000
const MAX_COST = 100_000_000
const MAX_CODES_PER_RECEIPT = 3000

export type Tab = 'abertas' | 'recebidas' | 'canceladas'
export const tabOf = (status: PurchaseStatus): Tab => (status === 'RECEIVED' ? 'recebidas' : status === 'CANCELLED' ? 'canceladas' : 'abertas')

export const missingOf = (line: PurchaseLine): number => Math.max(0, line.orderedQuantity - line.receivedQuantity)
export const returnableOf = (line: PurchaseLine): number => Math.max(0, line.receivedQuantity - line.returnedQuantity)
/** Quanto já entrou e quanto já voltou: marcam a situação de partida de um recebimento ou devolução. */
export const receivedTotal = (p: Purchase): number => sum(p.items.map((l) => l.receivedQuantity))
export const returnedTotal = (p: Purchase): number => sum(p.items.map((l) => l.returnedQuantity))
export const missingUnits = (p: Purchase): number => sum(p.items.map(missingOf))
export const totalCents = (lines: readonly { orderedQuantity: number; unitCostCents: Cents }[]): Cents => sum(lines.map((l) => l.orderedQuantity * l.unitCostCents))
export const isLate = (p: Purchase, today: LocalDate): boolean => tabOf(p.status) === 'abertas' && p.expectedAt !== null && localDateOf(p.expectedAt) < today
/** O servidor só cancela antes do primeiro recebimento. */
export const canCancel = (p: Purchase): boolean => (p.status === 'ORDERED' || p.status === 'DRAFT') && p.items.every((l) => l.receivedQuantity === 0)

/** Abertas: atrasadas, depois pela previsão. As outras: da mais recente para a mais antiga. */
export function sortPurchases(list: readonly Purchase[], tab: Tab, today: LocalDate): Purchase[] {
  const inTab = list.filter((p) => tabOf(p.status) === tab)
  if (tab !== 'abertas') return inTab.sort((a, b) => (b.receivedAt ?? b.updatedAt).localeCompare(a.receivedAt ?? a.updatedAt))
  const due = (p: Purchase) => p.expectedAt ?? '9999'
  return inTab.sort((a, b) => Number(isLate(b, today)) - Number(isLate(a, today)) || due(a).localeCompare(due(b)) || b.createdAt.localeCompare(a.createdAt))
}

const count = (text: string): number => (/^\d{1,5}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN)
type Problems = Record<string, string | false>

export interface DraftLine { variantId: string; quantity: string; cost: string }
export interface Draft { supplierId: string; expected: string; notes: string; lines: DraftLine[] }

export function buyProblems({ supplierId, expected, notes, lines }: Draft, today: LocalDate): Problems {
  const found: Problems = {
    supplierId: !supplierId && 'Escolha o fornecedor.',
    expected: expected !== '' && expected < today && 'A previsão não pode ser antes de hoje.',
    items: !lines.length ? 'Adicione pelo menos um produto.' : lines.length > MAX_LINES && `No máximo ${MAX_LINES} produtos por compra.`,
    notes: notes.trim().length > 2000 && 'No máximo 2.000 letras.',
  }
  for (const line of lines) {
    const n = count(line.quantity)
    const cost = parseCents(line.cost)
    found[`q-${line.variantId}`] = !(n >= 1 && n <= MAX_QUANTITY) && 'Use de 1 a 10.000.'
    found[`c-${line.variantId}`] = cost === null ? 'Informe o custo. Pode ser 0,00.' : cost > MAX_COST && 'O máximo é R$ 1.000.000,00.'
  }
  return found
}

export const draftLines = (lines: readonly DraftLine[]) => lines.map((l) => ({ variantId: l.variantId, orderedQuantity: count(l.quantity) || 0, unitCostCents: parseCents(l.cost) ?? 0 }))

export function buyBody({ supplierId, expected, notes, lines }: Draft): NewPurchase {
  return {
    supplierId,
    ...(expected && { expectedAt: instantFromLocal(expected, '12:00') }),
    ...(notes.trim() && { notes: notes.trim() }),
    items: draftLines(lines).map((l) => ({ variantId: l.variantId, quantity: l.orderedQuantity, unitCostCents: l.unitCostCents })),
  }
}

export interface ReceiveRow { variantId: string; missing: number; /** Só para produto com código por unidade. */ kind: IdentifierKind | null; quantity: string; codes: string }

export function receiveBody(rows: readonly ReceiveRow[]): { variantId: string; quantity: number; identifiers?: string[] }[] {
  return rows.flatMap((r) => {
    const quantity = count(r.quantity) || 0
    return quantity ? [{ variantId: r.variantId, quantity, ...(r.kind && { identifiers: parseCodes(r.codes, r.kind).codes }) }] : []
  })
}

export function receiveProblems(rows: readonly ReceiveRow[]): Problems {
  const found: Problems = {}
  const seen = new Set<string>()
  let codesTotal = 0
  let total = 0
  for (const r of rows) {
    const n = r.quantity.trim() === '' ? 0 : count(r.quantity)
    found[`q-${r.variantId}`] = Number.isNaN(n) ? 'Use um número inteiro.' : n > r.missing && `Faltam só ${units(r.missing)}.`
    total += n || 0
    if (!r.kind || !(n > 0 || r.codes.trim())) continue
    const { codes, problem } = parseCodes(r.codes, r.kind)
    const repeated = codes.some((c) => seen.has(c))
    codes.forEach((c) => seen.add(c))
    codesTotal += codes.length
    found[`s-${r.variantId}`] = problem ?? (codes.length !== n ? `São ${units(n)} e ${codes.length} ${codes.length === 1 ? 'código' : 'códigos'}. Informe um por unidade.` : repeated && 'Há código repetido em outro produto.')
  }
  found.items = total === 0 ? 'Informe quanto chegou.' : codesTotal > MAX_CODES_PER_RECEIPT && 'No máximo 3.000 códigos por vez.'
  return found
}

/** O recebimento fecha a compra: nada fica faltando. */
export const completes = (rows: readonly ReceiveRow[]): boolean => rows.every((r) => count(r.quantity || '0') === r.missing)

export interface ReturnRow { variantId: string; returnable: number; /** Livres no estoque. */ free: number; serialized: boolean; quantity: string; unitIds: string[] }

const returnCount = (r: ReturnRow): number => (r.serialized ? r.unitIds.length : r.quantity.trim() === '' ? 0 : count(r.quantity))

export function returnBody(rows: readonly ReturnRow[], reason: string) {
  return {
    reason: reason.trim(),
    items: rows.flatMap((r) => (returnCount(r) > 0 ? [{ variantId: r.variantId, quantity: returnCount(r), ...(r.serialized && { unitIds: r.unitIds }) }] : [])),
  }
}

export function returnProblems(rows: readonly ReturnRow[], reason: string): Problems {
  const found: Problems = {}
  for (const r of rows) {
    const n = returnCount(r)
    found[`q-${r.variantId}`] = Number.isNaN(n) ? 'Use um número inteiro.'
      : n > r.returnable ? `Desta compra só dá para devolver ${units(r.returnable)}.`
        : !r.serialized && n > r.free && `Só há ${units(r.free)} livres no estoque.`
  }
  const length = reason.trim().length
  found.items = !rows.some((r) => returnCount(r) !== 0) && 'Escolha o que vai voltar.'
  found.reason = (length < 5 || length > 300) && 'Escreva o motivo, de 5 a 300 letras.'
  return found
}
