-- CPF do cliente. Aditiva: as colunas aceitam vazio por causa dos cadastros antigos.
ALTER TABLE "StoreCustomer" ADD COLUMN "cpfHash" CHAR(64), ADD COLUMN "cpfLastFour" VARCHAR(4);
CREATE UNIQUE INDEX "StoreCustomer_cpfHash_key" ON "StoreCustomer"("cpfHash");
-- O CPF so entra com o contato inteiro: ter CPF quer dizer cadastro completo.
ALTER TABLE "StoreCustomer" ADD CONSTRAINT "StoreCustomer_cpf_valid" CHECK (
  ("cpfHash" IS NULL AND "cpfLastFour" IS NULL)
  OR ("cpfHash" IS NOT NULL AND "cpfLastFour" IS NOT NULL AND "phoneHash" IS NOT NULL AND "contactCiphertext" IS NOT NULL));
