BEGIN;

ALTER TABLE "User" ADD COLUMN "phoneCiphertext" TEXT;
ALTER TABLE "Address" ADD COLUMN "detailsCiphertext" TEXT,
  ALTER COLUMN "label" DROP NOT NULL, ALTER COLUMN "recipient" DROP NOT NULL, ALTER COLUMN "postalCode" DROP NOT NULL,
  ALTER COLUMN "street" DROP NOT NULL, ALTER COLUMN "number" DROP NOT NULL, ALTER COLUMN "district" DROP NOT NULL,
  ALTER COLUMN "city" DROP NOT NULL, ALTER COLUMN "state" DROP NOT NULL, ALTER COLUMN "country" DROP NOT NULL,
  ALTER COLUMN "country" DROP DEFAULT;
ALTER TABLE "Supplier" ADD COLUMN "contactCiphertext" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN "notesCiphertext" TEXT;
ALTER TABLE "Order" ADD COLUMN "addressCiphertext" TEXT, ALTER COLUMN "addressSnapshot" DROP NOT NULL;
ALTER TABLE "OrderReturn" ADD COLUMN "reasonCiphertext" TEXT;
ALTER TABLE "Conversation" ADD COLUMN "titleCiphertext" TEXT, ADD COLUMN "createdById" UUID, ALTER COLUMN "title" DROP NOT NULL;
ALTER TABLE "Message" ADD COLUMN "bodyCiphertext" TEXT, ALTER COLUMN "body" DROP NOT NULL;

-- Existing customer support threads were created with their first participant in the same transaction.
UPDATE "Conversation" c SET "createdById" = (
  SELECT p."userId" FROM "ConversationParticipant" p
  WHERE p."conversationId" = c.id ORDER BY p."joinedAt", p."userId" LIMIT 1
) WHERE c.kind IN ('SUPPORT', 'ORDER');
CREATE INDEX "Conversation_createdById_idx" ON "Conversation"("createdById");

CREATE TYPE "PrivacyPurpose" AS ENUM ('MARKETING_EMAIL');
CREATE TYPE "PrivacyErasureStatus" AS ENUM ('REQUESTED', 'DEFERRED', 'COMPLETED');
CREATE TYPE "PrivacyErasureReason" AS ENUM ('ACTIVE_OPERATIONS', 'LEGAL_HOLD');

CREATE TABLE "PrivacyConsent" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "purpose" "PrivacyPurpose" NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "noticeVersion" VARCHAR(60) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PrivacyConsent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PrivacyConsent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "PrivacyErasureRequest" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "PrivacyErasureStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" "PrivacyErasureReason",
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "PrivacyErasureRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PrivacyErasureRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "PrivacyConsent_userId_purpose_createdAt_idx" ON "PrivacyConsent"("userId", "purpose", "createdAt");
CREATE INDEX "PrivacyErasureRequest_userId_requestedAt_idx" ON "PrivacyErasureRequest"("userId", "requestedAt");
CREATE INDEX "PrivacyErasureRequest_status_requestedAt_idx" ON "PrivacyErasureRequest"("status", "requestedAt");

COMMIT;
