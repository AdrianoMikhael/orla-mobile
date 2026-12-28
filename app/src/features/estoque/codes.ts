import type { IdentifierKind } from '@/api/types'

/** Um lote de ajuste aceita até mil unidades. */
export const MAX_CODES = 1000

export function isImei(digits: string): boolean {
  if (!/^\d{15}$/.test(digits) || /^(\d)\1{14}$/.test(digits)) return false
  const total = [...digits].reduce((acc, value, i) => {
    const n = Number(value) * (i % 2 ? 2 : 1)
    return acc + (n > 9 ? n - 9 : n)
  }, 0)
  return total % 10 === 0
}

/** A mesma limpeza do servidor. `null` quando o código não serve. */
export function normalizeCode(value: string, kind: IdentifierKind): string | null {
  const compact = value.replace(/[\s-]/g, '')
  if (isImei(compact)) return compact
  if (kind === 'IMEI') return null
  const serial = value.replace(/\s/g, '').toUpperCase()
  return /^[A-Z0-9._:/-]{8,80}$/.test(serial) ? serial : null
}

/** Um código por linha (vírgula, ponto e vírgula e tabulação também separam). */
export function parseCodes(text: string, kind: IdentifierKind): { codes: string[]; problem: string | null } {
  const typed = text.split(/[\n\r,;\t]+/).map((line) => line.trim()).filter(Boolean)
  const codes: string[] = []
  const seen = new Set<string>()
  let problem: string | null = null
  typed.forEach((line, i) => {
    const code = normalizeCode(line, kind)
    const at = `Código ${i + 1} (${line.slice(0, 24)})`
    if (!code) problem ??= kind === 'IMEI' ? `${at}: o IMEI tem 15 dígitos, e um deles não confere.` : `${at}: use de 8 a 80 letras ou números.`
    else if (seen.has(code)) problem ??= `${at} está repetido.`
    else {
      seen.add(code)
      codes.push(code)
    }
  })
  if (!typed.length) problem = 'Informe um código por unidade.'
  else if (typed.length > MAX_CODES) problem = `No máximo ${MAX_CODES.toLocaleString('pt-BR')} códigos por vez.`
  return { codes, problem }
}

/** Contado contra o sistema, em uma frase. */
export function countDifference(system: number, counted: number): { delta: number; text: string } {
  const delta = counted - system
  const n = Math.abs(delta).toLocaleString('pt-BR')
  const what = Math.abs(delta) === 1 ? 'unidade' : 'unidades'
  return { delta, text: delta === 0 ? 'Bate com o sistema.' : delta > 0 ? `Sobra de ${n} ${what}.` : `Falta de ${n} ${what}.` }
}
