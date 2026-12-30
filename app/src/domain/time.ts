/** Instante UTC em ISO 8601. */
export type Instant = string
/** `AAAA-MM-DD` no fuso da loja. */
export type LocalDate = string

export const TIME_ZONE = 'America/Maceio'
const LOCALE = 'pt-BR'

const partsFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

function localParts(date: Date) {
  const found: Record<string, string> = {}
  for (const part of partsFormat.formatToParts(date)) found[part.type] = part.value
  return found
}

export function localDateOf(value: Instant | Date): LocalDate {
  const p = localParts(typeof value === 'string' ? new Date(value) : value)
  return `${p.year}-${p.month}-${p.day}`
}

/** `HH:MM` no fuso da operação. */
export function localTimeOf(value: Instant | Date): string {
  const p = localParts(typeof value === 'string' ? new Date(value) : value)
  return `${p.hour}:${p.minute}`
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isLocalDate(value: string): boolean {
  const m = DATE.exec(value)
  if (!m) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

export const isLocalTime = (value: string): boolean => TIME.test(value)

/**
 * Data e hora de parede em Maceió → instante UTC. Aceita só os formatos dos campos nativos
 * (`AAAA-MM-DD` e `HH:MM`), para nunca interpretar `dd/mm` de forma ambígua.
 */
export function instantFromLocal(date: LocalDate, time: string): Instant {
  if (!isLocalDate(date) || !isLocalTime(time)) throw new RangeError(`Data ou hora inválida: ${date} ${time}`)
  const asUtc = Date.parse(`${date}T${time}:00Z`)
  // O deslocamento é lido do próprio fuso, em vez de fixado em −3h.
  const p = localParts(new Date(asUtc))
  const wall = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`)
  return new Date(asUtc - (wall - asUtc)).toISOString()
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Diferença em dias de calendário, `b - a`. */
export const daysBetween = (a: LocalDate, b: LocalDate): number =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)

const noon = (date: LocalDate) => new Date(instantFromLocal(date, '12:00'))
const fmt = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat(LOCALE, { timeZone: TIME_ZONE, ...options })
  return (date: Date) => f.format(date)
}
const shortDate = fmt({ day: '2-digit', month: '2-digit' })
const fullDate = fmt({ day: '2-digit', month: '2-digit', year: 'numeric' })
const weekday = fmt({ weekday: 'short' })
const longDay = fmt({ weekday: 'long', day: 'numeric', month: 'long' })
const longMonth = fmt({ month: 'long', year: 'numeric' })

export const formatShortDate = (date: LocalDate): string => shortDate(noon(date))
export const formatFullDate = (date: LocalDate): string => fullDate(noon(date))
export const formatWeekday = (date: LocalDate): string => weekday(noon(date)).replace('.', '')
/** `quarta-feira, 30 de dezembro` */
export const formatDay = (date: LocalDate): string => longDay(noon(date))
/** `dezembro de 2026` */
export const formatMonth = (date: LocalDate): string => longMonth(noon(date))
export const formatDateTime = (value: Instant): string => `${formatFullDate(localDateOf(value))}, ${localTimeOf(value)}`

export function relativeDay(date: LocalDate, today: LocalDate): string | null {
  const diff = daysBetween(today, date)
  if (diff === 0) return 'Hoje'
  if (diff === 1) return 'Amanhã'
  if (diff === -1) return 'Ontem'
  return null
}

/** "Hoje", "Amanhã" ou "qui 25/12", para linhas compactas. */
export const formatDayLabel = (date: LocalDate, today: LocalDate): string =>
  relativeDay(date, today) ?? `${formatWeekday(date)} ${formatShortDate(date)}`
