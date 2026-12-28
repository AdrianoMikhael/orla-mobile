import type { Prisma } from "@prisma/client";
import { presentMessage } from "../chat/chat.data.js";
import { presentReturn } from "../orders/orders.state.js";
import { openPersonalData } from "../../lib/privacy.crypto.js";
import { readOrderAddress, readPrivateJson, readUserPhone } from "../../lib/private-fields.js";
import { requestFields } from "./privacy.erasure.js";

export const exportSections = [
  "profile", "addresses", "orders", "conversations", "messages", "warranties", "consents", "erasureRequests", "sessions",
] as const;

const limit = 25;

function page<T extends { id: string }>(rows: T[]) {
  const entries = rows.slice(0, limit);
  return { entries, nextCursor: rows.length > limit ? entries.at(-1)!.id : null };
}

export async function exportSection(tx: Prisma.TransactionClient, userId: string, section: typeof exportSections[number], after?: string) {
  const where = { id: after ? { gt: after } : undefined };
  const sorted = { orderBy: { id: "asc" }, take: limit + 1 } as const;
  switch (section) {
    case "profile": {
      const { phone, phoneCiphertext, ...profile } = await tx.user.findUniqueOrThrow({
        where: { id: userId }, select: {
          id: true, name: true, email: true, phone: true, phoneCiphertext: true, status: true, role: true,
          createdAt: true, updatedAt: true, emailVerifiedAt: true, lastLoginAt: true,
        },
      });
      return page(after ? [] : [{ ...profile, phone: readUserPhone({ id: userId, phone, phoneCiphertext }) }]);
    }
    case "addresses": {
      const rows = await tx.address.findMany({ where: { ...where, userId }, ...sorted });
      return page(rows.map(({ id, isDefault, createdAt, updatedAt, detailsCiphertext, userId: _owner, ...legacy }) => ({
        id, isDefault, createdAt, updatedAt, details: readPrivateJson(`address:${id}`, detailsCiphertext, legacy),
      })));
    }
    case "orders": {
      const rows = await tx.order.findMany({
        where: { ...where, userId }, ...sorted,
        select: {
          id: true, number: true, status: true, totalCents: true, subtotalCents: true, shippingCents: true,
          currency: true, createdAt: true, addressSnapshot: true, addressCiphertext: true,
          items: { select: { productName: true, variantName: true, sku: true, quantity: true, unitPriceCents: true } },
          payment: { select: { status: true, provider: true, amountCents: true, paidAt: true } },
          delivery: { select: { status: true, provider: true, requestedAt: true, deliveredAt: true } },
          returnRequest: { omit: { receivedById: true } },
        },
      });
      return page(rows.map(({ addressSnapshot, addressCiphertext, returnRequest, ...order }) => ({
        ...order, address: readOrderAddress({ id: order.id, addressSnapshot, addressCiphertext }),
        returnRequest: returnRequest ? presentReturn(returnRequest) : null,
      })));
    }
    case "conversations": {
      const rows = await tx.conversation.findMany({
        where: { ...where, createdById: userId }, ...sorted,
        select: { id: true, kind: true, orderId: true, title: true, titleCiphertext: true, createdAt: true, closedAt: true },
      });
      return page(rows.map(({ title, titleCiphertext, ...entry }) => ({
        ...entry, title: titleCiphertext ? openPersonalData(`chat-title:${entry.id}`, titleCiphertext) : title,
      })));
    }
    case "messages": {
      const rows = await tx.message.findMany({
        where: { ...where, senderId: userId, deletedAt: null }, ...sorted,
        select: { id: true, conversationId: true, body: true, bodyCiphertext: true, createdAt: true, editedAt: true },
      });
      return page(rows.map(presentMessage));
    }
    case "warranties": {
      const rows = await tx.warrantyCase.findMany({
        where: { ...where, userId }, ...sorted,
        select: {
          id: true, orderId: true, type: true, status: true, reason: true, resolution: true, createdAt: true, closedAt: true,
          reasonCiphertext: true, resolutionCiphertext: true,
        },
      });
      return page(rows.map(({ reasonCiphertext, resolutionCiphertext, ...row }) => ({
        ...row,
        reason: reasonCiphertext ? openPersonalData(`warranty-reason:${row.id}`, reasonCiphertext) : row.reason,
        resolution: resolutionCiphertext ? openPersonalData(`warranty-resolution:${row.id}`, resolutionCiphertext) : row.resolution,
      })));
    }
    case "consents":
      return page(await tx.privacyConsent.findMany({
        where: { ...where, userId }, ...sorted, select: { id: true, purpose: true, granted: true, noticeVersion: true, createdAt: true },
      }));
    case "erasureRequests":
      return page(await tx.privacyErasureRequest.findMany({ where: { ...where, userId }, ...sorted, select: requestFields }));
    case "sessions":
      return page(await tx.refreshSession.findMany({
        where: { ...where, userId }, ...sorted,
        select: { id: true, createdAt: true, expiresAt: true, revokedAt: true, ipAddress: true, userAgent: true },
      }));
  }
}
