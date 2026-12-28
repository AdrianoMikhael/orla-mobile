import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { lockAuthUser } from "../auth/auth.shared.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import type { AccessContext } from "../auth/auth.tokens.js";

export const requestFields = {
  id: true, status: true, reason: true, requestedAt: true, reviewedAt: true, completedAt: true,
} as const;

export async function makeErasureRequest(tx: Prisma.TransactionClient, userId: string, actorUserId = userId) {
  const previous = await tx.privacyErasureRequest.findFirst({
    where: { userId, status: { in: ["REQUESTED", "DEFERRED"] } }, select: requestFields,
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
  });
  if (previous) return previous;
  const entry = await tx.privacyErasureRequest.create({ data: { userId }, select: requestFields });
  await tx.auditLog.create({ data: {
    actorUserId, action: actorUserId === userId ? "privacy.erasure.request" : "privacy.erasure.verified_intake",
    entity: "PrivacyErasureRequest", entityId: entry.id,
  } });
  return entry;
}

async function hasActiveOperations(tx: Prisma.TransactionClient, userId: string) {
  if (await tx.cashShift.findFirst({
    where: { cashierId: userId, OR: [{ closedAt: null }, { reviewedAt: null },
      { discrepancies: { some: { resolvedAt: null } } }] }, select: { id: true },
  })) return true;
  return Boolean(await tx.order.findFirst({
    where: { userId, OR: [
      { status: { in: ["PENDING_PAYMENT", "PAID", "PACKING", "READY_FOR_DELIVERY", "SHIPPED"] } },
      { returnRequest: { is: { status: "REQUESTED" } } },
      { payment: { is: { actions: { some: { status: { in: ["PENDING", "PROCESSING", "NEEDS_REVIEW"] } } } } } },
      { delivery: { is: { status: { in: ["REQUESTED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT"] } } } },
      { warrantyCases: { some: { status: { in: ["REQUESTED", "AWAITING_RECEIPT", "IN_REVIEW"] } } } },
    ] },
    select: { id: true },
  }));
}

async function minimizeAccount(tx: Prisma.TransactionClient, userId: string, now: Date, customer: boolean) {
  const orders = { userId };
  const threads = { OR: [{ createdById: userId }, { order: { is: orders } }] };
  if (customer) {
    await tx.conversation.updateMany({ where: threads, data: { title: null, titleCiphertext: null, closedAt: now } });
  }
  await tx.message.updateMany({
    where: customer ? { OR: [{ senderId: userId }, { conversation: threads }] } : { senderId: userId },
    data: { body: null, bodyCiphertext: null, metadata: Prisma.DbNull, deletedAt: now },
  });
  await tx.conversationParticipant.deleteMany({ where: customer ? { OR: [{ userId }, { conversation: threads }] } : { userId } });
  await tx.address.deleteMany({ where: { userId } });
  await tx.refreshSession.deleteMany({ where: { userId } });
  await tx.emailVerificationToken.deleteMany({ where: { userId } });
  await tx.passwordResetToken.deleteMany({ where: { userId } });
  await tx.privacyConsent.deleteMany({ where: { userId } });
  await tx.integrationJob.updateMany({
    where: { kind: "AUTH_EMAIL", referenceId: userId, status: { in: ["PENDING", "PROCESSING"] } },
    data: { payloadCiphertext: null, status: "DISCARDED", finishedAt: now, leaseId: null, leaseUntil: null },
  });
  if (customer) {
    await tx.payment.updateMany({ where: { order: orders }, data: { checkoutUrl: null, metadata: Prisma.DbNull } });
    await tx.delivery.updateMany({ where: { order: orders }, data: { trackingUrl: null, metadata: Prisma.DbNull } });
    await tx.orderReturn.updateMany({ where: { order: orders }, data: { reason: "", reasonCiphertext: null } });
    await tx.warrantyCase.updateMany({ where: { userId }, data: {
      reason: "REMOVIDO", resolution: null, reasonCiphertext: null, resolutionCiphertext: null,
    } });
    await tx.$executeRaw`UPDATE "Order" SET "addressSnapshot" = NULL, "addressCiphertext" = NULL,
      "idempotencyKey" = 'erased:' || id, "requestHash" = NULL, "updatedAt" = ${now} WHERE "userId" = ${userId}::uuid`;
  }
  await tx.auditLog.updateMany({ where: { actorUserId: userId }, data: { ipAddress: null } });
  await tx.user.update({
    where: { id: userId },
    data: {
      email: `${randomUUID()}@erased.orla.invalid`, name: "Conta excluida", phone: null, phoneCiphertext: null,
      passwordHash: "!disabled!", emailVerifiedAt: null, lastLoginAt: null, mfaSecretEncrypted: null,
      mfaLastUsedStep: null, mfaRecoveryHash: null, status: "BLOCKED", deletedAt: now,
    },
  });
}

export function reviewErasure(id: string, actor: AccessContext, input: {
  decision: "HOLD" | "COMPLETE"; releaseLegalHold?: boolean;
}) {
  return prisma.$transaction(async (tx) => {
    const target = await tx.privacyErasureRequest.findUnique({ where: { id }, select: { userId: true } });
    await lockStaffSession(tx, actor, ["ADMIN"], target?.userId);
    if (!target) throw new AppError(404, "ERASURE_NOT_FOUND", "Solicitacao nao encontrada.");
    const account = await lockAuthUser(tx, target.userId);
    if (!account || account.role === "ADMIN") {
      throw new AppError(409, "ERASURE_MANUAL_REVIEW", "Esta conta exige revisao separada.");
    }
    const entry = await tx.privacyErasureRequest.findUniqueOrThrow({ where: { id }, select: requestFields });
    if (entry.status === "COMPLETED") return entry;
    const now = new Date();
    let reason: "LEGAL_HOLD" | "ACTIVE_OPERATIONS" | null = null;
    if (input.decision === "HOLD" || (entry.reason === "LEGAL_HOLD" && !input.releaseLegalHold)) {
      reason = "LEGAL_HOLD";
    } else {
      // Match the order row lock used by returns, fulfillment and incoming payment/delivery events.
      await tx.$queryRaw`SELECT id FROM "Order" WHERE "userId" = ${account.id}::uuid ORDER BY id FOR UPDATE`;
      if ((account.role !== "CUSTOMER" && account.status !== "BLOCKED") || await hasActiveOperations(tx, account.id)) {
        reason = "ACTIVE_OPERATIONS";
      }
    }
    if (!reason) await minimizeAccount(tx, account.id, now, account.role === "CUSTOMER");
    const result = await tx.privacyErasureRequest.update({
      where: { id }, select: requestFields, data: {
        status: reason ? "DEFERRED" : "COMPLETED", reason, reviewedAt: now, completedAt: reason ? null : now,
      },
    });
    await tx.auditLog.create({ data: {
      actorUserId: actor.userId, action: reason ? "privacy.erasure.defer" : "privacy.erasure.complete",
      entity: "PrivacyErasureRequest", entityId: id, metadata: reason ? { reason } : undefined,
    } });
    return result;
  }, { timeout: 20_000 });
}
