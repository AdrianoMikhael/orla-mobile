import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

// Com a placa de vídeo o vidro roda como no uso real; sem ela o Chromium cai para software sozinho.
const gpu = ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]
// Outra porta (com outro ORLA_DADOS e ORLA_BACK) permite rodar partes ao mesmo tempo.
const port = Number(process.env.ORLA_E2E_PORTA ?? 4260)
const baseURL = `http://localhost:${port}`

/**
 * Os fluxos rodam sobre o build, contra uma cópia de teste do backend: eles vendem, devolvem e mexem no caixa.
 * Suba essa cópia antes, com dados fora de `local/dados` (veja o README). Nunca aponte para a loja de verdade.
 */
process.env.ORLA_DADOS ??= path.resolve('../local/dados-teste')
export default defineConfig({
  testDir: 'e2e',
  // Um de cada vez: a sessão de cada papel é uma só e o servidor limita as entradas por minuto.
  workers: 1,
  timeout: 100_000,
  expect: { timeout: 8_000 },
  reporter: [['list']],
  outputDir: `test-results/${port}`,
  use: { baseURL, locale: 'pt-BR', timezoneId: 'America/Maceio', screenshot: 'only-on-failure' },
  webServer: {
    command: `npx vite preview --host localhost --port ${port} --strictPort`, url: baseURL, reuseExistingServer: true,
    env: { ORLA_BACK: process.env.ORLA_BACK ?? 'http://127.0.0.1:3343', ORLA_IP: process.env.ORLA_IP ?? `127.0.0.${60 + Math.floor(Date.now() / 900_000) % 90}` },
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', launchOptions: { args: gpu }, viewport: { width: 1440, height: 900 } } },
    { name: 'celular-webkit', testMatch: /navegador/, use: { ...devices['iPhone 13'] } },
  ],
})
