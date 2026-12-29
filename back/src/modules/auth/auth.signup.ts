import { randomUUID, timingSafeEqual } from "node:crypto";
import { type Prisma, UserRole, UserStatus } from "@prisma/client";
import { env } from "../../config/env.js";
import { sha256 } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { issueCode } from "./auth.codes.js";
import { hashPassword } from "./auth.shared.js";

/** Quantas contas de proprietario o sistema aceita. Bloqueada conta; cadastro sem e-mail confirmado, nao. */
export const accountLimit = 2;
const owners = { role: UserRole.ADMIN, deletedAt: null, status: { not: UserStatus.PENDING_VERIFICATION } };
export const signupClosed = () => new AppError(403, "SIGNUP_CLOSED", "O cadastro de contas esta fechado.");

/** Conta os proprietarios com a fila travada: dois cadastros ao mesmo tempo nao passam do limite. */
export async function lockOwners(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT true FROM pg_advisory_xact_lock(hashtextextended('owner-accounts', 0::bigint))`;
  return tx.user.count({ where: owners });
}

// O cadastro depende do codigo da loja e do e-mail, que confirma quem se cadastra.
const configured = Boolean(env.SIGNUP_CODE) && env.EMAIL_PROVIDER !== "none";

export async function signupStatus() {
  if (!configured) return { open: false, first: false };
  const count = await prisma.user.count({ where: owners });
  return { open: count < accountLimit, first: count === 0 };
}

export async function signup(input: { name: string; email: string; password: string; setupCode: string; ipAddress?: string }) {
  if (!configured) throw signupClosed();
  if (!timingSafeEqual(Buffer.from(sha256(input.setupCode)), Buffer.from(sha256(env.SIGNUP_CODE)))) {
    throw new AppError(403, "INVALID_SETUP_CODE", "Codigo da loja incorreto.");
  }
  const passwordHash = await hashPassword(input.password);
  return prisma.$transaction(async (tx) => {
    if (await lockOwners(tx) >= accountLimit) throw signupClosed();
    const existing = await tx.user.findUnique({ where: { email: input.email }, select: { id: true, role: true, status: true, deletedAt: true } });
    if (existing && (existing.role !== UserRole.ADMIN || existing.status !== UserStatus.PENDING_VERIFICATION || existing.deletedAt)) {
      throw new AppError(409, "EMAIL_IN_USE", "Este e-mail ja esta cadastrado.");
    }
    const id = existing?.id ?? randomUUID();
    if (existing) await tx.user.update({ where: { id }, data: { name: input.name, passwordHash } });
    else {
      await tx.user.create({ data: {
        id, name: input.name, email: input.email, passwordHash, role: UserRole.ADMIN, status: UserStatus.PENDING_VERIFICATION,
      } });
    }
    return issueCode(tx, id, "SIGNUP");
  });
}
