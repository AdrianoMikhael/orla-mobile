-- Clientes da loja, fidelidade e desconto no balcao. Aditiva: nenhum dado existente e alterado.
-- O desconto usa a coluna "Order"."discountCents", que ja existia.
CREATE TABLE "StoreCustomer" (
  "id" UUID NOT NULL PRIMARY KEY,
  "name" VARCHAR(160) NOT NULL,
  "searchName" VARCHAR(160) NOT NULL,
  "contactCiphertext" TEXT,
  "phoneHash" CHAR(64),
  "phoneLastFour" VARCHAR(4),
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "erasedAt" TIMESTAMP(3),
  CONSTRAINT "StoreCustomer_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "StoreCustomer_phone_check" CHECK (("phoneHash" IS NULL) = ("phoneLastFour" IS NULL)),
  CONSTRAINT "StoreCustomer_erased_check" CHECK ("erasedAt" IS NULL OR ("contactCiphertext" IS NULL AND "phoneHash" IS NULL))
);
CREATE UNIQUE INDEX "StoreCustomer_phoneHash_key" ON "StoreCustomer"("phoneHash");
CREATE INDEX "StoreCustomer_createdAt_id_idx" ON "StoreCustomer"("createdAt", "id");

ALTER TABLE "Order" ADD COLUMN "customerId" UUID;
ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "StoreCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Order_customerId_createdAt_id_idx" ON "Order"("customerId", "createdAt", "id");

CREATE TYPE "LoyaltyEntryKind" AS ENUM ('EARN', 'REVERSE');
CREATE TABLE "LoyaltyEntry" (
  "id" UUID NOT NULL PRIMARY KEY,
  "customerId" UUID NOT NULL,
  "orderId" UUID NOT NULL,
  "movementId" UUID,
  "kind" "LoyaltyEntryKind" NOT NULL,
  "points" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LoyaltyEntry_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "StoreCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LoyaltyEntry_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "LoyaltyEntry_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "CashMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LoyaltyEntry_points_check" CHECK (
    ("kind" = 'EARN' AND "points" > 0 AND "movementId" IS NULL)
    OR ("kind" = 'REVERSE' AND "points" < 0 AND "movementId" IS NOT NULL))
);
-- Uma venda credita uma vez; uma devolucao estorna uma vez.
CREATE UNIQUE INDEX "LoyaltyEntry_order_earn_key" ON "LoyaltyEntry"("orderId") WHERE "kind" = 'EARN';
CREATE UNIQUE INDEX "LoyaltyEntry_movementId_key" ON "LoyaltyEntry"("movementId");
CREATE INDEX "LoyaltyEntry_customerId_createdAt_id_idx" ON "LoyaltyEntry"("customerId", "createdAt", "id");
CREATE INDEX "LoyaltyEntry_orderId_idx" ON "LoyaltyEntry"("orderId");
