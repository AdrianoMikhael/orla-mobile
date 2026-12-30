import { access, enterWith, expect, go, main, ready, test } from './apoio'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'

/** O e-mail é simulado: o servidor local grava as mensagens neste arquivo. */
const mailFile = path.join(process.env.ORLA_DADOS ?? '', 'emails.txt')
const mails = (to: string) => (existsSync(mailFile) ? readFileSync(mailFile, 'utf8') : '').split('----------').filter((m) => m.includes(`Para: ${to}\r\n`))
async function nextMail(to: string, known: number): Promise<string> {
  await expect.poll(() => mails(to).length, { timeout: 20_000 }).toBe(known + 1)
  return mails(to).at(-1) ?? ''
}
async function create(page: Page, code: string, password: string) {
  await page.getByLabel('Código').fill(code)
  await page.getByLabel('Nova senha').fill(password)
  await page.getByLabel('Repita a senha').fill(password)
  await page.getByRole('button', { name: /^(Salvar senha|Tentar de novo)$/ }).click()
}

test('entrar só com e-mail e senha, e recuperar a senha com o código do e-mail', async ({ browser, baseURL }) => {
  test.setTimeout(120_000)
  const { email, password } = access('socio')
  const changed = `Vento-${Date.now().toString(36)}-Leve-9`
  const inside = await (await browser.newContext({ baseURL })).newPage()
  await inside.goto('/entrar')
  await ready(inside)
  await expect(inside.getByRole('textbox')).toHaveCount(2)
  await expect(inside.getByText(/convite|autenticador/i)).toHaveCount(0)
  await enterWith(inside, email, password)
  await inside.reload()
  await ready(inside)
  await expect(inside.getByRole('button', { name: /Rafael/ })).toBeVisible()

  const known = mails(email).length
  const page = await (await browser.newContext({ baseURL })).newPage()
  await page.goto('/entrar')
  await ready(page)
  await page.getByRole('link', { name: 'Esqueci a senha' }).click()
  await expect(page.getByRole('textbox')).toHaveCount(1)
  await page.getByLabel('E-mail').fill(email)
  await page.getByRole('button', { name: 'Enviar código' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Criar nova senha' })).toBeVisible()

  const code = /codigo: (\d{6})/.exec(await nextMail(email, known))?.[1] ?? ''
  await create(page, code === '000000' ? '111111' : '000000', changed)
  await expect(page.getByText(/Código incorreto, vencido ou já usado/)).toBeVisible()
  await create(page, code, changed)
  await expect(page.getByText('Senha criada. Entre com ela.')).toBeVisible({ timeout: 15_000 })
  expect(await nextMail(email, known + 1)).toContain('Sua senha da Planeta Imports foi trocada')

  // Quem estava dentro sai, e a senha antiga não vale mais.
  await go(inside, '/app/vendas')
  await expect(inside.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible({ timeout: 20_000 })
  await inside.getByLabel('E-mail').fill(email)
  await inside.getByLabel('Senha', { exact: true }).fill(password)
  await inside.getByRole('button', { name: 'Entrar' }).click()
  await expect(inside.getByText('E-mail ou senha incorretos.')).toBeVisible()

  // O mesmo código não serve duas vezes. O pedido repetido em menos de um minuto não manda outro.
  await inside.getByRole('link', { name: 'Esqueci a senha' }).click()
  await expect(inside.getByRole('textbox')).toHaveCount(1)
  await inside.getByLabel('E-mail').fill(email)
  await inside.getByRole('button', { name: 'Enviar código' }).click()
  await create(inside, code, `${changed}-X`)
  await expect(inside.getByText(/Código incorreto, vencido ou já usado/)).toBeVisible()

  // Volta à senha de acessos.txt, para os outros testes.
  await enterWith(page, email, changed)
  await go(page, '/app/senha')
  await main(page).getByLabel('Senha atual').fill(changed)
  await main(page).getByLabel('Nova senha', { exact: true }).fill(password)
  await main(page).getByLabel('Repita a nova senha').fill(password)
  await main(page).getByRole('button', { name: /^Trocar/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible({ timeout: 20_000 })
  await enterWith(page, email, password)
  await inside.context().close()
  await page.context().close()
})
