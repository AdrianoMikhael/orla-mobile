import { randomUUID } from "node:crypto";
import { type Prisma, UserRole } from "@prisma/client";
import { orderTotals } from "../../lib/money.js";
import { prisma } from "../../lib/prisma.js";
import { personalFingerprint } from "../../lib/privacy.crypto.js";
import { AppError } from "../../middlewares/errors.js";
import { storeRoles } from "../auth/auth.roles.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import type { AccessContext } from "../auth/auth.tokens.js";
import { sellCounterItems } from "../orders/orders.inventory.js";
import type { CounterSale, SaleSearch } from "./store.schemas.js";
import { ensureCustomer } from "./store.customers.js";
import { creditSalePoints } from "./store.loyalty.js";
import { checkCashReference, openShiftFor, paymentReference } from "./store.cash.js";

const saleSelect = {
  id: true, number: true, userId: true, channel: true, status: true,
  currency: true, totalCents: true, discountCents: true, createdAt: true,
  payment: { select: { status: true, provider: true, counterMethod: true, paidAt: true, refundedAt: true } },
  customer: { select: { id: true, name: true } },
} satisfies Prisma.OrderSelect;

const soldSelect = {
  ...saleSelect, subtotalCents: true, shippingCents: true,
  items: { select: {
    id: true, variantId: true, unitId: true, sku: true, productName: true, variantName: true,
    quantity: true, unitPriceCents: true, totalCents: true,
    unit: { select: { identifierLastFour: true } }, refundItems: { select: { quantity: true } },
  }, orderBy: { id: "asc" } },
  loyaltyEntries: { select: { points: true } },
} satisfies Prisma.OrderSelect;
const detailSelect = {
  ...soldSelect, invoices: { where: { status: "ISSUED" }, select: { id: true, series: true, number: true }, take: 1 },
} satisfies Prisma.OrderSelect;

function presentSale<T extends { userId: string; channel: "ONLINE" | "COUNTER" }>({ userId, ...order }: T) {
  return { ...order, sellerId: order.channel === "COUNTER" ? userId : null };
}

type SoldOrder = Prisma.OrderGetPayload<{ select: typeof soldSelect }>;
type Invoice = { id: string; series: number; number: number };

function presentDetail({ loyaltyEntries, items, invoices, ...order }: SoldOrder & { invoices?: Invoice[] }) {
  return {
    ...presentSale(order), loyaltyPoints: loyaltyEntries.reduce((total, { points }) => total + points, 0),
    invoice: invoices?.[0] ?? null,
    items: items.map(({ refundItems, ...item }) => ({ ...item, returnedQuantity: refundItems.reduce((total, { quantity }) => total + quantity, 0) })),
  };
}

export async function findSales(input: SaleSearch, actor: AccessContext) {
  const staff = actor.role === UserRole.STAFF;
  if (staff && (input.channel === "ONLINE" || (input.sellerId && input.sellerId !== actor.userId))) {
    throw new AppError(403, "FORBIDDEN", "Consulte apenas as suas vendas de balcao.");
  }
  if (input.channel === "ONLINE" && (input.sellerId || input.method)) {
    throw new AppError(400, "INVALID_SALE_FILTER", "Vendedor e meio manual so podem filtrar vendas de balcao.");
  }
  const rows = await prisma.order.findMany({
    where: {
      channel: staff || input.sellerId ? "COUNTER" : input.channel,
      userId: staff ? actor.userId : input.sellerId, number: input.number, status: input.status,
      createdAt: input.from ? { gte: input.from, lt: input.to } : undefined,
      customerId: input.customerId,
      items: input.sku ? { some: { sku: input.sku } } : undefined,
      payment: input.method || input.paymentStatus ? { counterMethod: input.method, status: input.paymentStatus } : undefined,
      OR: input.after ? [
        { createdAt: { lt: input.after.createdAt } },
        { createdAt: input.after.createdAt, id: { lt: input.after.id } },
      ] : undefined,
    },
    select: saleSelect, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: input.limit + 1,
  });
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    data: page.map(presentSale),
    meta: { nextCursor: rows.length > input.limit && last ? `${last.createdAt.toISOString()}~${last.id}` : null },
  };
}

export async function findSale(id: string, actor: AccessContext) {
  const scope = actor.role === UserRole.STAFF ? { userId: actor.userId, channel: "COUNTER" as const } : undefined;
  const order = await prisma.order.findUnique({ where: { id, ...scope }, select: detailSelect });
  if (!order) throw new AppError(404, "SALE_NOT_FOUND", "Venda nao encontrada.");
  return presentDetail(order);
}

export async function recordCounterSale(input: CounterSale, key: string, actor: AccessContext, ipAddress?: string) {
  const idempotencyKey = `hmac:${personalFingerprint("counter-sale-key", key)}`;
  const items = input.items.map(({ variantId, quantity, unitIds }) => ({ variantId, quantity, unitIds: [...(unitIds ?? [])].sort() }))
    .sort((first, second) => first.variantId.localeCompare(second.variantId));
  const reference = input.paymentReference ? paymentReference("RECEIPT", input.method, input.paymentReference) : undefined;
  const discountCents = input.discountCents ?? 0;
  const requestHash = personalFingerprint("counter-sale", JSON.stringify({
    items, method: input.method, expectedTotalCents: input.expectedTotalCents, referenceHash: reference?.referenceHash,
    // Ausente some do JSON: venda sem desconto mantem o mesmo hash de antes.
    discountCents: discountCents || undefined, customerId: input.customerId,
  }));
  return prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, storeRoles);
    const existing = await tx.order.findUnique({
      where: { userId_idempotencyKey: { userId: actor.userId, idempotencyKey } },
      select: { id: true, requestHash: true },
    });
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new AppError(409, "IDEMPOTENCY_CONFLICT", "Esta chave ja foi usada para outra venda.");
      }
      const order = await tx.order.findUniqueOrThrow({ where: { id: existing.id }, select: detailSelect });
      return { data: presentDetail(order), replayed: true };
    }

    const shiftId = await openShiftFor(tx, actor.userId);
    if (reference) await checkCashReference(tx, reference.referenceHash);
    await ensureCustomer(tx, input.customerId);
    const sold = await sellCounterItems(tx, items);
    const subtotalCents = sold.reduce((total, line) => total + line.totalCents, 0);
    if (discountCents && discountCents >= subtotalCents) {
      throw new AppError(409, "DISCOUNT_TOO_HIGH", "O desconto precisa ser menor que o valor da venda.", { subtotalCents });
    }
    const totals = orderTotals(sold, 0, discountCents);
    if (totals.totalCents !== input.expectedTotalCents) {
      throw new AppError(409, "SALE_PRICE_CHANGED", "O valor atual dos itens e diferente do valor informado.", {
        totalCents: totals.totalCents, subtotalCents, currency: "BRL",
      });
    }
    const id = randomUUID();
    const order = await tx.order.create({
      data: {
        id, number: `ORL-${id.replaceAll("-", "").toUpperCase()}`, userId: actor.userId, customerId: input.customerId,
        channel: "COUNTER", status: "DELIVERED", ...totals, idempotencyKey, requestHash,
        items: { create: sold },
        payment: { create: {
          provider: "orla-counter", counterMethod: input.method, amountCents: totals.totalCents, status: "PAID", paidAt: new Date(),
        } },
        statusHistory: { create: { toStatus: "DELIVERED", reason: "COUNTER_SALE", actorUserId: actor.userId } },
      },
      select: soldSelect, // Venda que acabou de nascer ainda nao tem nota.
    });
    await tx.stockMovement.createMany({
      data: sold.map(({ variantId, unitId, quantity }) => ({
        variantId, unitId, quantity: -quantity, type: "SALE", reason: "COUNTER_SALE",
        createdById: actor.userId, referenceType: "Order", referenceId: order.id,
      })),
    });
    await tx.cashMovement.create({
      data: { shiftId, orderId: order.id, kind: "RECEIPT", method: input.method, amountCents: totals.totalCents, ...reference },
    });
    await tx.auditLog.create({
      data: { actorUserId: actor.userId, action: "store.sale.record", entity: "Order", entityId: order.id, ipAddress,
        metadata: discountCents ? { discountCents } : undefined },
    });
    const points = await creditSalePoints(tx, { id: order.id, customerId: input.customerId, totalCents: totals.totalCents });
    return { data: { ...presentDetail(order), loyaltyPoints: points }, replayed: false };
  });
}

