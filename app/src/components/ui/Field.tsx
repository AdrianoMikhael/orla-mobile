import { CircleAlert } from 'lucide-react'
import { useId, type ChangeEvent, type ClipboardEvent, type ComponentProps, type ReactNode, type SyntheticEvent } from 'react'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { GlassDateReel } from '@/components/liquid-glass/glass-date-reel'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { maskMoney, pasteMoney } from '@/domain/money'
import { cx } from './cx'

interface FieldShell {
  label: string
  hint?: ReactNode
  error?: string
  optional?: boolean
  className?: string
}

function Shell({ id, label, hint, error, optional, className, children }: FieldShell & { id: string; children: ReactNode }) {
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-tinta-2"> (opcional)</span>}
      </label>
      {children}
      {hint && !error && <p id={`${id}-dica`} className="mt-1.5 text-[13px] leading-snug text-tinta-2">{hint}</p>}
      {error && <FieldError id={`${id}-erro`}>{error}</FieldError>}
    </div>
  )
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-[13px] leading-snug font-medium text-perigo">
      <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
      <span>{children}</span>
    </p>
  )
}

const describe = (id: string, { hint, error }: FieldShell) => ({
  'aria-invalid': error ? true : undefined,
  'aria-describedby': error ? `${id}-erro` : hint ? `${id}-dica` : undefined,
})

export function TextField({ label, hint, error, optional, className, ...input }: FieldShell & Omit<ComponentProps<'input'>, 'className'>) {
  const auto = useId()
  const id = input.id ?? auto
  const shell = { label, hint, error, optional, className }
  return (
    <Shell id={id} {...shell}>
      <input autoComplete="off" {...input} id={id} className="campo" {...describe(id, shell)} />
    </Shell>
  )
}

/** Troca o texto do campo como se a pessoa tivesse digitado: o React recebe o mesmo evento. */
function retype(input: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
/** O cursor mora no fim: os algarismos entram pela direita. Uma seleção feita pela pessoa continua valendo. */
const toEnd = ({ currentTarget: input }: SyntheticEvent<HTMLInputElement>) => {
  const end = input.value.length
  if (input.selectionStart === input.selectionEnd && input.selectionStart !== end) input.setSelectionRange(end, end)
}

type NumericProps = FieldShell & Omit<ComponentProps<'input'>, 'className' | 'inputMode' | 'type' | 'value' | 'onChange'> & { value: string; onChange: (e: ChangeEvent<HTMLInputElement>) => void }

/** Dinheiro: teclado só de números, "R$" à vista e a vírgula no lugar a cada tecla. O valor é o texto sem o símbolo; vazio é "não informado". */
export function MoneyField({ label, hint, error, optional, className, value, onChange, ...input }: NumericProps) {
  const auto = useId()
  const id = input.id ?? auto
  const shell = { label, hint, error, optional, className }
  const change = (e: ChangeEvent<HTMLInputElement>) => {
    const kind = (e.nativeEvent as InputEvent).inputType ?? ''
    e.target.value = maskMoney(e.target.value, value, kind.startsWith('delete'))
    onChange(e)
  }
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault()
    const text = pasteMoney(e.clipboardData.getData('text'))
    if (text !== null) retype(e.currentTarget, text)
  }
  return (
    <Shell id={id} {...shell}>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-[18px] flex items-center text-[16px] text-tinta-2">R$</span>
        <input autoComplete="off" inputMode="numeric" placeholder="0,00" {...input} id={id} value={value} className="campo nums pl-[46px]!" onChange={change} onPaste={paste} onSelect={toEnd} {...describe(id, shell)} />
      </div>
    </Shell>
  )
}

/** Dia, parcelas e outras contagens: teclado só de números; letra não entra. */
export function NumberField({ digits = 2, value, onChange, ...props }: NumericProps & { digits?: number }) {
  return <TextField inputMode="numeric" pattern="[0-9]*" {...props} value={value} onChange={(e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, digits); onChange(e) }} />
}

/** O kit não liga dica e erro ao controle: o erro entra no nome lido, e os dois ficam logo abaixo. */
function Under({ hint, error }: { hint?: ReactNode; error?: string }) {
  if (error) return <FieldError>{error}</FieldError>
  return hint ? <p className="mt-1.5 text-[13px] leading-snug text-tinta-2">{hint}</p> : null
}

export function SelectField({ label, hint, error, optional, className, name, value, onValue, options, placeholder = 'Escolha' }: FieldShell & { name?: string; value: string; onValue: (value: string) => void; options: { value: string; label: ReactNode }[]; placeholder?: string }) {
  return (
    <div data-campo={name} data-erro={error ? '' : undefined} className={cx('campo-vidro min-w-0', className)}>
      <GlassSelect
        tempo="quick" className="w-full" placeholder={placeholder} options={options} value={value || null} onValueChange={(next) => next !== null && onValue(next)}
        label={<>{label}{optional && <span className="font-normal text-tinta-2"> (opcional)</span>}{error && <span className="sr-only">. {error}</span>}</>}
      />
      <Under hint={hint} error={error} />
    </div>
  )
}

/** Dia, e hora quando pedida, nos rolos do kit. Setas e digitação também funcionam. */
export function DateField({ label, hint, error, className, name, time, value, min, max, onValue }: FieldShell & { name: string; time?: boolean; value: string; min?: string; max?: string; onValue: (value: string) => void }) {
  const id = useId()
  return (
    <div data-campo={name} role="group" aria-labelledby={id} className={cx('min-w-0', className)}>
      <p id={id} className="mb-1.5 text-sm font-medium">{label}{error && <span className="sr-only">. {error}</span>}</p>
      <div className="relative flex justify-center overflow-hidden rounded-[24px] border border-linha bg-fundo/60">
        <GlassDateReel mode={time ? 'datetime' : 'date'} minuteStep={15} hourCycle={24} locale="pt-BR" aria-label={label} {...{ value, min, max }} onValueChange={(next) => next && onValue(next)} />
      </div>
      <Under hint={hint} error={error} />
    </div>
  )
}

export function TextAreaField({ label, hint, error, optional, className, ...area }: FieldShell & Omit<ComponentProps<'textarea'>, 'className'>) {
  const auto = useId()
  const id = area.id ?? auto
  const shell = { label, hint, error, optional, className }
  return (
    <Shell id={id} {...shell}>
      <textarea rows={3} {...area} id={id} className="campo resize-y" {...describe(id, shell)} />
    </Shell>
  )
}

/** O kit pede uma cor pronta, não uma variável. */
const BLUE = '#2455c7'
export function CheckField({ label, hint, error, name, checked, onValue, disabled }: { label: string; hint?: string; error?: string; name?: string; checked: boolean; onValue: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <div data-campo={name}>
      <div className="marca"><Checkbox size="lg" color={BLUE} {...{ label, checked, disabled }} description={hint} onChange={onValue} /></div>
      {error && <div className="pb-2"><FieldError>{error}</FieldError></div>}
    </div>
  )
}

/** Liga e desliga na hora, sem gravar formulário. */
export function SwitchField({ label, hint, checked, onValue, disabled, side = 'right', dark }: { /** Sobre o palco. */ dark?: boolean; label: string; hint?: string; checked: boolean; onValue: (checked: boolean) => void; disabled?: boolean; /** De que lado do controle fica o nome. `left` ocupa a linha inteira, para listas. */ side?: 'left' | 'right' }) {
  return <div className={cx('marca', side === 'left' && 'marca-linha')}><Switch size="md" color={dark ? '#8fb2ff' : BLUE} theme={dark ? 'dark' : 'light'} labelSide={side} description={hint} {...{ label, checked, disabled }} onChange={onValue} /></div>
}
