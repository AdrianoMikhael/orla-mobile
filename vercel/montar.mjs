// Aplica as migracoes (so na publicacao de producao) e gera as telas.
import { execSync } from "node:child_process";
if (process.env.VERCEL_ENV === "production") {
  // Migracao pede conexao direta, sem o agrupador do Neon.
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) throw new Error("Ligue um banco PostgreSQL ao projeto antes de publicar (DATABASE_URL).");
  // O Prisma so exige que a variavel exista e aponte para outro banco; publicar nao abre conexao com ele.
  const shadow = Object.assign(new URL(url), { pathname: "/sombra_sem_uso" }).href;
  execSync("npx prisma migrate deploy", { cwd: "back", stdio: "inherit", env: { ...process.env, DATABASE_URL: url, SHADOW_DATABASE_URL: shadow } });
}
execSync("npm run build", { cwd: "app", stdio: "inherit" });
