import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { openPersonalData, sealPersonalData } from "../../lib/privacy.crypto.js";
import { AppError } from "../../middlewares/errors.js";
import { isActive, lockAuthUser } from "../auth/auth.shared.js";

export const chatUser = { id: true, name: true, role: true } as const;

export function presentMessage<T extends { id: string; body: string | null; bodyCiphertext: string | null }>(message: T) {
  const { body, bodyCiphertext, ...rest } = message;
  return { ...rest, body: bodyCiphertext ? openPersonalData(`chat-message:${message.id}`, bodyCiphertext) : body };
}

export async function sendChatMessage(conversationId: string, senderId: string, body: string) {
  return prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, senderId);
    if (!user || !isActive(user)) throw new AppError(403, "FORBIDDEN", "Sem acesso a esta conversa.");
    const [conversation] = await tx.$queryRaw<{ closedAt: Date | null }[]>(Prisma.sql`
      SELECT c."closedAt" FROM "Conversation" c
      JOIN "ConversationParticipant" p ON p."conversationId" = c.id
      WHERE c.id = ${conversationId}::uuid AND p."userId" = ${senderId}::uuid FOR UPDATE OF c`);
    if (!conversation) throw new AppError(403, "FORBIDDEN", "Sem acesso a esta conversa.");
    if (conversation.closedAt) throw new AppError(409, "CONVERSATION_CLOSED", "Conversa encerrada.");
    const id = randomUUID();
    const message = await tx.message.create({
      data: { id, conversationId, senderId, bodyCiphertext: sealPersonalData(`chat-message:${id}`, body) },
      omit: { metadata: true },
      include: { sender: { select: chatUser } },
    });
    return presentMessage(message);
  });
}
