import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";

export async function runPrivacyRetention(input: { apply?: boolean; days: number; now?: Date }) {
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > 3650) throw new Error("Prazo invalido.");
  const now = input.now ?? new Date();
  const cutoff = new Date(now.getTime() - input.days * 86_400_000);
  const held = { erasureRequests: { some: { status: "DEFERRED", reason: "LEGAL_HOLD" } } } as const;
  const accountEvidence = { user: { NOT: held } };
  const audit = {
    createdAt: { lt: cutoff }, ipAddress: { not: null },
    OR: [{ actorUserId: null }, { actor: { is: { NOT: held } } }],
  } satisfies Prisma.AuditLogWhereInput;
  const sessions = {
    ...accountEvidence, OR: [{ revokedAt: { lt: cutoff } }, { expiresAt: { lt: cutoff } }],
  };
  const expired = { ...accountEvidence, expiresAt: { lt: cutoff } };
  const throttle = { windowEndsAt: { lt: cutoff } };
  const authMail = {
    kind: "AUTH_EMAIL", status: { in: ["COMPLETED", "FAILED", "DISCARDED"] }, finishedAt: { lt: cutoff },
    payloadCiphertext: { not: null },
  } satisfies Prisma.IntegrationJobWhereInput;
  const processedWebhook = {
    status: { in: ["PROCESSED", "IGNORED"] }, processedAt: { lt: cutoff }, payload: { not: {} },
  } satisfies Prisma.WebhookEventWhereInput;
  // Webhook/order evidence can be needed for a legal hold. Keep the envelopes and states, and skip cleanup
  // for this group while any linked dispute is on hold because older events may lack an order UUID.
  return prisma.$transaction(async (tx) => {
    const hasLegalHold = await tx.privacyErasureRequest.count({ where: { status: "DEFERRED", reason: "LEGAL_HOLD" } }) > 0;
    if (!input.apply) return {
      mode: "preview", cutoff, hasLegalHold,
      auditIps: await tx.auditLog.count({ where: audit }),
      sessions: await tx.refreshSession.count({ where: sessions }),
      verificationTokens: await tx.emailVerificationToken.count({ where: expired }),
      resetTokens: await tx.passwordResetToken.count({ where: expired }),
      loginThrottle: await tx.loginThrottle.count({ where: throttle }),
      emailPayloads: hasLegalHold ? 0 : await tx.integrationJob.count({ where: authMail }),
      webhookPayloads: hasLegalHold ? 0 : await tx.webhookEvent.count({ where: processedWebhook }),
    };
    return {
      mode: "apply", cutoff, hasLegalHold,
      auditIps: (await tx.auditLog.updateMany({ where: audit, data: { ipAddress: null } })).count,
      sessions: (await tx.refreshSession.deleteMany({ where: sessions })).count,
      verificationTokens: (await tx.emailVerificationToken.deleteMany({ where: expired })).count,
      resetTokens: (await tx.passwordResetToken.deleteMany({ where: expired })).count,
      loginThrottle: (await tx.loginThrottle.deleteMany({ where: throttle })).count,
      emailPayloads: hasLegalHold ? 0 : (await tx.integrationJob.updateMany({ where: authMail, data: { payloadCiphertext: null } })).count,
      webhookPayloads: hasLegalHold ? 0 : (await tx.webhookEvent.updateMany({ where: processedWebhook, data: { payload: {} } })).count,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
}
