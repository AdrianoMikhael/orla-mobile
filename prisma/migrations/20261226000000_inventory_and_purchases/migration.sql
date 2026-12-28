BEGIN;

CREATE TYPE "InventoryIdentifierKind" AS ENUM ('SERIAL', 'IMEI');
CREATE TYPE "PurchaseStockOperationKind" AS ENUM ('RECEIPT', 'SUPPLIER_RETURN');

ALTER TYPE "InventoryUnitStatus" ADD VALUE 'LOST';
ALTER TYPE "InventoryUnitStatus" ADD VALUE 'RETURNED_TO_SUPPLIER';
ALTER TYPE "StockMovementType" ADD VALUE 'LOSS';
ALTER TYPE "StockMovementType" ADD VALUE 'DAMAGE';
ALTER TYPE "StockMovementType" ADD VALUE 'INVENTORY_COUNT';
ALTER TYPE "StockMovementType" ADD VALUE 'RECOVERY';
ALTER TYPE "StockMovementType" ADD VALUE 'SUPPLIER_RETURN';

ALTER TABLE "ProductVariant" ADD COLUMN "identifierKind" "InventoryIdentifierKind" NOT NULL DEFAULT 'SERIAL';
ALTER TABLE "ProductVariant" ADD COLUMN "stockVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "InventoryUnit" ADD COLUMN "sourcePurchaseItemId" UUID;
ALTER TABLE "PurchaseOrderItem" ADD COLUMN "returnedQuantity" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_valid_stock_check"
CHECK ("onHandQuantity" >= 0 AND "reservedQuantity" BETWEEN 0 AND "onHandQuantity" AND "minStock" >= 0);
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_imei_tracking_check"
CHECK ("identifierKind" <> 'IMEI' OR "tracking" = 'SERIALIZED');
ALTER TABLE "PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_valid_quantities_check"
CHECK ("orderedQuantity" > 0 AND "receivedQuantity" BETWEEN 0 AND "orderedQuantity"
       AND "returnedQuantity" BETWEEN 0 AND "receivedQuantity" AND "unitCostCents" >= 0);

CREATE FUNCTION orla_advance_stock_version() RETURNS trigger AS $$
BEGIN
    NEW."stockVersion" := OLD."stockVersion" + 1;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ProductVariant_advance_stock_version"
BEFORE UPDATE OF "onHandQuantity", "reservedQuantity" ON "ProductVariant"
FOR EACH ROW WHEN (OLD."onHandQuantity" IS DISTINCT FROM NEW."onHandQuantity"
                OR OLD."reservedQuantity" IS DISTINCT FROM NEW."reservedQuantity")
EXECUTE FUNCTION orla_advance_stock_version();

UPDATE "ProductVariant" v SET "identifierKind" = 'IMEI'
WHERE v."tracking" = 'SERIALIZED'
  AND v.sku IN ('APL-IP15-128-PT', 'SAM-S24-256-CZ')
  AND NOT EXISTS (SELECT 1 FROM "InventoryUnit" u WHERE u."variantId" = v.id);

CREATE TABLE "PurchaseStockOperation" (
    "id" UUID NOT NULL,
    "purchaseId" UUID NOT NULL,
    "kind" "PurchaseStockOperationKind" NOT NULL,
    "key" VARCHAR(128) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PurchaseStockOperation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "InventoryUnit_sourcePurchaseItemId_idx" ON "InventoryUnit"("sourcePurchaseItemId");
CREATE UNIQUE INDEX "PurchaseStockOperation_purchaseId_kind_key_key" ON "PurchaseStockOperation"("purchaseId", "kind", "key");
ALTER TABLE "InventoryUnit" ADD CONSTRAINT "InventoryUnit_sourcePurchaseItemId_fkey"
FOREIGN KEY ("sourcePurchaseItemId") REFERENCES "PurchaseOrderItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PurchaseStockOperation" ADD CONSTRAINT "PurchaseStockOperation_purchaseId_fkey"
FOREIGN KEY ("purchaseId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
