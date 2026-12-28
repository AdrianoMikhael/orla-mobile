import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const pgSuffix = process.platform === "win32" ? ".exe" : "";
const pgTool = (name, env) => env.PG_BIN_DIR ? join(env.PG_BIN_DIR, name + pgSuffix) : name;
const openssl = (env) => env.OPENSSL_BIN || "openssl";

async function connectionEnv(env) {
  const childEnv = { ...env, PGCONNECT_TIMEOUT: "8" };
  if (env.PGPASSWORD_FILE) childEnv.PGPASSWORD = (await readFile(env.PGPASSWORD_FILE, "utf8")).trimEnd();
  return childEnv;
}

function launch(executable, args, env, stdio) {
  const child = spawn(executable, args, { env, stdio, windowsHide: true });
  const done = new Promise((ok, fail) => {
    child.once("error", () => fail(new Error("Falha ao executar ferramenta de backup.")));
    child.once("close", (code) => code === 0 ? ok() : fail(new Error("Ferramenta de backup retornou erro.")));
  });
  return { child, done };
}

async function capture(executable, args, env) {
  const { child, done } = launch(executable, args, env, ["ignore", "pipe", "ignore"]);
  let result = "";
  child.stdout.setEncoding("utf8").on("data", (part) => { result += part; });
  await done;
  return result.trim();
}

export async function backupDatabase(env = process.env) {
  if (!env.ORLA_BACKUP_DIR || !env.ORLA_BACKUP_CERT || !env.PGDATABASE) {
    throw new Error("Configure ORLA_BACKUP_DIR, ORLA_BACKUP_CERT e PGDATABASE.");
  }
  const connection = await connectionEnv(env);
  const stamp = new Date().toISOString().replace(/[-:.]/g, "");
  const file = join(env.ORLA_BACKUP_DIR, `orla-${stamp}-${randomUUID()}.dump.cms`);
  const partial = file + ".partial";
  const dump = launch(pgTool("pg_dump", env), ["--format=custom", "--schema=public", "--no-owner", "--no-privileges", "--no-password"], connection, ["ignore", "pipe", "ignore"]);
  const seal = launch(openssl(env), ["cms", "-encrypt", "-binary", "-stream", "-aes-256-gcm", "-outform", "DER", env.ORLA_BACKUP_CERT], env, ["pipe", "pipe", "ignore"]);
  const output = createWriteStream(partial, { flags: "wx", mode: 0o600 });
  try {
    await Promise.all([dump.done, seal.done, pipeline(dump.child.stdout, seal.child.stdin), pipeline(seal.child.stdout, output)]);
    await rename(partial, file);
    return file;
  } finally {
    if (dump.child.exitCode === null) dump.child.kill();
    if (seal.child.exitCode === null) seal.child.kill();
    await rm(partial, { force: true });
  }
}

const backupName = /^orla-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z-[0-9a-f-]{36}\.dump\.cms(\.partial)?$/;

/** Dias para guardar as copias locais, ou `null` para guardar todas. */
export function backupKeepDays(env = process.env) {
  if (!env.ORLA_BACKUP_KEEP_DAYS) return null;
  const days = Number(env.ORLA_BACKUP_KEEP_DAYS);
  if (!Number.isInteger(days) || days < 1 || days > 3_650) throw new Error("ORLA_BACKUP_KEEP_DAYS deve ser de 1 a 3650 dias, ou vazio.");
  return days;
}

/** Apaga so arquivos com o nome que este script cria, pela data do nome, e nunca a copia completa mais nova. */
export async function pruneBackups(directory, days, now = Date.now()) {
  const found = (await readdir(directory, { withFileTypes: true })).flatMap((entry) => {
    const match = entry.isFile() && backupName.exec(entry.name);
    if (!match) return [];
    const [, year, month, day, hour, minute, second, ms, partial] = match;
    return [{ name: entry.name, partial: Boolean(partial), at: Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}Z`) }];
  }).sort((a, b) => b.at - a.at);
  const newest = found.find((file) => !file.partial);
  if (!newest) return [];
  const old = found.filter((file) => file !== newest && file.at < now - days * 86_400_000);
  for (const file of old) await rm(join(directory, file.name));
  return old.map((file) => file.name);
}

export async function restoreDatabase(backup, env = process.env) {
  if (!/^orla_restore_[a-z0-9_]+$/.test(env.PGDATABASE ?? "") || !env.ORLA_BACKUP_CERT || !env.ORLA_RESTORE_KEY || !backup?.endsWith(".dump.cms")) {
    throw new Error("Use um backup .dump.cms e um banco vazio orla_restore_* com a chave de recuperacao.");
  }
  const connection = await connectionEnv(env);
  const empty = await capture(pgTool("psql", env), ["-XAtw", "-v", "ON_ERROR_STOP=1", "-c", `
    SELECT current_database() || ':' || count(*) FROM pg_namespace n
    WHERE n.nspname NOT IN ('public', 'information_schema') AND n.nspname NOT LIKE 'pg_%'
       OR n.nspname = 'public' AND (
         EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = n.oid)
         OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = n.oid)
         OR EXISTS (SELECT 1 FROM pg_type t WHERE t.typnamespace = n.oid)
       )`], connection);
  if (empty !== `${env.PGDATABASE}:0`) throw new Error("O destino da restauracao precisa estar vazio.");
  const scratch = env.ORLA_RESTORE_TMP_DIR || tmpdir();
  await mkdir(scratch, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(join(scratch, "orla-restore-"));
  const dump = join(temporary, "restore.dump");
  try {
    const passphrase = env.ORLA_RESTORE_KEY_PASSWORD_FILE ? ["-passin", `file:${env.ORLA_RESTORE_KEY_PASSWORD_FILE}`] : [];
    const open = launch(openssl(env), ["cms", "-decrypt", "-binary", "-inform", "DER", "-in", resolve(backup),
      "-recip", env.ORLA_BACKUP_CERT, "-inkey", env.ORLA_RESTORE_KEY, ...passphrase], env, ["ignore", "pipe", "ignore"]);
    try {
      await Promise.all([open.done, pipeline(open.child.stdout, createWriteStream(dump, { flags: "wx", mode: 0o600 }))]);
    } finally {
      if (open.child.exitCode === null) open.child.kill();
    }
    // Verify the authenticated envelope before pg_restore can commit any data.
    await launch(pgTool("pg_restore", env), ["--no-password", "--exit-on-error", "--single-transaction",
      "--no-owner", "--no-privileges", "--schema=public", "--dbname", env.PGDATABASE, dump], connection,
    ["ignore", "ignore", "ignore"]).done;
  } finally {
    await rm(dump, { force: true });
    await rmdir(temporary);
  }
}

async function main() {
  const [command, file] = process.argv.slice(2);
  if (command === "backup") {
    await backupDatabase();
    console.info("Backup criptografado concluido.");
  } else if (command === "restore") {
    await restoreDatabase(file);
    console.info("Restauracao em banco isolado concluida.");
  } else if (command === "schedule") {
    const hours = Number(process.env.ORLA_BACKUP_INTERVAL_HOURS || 24);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw new Error("Intervalo de backup deve ser de 1 a 168 horas.");
    const keepDays = backupKeepDays();
    while (true) {
      try {
        await backupDatabase();
        console.info("Backup criptografado concluido.");
        if (keepDays !== null) {
          // A copia nova ja esta salva: falhar aqui nao pode disparar outra em cinco minutos.
          const removed = await pruneBackups(process.env.ORLA_BACKUP_DIR, keepDays).catch(() => null);
          if (removed === null) console.error("Falha ao apagar copias antigas.");
          else if (removed.length) console.info(`Copias antigas apagadas: ${removed.length}.`);
        }
        await delay(hours * 3_600_000);
      } catch {
        console.error("Falha no backup agendado. Nova tentativa em cinco minutos.");
        await delay(300_000);
      }
    }
  } else {
    throw new Error("Comando esperado: backup, restore ou schedule.");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
