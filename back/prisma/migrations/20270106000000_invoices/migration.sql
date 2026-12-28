-- Nota da venda e dados da loja. Aditiva: so cria tabelas novas.
CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'CANCELLED');
CREATE TYPE "FiscalStatus" AS ENUM ('NOT_REQUESTED', 'PENDING', 'AUTHORIZED', 'REJECTED', 'CANCELLED');

CREATE TABLE "StoreProfile" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "legalName" VARCHAR(160),
  "tradeName" VARCHAR(160),
  "taxId" VARCHAR(14),
  "stateRegistration" VARCHAR(20),
  "phone" VARCHAR(20),
  "address" JSONB,
  "lastInvoiceNumber" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StoreProfile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StoreProfile_single_row" CHECK ("id" = 1),
  CONSTRAINT "StoreProfile_number_valid" CHECK ("lastInvoiceNumber" >= 0)
);
INSERT INTO "StoreProfile" ("id", "updatedAt") VALUES (1, CURRENT_TIMESTAMP);

CREATE TABLE "Invoice" (
  "id" UUID NOT NULL,
  "series" INTEGER NOT NULL DEFAULT 1,
  "number" INTEGER NOT NULL,
  "orderId" UUID NOT NULL,
  "activeOrderId" UUID,
  "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
  "issuer" JSONB NOT NULL,
  "recipientCiphertext" TEXT,
  "recipientKind" VARCHAR(4),
  "recipientLastFour" VARCHAR(4),
  "issuedById" UUID NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "cancelledById" UUID,
  "cancelledAt" TIMESTAMP(3),
  "cancelReason" VARCHAR(300),
  "fiscalStatus" "FiscalStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
  "fiscalProvider" VARCHAR(60),
  "fiscalAccessKey" CHAR(44),
  "fiscalProtocol" VARCHAR(60),
  "fiscalUrl" TEXT,
  "fiscalCode" VARCHAR(60),
  "fiscalMessage" VARCHAR(300),
  "fiscalRequestedAt" TIMESTAMP(3),
  "fiscalAuthorizedAt" TIMESTAMP(3),
  CONSTRAINT "Invoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Invoice_number_valid" CHECK ("series" > 0 AND "number" > 0),
  CONSTRAINT "Invoice_active_valid" CHECK (("status" = 'ISSUED' AND "activeOrderId" IS NOT NULL AND "activeOrderId" = "orderId" AND "cancelledAt" IS NULL)
    OR ("status" = 'CANCELLED' AND "activeOrderId" IS NULL AND "cancelledAt" IS NOT NULL)),
  -- Nenhuma nota aparece como autorizada sem a chave e o protocolo do governo.
  CONSTRAINT "Invoice_authorized_valid" CHECK ("fiscalStatus" <> 'AUTHORIZED'
    OR ("fiscalAccessKey" IS NOT NULL AND "fiscalProtocol" IS NOT NULL AND "fiscalAuthorizedAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "Invoice_activeOrderId_key" ON "Invoice"("activeOrderId");
CREATE UNIQUE INDEX "Invoice_fiscalAccessKey_key" ON "Invoice"("fiscalAccessKey");
CREATE UNIQUE INDEX "Invoice_series_number_key" ON "Invoice"("series", "number");
CREATE INDEX "Invoice_issuedAt_id_idx" ON "Invoice"("issuedAt", "id");
CREATE INDEX "Invoice_orderId_idx" ON "Invoice"("orderId");
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_issuedById_fkey" FOREIGN KEY ("issuedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
