CREATE TYPE "CashMovementKind" AS ENUM ('RECEIPT', 'REFUND');
CREATE TYPE "ReturnDisposition" AS ENUM ('RESTOCK', 'QUARANTINE');
CREATE TYPE "CashDiscrepancyResolution" AS ENUM ('RECORDED', 'REVERSED');

CREATE TABLE "CashShift" (
  "id" UUID PRIMARY KEY,
  "cashierId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "openingCashCents" INTEGER NOT NULL CHECK ("openingCashCents" >= 0),
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  "counted" JSONB,
  "expected" JSONB,
  "reviewedAt" TIMESTAMP(3),
  CHECK (("closedAt" IS NULL AND "counted" IS NULL AND "expected" IS NULL)
    OR ("closedAt" IS NOT NULL AND "counted" IS NOT NULL AND "expected" IS NOT NULL))
);
CREATE UNIQUE INDEX "CashShift_one_open_per_cashier" ON "CashShift"("cashierId") WHERE "closedAt" IS NULL;
CREATE INDEX "CashShift_cashierId_openedAt_idx" ON "CashShift"("cashierId", "openedAt");

CREATE TABLE "CashMovement" (
  "id" UUID PRIMARY KEY,
  "shiftId" UUID NOT NULL REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "orderId" UUID NOT NULL REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "kind" "CashMovementKind" NOT NULL,
  "method" "CounterPaymentMethod" NOT NULL,
  "amountCents" INTEGER NOT NULL CHECK ("amountCents" >= 0),
  "referenceHash" CHAR(64),
  "referenceLastFour" VARCHAR(4),
  "operationHash" CHAR(64),
  "requestHash" CHAR(64),
  "reasonCiphertext" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "CashMovement_referenceHash_key" ON "CashMovement"("referenceHash");
CREATE UNIQUE INDEX "CashMovement_orderId_operationHash_key" ON "CashMovement"("orderId", "operationHash");
CREATE UNIQUE INDEX "CashMovement_one_receipt" ON "CashMovement"("orderId") WHERE "kind" = 'RECEIPT';
CREATE INDEX "CashMovement_shiftId_method_kind_idx" ON "CashMovement"("shiftId", "method", "kind");
CREATE INDEX "CashMovement_createdAt_id_idx" ON "CashMovement"("createdAt", "id");

CREATE TABLE "CashRefundItem" (
  "movementId" UUID NOT NULL REFERENCES "CashMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "orderItemId" UUID NOT NULL REFERENCES "OrderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  "disposition" "ReturnDisposition" NOT NULL,
  PRIMARY KEY ("movementId", "orderItemId")
);
CREATE INDEX "CashRefundItem_orderItemId_idx" ON "CashRefundItem"("orderItemId");

CREATE TABLE "CashDiscrepancy" (
  "id" UUID PRIMARY KEY,
  "shiftId" UUID NOT NULL REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "method" "CounterPaymentMethod" NOT NULL,
  "amountCents" INTEGER NOT NULL CHECK ("amountCents" > 0),
  "referenceHash" CHAR(64) NOT NULL,
  "referenceLastFour" VARCHAR(4) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "resolution" "CashDiscrepancyResolution",
  "movementId" UUID REFERENCES "CashMovement"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CashDiscrepancy_referenceHash_key" ON "CashDiscrepancy"("referenceHash");
CREATE UNIQUE INDEX "CashDiscrepancy_movementId_key" ON "CashDiscrepancy"("movementId");
CREATE INDEX "CashDiscrepancy_shiftId_createdAt_idx" ON "CashDiscrepancy"("shiftId", "createdAt");
