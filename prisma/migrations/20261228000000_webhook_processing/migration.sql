BEGIN;

CREATE TYPE "WebhookChannel" AS ENUM ('PAYMENT', 'DELIVERY');
CREATE TYPE "WebhookStatus" AS ENUM ('PENDING', 'PROCESSING', 'PROCESSED', 'IGNORED', 'FAILED');
CREATE TYPE "WebhookAttemptOutcome" AS ENUM ('PROCESSING', 'APPLIED', 'IGNORED', 'RETRY', 'FAILED');

ALTER TABLE "Payment" ADD COLUMN "lastWebhookAt" TIMESTAMP(3);
ALTER TABLE "Delivery" ADD COLUMN "lastWebhookAt" TIMESTAMP(3);

ALTER TABLE "WebhookEvent"
    ADD COLUMN "channel" "WebhookChannel" NOT NULL DEFAULT 'PAYMENT',
    ADD COLUMN "payloadHash" CHAR(64),
    ADD COLUMN "status" "WebhookStatus" NOT NULL DEFAULT 'PENDING',
    ADD COLUMN "occurredAt" TIMESTAMP(3),
    ADD COLUMN "duplicateCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "conflictCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "manualRetries" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "leaseId" UUID,
    ADD COLUMN "leaseUntil" TIMESTAMP(3),
    ADD COLUMN "result" VARCHAR(80);

UPDATE "WebhookEvent" SET "status" = 'PROCESSED', "result" = 'LEGACY_PROCESSED' WHERE "processedAt" IS NOT NULL;
UPDATE "WebhookEvent" SET "status" = 'FAILED', "error" = 'LEGACY_PAYLOAD' WHERE "processedAt" IS NULL;

CREATE UNIQUE INDEX "WebhookEvent_channel_provider_externalId_key" ON "WebhookEvent"("channel", "provider", "externalId");
DROP INDEX "WebhookEvent_provider_externalId_key";
CREATE INDEX "WebhookEvent_status_nextAttemptAt_idx" ON "WebhookEvent"("status", "nextAttemptAt");
CREATE INDEX "WebhookEvent_status_leaseUntil_idx" ON "WebhookEvent"("status", "leaseUntil");

CREATE TABLE "WebhookAttempt" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "outcome" "WebhookAttemptOutcome" NOT NULL DEFAULT 'PROCESSING',
    "code" VARCHAR(80),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "WebhookAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WebhookAttempt_eventId_fkey"
      FOREIGN KEY ("eventId") REFERENCES "WebhookEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "WebhookAttempt_eventId_number_key" ON "WebhookAttempt"("eventId", "number");

COMMIT;
