import { useQueryClient } from '@tanstack/react-query'
import { Banknote, CreditCard, Minus, Plus, QrCode, ScanLine, Trash2, UserRound, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { forgetIntent, scanUnit, useCommands, useIntentKey } from '@/api/commands'
import { useCustomer, useItems, useMyShift, useUnits } from '@/api/queries'
import type { Customer, Item, Method } from '@/api/types'
import { useUser } from '@/app/data-context'
import { Loading } from '@/app/Fallbacks'
import { GoodArt } from '@/components/art/GoodArt'
import { Back, Empty, FormError, Notice, Page } from '@/components/ui/Bits'
import { Button, ButtonLink } from '@/components/ui/Button'
import { ConfirmAction } from '@/components/ui/ConfirmAction'
import { cx } from '@/components/ui/cx'
import { FieldError, MoneyField, TextField } from '@/components/ui/Field'
import { discountCents, noDiscount, pointsFor, pointsText } from '@/domain/discount'
import { itemName, methodLabel, methods, units, unitStatusLabel } from '@/domain/labels'
import { formatCents, parseCents } from '@/domain/money'
import { referenceProblem } from '@/domain/rules'
import { OpenShift } from '@/features/caixa/OpenShift'
import { CustomerDialog } from '@/features/clientes/dialogs'
import { CustomerPicker } from '@/features/clientes/CustomerPicker'
import { useFields } from '@/lib/fields'
import { plain } from '@/lib/filters'
import { useFormErrors } from '@/lib/form'
import { useRouteDialog } from '@/lib/route-dialog'
import { toUserError } from '@/lib/user-error'
import { addItem, addUnit, cartProblem, changeCents, confirmPayment, knownItems, lineQuantity, loadCart, loadTerms, maxQuantity, noTerms, readCode, removeLine, removeUnit, reviewPayment, saleBody, saveCart, saveTerms, setQuantity, totalCents, unconfirmed, type Cart, type Change, type Line, type Terms } from './cart'
import { kindOfItem } from './kind'

const SHOWN = 12
const methodIcon: Record<Method, LucideIcon> = { CASH: Banknote, PIX: QrCode, CARD_DEBIT: CreditCard, CARD_CREDIT: CreditCard }

export function NewSale() {
  const user = useUser()
  const items = useItems()
  const [params, setParams] = useSearchParams()
  // `?produto=` começa a venda com um item; vale para os dois tipos, porque o serializado conta as unidades.
  const [cart, setCart] = useState<Cart>(() => {
    const saved = loadCart(sessionStorage, user.id)
    const first = params.get('produto')
    return first && !saved.some((l) => l.variantId === first) ? [...saved, { variantId: first, quantity: 1, units: [] }] : saved
  })
  // `?cliente=` começa a venda para quem já está cadastrado.
  const [terms, setTerms] = useState<Terms>(() => {
    const saved = loadTerms(sessionStorage, user.id)
    const customer = params.get('cliente')
    return customer ? { ...saved, customerId: customer } : saved
  })
  useEffect(() => saveCart(sessionStorage, user.id, cart), [cart, user.id])
  useEffect(() => saveTerms(sessionStorage, user.id, terms), [terms, user.id])
  useEffect(() => {
    if (params.has('produto') || params.has('cliente')) setParams((p) => { const next = new URLSearchParams(p); next.delete('produto'); next.delete('cliente'); return next }, { replace: true })
  }, [params, setParams])
  const list = items.data?.data ?? []
  const last = list.find((i) => i.id === cart.at(-1)?.variantId) ?? list[0]
  return (
    <Page title="Nova venda" lead="Escolha os produtos, receba e conclua." back={<Back to="/app/vendas">Vendas</Back>} art={last && <GoodArt kind={kindOfItem(last)} state="alvo" className="w-full" />}>
      <Loading of={items} what="os produtos" />
      {items.data && <Counter list={list} more={items.data.more} {...{ cart, setCart, terms, setTerms }} />}
    </Page>
  )
}

function Counter({ list, more, cart, setCart, terms, setTerms }: { list: Item[]; more: boolean; cart: Cart; setCart: (cart: Cart) => void; terms: Terms; setTerms: (terms: Terms) => void }) {
  const user = useUser()
  const [warning, setWarning] = useState('')
  const [scanned, setScanned] = useState<Item[]>([])
  // Gravando ou já gravada, a venda não muda mais: um toque agora traria de volta o carrinho vendido.
  const [locked, setLocked] = useState(false)
  const frozen = useRef(false)
  const lock = (on: boolean) => { frozen.current = on; setLocked(on) }
  const change = (next: Cart) => {
    if (frozen.current) return
    setCart(next)
    // Esvaziar é desistir: a próxima venda é outra, com outra chave.
    if (!next.length) {
      forgetIntent(user.id, 'venda')
      setTerms(noTerms)
    }
  }
  const apply = (result: Change) => { setWarning(result.problem ?? ''); if (!result.problem) change(result.cart) }
  const items = knownItems(list, more, scanned)
  return (
    <div className="grid max-w-[1180px] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
      <fieldset disabled={locked} className="min-w-0">
        <Picker items={list} more={more} cart={cart} apply={apply} warning={warning} onScanned={(item) => setScanned((all) => [...all.filter((i) => i.id !== item.id), item])} />
      </fieldset>
      <Checkout items={items} more={more} cart={cart} setCart={change} terms={terms} setTerms={setTerms} apply={apply} locked={locked} lock={lock} forgetScanned={() => setScanned([])} />
    </div>
  )
}

const Group = ({ title, children, id }: { title: string; children: ReactNode; id?: string }) => (
  <section id={id} className="min-w-0 rounded-painel bg-superficie p-5 sm:p-6"><h2 className="mb-4 text-[20px] font-bold">{title}</h2>{children}</section>
)

function Picker({ items, more, cart, apply, warning, onScanned }: { items: Item[]; more: boolean; cart: Cart; apply: (change: Change) => void; warning: string; onScanned: (item: Item) => void }) {
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState(SHOWN)
  const [code, setCode] = useState('')
  const [scan, setScan] = useState<{ error?: string; done?: string; busy?: boolean }>({})
  // A leitura volta depois: soma no carrinho de agora, não no de quando o código foi lido.
  const latest = useRef(cart)
  useEffect(() => { latest.current = cart }, [cart])

  async function read(event: FormEvent) {
    event.preventDefault()
    if (scan.busy) return
    const { identifier, kind } = readCode(code)
    if (identifier.length < 8) return setScan({ error: 'Digite o IMEI ou o número de série inteiro.' })
    setScan({ busy: true })
    try {
      const found = await scanUnit(identifier, kind)
      const name = itemName(found.item)
      if (found.status !== 'AVAILABLE') return setScan({ error: `${name}: esta unidade está ${unitStatusLabel[found.status].toLocaleLowerCase('pt-BR')} e não pode ser vendida.` })
      onScanned(found.item)
      const change = addUnit(latest.current, found.item, { id: found.unitId, end: found.identifier.slice(-4) })
      apply(change)
      if (!change.problem) setCode('')
      setScan(change.problem ? { error: change.problem } : { done: `${name}, final ${found.identifier.slice(-4)}, entrou na venda.` })
    } catch (error) {
      const user = toUserError(error)
      setScan({ error: user.code === 'NETWORK' ? 'O servidor não respondeu. Leia de novo.' : user.message })
    }
  }

  const q = plain(search)
  const found = q ? items.filter((i) => plain(`${itemName(i)} ${i.sku} ${i.product.brand}`).includes(q)) : items
  return (
    <Group title="Produtos">
      <form onSubmit={(e) => void read(e)} noValidate className="flex flex-wrap items-end gap-2.5">
        <TextField className="flex-1 basis-52" label="IMEI ou número de série" value={code} error={scan.error} enterKeyHint="go" onChange={(e) => { setCode(e.target.value); setScan({}) }} />
        <Button type="submit" tone="papel" size="lg" icon={<ScanLine aria-hidden />} disabled={scan.busy}>{scan.busy ? 'Lendo' : 'Adicionar'}</Button>
      </form>
      <p role="status" className="mt-1.5 text-[13px] font-medium text-ok empty:hidden">{scan.done}</p>
      <TextField className="mt-4" type="search" label="Buscar por nome, código ou marca" value={search} onChange={(e) => { setSearch(e.target.value); setShown(SHOWN) }} />
      {warning && <div className="mt-4"><Notice>{warning}</Notice></div>}
      {!found.length && <Empty title={items.length ? 'Nenhum produto encontrado' : 'Nenhum produto cadastrado'}>{items.length ? 'Confira a escrita ou busque pelo código.' : 'Cadastre o produto para poder vender.'}</Empty>}
      <ul className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {found.slice(0, shown).map((item) => {
          const line = cart.find((l) => l.variantId === item.id)
          const inCart = line ? lineQuantity(line, item) : 0
          const out = item.availableQuantity < 1
          return (
            <li key={item.id} className="min-w-0">
              <button type="button" disabled={out} onClick={() => apply(addItem(cart, item))} className={cx('cartao claro flex h-full w-full flex-col rounded-[22px] border-2 p-3 text-left transition-colors duration-150 disabled:opacity-55', line ? 'border-azul bg-azul-claro/50' : 'border-linha hover:border-borda')}>
                <GoodArt kind={kindOfItem(item)} state={out ? 'falta' : 'neutro'} className="w-full" />
                <span className="modelo mt-1.5 line-clamp-2 text-[14px] leading-tight wrap-anywhere">{itemName(item)}</span>
                <span className="nums mt-auto pt-1.5 text-[16px] font-bold">{formatCents(item.priceCents)}</span>
                <span className="text-[13px] text-tinta-2">{out ? 'Sem unidades' : `${item.availableQuantity} ${item.availableQuantity === 1 ? 'livre' : 'livres'}`}{inCart > 0 && `, ${inCart} na venda`}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {found.length > shown && <Button className="mt-4" onClick={() => setShown(shown + SHOWN)}>Mostrar mais</Button>}
      {more && <p className="mt-3 text-[13px] text-tinta-2">A loja tem mais produtos do que a tela carrega. Use a leitura do código.</p>}
    </Group>
  )
}

function CartLine({ line, item, more, cart, apply, setCart, quiet }: { line: Line; item: Item | undefined; more: boolean; cart: Cart; apply: (change: Change) => void; setCart: (cart: Cart) => void; /** A venda pode já ter sido gravada: o saldo novo não vira aviso. */ quiet: boolean }) {
  const name = item ? itemName(item) : more ? 'Leia o código deste produto de novo' : 'Este produto saiu da loja'
  const quantity = item ? lineQuantity(line, item) : 0
  const step = 'grid size-11 shrink-0 place-items-center rounded-full bg-sulco/70 hover:bg-sulco disabled:opacity-45'
  return (
    <li className="border-b border-linha py-3 first:pt-0 last:border-b-0">
      <div className="flex items-start gap-3">
        {item && <GoodArt kind={kindOfItem(item)} className="claro w-14 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p className="font-medium leading-tight wrap-anywhere">{name}</p>
          {item && <p className="nums text-[13px] text-tinta-2">{formatCents(item.priceCents)} cada</p>}
        </div>
        <button type="button" aria-label={`Tirar ${name}`} onClick={() => setCart(removeLine(cart, line.variantId))} className="-mt-1.5 -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-tinta-2 hover:bg-sulco hover:text-perigo"><Trash2 aria-hidden className="size-[18px]" /></button>
      </div>
      {item && (item.tracking === 'QUANTITY' ? (
        <>
          <div className="mt-2 flex items-center gap-2">
            <button type="button" className={step} aria-label={`Menos um de ${name}`} disabled={quantity <= 1} onClick={() => apply(setQuantity(cart, item, quantity - 1))}><Minus aria-hidden className="size-4" /></button>
            <span className="nums w-9 text-center text-[17px] font-bold" aria-label={units(quantity)}>{quantity}</span>
            <button type="button" className={step} aria-label={`Mais um de ${name}`} disabled={quantity >= maxQuantity(item)} onClick={() => apply(setQuantity(cart, item, quantity + 1))}><Plus aria-hidden className="size-4" /></button>
            <span className="nums ml-auto font-bold">{formatCents(item.priceCents * quantity)}</span>
          </div>
          {!quiet && quantity > item.availableQuantity && <p className="mt-1 text-[13px] font-medium text-perigo">{item.availableQuantity ? `Só há ${item.availableQuantity} livres. Diminua.` : 'Sem unidades livres.'}</p>}
        </>
      ) : <UnitPicker line={line} item={item} cart={cart} apply={apply} setCart={setCart} quiet={quiet} />)}
    </li>
  )
}

function UnitPicker({ line, item, cart, apply, setCart, quiet }: { line: Line; item: Item; cart: Cart; apply: (change: Change) => void; setCart: (cart: Cart) => void; quiet: boolean }) {
  const [open, setOpen] = useState(line.units.length === 0)
  const list = useUnits(item.id)
  const free = list.data?.data.filter((u) => u.status === 'AVAILABLE')
  // Com a lista de unidades cortada, a tela não sabe quais saíram: quem decide é o servidor.
  const unlisted = free ? line.units.filter((u) => !free.some((f) => f.id === u.id)) : []
  const gone = !quiet && !list.data?.more ? unlisted : []
  const chip = 'nums min-h-11 rounded-full border-2 px-3.5 text-[14px] font-semibold'
  return (
    <div className="mt-2">
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-1 min-h-11 rounded-full px-1 text-[14px] font-semibold text-azul-texto underline underline-offset-3">{open ? 'Fechar unidades' : line.units.length ? 'Escolher outra unidade' : 'Escolher unidade'}</button>
        <span className="nums ml-auto font-bold">{formatCents(item.priceCents * line.units.length)}</span>
      </div>
      {line.units.length === 0 && <p className="text-[13px] font-medium text-atencao">Escolha a unidade ou leia o código dela.</p>}
      {!open && line.units.length > 0 && <p className="nums text-[13px] text-tinta-2">{line.units.map((u) => `final ${u.end}`).join(', ')}</p>}
      {gone.length > 0 && <p className="mt-1 text-[13px] font-medium text-perigo">{gone.map((u) => `A unidade final ${u.end}`).join(', ')} não está mais livre. <button type="button" className="min-h-11 font-bold underline" onClick={() => setCart(gone.reduce((all, u) => removeUnit(all, line.variantId, u.id), cart))}>Tirar</button></p>}
      {open && (
        <>
          <Loading of={list} what="as unidades" />
          {free && (
            <div role="group" aria-label={`Unidades livres de ${itemName(item)}`} className="flex flex-wrap gap-2 py-1">
              {list.data?.more && unlisted.map((u) => <button key={u.id} type="button" aria-pressed onClick={() => setCart(removeUnit(cart, line.variantId, u.id))} className={cx(chip, 'border-azul bg-azul-claro')}>✓ final {u.end}</button>)}
              {free.map((u) => {
                const on = line.units.some((c) => c.id === u.id)
                return <button key={u.id} type="button" aria-pressed={on} onClick={() => (on ? setCart(removeUnit(cart, line.variantId, u.id)) : apply(addUnit(cart, item, { id: u.id, end: u.identifierLastFour })))} className={cx(chip, on ? 'border-azul bg-azul-claro' : 'border-linha hover:border-borda')}>{on && '✓ '}final {u.identifierLastFour}</button>
              })}
              {!free.length && <p className="text-[14px] text-tinta-2">Nenhuma unidade livre.</p>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Checkout({ items, more, cart, setCart, terms, setTerms, apply, locked, lock, forgetScanned }: { items: Item[]; more: boolean; cart: Cart; setCart: (cart: Cart) => void; terms: Terms; setTerms: (terms: Terms) => void; apply: (change: Change) => void; locked: boolean; lock: (on: boolean) => void; forgetScanned: () => void }) {
  const navigate = useNavigate()
  const client = useQueryClient()
  const { sell } = useCommands()
  const once = useIntentKey('venda')
  const shift = useMyShift()
  const [dialog, setDialog] = useRouteDialog<'caixa' | 'cliente' | 'novo' | 'completar'>()
  const buyer = useCustomer(terms.customerId ?? undefined)
  const choose = (customerId: string | null) => { setTerms({ ...terms, customerId }); clear('customer') }
  const state = useFormErrors()
  const { form, errors, general, check, fail, clear } = state
  const { f, set, field } = useFields({ method: '', reference: '', received: '' }, state)
  const [confirmation, setConfirmation] = useState(unconfirmed)
  const [unsure, setUnsure] = useState(false)
  const [note, setNote] = useState('')
  const created = useRef('')
  const [done, setDone] = useState(false)
  const summary = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const node = summary.current
    if (!node) return
    const watch = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting), { rootMargin: '0px 0px -120px 0px' })
    watch.observe(node)
    return () => watch.disconnect()
  }, [])

  // Enquanto o vidro mostra o sucesso, o total fica parado no que foi cobrado.
  const [charged, setCharged] = useState<number | null>(null)
  const subtotal = totalCents(cart, items)
  const discount = discountCents(subtotal, terms.discount)
  const total = charged ?? subtotal - discount.cents
  const method = f.method as Method | ''
  const received = parseCents(f.received)
  const change = received === null ? null : changeCents(total, received)
  const closed = shift.data === null
  // Preço relido ou item a mais: o que foi confirmado já não é o que se cobra.
  const reviewed = done ? confirmation : reviewPayment(confirmation, total)
  if (reviewed !== confirmation) {
    setConfirmation(reviewed)
    set('method', '')
  }

  async function save() {
    setNote('')
    setUnsure(false)
    const problem = cartProblem(cart, items)
    if (problem) setNote(problem)
    check({
      cart: problem,
      customer: !terms.customerId ? 'Escolha o cliente para concluir.' : buyer.data?.complete === false && 'Complete o cadastro para concluir.',
      discount: discount.problem,
      method: !method && 'Toque na forma com que o cliente pagou.',
      reference: method && method !== 'CASH' && f.reference.trim() !== '' && referenceProblem(f.reference),
    })
    const body = saleBody(cart, items, method as Method, f.reference, terms)
    lock(true)
    const sale = await once((key) => sell(body, key))
    created.current = sale.id
    setCharged(sale.totalCents)
    setDone(true)
    // Só o armazenamento: a tela ainda mostra o carrinho até mudar.
    saveCart(sessionStorage, '', [])
    saveTerms(sessionStorage, '', noTerms)
  }

  function failed(error: unknown) {
    lock(false)
    const user = toUserError(error)
    const reread = () => { void client.invalidateQueries({ queryKey: ['itens'] }); void client.invalidateQueries({ queryKey: ['estoque'] }) }
    if (user.code === 'SALE_PRICE_CHANGED') {
      reread()
      forgetScanned()
      setConfirmation(unconfirmed)
      set('method', '')
      const now = (error as ApiError).details as { totalCents?: number } | undefined
      setNote(`O preço mudou. ${now?.totalCents ? `O novo total é ${formatCents(now.totalCents)}. ` : ''}Toque de novo na forma de pagamento e conclua.`)
    } else if (user.code === 'INSUFFICIENT_STOCK') {
      reread()
      const sku = /para (.+)\.$/.exec((error as ApiError).message)?.[1]
      const item = items.find((i) => i.sku === sku)
      setNote(`Não há quantidade livre suficiente${item ? ` de ${itemName(item)}` : ''}. Ajuste a venda.`)
    } else if (user.code === 'CUSTOMER_NOT_FOUND') {
      choose(null)
      setNote('Este cliente não está mais no cadastro. Escolha outro.')
    } else if (user.code === 'CUSTOMER_INCOMPLETE') {
      void client.invalidateQueries({ queryKey: ['clientes'] })
      setNote(user.message)
    } else if (user.code === 'NETWORK') {
      setUnsure(true)
      setNote('Sem resposta do servidor. A venda pode ter sido gravada: confira em Vendas. Repetir aqui é seguro e não duplica.')
    } else {
      if (user.code === 'UNIT_NOT_AVAILABLE') reread()
      if (user.code === 'CASH_SHIFT_REQUIRED') void client.invalidateQueries({ queryKey: ['caixa'] })
      if (user.code === 'PAYMENT_REFERENCE_IN_USE' || user.code === 'PAYMENT_REVERSED') check({ reference: user.message })
      else fail(error)
    }
  }

  return (
    <div ref={summary} className="min-w-0 scroll-mt-24">
    <form ref={form} noValidate onSubmit={(e) => e.preventDefault()}>
      <fieldset disabled={locked} className="grid min-w-0 gap-5">
        <Group title="Venda">
          <div data-campo="cart">
            {cart.length ? <ul>{cart.map((line) => <CartLine key={line.variantId} line={line} item={items.find((i) => i.id === line.variantId)} more={more} cart={cart} apply={apply} setCart={setCart} quiet={done || unsure} />)}</ul> : <p className="text-tinta-2">Nenhum produto ainda.</p>}
          </div>
          <CustomerLine id={terms.customerId} customer={buyer} points={pointsFor(total)} error={errors.customer} onPick={() => setDialog('cliente')} onComplete={() => setDialog('completar')} onDrop={() => choose(null)} />
          <DiscountField terms={terms} setTerms={(next) => { setTerms(next); clear('discount') }} error={errors.discount ?? discount.problem} />
          <dl className="tampo mt-4 pt-3">
            {discount.cents > 0 && charged === null && (
              <>
                <div className="flex justify-between gap-3 text-[15px]"><dt className="text-tinta-2">Produtos</dt><dd className="nums">{formatCents(subtotal)}</dd></div>
                <div className="mb-2 flex justify-between gap-3 text-[15px]"><dt className="text-tinta-2">Desconto</dt><dd className="nums">− {formatCents(discount.cents)}</dd></div>
              </>
            )}
            <div className="flex items-end justify-between gap-3"><dt className="text-tinta-2">Total</dt><dd className="nums font-titulo text-[36px] leading-none font-bold">{formatCents(total)}</dd></div>
          </dl>

          <fieldset data-campo="method" className="mt-5 min-w-0">
            <legend className="mb-1.5 text-sm font-medium">Como o cliente pagou</legend>
            <div className="grid grid-cols-2 gap-2.5">
              {methods.map((m) => {
                const Icon = methodIcon[m]
                return (
                  <label key={m} className={cx('relative flex min-h-14 items-center gap-2 rounded-[20px] border-2 px-3 text-[14px] leading-tight font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-azul-texto', method === m ? 'border-azul bg-azul-claro/60' : 'border-linha hover:border-borda')}>
                    <input type="radio" name="method" value={m} className="absolute size-px opacity-0" checked={method === m} onChange={() => { set('method', m); set('reference', ''); set('received', ''); setConfirmation(confirmPayment(total)) }} />
                    <Icon aria-hidden className="size-5 shrink-0" />{methodLabel[m]}
                  </label>
                )
              })}
            </div>
            {errors.method && <p className="mt-1.5 text-[13px] font-medium text-perigo">{errors.method}</p>}
          </fieldset>
          {method && method !== 'CASH' && <TextField className="mt-4" label="Código da operação" optional hint="Ajuda a achar o recebimento depois. Nunca o número do cartão." {...field('reference')} />}
          {method === 'CASH' && (
            <div className="mt-4">
              <MoneyField label="Valor recebido" optional hint="Só para calcular o troco." {...field('received')} />
              <p role="status" className={cx('nums mt-2 text-[18px] font-bold empty:hidden', change !== null && change < 0 && 'text-perigo')}>{change === null || !total ? null : change < 0 ? `Faltam ${formatCents(-change)}` : `Troco ${formatCents(change)}`}</p>
            </div>
          )}
          {confirmation.was !== null && <div className="mt-3" role="alert"><Notice>O total mudou de {formatCents(confirmation.was)} para {formatCents(total)}. Toque de novo na forma de pagamento.</Notice></div>}
        </Group>
      </fieldset>
      <div className="mt-4 space-y-4">
        {note && <Notice tone="perigo" action={unsure ? <ButtonLink to="/app/vendas?periodo=hoje">Conferir em Vendas</ButtonLink> : undefined}>{note}</Notice>}
        <FormError error={general} />
        {closed ? (
          <Notice action={<Button tone="tinta" onClick={() => setDialog('caixa')}>Abrir caixa</Button>}>Seu caixa está fechado. Abra para concluir a venda.</Notice>
        ) : (
          <>
            <Loading of={shift} what="o caixa" />
            {shift.data && <ConfirmAction slide sweep pendingLabel="Gravando" successLabel="Venda concluída" onRun={save} onError={failed} onFinished={() => void navigate(`/app/vendas/${created.current}`)}>Deslize para concluir</ConfirmAction>}
          </>
        )}
        <ButtonLink tone="texto" to="/app/vendas">Voltar</ButtonLink>
      </div>
      {cart.length > 0 && !seen && !done && (
        <div className="barra-acao fixed inset-x-0 bottom-0 z-20 flex justify-center bg-linear-to-t from-fundo via-fundo/90 to-transparent px-4 pt-8 pb-[calc(14px+env(safe-area-inset-bottom))] lg:hidden">
          <Button tone="tinta" size="lg" className="w-full max-w-[420px]" onClick={() => summary.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>{`Receber ${formatCents(total)}`}</Button>
        </div>
      )}
      <OpenShift open={dialog === 'caixa'} onClose={() => setDialog(null)} />
    </form>
    <CustomerPicker open={dialog === 'cliente'} onClose={() => setDialog(null)} onNew={() => setDialog('novo')} onPick={(customer) => { choose(customer.id); setDialog(customer.complete ? null : 'completar') }} />
    <CustomerDialog open={dialog === 'novo'} onClose={() => setDialog(null)} onSaved={choose} />
    <CustomerDialog key={buyer.data?.id} open={dialog === 'completar' && !!buyer.data} seen={buyer.data} onClose={() => setDialog(null)} onSaved={choose} />
    </div>
  )
}

/** De quem é a compra. Toda venda pede um cliente com o cadastro completo. */
function CustomerLine({ id, customer, points, error, onPick, onComplete, onDrop }: { id: string | null; customer: { data?: Customer; error: unknown }; points: number; error?: string; onPick: () => void; onComplete: () => void; onDrop: () => void }) {
  const gone = customer.error instanceof ApiError && customer.error.status !== 0
  if (!id) return <div data-campo="customer" className="tampo mt-3 pt-3"><Button icon={<UserRound aria-hidden />} onClick={onPick}>Escolher cliente</Button>{error ? <FieldError>{error}</FieldError> : <p className="mt-1.5 text-[13px] text-tinta-2">Obrigatório. Gera 1 ponto a cada R$ 10,00.</p>}</div>
  const incomplete = customer.data?.complete === false
  return (
    <div className="tampo mt-3 pt-3">
    <div className="flex items-center gap-3">
      <UserRound aria-hidden className="size-5 shrink-0 text-tinta-2" />
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-tight wrap-anywhere">{customer.data?.name ?? (gone ? 'Cliente fora do cadastro' : 'Cliente')}</p>
        {customer.data && <p className="nums text-[13px] text-tinta-2">{points > 0 ? `Ganha ${pointsText(points)}` : 'Abaixo de R$ 10,00 não gera ponto'}</p>}
      </div>
      <button type="button" onClick={onPick} className="min-h-11 rounded-full px-2 text-[14px] font-semibold text-azul-texto underline underline-offset-3">Trocar</button>
      <button type="button" aria-label="Tirar o cliente da venda" onClick={onDrop} className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-tinta-2 hover:bg-sulco hover:text-perigo"><Trash2 aria-hidden className="size-[18px]" /></button>
    </div>
    {incomplete && <div data-campo="customer" className="mt-2"><Button tone="tinta" onClick={onComplete}>Completar cadastro</Button>{error ? <FieldError>{error}</FieldError> : <p className="mt-1.5 text-[13px] text-tinta-2">Faltam dados. Telefone, e-mail e CPF são obrigatórios.</p>}</div>}
    </div>
  )
}

function DiscountField({ terms, setTerms, error }: { terms: Terms; setTerms: (terms: Terms) => void; error?: string }) {
  const { unit, text } = terms.discount
  const change = (value: string) => setTerms({ ...terms, discount: { unit, text: value } })
  return (
    <div className="mt-4 flex items-start gap-2.5">
      {unit === 'percent'
        ? <TextField className="min-w-0 flex-1" name="discount" label="Desconto em %" optional inputMode="decimal" maxLength={5} value={text} error={error} onChange={(e) => change(e.target.value)} />
        : <MoneyField className="min-w-0 flex-1" name="discount" label="Desconto em reais" optional value={text} error={error} onChange={(e) => change(e.target.value)} />}
      <div role="group" aria-label="Tipo de desconto" className="mt-[27px] flex shrink-0 rounded-full bg-sulco/60 p-1">
        {([['percent', '%', 'Desconto por %'], ['value', 'R$', 'Desconto por R$']] as const).map(([value, label, name]) => (
          <button key={value} type="button" aria-pressed={unit === value} aria-label={name} onClick={() => unit !== value && setTerms({ ...terms, discount: { ...noDiscount, unit: value } })} className={cx('min-h-11 min-w-11 rounded-full px-3 text-[15px] font-semibold', unit === value ? 'bg-superficie shadow-[0_1px_3px_rgb(20_33_58/0.18)]' : 'text-tinta-2')}>{label}</button>
        ))}
      </div>
    </div>
  )
}
