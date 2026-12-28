import { createRequire } from "node:module";
import { join } from "node:path";

const { PrismaClient } = createRequire(join(process.cwd(), "package.json"))("@prisma/client");
const client = new PrismaClient();
try {
  await client.$transaction([
    client.$executeRaw`REVOKE ALL ON TABLE public._prisma_migrations FROM orla_app`,
    client.$executeRaw`REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public."AuditLog" FROM orla_app`,
    client.$executeRaw`REVOKE DELETE, TRUNCATE ON TABLE public."Invoice", public."StoreProfile" FROM orla_app`,
    client.$executeRaw`GRANT UPDATE ("ipAddress") ON TABLE public."AuditLog" TO orla_app`,
  ]);
} catch {
  console.error("Falha ao restringir permissoes do banco apos a migracao.");
  process.exitCode = 1;
} finally {
  await client.$disconnect();
}
