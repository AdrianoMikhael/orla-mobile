import { describe, expect, it } from 'vitest'
import { countDifference, isImei, normalizeCode, parseCodes } from './codes'

describe('IMEI', () => {
  it('confere o dígito verificador', () => {
    expect(isImei('490154203237518')).toBe(true)
    expect(isImei('490154203237519')).toBe(false)
    expect(isImei('000000000000000')).toBe(false)
    expect(isImei('49015420323751')).toBe(false)
  })
  it('aceita espaços e hífens', () => {
    expect(normalizeCode('49-015420 323751-8', 'IMEI')).toBe('490154203237518')
    expect(normalizeCode('ABC12345', 'IMEI')).toBeNull()
  })
})

describe('número de série', () => {
  it('tira espaços e sobe para maiúsculas', () => {
    expect(normalizeCode('ab12 cd-34', 'SERIAL')).toBe('AB12CD-34')
    expect(normalizeCode('curto', 'SERIAL')).toBeNull()
    expect(normalizeCode('com#simbolo99', 'SERIAL')).toBeNull()
  })
})

describe('lista colada', () => {
  it('lê várias linhas e ignora as vazias', () => {
    expect(parseCodes('SERIE-0001\r\n\n serie-0002 ,SERIE-0003', 'SERIAL')).toEqual({ codes: ['SERIE-0001', 'SERIE-0002', 'SERIE-0003'], problem: null })
  })
  it('aponta repetido, inválido e vazio', () => {
    expect(parseCodes('serie-0001\nSERIE-0001', 'SERIAL').problem).toContain('repetido')
    expect(parseCodes('490154203237518\n123', 'IMEI').problem).toContain('Código 2')
    expect(parseCodes('  \n', 'IMEI').problem).toBe('Informe um código por unidade.')
  })
})

describe('contagem', () => {
  it('diz a diferença', () => {
    expect(countDifference(5, 5).text).toBe('Bate com o sistema.')
    expect(countDifference(5, 4)).toEqual({ delta: -1, text: 'Falta de 1 unidade.' })
    expect(countDifference(5, 8)).toEqual({ delta: 3, text: 'Sobra de 3 unidades.' })
  })
})
