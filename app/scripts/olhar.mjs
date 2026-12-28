/**
 * Capturas para revisão, já com a sessão aberta.
 *   node scripts/olhar.mjs --pasta <saida> [--papel socio] [--porta 5230] [--tam d,t,c] [--passos arquivo.mjs] app/loja app/estoque
 * `--passos` importa um módulo com `export default async ({ page, shot, go }) => {}` e roda antes das rotas, em cada tamanho.
 * Os acessos vêm de `ORLA_DADOS/acessos.txt`. A sessão fica guardada por papel e porta, para não gastar tentativas de login.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from '@playwright/test'

const { values: o, positionals: rotas } = parseArgs({ allowPositionals: true, options: { pasta: { type: 'string', default: 'test-results/olhar' }, papel: { type: 'string', default: 'socio' }, porta: { type: 'string', default: '5230' }, tam: { type: 'string', default: 'd,t,c' }, passos: { type: 'string' } } })
const dados = process.env.ORLA_DADOS ?? path.resolve('../local/dados')
const base = `http://localhost:${o.porta}`
mkdirSync(o.pasta, { recursive: true })

const titulo = { proprietario: 'Proprietário', socio: 'Sócio' }[o.papel]
const bloco = readFileSync(path.join(dados, 'acessos.txt'), 'utf8').split(/^\[/m).find((b) => b.startsWith(titulo)) ?? ''
const campo = (nome) => bloco.match(new RegExp(`^${nome}: (.+)$`, 'm'))?.[1]?.trim() ?? ''
const guardada = path.join(dados, `sessao-${o.papel}-${o.porta}.json`)
const salva = existsSync(guardada) ? JSON.parse(readFileSync(guardada, 'utf8')) : null

const gpu = ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]
const browser = await chromium.launch({ channel: 'chromium', args: gpu })
const context = await browser.newContext({ storageState: salva?.estado, viewport: { width: 1440, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Maceio' })
if (salva?.perfil) await context.addInitScript((p) => { if (location.pathname.startsWith('/app') && !sessionStorage.getItem('orla-mobile-perfil')) sessionStorage.setItem('orla-mobile-perfil', p) }, salva.perfil)
const page = await context.newPage()
let tag = 'd'
page.on('console', (m) => m.type() === 'error' && !/401 \(Unauthorized\)/.test(m.text()) && console.log(tag, 'console:', m.text().slice(0, 400)))
page.on('pageerror', (e) => console.log(tag, 'exceção:', e.message))
const shot = async (nome, inteira = true) => {
  await page.waitForLoadState('networkidle').catch(() => undefined)
  await page.waitForTimeout(700)
  const sobra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  if (sobra > 0) console.log(tag, nome, 'rolagem horizontal de', sobra)
  await page.screenshot({ path: `${o.pasta}/${nome}-${tag}.png`, fullPage: inteira })
}
/** Troca de tela sem recarregar: cada recarga gasta uma renovação de sessão. */
const go = async (caminho) => {
  const rota = `/${caminho.replace(/^\//, '')}`
  await page.evaluate((r) => { history.pushState({}, '', r); dispatchEvent(new PopStateEvent('popstate', { state: {} })) }, rota)
  await page.waitForTimeout(250)
}
try {
  await page.goto(`${base}/app/loja`)
  await page.locator('#abertura').waitFor({ state: 'detached', timeout: 30_000 })
  if (new URL(page.url()).pathname === '/entrar') {
    await page.getByLabel('E-mail').fill(campo('E-mail'))
    await page.getByLabel('Senha', { exact: true }).fill(campo('Senha'))
    await page.getByRole('button', { name: 'Entrar' }).click()
    await page.waitForURL('**/app/**', { timeout: 20_000 })
  }
  const passos = o.passos ? (await import(pathToFileURL(path.resolve(o.passos)).href)).default : null
  const tamanhos = { d: [1440, 900], t: [820, 1180], c: [390, 844] }
  for (tag of o.tam.split(',')) {
    await page.setViewportSize({ width: tamanhos[tag][0], height: tamanhos[tag][1] })
    if (passos) await passos({ page, shot, go, tag })
    for (const rota of rotas) { await go(rota); await shot(rota.replace(/^\/(app\/)?/, '').replace(/[^\w-]+/g, '_') || 'inicio') }
  }
} catch (error) {
  console.log('Falhou:', error.message)
  await page.screenshot({ path: `${o.pasta}/falha.png` })
  process.exitCode = 1
} finally {
  const perfil = await page.evaluate(() => sessionStorage.getItem('orla-mobile-perfil')).catch(() => null)
  writeFileSync(guardada, JSON.stringify({ estado: await context.storageState(), perfil }))
  await browser.close()
}
