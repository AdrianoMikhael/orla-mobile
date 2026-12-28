/** Servidor de desenvolvimento para testes em paralelo: `node scripts/servir-teste.mjs 1` abre em 5231, ligado à API de teste em 3343. */
import { spawn } from 'node:child_process'
const n = Number(process.argv[2] ?? 1)
spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', 'localhost', '--port', String(5230 + n), '--strictPort', '--bypass-lock'], { stdio: 'inherit', env: { ...process.env, ORLA_BACK: process.env.ORLA_BACK ?? 'http://127.0.0.1:3343', ORLA_IP: `127.0.0.${10 + n}` } })
