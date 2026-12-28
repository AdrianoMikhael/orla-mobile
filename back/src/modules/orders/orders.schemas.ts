import { z } from "zod";
import { env } from "../../config/env.js";
import { email } from "../auth/auth.schemas.js";

const address = z.object({
  recipient: z.string().trim().min(2).max(160),
  postalCode: z.string().trim().min(8).max(12),
  street: z.string().trim().min(2).max(180),
  number: z.string().trim().min(1).max(30),
  complement: z.string().trim().max(120).optional(),
  district: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(120),
  state: z.string().trim().length(2).transform((value) => value.toUpperCase()),
  country: z.string().trim().length(2).default("BR"),
  recipientPhone: z.string().trim().min(8).max(30).regex(/^[+()\d\s-]+$/).optional(),
});

export const createOrderSchema = z.object({
  body: z.object({
    items: z.array(z.object({ variantId: z.uuid(), quantity: z.number().int().min(1).max(20) })).min(1).max(30),
    address,
    buyer: z.object({ name: z.string().trim().min(2).max(160), email }).strict().optional(),
  }).strict().refine(({ buyer }) => !env.staffOnly || !!buyer, {
    path: ["buyer"], message: "Informe o nome e o e-mail do comprador.",
  }),
});

export const idSchema = z.object({ params: z.object({ id: z.uuid() }) });

export const returnSchema = idSchema.extend({
  body: z.object({ reason: z.string().trim().min(5).max(300) }),
});
