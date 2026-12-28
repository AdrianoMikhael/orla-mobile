import { Router } from "express";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { readOrderAddress } from "../../lib/private-fields.js";
import { allowRoles, requireAuth } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { cancelOrder } from "./orders.cancellation.js";
import { requestOrderReturn } from "./orders.returns.js";
import { createOrderSchema, idSchema, returnSchema } from "./orders.schemas.js";
import { createOrder } from "./orders.service.js";
import { operationalOrderView, orderResponse, orderView, presentReturn } from "./orders.state.js";

export const ordersRouter = Router();
ordersRouter.use(requireAuth);
const manageOnline = env.staffOnly ? [allowRoles("MANAGER", "ADMIN")] : [];

ordersRouter.post("/", ...manageOnline, validate(createOrderSchema), async (request, response) => {
  const key = request.get("idempotency-key")?.trim();
  if (!key || key.length < 8 || key.length > 120) {
    throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Envie o cabecalho Idempotency-Key (8 a 120 caracteres)." );
  }
  const order = await createOrder({
    ...request.body,
    userId: request.auth!.userId,
    idempotencyKey: key,
    actor: request.auth!,
    requestId: response.locals.requestId,
  });
  response.status(201).json({ data: order });
});

ordersRouter.get("/mine", async (request, response) => {
  const page = z.coerce.number().int().min(1).catch(1).parse(request.query.page);
  const orders = await prisma.order.findMany({
    where: { userId: request.auth!.userId },
    ...orderResponse,
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * 20,
    take: 20,
  });
  response.json({ data: orders, meta: { page, limit: 20 } });
});

ordersRouter.get("/:id", validate(idSchema), async (request, response) => {
  const orderId = z.uuid().parse(request.params.id);
  const elevatedRoles: UserRole[] = [UserRole.MANAGER, UserRole.ADMIN];
  if (!env.staffOnly) elevatedRoles.push(UserRole.STAFF);
  const elevated = elevatedRoles.includes(request.auth!.role);
  const order = await prisma.order.findFirst({
    where: { id: orderId, userId: request.auth!.userId },
    omit: { requestHash: true, idempotencyKey: true },
    include: {
      ...orderView, returnRequest: true,
      warrantyCases: { select: { id: true, orderItemId: true, type: true, status: true, createdAt: true, closedAt: true } },
      statusHistory: {
        orderBy: { id: "asc" },
        select: { fromStatus: true, toStatus: true, reason: true, createdAt: true },
      },
    },
  });
  if (order) {
    const { addressSnapshot, addressCiphertext, returnRequest, ...details } = order;
    response.json({ data: {
      ...details, addressSnapshot: readOrderAddress({ id: order.id, addressSnapshot, addressCiphertext }),
      returnRequest: returnRequest ? presentReturn(returnRequest) : null,
    } });
    return;
  }
  const summary = elevated && await prisma.order.findFirst({
    where: { id: orderId, channel: request.auth!.role === UserRole.STAFF ? "ONLINE" : undefined },
    omit: orderResponse.omit, include: operationalOrderView,
  });
  if (!summary) throw new AppError(404, "ORDER_NOT_FOUND", "Pedido nao encontrado.");
  response.json({ data: summary });
});

ordersRouter.post("/:id/cancel", ...manageOnline, validate(idSchema), async (request, response) => {
  const order = await cancelOrder({ id: z.uuid().parse(request.params.id), userId: request.auth!.userId });
  response.json({ data: order });
});

ordersRouter.post("/:id/return", ...manageOnline, validate(returnSchema), async (request, response) => {
  const result = await requestOrderReturn({
    id: z.uuid().parse(request.params.id), userId: request.auth!.userId, reason: request.body.reason,
  });
  response.json({ data: result });
});
