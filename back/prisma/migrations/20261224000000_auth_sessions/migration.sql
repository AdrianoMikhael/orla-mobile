ALTER TABLE "User" ADD COLUMN "mfaSecretEncrypted" TEXT,
ADD COLUMN "mfaLastUsedStep" INTEGER;

ALTER TABLE "RefreshSession" ADD COLUMN "mfaVerifiedAt" TIMESTAMP(3);

CREATE TABLE "UsedRefreshToken" (
    "tokenHash" CHAR(64) NOT NULL,
    "sessionId" UUID NOT NULL,
    CONSTRAINT "UsedRefreshToken_pkey" PRIMARY KEY ("tokenHash")
);

CREATE TABLE "PasswordResetToken" (
    "tokenHash" CHAR(64) NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("tokenHash")
);

CREATE TABLE "LoginThrottle" (
    "key" CHAR(64) NOT NULL,
    "attempts" INTEGER NOT NULL,
    "windowEndsAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LoginThrottle_pkey" PRIMARY KEY ("key")
);

CREATE INDEX "UsedRefreshToken_sessionId_idx" ON "UsedRefreshToken"("sessionId");
CREATE INDEX "PasswordResetToken_userId_createdAt_idx" ON "PasswordResetToken"("userId", "createdAt");
CREATE INDEX "LoginThrottle_windowEndsAt_idx" ON "LoginThrottle"("windowEndsAt");

ALTER TABLE "UsedRefreshToken" ADD CONSTRAINT "UsedRefreshToken_sessionId_fkey"
FOREIGN KEY ("sessionId") REFERENCES "RefreshSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
