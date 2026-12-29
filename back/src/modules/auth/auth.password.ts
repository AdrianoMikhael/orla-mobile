import argon2 from "argon2";
import { type Prisma } from "@prisma/client";
import { emailGateway } from "../../integrations/gateways.js";
import { queuePasswordNotice } from "../../integrations/integration.queue.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { issueCode, useCode } from "./auth.codes.js";
import { revokeUserSessions } from "./auth.sessions.js";
import { auditAuth, hashPassword, isActive, lockAuthUser } from "./auth.shared.js";
import { canSignIn } from "./auth.roles.js";

const codesPerDay = 5;
const recoveryIntervalMs = 60_000;

export async function requestPasswordReset(email: string) {
  // Vem antes de procurar a conta: a resposta e a mesma para qualquer e-mail.
  if (emailGateway.name === "none") {
    throw new AppError(503, "EMAIL_NOT_CONFIGURED", "O envio de e-mail ainda nao foi configurado.");
  }
  const account = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (!account) return;
  await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, account.id);
    if (!user || !isActive(user) || !canSignIn(user.role) || user.email !== email || !user.emailVerifiedAt) return;
    const day = await tx.loginChallenge.findMany({
      where: { userId: user.id, purpose: "RESET", createdAt: { gt: new Date(Date.now() - 86_400_000) } }, select: { createdAt: true },
    });
    // Seis numeros se adivinham com tentativas de sobra: cinco codigos por dia, cinco tentativas em cada um.
    if (day.length >= codesPerDay || day.some(({ createdAt }) => createdAt.getTime() > Date.now() - recoveryIntervalMs)) return;
    await issueCode(tx, user.id, "RESET");
  });
}

async function replacePassword(tx: Prisma.TransactionClient, userId: string, passwordHash: string) {
  const now = new Date();
  await tx.user.update({ where: { id: userId }, data: { passwordHash } });
  await tx.loginChallenge.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  await revokeUserSessions(tx, userId);
  await queuePasswordNotice(tx, userId);
}

export async function resetPassword(input: { email: string; code: string; newPassword: string; ipAddress?: string }) {
  // O mesmo erro, no mesmo tempo, para codigo errado e para e-mail sem conta.
  const invalid = new AppError(400, "INVALID_RESET_CODE", "Codigo incorreto, vencido ou ja usado.");
  const passwordHash = await hashPassword(input.newPassword);
  const account = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (!account) throw invalid;
  const done = await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, account.id);
    if (!user || !isActive(user) || !canSignIn(user.role) || user.email !== input.email || !user.emailVerifiedAt) return false;
    const challenge = await tx.loginChallenge.findFirst({
      where: { userId: user.id, purpose: "RESET", usedAt: null }, orderBy: { createdAt: "desc" },
    });
    if (!await useCode(tx, challenge, input.code)) {
      await auditAuth(tx, { action: "auth.password.reset.failure", userId: user.id, ipAddress: input.ipAddress, reason: "code" });
      return false;
    }
    await replacePassword(tx, user.id, passwordHash);
    await auditAuth(tx, { action: "auth.password.reset", userId: user.id, ipAddress: input.ipAddress });
    return true;
  });
  if (!done) throw invalid;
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
