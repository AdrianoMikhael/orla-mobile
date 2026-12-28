import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { env } from "../../config/env.js";
import { deliveryGateway, paymentGateway } from "../../integrations/gateways.js";
import { retryInteractive } from "../../integrations/transport.js";
import { sha256 } from "../../lib/crypto.js";
import { orderTotals } from "../../lib/money.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { personalFingerprint } from "../../lib/privacy.crypto.js";
import { savePrivateJson } from "../../lib/private-fields.js";
import { AppError } from "../../middlewares/errors.js";
import { checkoutRequests } from "../../monitoring/metrics.js";
import { isActive } from "../auth/auth.shared.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import type { AccessContext } from "../auth/auth.tokens.js";
import { cancelLockedOrder } from "./orders.cancellation.js";
import { reserveItems } from "./orders.inventory.js";
import { queuePaymentAction } from "./orders.payment-actions.js";
import type { createOrderSchema } from "./orders.schemas.js";
import { lockOrder, lockOrderRow, orderResponse, readOrderForTransition } from "./orders.state.js";

type CreateOrderInput = z.infer<typeof createOrderSchema>["body"] & {
  userId: string; idempotencyKey: string; requestId?: string; actor?: AccessContext;
};

export async function createOrder(input: CreateOrderInput) {
  const grouped = new Map<string, number>();
  for (const item of input.items) {
    const id = item.variantId.toLowerCase();
    grouped.set(id, (grouped.get(id) ?? 0) + item.quantity);
  }
  const canonical = JSON.stringify({ items: [...grouped.entries()].sort(), address: input.address, buyer: input.buyer });
  const requestHash = personalFingerprint("order-payload", canonical);
  const idempotencyKey = `hmac:${personalFingerprint("order-key", input.idempotencyKey)}`;

  async function findPrevious(tx: Prisma.TransactionClient) {
    const matches = await tx.order.findMany({
      where: { userId: input.userId, idempotencyKey: { in: [idempotencyKey, input.idempotencyKey] } },
      select: { id: true, idempotencyKey: true, requestHash: true },
    });
    const existing = matches.find((order) => order.idempotencyKey === idempotencyKey) ?? matches[0];
    if (!existing) return null;
    const legacyHash = sha256(canonical);
    if (existing.requestHash && ![requestHash, legacyHash, personalFingerprint("order-payload", legacyHash)].includes(existing.requestHash)) {
      throw new AppError(409, "IDEMPOTENCY_CONFLICT", "Esta chave ja foi usada para um pedido diferente.");
    }
    return existing.id;
  }

  const previous = await findPrevious(prisma);
  if (previous) return prisma.order.findUniqueOrThrow({ where: { id: previous }, ...orderResponse });

  const customer = input.buyer ?? await prisma.user.findUniqueOrThrow({
    where: { id: input.userId }, select: { name: true, email: true },
  });
  const id = randomUUID();
  const quote = await retryInteractive(
    (signal) => deliveryGateway.quote({ orderId: id, destination: input.address, signal }),
    env.INTEGRATION_TIMEOUT_MS,
  ).catch(() => {
    checkoutRequests.inc({ operation: "quote", outcome: "error" });
    throw new AppError(503, "DELIVERY_QUOTE_UNAVAILABLE", "Nao foi possivel cotar a entrega. Tente novamente.");
  });
  checkoutRequests.inc({ operation: "quote", outcome: "ok" });

  const prepared = await prisma.$transaction(async (tx) => {
    if (env.staffOnly && input.actor) {
      await lockStaffSession(tx, input.actor, ["MANAGER", "ADMIN"]);
    } else {
      // Serialize reuse of the key for historical orders.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${input.userId}::uuid FOR NO KEY UPDATE`;
      const account = await tx.user.findUniqueOrThrow({
        where: { id: input.userId }, select: { status: true, deletedAt: true },
      });
      if (!isActive(account)) throw new AppError(401, "UNAUTHORIZED", "Autenticacao necessaria.");
    }
    const existing = await findPrevious(tx);
    if (existing) return { existing };

    const items = await reserveItems(tx, grouped);
    const totals = orderTotals(items, quote.quoteCents);
    const order = await tx.order.create({
      data: {
        id, number: `ORL-${id.replaceAll("-", "").toUpperCase()}`, userId: input.userId,
        ...totals, addressCiphertext: savePrivateJson(`order-address:${id}`, input.address), idempotencyKey,
        requestHash, expiresAt: new Date(Date.now() + env.ORDER_PAYMENT_TTL_MINUTES * 60_000),
        items: { create: items },
        payment: { create: { provider: paymentGateway.name, amountCents: totals.totalCents } },
        delivery: { create: { provider: deliveryGateway.name, quoteCents: quote.quoteCents, status: "QUOTED" } },
        statusHistory: { create: { toStatus: "PENDING_PAYMENT", reason: "ORDER_CREATED", actorUserId: input.userId } },
      },
    });
    await tx.stockMovement.createMany({
      data: items.map(({ variantId, unitId, quantity }) => ({
        variantId, unitId, quantity, createdById: input.userId, type: "SALE_RESERVATION", referenceType: "Order", referenceId: id,
      })),
    });
    return { order };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });

  if (!prepared.order) return prisma.order.findUniqueOrThrow({ where: { id: prepared.existing }, ...orderResponse });
  const order = prepared.order;
  logger.info({ orderId: order.id, requestId: input.requestId }, "Pedido reservado");
  let checkout: Awaited<ReturnType<typeof paymentGateway.createCheckout>>;
  try {
    checkout = await retryInteractive((signal) => paymentGateway.createCheckout({
      orderId: id, orderNumber: order.number, amountCents: order.totalCents, customer, signal,
    }), env.INTEGRATION_TIMEOUT_MS);
    checkoutRequests.inc({ operation: "checkout", outcome: "ok" });
  } catch {
    checkoutRequests.inc({ operation: "checkout", outcome: "error" });
    await prisma.$transaction(async (tx) => {
      const locked = await lockOrder(tx, id);
      if (locked.status === "PENDING_PAYMENT") {
        await cancelLockedOrder(tx, locked, { reason: "CHECKOUT_FAILED", paymentStatus: "FAILED" });
      }
    });
    throw new AppError(503, "CHECKOUT_UNAVAILABLE", "Checkout indisponivel. Crie outro pedido com uma nova chave para tentar novamente.");
  }

  return prisma.$transaction(async (tx) => {
    await lockOrderRow(tx, id);
    const locked = await tx.order.findUniqueOrThrow({
      where: { id },
      select: { status: true, expiresAt: true, payment: { select: { id: true, externalId: true } } },
    });
    if (!locked.payment) throw new AppError(409, "PAYMENT_NOT_FOUND", "Pagamento nao encontrado.");
    if (locked.payment.externalId && locked.payment.externalId !== checkout.externalId) {
      throw new AppError(409, "CHECKOUT_REFERENCE_CONFLICT", "O pagamento precisa ser conciliado pelo atendimento.");
    }
    const expired = locked.status === "PENDING_PAYMENT" && locked.expiresAt && locked.expiresAt <= new Date();
    const payment = await tx.payment.update({
      where: { id: locked.payment.id },
      data: { externalId: checkout.externalId, checkoutUrl: locked.status === "PENDING_PAYMENT" && !expired ? checkout.checkoutUrl : null },
    });
    if (expired) {
      await cancelLockedOrder(tx, { ...await readOrderForTransition(tx, id), payment }, { reason: "PAYMENT_EXPIRED" });
    } else if (locked.status === "CANCELLED") {
      await queuePaymentAction(tx, payment.id, "CANCEL_CHECKOUT");
    }
    return tx.order.findUniqueOrThrow({ where: { id }, ...orderResponse });
  });
}
