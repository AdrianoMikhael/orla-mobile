// Somente o que a API não permite: contas sem e-mail e datas no passado.
import { text } from "node:stream/consumers";
import { hashPassword } from "../back/src/modules/auth/auth.shared.js";
import { prisma } from "../back/src/lib/prisma.js";

type Conta = { name: string; email: string; password: string; role: "ADMIN" };
type Datas = {
  cadastro: string;
  compras: { id: string; createdAt: string; receivedAt?: string }[];
  turnos: { id: string; openedAt: string; closedAt?: string; reviewedAt?: string }[];
  vendas: { id: string; at: string }[];
  devolucoes: { orderId: string; at: string }[];
  garantias: { id: string; createdAt: string; updatedAt: string; closedAt?: string }[];
  ocorrencias: { id: string; at: string }[];
};

const auditar = (entityId: string, at: Date, action?: string) =>
  prisma.auditLog.updateMany({ where: { entityId, action }, data: { createdAt: at } });

async function criarContas(contas: Conta[]) {
  for (const conta of contas) {
    await prisma.user.create({ data: {
      name: conta.name, email: conta.email, role: conta.role, status: "ACTIVE",
      emailVerifiedAt: new Date(), passwordHash: await hashPassword(conta.password),
    } });
  }
  return {};
}

async function datar(d: Datas) {
  const cadastro = new Date(d.cadastro);
  const antigo = { data: { createdAt: cadastro, updatedAt: cadastro } };
  await prisma.category.updateMany(antigo);
  await prisma.product.updateMany(antigo);
  await prisma.supplier.updateMany(antigo);
  await prisma.storeCustomer.updateMany(antigo);
  await prisma.auditLog.updateMany({ where: { action: "store.customer.create" }, data: { createdAt: cadastro } });
  await prisma.productVariant.updateMany({ data: { createdAt: cadastro } });
  await prisma.user.updateMany({ data: { createdAt: cadastro } });

  for (const c of d.compras) {
    const createdAt = new Date(c.createdAt);
    const receivedAt = c.receivedAt ? new Date(c.receivedAt) : undefined;
    const purchase = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: c.id }, include: { items: true } });
    await prisma.purchaseOrder.update({ where: { id: c.id }, data: {
      createdAt, updatedAt: receivedAt ?? createdAt, receivedAt: purchase.receivedAt ? receivedAt : null,
    } });
    await auditar(c.id, createdAt, "purchase.create");
    if (!receivedAt) continue;
    await prisma.stockMovement.updateMany({ where: { referenceType: "PurchaseOrder", referenceId: c.id }, data: { createdAt: receivedAt } });
    await prisma.inventoryUnit.updateMany({
      where: { sourcePurchaseItemId: { in: purchase.items.map((i) => i.id) } }, data: { createdAt: receivedAt },
    });
    await prisma.purchaseStockOperation.updateMany({ where: { purchaseId: c.id }, data: { createdAt: receivedAt } });
    await auditar(c.id, receivedAt, "purchase.receive");
  }
  for (const t of d.turnos) {
    const openedAt = new Date(t.openedAt);
    await prisma.cashShift.update({ where: { id: t.id }, data: {
      openedAt, closedAt: t.closedAt ? new Date(t.closedAt) : null, reviewedAt: t.reviewedAt ? new Date(t.reviewedAt) : null,
    } });
    await auditar(t.id, openedAt, "store.cash.open");
    if (t.closedAt) await auditar(t.id, new Date(t.closedAt), "store.cash.close");
    if (t.reviewedAt) await auditar(t.id, new Date(t.reviewedAt), "store.cash.review");
  }
  for (const v of d.vendas) {
    const at = new Date(v.at);
    await prisma.order.update({ where: { id: v.id }, data: { createdAt: at, updatedAt: at } });
    await prisma.payment.update({ where: { orderId: v.id }, data: { createdAt: at, updatedAt: at, paidAt: at } });
    await prisma.orderStatusHistory.updateMany({ where: { orderId: v.id }, data: { createdAt: at } });
    await prisma.stockMovement.updateMany({ where: { referenceType: "Order", referenceId: v.id, type: "SALE" }, data: { createdAt: at } });
    await prisma.cashMovement.updateMany({ where: { orderId: v.id, kind: "RECEIPT" }, data: { createdAt: at } });
    await prisma.loyaltyEntry.updateMany({ where: { orderId: v.id, kind: "EARN" }, data: { createdAt: at } });
    await auditar(v.id, at, "store.sale.record");
  }
  for (const r of d.devolucoes) {
    const at = new Date(r.at);
    await prisma.cashMovement.updateMany({ where: { orderId: r.orderId, kind: "REFUND" }, data: { createdAt: at } });
    await prisma.stockMovement.updateMany({ where: { referenceType: "Order", referenceId: r.orderId, type: { in: ["RETURN", "QUARANTINE"] } }, data: { createdAt: at } });
    await prisma.loyaltyEntry.updateMany({ where: { orderId: r.orderId, kind: "REVERSE" }, data: { createdAt: at } });
    await auditar(r.orderId, at, "store.sale.refund");
  }
  for (const g of d.garantias) {
    const createdAt = new Date(g.createdAt);
    await prisma.warrantyCase.update({ where: { id: g.id }, data: {
      createdAt, updatedAt: new Date(g.updatedAt), closedAt: g.closedAt ? new Date(g.closedAt) : null,
    } });
    await auditar(g.id, createdAt, "store.warranty.open");
    await auditar(g.id, new Date(g.updatedAt), "store.warranty.status");
  }
  for (const o of d.ocorrencias) {
    await prisma.cashDiscrepancy.update({ where: { id: o.id }, data: { createdAt: new Date(o.at) } });
    await auditar(o.id, new Date(o.at));
  }
  return {};
}

const acao = process.argv[2];
const entrada = JSON.parse(await text(process.stdin) || "{}");
try {
  const resultado = acao === "estado" ? { usuarios: await prisma.user.count() }
    : acao === "contas" ? await criarContas(entrada.contas)
      : await datar(entrada);
  console.log(`RESULTADO ${JSON.stringify(resultado)}`);
} finally {
  await prisma.$disconnect();
}
