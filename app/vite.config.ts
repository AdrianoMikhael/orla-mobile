import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { exposeGlassShaders } from './vite-glass-shaders.ts'

/**
 * O backend roda à parte. Pela mesma origem, o cookie de sessão funciona sem CORS.
 * `ORLA_IP` serve aos testes em paralelo: cada servidor de desenvolvimento sai por um endereço local
 * próprio, para um não gastar o limite de tentativas do outro.
 */
const ip = process.env.ORLA_IP
const proxy = { '/api': { target: process.env.ORLA_BACK ?? 'http://127.0.0.1:3333', ...(ip && { localAddress: ip, headers: { origin: 'http://localhost:5230' } }) } }

export default defineConfig({
  // Cada servidor de teste em paralelo tem o próprio cache.
  cacheDir: ip ? `node_modules/.vite-${ip.split('.').at(-1)}` : undefined,
  plugins: [exposeGlassShaders(), react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { proxy },
  preview: { proxy },
  test: { environment: 'node', include: ['src/**/*.test.{ts,tsx}'] },
})
