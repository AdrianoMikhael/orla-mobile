import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { createTestCertificates, testBackupRestore } from "./backup-restore.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const testDb = "orla_test";
const restoreTest = process.argv.includes("--restore");
const loadTest = process.argv.includes("--load");
if (restoreTest && loadTest) throw new Error("Execute carga e restauração separadamente.");
const schema = restoreTest ? "public" : `orla_it_${randomUUID().replaceAll("-", "")}`;

function run(executable, args, options = {}) {
  const result = spawnSync(executable, args, {
    cwd: root, stdio: "inherit", windowsHide: true, timeout: 300_000, encoding: "utf8", ...options,
  });
  if (result.error?.code === "ENOENT") {
    throw new Error("Instale os binários do PostgreSQL ou defina PG_BIN_DIR. Outra opção é usar ORLA_TEST_DATABASE_URL.");
  }
  if (result.status !== 0) {
    if (result.stderr) console.error(result.stderr.trim());
    throw new Error(`${basename(executable)} terminou com código ${result.status ?? result.error?.code ?? result.signal}.`);
  }
}

function postgresBin(name) {
  const windows = process.platform === "win32";
  const executable = windows ? `${name}.exe` : name;
  if (process.env.PG_BIN_DIR) return join(process.env.PG_BIN_DIR, executable);
  if (windows) {
    const installations = join(process.env.ProgramFiles ?? "C:/Program Files", "PostgreSQL");
    if (existsSync(installations)) {
      const versions = readdirSync(installations).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      const installed = versions.map((version) => join(installations, version, "bin", executable)).find(existsSync);
      if (installed) return installed;
    }
  }
  return executable;
}

async function freePort() {
  const socket = createServer();
  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function localTestUrl(value) {
  const url = new URL(value);
  if (!["postgresql:", "postgres:"].includes(url.protocol)
    || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    || url.pathname !== `/${testDb}`) {
    throw new Error("ORLA_TEST_DATABASE_URL deve apontar para o banco local orla_test.");
  }
  return url;
}

async function waitForPostgres(client, processState) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (processState.failed()) break;
    try {
      await client.$queryRaw`SELECT 1`;
      return;
    } catch {
      await setTimeout(250);
    }
  }
  throw new Error("O PostgreSQL temporário não iniciou.");
}

let tempRoot;
let server;
let database;
let schemaCreated = false;
let certs;
const gitOpenSsl = join(process.env.ProgramFiles ?? "C:/Program Files", "Git", "usr", "bin", "openssl.exe");
const openssl = process.env.OPENSSL_BIN || (process.platform === "win32" && existsSync(gitOpenSsl) ? gitOpenSsl : "openssl");
try {
  let url;
  if (process.env.ORLA_TEST_DATABASE_URL && !restoreTest && !loadTest) {
    url = localTestUrl(process.env.ORLA_TEST_DATABASE_URL);
  } else {
    const port = await freePort();
    const password = randomBytes(32).toString("hex");
    tempRoot = mkdtempSync(join(realpathSync(tmpdir()), "orla-it-"));
    const passFile = join(tempRoot, "init-password");
    const dataDir = join(tempRoot, "data");
    mkdirSync(dataDir, { mode: 0o700 });
    writeFileSync(passFile, `${password}\n`, { mode: 0o600 });
    try {
      run(postgresBin("initdb"), [
        "-D", dataDir, "--username=orla_test_runner", "--auth=scram-sha-256",
        `--pwfile=${passFile}`, "--no-instructions", "--no-sync", "--locale=C", "--encoding=UTF8",
      ], { stdio: ["ignore", "ignore", "pipe"] });
    } finally {
      rmSync(passFile, { force: true });
    }
    if (restoreTest) certs = createTestCertificates(tempRoot, openssl);
    const tls = certs ? ["-c", "ssl=on", "-c", `ssl_cert_file=${certs.certificate.replaceAll("\\", "/")}`,
      "-c", `ssl_key_file=${certs.key.replaceAll("\\", "/")}`] : [];
    server = spawn(postgresBin("postgres"), ["-D", dataDir, "-h", "127.0.0.1", "-p", String(port), ...tls], {
      cwd: root, windowsHide: true, stdio: ["ignore", "ignore", restoreTest ? "pipe" : "ignore"],
    });
    let startupLog = "";
    server.stderr?.on("data", (chunk) => { startupLog = (startupLog + chunk).slice(-2_000); });
    let startError;
    server.once("error", (error) => { startError = error; });
    const maintenanceUrl = new URL(`postgresql://orla_test_runner:${password}@127.0.0.1:${port}/postgres`);
    maintenanceUrl.searchParams.set("connect_timeout", "1");
    if (restoreTest && process.platform === "win32") maintenanceUrl.searchParams.set("sslmode", "disable");
    const maintenance = new PrismaClient({ datasourceUrl: maintenanceUrl.href });
    try {
      await waitForPostgres(maintenance, { failed: () => startError || server.exitCode !== null });
      await maintenance.$executeRaw`CREATE DATABASE "orla_test"`;
    } catch (error) {
      if (restoreTest && startupLog) console.error(startupLog.trim());
      throw error;
    } finally {
      await maintenance.$disconnect();
    }
    url = maintenanceUrl;
    url.pathname = `/${testDb}`;
  }

  url.searchParams.set("schema", schema);
  database = new PrismaClient({ datasourceUrl: url.href });
  if (!restoreTest) {
    await database.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
  }
  const unusedShadowUrl = new URL(url);
  unusedShadowUrl.pathname = "/orla_test_unused_shadow";
  const env = {
    ...process.env,
    DATABASE_URL: url.href,
    SHADOW_DATABASE_URL: unusedShadowUrl.href, // migrate deploy does not connect to a shadow database.
    NODE_ENV: "test",
    REDIS_URL: "",
    TRUSTED_PROXY_IP: loadTest ? "127.0.0.1" : "",
    ORLA_LOAD_TEST: loadTest ? "true" : "",
    METRICS_PORT: "0",
    LOG_LEVEL: "silent",
    API_BASE_URL: "http://127.0.0.1",
    FRONTEND_URLS: "http://localhost:5173",
    AUTH_COOKIE_SAME_SITE: "lax",
    JWT_ACCESS_SECRET: randomBytes(32).toString("hex"),
    JWT_REFRESH_SECRET: randomBytes(32).toString("hex"),
    ACCESS_TOKEN_TTL: "15m",
    REFRESH_TOKEN_TTL_DAYS: "30",
    FIELD_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    PRIVACY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    PRIVACY_ENCRYPTION_KEY_ID: "orla-test-v1",
    PRIVACY_ENCRYPTION_PREVIOUS_KEYS: "",
    DEV_MAILBOX_ENABLED: "false",
    // Como na loja. Os testes de pedido online, chat e webhook ligam a chave neles mesmos.
    ONLINE_STORE_ENABLED: loadTest ? "true" : "false",
    // A segunda etapa e o cadastro tem os proprios testes, que ligam as duas chaves (signup.test.ts).
    LOGIN_CODE_ENABLED: "false",
    SIGNUP_CODE: "",
    // O mesmo vale para vendedor e gerente.
    STAFF_ACCESS_ENABLED: loadTest ? "true" : "false",
    FISCAL_PROVIDER: "none",
    PAYMENT_PROVIDER: "mock",
    DELIVERY_PROVIDER: "mock",
    EMAIL_PROVIDER: "mock",
    INTEGRATION_TIMEOUT_MS: "3000",
    WEBHOOK_SIGNATURE_TOLERANCE_SECONDS: "300",
    PAYMENT_WEBHOOK_LIVE_MODE: "false",
    PAYMENT_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
    DELIVERY_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
  };
  if (restoreTest) {
    await testBackupRestore({ tempRoot, url, postgresBin, certs, openssl, run, database });
  } else {
    run(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { env });
    if (loadTest) run(process.execPath, ["--import", "tsx", "tests/load-smoke.mjs"], { env });
    else run(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--config", "vitest.integration.config.ts", ...process.argv.slice(2)], { env });
  }
} catch (error) {
  // Prisma connection errors can contain local connection details. Keep those out of the console.
  console.error(error.constructor.name.startsWith("Prisma")
    ? `Falha no PostgreSQL de testes (${error.code ?? error.errorCode ?? error.constructor.name}).`
    : error.message);
  process.exitCode = 1;
} finally {
  try {
    if (database) {
      try {
        if (schemaCreated && !tempRoot) {
          await database.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
        }
      } finally {
        await database.$disconnect();
      }
    }
  } finally {
    if (tempRoot) {
      const dataDir = join(tempRoot, "data");
      if (server && existsSync(join(dataDir, "postmaster.pid"))) {
        run(postgresBin("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "-t", "15", "stop"], {
          stdio: ["ignore", "ignore", "inherit"],
        });
      }
      const resolved = realpathSync(tempRoot);
      if (resolved !== tempRoot || dirname(resolved) !== realpathSync(tmpdir()) || !basename(resolved).startsWith("orla-it-")) {
        throw new Error("Diretório temporário inesperado.");
      }
      rmSync(resolved, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}
