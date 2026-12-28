import { CounterPaymentMethod, type CashMovementKind, type Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { personalFingerprint } from "../../lib/privacy.crypto.js";
import { AppError } from "../../middlewares/errors.js";
import { storeRoles } from "../auth/auth.roles.js";
import { lockStaffSession } from "../auth/auth.staff.js";
import { lockAuthUser } from "../auth/auth.shared.js";
import type { AccessContext } from "../auth/auth.tokens.js";

export type CashCounts = Record<CounterPaymentMethod, number>;
const methods = Object.values(CounterPaymentMethod);
const discrepancySelect = {
  id: true, shiftId: true, method: true, amountCents: true, referenceLastFour: true,
  resolution: true, createdAt: true, resolvedAt: true, movementId: true,
} as const;

export function paymentReference(kind: CashMovementKind, method: CounterPaymentMethod, value: string) {
  return { referenceHash: personalFingerprint("counter-reference", JSON.stringify([kind, method, value])),
    referenceLastFour: value.slice(-4) };
}

async function lockReference(tx: Prisma.TransactionClient, hash: string) {
  await tx.$queryRaw`SELECT true FROM pg_advisory_xact_lock(hashtextextended(${hash}, 0::bigint))`;
}

export async function checkCashReference(tx: Prisma.TransactionClient, hash: string) {
  await lockReference(tx, hash);
  if (await tx.cashDiscrepancy.findFirst({ where: { referenceHash: hash, resolution: "REVERSED" }, select: { id: true } })) {
    throw new AppError(409, "PAYMENT_REVERSED", "O recebimento foi registrado como revertido.");
  }
  if (await tx.cashMovement.findUnique({ where: { referenceHash: hash }, select: { id: true } })) {
    throw new AppError(409, "PAYMENT_REFERENCE_IN_USE", "Esta referencia ja pertence a um lancamento.");
  }
}

export async function openShiftFor(tx: Prisma.TransactionClient, cashierId: string) {
  const shift = await tx.cashShift.findFirst({ where: { cashierId, closedAt: null }, select: { id: true } });
  if (!shift) throw new AppError(409, "CASH_SHIFT_REQUIRED", "Abra o caixa antes de registrar o movimento.");
  return shift.id;
}

function audit(tx: Prisma.TransactionClient, actor: AccessContext, entityId: string, action: string, shift = true) {
  return tx.auditLog.create({
    data: { actorUserId: actor.userId, action, entity: shift ? "CashShift" : "CashDiscrepancy", entityId },
  });
}

async function expectedFor(tx: Prisma.TransactionClient, shift: { id: string; openingCashCents: number }) {
  const groups = await tx.cashMovement.groupBy({
    by: ["kind", "method"], where: { shiftId: shift.id }, _sum: { amountCents: true },
  });
  const expected: CashCounts = { CASH: shift.openingCashCents, PIX: 0, CARD_DEBIT: 0, CARD_CREDIT: 0 };
  for (const group of groups) {
    expected[group.method] += (group.kind === "RECEIPT" ? 1 : -1) * (group._sum.amountCents ?? 0);
  }
  return expected;
}

export function openCashShift(actor: AccessContext, openingCashCents: number) {
  return prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, storeRoles);
    const current = await tx.cashShift.findFirst({ where: { cashierId: actor.userId, closedAt: null } });
    if (current) {
      if (current.openingCashCents !== openingCashCents) throw new AppError(409, "CASH_SHIFT_ALREADY_OPEN", "O caixa ja esta aberto.");
      return current;
    }
    const shift = await tx.cashShift.create({ data: { cashierId: actor.userId, openingCashCents } });
    await audit(tx, actor, shift.id, "store.cash.open");
    return shift;
  });
}

export function closeCashShift(actor: AccessContext, id: string, counted: CashCounts) {
  return prisma.$transaction(async (tx) => {
    // Sale, refund, discrepancy and close all acquire the cashier lock before writing the shift.
    await lockStaffSession(tx, actor, storeRoles);
    const target = await tx.cashShift.findUnique({
      where: { id, cashierId: actor.role === "ADMIN" ? undefined : actor.userId }, select: { cashierId: true },
    });
    if (target && target.cashierId !== actor.userId) await lockAuthUser(tx, target.cashierId);
    const shift = target && await tx.cashShift.findUnique({ where: { id } });
    if (!shift) throw new AppError(404, "CASH_SHIFT_NOT_FOUND", "Caixa nao encontrado.");
    if (shift.closedAt) {
      if (methods.some((method) => (shift.counted as CashCounts)[method] !== counted[method])) {
        throw new AppError(409, "CASH_SHIFT_CLOSED", "O caixa ja foi fechado com outra contagem.");
      }
      return shift;
    }
    const expected = await expectedFor(tx, shift);
    const result = await tx.cashShift.update({ where: { id }, data: { closedAt: new Date(), counted, expected } });
    await audit(tx, actor, id, "store.cash.close");
    return result;
  });
}

export async function getCashShift(actor: AccessContext, id: string) {
  return prisma.$transaction(async (tx) => {
    const shift = await tx.cashShift.findUnique({
      where: { id, cashierId: actor.role === "ADMIN" ? undefined : actor.userId },
      include: { discrepancies: { select: discrepancySelect, orderBy: { createdAt: "desc" }, take: 50 } },
    });
    if (!shift) throw new AppError(404, "CASH_SHIFT_NOT_FOUND", "Caixa nao encontrado.");
    const expected = (shift.expected as CashCounts | null) ?? await expectedFor(tx, shift);
    const counted = shift.counted as CashCounts | null;
    return {
      ...shift, expected, differences: counted
        ? Object.fromEntries(methods.map((method) => [method, counted[method] - expected[method]])) : null,
    };
  }, { isolationLevel: "RepeatableRead" });
}

export function reportCashDiscrepancy(
  actor: AccessContext, input: { method: CounterPaymentMethod; amountCents: number; reference: string },
) {
  const ref = paymentReference("RECEIPT", input.method, input.reference);
  return prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, storeRoles);
    const shiftId = await openShiftFor(tx, actor.userId);
    await lockReference(tx, ref.referenceHash);
    const previous = await tx.cashDiscrepancy.findUnique({ where: { referenceHash: ref.referenceHash } });
    if (previous && (previous.shiftId !== shiftId || previous.amountCents !== input.amountCents)) {
      throw new AppError(409, "REFERENCE_ALREADY_REPORTED", "A referencia ja foi informada em outra ocorrencia.");
    }
    if (previous) return tx.cashDiscrepancy.findUniqueOrThrow({ where: { id: previous.id }, select: discrepancySelect });
    const entry = await tx.cashDiscrepancy.create({
      data: { ...ref, shiftId, method: input.method, amountCents: input.amountCents }, select: discrepancySelect,
    });
    await audit(tx, actor, entry.id, "store.cash.discrepancy", false);
    return entry;
  });
}

export function resolveCashDiscrepancy(actor: AccessContext, id: string, resolution: "RECORDED" | "REVERSED") {
  return prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, ["ADMIN"]);
    const entry = await tx.cashDiscrepancy.findUnique({ where: { id } });
    if (!entry) throw new AppError(404, "CASH_DISCREPANCY_NOT_FOUND", "Ocorrencia nao encontrada.");
    await lockReference(tx, entry.referenceHash);
    const current = await tx.cashDiscrepancy.findUniqueOrThrow({ where: { id } });
    if (current.resolution === resolution) return tx.cashDiscrepancy.findUniqueOrThrow({ where: { id }, select: discrepancySelect });
    if (current.resolution) throw new AppError(409, "CASH_DISCREPANCY_RESOLVED", "A ocorrencia ja foi resolvida.");
    const movement = await tx.cashMovement.findUnique({ where: { referenceHash: current.referenceHash } });
    if ((resolution === "RECORDED" && movement?.amountCents !== current.amountCents) || (resolution === "REVERSED" && movement)) {
      throw new AppError(409, "CASH_DISCREPANCY_MISMATCH", "Confira a referencia e o valor registrado.");
    }
    const result = await tx.cashDiscrepancy.update({
      where: { id }, data: { resolution, movementId: movement?.id, resolvedAt: new Date() }, select: discrepancySelect,
    });
    await audit(tx, actor, id, `store.cash.resolve.${resolution.toLowerCase()}`, false);
    return result;
  });
}

export function reviewCashShift(actor: AccessContext, id: string) {
  return prisma.$transaction(async (tx) => {
    await lockStaffSession(tx, actor, ["ADMIN"]);
    const shift = await tx.cashShift.findUnique({ where: { id } });
    if (!shift || !shift.closedAt) throw new AppError(409, "CASH_SHIFT_NOT_CLOSED", "Feche o caixa antes de revisar.");
    if (shift.reviewedAt) return shift;
    if (await tx.cashDiscrepancy.count({ where: { shiftId: id, resolvedAt: null } })) {
      throw new AppError(409, "CASH_DISCREPANCIES_PENDING", "Resolva as ocorrencias do turno antes de revisar.");
    }
    const data = await tx.cashShift.update({ where: { id }, data: { reviewedAt: new Date() } });
    await audit(tx, actor, id, "store.cash.review");
    return data;
  });
}
