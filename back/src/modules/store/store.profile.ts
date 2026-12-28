import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { normalizeTaxId, taxIdKind } from "../../lib/tax-id.js";
import { allowRoles } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { lockStaffSession } from "../auth/auth.staff.js";

// Dados da loja que saem na nota. As rotas ficam atras de requireAuth e allowRoles do storeRouter.
export const profileRouter = Router();

const text = (max: number) => z.string().trim().min(1).max(max);
const address = z.object({
  street: text(160), number: text(20), complement: text(80).optional(), district: text(80), city: text(80),
  state: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  postalCode: z.string().trim().transform((value) => value.replace("-", "")).pipe(z.string().regex(/^\d{8}$/)),
}).strict();
const profile = z.object({
  legalName: z.string().trim().min(2).max(160), tradeName: text(160).nullable().default(null),
  taxId: z.string().max(30).transform(normalizeTaxId).refine((value) => taxIdKind(value) === "CNPJ", { message: "CNPJ invalido." }),
  stateRegistration: z.string().trim().toUpperCase().regex(/^(?:ISENTO|[0-9A-Z./-]{2,20})$/).nullable().default(null),
  phone: z.string().trim().max(20).regex(/^[+()\d\s-]{8,}$/).nullable().default(null), address,
}).strict();
export type StoreIssuer = z.infer<typeof profile>;

const publicProfile = { legalName: true, tradeName: true, taxId: true, stateRegistration: true, phone: true, address: true } satisfies Prisma.StoreProfileSelect;

/** Trava a linha da loja: quem emite pega o proximo numero sem repetir nem pular. */
export async function takeInvoiceNumber(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT id FROM "StoreProfile" WHERE id = 1 FOR UPDATE`;
  const row = await tx.storeProfile.findUnique({ where: { id: 1 }, select: publicProfile });
  if (!row?.taxId) throw new AppError(409, "STORE_PROFILE_REQUIRED", "Preencha os dados da loja antes de emitir notas.");
  const { lastInvoiceNumber } = await tx.storeProfile.update({
    where: { id: 1 }, data: { lastInvoiceNumber: { increment: 1 } }, select: { lastInvoiceNumber: true },
  });
  return { issuer: row as StoreIssuer, number: lastInvoiceNumber };
}

profileRouter.get("/", async (_request, response) => {
  const row = await prisma.storeProfile.findUnique({ where: { id: 1 }, select: publicProfile });
  response.json({ data: row?.taxId ? row : null });
});

profileRouter.put("/", allowRoles("ADMIN"), validate(z.object({ body: profile })), async (request, response) => {
  const actor = request.auth!;
  const input = request.body as StoreIssuer;
  const data = await prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, ["ADMIN"]);
    const saved = await tx.storeProfile.upsert({ where: { id: 1 }, create: { id: 1, ...input }, update: input, select: publicProfile });
    await tx.auditLog.create({ data: { actorUserId: actor.userId, action: "store.profile.update", entity: "StoreProfile", entityId: "1" } });
    return saved;
  });
  response.json({ data });
});
