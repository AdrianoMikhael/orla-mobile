import { readFile } from "node:fs/promises";
import { z } from "zod";
import { prisma } from "../src/lib/prisma.js";
import { AppError } from "../src/middlewares/errors.js";
import { email, password } from "../src/modules/auth/auth.schemas.js";
import { accountLimit, lockOwners } from "../src/modules/auth/auth.signup.js";
import { hashPassword } from "../src/modules/auth/auth.shared.js";

try {
  const owner = z.object({
    email: email.refine((value) => !value.endsWith("@erased.orla.invalid")),
    name: z.string().trim().min(2).max(160),
    passwordFile: z.string().min(1),
  }).safeParse({
    email: process.env.ORLA_OWNER_EMAIL, name: process.env.ORLA_OWNER_NAME,
    passwordFile: process.env.ORLA_OWNER_PASSWORD_FILE,
  });
  if (!owner.success) {
    throw new AppError(400, "OWNER_CONFIGURATION", "Defina ORLA_OWNER_EMAIL, ORLA_OWNER_NAME e ORLA_OWNER_PASSWORD_FILE.");
  }
  const secret = password.safeParse((await readFile(owner.data.passwordFile, "utf8")).replace(/\r?\n$/, ""));
  if (!secret.success) throw new AppError(400, "INVALID_OWNER_PASSWORD", "Use uma senha que atenda a politica da Planeta Imports.");
  if (await prisma.user.findUnique({ where: { email: owner.data.email }, select: { id: true } })) {
    throw new AppError(409, "EMAIL_IN_USE", "Este e-mail ja pertence a uma conta.");
  }
  const passwordHash = await hashPassword(secret.data);
  await prisma.$transaction(async (tx) => {
    if (await lockOwners(tx) >= accountLimit) throw new AppError(409, "ACCOUNT_LIMIT", `O sistema aceita ${accountLimit} contas de proprietario, e elas ja existem.`);
    const user = await tx.user.create({
      data: {
        email: owner.data.email, name: owner.data.name, passwordHash,
        status: "ACTIVE", role: "ADMIN", emailVerifiedAt: new Date(),
      },
      select: { id: true },
    });
    await tx.auditLog.create({
      data: { action: "staff.owner.create", entity: "User", entityId: user.id, metadata: { method: "operator_cli" } },
    });
  });
  console.log("Conta de proprietario criada. Entre com o e-mail e a senha.");
} catch (error) {
  console.error(error instanceof AppError ? error.message : "Falha ao criar o proprietario.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
