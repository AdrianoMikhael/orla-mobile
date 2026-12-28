import { expect, test } from 'vitest'
import { movementNote } from './labels'
import { formatCnpj, formatCpf, formatPostalCode, normalizeTaxId, taxIdKind } from './tax-id'

test('confere os dígitos do CPF e do CNPJ, inclusive com letras', () => {
  expect(taxIdKind(normalizeTaxId('529.982.247-25'))).toBe('CPF')
  expect(taxIdKind(normalizeTaxId('11.222.333/0001-81'))).toBe('CNPJ')
  expect(taxIdKind(normalizeTaxId('12.abc.345/01de-35'))).toBe('CNPJ')
  for (const wrong of ['52998224724', '11111111111', '11222333000182', '123', '']) expect(taxIdKind(wrong)).toBeNull()
})
test('põe a pontuação do CPF enquanto a pessoa digita', () => {
  expect(['', '529', '5299', '529982247', '52998224725', '529.982.247-25', '529982247259'].map(formatCpf)).toEqual(['', '529', '529.9', '529.982.247', '529.982.247-25', '529.982.247-25', '529.982.247-25'])
})
test('escreve CNPJ e CEP como na nota', () => {
  expect(formatCnpj('11222333000181')).toBe('11.222.333/0001-81')
  expect(formatPostalCode('57000000')).toBe('57000-000')
})
test('o motivo digitado aparece; código do servidor não', () => {
  expect([movementNote('Achado na gaveta'), movementNote('COUNTER_SALE'), movementNote(null)]).toEqual(['Achado na gaveta', null, null])
})
