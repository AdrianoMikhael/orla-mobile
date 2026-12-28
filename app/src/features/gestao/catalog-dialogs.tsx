import { useState } from 'react'
import { ApiError } from '@/api/client'
import { useCommands } from '@/api/commands'
import { readContact, useCategories, useSuppliers } from '@/api/queries'
import type { Category, Contact, Product, Supplier } from '@/api/types'
import { Loading } from '@/app/Fallbacks'
import { FormError } from '@/components/ui/Bits'
import { Button } from '@/components/ui/Button'
import { DialogForm } from '@/components/ui/DialogForm'
import { CheckField, MoneyField, NumberField, SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { slugOf } from '@/domain/labels'
import { parseCents } from '@/domain/money'
import { useFields, wholeNumber } from '@/lib/fields'
import { useFormErrors } from '@/lib/form'
import { plain } from '@/lib/filters'
import { toUserError, type UserError } from '@/lib/user-error'
import { contactOf, isEmail, isPhone, sameContact } from './checks'

export type CatalogTarget =
  | { key: 'categoria'; item?: Category } | { key: 'fornecedor'; item?: Supplier }
  | { key: 'produto'; item: Product } | { key: 'variacao'; item: Product }

const title = (t: CatalogTarget) => ({
  categoria: t.item ? 'Editar categoria' : 'Nova categoria', fornecedor: t.item ? 'Editar fornecedor' : 'Novo fornecedor', produto: 'Editar produto', variacao: 'Criar variação',
})[t.key]

export const CatalogDialog = ({ target, onClose }: { target: CatalogTarget | null; onClose: () => void }) => (
  <Modal open={!!target} onClose={onClose} title={target ? title(target) : ''} description={target?.key === 'produto' || target?.key === 'variacao' ? target.item.name : undefined}>
    {target?.key === 'categoria' && <CategoryForm seen={target.item} />}
    {target?.key === 'fornecedor' && <SupplierForm seen={target.item} />}
    {target?.key === 'produto' && <ProductForm seen={target.item} />}
    {target?.key === 'variacao' && <VariantForm product={target.item} />}
  </Modal>
)

const taken = (error: unknown) => error instanceof ApiError && error.code === 'CONFLICT'
const creating = { label: 'Criar', pendingLabel: 'Criando', successLabel: 'Criado' }
const saving = { label: 'Salvar', pendingLabel: 'Salvando', successLabel: 'Salvo' }

function CategoryForm({ seen }: { seen?: Category }) {
  const { createCategory, updateCategory } = useCommands()
  const categories = useCategories()
  const state = useFormErrors()
  const { f, field } = useFields({ name: seen?.name ?? '' }, state)
  const [active, setActive] = useState(seen?.active ?? true)

  async function save() {
    const name = f.name.trim()
    const same = categories.data?.data.some((c) => c.id !== seen?.id && plain(c.name) === plain(name))
    state.check({ name: name.length < 2 || slugOf(name).length < 2 ? 'Use pelo menos 2 letras.' : same && 'Já existe uma categoria com este nome.' })
    try {
      if (seen) await updateCategory(seen.id, { ...(name !== seen.name && { name }), ...(active !== seen.active && { active }) })
      else await createCategory({ name, slug: slugOf(name) })
    } catch (error) {
      if (taken(error)) state.check({ name: 'Já existe uma categoria com este nome.' })
      throw error
    }
  }

  return (
    <DialogForm state={state} save={save} action={seen ? saving : creating} notice={[seen ? 'Categoria salva' : 'Categoria criada', f.name.trim()]}>
      <TextField label="Nome" maxLength={120} {...field('name')} />
      {seen && <CheckField label="Ativa" hint="Desmarcada, os produtos dela saem da venda." checked={active} onValue={setActive} />}
    </DialogForm>
  )
}

function SupplierForm({ seen }: { seen?: Supplier }) {
  const { createSupplier, updateSupplier } = useCommands()
  const suppliers = useSuppliers()
  const state = useFormErrors()
  const { f, field, set } = useFields({ name: seen?.name ?? '', email: '', phone: '' }, state)
  const [active, setActive] = useState(seen?.active ?? true)
  // Ler o contato fica registrado: só quando pedido.
  const [contact, setContact] = useState<Contact | null>(seen ? null : {})
  const [reading, setReading] = useState(false)
  const [failed, setFailed] = useState<UserError | null>(null)

  async function open(id: string) {
    setReading(true)
    setFailed(null)
    try {
      const found = await readContact(id)
      set('email', found.email ?? '')
      set('phone', found.phone ?? '')
      setContact(found)
    } catch (error) {
      setFailed(toUserError(error))
    }
    setReading(false)
  }

  async function save() {
    const name = f.name.trim()
    const same = suppliers.data?.data.some((s) => s.id !== seen?.id && plain(s.name) === plain(name))
    state.check({
      name: name.length < 2 ? 'Informe o nome.' : same && 'Já existe um fornecedor com este nome.',
      email: !!f.email.trim() && !isEmail(f.email) && 'Informe um e-mail válido.',
      phone: !!f.phone.trim() && !isPhone(f.phone) && 'Use de 8 a 30 números, com DDD.',
    })
    try {
      if (!seen) await createSupplier({ name, contact: contactOf(f.email, f.phone) })
      else await updateSupplier(seen.id, {
        ...(name !== seen.name && { name }),
        ...(active !== seen.active && { active }),
        ...(contact && !sameContact(contact, f.email, f.phone) && { contact: contactOf(f.email, f.phone) }),
      })
    } catch (error) {
      if (taken(error)) state.check({ name: 'Já existe um fornecedor com este nome.' })
      throw error
    }
  }

  return (
    <DialogForm state={state} save={save} action={seen ? saving : creating} notice={[seen ? 'Fornecedor salvo' : 'Fornecedor criado', f.name.trim()]}>
      <TextField label="Nome" maxLength={180} {...field('name')} />
      {contact
        ? <>
          <TextField label="E-mail" type="email" optional maxLength={320} {...field('email')} />
          <TextField label="Telefone" type="tel" optional maxLength={30} {...field('phone')} />
        </>
        : seen && <div className="space-y-2">
          <Button disabled={reading} onClick={() => void open(seen.id)}>{reading ? 'Abrindo contato' : 'Ver e mudar contato'}</Button>
          <p className="text-[13px] text-tinta-2">A consulta fica na auditoria.</p>
          <FormError error={failed} />
        </div>}
      {seen && <CheckField label="Ativo" hint="Desmarcado, não entra em compra nova." checked={active} onValue={setActive} />}
    </DialogForm>
  )
}

function ProductForm({ seen }: { seen: Product }) {
  const { updateProduct } = useCommands()
  const categories = useCategories()
  const state = useFormErrors()
  const { f, field, pick } = useFields({ name: seen.name, brand: seen.brand, categoryId: seen.categoryId, description: seen.description ?? '' }, state)
  const [active, setActive] = useState(seen.active)

  async function save() {
    const name = f.name.trim()
    const brand = f.brand.trim()
    const description = f.description.trim()
    state.check({ name: name.length < 2 && 'Informe o nome do produto.', brand: brand.length < 2 && 'Informe a marca.' })
    try {
      // Só o que mudou vai ao servidor, para não desfazer o que outra pessoa gravou.
      await updateProduct(seen.id, {
        ...(name !== seen.name && { name }),
        ...(brand !== seen.brand && { brand }),
        ...(f.categoryId !== seen.categoryId && { categoryId: f.categoryId }),
        ...(description !== (seen.description ?? '') && { description: description || null }),
        ...(active !== seen.active && { active }),
      })
    } catch (error) {
      if (taken(error)) state.check({ name: 'Já existe um produto com este nome.' })
      throw error
    }
  }

  return (
    <DialogForm state={state} save={save} action={saving} notice={['Produto salvo', f.name.trim()]}>
      <Loading of={categories} what="as categorias" />
      <TextField label="Nome do produto" maxLength={180} {...field('name')} />
      <TextField label="Marca" maxLength={120} {...field('brand')} />
      <SelectField label="Categoria" {...pick('categoryId')} options={categories.data?.data.filter((c) => c.active || c.id === seen.categoryId).map((c) => ({ value: c.id, label: c.name })) ?? []} />
      <TextAreaField label="Descrição" optional maxLength={2000} {...field('description')} />
      <CheckField label="Ativo" hint="Desmarcado, não aparece na venda." checked={active} onValue={setActive} />
    </DialogForm>
  )
}

function VariantForm({ product }: { product: Product }) {
  const { createVariant } = useCommands()
  const state = useFormErrors()
  const { f, field, pick } = useFields({ name: '', sku: '', priceCents: '', costCents: '', minStock: '1', tracking: 'QUANTITY', identifierKind: 'IMEI' }, state)

  async function save() {
    const price = parseCents(f.priceCents)
    const cost = parseCents(f.costCents)
    const min = wholeNumber(f.minStock)
    const amount = (cents: number | null) => (cents === null ? 'Informe o valor. Pode ser 0,00.' : cents > 100_000_000 && 'O máximo é R$ 1.000.000,00.')
    state.check({
      name: f.name.trim().length < 2 && 'Informe a variação, como cor e memória.',
      sku: f.sku.trim().length < 2 && 'Informe o código, com 2 letras ou mais.',
      priceCents: amount(price),
      costCents: amount(cost),
      minStock: Number.isNaN(min) && 'Use um número inteiro, zero ou mais.',
    })
    const base = { name: f.name.trim(), sku: f.sku.trim(), priceCents: price ?? 0, costCents: cost ?? 0, minStock: min }
    try {
      await createVariant(product.id, f.tracking === 'SERIALIZED' ? { ...base, tracking: 'SERIALIZED', identifierKind: f.identifierKind === 'SERIAL' ? 'SERIAL' : 'IMEI' } : { ...base, tracking: 'QUANTITY' })
    } catch (error) {
      if (taken(error)) state.check({ sku: 'Este código já está em uso.' })
      throw error
    }
  }

  return (
    <DialogForm state={state} save={save} action={{ ...creating, label: 'Criar variação' }} notice={['Variação criada', 'Para pôr unidades, use Ajustar no Estoque.']}>
      <TextField label="Variação" hint="Cor, memória ou tamanho." maxLength={180} {...field('name')} />
      <TextField label="Código (SKU)" maxLength={80} autoCapitalize="characters" {...field('sku')} />
      <div className="grid items-start gap-x-3 gap-y-5 sm:grid-cols-2">
        <MoneyField label="Preço de venda" {...field('priceCents')} />
        <MoneyField label="Custo" {...field('costCents')} />
        <NumberField label="Estoque mínimo" digits={4} {...field('minStock')} />
        <SelectField label="Controle" {...pick('tracking')} options={[{ value: 'QUANTITY', label: 'Por quantidade' }, { value: 'SERIALIZED', label: 'Por unidade, com código' }]} />
        {f.tracking === 'SERIALIZED' && <SelectField label="Código de cada unidade" {...pick('identifierKind')} options={[{ value: 'IMEI', label: 'IMEI' }, { value: 'SERIAL', label: 'Número de série' }]} />}
      </div>
    </DialogForm>
  )
}
