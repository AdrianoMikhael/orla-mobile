import type { Prisma, UserRole } from "@prisma/client";
import { queueAuthEmail } from "../../integrations/integration.queue.js";
import { randomToken, sha256 } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { auditAuth, hashPassword, isActive, lockAuthUser, publicUser } from "./auth.shared.js";
import { assertAccessSession, type AccessContext } from "./auth.tokens.js";

let invitationPasswordHash: Promise<string> | undefined;

// Take the same user lock used by role, password and session mutations.
// Pass `otherUserId` when the work also locks another account: both are taken in ID order, so two
// owners acting on each other wait in line instead of deadlocking.
export async function lockStaffSession(
  tx: Prisma.TransactionClient, actor: AccessContext, roles: readonly UserRole[], otherUserId?: string,
) {
  if (otherUserId) {
    for (const id of [actor.userId.toLowerCase(), otherUserId.toLowerCase()].sort()) await lockAuthUser(tx, id);
  }
  const user = await lockAuthUser(tx, actor.userId);
  if (!user || !roles.includes(user.role) || !isActive(user)) {
    throw new AppError(403, "FORBIDDEN", "Voce nao tem permissao para esta acao.");
  }
  const session = await tx.refreshSession.findUnique({
    where: { id: actor.sessionId }, select: { userId: true, expiresAt: true, revokedAt: true },
  });
  assertAccessSession(actor, session && { ...session, user });
}

export async function inviteStaff(
  input: { name: string; email: string; role: "STAFF" | "MANAGER" },
  actor: AccessContext, ipAddress?: string,
) {
  const passwordHash = await (invitationPasswordHash ??= hashPassword(randomToken()));
  const token = randomToken();
  return prisma.$transaction(async (tx) => {
    const existing = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } });
    await lockStaffSession(tx, actor, ["ADMIN"], existing?.id);
    const now = new Date();
    const account = existing && await lockAuthUser(tx, existing.id);
    if (existing && (!account || account.deletedAt || account.emailVerifiedAt || account.role !== input.role)) {
      throw new AppError(409, "STAFF_INVITATION_CONFLICT", "Este e-mail ja pertence a outra conta.");
    }
    if (account && await tx.emailVerificationToken.findFirst({
      where: { userId: account.id, usedAt: null, createdAt: { gt: new Date(now.getTime() - 60_000) } },
      select: { id: true },
    })) {
      throw new AppError(429, "INVITATION_RECENT", "Aguarde um minuto antes de reenviar o convite.");
    }
    const user = account
      ? await tx.user.update({
          where: { id: account.id }, data: { name: input.name, status: "PENDING_VERIFICATION" }, select: publicUser,
        })
      : await tx.user.create({ data: { ...input, passwordHash, status: "PENDING_VERIFICATION" }, select: publicUser });
    await tx.emailVerificationToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
    const expiresAt = new Date(now.getTime() + 86_400_000);
    await tx.emailVerificationToken.create({ data: { tokenHash: sha256(token), userId: user.id, expiresAt } });
    await queueAuthEmail(tx, { userId: user.id, purpose: "staff-invitation", token, expiresAt });
    await tx.auditLog.create({
      data: { actorUserId: actor.userId, action: "staff.invite", entity: "User", entityId: user.id, ipAddress, metadata: { role: user.role } },
    });
    return user;
  });
}

export async function acceptStaffInvitation(input: { token: string; newPassword: string; ipAddress?: string }) {
  const invalid = new AppError(400, "INVALID_INVITATION", "Convite invalido, expirado ou ja utilizado.");
  const record = await prisma.emailVerificationToken.findUnique({ where: { tokenHash: sha256(input.token) } });
  if (!record || record.usedAt || record.expiresAt <= new Date()) throw invalid;
  const passwordHash = await hashPassword(input.newPassword);
  await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, record.userId);
    if (!user || user.deletedAt || user.emailVerifiedAt || user.status !== "PENDING_VERIFICATION"
      || (user.role !== "STAFF" && user.role !== "MANAGER")) throw invalid;
    const now = new Date();
    const used = await tx.emailVerificationToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now },
    });
    if (!used.count) throw invalid;
    await tx.user.update({
      where: { id: user.id }, data: { passwordHash, emailVerifiedAt: now, status: "ACTIVE" },
    });
    await auditAuth(tx, { action: "staff.invitation.accept", userId: user.id, ipAddress: input.ipAddress });
  });
}
