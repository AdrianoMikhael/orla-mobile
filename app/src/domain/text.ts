export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? ''

/** Tira as frases com valor em reais, para quem não cuida de preço. */
export const withoutMoney = (text: string): string => text.split(/(?<=\.)\s+/).filter((part) => !part.includes('R$')).join(' ')
