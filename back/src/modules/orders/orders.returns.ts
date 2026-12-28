import { prisma } from "../../lib/prisma.js";
import { sealPersonalData } from "../../lib/privacy.crypto.js";
import { AppError } from "../../middlewares/errors.js";
import { isActive, lockAuthUser } from "../auth/auth.shared.js";
import { moveOrderStock } from "./orders.inventory.js";
import { queuePaymentAction } from "./orders.payment-actions.js";
import { lockOrder, operationalOrderView, orderResponse, presentReturn, transitionOrder } from "./orders.state.js";

export async function requestOrderReturn(input: { id: string; userId: string; reason: string }) {
  return prisma.$transaction(async (tx) => {
    const user = await lockAuthUser(tx, input.userId);
    if (!user || !isActive(user)) throw new AppError(401, "UNAUTHORIZED", "Autenticacao necessaria.");
    const order = await lockOrder(tx, input.id, input.userId);
    if (order.channel === "COUNTER") {
      throw new AppError(409, "COUNTER_REFUND_REQUIRED", "Use a rota de estorno para vendas de balcao.");
    }
    if (order.returnRequest) return presentReturn(order.returnRequest);
    if (order.status !== "DELIVERED" || (order.payment?.status !== "PAID" && order.payment?.status !== "REFUNDED")) {
      throw new AppError(409, "ORDER_CANNOT_RETURN", "O pedido precisa estar entregue para solicitar a devolucao.");
    }
    const created = await tx.orderReturn.create({
      data: { orderId: order.id, reason: "", reasonCiphertext: sealPersonalData(`order-return:${order.id}`, input.reason) },
    });
    return presentReturn(created);
  });
}

export async function receiveOrderReturn(input: { id: string; userId: string }) {
  return prisma.$transaction(async (tx) => {
    const order = await lockOrder(tx, input.id);
    if (order.channel === "COUNTER") {
      throw new AppError(409, "COUNTER_REFUND_REQUIRED", "Use a rota de estorno para vendas de balcao.");
    }
    if (order.returnRequest?.status !== "RECEIVED") {
      if (order.status !== "DELIVERED" || !order.returnRequest || !order.payment
        || (order.payment.status !== "PAID" && order.payment.status !== "REFUNDED")) {
        throw new AppError(409, "RETURN_CANNOT_RECEIVE", "O pedido nao tem uma devolucao em aberto para receber.");
      }
      await moveOrderStock(tx, order, "RETURN", "RETURN_RECEIVED", input.userId);
      await tx.orderReturn.update({
        where: { orderId: order.id },
        data: { status: "RECEIVED", receivedById: input.userId, receivedAt: new Date() },
      });
      await tx.auditLog.create({
        data: { actorUserId: input.userId, action: "order.return.receive", entity: "Order", entityId: order.id },
      });
      if (order.payment.status === "REFUNDED") {
        await transitionOrder(tx, order, "REFUNDED", "RETURN_RECEIVED", input.userId);
      } else {
        await queuePaymentAction(tx, order.payment.id, "REFUND");
      }
    }
    return tx.order.findUniqueOrThrow({ where: { id: order.id }, omit: orderResponse.omit, include: operationalOrderView });
  });
}
