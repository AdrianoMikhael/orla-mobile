import { describe, expect, it } from 'vitest'
import { actionLabel, isAccess } from './actions'

describe('auditoria', () => {
  it('traduz o que conhece e não mostra código do que não conhece', () => {
    expect(actionLabel('staff.invite')).toBe('Convidou para a equipe')
    expect(actionLabel('algo.novo')).toBe('Outra ação no sistema')
  })
  it('separa os acessos', () => {
    expect(isAccess('auth.login.success')).toBe(true)
    expect(isAccess('user.status.update')).toBe(false)
  })
})
