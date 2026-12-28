import argon2 from "argon2";
import type { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { allowRoles, requireAuth } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { isActive, lockAuthUser } from "../auth/auth.shared.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import { email } from "../auth/auth.schemas.js";
import { makeErasureRequest, requestFields, reviewErasure } from "./privacy.erasure.js";
import { exportSection, exportSections } from "./privacy.export.js";

export const privacyRouter = Router();
privacyRouter.use(requireAuth, allowRoles("CUSTOMER"));

const password = z.string().min(1).max(128);
const latestConsent = {
  where: { purpose: "MARKETING_EMAIL" },
  orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  select: { granted: true, noticeVersion: true, createdAt: true },
} satisfies Prisma.PrivacyConsentFindFirstArgs;

async function confirmPassword(userId: string, input: string) {
  const account = await prisma.user.findUnique({
    where: { id: userId }, select: { passwordHash: true, status: true, deletedAt: true },
  });
  if (!account || !isActive(account) || !await argon2.verify(account.passwordHash, input)) {
    throw new AppError(401, "PRIVACY_REAUTH_REQUIRED", "Confirme a senha atual para continuar.");
  }
  return account.passwordHash;
}

function stillAuthenticated(account: Awaited<ReturnType<typeof lockAuthUser>>, passwordHash?: string) {
  if (!account || account.role !== "CUSTOMER" || !isActive(account) || (passwordHash && account.passwordHash !== passwordHash)) {
    throw new AppError(401, "PRIVACY_REAUTH_REQUIRED", "Autentique a conta novamente.");
  }
}

privacyRouter.get("/consents", async (request, response) => {
  const previous = await prisma.privacyConsent.findFirst({
    ...latestConsent, where: { ...latestConsent.where, userId: request.auth!.userId },
  });
  response.json({ data: {
    purpose: "MARKETING_EMAIL", noticeVersion: env.PRIVACY_NOTICE_VERSION,
    granted: previous?.granted === true && previous.noticeVersion === env.PRIVACY_NOTICE_VERSION, lastDecision: previous,
  } });
});

privacyRouter.put("/consents/marketing-email", validate(z.object({
  body: z.object({ granted: z.boolean(), noticeVersion: z.string().max(60).optional() }).strict(),
})), async (request, response) => {
  const userId = request.auth!.userId;
  const { granted, noticeVersion } = request.body as { granted: boolean; noticeVersion?: string };
  if (granted && noticeVersion !== env.PRIVACY_NOTICE_VERSION) {
    throw new AppError(409, "PRIVACY_NOTICE_CHANGED", "Apresente a versao atual do aviso antes de solicitar consentimento.");
  }
  const entry = await prisma.$transaction(async (tx) => {
    stillAuthenticated(await lockAuthUser(tx, userId));
    const previous = await tx.privacyConsent.findFirst({ ...latestConsent, where: { ...latestConsent.where, userId } });
    if (previous?.granted === granted && previous.noticeVersion === env.PRIVACY_NOTICE_VERSION) return previous;
    const createdAt = new Date(Math.max(Date.now(), (previous?.createdAt.getTime() ?? 0) + 1));
    return tx.privacyConsent.create({
      data: { userId, purpose: "MARKETING_EMAIL", granted, noticeVersion: env.PRIVACY_NOTICE_VERSION, createdAt },
      select: latestConsent.select,
    });
  });
  response.json({ data: { purpose: "MARKETING_EMAIL", ...entry } });
});

privacyRouter.post("/export", validate(z.object({
  body: z.object({ password, section: z.enum(exportSections).default("profile"), after: z.uuid().optional() }).strict(),
})), async (request, response) => {
  const userId = request.auth!.userId;
  const { section, after } = request.body as { section: typeof exportSections[number]; after?: string };
  const passwordHash = await confirmPassword(userId, request.body.password);
  const result = await prisma.$transaction(async (tx) => {
    stillAuthenticated(await lockAuthUser(tx, userId), passwordHash);
    const data = await exportSection(tx, userId, section, after);
    await tx.auditLog.create({ data: { actorUserId: userId, action: "privacy.export", entity: "User", entityId: userId } });
    return data;
  });
  response.json({ data: result.entries, meta: { section, sections: exportSections, nextCursor: result.nextCursor } });
});

privacyRouter.post("/erasure-requests", validate(z.object({ body: z.object({ password }).strict() })), async (request, response) => {
  const userId = request.auth!.userId;
  const passwordHash = await confirmPassword(userId, request.body.password);
  const result = await prisma.$transaction(async (tx) => {
    stillAuthenticated(await lockAuthUser(tx, userId), passwordHash);
    return makeErasureRequest(tx, userId);
  });
  response.status(202).json({ data: result });
});

privacyRouter.get("/erasure-requests", async (request, response) => {
  const rows = await prisma.privacyErasureRequest.findMany({
    where: { userId: request.auth!.userId }, select: requestFields, orderBy: { requestedAt: "desc" }, take: 20,
  });
  response.json({ data: rows });
});

export const privacyAdminRouter = Router();
privacyAdminRouter.use(allowRoles("ADMIN"));

privacyAdminRouter.get("/erasure-requests", validate(z.object({
  query: z.object({ status: z.enum(["REQUESTED", "DEFERRED", "COMPLETED"]).optional(), after: z.uuid().optional() }),
})), async (request, response) => {
  const { status, after } = request.query as { status?: "REQUESTED" | "DEFERRED" | "COMPLETED"; after?: string };
  const rows = await prisma.privacyErasureRequest.findMany({
    where: { status, id: after ? { gt: after } : undefined }, select: { ...requestFields, userId: true },
    orderBy: { id: "asc" }, take: 51,
  });
  response.json({ data: rows.slice(0, 50), meta: { nextCursor: rows.length === 51 ? rows[49]!.id : null } });
});

privacyAdminRouter.post("/erasure-requests", validate(z.object({
  body: z.object({ email, identityVerified: z.literal(true) }).strict(),
})), async (request, response) => {
  const actor = request.auth!;
  const data = await prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { email: request.body.email }, select: { id: true } });
    await lockStaffSession(tx, actor, ["ADMIN"], target?.id);
    const account = target && await lockAuthUser(tx, target.id);
    if (!account || account.deletedAt || account.role === "ADMIN" || account.email !== request.body.email) {
      throw new AppError(404, "PRIVACY_ACCOUNT_NOT_FOUND", "Conta indisponivel para este fluxo.");
    }
    return makeErasureRequest(tx, account.id, actor.userId);
  });
  response.status(202).json({ data });
});

privacyAdminRouter.post("/erasure-requests/:id/decision", validate(z.object({
  params: z.object({ id: z.uuid() }),
  body: z.discriminatedUnion("decision", [
    z.object({ decision: z.literal("HOLD") }).strict(),
    z.object({ decision: z.literal("COMPLETE"), releaseLegalHold: z.boolean().optional() }).strict(),
  ]),
})), async (request, response) => {
  const id = z.uuid().parse(request.params.id);
  const result = await reviewErasure(id, request.auth!, request.body);
  response.json({ data: result });
});
