import cookieParser from "cookie-parser";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { env } from "./config/env.js";
import { logHttp } from "./lib/http-logging.js";
import { prisma } from "./lib/prisma.js";
import { arrivedOverHttps, isTrustedProxy } from "./lib/proxy.js";
import { pingRedis, rateLimitStore } from "./lib/redis.js";
import { browserCors, rejectUnstorableText, requireJsonBody } from "./middlewares/browser.js";
import { allowRoles, requireAuth } from "./middlewares/auth.js";
import { AppError, errorHandler, notFound } from "./middlewares/errors.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { storeRoles } from "./modules/auth/auth.roles.js";
import { createCatalogRouter } from "./modules/catalog/catalog.routes.js";
import { chatRouter } from "./modules/chat/chat.routes.js";
import { inventoryRouter } from "./modules/inventory/inventory.routes.js";
import { ordersRouter } from "./modules/orders/orders.routes.js";
import { privacyRouter } from "./modules/privacy/privacy.routes.js";
import { purchasesRouter } from "./modules/purchases/purchases.routes.js";
import { storeRouter } from "./modules/store/store.routes.js";
import { webhooksRouter } from "./modules/webhooks/webhooks.routes.js";

export function createApp() {
  const app = express();
  let pendingReadiness: Promise<boolean> | undefined;
  let lastReadiness = { ready: false, validUntil: 0 };
  app.disable("x-powered-by");
  if (env.TRUSTED_PROXY_IP || env.ORLA_HOSTING === "vercel") app.set("trust proxy", isTrustedProxy);
  app.use(logHttp);
  app.use(helmet());
  app.use(browserCors);
  app.get("/health/live", (_request, response) => response.json({ status: "ok" }));
  app.get("/health/ready", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    if (performance.now() >= lastReadiness.validUntil) {
      pendingReadiness ??= Promise.allSettled([prisma.$queryRaw`SELECT 1`, pingRedis()])
        .then((results) => {
          const ready = results.every(({ status }) => status === "fulfilled");
          lastReadiness = { ready, validUntil: performance.now() + 2_000 };
          return ready;
        })
        .finally(() => { pendingReadiness = undefined; });
    }
    const ready = pendingReadiness ? await pendingReadiness : lastReadiness.ready;
    if (!ready) {
      throw new AppError(503, "SERVICE_UNAVAILABLE", "Servico temporariamente indisponivel.");
    }
    response.json({ status: "ready" });
  });
  app.use((request, _response, next) => {
    if (!arrivedOverHttps(request)) return next(new AppError(400, "HTTPS_REQUIRED", "Conecte-se por HTTPS."));
    next();
  });
  app.use(rateLimit({
    windowMs: 60_000, limit: 200, standardHeaders: "draft-8", legacyHeaders: false, store: rateLimitStore("global"),
    handler: (_request, _response, next) => next(new AppError(429, "RATE_LIMITED", "Muitas tentativas. Aguarde para tentar novamente.")),
  }));
  if (env.ONLINE_STORE_ENABLED) app.use("/api/v1/webhooks", webhooksRouter);
  app.use("/api/v1", requireJsonBody);
  app.use(express.json({ limit: "1mb" }));
  app.use(rejectUnstorableText);
  app.use(cookieParser());

  const authIpLimit = (scope: string, limit: number) => rateLimit({
    windowMs: 15 * 60_000, limit, standardHeaders: "draft-8", legacyHeaders: false,
    store: rateLimitStore(scope),
    handler: (_request, _response, next) => next(new AppError(429, "AUTH_RATE_LIMITED", "Muitas tentativas. Aguarde para tentar novamente.")),
  });
  app.post("/api/v1/auth/login", authIpLimit("login", 12));
  app.post([
    "/api/v1/auth/forgot-password", "/api/v1/auth/reset-password", "/api/v1/auth/change-password",
    "/api/v1/auth/staff/accept-invitation", "/api/v1/auth/signup",
  ], authIpLimit("password", 8));
  app.post("/api/v1/privacy/export", authIpLimit("privacy-export", 30));
  app.post("/api/v1/privacy/erasure-requests", authIpLimit("privacy-erasure", 8));
  // Abrir a tela renova a sessao e le o perfil. Uma loja inteira sai pela mesma rede, entao esse uso
  // nao divide a cota com entrada e senha: quem chega aqui ja traz um token que nao se adivinha.
  const sessionPaths = /^\/(?:refresh|me|logout|signup)\/?$/i;
  const sessionLimit = authIpLimit("session", 600);
  const credentialLimit = authIpLimit("auth", 30);
  app.use("/api/v1/auth", (request, response, next) => {
    void (sessionPaths.test(request.path) ? sessionLimit : credentialLimit)(request, response, next);
  }, authRouter);
  if (env.staffOnly) app.use("/api/v1/catalog", requireAuth, allowRoles(...storeRoles));
  app.use("/api/v1/catalog", createCatalogRouter());
  app.use("/api/v1/store", storeRouter);
  if (env.ONLINE_STORE_ENABLED) {
    app.use("/api/v1/orders", ordersRouter);
    app.use("/api/v1/chat", chatRouter);
  }
  app.use("/api/v1/privacy", privacyRouter);
  app.use("/api/v1/admin/inventory", inventoryRouter);
  app.use("/api/v1/admin/purchases", purchasesRouter);
  app.use("/api/v1/admin", adminRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
