import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { logger } from "./logger.js";
import { httpDuration, httpRequests } from "../monitoring/metrics.js";

const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const groups = new Set(["auth", "catalog", "orders", "chat", "privacy", "admin", "store", "webhooks"]);

export const logHttp: RequestHandler = (request, response, next) => {
  const requestId = randomUUID();
  const started = performance.now();
  response.locals.requestId = requestId;
  response.set("X-Request-Id", requestId);
  const grouping = /^\/api\/v1\/([a-z]+)(?:\/|$)/.exec(request.path)?.[1] ?? "";
  const group = request.path === "/health/live" || request.path === "/health/ready"
    ? "health" : groups.has(grouping) ? grouping : "other";
  const method = methods.has(request.method) ? request.method : "OTHER";
  response.once("finish", () => {
    const duration = performance.now() - started;
    httpRequests.inc({ method, group, status_class: `${Math.floor(response.statusCode / 100)}xx` });
    httpDuration.observe({ group }, duration / 1_000);
    if (group !== "health" || response.statusCode >= 400) logger.info({
      requestId, method, statusCode: response.statusCode, durationMs: Math.round(duration),
    }, "Requisicao HTTP");
  });
  next();
};
