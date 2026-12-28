import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { runWithWorkerLease } from "../../lib/redis.js";
import { observeWorker } from "../../monitoring/metrics.js";
import { expireOrder } from "./orders.cancellation.js";
import { processDuePaymentActions } from "./orders.payment-actions.js";

export async function runOrderMaintenance() {
  const now = new Date();
  const orders = await prisma.order.findMany({
    where: { status: "PENDING_PAYMENT", expiresAt: { lte: now } },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }], take: 50, select: { id: true },
  });
  for (const { id } of orders) {
    try {
      await expireOrder(id, now);
    } catch {
      logger.warn({ orderId: id }, "Pedido vencido precisa de nova tentativa de expiracao");
    }
  }
  await processDuePaymentActions();
}

export function startOrderMaintenance() {
  let running: Promise<void> | undefined;
  function run() {
    if (running) return;
    running = observeWorker("orders", () => runWithWorkerLease("orders", runOrderMaintenance)).catch(() => {
      logger.error("Falha no processamento de expiracao e pagamentos");
    }).finally(() => { running = undefined; });
  }
  const interval = setInterval(run, 15_000).unref();
  run();
  return async () => {
    clearInterval(interval);
    await running;
  };
}
