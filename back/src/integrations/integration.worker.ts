import { randomUUID } from "node:crypto";
import { type IntegrationJob, type Prisma } from "@prisma/client";
import { z } from "zod";
import { env } from "../config/env.js";
import { decryptField, sha256 } from "../lib/crypto.js";
import { logger } from "../lib/logger.js";
import { runWithWorkerLease } from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { readOrderAddress, readUserPhone } from "../lib/private-fields.js";
import { lockOrder } from "../modules/orders/orders.state.js";
import { canSignIn } from "../modules/auth/auth.roles.js";
import { observeWorker, queueAttempts } from "../monitoring/metrics.js";
import { deliveryGateway, emailGateway } from "./gateways.js";
import { GatewayError, nextAttempt, providerResult, withDeadline } from "./transport.js";

const maxAttempts = 5;
const emailPayload = z.discriminatedUnion("purpose", [
  z.object({
    purpose: z.enum(["verify-email", "reset-password", "staff-invitation"]),
    token: z.string().regex(/^[A-Za-z0-9_-]{64}$/),
  }),
  z.object({ purpose: z.literal("password-changed") }),
  z.object({ purpose: z.literal("access-code"), challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) }),
]);
const dispatchPayload = z.object({ packageWeight: z.enum(["1kg", "5kg", "10kg"]).optional() });
const destinationSchema = z.object({
  postalCode: z.string(), street: z.string(), number: z.string(), city: z.string(), state: z.string(),
  district: z.string().optional(), country: z.string().optional(), complement: z.string().optional(),
  recipient: z.string().optional(), recipientPhone: z.string().optional(),
});

function due(now: Date): Prisma.IntegrationJobWhereInput {
  return { OR: [
    { status: "PENDING", OR: [{ nextAttemptAt: { lte: now } }, { expiresAt: { lte: now } }] },
    { status: "PROCESSING", leaseUntil: { lte: now } },
  ] };
}

function decode(job: IntegrationJob): unknown {
  try {
    if (!job.payloadCiphertext) throw new Error();
    return JSON.parse(decryptField(job.payloadCiphertext));
  } catch {
    throw new GatewayError("BAD_RESPONSE");
  }
}

async function sendPasswordNotice(job: IntegrationJob) {
  const user = await prisma.user.findUnique({ where: { id: job.referenceId }, select: { email: true, status: true, deletedAt: true, role: true } });
  if (!user || user.deletedAt || user.status !== "ACTIVE" || !canSignIn(user.role)) return false;
  await withDeadline((signal) => emailGateway.send({
    to: user.email, messageId: job.id, signal, subject: "Sua senha da Orla foi trocada",
    text: `A senha da sua conta foi trocada e todos os aparelhos sairam do sistema. Se nao foi voce, crie outra senha agora: ${env.frontendUrls[0]}/esqueci`,
  }), env.INTEGRATION_TIMEOUT_MS);
  return true;
}

async function sendAccessCode(job: IntegrationJob, { challengeId, code }: { challengeId: string; code: string }) {
  const challenge = await prisma.loginChallenge.findFirst({
    where: { id: challengeId, userId: job.referenceId, usedAt: null, expiresAt: { gt: new Date() } },
    select: { purpose: true, user: { select: { email: true, status: true, deletedAt: true, role: true } } },
  });
  const signup = challenge?.purpose === "SIGNUP";
  if (!challenge || challenge.user.deletedAt || !canSignIn(challenge.user.role)
    || challenge.user.status !== (signup ? "PENDING_VERIFICATION" : "ACTIVE")) return false;
  await withDeadline((signal) => emailGateway.send({
    to: challenge.user.email, messageId: job.id, signal,
    subject: signup ? "Codigo para criar sua conta na Orla" : "Codigo para entrar na Orla",
    text: `Seu codigo: ${code}\n\nEle vale por 10 minutos e serve uma unica vez. Nao passe para ninguem.\n\n`
      + (signup ? "Se voce nao pediu uma conta, ignore esta mensagem." : `Se nao foi voce, alguem sabe a sua senha. Troque agora: ${env.frontendUrls[0]}/esqueci`),
  }), env.INTEGRATION_TIMEOUT_MS);
  return true;
}

async function sendAuthEmail(job: IntegrationJob, payload: unknown) {
  if (job.provider !== emailGateway.name) throw new GatewayError("NOT_CONFIGURED");
  const message = providerResult(emailPayload, payload);
  if (message.purpose === "password-changed") return sendPasswordNotice(job);
  if (message.purpose === "access-code") return sendAccessCode(job, message);
  const { purpose, token } = message;
  const tokenHash = sha256(token);
  const eligibility = { tokenHash, userId: job.referenceId, usedAt: null, expiresAt: { gt: new Date() } };
  const fields = { user: { select: { email: true, status: true, deletedAt: true, role: true } } } as const;
  const invitation = purpose === "staff-invitation";
  const verification = purpose !== "reset-password";
  const record = verification
    ? await prisma.emailVerificationToken.findFirst({ where: eligibility, select: fields })
    : await prisma.passwordResetToken.findFirst({ where: eligibility, select: fields });
  if (!record || record.user.deletedAt || !canSignIn(record.user.role)
    || (invitation && record.user.role !== "STAFF" && record.user.role !== "MANAGER")
    || record.user.status !== (verification ? "PENDING_VERIFICATION" : "ACTIVE")) return false;

  const resetLink = `${env.frontendUrls[0]}/redefinir#codigo=${token}`;
  const messages = {
    "staff-invitation": {
      subject: "Convite para a equipe Orla",
      text: `Use este codigo para definir sua senha no aplicativo interno da Orla. O convite expira em 24 horas. Codigo: ${token}`,
    },
    "verify-email": {
      subject: "Confirme seu e-mail na Orla",
      text: `Use este token no endpoint /api/v1/auth/verify-email: ${token}`,
    },
    "reset-password": {
      subject: "Redefinicao de senha da Orla",
      // Depois do # o codigo nao vai para o servidor das telas nem para os registros dele.
      text: `Abra este link para criar uma nova senha. Ele vale por 20 minutos e serve uma unica vez. Se voce nao pediu, ignore esta mensagem: sua senha continua a mesma.\n\n${resetLink}`,
      html: `<p>Toque no botao para criar uma nova senha. Ele vale por 20 minutos e serve uma unica vez.</p>`
        + `<p><a href="${resetLink}" style="display:inline-block;padding:12px 24px;border-radius:24px;background:#14213a;color:#ffffff;text-decoration:none;font-weight:bold">Criar nova senha</a></p>`
        + "<p>Se voce nao pediu, ignore esta mensagem: sua senha continua a mesma.</p>",
    },
  };
  await withDeadline((signal) => emailGateway.send({
    to: record.user.email, ...messages[purpose], messageId: job.id, signal,
  }), env.INTEGRATION_TIMEOUT_MS);
  return true;
}

async function dispatchDelivery(job: IntegrationJob, payload: unknown) {
  if (job.provider !== deliveryGateway.name) throw new GatewayError("NOT_CONFIGURED");
  const { packageWeight } = providerResult(dispatchPayload, payload);
  const order = await prisma.order.findUnique({
    where: { id: job.referenceId },
    select: {
      id: true, status: true, addressSnapshot: true, addressCiphertext: true,
      user: { select: { id: true, phone: true, phoneCiphertext: true, deletedAt: true } },
      payment: { select: { status: true } }, delivery: true,
    },
  });
  if (!order || !order.delivery || order.user.deletedAt || order.status !== "READY_FOR_DELIVERY" || order.payment?.status !== "PAID") {
    throw new GatewayError("REJECTED");
  }
  if (order.delivery.externalId) return { externalId: order.delivery.externalId, trackingUrl: order.delivery.trackingUrl ?? undefined };
  if (order.delivery.quoteCents === null) throw new GatewayError("REJECTED");
  const { recipientPhone, ...destination } = providerResult(destinationSchema, readOrderAddress(order));
  const maxQuoteCents = order.delivery.quoteCents;
  return withDeadline((signal) => deliveryGateway.request({
    orderId: order.id, destination: { ...destination, phone: recipientPhone ?? readUserPhone(order.user) ?? undefined },
    maxQuoteCents, packageWeight, attempt: job.attempts, signal,
  }), env.INTEGRATION_TIMEOUT_MS);
}

async function finalize(job: IntegrationJob, status: "COMPLETED" | "FAILED" | "DISCARDED", code: string | null,
  result?: { externalId: string; trackingUrl?: string },
) {
  const recorded = await prisma.$transaction(async (tx) => {
    const order = job.kind === "DELIVERY_DISPATCH"
      ? await tx.order.findUnique({ where: { id: job.referenceId }, select: { id: true } }).then((entry) => entry && lockOrder(tx, entry.id))
      : null;
    const finished = await tx.integrationJob.updateMany({
      where: { id: job.id, leaseId: job.leaseId, status: "PROCESSING" },
      data: {
        status, lastErrorCode: code, payloadCiphertext: null, leaseId: null, leaseUntil: null, finishedAt: new Date(),
      },
    });
    if (!finished.count) return false;
    if (order?.delivery?.status === "PENDING") {
      await tx.delivery.update({
        where: { id: order.delivery.id },
        data: result
          ? { ...result, status: "REQUESTED", requestedAt: new Date() }
          : { status: "FAILED" },
      });
    }
    return true;
  });
  if (recorded) {
    queueAttempts.inc({ queue: job.kind, outcome: status });
    const fields = { jobId: job.id, orderId: job.kind === "DELIVERY_DISPATCH" ? job.referenceId : undefined,
      kind: job.kind, status, code, attempts: job.attempts };
    if (status === "FAILED") logger.warn(fields, "Integracao finalizada com falha");
    else logger.info(fields, "Integracao finalizada");
  }
}

async function processJob(id: string) {
  const now = new Date();
  const leaseId = randomUUID();
  const claim = await prisma.integrationJob.updateMany({
    where: { id, ...due(now) },
    data: { status: "PROCESSING", leaseId, leaseUntil: new Date(now.getTime() + 60_000), attempts: { increment: 1 } },
  });
  if (!claim.count) return;
  const job = await prisma.integrationJob.findUniqueOrThrow({ where: { id } });
  if (job.leaseId !== leaseId) return;

  try {
    if (job.expiresAt && job.expiresAt <= now) return await finalize(job, "DISCARDED", "EXPIRED");
    if (job.attempts > maxAttempts) return await finalize(job, "FAILED", "ATTEMPTS_EXHAUSTED");
    const payload = decode(job);
    if (job.kind === "AUTH_EMAIL") {
      const sent = await sendAuthEmail(job, payload);
      await finalize(job, sent ? "COMPLETED" : "DISCARDED", sent ? null : "TOKEN_INACTIVE");
    } else {
      const delivery = await dispatchDelivery(job, payload);
      await finalize(job, "COMPLETED", null, delivery);
    }
  } catch (error) {
    const code = error instanceof GatewayError ? error.code : "TEMPORARY";
    if (job.attempts >= maxAttempts || (error instanceof GatewayError && !error.retryable)) {
      await finalize(job, "FAILED", code);
    } else {
      const retry = await prisma.integrationJob.updateMany({
        where: { id, leaseId, status: "PROCESSING" },
        data: { status: "PENDING", lastErrorCode: code, nextAttemptAt: nextAttempt(job.attempts, error), leaseId: null, leaseUntil: null },
      });
      if (retry.count) {
        queueAttempts.inc({ queue: job.kind, outcome: "RETRY" });
        logger.warn({ jobId: id, kind: job.kind, code, attempts: job.attempts }, "Nova tentativa de integracao");
      }
    }
  }
}

export async function runIntegrationWorker() {
  const jobs = await prisma.integrationJob.findMany({
    where: due(new Date()), orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }], take: 20, select: { id: true },
  });
  for (let offset = 0; offset < jobs.length; offset += 4) {
    await Promise.all(jobs.slice(offset, offset + 4).map(({ id }) => processJob(id)));
  }
}

export function startIntegrationWorker() {
  let running: Promise<void> | undefined;
  function run() {
    if (running) return;
    running = observeWorker("integrations", () => runWithWorkerLease("integrations", runIntegrationWorker)).catch(() => {
      logger.error("Falha no processamento da fila de integracoes");
    }).finally(() => { running = undefined; });
  }
  const interval = setInterval(run, 5000).unref();
  run();
  return async () => {
    clearInterval(interval);
    await running;
  };
}
