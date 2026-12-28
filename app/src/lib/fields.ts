import { useState, type ChangeEvent } from 'react'
import type { useFormErrors } from './form'

/** Valores de um formulário ligados aos erros: mudar um campo limpa o erro dele. */
export function useFields<T extends Record<string, string>>(initial: T | (() => T), { errors, clear }: Pick<ReturnType<typeof useFormErrors>, 'errors' | 'clear'>) {
  const [f, setF] = useState<T>(initial)
  const set = (name: keyof T & string, value: string) => { setF((all) => ({ ...all, [name]: value })); clear(name) }
  const pick = (name: keyof T & string) => ({ name, value: f[name] as string, error: errors[name], onValue: (value: string) => set(name, value) })
  const field = (name: keyof T & string) => ({ name, value: f[name] as string, error: errors[name], onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(name, e.target.value) })
  return { f, set, pick, field }
}

export const wholeNumber = (text: string): number => (/^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : Number.NaN)
