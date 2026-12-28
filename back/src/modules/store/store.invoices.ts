import { randomUUID } from "node:crypto";
import { type Prisma, UserRole } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env.js";
import { fiscalGateway, type FiscalResult } from "../../integrations/fiscal.js";
import { providerResult, withDeadline } from "../../integrations/transport.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { openPersonalData, sealPersonalData } from "../../lib/privacy.crypto.js";
import { taxIdKind, type TaxIdKind } from "../../lib/tax-id.js";
import { AppError } from "../../middlewares/errors.js";
import { storeRoles } from "../auth/auth.roles.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import type { AccessContext } from "../auth/auth.tokens.js";
import type { InvoiceSearch, IssueInvoice } from "./store.invoices.schemas.js";
import { customerCpf } from "./store.customers.js";
import { takeInvoiceNumber, type StoreIssuer } from "./store.profile.js";

/** Um envio sem resposta pode ser repetido depois deste prazo. */
const RETRY_AFTER_MS = 60_000;
const managers = [UserRole.MANAGER, UserRole.ADMIN] as const;

const listSelect = {
  id: true, series: true, number: true, status: true, issuedAt: true, fiscalStatus: true,
  order: { select: { id: true, number: true, totalCents: true, payment: { select: { counterMethod: true } } } },
} satisfies Prisma.InvoiceSelect;

const detailSelect = {
  id: true, series: true, number: true, status: true, issuer: true, issuedAt: true, cancelledAt: true, cancelReason: true,
  recipientKind: true, recipientLastFour: true, recipientCiphertext: true,
  fiscalStatus: true, fiscalProvider: true, fiscalAccessKey: true, fiscalProtocol: true, fiscalUrl: true,
  fiscalCode: true, fiscalMessage: true, fiscalRequestedAt: true, fiscalAuthorizedAt: true,
  order: { select: {
    id: true, number: true, status: true, createdAt: true, subtotalCents: true, discountCents: true, shippingCents: true, totalCents: true,
    customer: { select: { name: true } }, payment: { select: { counterMethod: true } },
    items: { select: {
      id: true, sku: true, productName: true, variantName: true, quantity: true, unitPriceCents: true, totalCents: true,
      unit: { select: { identifierLastFour: true } },
    }, orderBy: { id: "asc" } },
    cashMovements: { where: { kind: "REFUND" }, select: { amountCents: true } },
  } },
} satisfies Prisma.InvoiceSelect;
type Detail = Prisma.InvoiceGetPayload<{ select: typeof detailSelect }>;

/** O documento de quem comprou nunca sai inteiro da API: na tela e no papel vao so os quatro ultimos. */
function maskedTaxId(kind: string, last: string) {
  return kind === "CPF" ? `***.***.*${last.slice(0, 2)}-${last.slice(2)}` : `**.***.***/**${last.slice(0, 2)}-${last.slice(2)}`;
}

function present(row: Detail) {
  const { order: { payment, cashMovements, customer, ...sale }, recipientCiphertext: _sealed, recipientKind, recipientLastFour,
    fiscalStatus, fiscalProvider, fiscalAccessKey, fiscalProtocol, fiscalUrl, fiscalCode, fiscalMessage, fiscalRequestedAt, fiscalAuthorizedAt, ...invoice } = row;
  return {
    ...invoice,
    recipient: recipientKind && recipientLastFour ? { kind: recipientKind, masked: maskedTaxId(recipientKind, recipientLastFour) } : null,
    sale: {
      ...sale, method: payment?.counterMethod ?? null, customerName: customer?.name ?? null,
      refundedCents: cashMovements.reduce((total, { amountCents }) => total + amountCents, 0),
    },
    fiscal: {
      status: fiscalStatus, provider: fiscalProvider, accessKey: fiscalAccessKey, protocol: fiscalProtocol, consultUrl: fiscalUrl,
      code: fiscalCode, message: fiscalMessage, requestedAt: fiscalRequestedAt, authorizedAt: fiscalAuthorizedAt,
    },
  };
}

/** Atendente so alcanca as notas das proprias vendas de balcao. */
const scopeOf = (actor: AccessContext) => actor.role === UserRole.STAFF ? { userId: actor.userId, channel: "COUNTER" as const } : undefined;
const notFound = () => new AppError(404, "INVOICE_NOT_FOUND", "Nota nao encontrada.");

export async function findInvoices(input: InvoiceSearch, actor: AccessContext) {
  const rows = await prisma.invoice.findMany({
    where: {
      order: scopeOf(actor), status: input.status, number: input.number,
      issuedAt: input.from ? { gte: input.from, lt: input.to } : undefined,
      OR: input.after ? [
        { issuedAt: { lt: input.after.createdAt } }, { issuedAt: input.after.createdAt, id: { lt: input.after.id } },
      ] : undefined,
    },
    select: listSelect, orderBy: [{ issuedAt: "desc" }, { id: "desc" }], take: input.limit + 1,
  });
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    data: page.map(({ order: { payment, ...sale }, ...row }) => ({ ...row, sale: { ...sale, method: payment?.counterMethod ?? null } })),
    meta: { nextCursor: rows.length > input.limit && last ? `${last.issuedAt.toISOString()}~${last.id}` : null },
  };
}

export async function findInvoice(id: string, actor: AccessContext) {
  const row = await prisma.invoice.findFirst({ where: { id, order: scopeOf(actor) }, select: detailSelect });
  if (!row) throw notFound();
  return present(row);
}

export async function issueInvoice(orderId: string, input: IssueInvoice, actor: AccessContext, ipAddress?: string) {
  return prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, storeRoles);
    // Duas emissoes da mesma venda esperam aqui: a segunda encontra a nota da primeira.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId}::uuid FOR UPDATE`;
    const order = await tx.order.findUnique({ where: { id: orderId, ...scopeOf(actor) }, select: {
      status: true, customer: { select: { id: true, contactCiphertext: true } },
    } });
    if (!order) throw new AppError(404, "SALE_NOT_FOUND", "Venda nao encontrada.");
    const active = await tx.invoice.findUnique({ where: { activeOrderId: orderId }, select: detailSelect });
    if (active) {
      const recipient = active.recipientCiphertext ? openPersonalData(`invoice-recipient:${active.id}`, active.recipientCiphertext) : undefined;
      if (input.taxId && input.taxId !== recipient) throw new AppError(409, "INVOICE_ALREADY_ISSUED", "Esta venda ja tem uma nota com outros dados.");
      return { data: present(active), replayed: true };
    }
    if (order.status !== "DELIVERED") throw new AppError(409, "SALE_NOT_INVOICEABLE", "So venda concluida e nao devolvida recebe nota.");
    const taxId = input.taxId ?? customerCpf(order.customer);
    const { issuer, number } = await takeInvoiceNumber(tx);
    const id = randomUUID();
    const row = await tx.invoice.create({ data: {
      id, number, orderId, activeOrderId: orderId, issuer, issuedById: actor.userId,
      ...(taxId && {
        recipientCiphertext: sealPersonalData(`invoice-recipient:${id}`, taxId),
        recipientKind: taxIdKind(taxId), recipientLastFour: taxId.slice(-4),
      }),
    }, select: detailSelect });
    await tx.auditLog.create({ data: { actorUserId: actor.userId, action: "store.invoice.issue", entity: "Invoice", entityId: id, ipAddress } });
    return { data: present(row), replayed: false };
  });
}

async function lockInvoice(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${id}::uuid FOR UPDATE`;
  const row = await tx.invoice.findUnique({ where: { id }, select: detailSelect });
  if (!row) throw notFound();
  return row;
}

const retryable = (row: Detail) => !row.fiscalRequestedAt || Date.now() - row.fiscalRequestedAt.getTime() >= RETRY_AFTER_MS;
const pending = () => new AppError(409, "FISCAL_PENDING", "O governo ainda nao respondeu sobre esta nota. Aguarde um minuto e tente de novo.");

function requireFiscal() {
  if (!fiscalGateway.configured) throw new AppError(409, "FISCAL_NOT_CONFIGURED", "O servico fiscal ainda nao foi configurado.");
}

async function askFiscal<T>(invoiceId: string, run: (signal: AbortSignal) => Promise<T>) {
  try {
    return await withDeadline(run, env.INTEGRATION_TIMEOUT_MS);
  } catch {
    // Sem resposta nao se sabe se foi aceito: a nota continua pendente e o mesmo id e enviado de novo.
    logger.warn({ invoiceId }, "Servico fiscal sem resposta");
    throw new AppError(502, "FISCAL_UNAVAILABLE", "O servico fiscal nao respondeu. Tente de novo em um minuto.");
  }
}

const resultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("AUTHORIZED"), accessKey: z.string().regex(/^[0-9A-Z]{44}$/), protocol: z.string().min(1).max(60),
    consultUrl: z.url({ protocol: /^https$/ }).max(2_000).optional(),
  }),
  z.object({
    status: z.literal("REJECTED"), code: z.string().min(1).transform((value) => value.slice(0, 60)), message: z.string().transform((value) => value.slice(0, 300)),
  }),
]);

/** Envia a nota ao governo. Repetir e seguro: a nota ja autorizada volta como esta. */
export async function authorizeInvoice(id: string, actor: AccessContext, ipAddress?: string) {
  requireFiscal();
  const started = await prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, managers);
    const row = await lockInvoice(tx, id);
    if (row.fiscalStatus === "AUTHORIZED") return { row, requestedAt: null };
    if (row.status !== "ISSUED") throw new AppError(409, "INVOICE_CANCELLED", "Esta nota foi cancelada.");
    if (row.fiscalStatus === "PENDING" && !retryable(row)) throw pending();
    if (row.order.status !== "DELIVERED" && row.fiscalStatus !== "PENDING") {
      throw new AppError(409, "SALE_NOT_INVOICEABLE", "So venda concluida e nao devolvida recebe nota.");
    }
    const requestedAt = new Date();
    await tx.invoice.update({ where: { id }, data: {
      fiscalStatus: "PENDING", fiscalProvider: fiscalGateway.name, fiscalRequestedAt: requestedAt, fiscalCode: null, fiscalMessage: null,
    } });
    await tx.auditLog.create({ data: { actorUserId: actor.userId, action: "store.invoice.authorize", entity: "Invoice", entityId: id, ipAddress } });
    return { row, requestedAt };
  });
  const { row, requestedAt } = started;
  if (!requestedAt) return present(row);
  const { order } = row;
  const result: FiscalResult = await askFiscal(id, async (signal) => providerResult(resultSchema, await fiscalGateway.authorize({
    id, series: row.series, number: row.number, issuedAt: row.issuedAt, issuer: row.issuer as StoreIssuer, signal,
    recipient: row.recipientCiphertext
      ? { taxId: openPersonalData(`invoice-recipient:${id}`, row.recipientCiphertext), kind: row.recipientKind as TaxIdKind } : null,
    items: order.items.map(({ sku, productName, variantName, quantity, unitPriceCents, totalCents }) => ({
      sku, name: `${productName}, ${variantName}`, quantity, unitPriceCents, totalCents,
    })),
    payment: { method: order.payment?.counterMethod ?? null, amountCents: order.totalCents },
    subtotalCents: order.subtotalCents, discountCents: order.discountCents, totalCents: order.totalCents,
  })));
  // A resposta so vale para o envio que a pediu.
  await prisma.invoice.updateMany({
    where: { id, fiscalStatus: "PENDING", fiscalRequestedAt: requestedAt },
    data: result.status === "AUTHORIZED"
      ? { fiscalStatus: "AUTHORIZED", fiscalAccessKey: result.accessKey, fiscalProtocol: result.protocol, fiscalUrl: result.consultUrl, fiscalAuthorizedAt: new Date() }
      : { fiscalStatus: "REJECTED", fiscalCode: result.code, fiscalMessage: result.message },
  });
  return findInvoice(id, actor);
}

/** Cancela a nota da loja. Se ela ja vale no governo, o cancelamento la vem antes. */
export async function cancelInvoice(id: string, reason: string, actor: AccessContext, ipAddress?: string) {
  const before = await prisma.invoice.findUnique({ where: { id }, select: detailSelect });
  if (!before) throw notFound();
  if (before.status === "CANCELLED") return present(before);
  const authorized = before.fiscalStatus === "AUTHORIZED";
  if (authorized) {
    requireFiscal();
    await askFiscal(id, (signal) => fiscalGateway.cancel({
      id, accessKey: before.fiscalAccessKey!, protocol: before.fiscalProtocol!, reason, signal,
    }));
  }
  return prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, ["ADMIN"]);
    const row = await lockInvoice(tx, id);
    if (row.status === "CANCELLED") return present(row);
    if (row.fiscalStatus === "PENDING" || (row.fiscalStatus === "AUTHORIZED" && !authorized)) throw pending();
    const saved = await tx.invoice.update({ where: { id }, data: {
      status: "CANCELLED", activeOrderId: null, cancelledAt: new Date(), cancelledById: actor.userId, cancelReason: reason,
      ...(authorized && { fiscalStatus: "CANCELLED" }),
    }, select: detailSelect });
    await tx.auditLog.create({ data: { actorUserId: actor.userId, action: "store.invoice.cancel", entity: "Invoice", entityId: id, ipAddress } });
    return present(saved);
  });
}
