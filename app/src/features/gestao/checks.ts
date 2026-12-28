import type { Contact } from '@/api/types'

export const isEmail = (text: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim())
/** O mesmo formato que o servidor aceita. */
export const isPhone = (text: string): boolean => /^[+()\d\s-]{8,30}$/.test(text.trim())

/** Contato a gravar: só o que foi preenchido; nada preenchido apaga. */
export function contactOf(email: string, phone: string): { email?: string; phone?: string } | null {
  const contact = { ...(email.trim() && { email: email.trim().toLowerCase() }), ...(phone.trim() && { phone: phone.trim() }) }
  return Object.keys(contact).length ? contact : null
}
export const sameContact = (a: Contact, email: string, phone: string): boolean => (a.email ?? '') === email.trim().toLowerCase() && (a.phone ?? '') === phone.trim()
