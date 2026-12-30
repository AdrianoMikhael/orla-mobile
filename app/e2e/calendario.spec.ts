import type { Dashboard, Sale } from '../src/api/types'
import { api, cart, ends, expect, go, main, openShift, slide, test } from './apoio'

const cents = (value: number) => new RegExp((value / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }).replaceAll('.', '\\.'))
/** Dias no fuso da loja, como a tela conta. */
const dayAt = (shift: number) => new Date(Date.now() - 3 * 3_600_000 + shift * 86_400_000).toISOString().slice(0, 10)

test('calendário: a venda de agora entra no dia, com o mesmo total do painel', async ({ as }) => {
  const page = await as('socio')
  await openShift(page)
  await cart(page, 'ORL-CABO-USBC-1M', 1)
  await main(page).getByText('Dinheiro', { exact: true }).click()
  await slide(main(page), 'Deslize para concluir')
  await page.waitForURL(ends, { timeout: 15_000 })
  const number = (await api<Sale[]>(page, '/store/sales?limit=1'))[0].number

  await go(page, '/app/vendas')
  await main(page).getByRole('link', { name: 'Calendário' }).click()
  const today = main(page).locator('[aria-current=date]')
  const { salesTodayCents, paidOrdersToday } = await api<Dashboard>(page, '/admin/dashboard')
  await expect(today).toHaveAccessibleName(cents(salesTodayCents))
  await expect(today).toHaveAccessibleName(new RegExp(`${paidOrdersToday} vendas?,`))
  const list = main(page).getByRole('region', { name: 'Hoje' })
  await expect(list.getByRole('listitem')).toHaveCount((await api<Sale[]>(page, `/store/sales?limit=50&from=${dayAt(0)}T03:00:00.000Z&to=${dayAt(1)}T03:00:00.000Z`)).length)
  await list.getByRole('link', { name: new RegExp(number.slice(-6)) }).click()
  await expect(page).toHaveURL(ends)
})

test('calendário: entradas e saídas, setas do teclado e troca de mês', async ({ as }) => {
  const page = await as('socio')
  await go(page, '/app/calendario')
  await main(page).getByText('Entradas e saídas', { exact: true }).click()
  await expect(page).toHaveURL(/ver=estoque/)
  await expect(main(page).getByRole('region', { name: 'Hoje' }).getByText(/^Entrou .+ saiu/)).toBeVisible()
  await main(page).locator('[aria-current=date]').focus()
  await page.keyboard.press('ArrowLeft')
  await expect(page).toHaveURL(new RegExp(`dia=${dayAt(-1)}`))
  await expect(main(page).locator('[aria-pressed=true]')).toBeFocused()
  // Amanhã ainda não chegou: a seta para em hoje.
  await page.keyboard.press('ArrowDown')
  await expect(main(page).locator('[aria-current=date]')).toBeFocused()
  await expect(main(page).getByRole('button', { name: 'Próximo mês' })).toBeDisabled()
  await main(page).getByRole('button', { name: 'Mês anterior' }).click()
  await expect(main(page).locator('[aria-current=date]')).toHaveCount(0)
  await expect(main(page).getByRole('button', { name: 'Próximo mês' })).toBeEnabled()
  await main(page).getByRole('button', { name: 'Hoje' }).click()
  await expect(main(page).locator('[aria-current=date]')).toHaveAttribute('aria-pressed', 'true')
})
