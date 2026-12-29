// Caminhos, portas e segredos compartilhados pelos scripts do ambiente local.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LOCAL = path.dirname(fileURLToPath(import.meta.url));
export const RAIZ = path.dirname(LOCAL);
export const BACK = path.join(RAIZ, "back");
export const APP = path.join(RAIZ, "app");

// ORLA_DADOS, ORLA_PG_PORTA, ORLA_PORTA e ORLA_FRONT_PORTA permitem um segundo ambiente isolado.
export const DADOS = path.resolve(process.env.ORLA_DADOS || path.join(LOCAL, "dados"));
export const PG_PORTA = Number(process.env.ORLA_PG_PORTA || 55432);
export const PORTA = Number(process.env.ORLA_PORTA || 3333);
export const FRONT_PORTA = Number(process.env.ORLA_FRONT_PORTA || 4250);
export const FUSO = "America/Sao_Paulo";

export const arquivo = (nome) => path.join(DADOS, nome);

// Gera os segredos somente na primeira vez; depois reaproveita (os dados dependem deles).
export function segredos() {
  mkdirSync(DADOS, { recursive: true });
  const destino = arquivo("ambiente.json");
  if (!existsSync(destino)) {
    if (existsSync(arquivo("pg/PG_VERSION"))) {
      throw new Error(`O banco em ${DADOS} existe, mas ambiente.json sumiu. Restaure o arquivo ou apague a pasta de dados.`);
    }
    writeFileSync(destino, JSON.stringify({
      senhaBanco: randomBytes(24).toString("hex"),
      JWT_ACCESS_SECRET: randomBytes(48).toString("base64url"),
      JWT_REFRESH_SECRET: randomBytes(48).toString("base64url"),
      FIELD_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      PRIVACY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    }, null, 2), { mode: 0o600 });
  }
  return JSON.parse(readFileSync(destino, "utf8"));
}

// Variáveis entregues ao back pelo processo; nada é gravado dentro de back/.
export function ambienteBack() {
  const { senhaBanco, ...chaves } = segredos();
  const banco = (nome) => `postgresql://orla:${senhaBanco}@127.0.0.1:${PG_PORTA}/${nome}?schema=public`;
  // A primeira origem vai no link do e-mail de recuperação.
  const origens = [...new Set([FRONT_PORTA, 5230, 4250, 4260])].flatMap((p) => [`http://localhost:${p}`, `http://127.0.0.1:${p}`]);
  return {
    ...process.env,
    ...chaves,
    // Impede que um eventual back/.env interfira no ambiente local.
    DOTENV_CONFIG_PATH: arquivo("sem-arquivo.env"),
    NODE_ENV: "development",
    ORLA_ENVIRONMENT: "production",
    PORT: String(PORTA),
    LOG_LEVEL: process.env.LOG_LEVEL || "warn",
    API_BASE_URL: `http://localhost:${PORTA}`,
    FRONTEND_URLS: origens.join(","),
    AUTH_COOKIE_SAME_SITE: "lax",
    STORE_TIME_ZONE: FUSO,
    DATABASE_URL: banco("orla"),
    SHADOW_DATABASE_URL: banco("orla_shadow"),
    REDIS_URL: "",
    METRICS_PORT: "0",
    PAYMENT_PROVIDER: "mock",
    DELIVERY_PROVIDER: "mock",
    EMAIL_PROVIDER: "console",
    DEV_MAILBOX_ENABLED: "true",
    DEV_MAILBOX_FILE: arquivo("emails.txt"),
    STAFF_ACCESS_ENABLED: "false",
    // As contas de exemplo entram direto. Para ver o código por e-mail, crie os dados primeiro, reinicie com LOGIN_CODE_ENABLED=true e leia emails.txt.
    LOGIN_CODE_ENABLED: process.env.LOGIN_CODE_ENABLED || "false",
    SIGNUP_CODE: process.env.SIGNUP_CODE || "",
  };
}

// Verdadeiro se algo já atende na porta (IPv4 ou IPv6 locais).
export async function portaOcupada(porta) {
  const testar = (host) => new Promise((resolve) => {
    const s = connect({ port: porta, host });
    s.setTimeout(700);
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("timeout", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(false));
  });
  return (await Promise.all([testar("127.0.0.1"), testar("::1")])).some(Boolean);
}
