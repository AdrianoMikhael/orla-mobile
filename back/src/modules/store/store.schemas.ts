import { CounterPaymentMethod, InventoryIdentifierKind, OrderChannel, OrderStatus, PaymentStatus, StockTracking, UserStatus } from "@prisma/client";
import { z } from "zod";
import { email } from "../auth/auth.schemas.js";

const id = z.uuid().toLowerCase();
const limit = z.coerce.number().int().min(1).max(50).default(20);
const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value))
  // O fuso pode empurrar a data para fora dos anos que o banco aceita.
  .refine((value) => value.getUTCFullYear() >= 1 && value.getUTCFullYear() <= 9999, { message: "Informe uma data valida." });
const currency = z.string().regex(/^[A-Z]{3}$/).default("BRL");
const sku = z.string().trim().min(1).max(80);
const method = z.enum(CounterPaymentMethod).optional();
export const paymentReferenceInput = z.string().trim().min(6).max(98).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
  .refine((value) => !/^\d{13,19}$/.test(value), { message: "Use a referencia da operacao e o terminal, sem dados do cartao." });
const channel = z.enum(OrderChannel).optional();
export const dateFields = { from: date.optional(), to: date.optional() };

export function validPeriod({ from, to }: { from?: Date; to?: Date }) {
  return (!from && !to) || (!!from && !!to && to > from && to.getTime() - from.getTime() <= 366 * 86_400_000);
}

export const periodError = "Informe um intervalo de datas crescente de ate 366 dias.";
export const saleCursor = z.string().max(70).transform((value) => value.split("~"))
  .pipe(z.tuple([date, id])).transform(([createdAt, orderId]) => ({ createdAt, id: orderId }));

export const itemSearchSchema = z.object({ query: z.object({
  sku: sku.optional(), search: z.string().trim().min(2).max(100).optional(),
  category: z.string().trim().min(1).max(140).optional(), tracking: z.enum(StockTracking).optional(),
  available: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
  after: id.optional(), limit,
}).strict() });

export const itemScanSchema = z.object({ body: z.object({
  identifier: z.string().trim().min(8).max(80), kind: z.enum(InventoryIdentifierKind),
}).strict() });

export const counterSaleSchema = z.object({ body: z.object({
  method: z.enum(CounterPaymentMethod),
  paymentReference: paymentReferenceInput.optional(),
  paymentReceived: z.literal(true),
  /** Total ja com o desconto. */
  expectedTotalCents: z.number().int().min(1).max(2_147_483_647),
  discountCents: z.number().int().min(0).max(2_147_483_647).optional(),
  /** Toda venda tem cliente, com o cadastro completo. */
  customerId: id,
  items: z.array(z.object({
    variantId: id, quantity: z.number().int().min(1).max(100), unitIds: z.array(id).max(25).optional(),
  }).strict()).min(1).max(30).refine((items) => new Set(items.map(({ variantId }) => variantId)).size === items.length, {
    message: "Agrupe as quantidades de uma mesma variacao na mesma linha.",
  }),
}).strict() });

export const saleSearchSchema = z.object({ query: z.object({
  ...dateFields, limit, after: saleCursor.optional(), channel, method,
  number: z.string().trim().toUpperCase().regex(/^(?:PLA|ORL)-[A-F0-9]{32}$/).optional(),
  sku: sku.optional(), sellerId: id.optional(), customerId: id.optional(),
  status: z.enum(OrderStatus).optional(), paymentStatus: z.enum(PaymentStatus).optional(),
}).strict().refine(validPeriod, { message: periodError, path: ["to"] }) });

export const saleIdSchema = z.object({ params: z.object({ id }) });
export const refundSchema = saleIdSchema.extend({ body: z.object({
  reason: z.string().trim().min(5).max(300), refundCompleted: z.literal(true), itemsReceivedAndSellable: z.literal(true),
  reference: paymentReferenceInput.optional(),
}).strict() });
export const partialReturnSchema = saleIdSchema.extend({ body: z.object({
  reason: z.string().trim().min(5).max(300), refundCompleted: z.literal(true), reference: paymentReferenceInput.optional(),
  items: z.array(z.object({
    orderItemId: id, quantity: z.number().int().min(1).max(100), disposition: z.enum(["RESTOCK", "QUARANTINE"]),
  }).strict()).min(1).max(100).refine((items) => new Set(items.map(({ orderItemId }) => orderItemId)).size === items.length, {
    message: "Envie apenas uma linha por item vendido.",
  }),
}).strict() });

export const financeSchema = z.object({ query: z.object({
  from: date, to: date, currency, channel, method,
}).strict().refine(validPeriod, { message: periodError, path: ["to"] }) });

export const movementsSchema = z.object({ query: z.object({
  from: date, to: date, currency, channel, method, limit, after: saleCursor.optional(),
  kind: z.enum(["RECEIPT", "REFUND"]).default("RECEIPT"),
  number: z.string().trim().toUpperCase().regex(/^(?:PLA|ORL)-[A-F0-9]{32}$/).optional(),
}).strict().refine(validPeriod, { message: periodError, path: ["to"] }) });

export const teamSchema = z.object({ query: z.object({
  status: z.enum(UserStatus).optional(), after: id.optional(), limit,
}).strict() });
export const inviteSchema = z.object({ body: z.object({
  name: z.string().trim().min(2).max(160),
  email: email.refine((value) => !value.endsWith("@erased.orla.invalid"), "Dominio reservado."),
  role: z.enum(["STAFF", "MANAGER"]),
}).strict() });

export type ItemSearch = z.infer<typeof itemSearchSchema>["query"];
export type ItemScan = z.infer<typeof itemScanSchema>["body"];
export type CounterSale = z.infer<typeof counterSaleSchema>["body"];
export type SaleSearch = z.infer<typeof saleSearchSchema>["query"];
export type FinanceSearch = z.infer<typeof financeSchema>["query"];
export type MovementSearch = z.infer<typeof movementsSchema>["query"];
export type TeamSearch = z.infer<typeof teamSchema>["query"];
