import { CounterPaymentMethod } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { allowRoles } from "../../middlewares/auth.js";
import { validate } from "../../middlewares/validate.js";
import { closeCashShift, getCashShift, openCashShift, reportCashDiscrepancy, resolveCashDiscrepancy, reviewCashShift } from "./store.cash.js";
import { paymentReferenceInput } from "./store.schemas.js";

export const cashRouter = Router();
const owner = allowRoles("ADMIN");
const cents = z.number().int().min(0).max(2_147_483_647);
const signed = z.number().int().min(-2_147_483_647).max(2_147_483_647);
const ids = z.object({ id: z.uuid().toLowerCase() });
const paging = z.object({ query: z.object({
  after: z.uuid().toLowerCase().optional(), limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(["OPEN", "CLOSED"]).optional(),
}).strict() });

cashRouter.get("/shifts", validate(paging), async (request, response) => {
  const input = request.query as unknown as z.infer<typeof paging>["query"];
  const rows = await prisma.cashShift.findMany({
    where: {
      cashierId: request.auth!.role === "ADMIN" ? undefined : request.auth!.userId,
      id: input.after ? { gt: input.after } : undefined,
      closedAt: input.status === "OPEN" ? null : input.status === "CLOSED" ? { not: null } : undefined,
    }, orderBy: { id: "asc" }, take: input.limit + 1,
    select: { id: true, cashierId: true, openedAt: true, closedAt: true, reviewedAt: true, openingCashCents: true },
  });
  const data = rows.slice(0, input.limit);
  response.json({ data, meta: { nextCursor: rows.length > input.limit ? data.at(-1)!.id : null } });
});

cashRouter.post("/shifts", validate(z.object({ body: z.object({ openingCashCents: cents }).strict() })), async (request, response) => {
  response.json({ data: await openCashShift(request.auth!, request.body.openingCashCents) });
});

cashRouter.get("/shifts/:id", validate(z.object({ params: ids })), async (request, response) => {
  response.json({ data: await getCashShift(request.auth!, ids.parse(request.params).id) });
});

cashRouter.post("/shifts/:id/close", validate(z.object({
  params: ids, body: z.object({ counted: z.object({ CASH: cents, PIX: signed, CARD_DEBIT: signed, CARD_CREDIT: signed }).strict() }).strict(),
})), async (request, response) => {
  response.json({ data: await closeCashShift(request.auth!, ids.parse(request.params).id, request.body.counted) });
});

cashRouter.post("/shifts/:id/review", owner, validate(z.object({ params: ids })), async (request, response) => {
  response.json({ data: await reviewCashShift(request.auth!, ids.parse(request.params).id) });
});

cashRouter.post("/discrepancies", validate(z.object({
  body: z.object({ method: z.enum(CounterPaymentMethod), amountCents: cents.min(1), reference: paymentReferenceInput }).strict(),
})), async (request, response) => {
  response.status(202).json({ data: await reportCashDiscrepancy(request.auth!, request.body) });
});

cashRouter.post("/discrepancies/:id/resolve", owner, validate(z.object({
  params: ids, body: z.object({ resolution: z.enum(["RECORDED", "REVERSED"]), verified: z.literal(true) }).strict(),
})), async (request, response) => {
  response.json({ data: await resolveCashDiscrepancy(request.auth!, ids.parse(request.params).id, request.body.resolution) });
});
