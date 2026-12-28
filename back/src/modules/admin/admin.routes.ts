import { Router } from "express";
import { IntegrationJobKind, IntegrationJobStatus, OrderStatus, PaymentStatus, UserRole } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env.js";
import { storeDay } from "../../lib/store-day.js";
import { queueDelivery } from "../../integrations/integration.queue.js";
import { developmentMailboxEnabled, takeDevelopmentMail } from "../../integrations/dev-mailbox.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { prisma } from "../../lib/prisma.js";
import { readOrderAddress } from "../../lib/private-fields.js";
import { allowRoles, requireAuth } from "../../middlewares/auth.js";
import { revokeUserSessions } from "../auth/auth.sessions.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import { lockAuthUser } from "../auth/auth.shared.js";
import { cancelOrder } from "../orders/orders.cancellation.js";
import { moveOrderStock } from "../orders/orders.inventory.js";
import { receiveOrderReturn } from "../orders/orders.returns.js";
import { idSchema } from "../orders/orders.schemas.js";
import { lockOrder, operationalOrderView, orderResponse, transitionOrder } from "../orders/orders.state.js";
import { webhookAdminRouter } from "../webhooks/webhook.admin.routes.js";
import { privacyAdminRouter } from "../privacy/privacy.routes.js";
import { financeSummary } from "../store/store.finance.js";

export const adminRouter = Router();
adminRouter.use(requireAuth, allowRoles(UserRole.MANAGER, UserRole.ADMIN));
const onlineOrdersRouter = Router();
if (env.ONLINE_STORE_ENABLED) {
  adminRouter.use("/webhooks", webhookAdminRouter);
  adminRouter.use("/orders", onlineOrdersRouter);
}
adminRouter.use("/privacy", privacyAdminRouter);

const userStatusSchema = z.object({
  params: z.object({ id: z.uuid() }),
  body: z.object({ status: z.enum(["ACTIVE", "BLOCKED"]) }),
});

adminRouter.patch("/users/:id/status", allowRoles(UserRole.ADMIN), validate(userStatusSchema), async (request, response) => {
  const userId = z.uuid().parse(request.params.id);
  const target = request.body.status as "ACTIVE" | "BLOCKED";
  const user = await prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, request.auth!, [UserRole.ADMIN], userId);
    const account = await lockAuthUser(tx, userId);
    if (!account || account.deletedAt) throw new AppError(404, "USER_NOT_FOUND", "Usuario nao encontrado.");
    if (account.role === UserRole.ADMIN || (target === "ACTIVE" && !account.emailVerifiedAt)) {
      throw new AppError(409, "USER_STATUS_CHANGE_DENIED", "Esta conta exige tratamento administrativo separado.");
    }
    if (account.status !== target) {
      await tx.user.update({ where: { id: account.id }, data: { status: target } });
      await revokeUserSessions(tx, account.id);
      if (target === "BLOCKED") {
        const now = new Date();
        await tx.emailVerificationToken.updateMany({
          where: { userId: account.id, usedAt: null }, data: { usedAt: now },
        });
        await tx.passwordResetToken.updateMany({
          where: { userId: account.id, usedAt: null }, data: { usedAt: now },
        });
      }
      await tx.auditLog.create({
        data: {
          actorUserId: request.auth!.userId, action: "user.status.update", entity: "User",
          entityId: account.id, ipAddress: request.ip, metadata: { from: account.status, to: target },
        },
      });
    }
    return { id: account.id, status: target };
  });
  response.json({ data: user });
});

adminRouter.get("/dashboard", async (_request, response) => {
  const period = storeDay(env.STORE_TIME_ZONE);
  const [finance, [ordersToday, pendingOrders, lowStock, recentOrders]] = await Promise.all([
    financeSummary({ ...period, currency: "BRL" }),
    prisma.$transaction([
      prisma.order.count({ where: { createdAt: { gte: period.from, lt: period.to } } }),
      prisma.order.count({ where: { status: { in: [OrderStatus.PAID, OrderStatus.PACKING, OrderStatus.READY_FOR_DELIVERY] } } }),
      prisma.$queryRaw<Array<{ id: string; sku: string; name: string; available: number; minStock: number }>>`
        SELECT v.id, v.sku, v.name, (v."onHandQuantity" - v."reservedQuantity") AS available, v."minStock"
        FROM "ProductVariant" v
        JOIN "Product" p ON p.id = v."productId"
        JOIN "Category" c ON c.id = p."categoryId"
        WHERE v.active AND p.active AND c.active AND p."deletedAt" IS NULL
          AND (v."onHandQuantity" - v."reservedQuantity") <= v."minStock"
        ORDER BY available ASC
        LIMIT 20
      `,
      prisma.order.findMany({
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true, number: true, status: true, totalCents: true, currency: true, createdAt: true,
          payment: { select: { ...operationalOrderView.payment.select, counterMethod: true } }, delivery: operationalOrderView.delivery,
        },
      }),
    ]),
  ]);
  response.json({
    data: {
      salesTodayCents: Number(finance.receivedCents),
      refundedTodayCents: Number(finance.refundedCents),
      netTodayCents: Number(finance.netCents),
      paidOrdersToday: finance.groups.reduce((total, group) => total + group.receipts, 0),
      methodsToday: finance.groups.flatMap(({ method, receivedCents, refundedCents, receipts, refunds }) => method
        ? [{ method, receivedCents: Number(receivedCents), refundedCents: Number(refundedCents), receipts, refunds }] : []),
      businessDay: { ...period, timeZone: env.STORE_TIME_ZONE },
      ordersCreatedToday: ordersToday,
      pendingFulfillment: pendingOrders,
      lowStock,
      recentOrders,
    },
  });
});

const auditSchema = z.object({ query: z.object({
  /** Entradas e senhas, o resto, ou so as vendas com desconto. */
  view: z.enum(["access", "changes", "discounts"]).optional(),
  after: z.string().regex(/^\d{1,18}$/).transform(BigInt).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
}).strict() });

adminRouter.get("/audit-logs", allowRoles(UserRole.ADMIN), validate(auditSchema), async (request, response) => {
  const { view, after, limit } = request.query as unknown as z.infer<typeof auditSchema>["query"];
  const rows = await prisma.auditLog.findMany({
    where: {
      id: after === undefined ? undefined : { lt: after },
      ...(view === "access" && { action: { startsWith: "auth." } }),
      ...(view === "changes" && { NOT: { action: { startsWith: "auth." } } }),
      ...(view === "discounts" && { action: "store.sale.record", metadata: { path: ["discountCents"], gt: 0 } }),
    },
    orderBy: { id: "desc" }, take: limit + 1,
    select: { id: true, action: true, entity: true, entityId: true, actorUserId: true, createdAt: true, metadata: true },
  });
  const page = rows.slice(0, limit);
  response.json({
    // Dos detalhes sai so o desconto. O resto fica no banco, para nao espalhar dado que a tela nao usa.
    data: page.map(({ metadata, ...log }) => ({ ...log, id: log.id.toString(), discountCents: discountOf(metadata) })),
    meta: { nextCursor: rows.length > limit ? page.at(-1)!.id.toString() : null },
  });
});

function discountOf(metadata: unknown): number | null {
  const value = (metadata as { discountCents?: unknown } | null)?.discountCents;
  return typeof value === "number" ? value : null;
}

onlineOrdersRouter.get("/:id/shipping-address", validate(idSchema), async (request, response) => {
  const id = z.uuid().parse(request.params.id);
  const address = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id, status: { in: ["PAID", "PACKING", "READY_FOR_DELIVERY", "SHIPPED"] }, user: { deletedAt: null } },
      select: { id: true, addressSnapshot: true, addressCiphertext: true },
    });
    if (!order) throw new AppError(404, "SHIPPING_ADDRESS_UNAVAILABLE", "Endereco indisponivel para expedicao.");
    const data = readOrderAddress(order);
    if (!data) throw new AppError(404, "SHIPPING_ADDRESS_UNAVAILABLE", "Endereco indisponivel para expedicao.");
    await tx.auditLog.create({ data: {
      action: "order.shipping_address.read", entity: "Order", entityId: id, actorUserId: request.auth!.userId,
    } });
    return data;
  });
  response.json({ data: address });
});

const statusSchema = z.object({
  params: z.object({ id: z.uuid() }),
  body: z.object({ status: z.enum(["PACKING", "READY_FOR_DELIVERY", "SHIPPED", "DELIVERED"]) }),
});

onlineOrdersRouter.patch("/:id/status", validate(statusSchema), async (request, response) => {
  const orderId = z.uuid().parse(request.params.id);
  const target = request.body.status as OrderStatus;
  const allowed: Partial<Record<OrderStatus, OrderStatus[]>> = {
    PAID: [OrderStatus.PACKING],
    PACKING: [OrderStatus.READY_FOR_DELIVERY],
    READY_FOR_DELIVERY: [OrderStatus.SHIPPED],
    SHIPPED: [OrderStatus.DELIVERED],
  };
  const order = await prisma.$transaction(async (tx) => {
    const current = await lockOrder(tx, orderId);
    if (current.status === target) {
      return tx.order.findUniqueOrThrow({ where: { id: orderId }, omit: orderResponse.omit, include: operationalOrderView });
    }
    if (!allowed[current.status]?.includes(target)) {
      throw new AppError(409, "INVALID_ORDER_TRANSITION", `Transicao ${current.status} -> ${target} nao permitida.`);
    }
    if (target !== OrderStatus.DELIVERED && current.payment?.status !== PaymentStatus.PAID) {
      throw new AppError(409, "PAYMENT_REQUIRED", "O pedido precisa de pagamento confirmado para seguir.");
    }
    if (target === OrderStatus.SHIPPED) {
      if (current.delivery?.status === "PENDING" || (current.delivery?.status === "FAILED" && !current.delivery.externalId)) {
        throw new AppError(409, "DELIVERY_AWAITING_CONFIRMATION", "Confirme a solicitacao de entrega antes de despachar.");
      }
      await moveOrderStock(tx, current, "SALE", "ORDER_SHIPPED", request.auth!.userId);
    }
    if (target === OrderStatus.DELIVERED) {
      await tx.delivery.updateMany({ where: { orderId: current.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
    }
    await tx.auditLog.create({
      data: { actorUserId: request.auth!.userId, action: "order.status.update", entity: "Order", entityId: current.id, ipAddress: request.ip, metadata: { from: current.status, to: target } },
    });
    await transitionOrder(tx, current, target, "FULFILLMENT_UPDATED", request.auth!.userId);
    return tx.order.findUniqueOrThrow({ where: { id: current.id }, omit: orderResponse.omit, include: operationalOrderView });
  });
  response.json({ data: order });
});

onlineOrdersRouter.post("/:id/cancel", validate(idSchema), async (request, response) => {
  const result = await cancelOrder({ id: z.uuid().parse(request.params.id), userId: request.auth!.userId, administrative: true });
  response.json({ data: result });
});

onlineOrdersRouter.post("/:id/return/receive", validate(idSchema), async (request, response) => {
  const result = await receiveOrderReturn({ id: z.uuid().parse(request.params.id), userId: request.auth!.userId });
  response.json({ data: result });
});

const dispatchSchema = idSchema.extend({
  body: z.object({ packageWeight: z.enum(["1kg", "5kg", "10kg"]).optional() }).strict().default({}),
});

onlineOrdersRouter.post("/:id/request-delivery", validate(dispatchSchema), async (request, response) => {
  const { delivery, status, lastErrorCode } = await queueDelivery({
    orderId: z.uuid().parse(request.params.id), actorId: request.auth!.userId, ipAddress: request.ip,
    packageWeight: request.body.packageWeight,
  });
  const { metadata: _metadata, trackingUrl: _trackingUrl, ...summary } = delivery;
  response.status(status === "PENDING" || status === "PROCESSING" ? 202 : 200)
    .json({ data: { ...summary, dispatchStatus: status, lastErrorCode } });
});

const jobsSchema = z.object({
  query: z.object({ kind: z.enum(IntegrationJobKind).optional(), status: z.enum(IntegrationJobStatus).optional() }),
});

if (developmentMailboxEnabled) {
  adminRouter.post("/development-mailbox/:id/read", allowRoles(UserRole.ADMIN), validate(idSchema), (request, response) => {
    const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "");
    if (!loopback || request.get("forwarded") || request.get("x-forwarded-for")) {
      throw new AppError(404, "NOT_FOUND", "Caixa de desenvolvimento indisponivel.");
    }
    const text = takeDevelopmentMail(z.uuid().parse(request.params.id));
    if (!text) throw new AppError(404, "NOT_FOUND", "Mensagem de teste indisponivel.");
    response.json({ data: { text } });
  });
}

adminRouter.get("/integration-jobs", validate(jobsSchema), async (request, response) => {
  const { kind, status } = request.query as unknown as z.infer<typeof jobsSchema>["query"];
  const jobs = await prisma.integrationJob.findMany({
    where: { kind, status }, orderBy: { createdAt: "desc" }, take: 100,
    select: {
      id: true, kind: true, status: true, provider: true, referenceId: true,
      attempts: true, nextAttemptAt: true, lastErrorCode: true, createdAt: true, finishedAt: true,
    },
  });
  response.json({ data: jobs });
});
