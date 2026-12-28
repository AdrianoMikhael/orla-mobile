CREATE TYPE "PaymentActionKind" AS ENUM ('CANCEL_CHECKOUT', 'REFUND');
CREATE TYPE "PaymentActionStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED');
CREATE TYPE "OrderReturnStatus" AS ENUM ('REQUESTED', 'RECEIVED');

ALTER TABLE "Order" ADD COLUMN "requestHash" CHAR(64), ADD COLUMN "expiresAt" TIMESTAMP(3);

CREATE TABLE "OrderStatusHistory" (
    "id" BIGSERIAL NOT NULL,
    "orderId" UUID NOT NULL,
    "fromStatus" "OrderStatus",
    "toStatus" "OrderStatus" NOT NULL,
    "reason" VARCHAR(60) NOT NULL,
    "actorUserId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OrderStatusHistory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrderReturn" (
    "orderId" UUID NOT NULL,
    "status" "OrderReturnStatus" NOT NULL DEFAULT 'REQUESTED',
    "reason" VARCHAR(300) NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedAt" TIMESTAMP(3),
    "receivedById" UUID,
    CONSTRAINT "OrderReturn_pkey" PRIMARY KEY ("orderId")
);

CREATE TABLE "PaymentAction" (
    "id" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "kind" "PaymentActionKind" NOT NULL,
    "status" "PaymentActionStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseId" UUID,
    "leaseUntil" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "PaymentAction_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Order_status_expiresAt_idx" ON "Order"("status", "expiresAt");
CREATE INDEX "OrderStatusHistory_orderId_id_idx" ON "OrderStatusHistory"("orderId", "id");
CREATE UNIQUE INDEX "PaymentAction_paymentId_kind_key" ON "PaymentAction"("paymentId", "kind");
CREATE INDEX "PaymentAction_status_nextAttemptAt_idx" ON "PaymentAction"("status", "nextAttemptAt");
CREATE INDEX "PaymentAction_status_leaseUntil_idx" ON "PaymentAction"("status", "leaseUntil");

ALTER TABLE "OrderStatusHistory" ADD CONSTRAINT "OrderStatusHistory_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OrderReturn" ADD CONSTRAINT "OrderReturn_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentAction" ADD CONSTRAINT "PaymentAction_paymentId_fkey"
FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

UPDATE "Order" SET "expiresAt" = "createdAt" + INTERVAL '30 minutes' WHERE "status" = 'PENDING_PAYMENT';

INSERT INTO "OrderStatusHistory" ("orderId", "toStatus", "reason", "createdAt")
SELECT "id", "status", 'MIGRATED_STATUS', "updatedAt" FROM "Order";

UPDATE "StockMovement" movement SET "quantity" = item."quantity"
FROM "OrderItem" item
WHERE movement."type" = 'SALE_RESERVATION'
  AND movement."referenceType" = 'Order'
  AND movement."quantity" = 0
  AND movement."referenceId" = item."orderId"::text
  AND movement."variantId" = item."variantId"
  AND NOT EXISTS (
    SELECT 1 FROM "OrderItem" other
    WHERE other."orderId" = item."orderId" AND other."variantId" = item."variantId" AND other.id <> item.id
  );
