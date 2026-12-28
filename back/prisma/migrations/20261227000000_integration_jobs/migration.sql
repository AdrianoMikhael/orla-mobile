BEGIN;

ALTER TYPE "PaymentActionStatus" ADD VALUE 'NEEDS_REVIEW';
CREATE TYPE "IntegrationJobKind" AS ENUM ('AUTH_EMAIL', 'DELIVERY_DISPATCH');
CREATE TYPE "IntegrationJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'DISCARDED');

CREATE TABLE "IntegrationJob" (
    "id" UUID NOT NULL,
    "kind" "IntegrationJobKind" NOT NULL,
    "status" "IntegrationJobStatus" NOT NULL DEFAULT 'PENDING',
    "provider" VARCHAR(60) NOT NULL,
    "key" VARCHAR(120) NOT NULL,
    "referenceId" UUID NOT NULL,
    "payloadCiphertext" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "leaseId" UUID,
    "leaseUntil" TIMESTAMP(3),
    "lastErrorCode" VARCHAR(60),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "IntegrationJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "IntegrationJob_kind_key_key" ON "IntegrationJob"("kind", "key");
CREATE INDEX "IntegrationJob_status_nextAttemptAt_idx" ON "IntegrationJob"("status", "nextAttemptAt");
CREATE INDEX "IntegrationJob_status_expiresAt_idx" ON "IntegrationJob"("status", "expiresAt");
CREATE INDEX "IntegrationJob_status_leaseUntil_idx" ON "IntegrationJob"("status", "leaseUntil");

COMMIT;
