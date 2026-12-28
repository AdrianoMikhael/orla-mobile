import { type Prisma, UserRole } from "@prisma/client";
import { env } from "../../config/env.js";
import { randomToken, sha256 } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { auditAuth, invalidRefresh, isActive, lockAuthUser } from "./auth.shared.js";
import { signAccessToken } from "./auth.tokens.js";
import { canSignIn } from "./auth.roles.js";

const dayMs = 86_400_000;

export async function startSession(tx: Prisma.TransactionClient, input: {
  userId: string;
  role: UserRole;
  mfaVerifiedAt?: Date;
  ipAddress?: string;
  userAgent?: string;
}) {
  const refreshToken = randomToken();
  const session = await tx.refreshSession.create({
    data: {
      userId: input.userId, tokenHash: sha256(refreshToken), ipAddress: input.ipAddress,
      userAgent: input.userAgent?.slice(0, 500), mfaVerifiedAt: input.mfaVerifiedAt,
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * dayMs),
    },
  });
  await auditAuth(tx, { action: "auth.login.success", userId: input.userId, sessionId: session.id, ipAddress: input.ipAddress });
  const accessToken = await signAccessToken({ userId: input.userId, role: input.role, sessionId: session.id });
  return { accessToken, refreshToken, expiresAt: session.expiresAt };
}

async function findSessionId(tx: Prisma.TransactionClient, tokenHash: string) {
  const current = await tx.refreshSession.findUnique({ where: { tokenHash }, select: { id: true, userId: true } });
  if (current) return current;
  const used = await tx.usedRefreshToken.findUnique({
    where: { tokenHash }, select: { session: { select: { id: true, userId: true } } },
  });
  return used?.session;
}

export async function refresh(rawToken: string, ipAddress?: string) {
  const tokenHash = sha256(rawToken);
  const result = await prisma.$transaction(async (tx) => {
    const match = await findSessionId(tx, tokenHash);
    if (!match) return null;
    const user = await lockAuthUser(tx, match.userId);
    const session = await tx.refreshSession.findUnique({ where: { id: match.id } });
    if (!user || !session || session.revokedAt || session.expiresAt <= new Date()) return null;
    if (session.tokenHash !== tokenHash) {
      await tx.refreshSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      await auditAuth(tx, { action: "auth.refresh.reuse", userId: user.id, sessionId: session.id, ipAddress });
      return null;
    }
    if (!isActive(user) || !canSignIn(user.role)
      || (user.role === UserRole.ADMIN && (!session.mfaVerifiedAt || !user.mfaSecretEncrypted))) {
      return null;
    }
    const refreshToken = randomToken();
    await tx.usedRefreshToken.create({ data: { tokenHash, sessionId: session.id } });
    await tx.refreshSession.update({ where: { id: session.id }, data: { tokenHash: sha256(refreshToken) } });
    const accessToken = await signAccessToken({ userId: user.id, role: user.role, sessionId: session.id });
    return { accessToken, refreshToken, expiresAt: session.expiresAt };
  });
  if (!result) throw invalidRefresh();
  return result;
}

export async function logout(rawToken?: string, ipAddress?: string) {
  if (!rawToken) return;
  await prisma.$transaction(async (tx) => {
    const match = await findSessionId(tx, sha256(rawToken));
    if (!match || !await lockAuthUser(tx, match.userId)) return;
    const updated = await tx.refreshSession.updateMany({
      where: { id: match.id, revokedAt: null }, data: { revokedAt: new Date() },
    });
    if (updated.count) {
      await auditAuth(tx, { action: "auth.logout", userId: match.userId, sessionId: match.id, ipAddress });
    }
  });
}

export function revokeUserSessions(tx: Prisma.TransactionClient, userId: string) {
  return tx.refreshSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}
