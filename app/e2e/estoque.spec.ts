import type { Category, Product } from '../src/api/types'
import type { Page } from '@playwright/test'
import { api, authorization, confirm, dialog, expect, go, main, stock, test } from './apoio'

const categories = (page: Page) => api<Category[]>(page, '/store/catalog/categories?limit=50')
const setActive = async (page: Page, id: string, active: boolean) => {
  const reply = await page.request.patch(`/api/v1/store/catalog/categories/${id}`, { headers: { authorization: authorization(page) }, data: { active } })
  expect(reply.ok(), `categoria: ${reply.status()}`).toBe(true)
}
async function fillProduct(page: Page, name: string, sku: string) {
  await dialog(page).getByLabel('Nome do produto').fill(name)
  await dialog(page).getByLabel('Marca').fill('Marca de teste')
  await dialog(page).getByLabel('Variação').fill('Preto')
  await dialog(page).getByLabel('Código (SKU)').fill(sku)
  await dialog(page).getByLabel('Preço de venda').fill('10,00')
  await dialog(page).getByLabel('Custo').fill('5,00')
}
const openNew = async (page: Page) => {
  await go(page, '/app/estoque')
  await page.getByRole('button', { name: 'Novo produto' }).first().click()
  await expect(dialog(page).getByLabel('Nome do produto')).toBeVisible()
}
const create = (page: Page) => dialog(page).getByRole('button', { name: 'Criar produto' }).first().click()

test('loja sem categoria: o primeiro produto cria a dele e recebe unidades', async ({ as }) => {
  const page = await as('socio')
  const mark = String(Date.now()).slice(-8)
  const before = (await categories(page)).filter((c) => c.active)
  try {
    for (const c of before) await setActive(page, c.id, false)
    await page.reload()
    await openNew(page)
    await fillProduct(page, `Primeiro ${mark}`, `PRI-${mark}`)
    await create(page)
    await expect(dialog(page).getByText('Informe a categoria, com 2 letras ou mais.')).toBeVisible()
    await dialog(page).getByLabel('Categoria').fill(`Novidades ${mark}`)
    await create(page)
    await page.waitForURL(/\/app\/estoque\/[0-9a-f-]{36}/, { timeout: 15_000 })
    const made = (await categories(page)).filter((c) => c.active)
    expect(made.map((c) => c.name)).toEqual([`Novidades ${mark}`])

    await main(page).getByRole('button', { name: 'Ajustar' }).first().click()
    await dialog(page).getByLabel('Quantidade').fill('3')
    await dialog(page).getByLabel('Motivo').fill('Estoque inicial')
    await confirm(page, 'Registrar entrada')
    expect((await stock(page, `PRI-${mark}`)).onHandQuantity).toBe(3)
  } finally {
    for (const c of before) await setActive(page, c.id, true)
  }
})

test('com categorias: dá para criar outra ali mesmo, e repetir após falha não duplica', async ({ as, problems }) => {
  const page = await as('socio')
  const mark = String(Date.now()).slice(-8)
  await page.reload()
  await openNew(page)
  await fillProduct(page, `Segundo ${mark}`, `SEG-${mark}`)
  await create(page)
  await expect(dialog(page).getByText('Escolha a categoria.', { exact: true })).toBeVisible()
  await dialog(page).getByRole('combobox', { name: /Categoria/ }).click()
  await page.getByRole('option', { name: 'Criar nova categoria' }).click()
  await dialog(page).getByLabel('Nome da nova categoria').fill(`Capas ${mark}`)
  await page.route('**/api/v1/store/catalog/products', (route) => (route.request().method() === 'POST' ? route.abort('connectionreset') : route.fallback()), { times: 1 })
  await create(page)
  await expect(dialog(page).getByText(/não respondeu/).first()).toBeVisible()
  problems.length = 0
  await dialog(page).getByRole('button', { name: /Criar produto|Tentar de novo/ }).first().click()
  await page.waitForURL(/\/app\/estoque\/[0-9a-f-]{36}/, { timeout: 15_000 })
  const made = (await categories(page)).filter((c) => c.name === `Capas ${mark}`)
  expect(made).toHaveLength(1)
  const [product] = await api<Product[]>(page, `/store/catalog/products?search=Segundo%20${mark}`)
  expect(product.categoryId).toBe(made[0].id)
})
