import { randomUUID } from "node:crypto";
import argon2 from "argon2";
import { UserRole, UserStatus } from "@prisma/client";
import { verify } from "otplib";
import { queueAuthEmail } from "../../integrations/integration.queue.js";
import { decryptField, randomToken, sha256 } from "../../lib/crypto.js";
import { prisma } from "../../lib/prisma.js";
import { sealPersonalData } from "../../lib/privacy.crypto.js";
import { AppError } from "../../middlewares/errors.js";
import { startSession } from "./auth.sessions.js";
import { auditAuth, hashPassword, isActive, lockAuthUser, publicUser } from "./auth.shared.js";
import { canSignIn } from "./auth.roles.js";

let placeholderHash: Promise<string> | undefined;

export async function register(input: { name: string; email: string; password: string; phone?: string }) {
  const exists = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (exists) throw new AppError(409, "EMAIL_IN_USE", "Este e-mail ja esta cadastrado.");

  const passwordHash = await hashPassword(input.password);
  const id = randomUUID();
  const token = randomToken();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        id, name: input.name, email: input.email, passwordHash, status: UserStatus.PENDING_VERIFICATION,
        phoneCiphertext: input.phone ? sealPersonalData(`user-phone:${id}`, input.phone) : undefined,
        verificationTokens: { create: { tokenHash: sha256(token), expiresAt } },
      },
      select: publicUser,
    });
    await queueAuthEmail(tx, { userId: user.id, purpose: "verify-email", token, expiresAt });
    return user;
  });
}

export async function verifyEmail(token: string) {
  const record = await prisma.emailVerificationToken.findUnique({
    where: { tokenHash: sha256(token) },
  });
  const invalid = new AppError(400, "INVALID_VERIFICATION_TOKEN", "Token invalido ou expirado.");
  if (!record || record.usedAt || record.expiresAt <= new Date()) throw invalid;
  await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, record.userId);
    if (!user || user.deletedAt || user.role !== UserRole.CUSTOMER || user.status !== UserStatus.PENDING_VERIFICATION) throw invalid;
    const now = new Date();
    const used = await tx.emailVerificationToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now },
    });
    if (!used.count) throw invalid;
    await tx.user.update({ where: { id: user.id }, data: { status: UserStatus.ACTIVE, emailVerifiedAt: now } });
  });
}

export async function login(input: {
  email: string;
  password: string;
  otp?: string;
  ipAddress?: string;
  userAgent?: string;
}) {
  const account = await prisma.user.findUnique({
    where: { email: input.email }, select: { id: true, passwordHash: true, deletedAt: true },
  });
  const passwordHash = account && !account.deletedAt
    ? account.passwordHash : await (placeholderHash ??= hashPassword(randomToken()));
  const valid = await argon2.verify(passwordHash, input.password);
  const invalid = new AppError(401, "INVALID_CREDENTIALS", "E-mail ou senha invalidos.");
  if (!account || account.deletedAt || !valid) {
    await auditAuth(prisma, { action: "auth.login.failure", ipAddress: input.ipAddress, reason: "credentials" });
    throw invalid;
  }

  const result = await prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, account.id);
    const deny = async (error: AppError, reason: string) => {
      await auditAuth(tx, { action: "auth.login.failure", userId: user?.id, ipAddress: input.ipAddress, reason });
      return error;
    };
    if (!user || user.passwordHash !== account.passwordHash || user.email !== input.email || user.deletedAt) {
      return deny(invalid, "credentials");
    }
    if (!canSignIn(user.role)) return deny(invalid, "credentials");
    if (!isActive(user)) {
      return deny(new AppError(403, "USER_NOT_ACTIVE", "Confirme o e-mail ou contate o suporte."), "inactive");
    }

    const now = new Date();
    let mfaLastUsedStep: number | undefined;
    if (user.role === UserRole.ADMIN) {
      if (!user.mfaSecretEncrypted) {
        return deny(new AppError(403, "MFA_SETUP_REQUIRED", "O administrador precisa cadastrar um autenticador."), "mfa_setup");
      }
      if (!input.otp) {
        return deny(new AppError(401, "MFA_REQUIRED", "Informe o codigo do aplicativo autenticador."), "mfa_required");
      }
      const verdict = await verify({
        secret: decryptField(user.mfaSecretEncrypted),
        token: input.otp,
        epochTolerance: 30,
      });
      if (!verdict.valid || !("timeStep" in verdict) || verdict.timeStep <= (user.mfaLastUsedStep ?? -1)) {
        return deny(new AppError(401, "INVALID_MFA_CODE", "Codigo invalido, expirado ou ja usado."), "mfa_invalid");
      }
      mfaLastUsedStep = verdict.timeStep;
    }

    await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: now, mfaLastUsedStep } });
    const session = await startSession(tx, {
      userId: user.id, role: user.role, ipAddress: input.ipAddress, userAgent: input.userAgent,
      mfaVerifiedAt: mfaLastUsedStep === undefined ? undefined : now,
    });
    return { ...session, user: { id: user.id, name: user.name, email: user.email, role: user.role, status: user.status } };
  });
  if (result instanceof AppError) throw result;
  return result;
}
