import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { backupDatabase, restoreDatabase } from "../docker/deploy/backup.mjs";

export function createTestCertificates(tempRoot, openssl) {
  const certificate = join(tempRoot, "cert.pem");
  const key = join(tempRoot, "key.pem");
  const result = spawnSync(openssl, [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=orla-test",
    "-addext", "subjectAltName=IP:127.0.0.1", "-out", certificate, "-keyout", key,
  ], { stdio: "ignore", windowsHide: true });
  if (result.status !== 0) throw new Error("OpenSSL nao conseguiu gerar certificados ficticios.");
  return { certificate, key };
}

export async function testBackupRestore({ tempRoot, url, postgresBin, certs, openssl, run, database }) {
  const id = randomUUID();
  const passwords = {
    migrate: randomBytes(32).toString("hex"), app: randomBytes(32).toString("hex"), backup: randomBytes(32).toString("hex"),
  };
  const backupDir = join(tempRoot, "backups");
  await mkdir(backupDir, { mode: 0o700 });
  const pg = {
    ...process.env,
    PGHOST: "127.0.0.1", PGPORT: url.port, PGUSER: decodeURIComponent(url.username),
    PGDATABASE: "orla_test", PGPASSWORD: decodeURIComponent(url.password), PGPASSWORD_FILE: "",
    PG_BIN_DIR: join(postgresBin("psql"), ".."),
    PGSSLMODE: "verify-full", PGSSLROOTCERT: certs.certificate, OPENSSL_BIN: openssl,
    ORLA_BACKUP_DIR: backupDir, ORLA_BACKUP_CERT: certs.certificate,
    ORLA_RESTORE_KEY: certs.key, ORLA_RESTORE_TMP_DIR: tempRoot,
  };
  run(postgresBin("psql"), ["-Xqw", "-v", "ON_ERROR_STOP=1", "-v", "db_name=orla_test", "-f", "docker/deploy/postgres-roles.sql"], {
    env: {
      ...pg, ORLA_PG_MIGRATE_PASSWORD: passwords.migrate, ORLA_PG_APP_PASSWORD: passwords.app,
      ORLA_PG_BACKUP_PASSWORD: passwords.backup,
    },
  });

  function roleUrl(role, password) {
    const connection = new URL(url);
    connection.username = role;
    connection.password = password;
    if (process.platform !== "win32") {
      connection.searchParams.set("sslmode", "require");
      connection.searchParams.set("sslaccept", "strict");
      connection.searchParams.set("sslcert", certs.certificate);
    }
    return connection.href;
  }
  const migratorUrl = roleUrl("orla_migrate", passwords.migrate);
  const unusedShadow = new URL(migratorUrl);
  unusedShadow.pathname = "/orla_test_unused_shadow";
  run(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: migratorUrl, SHADOW_DATABASE_URL: unusedShadow.href },
  });
  const app = new PrismaClient({ datasourceUrl: roleUrl("orla_app", passwords.app) });
  const migrator = new PrismaClient({ datasourceUrl: migratorUrl });
  try {
    run(process.execPath, ["docker/deploy/grants.mjs"], { env: { ...process.env, DATABASE_URL: migratorUrl } });
    run(postgresBin("psql"), ["-Xqw", "-v", "ON_ERROR_STOP=1", "-c",
      "DO $$ BEGIN IF NOT (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()) THEN RAISE EXCEPTION 'TLS ausente'; END IF; END $$"], {
      env: { ...pg, PGUSER: "orla_app", PGPASSWORD: passwords.app },
    });
    const user = await app.user.create({
      data: { id, email: "fixture-restore@orla.example", name: "Pessoa ficticia", passwordHash: "fixture-only" },
    });
    const order = await app.order.create({
      data: {
        number: "ORL-RESTORE-TESTE", userId: id, subtotalCents: 1990, totalCents: 1990,
        idempotencyKey: "orla-restore-test", payment: { create: { provider: "mock", amountCents: 1990 } },
      },
      include: { payment: true },
    });
    const audit = await app.auditLog.create({
      data: { actorUserId: user.id, action: "restore-fixture", entity: "Order", entityId: order.id, ipAddress: "192.0.2.10" },
    });
    await assert.rejects(app.auditLog.update({ where: { id: audit.id }, data: { action: "indevido" } }), /permission denied/);
    await assert.rejects(app.auditLog.delete({ where: { id: audit.id } }), /permission denied/);
    assert.equal((await app.auditLog.update({ where: { id: audit.id }, data: { ipAddress: null } })).ipAddress, null);
    const shift = await app.cashShift.create({ data: { cashierId: user.id, openingCashCents: 0 } });
    const product = await app.product.create({
      data: { name: "Teste de recuperacao", slug: "restore-produto", brand: "Orla",
        category: { create: { name: "Backup", slug: "restore-categoria" } },
        variants: { create: { sku: "RESTORE-IMEI", name: "Exemplo", tracking: "SERIALIZED", identifierKind: "IMEI",
          priceCents: 2990, costCents: 2000,
          inventoryUnits: { create: { encryptedIdentifier: "fixture-only", identifierHash: "f".repeat(64),
            identifierLastFour: "0218", status: "QUARANTINE" } } } } },
      include: { variants: { include: { inventoryUnits: true } } },
    });
    const variant = product.variants[0];
    const unit = variant.inventoryUnits[0];
    const counter = await app.order.create({
      data: { number: "ORL-RESTORE-BALCAO", userId: id, subtotalCents: 2990, totalCents: 2990, idempotencyKey: "restore-counter",
        channel: "COUNTER", status: "REFUNDED",
        payment: { create: { provider: "orla-counter", amountCents: 2990, counterMethod: "PIX", status: "REFUNDED",
          paidAt: new Date(), refundedAt: new Date() } },
        items: { create: { variantId: variant.id, unitId: unit.id, sku: variant.sku, variantName: variant.name,
          productName: product.name, quantity: 1, unitPriceCents: 2990, totalCents: 2990 } } },
      include: { items: true, payment: true },
    });
    await app.cashMovement.create({ data: { orderId: counter.id, shiftId: shift.id, kind: "RECEIPT", method: "PIX", amountCents: 2990 } });
    const returned = await app.cashMovement.create({
      data: {
        orderId: counter.id, shiftId: shift.id, kind: "REFUND", method: "PIX", amountCents: 2990,
        refundItems: { create: { orderItemId: counter.items[0].id, quantity: 1, disposition: "QUARANTINE" } },
      }, include: { refundItems: true },
    });
    await assert.rejects(app.$executeRaw`CREATE TABLE public.nao_permitida (id int)`, /permission denied/);
    await assert.rejects(app.$queryRaw`SELECT id FROM public._prisma_migrations LIMIT 1`, /permission denied/);
    const reader = new PrismaClient({ datasourceUrl: roleUrl("orla_backup", passwords.backup) });
    try {
      await assert.rejects(reader.user.update({ where: { id }, data: { name: "indevido" } }), /permission denied/);
    } finally {
      await reader.$disconnect();
    }

    const file = await backupDatabase({ ...pg, PGUSER: "orla_backup", PGPASSWORD: passwords.backup });
    const archived = await readFile(file);
    assert.equal(archived.indexOf("fixture-restore@orla.example"), -1);
    const restoredName = "orla_restore_" + randomUUID().replaceAll("-", "");
    await database.$executeRawUnsafe(`CREATE DATABASE "${restoredName}"`);
    const destination = { ...pg, PGDATABASE: restoredName };
    const target = new URL(url);
    target.pathname = "/" + restoredName;
    const restored = new PrismaClient({ datasourceUrl: target.href });
    try {
      // Truncation must fail before the database is populated.
      const damaged = join(tempRoot, "damaged.dump.cms");
      await writeFile(damaged, archived.subarray(0, archived.length - 20));
      await assert.rejects(restoreDatabase(damaged, destination));
      assert.deepEqual(await restored.$queryRaw`SELECT to_regclass('public."User"') IS NULL AS empty`, [{ empty: true }]);
      await restoreDatabase(file, destination);
      assert.equal((await restored.user.findUniqueOrThrow({ where: { id } })).email, user.email);
      assert.deepEqual(await restored.order.findUniqueOrThrow({ where: { id: order.id }, include: { payment: true } }), order);
      assert.deepEqual(await restored.order.findUniqueOrThrow({ where: { id: counter.id }, include: { items: true, payment: true } }), counter);
      assert.deepEqual(await restored.cashMovement.findUniqueOrThrow({ where: { id: returned.id }, include: { refundItems: true } }), returned);
      assert.equal((await restored.inventoryUnit.findUniqueOrThrow({ where: { id: unit.id } })).status, "QUARANTINE");
      assert.equal(await restored.auditLog.count({ where: { entityId: order.id } }), 1);
      const migrationCount = (await readdir("prisma/migrations", { withFileTypes: true })).filter(entry => entry.isDirectory()).length;
      assert.equal(await restored.$queryRaw`SELECT count(*) AS count FROM public._prisma_migrations`.then(rows => Number(rows[0].count)), migrationCount);
      await assert.rejects(restoreDatabase(file, destination), /vazio/);
      await assert.rejects(restoreDatabase(file, pg), /orla_restore/);
    } finally {
      await restored.$disconnect();
    }
  } finally {
    await Promise.all([app.$disconnect(), migrator.$disconnect()]);
  }
  console.info("Restore verificado com TLS, papeis separados, dados relacionais e rejeicao de arquivo danificado.");
}
