import argon2 from "argon2";
import { type Prisma, UserStatus } from "@prisma/client";
import { AppError } from "../../middlewares/errors.js";

export const publicUser = { id: true, name: true, email: true, role: true, status: true } as const;

export function hashPassword(password: string) {
  return argon2.hash(password, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 });
}

export function isActive(user: { status: UserStatus; deletedAt: Date | null }) {
  return user.status === UserStatus.ACTIVE && !user.deletedAt;
}

// Serialize credential and staff writes while allowing foreign-key checks to take a key-share lock.
export async function lockAuthUser(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
  return tx.user.findUnique({ where: { id: userId } });
}

export function auditAuth(tx: Prisma.TransactionClient, input: {
  action: string;
  userId?: string;
  sessionId?: string;
  ipAddress?: string;
  reason?: string;
}) {
  return tx.auditLog.create({
    data: {
      actorUserId: input.userId,
      action: input.action,
      entity: input.sessionId ? "RefreshSession" : "User",
      entityId: input.sessionId ?? input.userId,
      ipAddress: input.ipAddress,
      metadata: input.reason ? { reason: input.reason } : undefined,
    },
  });
}

export function invalidRefresh() {
  return new AppError(401, "INVALID_REFRESH_TOKEN", "Sessao invalida ou expirada.");
}
