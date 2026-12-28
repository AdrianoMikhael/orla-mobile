import { Router } from "express";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { allowRoles, requireAuth } from "../../middlewares/auth.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { storeRoles } from "../auth/auth.roles.js";
import { inviteStaff } from "../auth/auth.staff.js";
import { publicUser } from "../auth/auth.shared.js";
import { catalogAdminRouter } from "./store.catalog-admin.js";
import { cashRouter } from "./store.cash.routes.js";
import { customersRouter } from "./store.customers.js";
import { fiscalRouter, invoicesRouter } from "./store.invoices.routes.js";
import { profileRouter } from "./store.profile.js";
import { warrantyRouter } from "./store.warranty.js";
import { financeSummary, findFinanceMovements } from "./store.finance.js";
import { issueInvoice } from "./store.invoices.js";
import { issueInvoiceSchema } from "./store.invoices.schemas.js";
import { findStoreItems, scanInventoryUnit } from "./store.inventory.js";
import { findSale, findSales, recordCounterSale } from "./store.sales.js";
import { recordCounterReturn } from "./store.returns.js";
import {
  counterSaleSchema, financeSchema, inviteSchema, itemScanSchema, itemSearchSchema, movementsSchema, partialReturnSchema, refundSchema, saleIdSchema,
  saleSearchSchema, teamSchema, type FinanceSearch, type ItemSearch, type MovementSearch, type SaleSearch, type TeamSearch,
} from "./store.schemas.js";

export const storeRouter = Router();
storeRouter.use(requireAuth, allowRoles(...storeRoles));
const owner = allowRoles("ADMIN");
storeRouter.use("/catalog", catalogAdminRouter);
storeRouter.use("/cash", cashRouter);
storeRouter.use("/customers", customersRouter);
storeRouter.use("/warranties", warrantyRouter);
storeRouter.use("/profile", profileRouter);
storeRouter.use("/invoices", invoicesRouter);
storeRouter.use("/fiscal", fiscalRouter);

storeRouter.get("/items", validate(itemSearchSchema), async (request, response) => {
  response.json(await findStoreItems(request.query as unknown as ItemSearch));
});

storeRouter.post("/items/scan", validate(itemScanSchema), async (request, response) => {
  response.json({ data: await scanInventoryUnit(request.body) });
});

storeRouter.get("/sales", validate(saleSearchSchema), async (request, response) => {
  response.json(await findSales(request.query as unknown as SaleSearch, request.auth!));
});

storeRouter.get("/sales/:id", validate(saleIdSchema), async (request, response) => {
  const { id } = saleIdSchema.shape.params.parse(request.params);
  response.json({ data: await findSale(id, request.auth!) });
});

storeRouter.post("/sales", validate(counterSaleSchema), async (request, response) => {
  const key = request.get("idempotency-key");
  if (!key || !/^[A-Za-z0-9_-]{8,120}$/.test(key)) {
    throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Envie Idempotency-Key com 8 a 120 letras, numeros, hifens ou sublinhados.");
  }
  const result = await recordCounterSale(request.body, key, request.auth!, request.ip);
  response.status(result.replayed ? 200 : 201).json({ data: result.data });
});

storeRouter.post("/sales/:id/refund", owner, validate(refundSchema), async (request, response) => {
  const { id } = saleIdSchema.shape.params.parse(request.params);
  const result = await recordCounterReturn({ id, key: "full-refund", reason: request.body.reason, reference: request.body.reference }, request.auth!, request.ip);
  response.json({ data: result.sale });
});

storeRouter.post("/sales/:id/returns", owner, validate(partialReturnSchema), async (request, response) => {
  const { id } = saleIdSchema.shape.params.parse(request.params);
  const key = request.get("idempotency-key");
  if (!key || !/^[A-Za-z0-9_-]{8,120}$/.test(key)) throw new AppError(400, "IDEMPOTENCY_KEY_REQUIRED", "Informe Idempotency-Key.");
  response.json({ data: await recordCounterReturn({ id, key: `partial:${key}`, ...request.body }, request.auth!, request.ip) });
});

storeRouter.post("/sales/:id/invoice", validate(issueInvoiceSchema), async (request, response) => {
  const { id } = saleIdSchema.shape.params.parse(request.params);
  const result = await issueInvoice(id, request.body, request.auth!, request.ip);
  response.status(result.replayed ? 200 : 201).json({ data: result.data });
});

storeRouter.get("/finance/summary", owner, validate(financeSchema), async (request, response) => {
  response.json({ data: await financeSummary(request.query as unknown as FinanceSearch) });
});

storeRouter.get("/finance/movements", owner, validate(movementsSchema), async (request, response) => {
  response.json(await findFinanceMovements(request.query as unknown as MovementSearch));
});

storeRouter.get("/team", owner, validate(teamSchema), async (request, response) => {
  const { after, limit, status } = request.query as unknown as TeamSearch;
  const rows = await prisma.user.findMany({
    where: { role: { in: [...storeRoles] }, deletedAt: null, status, id: after ? { gt: after } : undefined },
    select: publicUser, orderBy: { id: "asc" }, take: limit + 1,
  });
  const data = rows.slice(0, limit);
  response.json({ data, meta: { nextCursor: rows.length > limit ? data.at(-1)!.id : null } });
});

if (env.STAFF_ACCESS_ENABLED) {
  storeRouter.post("/team/invitations", owner, validate(inviteSchema), async (request, response) => {
    const data = await inviteStaff(request.body, request.auth!, request.ip);
    response.status(202).json({ data });
  });
}
