import { type Prisma, UserRole } from "@prisma/client";
import argon2 from "argon2";
import { generateSecret, generateURI, verify } from "otplib";
import { decryptField, encryptField, randomToken, sha256 } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { revokeUserSessions } from "./auth.sessions.js";
import { isActive, lockAuthUser } from "./auth.shared.js";

async function newAuthenticator(tx: Prisma.TransactionClient, user: { id: string; email: string }, action: string) {
  const secret = generateSecret();
  const recoveryCode = randomToken(32);
  const uri = generateURI({ issuer: "Orla", label: user.email, secret });
  await tx.user.update({
    where: { id: user.id }, data: {
      mfaSecretEncrypted: encryptField(secret), mfaLastUsedStep: null, mfaRecoveryHash: sha256(recoveryCode),
    },
  });
  await revokeUserSessions(tx, user.id);
  await tx.auditLog.create({
    data: { action, entity: "User", entityId: user.id, metadata: { method: "operator_cli" } },
  });
  return { secret, uri, recoveryCode };
}

export async function enrollAdminAuthenticator(email: string) {
  const account = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  const unavailable = new AppError(409, "MFA_ENROLLMENT_UNAVAILABLE", "O cadastro exige um administrador ativo sem autenticador.");
  if (!account) throw unavailable;
  return prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, account.id);
    if (!user || user.email !== email || !isActive(user) || user.role !== UserRole.ADMIN || user.mfaSecretEncrypted) {
      throw unavailable;
    }
    return newAuthenticator(tx, user, "auth.mfa.enroll");
  });
}

export async function recoverAdminAuthenticator(input: { email: string; password: string; proof: string; issueCode?: boolean }) {
  const invalid = new AppError(401, "INVALID_MFA_RECOVERY", "A senha ou a prova de recuperacao e invalida.");
  const account = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, passwordHash: true, role: true, status: true, deletedAt: true },
  });
  if (!account || account.role !== "ADMIN" || !isActive(account) || !await argon2.verify(account.passwordHash, input.password)) {
    throw invalid;
  }
  return prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, account.id);
    if (!user || !isActive(user) || user.role !== "ADMIN" || !user.mfaSecretEncrypted
      || user.email !== input.email || user.passwordHash !== account.passwordHash) throw invalid;
    if (!input.issueCode) {
      if (user.mfaRecoveryHash !== sha256(input.proof)) throw invalid;
      return newAuthenticator(tx, user, "auth.mfa.recover");
    }
    const result = await verify({ secret: decryptField(user.mfaSecretEncrypted), token: input.proof, epochTolerance: 30 });
    if (!result.valid || !("timeStep" in result) || result.timeStep <= (user.mfaLastUsedStep ?? -1)) throw invalid;
    const recoveryCode = randomToken(32);
    await tx.user.update({
      where: { id: user.id }, data: { mfaRecoveryHash: sha256(recoveryCode), mfaLastUsedStep: result.timeStep },
    });
    await tx.auditLog.create({
      data: { action: "auth.mfa.recovery.rotate", entity: "User", entityId: user.id, metadata: { method: "operator_cli" } },
    });
    return { recoveryCode };
  });
}
