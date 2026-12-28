import type { InventoryRow, Sale } from '../src/api/types'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test as base, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from '@playwright/test'

export type Papel = 'proprietario' | 'socio'
const titles: Record<Papel, string> = { proprietario: 'Proprietário', socio: 'Sócio' }
const folder = process.env.ORLA_DADOS ?? ''

export function access(papel: Papel) {
  const block = readFileSync(path.join(folder, 'acessos.txt'), 'utf8').split(/^\[/m).find((b) => b.startsWith(titles[papel])) ?? ''
  const read = (name: string) => block.match(new RegExp(`^${name}: (.+)$`, 'm'))?.[1]?.trim() ?? ''
  return { email: read('E-mail'), password: read('Senha') }
}

export const ready = async (page: Page): Promise<void> => {
  await expect(page.locator('#abertura')).toHaveCount(0, { timeout: 25_000 })
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
}
export async function enter(page: Page, papel: Papel): Promise<void> {
  const { email, password } = access(papel)
  await enterWith(page, email, password)
}
export async function enterWith(page: Page, email: string, password: string): Promise<void> {
  if (new URL(page.url(), 'http://x').pathname !== '/entrar') await page.goto('/entrar')
  await ready(page)
  await page.getByLabel('E-mail').fill(email)
  await page.getByLabel('Senha', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await page.waitForURL('**/app/**', { timeout: 20_000 })
  await ready(page)
}

/** O servidor aceita 200 chamadas por minuto por rede. Os testes são mais rápidos que gente: esperam a janela esvaziar. */
const calls: number[] = []
async function pace(): Promise<void> {
  const since = Date.now() - 60_000
  while (calls[0] < since) calls.shift()
  if (calls.length > 90) await new Promise((done) => setTimeout(done, calls[calls.length - 90] - since))
}

/** Falha se a página pedir algo de fora, receber recusa por papel ou registrar erro que não foi provocado. */
function watch(context: BrowserContext, origin: string, problems: string[]) {
  context.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(origin)) problems.push(`pedido externo: ${r.url()}`) })
  context.on('request', (r) => { if (r.url().includes('/api/')) calls.push(Date.now()) })
  context.on('response', (r) => { if (r.status() === 403 || r.status() === 429 || r.status() >= 500) problems.push(`${r.status()}: ${r.request().method()} ${r.url()}`) })
  context.on('weberror', (e) => void problems.push(`exceção: ${e.error().message}`))
}

/** Último token usado por cada página, para conferir na API o que ficou gravado. */
const tokens = new Map<Page, string>()
export const authorization = (page: Page): string => tokens.get(page) ?? ''
interface Staff { as: (papel: Papel) => Promise<Page> }
/** Uma sessão por pessoa, reaproveitada entre os testes: o servidor aceita cinco entradas por e-mail a cada 15 minutos. */
export const test = base.extend<{ problems: string[]; as: Staff['as'] }, { staff: { page: (papel: Papel, options: BrowserContextOptions) => Promise<Page>; log: string[] } }>({
  staff: [
    async ({ browser }, use, info) => {
      const open = new Map<Papel, { context: BrowserContext; page: Page }>()
      const log: string[] = []
      const file = (papel: Papel) => path.join(folder, `sessao-e2e-${info.project.name}-${papel}.json`)
      await use({
        log,
        page: async (papel, options) => {
          const known = open.get(papel)
          if (known) return known.page
          const context = await (browser as Browser).newContext({ ...options, storageState: existsSync(file(papel)) ? file(papel) : undefined })
          watch(context, options.baseURL ?? '', log)
          const page = await context.newPage()
          open.set(papel, { context, page })
          page.on('request', (r) => { const auth = r.headers().authorization; if (auth) tokens.set(page, auth) })
          await page.goto('/app/loja')
          await ready(page)
          if (new URL(page.url()).pathname === '/entrar') await enter(page, papel)
          return page
        },
      })
      for (const [papel, { context }] of open) { writeFileSync(file(papel), JSON.stringify(await context.storageState())); await context.close() }
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  problems: [async ({ staff }, use) => {
    await pace()
    staff.log.length = 0
    await use(staff.log)
    expect(staff.log).toEqual([])
  }, { auto: true }],
  as: async ({ staff, contextOptions, baseURL, viewport, locale, timezoneId, userAgent, deviceScaleFactor, isMobile, hasTouch }, provide, info) => {
    const pages: Page[] = []
    await provide(async (papel) => {
      const page = await staff.page(papel, { ...contextOptions, baseURL, viewport, locale, timezoneId, userAgent, deviceScaleFactor, isMobile, hasTouch })
      if (viewport) await page.setViewportSize(viewport)
      pages.push(page)
      return page
    })
    for (const page of pages) {
      if (info.status !== info.expectedStatus) await page.screenshot({ path: info.outputPath('tela.png') }).catch(() => undefined)
      // A página segue aberta: abrir outra gastaria uma renovação de sessão.
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    }
  },
})
export { expect }

export const main = (page: Page) => page.locator('#conteudo')
export const dialog = (page: Page) => page.getByRole('dialog')
/** Troca de tela sem recarregar: cada recarga gasta uma renovação de sessão. */
export async function go(page: Page, route: string): Promise<void> {
  // Um painel aberto pelo teste anterior fecha antes de trocar de tela.
  if (await dialog(page).count()) await page.keyboard.press('Escape')
  await page.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate', { state: {} })) }, route)
  await ready(page)
}
/** Deslizar para confirmar, pelo teclado. */
export const slide = (scope: Page | Locator, name: string | RegExp) => scope.getByRole('slider', { name }).press('End')
/** Confirma no painel e espera o efeito terminar e o painel fechar. */
export async function confirm(page: Page, name: string | RegExp): Promise<void> {
  const slider = dialog(page).getByRole('slider', { name })
  await expect(slider.or(dialog(page).getByRole('button', { name })).first()).toBeVisible()
  if (await slider.count()) await slide(dialog(page), name)
  else await dialog(page).getByRole('button', { name }).click()
  await expect(dialog(page)).toBeHidden({ timeout: 15_000 })
}
/** O servidor grava, mas a resposta se perde no caminho. */
export async function loseReply(page: Page, url: string): Promise<void> {
  await page.route(url, async (route) => { if (route.request().method() === 'GET') return route.fallback(); await route.fetch(); await route.abort('connectionreset') }, { times: 1 })
}
/** Lê a API com a sessão da própria tela, para conferir o que ficou gravado. */
export async function api<T>(page: Page, route: string): Promise<T> {
  const reply = await page.request.get(`/api/v1${route}`, { headers: { authorization: tokens.get(page) ?? '' } })
  expect(reply.ok(), `${route}: ${reply.status()}`).toBe(true)
  return ((await reply.json()) as { data: T }).data
}
export const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

export const stock = async (page: Page, sku: string): Promise<InventoryRow> => {
  const row = (await api<InventoryRow[]>(page, `/admin/inventory?search=${sku}`)).find((v) => v.sku === sku)
  if (!row) throw new Error(`${sku} não está no exemplo`)
  return row
}
export const sales = (page: Page) => api<Sale[]>(page, '/store/sales?limit=50')
export const ends = /\/app\/vendas\/[0-9a-f-]{36}$/

/** O próprio caixa aberto: vender e devolver dependem dele. */
export async function openShift(page: Page): Promise<void> {
  await go(page, '/app/caixa')
  const open = main(page).getByRole('button', { name: 'Abrir caixa' })
  await expect(open.or(main(page).getByRole('button', { name: 'Fechar caixa' })).first()).toBeVisible()
  if (!(await open.isVisible())) return
  await open.click()
  await dialog(page).getByLabel('Dinheiro na gaveta').fill('300,00')
  await confirm(page, 'Abrir caixa')
  await expect(main(page).getByRole('button', { name: 'Fechar caixa' })).toBeVisible()
}
/** CPF inventado, com os dígitos de controle certos. */
export function cpf(): string {
  let digits = String(Math.floor(Math.random() * 9e8) + 1e8)
  for (const from of [10, 11]) {
    const rest = [...digits].reduce((n, d, i) => n + Number(d) * (from - i), 0) % 11
    digits += rest < 2 ? 0 : 11 - rest
  }
  return digits.replace(/(...)(...)(...)(..)/, '$1.$2.$3-$4')
}
export async function pickCustomer(page: Page, name: string): Promise<void> {
  await main(page).getByRole('button', { name: 'Escolher cliente' }).click()
  await dialog(page).getByLabel('Buscar cliente').fill(name)
  await dialog(page).getByRole('button', { name: new RegExp(name, 'i') }).click()
  await expect(dialog(page)).toBeHidden()
}
/** Monta a venda. Toda venda pede cliente: `null` deixa sem, para o teste que escolhe ou recusa. */
export async function cart(page: Page, sku: string, quantity: number, customer: string | null = 'Davi'): Promise<InventoryRow> {
  const row = await stock(page, sku)
  await go(page, '/app/loja')
  await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('orla-mobile-carrinho') || k.startsWith('orla-mobile-chave')).forEach((k) => sessionStorage.removeItem(k)))
  await go(page, `/app/vendas/nova?produto=${row.id}`)
  for (let n = 1; n < quantity; n++) await main(page).getByRole('button', { name: /^(Mais|Aumentar|Adicionar mais)/ }).first().click()
  if (customer) await pickCustomer(page, customer)
  return row
}
