import { UserRole, WebhookChannel, WebhookStatus } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { allowRoles } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { retryableWebhookCodes } from "./webhook.worker.js";

export const webhookAdminRouter = Router();

const filterSchema = z.object({
  query: z.object({
    channel: z.enum(WebhookChannel).optional(), status: z.enum(WebhookStatus).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  }),
});
const idSchema = z.object({ params: z.object({ id: z.uuid() }) });
const summary = {
  id: true, provider: true, channel: true, externalId: true, type: true, status: true, occurredAt: true,
  createdAt: true, attempts: true, duplicateCount: true, conflictCount: true, manualRetries: true,
  nextAttemptAt: true, processedAt: true, error: true, result: true,
} as const;

webhookAdminRouter.get("/", validate(filterSchema), async (request, response) => {
  const { channel, status, limit } = request.query as unknown as z.infer<typeof filterSchema>["query"];
  const events = await prisma.webhookEvent.findMany({
    where: { channel, status }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit, select: summary,
  });
  response.json({ data: events });
});

webhookAdminRouter.get("/:id", validate(idSchema), async (request, response) => {
  const { id } = idSchema.shape.params.parse(request.params);
  const event = await prisma.webhookEvent.findUnique({
    where: { id },
    select: {
      ...summary,
      attemptHistory: {
        orderBy: { number: "asc" },
        select: { number: true, outcome: true, code: true, startedAt: true, finishedAt: true },
      },
    },
  });
  if (!event) throw new AppError(404, "WEBHOOK_NOT_FOUND", "Evento nao encontrado.");
  response.json({ data: event });
});

webhookAdminRouter.post("/:id/retry", allowRoles(UserRole.ADMIN), validate(idSchema), async (request, response) => {
  const { id } = idSchema.shape.params.parse(request.params);
  const event = await prisma.$transaction(async (tx) => {
    const found = await tx.webhookEvent.findUnique({ where: { id }, select: { id: true } });
    if (!found) throw new AppError(404, "WEBHOOK_NOT_FOUND", "Evento nao encontrado.");
    const changed = await tx.webhookEvent.updateMany({
      where: {
        id, status: "FAILED", occurredAt: { not: null }, manualRetries: { lt: 3 },
        payloadHash: { not: null }, error: { in: [...retryableWebhookCodes] },
      },
      data: { status: "PENDING", nextAttemptAt: new Date(), manualRetries: { increment: 1 } },
    });
    if (!changed.count) throw new AppError(409, "WEBHOOK_RETRY_NOT_ALLOWED", "Este evento nao pode ser reprocessado.");
    await tx.auditLog.create({ data: {
      action: "webhook.retry", entity: "WebhookEvent", entityId: id,
      actorUserId: request.auth!.userId, ipAddress: request.ip,
    } });
    return tx.webhookEvent.findUniqueOrThrow({ where: { id }, select: summary });
  });
  response.status(202).json({ data: event });
});
