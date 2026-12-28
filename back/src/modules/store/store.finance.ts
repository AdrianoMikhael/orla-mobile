import { type CounterPaymentMethod, type OrderChannel, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type { FinanceSearch, MovementSearch } from "./store.schemas.js";

type Group = {
  channel: OrderChannel; method: CounterPaymentMethod | null; provider: string;
  receivedCents: bigint; refundedCents: bigint; receipts: bigint; refunds: bigint;
};

// Prisma stores these DateTime columns as UTC timestamps without a time zone.
const utcTimestamp = (date: Date) => Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

function financeScope(input: FinanceSearch & { number?: string }) {
  const channel = input.channel ? Prisma.sql`AND o."channel" = ${input.channel}::"OrderChannel"` : Prisma.empty;
  const method = input.method ? Prisma.sql`AND p."counterMethod" = ${input.method}::"CounterPaymentMethod"` : Prisma.empty;
  const number = input.number ? Prisma.sql`AND o.number = ${input.number}` : Prisma.empty;
  return Prisma.sql`o."currency" = ${input.currency} ${channel} ${method} ${number}`;
}

function refundSource(input: FinanceSearch & { number?: string }) {
  const scope = financeScope(input);
  const from = utcTimestamp(input.from);
  const to = utcTimestamp(input.to);
  return Prisma.sql`
    SELECT p.id, o.id AS "orderId", o.number, o.currency, o.channel, p."counterMethod" AS method, p.provider,
      p."amountCents", p."refundedAt" AS "occurredAt"
    FROM "Payment" p JOIN "Order" o ON o.id = p."orderId"
    WHERE p."refundedAt" >= ${from} AND p."refundedAt" < ${to} AND p.status = 'REFUNDED' AND ${scope}
      AND NOT EXISTS (SELECT 1 FROM "CashMovement" m WHERE m."orderId" = o.id AND m.kind = 'REFUND')
    UNION ALL
    SELECT m.id, o.id, o.number, o.currency, o.channel, m.method, p.provider, m."amountCents", m."createdAt"
    FROM "CashMovement" m JOIN "Order" o ON o.id = m."orderId" JOIN "Payment" p ON p."orderId" = o.id
    WHERE m.kind = 'REFUND' AND m."createdAt" >= ${from} AND m."createdAt" < ${to} AND ${scope}`;
}

export async function financeSummary(input: FinanceSearch) {
  const scope = financeScope(input);
  const from = utcTimestamp(input.from);
  const to = utcTimestamp(input.to);

  const [groups, historicalRefundsWithoutDate] = await prisma.$transaction([
    prisma.$queryRaw<Group[]>`
      WITH movements AS (
        SELECT o."channel", p."counterMethod" AS method, p.provider, p."amountCents", false AS refund
        FROM "Payment" p JOIN "Order" o ON o.id = p."orderId"
        WHERE p."paidAt" >= ${from} AND p."paidAt" < ${to}
          AND p.status IN ('PAID', 'REFUNDED') AND ${scope}
        UNION ALL
        SELECT channel, method, provider, "amountCents", true FROM (${refundSource(input)}) refunds
      )
      SELECT channel, method, provider,
        COALESCE(SUM("amountCents") FILTER (WHERE NOT refund), 0) AS "receivedCents",
        COALESCE(SUM("amountCents") FILTER (WHERE refund), 0) AS "refundedCents",
        COUNT(*) FILTER (WHERE NOT refund) AS receipts, COUNT(*) FILTER (WHERE refund) AS refunds
      FROM movements GROUP BY channel, method, provider ORDER BY channel, method, provider`,
    prisma.payment.count({
      where: {
        status: "REFUNDED", refundedAt: null, paidAt: { gte: input.from, lt: input.to },
        counterMethod: input.method, order: { currency: input.currency, channel: input.channel },
      },
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  const received = groups.reduce((total, group) => total + group.receivedCents, 0n);
  const refunded = groups.reduce((total, group) => total + group.refundedCents, 0n);
  return {
    from: input.from, to: input.to, currency: input.currency, historicalRefundsWithoutDate,
    receivedCents: received.toString(), refundedCents: refunded.toString(), netCents: (received - refunded).toString(),
    groups: groups.map((group) => ({
      ...group, receivedCents: group.receivedCents.toString(), refundedCents: group.refundedCents.toString(),
      receipts: Number(group.receipts), refunds: Number(group.refunds),
    })),
  };
}

export async function findFinanceMovements(input: MovementSearch) {
  if (input.kind === "REFUND") {
    const after = input.after ? Prisma.sql`WHERE ("occurredAt", id) < (${utcTimestamp(input.after.createdAt)}, ${input.after.id}::uuid)` : Prisma.empty;
    const rows = await prisma.$queryRaw<Array<{
      id: string; orderId: string; number: string; currency: string; channel: OrderChannel;
      method: CounterPaymentMethod | null; provider: string; amountCents: number; occurredAt: Date;
    }>>`SELECT * FROM (${refundSource(input)}) refunds ${after}
      ORDER BY "occurredAt" DESC, id DESC LIMIT ${input.limit + 1}`;
    const page = rows.slice(0, input.limit);
    const last = page.at(-1);
    return {
      data: page.map(({ orderId, number, currency, channel, ...entry }) => ({
        ...entry, kind: input.kind, order: { id: orderId, number, currency, channel },
      })),
      meta: { nextCursor: rows.length > input.limit && last ? `${last.occurredAt.toISOString()}~${last.id}` : null },
    };
  }
  const rows = await prisma.payment.findMany({
    where: {
      paidAt: { gte: input.from, lt: input.to },
      status: { in: ["PAID", "REFUNDED"] },
      counterMethod: input.method,
      order: { channel: input.channel, currency: input.currency, number: input.number },
      OR: input.after ? [
        { paidAt: { lt: input.after.createdAt } },
        { paidAt: input.after.createdAt, id: { lt: input.after.id } },
      ] : undefined,
    },
    orderBy: [{ paidAt: "desc" }, { id: "desc" }], take: input.limit + 1,
    select: {
      id: true, provider: true, counterMethod: true, amountCents: true, paidAt: true,
      order: { select: { id: true, number: true, currency: true, channel: true } },
    },
  });
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    data: page.map((row) => ({
      id: row.id, kind: input.kind, occurredAt: row.paidAt, provider: row.provider, method: row.counterMethod,
      amountCents: row.amountCents, order: row.order,
    })),
    meta: { nextCursor: rows.length > input.limit && last ? `${last.paidAt!.toISOString()}~${last.id}` : null },
  };
}
