import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { env } from "../config/env.js";

function derive(master: Buffer, context: string) {
  return Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), context, 32));
}

const currentId = env.PRIVACY_ENCRYPTION_KEY_ID;
const keys = new Map([...env.privacyKeys].map(([id, key]) => [id, derive(key, "orla-personal-data-v2")]));

const fingerprintKey = derive(env.fieldEncryptionKey, "orla-private-fingerprints-v1");
const aad = (context: string, id: string) => Buffer.from(JSON.stringify(["orla-personal-data", 2, context, id]));

export function sealPersonalData(context: string, value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keys.get(currentId)!, iv, { authTagLength: 16 });
  cipher.setAAD(aad(context, currentId));
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [ "v2", currentId, ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")) ].join(".");
}

function part(text: string, size?: number) {
  const bytes = Buffer.from(text, "base64url");
  if (bytes.toString("base64url") !== text || (size !== undefined && bytes.length !== size)) throw new Error();
  return bytes;
}

export function openPersonalData(context: string, value: string) {
  try {
    const parts = value.split(".");
    if (parts.length !== 5) throw new Error();
    const [version, id, iv, tag, data] = parts as [string, string, string, string, string];
    const key = keys.get(id);
    if (version !== "v2" || !key) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, part(iv, 12), { authTagLength: 16 });
    decipher.setAAD(aad(context, id));
    decipher.setAuthTag(part(tag, 16));
    return Buffer.concat([decipher.update(part(data)), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Falha ao ler dado protegido.");
  }
}

export function personalFingerprint(
  scope: "order-payload" | "order-key" | "counter-sale" | "counter-sale-key" | "counter-reference" | "counter-refund" | "customer-phone" | "customer-cpf" | "customer-key" | "customer-create", value: string,
) {
  return createHmac("sha256", fingerprintKey).update(scope).update("\0").update(value).digest("hex");
}
