import type { Customer } from '@/api/types'
import { count } from '@/domain/labels'

/** Iniciais do primeiro e do último nome. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/)
  return [words[0], words.length > 1 ? words.at(-1) : undefined].map((w) => Array.from(w ?? '')[0] ?? '').join('').toLocaleUpperCase('pt-BR')
}
/** DDD e número, como o servidor aceita; o 55 do Brasil pode vir na frente. */
export const hasAreaCode = (phone: string): boolean => /^[+()\d\s-]{8,30}$/.test(phone.trim()) && /^\d{10,11}$/.test(phone.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''))
export const phoneEnd = (c: Pick<Customer, 'phoneLastFour'>): string => (c.phoneLastFour ? `Final ${c.phoneLastFour}` : 'Sem telefone')
export const purchases = (n: number): string => (n ? count(n, 'compra', 'compras') : 'Nenhuma compra')
