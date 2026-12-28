import { describe, expect, it } from 'vitest'
import { contactOf, isEmail, isPhone, sameContact } from './checks'

describe('cadastros', () => {
  it('confere e-mail e telefone', () => {
    expect(isEmail(' a@example.test ')).toBe(true)
    expect(isEmail('a@b')).toBe(false)
    expect(isPhone('(82) 99999-0000')).toBe(true)
    expect(isPhone('1234')).toBe(false)
  })
  it('monta o contato só com o que foi escrito', () => {
    expect(contactOf(' A@Example.test ', '')).toEqual({ email: 'a@example.test' })
    expect(contactOf('', ' ')).toBeNull()
    expect(sameContact({ email: null, phone: '82999990000' }, '', '82999990000')).toBe(true)
  })
})
