import { describe, expect, it } from 'vitest'
import { countedOf, differencesOf, differenceText, summarize } from './count'

const zero = { CASH: 0, PIX: 0, CARD_DEBIT: 0, CARD_CREDIT: 0 }
/** O formatador usa espaço fixo entre "R$" e o valor. */
const said = (text: string) => text.replace(/\s/g, ' ')

describe('contagem do caixa', () => {
  it('vazio só vale zero quando nada era esperado', () => {
    expect(countedOf('PIX', '', 0)).toBe(0)
    expect(countedOf('PIX', '', 500)).toBeNull()
    expect(countedOf('PIX', '12,34', 500)).toBe(1234)
  })
  it('manda negativo quando saiu mais do que entrou', () => {
    expect(countedOf('PIX', '10,00', -1000)).toBe(-1000)
    expect(countedOf('PIX', '0,00', -1000)).toBe(0)
  })
  it('dinheiro na gaveta nunca vai negativo', () => {
    expect(countedOf('CASH', '50,00', -10000)).toBe(5000)
    expect(countedOf('CASH', '0,00', -10000)).toBe(0)
  })
  it('recusa valor acima do que o servidor guarda', () => expect(countedOf('PIX', '99.999.999,00', 0)).toBeNull())
  it('diferença é contado menos esperado', () => {
    const d = differencesOf({ ...zero, CASH: 900, PIX: 300 }, { ...zero, CASH: 1000, PIX: 100 })
    expect(d).toEqual({ ...zero, CASH: -100, PIX: 200 })
    expect(said(summarize(d).text)).toBe('Falta R$ 1,00, Sobra R$ 2,00')
    expect(summarize(d).verdict).toBe('falta')
  })
  it('diz quando confere', () => {
    expect(differenceText(0)).toBe('Confere')
    expect(summarize(zero)).toEqual({ verdict: 'confere', text: 'Sem diferença' })
    expect(summarize({ ...zero, PIX: 5 }).verdict).toBe('sobra')
  })
})
