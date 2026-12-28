import { type Prisma, UserRole } from "@prisma/client";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { AppError } from "../../middlewares/errors.js";
import { isActive, publicUser } from "./auth.shared.js";
import { canSignIn } from "./auth.roles.js";

const accessSecret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const accessClaims = z.object({ sub: z.uuid(), role: z.enum(UserRole), sid: z.uuid(), exp: z.number() });
const sessionUser = { status: true, deletedAt: true, role: true, mfaSecretEncrypted: true } as const;
const accessSession = {
  userId: true, revokedAt: true, expiresAt: true, mfaVerifiedAt: true,
  user: { select: sessionUser },
} as const satisfies Prisma.RefreshSessionSelect;
type AccessSession = Prisma.RefreshSessionGetPayload<{ select: typeof accessSession }>;

export type AccessContext = {
  userId: string;
  role: UserRole;
  sessionId: string;
  expiresAt: number;
};

function invalidAccess() {
  return new AppError(401, "INVALID_TOKEN", "Token invalido ou expirado.");
}

export async function signAccessToken(input: {
  userId: string;
  role: UserRole;
  sessionId: string;
}): Promise<string> {
  return new SignJWT({ role: input.role, sid: input.sessionId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(input.userId)
    .setIssuer("orla-api")
    .setAudience("orla-frontend")
    .setIssuedAt()
    .setExpirationTime(env.ACCESS_TOKEN_TTL)
    .sign(accessSecret);
}

async function readAccessClaims(token: string): Promise<AccessContext> {
  let claims: z.infer<typeof accessClaims>;
  try {
    const { payload } = await jwtVerify(token, accessSecret, {
      algorithms: ["HS256"],
      typ: "JWT",
      issuer: "orla-api",
      audience: "orla-frontend",
    });
    claims = accessClaims.parse(payload);
  } catch {
    throw invalidAccess();
  }
  return { userId: claims.sub, role: claims.role, sessionId: claims.sid, expiresAt: claims.exp };
}

export async function verifyAccessToken(token: string): Promise<AccessContext> {
  const auth = await readAccessClaims(token);
  await checkAccessSession(auth);
  return auth;
}

export async function checkAccessSession(auth: AccessContext) {
  if (auth.expiresAt <= Date.now() / 1000) throw invalidAccess();
  const session = await prisma.refreshSession.findUnique({
    where: { id: auth.sessionId },
    select: accessSession,
  });
  assertAccessSession(auth, session);
}

export async function readAccessProfile(token: string) {
  const auth = await readAccessClaims(token);
  const session = await prisma.refreshSession.findUnique({
    where: { id: auth.sessionId },
    select: { ...accessSession, user: { select: { ...publicUser, ...sessionUser } } },
  });
  assertAccessSession(auth, session);
  const { id, name, email, status, role } = session.user;
  return { id, name, email, role, status };
}

export function assertAccessSession(auth: AccessContext, session: AccessSession | null): asserts session is AccessSession {
  const checkedAt = Date.now();
  if (!session || session.userId !== auth.userId || session.user.role !== auth.role
    || session.revokedAt || session.expiresAt.getTime() <= checkedAt || auth.expiresAt <= checkedAt / 1000
    || !isActive(session.user) || !canSignIn(auth.role)
    || (auth.role === UserRole.ADMIN && (!session.mfaVerifiedAt || !session.user.mfaSecretEncrypted))) {
    throw invalidAccess();
  }
}
