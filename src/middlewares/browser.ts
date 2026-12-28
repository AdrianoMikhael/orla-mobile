import cors from "cors";
import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { AppError } from "./errors.js";

export const browserOrigins = [...new Set([...env.frontendUrls, new URL(env.API_BASE_URL).origin])];
const allowedOrigins = new Set(browserOrigins);

export function isAllowedBrowserOrigin(origin: string | undefined) {
  return origin === undefined || allowedOrigins.has(origin);
}

const negotiateCors = cors({
  origin(origin, callback) {
    if (!isAllowedBrowserOrigin(origin)) {
      return callback(new AppError(403, "ORIGIN_NOT_ALLOWED", "Origem do navegador nao permitida."));
    }
    callback(null, origin !== undefined);
  },
  credentials: true,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "OPTIONS"],
  allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key", "X-Orla-Session"],
  exposedHeaders: ["X-Request-Id", "Retry-After", "RateLimit", "RateLimit-Policy"],
  maxAge: 600,
});

export const browserCors: RequestHandler = (request, response, next) => {
  response.vary("Origin");
  negotiateCors(request, response, next);
};

export const requireJsonBody: RequestHandler = (request, _response, next) => {
  const hasBody = Number(request.get("content-length")) > 0 || request.get("transfer-encoding") !== undefined;
  if (hasBody && !request.is("application/json")) {
    return next(new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Envie o corpo como application/json."));
  }
  next();
};
