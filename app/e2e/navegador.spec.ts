import axeCore from 'axe-core'
import { api, dialog, enter, expect, go, main, ready, test, wide, type Papel } from './apoio'
import type { Page } from '@playwright/test'

/** As telas divididas entre as duas pessoas, para nenhum teste passar do limite de chamadas. */
const routes: Record<Papel, string[]> = {
  socio: ['/app/loja', '/app/estoque', '/app/compras', '/app/vendas', '/app/vendas/nova', '/app/clientes', '/app/pos-venda', '/app/caixa', '/app/senha', '/app/gestao', '/app/estoque/movimentos', '/app/calendario', '/app/calendario?ver=estoque', '/app/gestao?aba=notas'],
  proprietario: ['/app/loja', '/app/caixa', '/app/gestao', '/app/gestao?aba=financeiro', '/app/gestao?aba=catalogo', '/app/gestao?aba=equipe', '/app/gestao?aba=auditoria'],
}
const settled = (page: Page) => page.waitForLoadState('networkidle').catch(() => undefined)
async function axe(page: Page, name: string) {
  await settled(page)
  await page.waitForTimeout(400)
  await page.evaluate(axeCore.source)
  const found = await page.evaluate(async () => {
    const { axe: tool } = window as unknown as { axe: { run: (o: unknown) => Promise<{ violations: { id: string; nodes: { html: string; failureSummary: string }[] }[] }> } }
    const { violations } = await tool.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })
    return violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => `${n.html.slice(0, 200)} ${n.failureSummary}`).join(' | ')}`)
  })
  expect.soft(found, name).toEqual([])
}
/** Primeiro detalhe de cada lista. */
async function details(page: Page): Promise<string[]> {
  const found: string[] = []
  for (const area of ['estoque', 'vendas', 'clientes', 'pos-venda', 'compras']) {
    await go(page, `/app/${area}`)
    await settled(page)
    const link = main(page).locator(`a[href^="/app/${area}/"]:not([href*="nova"]):not([href$="movimentos"])`).first()
    if (await link.count()) found.push((await link.getAttribute('href')) ?? '')
  }
  return found
}

for (const papel of ['socio', 'proprietario'] as const) {
  test(`axe e largura: telas de ${papel}`, async ({ as }) => {
    test.setTimeout(120_000)
    const page = await as(papel)
    await go(page, '/app/loja')
    const all = [...routes[papel], ...(papel === 'socio' ? await details(page) : [])]
    // Depois do teste da nota há uma para conferir.
    if (papel === 'proprietario') for (const { id } of (await api<{ id: string }[]>(page, '/store/invoices?limit=1'))) all.push(`/app/vendas/notas/${id}`)
    for (const route of all) {
      await go(page, route)
      await axe(page, route)
      expect.soft(await wide(page), `${route}: rolagem horizontal`).toBeLessThanOrEqual(0)
    }
  })
}

test('sem rolagem horizontal em 360, 768, 1024 e 1280, com o topo inteiro na tela', async ({ as, isMobile }) => {
  test.skip(isMobile, 'as larguras são definidas aqui')
  test.setTimeout(120_000)
  const page = await as('socio')
  await go(page, '/app/loja')
  const all = [...routes.socio, ...(await details(page))]
  for (const width of [360, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    const right = async () => { const box = await page.getByRole('button', { name: /^Sua conta/ }).boundingBox(); return box ? box.x + box.width : Infinity }
    await expect.poll(right, { message: `conta em ${width}` }).toBeLessThanOrEqual(width)
    for (const route of all) {
      await go(page, route)
      await settled(page)
      expect.soft(await wide(page), `${route} em ${width}`).toBeLessThanOrEqual(0)
    }
  }
})

test('busca e menu da conta: nada correndo nem cortado, nome inteiro e texto claro', async ({ as, isMobile }) => {
  test.skip(isMobile, 'as larguras são definidas aqui')
  const page = await as('socio')
  for (const width of [390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    for (const route of ['/app/estoque', '/app/vendas']) {
      await go(page, route)
      const account = page.getByRole('button', { name: /^Sua conta/ })
      await account.click()
      const menu = page.locator('[data-glass-popup]')
      await expect(menu).toBeVisible()
      await expect(menu).toHaveCSS('color', 'rgb(255, 255, 255)')
      await expect(account.getByText('Rafael')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
      const field = page.getByRole('combobox', { name: 'Buscar produto, venda ou cliente' })
      if (width < 1360) await page.getByRole('button', { name: 'Buscar', exact: true }).click()
      await expect(field).toHaveAttribute('placeholder', 'Buscar')
      await expect(page.locator('[data-busca] [data-glass-marquee]')).toHaveCount(0)
      await field.fill('iph')
      const found = page.locator('[data-busca] [role=option]')
      await expect(found.first()).toBeVisible()
      expect(await found.locator('span.block').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent)), `${route} em ${width}`).toEqual([])
      await field.fill('')
      if (width < 1360) await page.getByRole('button', { name: 'Fechar' }).click()
    }
  }
})

test('axe e largura: entrar, criar conta e recuperar a senha', async ({ browser, contextOptions, baseURL, viewport }) => {
  const context = await browser.newContext({ ...contextOptions, baseURL, viewport })
  const page = await context.newPage()
  for (const route of ['/entrar', '/criar-conta', '/esqueci', '/redefinir']) {
    await page.goto('about:blank')
    await page.goto(route)
    await ready(page)
    await axe(page, route)
    expect.soft(await wide(page), `${route}: rolagem horizontal`).toBeLessThanOrEqual(0)
  }
  await context.close()
})

test('endereços que não existem explicam e levam de volta', async ({ as }) => {
  const page = await as('socio')
  for (const route of ['/app/xis', '/app/vendas/11111111-1111-4111-8111-111111111111', '/app/pos-venda/nada', '/app/compras/11111111-1111-4111-8111-111111111111', '/app/estoque/nada', '/app/clientes/11111111-1111-4111-8111-111111111111', '/app/clientes/nada']) {
    await go(page, route)
    await expect(page.getByRole('link', { name: /Ir para|Ver|Voltar/ }).first(), route).toBeVisible()
  }
})

test('teclado: busca, atalhos da fila e Escape devolvendo o foco', async ({ as, isMobile }) => {
  test.skip(isMobile, 'atalhos de teclado físico')
  const page = await as('socio')
  await go(page, '/app/loja')
  const links = main(page).locator('[data-link]')
  await expect(links.nth(1)).toBeVisible()
  await links.first().focus()
  await page.keyboard.press('j')
  await expect(links.nth(1)).toBeFocused()
  await page.keyboard.press('k')
  await expect(links.first()).toBeFocused()
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('combobox', { name: /Buscar/ })).toBeFocused()
  await page.keyboard.type('ambar')
  await expect(page.getByRole('option', { name: /Noite de Âmbar/ }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Noite de Âmbar')
  const open = main(page).getByRole('button', { name: 'Contar' })
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
})

test('servidor fora do ar: a abertura explica e tenta de novo', async ({ browser, contextOptions, baseURL }) => {
  const context = await browser.newContext({ ...contextOptions, baseURL })
  const page = await context.newPage()
  await page.route('**/api/v1/**', (route) => route.abort('connectionrefused'))
  await page.goto('/app/estoque')
  const splash = page.locator('#abertura')
  await expect(splash.getByRole('button', { name: /Tentar/ })).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('#root')).toHaveAttribute('inert', '')
  await page.unroute('**/api/v1/**')
  await splash.getByRole('button', { name: /Tentar/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible()
  await context.close()
})

test('sair sem resposta do servidor não reabre a conta', async ({ browser, baseURL, isMobile }) => {
  test.skip(isMobile, 'uma vez basta: gasta entradas')
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  await enter(page, 'socio')
  await page.route('**/auth/logout', (route) => route.abort('connectionreset'))
  await page.getByRole('button', { name: /Rafael/ }).click()
  await page.getByRole('button', { name: 'Sair' }).click()
  await expect(page.getByText('O servidor não confirmou a saída')).toBeVisible()
  await page.reload()
  await ready(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible()
  await page.unroute('**/auth/logout')
  await page.reload()
  await ready(page)
  await expect(page.getByText('O servidor não confirmou a saída')).toHaveCount(0)
  await page.goto('/app/loja')
  await ready(page)
  await expect(page).toHaveURL(/\/entrar/)
  await context.close()
})

test('sair em uma aba vale em todas, e a outra abre com quem entrou depois', async ({ browser, baseURL, isMobile }) => {
  test.skip(isMobile, 'uma vez basta: gasta entradas')
  const context = await browser.newContext({ baseURL })
  const first = await context.newPage()
  await enter(first, 'proprietario')
  await expect(first.getByRole('button', { name: /Marina/ })).toBeVisible()
  const second = await context.newPage()
  await second.goto('/app/loja')
  await ready(second)
  await second.getByRole('button', { name: /Marina/ }).click()
  await second.getByRole('button', { name: 'Sair' }).click()
  await expect(second.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible()
  await expect(first.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible()
  await expect(first.getByText('A saída foi feita em outra aba.')).toBeVisible()
  await enter(second, 'socio')
  await first.reload()
  await expect(first.getByRole('button', { name: /Rafael/ })).toBeVisible({ timeout: 20_000 })
  await expect(first.getByRole('button', { name: /Marina/ })).toHaveCount(0)
  await context.close()
})
