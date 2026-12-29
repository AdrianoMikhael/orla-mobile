// Sobe PostgreSQL embutido, aplica migrações, semeia na primeira vez e liga back e front.
// Uso: node local/iniciar.mjs [--so-back] [--abrir] | --parar
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { APP, BACK, DADOS, FRONT_PORTA, LOCAL, PG_PORTA, PORTA, ambienteBack, arquivo, portaOcupada, segredos } from "./comum.mjs";
import { semear } from "./semear.mjs";
import { executarBanco } from "./ferramentas.mjs";

const executar = promisify(execFile);
const opcoes = new Set(process.argv.slice(2));
const TRAVA = arquivo("iniciar.lock");
const PARAR = arquivo("parar.sinal");
const PASTA_PG = arquivo("pg");

const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lerTrava = () => { try { return JSON.parse(readFileSync(TRAVA, "utf8")); } catch { return null; } };

async function jaRodando() {
  const trava = lerTrava();
  return !!trava && vivo(trava.pid) && (await portaOcupada(trava.porta) || await portaOcupada(trava.pgPorta));
}

if (opcoes.has("--parar")) {
  if (!await jaRodando()) {
    console.log("Nada rodando nesta pasta de dados.");
    process.exit(0);
  }
  writeFileSync(PARAR, "parar");
  for (let i = 0; i < 60 && existsSync(TRAVA); i++) await esperar(500);
  console.log(existsSync(TRAVA) ? "O ambiente ainda não encerrou; confira a janela dele." : "Ambiente encerrado.");
  process.exit(existsSync(TRAVA) ? 1 : 0);
}

// --- PostgreSQL ---
async function binarios() {
  const sistema = process.platform === "win32" ? "windows" : process.platform;
  return import(`@embedded-postgres/${sistema}-${process.arch}`);
}

// stdio ignorado: no Windows o postgres herdaria os pipes e o comando nunca terminaria.
// windowsHide sem detached: o banco ganha um console próprio e invisível, então o Ctrl+C
// (ou o fechamento de uma janela) não o derruba no meio; quem o desliga somos nós.
function pgCtl(caminho, args) {
  return new Promise((resolve) => {
    const p = spawn(caminho, args, { stdio: "ignore", windowsHide: true });
    p.once("error", () => resolve(1));
    p.once("exit", (codigo) => resolve(codigo));
  });
}

async function ligarBanco() {
  const { initdb, pg_ctl } = await binarios();
  if (!existsSync(path.join(PASTA_PG, "PG_VERSION"))) {
    console.log("Criando o banco de dados (primeira vez)...");
    const senha = arquivo("senha.tmp");
    writeFileSync(senha, segredos().senhaBanco, { mode: 0o600 });
    try {
      await executar(initdb, ["-D", PASTA_PG, "-U", "orla", `--pwfile=${senha}`, "--auth=scram-sha-256",
        "--encoding=UTF8", "--locale=C"], { windowsHide: true });
    } finally {
      rmSync(senha, { force: true });
    }
  }
  // status 0 = o banco desta pasta ficou ligado (sobra de um encerramento forçado): reaproveita.
  if (await pgCtl(pg_ctl, ["status", "-D", PASTA_PG]) === 0) return pg_ctl;
  if (await portaOcupada(PG_PORTA)) {
    throw new Error(`A porta ${PG_PORTA} está ocupada por outro programa. Defina ORLA_PG_PORTA.`);
  }
  const codigo = await pgCtl(pg_ctl, ["start", "-D", PASTA_PG, "-l", arquivo("postgres.log"), "-w", "-t", "60",
    "-o", `-p ${PG_PORTA} -h 127.0.0.1`]);
  if (codigo !== 0) throw new Error(`O PostgreSQL não iniciou. Veja ${arquivo("postgres.log")}.`);
  return pg_ctl;
}

// --- Back ---
async function ligarBack() {
  const filho = spawn(process.execPath, ["--import", "tsx", path.join(LOCAL, "servidor.mjs")], {
    cwd: BACK, env: ambienteBack(), stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  for (let i = 0; i < 120; i++) {
    if (filho.exitCode !== null) throw new Error("O back encerrou durante a partida.");
    try {
      const r = await fetch(`http://127.0.0.1:${PORTA}/health/ready`, { signal: AbortSignal.timeout(2_000) });
      if (r.ok) return filho;
    } catch { /* ainda subindo */ }
    await esperar(500);
  }
  filho.kill();
  throw new Error("O back não respondeu a tempo.");
}

async function desligarBack(filho) {
  if (!filho || filho.exitCode !== null) return;
  const saiu = new Promise((resolve) => filho.once("exit", resolve));
  if (filho.connected) filho.send("parar", () => {});
  const forcar = setTimeout(() => filho.kill(), 12_000);
  await saiu;
  clearTimeout(forcar);
}

// --- Front (vite preview dentro deste processo, para não sobrar processo órfão) ---
async function ligarFront() {
  if (!existsSync(path.join(APP, "dist", "index.html"))) {
    console.log("Front não iniciado: app/dist não existe (rode npm run build em app/).");
    return null;
  }
  if (await portaOcupada(FRONT_PORTA)) {
    console.log(`Front não iniciado: a porta ${FRONT_PORTA} já está em uso.`);
    return null;
  }
  const pacote = path.join(APP, "node_modules", "vite");
  const { exports } = JSON.parse(readFileSync(path.join(pacote, "package.json"), "utf8"));
  const entrada = typeof exports["."] === "string" ? exports["."] : exports["."].default;
  const { preview } = await import(pathToFileURL(path.join(pacote, entrada)).href);
  process.env.ORLA_BACK ??= `http://127.0.0.1:${PORTA}`;
  process.chdir(APP);
  return preview({ root: APP, preview: { host: "127.0.0.1", port: FRONT_PORTA, strictPort: true } });
}

function abrirNavegador(url) {
  if (process.platform === "win32") spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", windowsHide: true });
}

// --- Ciclo de vida ---
let back;
let front;
let pg_ctl;
let vigia;
let encerrando;

function encerrar(codigo = 0) {
  return encerrando ??= (async () => {
    console.log("\nEncerrando...");
    clearInterval(vigia);
    front?.httpServer.closeAllConnections?.();
    front?.httpServer.close();
    await desligarBack(back);
    if (pg_ctl) await pgCtl(pg_ctl, ["stop", "-D", PASTA_PG, "-m", "fast", "-w", "-t", "30"]);
    rmSync(PARAR, { force: true });
    rmSync(TRAVA, { force: true });
    console.log("Ambiente encerrado.");
    process.exit(codigo);
  })();
}

if (await jaRodando()) {
  console.log(`O ambiente já está rodando (API em http://localhost:${lerTrava().porta}).`);
  console.log("Para parar: Ctrl+C na janela dele ou node local/iniciar.mjs --parar");
  if (opcoes.has("--abrir")) abrirNavegador(`http://localhost:${FRONT_PORTA}`);
  process.exit(0);
}

try {
  if (!existsSync(path.join(BACK, "node_modules", "tsx"))) throw new Error("Instale o back: npm ci e npx prisma generate em back/.");
  segredos();
  if (await portaOcupada(PORTA)) throw new Error(`A porta ${PORTA} já está em uso por outro programa. Defina ORLA_PORTA.`);
  rmSync(PARAR, { force: true });
  writeFileSync(TRAVA, JSON.stringify({ pid: process.pid, porta: PORTA, pgPorta: PG_PORTA }));
  for (const sinal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(sinal, () => void encerrar(0));

  pg_ctl = await ligarBanco();
  console.log("Aplicando migrações...");
  await executar(process.execPath, [path.join(BACK, "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"],
    { cwd: BACK, env: ambienteBack(), windowsHide: true });

  const { usuarios } = await executarBanco("estado");
  back = await ligarBack();
  if (usuarios === 0) {
    console.log("Criando dados de exemplo (só na primeira vez)...");
    writeFileSync(arquivo("semeando"), "");
    await semear(`http://127.0.0.1:${PORTA}`);
    rmSync(arquivo("semeando"), { force: true });
    // Reinicia o back para zerar os contadores de limite gastos na semeadura.
    await desligarBack(back);
    back = await ligarBack();
  } else if (existsSync(arquivo("semeando"))) {
    console.log(`AVISO: a semeadura anterior não terminou. Para refazer, pare e apague ${DADOS}.`);
  }
  back.once("exit", () => {
    if (!encerrando) {
      console.error("O back parou sozinho.");
      void encerrar(1);
    }
  });
  let ciclos = 0;
  vigia = setInterval(async () => {
    if (existsSync(PARAR)) void encerrar(0);
    else if (++ciclos % 10 === 0 && !await portaOcupada(PG_PORTA) && !encerrando) {
      console.error(`O banco parou sozinho. Veja ${arquivo("postgres.log")}.`);
      void encerrar(1);
    }
  }, 500);

  if (!opcoes.has("--so-back")) front = await ligarFront();
  console.log(`\nAPI:     http://localhost:${PORTA}`);
  if (front) console.log(`Sistema: http://localhost:${FRONT_PORTA}`);
  console.log(`Acessos: ${arquivo("acessos.txt")}`);
  console.log(`E-mails: ${arquivo("emails.txt")} (o envio é simulado; o código de nova senha aparece ali)`);
  console.log("Para parar: Ctrl+C");
  if (front && opcoes.has("--abrir")) abrirNavegador(`http://localhost:${FRONT_PORTA}`);
} catch (erro) {
  if (!encerrando) {
    console.error(`Falha: ${erro.message}`);
    if (erro.stderr) console.error(String(erro.stderr).slice(-2000));
    await encerrar(1);
  }
}
