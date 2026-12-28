import { createHmac, timingSafeEqual } from "node:crypto";

export function withinWindow(timestamp: number, now: number, past: number, future: number) {
  return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp >= now - past && timestamp <= now + future;
}

function validMac(body: Buffer, signature: string, secret: string, encoding: "hex" | "base64", prefix = "") {
  if (!secret) return false;
  const pattern = encoding === "hex" ? /^[a-fA-F0-9]{64}$/ : /^[A-Za-z0-9+/]{43}=$/;
  if (!pattern.test(signature)) return false;
  const received = Buffer.from(signature, encoding);
  if (encoding === "base64" && received.toString("base64") !== signature) return false;
  const expected = createHmac("sha256", secret).update(prefix, "utf8").update(body).digest();
  return timingSafeEqual(expected, received);
}

export function verifyMockSignature(input: {
  body: Buffer; signature?: string; timestamp?: string; secret: string; now: number; tolerance: number;
}) {
  const { body, signature, timestamp, secret, now, tolerance } = input;
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  return withinWindow(Number(timestamp), now, tolerance, tolerance)
    && validMac(body, signature, secret, "hex", `${timestamp}.`);
}

export function verifyStripeSignature(input: {
  body: Buffer; header?: string; secret: string; now: number; tolerance: number;
}) {
  const { body, header, secret, now, tolerance } = input;
  if (!header || header.length > 2048) return false;
  const parts = header.split(",").map((part) => {
    const value = part.trim();
    const separator = value.indexOf("=");
    return separator < 0 ? [value] : [value.slice(0, separator), value.slice(separator + 1)];
  });
  const timestamps = parts.filter(([name]) => name === "t");
  if (timestamps.length !== 1) return false;
  const timestamp = timestamps[0]?.[1];
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || !withinWindow(Number(timestamp), now, tolerance, tolerance)) return false;
  return parts.some(([name, signature]) => name === "v1" && !!signature && validMac(body, signature, secret, "hex", `${timestamp}.`));
}

export function verifyNinetyNineSignature(input: {
  body: Buffer; signature?: string; secret: string; encoding: "hex" | "base64";
}) {
  return !!input.signature && validMac(input.body, input.signature, input.secret, input.encoding);
}
