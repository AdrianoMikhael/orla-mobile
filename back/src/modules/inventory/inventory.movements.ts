import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";

export type StockMovementSearch = {
  from?: Date; to?: Date; variantId?: string; direction?: "in" | "out"; limit: number; after?: { createdAt: Date; id: string };
};

/** Reserva e liberacao de pedido online nao mexem no que ha na loja, e quantidade zero nao e entrada nem saida. */
const physical = { type: { notIn: ["SALE_RESERVATION", "SALE_RELEASE"] }, quantity: { not: 0 } } satisfies Prisma.StockMovementWhereInput;
const sign = { in: { gt: 0 }, out: { lt: 0 } } as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function findStockMovements(input: StockMovementSearch) {
  const scope: Prisma.StockMovementWhereInput = {
    ...physical, variantId: input.variantId, createdAt: input.from ? { gte: input.from, lt: input.to } : undefined,
  };
  const total = (direction: "in" | "out") => prisma.stockMovement.aggregate({
    where: { ...scope, quantity: sign[direction] }, _sum: { quantity: true },
  });
  const [rows, entered, left] = await prisma.$transaction([
    prisma.stockMovement.findMany({
      where: {
        ...scope, ...(input.direction && { quantity: sign[input.direction] }),
        OR: input.after ? [
          { createdAt: { lt: input.after.createdAt } },
          { createdAt: input.after.createdAt, id: { lt: input.after.id } },
        ] : undefined,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: input.limit + 1,
      select: {
        id: true, type: true, quantity: true, reason: true, createdAt: true, referenceType: true, referenceId: true,
        unit: { select: { identifierLastFour: true } }, createdBy: { select: { id: true, name: true } },
        variant: { select: { id: true, sku: true, name: true, product: { select: { name: true } } } },
      },
    }),
    total("in"), total("out"),
  ], { isolationLevel: "RepeatableRead" });
  const page = rows.slice(0, input.limit);
  const numbers = await referenceNumbers(page);
  const last = page.at(-1);
  return {
    data: page.map(({ referenceType: _type, referenceId, createdBy, ...row }) => ({
      ...row, actor: createdBy, reference: (referenceId && numbers.get(referenceId)) || null,
    })),
    meta: {
      nextCursor: rows.length > input.limit && last ? `${last.createdAt.toISOString()}~${last.id}` : null,
      totals: { in: entered._sum.quantity ?? 0, out: -(left._sum.quantity ?? 0) },
    },
  };
}

async function referenceNumbers(rows: Array<{ referenceType: string | null; referenceId: string | null }>) {
  const idsOf = (type: string) => [...new Set(rows.flatMap((row) => row.referenceType === type && row.referenceId && uuid.test(row.referenceId) ? [row.referenceId] : []))];
  const select = { id: true, number: true } as const;
  const [sales, purchases] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: idsOf("Order") } }, select }),
    prisma.purchaseOrder.findMany({ where: { id: { in: idsOf("PurchaseOrder") } }, select }),
  ]);
  return new Map<string, { kind: "SALE" | "PURCHASE"; id: string; number: string }>([
    ...sales.map((row) => [row.id, { kind: "SALE" as const, ...row }] as const),
    ...purchases.map((row) => [row.id, { kind: "PURCHASE" as const, ...row }] as const),
  ]);
}
