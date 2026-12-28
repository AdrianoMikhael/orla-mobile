import pino from "pino";
import { env } from "../config/env.js";

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: "orla-api", environment: env.NODE_ENV === "production" ? env.ORLA_ENVIRONMENT : env.NODE_ENV },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "req.headers['stripe-signature']",
      "req.headers['x-webhook-signature']",
      "res.headers['set-cookie']",
      "response.headers['set-cookie']",
      "password",
      "passwordHash",
      "refreshToken",
      "token",
      "*.apiKey",
      "*.secret",
    ],
    censor: "[REDACTED]",
  },
});
