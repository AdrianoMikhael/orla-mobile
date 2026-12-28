CREATE TYPE "OrderChannel" AS ENUM ('ONLINE', 'COUNTER');
CREATE TYPE "CounterPaymentMethod" AS ENUM ('CASH', 'PIX', 'CARD_DEBIT', 'CARD_CREDIT');

ALTER TABLE "Order" ADD COLUMN "channel" "OrderChannel" NOT NULL DEFAULT 'ONLINE';
ALTER TABLE "Payment" ADD COLUMN "counterMethod" "CounterPaymentMethod", ADD COLUMN "refundedAt" TIMESTAMP(3);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_counter_method_check"
  CHECK (("counterMethod" IS NOT NULL) = ("provider" = 'orla-counter'));
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_refund_status_check"
  CHECK ("refundedAt" IS NULL OR "status" = 'REFUNDED');

CREATE INDEX "Order_createdAt_id_idx" ON "Order"("createdAt", "id");
CREATE INDEX "Order_channel_createdAt_id_idx" ON "Order"("channel", "createdAt", "id");
CREATE INDEX "OrderItem_sku_orderId_idx" ON "OrderItem"("sku", "orderId");
CREATE INDEX "Payment_paidAt_id_idx" ON "Payment"("paidAt", "id");
CREATE INDEX "Payment_refundedAt_id_idx" ON "Payment"("refundedAt", "id");
