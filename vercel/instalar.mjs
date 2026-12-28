// Instala e compila o servidor antes de a Vercel montar a funcao; instala tambem as telas.
import { execSync } from "node:child_process";
const run = (command, cwd) => execSync(command, { cwd, stdio: "inherit" });
run("npm ci --include=dev --no-audit --no-fund", "back");
run("npx prisma generate", "back");
run("npm run build", "back");
run("npm ci --include=dev --no-audit --no-fund", "app");
