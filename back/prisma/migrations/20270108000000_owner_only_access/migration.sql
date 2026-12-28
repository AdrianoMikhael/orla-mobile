-- So o proprietario entra, com e-mail e senha. Nenhuma conta e apagada: vendas, caixa e auditoria dependem delas.
ALTER TABLE "RefreshSession" ADD COLUMN "role" "UserRole";
-- Sessao de proprietario que nao passou pelo autenticador antigo ja era invalida, e continua sendo.
UPDATE "RefreshSession" AS s SET "role" = u."role" FROM "User" AS u
  WHERE u.id = s."userId" AND (u."role" <> 'ADMIN' OR s."mfaVerifiedAt" IS NOT NULL);

UPDATE "RefreshSession" SET "revokedAt" = CURRENT_TIMESTAMP
  WHERE "revokedAt" IS NULL AND "userId" IN (SELECT id FROM "User" WHERE "role" IN ('STAFF', 'MANAGER'));
UPDATE "EmailVerificationToken" SET "usedAt" = CURRENT_TIMESTAMP
  WHERE "usedAt" IS NULL AND "userId" IN (SELECT id FROM "User" WHERE "role" IN ('STAFF', 'MANAGER'));
UPDATE "PasswordResetToken" SET "usedAt" = CURRENT_TIMESTAMP
  WHERE "usedAt" IS NULL AND "userId" IN (SELECT id FROM "User" WHERE "role" IN ('STAFF', 'MANAGER'));
UPDATE "User" SET "status" = 'BLOCKED', "updatedAt" = CURRENT_TIMESTAMP
  WHERE "role" IN ('STAFF', 'MANAGER') AND "status" <> 'BLOCKED' AND "deletedAt" IS NULL;
