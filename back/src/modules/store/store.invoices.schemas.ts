import { InvoiceStatus } from "@prisma/client";
import { z } from "zod";
import { normalizeTaxId, taxIdKind } from "../../lib/tax-id.js";
import { dateFields, periodError, saleCursor, saleIdSchema, validPeriod } from "./store.schemas.js";

export const issueInvoiceSchema = saleIdSchema.extend({ body: z.object({
  /** Sem ele, a nota usa o CPF do cadastro. Serve para CNPJ e para venda antiga, sem cliente. */
  taxId: z.string().max(30).transform(normalizeTaxId).refine((value) => taxIdKind(value) !== null, { message: "CPF ou CNPJ invalido." }).optional(),
}).strict().default({}) });

export const cancelInvoiceSchema = saleIdSchema.extend({ body: z.object({ reason: z.string().trim().min(15).max(255) }).strict() });

export const invoiceSearchSchema = z.object({ query: z.object({
  ...dateFields, after: saleCursor.optional(), status: z.enum(InvoiceStatus).optional(),
  number: z.coerce.number().int().min(1).max(2_147_483_647).optional(), limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict().refine(validPeriod, { message: periodError, path: ["to"] }) });

export type IssueInvoice = z.infer<typeof issueInvoiceSchema>["body"];
export type InvoiceSearch = z.infer<typeof invoiceSearchSchema>["query"];
