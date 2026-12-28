import type { IncomingMessage } from "node:http";
import { env } from "../config/env.js";

export function isTrustedProxy(address: string | undefined) {
  return Boolean(env.TRUSTED_PROXY_IP && address?.replace(/^::ffff:/i, "") === env.TRUSTED_PROXY_IP);
}

export function arrivedOverHttps(request: Pick<IncomingMessage, "headers"> & { socket: Pick<IncomingMessage["socket"], "remoteAddress"> }) {
  return env.NODE_ENV !== "production"
    || (isTrustedProxy(request.socket.remoteAddress) && request.headers["x-forwarded-proto"] === "https");
}
