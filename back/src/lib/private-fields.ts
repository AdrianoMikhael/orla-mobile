import type { Prisma } from "@prisma/client";
import { openPersonalData, sealPersonalData } from "./privacy.crypto.js";

export function savePrivateJson(context: string, value: object | Prisma.JsonValue) {
  return sealPersonalData(context, JSON.stringify(value));
}

export function readPrivateJson(context: string, encrypted: string | null, legacy: Prisma.JsonValue | null): unknown {
  return encrypted ? JSON.parse(openPersonalData(context, encrypted)) : legacy;
}

export function readOrderAddress(order: { id: string; addressCiphertext: string | null; addressSnapshot: Prisma.JsonValue }) {
  return readPrivateJson(`order-address:${order.id}`, order.addressCiphertext, order.addressSnapshot);
}

export function readUserPhone(user: { id: string; phoneCiphertext: string | null; phone: string | null }) {
  return user.phoneCiphertext ? openPersonalData(`user-phone:${user.id}`, user.phoneCiphertext) : user.phone;
}
