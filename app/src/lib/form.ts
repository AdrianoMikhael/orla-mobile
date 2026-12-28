import { useCallback, useRef, useState } from 'react'
import { toUserError, type UserError } from './user-error'

export type FieldErrors = Record<string, string>

/** Validação do formulário falhou: impede a gravação sem ser um erro do sistema. */
export class InvalidForm extends Error {}

/** Campos na ordem da tela. Os controles de vidro guardam o valor num campo escondido: quem recebe foco é o que a pessoa vê. */
function fieldsOf(form: HTMLFormElement | null): { name: string; control: Element | null }[] {
  return [...(form?.querySelectorAll('[data-campo], input[name], textarea[name]') ?? [])].map((el) => {
    const box = el.getAttribute('data-campo')
    return box ? { name: box, control: el.querySelector('[role="combobox"], [role="checkbox"], [role="spinbutton"], input:not([type="hidden"]), button') } : { name: el.getAttribute('name') ?? '', control: el }
  })
}

/**
 * Erros de um formulário. Cada campo usa `name` igual à chave do erro; o primeiro com
 * problema recebe foco. O erro geral aparece perto da ação, nunca só em toast.
 */
export function useFormErrors() {
  const form = useRef<HTMLFormElement>(null)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [general, setGeneral] = useState<UserError | null>(null)

  const focusFirst = useCallback((fields: FieldErrors) => {
    requestAnimationFrame(() => {
      const target = fieldsOf(form.current).find((f) => f.name in fields)?.control
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'center' })
      }
    })
  }, [])

  /** Lança `InvalidForm` se houver algum erro. */
  const check = useCallback((found: Record<string, string | null | undefined | false>) => {
    const next: FieldErrors = {}
    for (const [key, message] of Object.entries(found)) if (message) next[key] = message
    setErrors(next)
    setGeneral(null)
    if (Object.keys(next).length) {
      focusFirst(next)
      throw new InvalidForm()
    }
  }, [focusFirst])

  const fail = useCallback((error: unknown) => {
    if (error instanceof InvalidForm) return
    const user = toUserError(error)
    const field = user.field
    const onForm = field && fieldsOf(form.current).some((f) => f.name === field)
    if (field && onForm) {
      setErrors({ [field]: user.message })
      setGeneral(null)
      focusFirst({ [field]: user.message })
    } else setGeneral(user)
  }, [focusFirst])

  const clear = useCallback((field?: string) => {
    setGeneral(null)
    setErrors((current) => {
      if (!field) return {}
      if (!(field in current)) return current
      const { [field]: _gone, ...rest } = current
      return rest
    })
  }, [])

  return { form, errors, general, check, fail, clear }
}
