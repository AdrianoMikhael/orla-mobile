import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { openPersonalData, sealPersonalData } from "../../lib/privacy.crypto.js";
import { allowRoles, requireAuth } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { isActive, lockAuthUser } from "../auth/auth.shared.js";
import { chatUser, presentMessage, sendChatMessage } from "./chat.data.js";

export const chatRouter = Router();
chatRouter.use(requireAuth);

const manage = allowRoles("MANAGER", "ADMIN");
const participant = { include: { user: { select: chatUser } } } as const;
const idSchema = z.object({ params: z.object({ id: z.uuid() }) });
const createSchema = z.object({
  body: z.object({ title: z.string().trim().min(3).max(180), orderId: z.uuid().optional() }).strict(),
});

chatRouter.post("/conversations", validate(createSchema), async (request, response) => {
  const { title, orderId } = request.body as z.infer<typeof createSchema>["body"];
  const userId = request.auth!.userId;
  const id = randomUUID();
  const conversation = await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, userId);
    if (!user || !isActive(user)) throw new AppError(401, "UNAUTHORIZED", "Autenticacao necessaria.");
    if (orderId && !await tx.order.findFirst({ where: { id: orderId, userId }, select: { id: true } })) {
      throw new AppError(404, "ORDER_NOT_FOUND", "Pedido nao encontrado.");
    }
    return tx.conversation.create({
      data: {
        id, titleCiphertext: sealPersonalData(`chat-title:${id}`, title),
        createdById: userId, orderId, kind: orderId ? "ORDER" : "SUPPORT",
        participants: { create: { userId } },
      },
      omit: { titleCiphertext: true },
      include: { participants: participant },
    });
  });
  response.status(201).json({ data: { ...conversation, title } });
});

chatRouter.get("/conversations", async (request, response) => {
  const conversations = await prisma.conversation.findMany({
    where: { participants: { some: { userId: request.auth!.userId } } },
    include: {
      participants: participant,
      messages: { where: { deletedAt: null }, omit: { metadata: true }, orderBy: { createdAt: "desc" }, take: 1 },
    },
    orderBy: { updatedAt: "desc" }, take: 100,
  });
  response.json({ data: conversations.map(({ titleCiphertext, title, messages, ...conversation }) => ({
    ...conversation, title: titleCiphertext ? openPersonalData(`chat-title:${conversation.id}`, titleCiphertext) : title,
    messages: messages.map(presentMessage),
  })) });
});

chatRouter.get("/support-queue", manage, async (_request, response) => {
  const rows = await prisma.conversation.findMany({
    where: { closedAt: null, kind: { in: ["ORDER", "SUPPORT"] } },
    select: { id: true, orderId: true, kind: true, createdAt: true, _count: { select: { participants: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 100,
  });
  response.json({ data: rows });
});

chatRouter.post("/conversations/:id/participants", manage, validate(idSchema.extend({
  body: z.object({ userId: z.uuid() }).strict(),
})), async (request, response) => {
  const conversationId = z.uuid().parse(request.params.id);
  const userId = z.uuid().parse(request.body.userId);
  const assignment = await prisma.$transaction(async (tx) => {
    const account = await lockAuthUser(tx, userId);
    if (!account || !isActive(account) || account.role === "CUSTOMER") {
      throw new AppError(404, "STAFF_NOT_FOUND", "Colaborador ativo nao encontrado.");
    }
    const [conversation] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Conversation" WHERE id = ${conversationId}::uuid AND "closedAt" IS NULL
      AND kind IN ('ORDER', 'SUPPORT') FOR UPDATE`;
    if (!conversation) throw new AppError(404, "CONVERSATION_NOT_FOUND", "Conversa aberta nao encontrada.");
    const membership = await tx.conversationParticipant.upsert({
      where: { conversationId_userId: { conversationId, userId } },
      create: { conversationId, userId }, update: {},
    });
    await tx.auditLog.create({ data: {
      action: "chat.participant.assign", entity: "Conversation", entityId: conversationId,
      actorUserId: request.auth!.userId, metadata: { assignedUserId: userId },
    } });
    return membership;
  });
  response.json({ data: assignment });
});

chatRouter.get("/conversations/:id/messages", validate(idSchema), async (request, response) => {
  const conversationId = z.uuid().parse(request.params.id);
  const userId = request.auth!.userId;
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, participants: { some: { userId } } },
    select: { messages: {
      where: { deletedAt: null }, omit: { metadata: true },
      include: { sender: { select: chatUser } }, orderBy: { createdAt: "asc" }, take: 200,
    } },
  });
  if (!conversation) throw new AppError(403, "FORBIDDEN", "Sem acesso a esta conversa.");
  response.json({ data: conversation.messages.map(presentMessage) });
});

chatRouter.post("/conversations/:id/messages", validate(idSchema.extend({
  body: z.object({ body: z.string().trim().min(1).max(4000) }).strict(),
})), async (request, response) => {
  const message = await sendChatMessage(z.uuid().parse(request.params.id), request.auth!.userId, request.body.body);
  response.status(201).json({ data: message });
});
