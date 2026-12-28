import { readFile } from "node:fs/promises";
import { z } from "zod";
import { prisma } from "../src/lib/prisma.js";
import { AppError } from "../src/middlewares/errors.js";
import { recoverAdminAuthenticator } from "../src/modules/auth/auth.mfa.js";

try {
  const mode = z.enum(["recover", "issue-code"]).parse(process.argv[2] ?? "recover");
  const file = process.env.ORLA_ADMIN_RECOVERY_FILE;
  if (!file) throw new AppError(400, "MFA_FILE_REQUIRED", "Defina ORLA_ADMIN_RECOVERY_FILE para um arquivo de segredo privado.");
  const input = z.object({
    email: z.string().trim().toLowerCase().pipe(z.email()),
    password: z.string().min(1).max(128),
    proof: z.string().regex(mode === "recover" ? /^[A-Za-z0-9_-]{43}$/ : /^\d{6}$/),
  }).parse(JSON.parse(await readFile(file, "utf8")));
  const result = await recoverAdminAuthenticator({ ...input, issueCode: mode === "issue-code" });
  if ("uri" in result) {
    console.log(`Chave manual: ${result.secret}`);
    console.log(`URI: ${result.uri}`);
  }
  console.log(`Codigo de recuperacao de uso unico: ${result.recoveryCode}`);
} catch (error) {
  console.error(error instanceof AppError ? error.message : "Falha ao processar a recuperacao em terminal privado.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
