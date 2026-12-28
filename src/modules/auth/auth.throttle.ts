import { createHmac } from "node:crypto";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";

const windowMs = 15 * 60_000;
const maxAttempts = 5;
let nextCleanup = 0;

export async function loginRetryAfter(email: string) {
  const now = new Date();
  if (now.getTime() >= nextCleanup) {
    nextCleanup = now.getTime() + 60 * 60_000;
    await prisma.loginThrottle.deleteMany({ where: { windowEndsAt: { lte: now } } });
  }
  const key = createHmac("sha256", env.JWT_ACCESS_SECRET).update("login-throttle:").update(email).digest("hex");
  const end = new Date(now.getTime() + windowMs);
  const rows = await prisma.$queryRaw<{ attempts: number; windowEndsAt: Date }[]>`
    INSERT INTO "LoginThrottle" ("key", "attempts", "windowEndsAt")
    VALUES (${key}, 1, ${end})
    ON CONFLICT ("key") DO UPDATE SET
      "attempts" = CASE WHEN "LoginThrottle"."windowEndsAt" <= ${now} THEN 1
        ELSE LEAST("LoginThrottle"."attempts" + 1, ${maxAttempts + 1}::integer) END,
      "windowEndsAt" = CASE WHEN "LoginThrottle"."windowEndsAt" <= ${now}
        THEN ${end} ELSE "LoginThrottle"."windowEndsAt" END
    RETURNING "attempts", "windowEndsAt"`;
  const bucket = rows[0]!;
  return bucket.attempts > maxAttempts ? Math.max(1, Math.ceil((bucket.windowEndsAt.getTime() - Date.now()) / 1000)) : null;
}
