// Roda os testes do back sem exigir .env nem PostgreSQL instalado: usa o banco embutido, numa pasta temporária.
// Uso: node local/testar-back.mjs
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { BACK, LOCAL } from "./comum.mjs";

const sistema = process.platform === "win32" ? "windows" : process.platform;
const pacote = createRequire(path.join(LOCAL, "x.js")).resolve(`@embedded-postgres/${sistema}-${process.arch}`);
const { initdb } = await import(pathToFileURL(pacote).href);
const segredo = () => randomBytes(32).toString("hex");
const env = {
  ...process.env, PG_BIN_DIR: path.dirname(initdb), NODE_ENV: "test", LOG_LEVEL: "silent", REDIS_URL: "",
  DATABASE_URL: "postgresql://teste:teste@127.0.0.1:1/orla_test", SHADOW_DATABASE_URL: "postgresql://teste:teste@127.0.0.1:1/sombra",
  API_BASE_URL: "http://127.0.0.1", FRONTEND_URLS: "http://localhost:5173", JWT_ACCESS_SECRET: segredo(), JWT_REFRESH_SECRET: segredo(),
  FIELD_ENCRYPTION_KEY: randomBytes(32).toString("base64"), PRIVACY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  PRIVACY_ENCRYPTION_KEY_ID: "orla-test-v1", PRIVACY_ENCRYPTION_PREVIOUS_KEYS: "",
  PAYMENT_PROVIDER: "mock", DELIVERY_PROVIDER: "mock", EMAIL_PROVIDER: "mock", PAYMENT_WEBHOOK_SECRET: segredo(), DELIVERY_WEBHOOK_SECRET: segredo(),
};
// Cada parte tem o próprio banco, então podem rodar juntas. A unidade vai antes: um dos testes dela tem prazo curto.
const integracao = (nome) => ["tests/run-integration.mjs", `tests/integration/${nome}.test.ts`];
const partes = { api: integracao("api"), store: integracao("store"), customers: integracao("customers"),
  hardening: integracao("hardening"), rules: integracao("rules"), sweep: integracao("sweep"), loja: integracao("loja"), acesso: integracao("access"), cadastro: integracao("signup") };
const rodar = ([nome, args]) => new Promise((resolve) => {
  const filho = spawn(process.execPath, args, { cwd: BACK, env, windowsHide: true });
  let saida = "";
  for (const fluxo of [filho.stdout, filho.stderr]) fluxo.on("data", (d) => { saida += d; });
  filho.on("close", (codigo) => {
    console.log(codigo === 0 ? `ok      ${nome}  ${/Tests\s+(.+)/.exec(saida)?.[1] ?? ""}` : `FALHOU  ${nome}\n${saida.slice(-4_000)}`);
    resolve(codigo);
  });
});
const resultados = [await rodar(["unidade", ["node_modules/vitest/vitest.mjs", "run"]]), ...await Promise.all(Object.entries(partes).map(rodar))];
process.exit(resultados.every((c) => c === 0) ? 0 : 1);
