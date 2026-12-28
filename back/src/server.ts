import { createServer } from "node:http";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { closeRedis, connectRedis } from "./lib/redis.js";
import { createApp } from "./app.js";
import { attachChatSocket } from "./modules/chat/chat.socket.js";
import { startOrderMaintenance } from "./modules/orders/orders.maintenance.js";
import { startIntegrationWorker } from "./integrations/integration.worker.js";
import { startWebhookWorker } from "./modules/webhooks/webhook.worker.js";
import { startMetricsServer } from "./monitoring/server.js";

await connectRedis();
const metricsHost = env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1";
const metrics = env.METRICS_PORT ? await startMetricsServer(env.METRICS_PORT, env.METRICS_TOKEN_FILE, metricsHost).catch((error) => {
  closeRedis();
  throw error;
}) : undefined;
const app = createApp();
const server = createServer(app);
// O e-mail da equipe usa a fila de integracoes, com ou sem loja online.
const stopIntegrationWorker = startIntegrationWorker();
const online = env.ONLINE_STORE_ENABLED
  ? { io: attachChatSocket(server), stopOrderMaintenance: startOrderMaintenance(), stopWebhookWorker: startWebhookWorker() }
  : undefined;

server.listen(env.PORT, "0.0.0.0", () => {
  logger.info({ port: env.PORT, environment: env.NODE_ENV }, "Orla API iniciada");
});

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "Encerrando API");
  setTimeout(() => process.exit(1), 10_000).unref();
  try {
    const stopMetrics = metrics && new Promise<void>((resolve, reject) => {
      metrics.close((error) => error ? reject(error) : resolve());
    });
    await Promise.all([stopMetrics, stopIntegrationWorker(), online?.io.close(), online?.stopOrderMaintenance(), online?.stopWebhookWorker()]);
    closeRedis();
    await prisma.$disconnect();
    process.exitCode = 0;
  } catch {
    logger.error("Falha ao encerrar a API");
    process.exitCode = 1;
  }
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
