import { z } from "zod";
import { prisma } from "../src/lib/prisma.js";
import { AppError } from "../src/middlewares/errors.js";
import { enrollAdminAuthenticator } from "../src/modules/auth/auth.mfa.js";

try {
  const email = z.string().trim().toLowerCase().pipe(z.email()).safeParse(process.argv[2]);
  if (!email.success) throw new AppError(400, "INVALID_EMAIL", "Uso: npm run auth:enroll-admin -- email-do-administrador");
  const { secret, uri, recoveryCode } = await enrollAdminAuthenticator(email.data);
  console.log("Adicione uma conta de código baseado em tempo (TOTP) no seu aplicativo autenticador.");
  console.log("Use a chave manual ou importe a URI em um aplicativo compatível. Guarde a saída com segurança.");
  console.log(`Chave manual: ${secret}`);
  console.log(`URI: ${uri}`);
  console.log(`Codigo de recuperacao de uso unico: ${recoveryCode}`);
} catch (error) {
  console.error(error instanceof AppError ? error.message : "Falha ao cadastrar o autenticador.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
