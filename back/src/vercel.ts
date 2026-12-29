// Entrada na Vercel: uma funcao atende /api. Nao ha processo sempre ligado, entao a fila de e-mail anda junto com as requisicoes.
import type { IncomingMessage, ServerResponse } from "node:http";
import { waitUntil } from "@vercel/functions";
import { vercelEnvironment } from "./config/vercel.js";

Object.assign(process.env, vercelEnvironment(process.env));
const { env } = await import("./config/env.js");
const { logger } = await import("./lib/logger.js");
const { connectRedis } = await import("./lib/redis.js");
const { createApp } = await import("./app.js");
const { runIntegrationWorker } = await import("./integrations/integration.worker.js");

await connectRedis();
const app = createApp();
let lastRun = 0;

export default function handler(request: IncomingMessage, response: ServerResponse) {
  const sendsMail = /^\/api\/v1\/auth\/(?:login|signup|[a-z-]*password)/.test(request.url ?? "");
  if (env.EMAIL_PROVIDER !== "none" && (sendsMail || Date.now() - lastRun > 30_000)) {
    lastRun = Date.now();
    waitUntil(new Promise<void>((resolve) => { response.once("close", resolve); })
      .then(runIntegrationWorker)
      .catch(() => logger.error("Falha no processamento da fila de integracoes")));
  }
  app(request, response);
}
