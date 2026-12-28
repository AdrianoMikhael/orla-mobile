import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { personalFingerprint, sealPersonalData } from "../../lib/privacy.crypto.js";
import { savePrivateJson } from "../../lib/private-fields.js";

const batch = { take: 100, orderBy: { id: "asc" } } as const;
const emptyAddress = {
  label: null, recipient: null, postalCode: null, street: null, number: null, complement: null,
  district: null, city: null, state: null, country: null,
};
const addressHasLegacyData = [
  { label: { not: null } }, { recipient: { not: null } }, { postalCode: { not: null } }, { street: { not: null } },
  { number: { not: null } }, { complement: { not: null } }, { district: { not: null } }, { city: { not: null } },
  { state: { not: null } }, { country: { not: null } },
];

async function processBatches<T extends { id: string }>(
  read: () => Promise<T[]>,
  write: (row: T) => PromiseLike<{ count: number }>,
) {
  let total = 0;
  while (true) {
    const rows = await read();
    if (!rows.length) return total;
    for (const row of rows) total += (await write(row)).count;
  }
}

export async function protectLegacyData() {
  const users = await processBatches(
    () => prisma.user.findMany({ ...batch, where: { phone: { not: null } }, select: { id: true, phone: true, phoneCiphertext: true } }),
    ({ id, phone, phoneCiphertext }) => prisma.user.updateMany({
      where: { id, phone, phoneCiphertext },
      data: { phone: null, phoneCiphertext: phoneCiphertext ?? sealPersonalData(`user-phone:${id}`, phone!) },
    }),
  );
  const orders = await processBatches(
    () => prisma.order.findMany({
      ...batch, where: { addressSnapshot: { not: Prisma.DbNull } },
      select: { id: true, addressSnapshot: true, addressCiphertext: true, idempotencyKey: true, requestHash: true },
    }),
    ({ id, addressSnapshot, addressCiphertext, idempotencyKey, requestHash }) => prisma.order.updateMany({
      where: { id, addressCiphertext, addressSnapshot: { equals: addressSnapshot ?? Prisma.JsonNull } },
      data: {
        addressSnapshot: Prisma.DbNull, addressCiphertext: addressCiphertext ?? savePrivateJson(`order-address:${id}`, addressSnapshot),
        idempotencyKey: addressCiphertext ? idempotencyKey : `hmac:${personalFingerprint("order-key", idempotencyKey)}`,
        requestHash: !addressCiphertext && requestHash ? personalFingerprint("order-payload", requestHash) : requestHash,
      },
    }),
  );
  const addresses = await processBatches(
    () => prisma.address.findMany({ ...batch, where: { OR: addressHasLegacyData } }),
    ({ id, userId: _userId, createdAt: _createdAt, updatedAt, isDefault: _isDefault, detailsCiphertext, ...legacy }) =>
      prisma.address.updateMany({
        where: { id, updatedAt, ...legacy, detailsCiphertext },
        data: { ...emptyAddress, detailsCiphertext: detailsCiphertext ?? savePrivateJson(`address:${id}`, legacy) },
      }),
  );
  const suppliers = await processBatches(
    () => prisma.supplier.findMany({
      ...batch, where: { OR: [{ email: { not: null } }, { phone: { not: null } }] },
      select: { id: true, email: true, phone: true, contactCiphertext: true },
    }),
    ({ id, email, phone, contactCiphertext }) => prisma.supplier.updateMany({
      where: { id, email, phone, contactCiphertext },
      data: { email: null, phone: null, contactCiphertext: contactCiphertext ?? savePrivateJson(`supplier-contact:${id}`, { email, phone }) },
    }),
  );
  const purchases = await processBatches(
    () => prisma.purchaseOrder.findMany({ ...batch, where: { notes: { not: null } }, select: { id: true, notes: true, notesCiphertext: true } }),
    ({ id, notes, notesCiphertext }) => prisma.purchaseOrder.updateMany({
      where: { id, notes, notesCiphertext },
      data: { notes: null, notesCiphertext: notesCiphertext ?? sealPersonalData(`purchase-notes:${id}`, notes!) },
    }),
  );
  const conversations = await processBatches(
    () => prisma.conversation.findMany({ ...batch, where: { title: { not: null } }, select: { id: true, title: true, titleCiphertext: true } }),
    ({ id, title, titleCiphertext }) => prisma.conversation.updateMany({
      where: { id, title, titleCiphertext },
      data: { title: null, titleCiphertext: titleCiphertext ?? sealPersonalData(`chat-title:${id}`, title!) },
    }),
  );
  const messages = await processBatches(
    () => prisma.message.findMany({
      ...batch, where: { body: { not: null } }, select: { id: true, body: true, bodyCiphertext: true },
    }),
    ({ id, body, bodyCiphertext }) => prisma.message.updateMany({
      where: { id, body, bodyCiphertext },
      data: { body: null, bodyCiphertext: bodyCiphertext ?? sealPersonalData(`chat-message:${id}`, body!) },
    }),
  );
  const returns = await processBatches(
    async () => (await prisma.orderReturn.findMany({
      take: batch.take, orderBy: { orderId: "asc" }, where: { reason: { not: "" } },
      select: { orderId: true, reason: true, reasonCiphertext: true },
    })).map(({ orderId, ...row }) => ({ id: orderId, ...row })),
    ({ id, reason, reasonCiphertext }) => prisma.orderReturn.updateMany({
      where: { orderId: id, reason, reasonCiphertext },
      data: { reason: "", reasonCiphertext: reasonCiphertext ?? sealPersonalData(`order-return:${id}`, reason) },
    }),
  );
  return { users, orders, addresses, suppliers, purchases, conversations, messages, returns };
}
