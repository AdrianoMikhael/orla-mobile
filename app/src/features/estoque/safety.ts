/** Regras para repetir uma gravação que ficou sem resposta. */

/** O saldo visto ao mandar a gravação que ficou sem resposta. */
export interface Pending { version: number; onHand: number; at: number }
/** `unread`: não deu para reler. `changed`: algo mexeu no saldo, talvez a própria gravação. */
export type Verdict = 'unread' | 'same' | 'changed'

export const judge = (pending: Pending, fresh: { stockVersion: number } | undefined): Verdict =>
  !fresh ? 'unread' : fresh.stockVersion === pending.version ? 'same' : 'changed'

export function changedText(from: number, to: number): string {
  const what = from === to ? `O saldo foi mexido e está em ${to}.` : `O saldo mudou de ${from} para ${to}.`
  return `${what} A gravação pode já ter valido. Confira antes de repetir.`
}

const same = (a: string, b: string) => a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR')

/** Produto já cadastrado com este nome e marca: continua dele em vez de criar outro. */
export const sameProduct = <T extends { name: string; brand: string }>(list: readonly T[], name: string, brand: string): T | undefined =>
  list.find((p) => same(p.name, name) && same(p.brand, brand))

/** A variação com este código já é a que se quer criar? `other`: o código existe com outros dados. */
export function sameVariant<T extends { sku: string; name: string; priceCents: number; tracking: string }>(list: readonly T[], want: { sku: string; name: string; priceCents: number; tracking: string }): T | 'other' | undefined {
  const found = list.find((v) => same(v.sku, want.sku))
  if (!found) return undefined
  return same(found.name, want.name) && found.priceCents === want.priceCents && found.tracking === want.tracking ? found : 'other'
}
