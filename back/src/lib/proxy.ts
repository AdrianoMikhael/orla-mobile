import type { IncomingMessage } from "node:http";
import { env } from "../config/env.js";

export function isTrustedProxy(address: string | undefined) {
  // Na Vercel so ela alcanca a funcao, e ela sobrescreve X-Forwarded-For e X-Forwarded-Proto.
  if (env.ORLA_HOSTING === "vercel") return true;
  return Boolean(env.TRUSTED_PROXY_IP && address?.replace(/^::ffff:/i, "") === env.TRUSTED_PROXY_IP);
}

export function arrivedOverHttps(request: Pick<IncomingMessage, "headers"> & { socket: Pick<IncomingMessage["socket"], "remoteAddress"> }) {
  return env.NODE_ENV !== "production"
    || (isTrustedProxy(request.socket.remoteAddress) && request.headers["x-forwarded-proto"] === "https");
}
