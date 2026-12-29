import { randomUUID } from "node:crypto";
import { type Prisma } from "@prisma/client";
import { encryptField, sha256 } from "../lib/crypto.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../middlewares/errors.js";
import { lockOrder } from "../modules/orders/orders.state.js";
import { emailGateway } from "./gateways.js";

export function queueAuthEmail(tx: Prisma.TransactionClient, input: {
  userId: string; purpose: "verify-email" | "reset-password" | "staff-invitation"; token: string; expiresAt: Date;
}) {
  const tokenHash = sha256(input.token);
  return tx.integrationJob.create({
    data: {
      kind: "AUTH_EMAIL", provider: emailGateway.name, key: `${input.purpose}:${tokenHash}`,
      referenceId: input.userId, expiresAt: input.expiresAt, nextAttemptAt: new Date(),
      payloadCiphertext: encryptField(JSON.stringify({ purpose: input.purpose, token: input.token })),
    },
  });
}

export function queueAccessCode(tx: Prisma.TransactionClient, input: { userId: string; challengeId: string; code: string; expiresAt: Date }) {
  return tx.integrationJob.create({
    data: {
      kind: "AUTH_EMAIL", provider: emailGateway.name, key: `access-code:${input.challengeId}`,
      referenceId: input.userId, expiresAt: input.expiresAt, nextAttemptAt: new Date(),
      payloadCiphertext: encryptField(JSON.stringify({ purpose: "access-code", challengeId: input.challengeId, code: input.code })),
    },
  });
}

/** Avisa o dono da conta que a senha mudou: se nao foi ele, da tempo de agir. */
export function queuePasswordNotice(tx: Prisma.TransactionClient, userId: string) {
  if (emailGateway.name === "none") return;
  const now = new Date();
  return tx.integrationJob.create({
    data: {
      kind: "AUTH_EMAIL", provider: emailGateway.name, key: `password-changed:${randomUUID()}`,
      referenceId: userId, expiresAt: new Date(now.getTime() + 86_400_000), nextAttemptAt: now,
      payloadCiphertext: encryptField(JSON.stringify({ purpose: "password-changed" })),
    },
  });
}

export async function queueDelivery(input: {
  orderId: string; actorId: string; ipAddress?: string; packageWeight?: "1kg" | "5kg" | "10kg";
}) {
  return prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, input.orderId);
    const delivery = order.delivery;
    if (!delivery) throw new AppError(409, "DELIVERY_NOT_READY", "Pedido ainda nao esta pronto para entrega.");
    const existing = await tx.integrationJob.findUnique({
      where: { kind_key: { kind: "DELIVERY_DISPATCH", key: order.id } },
      select: { status: true, lastErrorCode: true },
    });
    if (existing || delivery.externalId) {
      return { delivery, status: existing?.status ?? "COMPLETED", lastErrorCode: existing?.lastErrorCode ?? null };
    }
    if (order.status !== "READY_FOR_DELIVERY" || order.payment?.status !== "PAID") {
      throw new AppError(409, "DELIVERY_NOT_READY", "Pedido ainda nao esta pronto para entrega.");
    }
    if (delivery.provider === "99" && !input.packageWeight) {
      throw new AppError(400, "DELIVERY_WEIGHT_REQUIRED", "Informe a faixa de peso do pacote para a 99Entrega.");
    }
    const job = await tx.integrationJob.create({
      data: {
        kind: "DELIVERY_DISPATCH", provider: delivery.provider, key: order.id, referenceId: order.id, nextAttemptAt: new Date(),
        payloadCiphertext: encryptField(JSON.stringify({ packageWeight: input.packageWeight })),
      },
    });
    const pending = await tx.delivery.update({ where: { id: delivery.id }, data: { status: "PENDING" } });
    await tx.auditLog.create({
      data: {
        actorUserId: input.actorId, action: "delivery.request", entity: "Delivery", entityId: delivery.id,
        ipAddress: input.ipAddress, metadata: { jobId: job.id },
      },
    });
    return { delivery: pending, status: job.status, lastErrorCode: null };
  });
}
