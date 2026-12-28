import { createHmac, createSecretKey, hkdfSync } from "node:crypto";
import { type InventoryIdentifierKind, type Prisma } from "@prisma/client";
import { env } from "../../config/env.js";
import { encryptField, sha256 } from "../../lib/crypto.js";
import { AppError } from "../../middlewares/errors.js";

const fingerprintKey = createSecretKey(Buffer.from(
  hkdfSync("sha256", env.fieldEncryptionKey, Buffer.alloc(0), "orla-stock-fingerprints-v1", 32),
));

export function stockFingerprint(scope: "identifier" | "purchase-operation", value: string) {
  return createHmac("sha256", fingerprintKey).update(scope).update("\0").update(value).digest("hex");
}

function isValidImei(imei: string) {
  if (!/^\d{15}$/.test(imei) || /^([0-9])\1{14}$/.test(imei)) return false;
  return [...imei].reduce((sum, value, index) => {
    const digit = Number(value);
    const weighted = index % 2 === 0 ? digit : digit * 2;
    return sum + (weighted > 9 ? weighted - 9 : weighted);
  }, 0) % 10 === 0;
}

export function normalizeIdentifier(value: string, kind: InventoryIdentifierKind) {
  const compactImei = value.replace(/[\s-]/g, "");
  if (isValidImei(compactImei)) return compactImei;
  if (kind === "IMEI") throw new AppError(400, "INVALID_IMEI", "Informe um IMEI de 15 digitos com digito verificador valido.");
  const serial = value.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z0-9._:/-]{8,80}$/.test(serial)) {
    throw new AppError(400, "INVALID_SERIAL", "Informe um numero de serie com 8 a 80 caracteres validos.");
  }
  return serial;
}

export async function createSerializedUnits(
  tx: Prisma.TransactionClient, entries: Array<{ variantId: string; identifier: string; sourcePurchaseItemId?: string }>,
) {
  if (!entries.length) return [];
  const canonical = new Set(entries.map(({ identifier }) => identifier));
  if (canonical.size !== entries.length) throw new AppError(400, "DUPLICATE_IDENTIFIER", "Ha identificadores repetidos.");
  const alreadyRegistered = new AppError(409, "IDENTIFIER_IN_USE", "Um dos identificadores ja foi cadastrado no estoque.");
  // Recognize the original deterministic hashes for rows created before the keyed index.
  const legacy = await tx.inventoryUnit.findFirst({
    where: { identifierHash: { in: [...canonical].map(sha256) } }, select: { id: true },
  });
  if (legacy) throw alreadyRegistered;

  const data = entries.map(({ variantId, identifier, sourcePurchaseItemId }) => ({
    variantId, sourcePurchaseItemId, encryptedIdentifier: encryptField(identifier),
    identifierHash: stockFingerprint("identifier", identifier), identifierLastFour: identifier.slice(-4),
  })).sort((left, right) => left.identifierHash.localeCompare(right.identifierHash));
  const created = await tx.inventoryUnit.createManyAndReturn({
    data, skipDuplicates: true, select: { id: true, variantId: true },
  });
  if (created.length !== data.length) throw alreadyRegistered;
  return created;
}
