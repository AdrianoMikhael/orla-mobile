import { appendFileSync } from "node:fs";
import { env } from "../config/env.js";
import type { EmailGateway } from "./contracts.js";

export const developmentMailboxEnabled =
  env.NODE_ENV === "development" && env.EMAIL_PROVIDER === "console" && env.DEV_MAILBOX_ENABLED;
const messages = new Map<string, { text: string; expiresAt: number }>();

export function storeDevelopmentMail({ messageId, to, subject, text }: Parameters<EmailGateway["send"]>[0]) {
  if (!developmentMailboxEnabled) return;
  if (messages.size >= 50) messages.delete(messages.keys().next().value!);
  const expiresAt = Date.now() + 600_000;
  messages.set(messageId, { text, expiresAt });
  if (env.DEV_MAILBOX_FILE) {
    appendFileSync(env.DEV_MAILBOX_FILE, `${new Date().toLocaleString("pt-BR", { timeZone: env.STORE_TIME_ZONE })}\r\nPara: ${to}\r\nAssunto: ${subject}\r\n\r\n${text.replaceAll("\n", "\r\n")}\r\n\r\n----------\r\n\r\n`, { mode: 0o600 });
  }
  setTimeout(() => {
    if (messages.get(messageId)?.expiresAt === expiresAt) messages.delete(messageId);
  }, 600_000).unref();
}

export function takeDevelopmentMail(id: string) {
  const message = messages.get(id);
  messages.delete(id);
  return message && message.expiresAt > Date.now() ? message.text : null;
}
