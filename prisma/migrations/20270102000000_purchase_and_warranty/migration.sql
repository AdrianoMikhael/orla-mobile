ALTER TABLE "PurchaseOrder" ADD COLUMN "creationKey" CHAR(64), ADD COLUMN "creationHash" CHAR(64);
CREATE UNIQUE INDEX "PurchaseOrder_createdById_creationKey_key" ON "PurchaseOrder"("createdById", "creationKey");
CREATE INDEX "PurchaseOrder_createdAt_id_idx" ON "PurchaseOrder"("createdAt", "id");
ALTER TABLE "WarrantyCase" ADD COLUMN "reasonCiphertext" TEXT, ADD COLUMN "resolutionCiphertext" TEXT;
