import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { type ChallengePurpose, type LoginChallenge, type Prisma, UserStatus } from "@prisma/client";
import { env } from "../../config/env.js";
import { queueAccessCode } from "../../integrations/integration.queue.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { canSignIn } from "./auth.roles.js";
import { startSession } from "./auth.sessions.js";
import { auditAuth, isActive, lockAuthUser } from "./auth.shared.js";
import { accountLimit, lockOwners, signupClosed } from "./auth.signup.js";

const lifetimeMs = 10 * 60_000;
const resendIntervalMs = 60_000;
const maxAttempts = 5;

export type Challenge = { challengeId: string; expiresAt: Date };

const hashCode = (challengeId: string, code: string) =>
  createHmac("sha256", env.JWT_ACCESS_SECRET).update(`access-code:${challengeId}:${code}`).digest();

/** Cria o codigo e poe o e-mail na fila. Quem chama ja travou a conta. */
export async function issueCode(tx: Prisma.TransactionClient, userId: string, purpose: ChallengePurpose): Promise<Challenge> {
  const now = new Date();
  // Pedir de novo em menos de um minuto devolve o mesmo codigo, sem mandar outro e-mail.
  const recent = purpose === "LOGIN" ? await tx.loginChallenge.findFirst({
    where: { userId, purpose, usedAt: null, attempts: { lt: maxAttempts }, createdAt: { gt: new Date(now.getTime() - resendIntervalMs) } },
    select: { id: true, expiresAt: true },
  }) : null;
  if (recent) return { challengeId: recent.id, expiresAt: recent.expiresAt };
  await tx.loginChallenge.deleteMany({ where: { userId, createdAt: { lt: new Date(now.getTime() - 86_400_000) } } });
  await tx.loginChallenge.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  const id = randomUUID();
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const expiresAt = new Date(now.getTime() + lifetimeMs);
  await tx.loginChallenge.create({ data: { id, userId, purpose, codeHash: hashCode(id, code).toString("hex"), expiresAt } });
  await queueAccessCode(tx, { userId, challengeId: id, code, expiresAt });
  return { challengeId: id, expiresAt };
}

/** Confere e gasta o codigo. O erro fica contado: quem chama precisa voltar em vez de lancar. */
export async function useCode(tx: Prisma.TransactionClient, challenge: LoginChallenge | null, code: string) {
  const now = new Date();
  if (!challenge || challenge.usedAt || challenge.expiresAt <= now || challenge.attempts >= maxAttempts) return false;
  const right = timingSafeEqual(Buffer.from(challenge.codeHash, "hex"), hashCode(challenge.id, code));
  await tx.loginChallenge.update({ where: { id: challenge.id }, data: right ? { usedAt: now } : { attempts: { increment: 1 } } });
  return right;
}

/** Confere o codigo e abre a sessao. No cadastro, e aqui que a conta passa a existir de fato. */
export async function confirmCode(input: { challengeId: string; code: string; ipAddress?: string; userAgent?: string }) {
  const invalid = new AppError(401, "INVALID_ACCESS_CODE", "Codigo incorreto, vencido ou ja usado.");
  const target = await prisma.loginChallenge.findUnique({ where: { id: input.challengeId }, select: { userId: true, purpose: true } });
  if (!target || target.purpose === "RESET") throw invalid;
  const signup = target.purpose === "SIGNUP";
  const result = await prisma.$transaction(async (tx) => {
    const owners = signup ? await lockOwners(tx) : 0;
    const user = await lockAuthUser(tx, target.userId);
    const challenge = await tx.loginChallenge.findUnique({ where: { id: input.challengeId } });
    const now = new Date();
    if (!user || (signup && owners >= accountLimit)) return user ? signupClosed() : invalid;
    if (!await useCode(tx, challenge, input.code)) {
      await auditAuth(tx, { action: "auth.login.failure", userId: user.id, ipAddress: input.ipAddress, reason: "code" });
      return invalid;
    }
    const pending = !user.deletedAt && user.status === UserStatus.PENDING_VERIFICATION;
    if (!canSignIn(user.role) || !(signup ? pending : isActive(user))) return invalid;
    await tx.user.update({
      where: { id: user.id }, data: { lastLoginAt: now, ...(signup && { status: UserStatus.ACTIVE, emailVerifiedAt: now }) },
    });
    if (signup) await auditAuth(tx, { action: "staff.owner.signup", userId: user.id, ipAddress: input.ipAddress });
    const session = await startSession(tx, {
      userId: user.id, role: user.role, ipAddress: input.ipAddress, userAgent: input.userAgent,
    });
    return { ...session, user: { id: user.id, name: user.name, email: user.email, role: user.role, status: UserStatus.ACTIVE } };
  });
  if (result instanceof AppError) throw result;
  return result;
}
