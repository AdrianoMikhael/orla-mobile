import { randomUUID } from "node:crypto";
import { type WarrantyCase, WarrantyStatus } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { openPersonalData, sealPersonalData } from "../../lib/privacy.crypto.js";
import { allowRoles } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { storeRoles } from "../auth/auth.roles.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import { lockOrder } from "../orders/orders.state.js";

export const warrantyRouter = Router();
const managers = ["MANAGER", "ADMIN"] as const;
const transitions: Partial<Record<WarrantyStatus, WarrantyStatus[]>> = {
  REQUESTED: ["AWAITING_RECEIPT", "REJECTED", "CANCELLED"],
  AWAITING_RECEIPT: ["IN_REVIEW", "CANCELLED"],
  IN_REVIEW: ["COMPLETED", "REJECTED"],
};
const finalStatuses: WarrantyStatus[] = ["COMPLETED", "REJECTED", "CANCELLED"];
const note = z.string().trim().min(5).max(500);
const ids = z.object({ id: z.uuid().toLowerCase() });
const listing = z.object({ query: z.object({
  orderId: z.uuid().optional(), status: z.enum(WarrantyStatus).optional(), after: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict() });

function warrantyView(row: WarrantyCase) {
  const { reasonCiphertext, resolutionCiphertext, reason, resolution, ...info } = row;
  return { ...info, reason: reasonCiphertext ? openPersonalData(`warranty-reason:${row.id}`, reasonCiphertext) : reason,
    resolution: resolutionCiphertext ? openPersonalData(`warranty-resolution:${row.id}`, resolutionCiphertext) : resolution };
}

warrantyRouter.get("/", validate(listing), async (request, response) => {
  const { limit, after, orderId, status } = request.query as unknown as z.infer<typeof listing>["query"];
  const rows = await prisma.warrantyCase.findMany({
    where: { orderId, status, id: after ? { gt: after } : undefined,
      userId: request.auth!.role === "STAFF" ? request.auth!.userId : undefined },
    orderBy: { id: "asc" }, take: limit + 1,
  });
  const data = rows.slice(0, limit).map(warrantyView);
  response.json({ data, meta: { nextCursor: rows.length > limit ? data.at(-1)!.id : null } });
});

warrantyRouter.post("/", validate(z.object({ body: z.object({
  orderId: z.uuid().toLowerCase(), orderItemId: z.uuid().toLowerCase(), reason: note,
}).strict() })), async (request, response) => {
  const actor = request.auth!;
  const data = await prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, storeRoles);
    const order = await lockOrder(tx, request.body.orderId, actor.role === "STAFF" ? actor.userId : undefined);
    const item = order.items.find(({ id }) => id === request.body.orderItemId);
    if (order.status !== "DELIVERED" || !item) {
      throw new AppError(409, "WARRANTY_ITEM_UNAVAILABLE", "Use um item de uma venda entregue.");
    }
    const returned = await tx.cashRefundItem.aggregate({ where: { orderItemId: item.id }, _sum: { quantity: true } });
    if ((returned._sum.quantity ?? 0) >= item.quantity) {
      throw new AppError(409, "WARRANTY_ITEM_UNAVAILABLE", "O item ja foi devolvido integralmente.");
    }
    const previous = await tx.warrantyCase.findFirst({
      where: { orderItemId: request.body.orderItemId, type: "WARRANTY", status: { notIn: finalStatuses } },
    });
    if (previous) return previous;
    const id = randomUUID();
    const created = await tx.warrantyCase.create({ data: {
      id, orderId: order.id, orderItemId: request.body.orderItemId, userId: order.userId, type: "WARRANTY",
      reason: "", reasonCiphertext: sealPersonalData(`warranty-reason:${id}`, request.body.reason),
    } });
    await tx.auditLog.create({ data: { actorUserId: actor.userId, entity: "WarrantyCase", entityId: id, action: "store.warranty.open" } });
    return created;
  });
  response.status(201).json({ data: warrantyView(data) });
});

warrantyRouter.patch("/:id/status", allowRoles(...managers), validate(z.object({
  params: ids, body: z.object({ status: z.enum(WarrantyStatus), resolution: note.optional() }).strict(),
})), async (request, response) => {
  const { id } = ids.parse(request.params);
  const actor = request.auth!;
  const status = request.body.status as WarrantyStatus;
  const data = await prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, managers);
    await tx.$queryRaw`SELECT id FROM "WarrantyCase" WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.warrantyCase.findUniqueOrThrow({ where: { id } });
    if (row.status === status) return row;
    if (!transitions[row.status]?.includes(status)) throw new AppError(409, "INVALID_WARRANTY_TRANSITION", "Transicao de garantia indisponivel.");
    const closed = finalStatuses.includes(status);
    if (closed && !request.body.resolution) throw new AppError(400, "WARRANTY_RESOLUTION_REQUIRED", "Informe a resolucao do atendimento.");
    const result = await tx.warrantyCase.update({ where: { id }, data: {
      status, closedAt: closed ? new Date() : null,
      resolution: request.body.resolution ? null : undefined,
      resolutionCiphertext: request.body.resolution ? sealPersonalData(`warranty-resolution:${id}`, request.body.resolution) : undefined,
    } });
    await tx.auditLog.create({ data: {
      actorUserId: actor.userId, entity: "WarrantyCase", entityId: id,
      action: "store.warranty.status", metadata: { from: row.status, to: status },
    } });
    return result;
  });
  response.json({ data: warrantyView(data) });
});
