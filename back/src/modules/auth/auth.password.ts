import argon2 from "argon2";
import { type Prisma } from "@prisma/client";
import { emailGateway } from "../../integrations/gateways.js";
import { queueAuthEmail, queuePasswordNotice } from "../../integrations/integration.queue.js";
import { randomToken, sha256 } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { revokeUserSessions } from "./auth.sessions.js";
import { auditAuth, hashPassword, isActive, lockAuthUser } from "./auth.shared.js";
import { canSignIn } from "./auth.roles.js";

const resetLifetimeMinutes = 20;
const recoveryIntervalMs = 60_000;

export async function requestPasswordReset(email: string) {
  // Vem antes de procurar a conta: a resposta e a mesma para qualquer e-mail.
  if (emailGateway.name === "none") {
    throw new AppError(503, "EMAIL_NOT_CONFIGURED", "O envio de e-mail ainda nao foi configurado.");
  }
  const account = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!account) return;
  const token = randomToken();
  await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, account.id);
    if (!user || !isActive(user) || !canSignIn(user.role) || user.email !== email || !user.emailVerifiedAt) return;
    const now = new Date();
    const recent = await tx.passwordResetToken.findFirst({
      where: { userId: user.id, createdAt: { gt: new Date(now.getTime() - recoveryIntervalMs) } },
      select: { tokenHash: true },
    });
    if (recent) return;
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now },
    });
    const expiresAt = new Date(now.getTime() + resetLifetimeMinutes * 60_000);
    await tx.passwordResetToken.create({ data: { tokenHash: sha256(token), userId: user.id, expiresAt } });
    await queueAuthEmail(tx, { userId: user.id, purpose: "reset-password", token, expiresAt });
  });
}

async function replacePassword(tx: Prisma.TransactionClient, userId: string, passwordHash: string) {
  const now = new Date();
  await tx.user.update({ where: { id: userId }, data: { passwordHash } });
  await tx.passwordResetToken.updateMany({
    where: { userId, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now },
  });
  await tx.loginChallenge.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  await revokeUserSessions(tx, userId);
  await queuePasswordNotice(tx, userId);
}

export async function resetPassword(input: { token: string; newPassword: string; ipAddress?: string }) {
  const tokenHash = sha256(input.token);
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  const invalid = new AppError(400, "INVALID_RESET_TOKEN", "Codigo invalido ou expirado.");
  if (!record || record.usedAt || record.expiresAt <= new Date()) throw invalid;
  const passwordHash = await hashPassword(input.newPassword);
  await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, record.userId);
    if (!user || !isActive(user) || !canSignIn(user.role) || !user.emailVerifiedAt) throw invalid;
    const now = new Date();
    const used = await tx.passwordResetToken.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now },
    });
    if (!used.count) throw invalid;
    await replacePassword(tx, user.id, passwordHash);
    await auditAuth(tx, { action: "auth.password.reset", userId: user.id, ipAddress: input.ipAddress });
  });
}

export async function changePassword(input: {
  userId: string; sessionId: string; currentPassword: string; newPassword: string; ipAddress?: string;
}) {
  const account = await prisma.user.findUnique({
    where: { id: input.userId }, select: { passwordHash: true },
  });
  if (!account || !await argon2.verify(account.passwordHash, input.currentPassword)) {
    throw new AppError(401, "INVALID_CURRENT_PASSWORD", "Senha atual invalida.");
  }
  const passwordHash = await hashPassword(input.newPassword);
  await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, input.userId);
    const session = await tx.refreshSession.findUnique({ where: { id: input.sessionId } });
    if (!user || !isActive(user) || user.passwordHash !== account.passwordHash
      || !session || session.userId !== user.id || session.revokedAt || session.expiresAt <= new Date()) {
      throw new AppError(401, "INVALID_TOKEN", "Token invalido ou expirado.");
    }
    await replacePassword(tx, user.id, passwordHash);
    await auditAuth(tx, { action: "auth.password.change", userId: user.id, sessionId: session.id, ipAddress: input.ipAddress });
  });
}
