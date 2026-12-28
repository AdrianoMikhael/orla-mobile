-- Repetir um cadastro de cliente sem resposta devolve o mesmo cliente. Aditiva: as colunas nascem vazias e nenhum dado existente e alterado.
ALTER TABLE "StoreCustomer" ADD COLUMN "idempotencyKey" CHAR(64), ADD COLUMN "requestHash" CHAR(64);
CREATE UNIQUE INDEX "StoreCustomer_createdById_idempotencyKey_key" ON "StoreCustomer"("createdById", "idempotencyKey");
