import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { EmailGateway } from "./contracts.js";
import { GatewayError, providerResult, providerUrl, requestProvider } from "./transport.js";

const messageSchema = z.object({
  to: z.email(), subject: z.string().min(1).max(250).regex(/^[^\r\n]+$/),
  text: z.string().max(32_000), html: z.string().max(32_000).optional(), messageId: z.uuid(),
});
const newline = "\r\n";

function encodeSubject(subject: string) {
  const words: string[] = [];
  let part = "";
  for (const char of subject) {
    if (Buffer.byteLength(part + char) > 42) { words.push(part); part = ""; }
    part += char;
  }
  words.push(part);
  return words.map((value) => `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`).join(`${newline} `);
}

function messagePart(type: "plain" | "html", content: string) {
  const lines = Buffer.from(content.replace(/\r\n|\r|\n/g, newline)).toString("base64").match(/.{1,76}/g) ?? [];
  return [`Content-Type: text/${type}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", ...lines].join(newline);
}

export class GmailGateway implements EmailGateway {
  readonly name = "gmail";
  private token?: { value: string; expiresAt: number };

  constructor(private config: {
    clientId: string; clientSecret: string; refreshToken: string; from: string;
    apiUrl?: string; oauthUrl?: string; allowLocalHttp?: boolean; fetcher?: typeof fetch;
  }) {}

  private async accessToken(signal: AbortSignal) {
    if (this.token && this.token.expiresAt > Date.now() + 20_000) return this.token.value;
    if (!this.config.clientId || !this.config.clientSecret || !this.config.refreshToken) throw new GatewayError("NOT_CONFIGURED");
    const response = await requestProvider(new URL("/token", providerUrl(
      this.config.oauthUrl || "https://oauth2.googleapis.com", this.config.allowLocalHttp,
    )), {
      method: "POST", signal,
      body: new URLSearchParams({
        grant_type: "refresh_token", client_id: this.config.clientId,
        client_secret: this.config.clientSecret, refresh_token: this.config.refreshToken,
      }),
    }, this.config.fetcher);
    const token = providerResult(z.object({ access_token: z.string().min(1).max(8_192), expires_in: z.number().int().positive() }), response);
    this.token = { value: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
    return token.access_token;
  }

  async send(input: Parameters<EmailGateway["send"]>[0]) {
    const message = messageSchema.safeParse(input);
    if (!message.success || !z.email().safeParse(this.config.from).success) throw new GatewayError("NOT_CONFIGURED");
    const { to, subject, text, html, messageId } = message.data;
    const headers = [
      `From: ${this.config.from}`, `To: ${to}`, `Subject: ${encodeSubject(subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${messageId}@${this.config.from.split("@").at(-1)}>`, "MIME-Version: 1.0",
    ];
    const boundary = `orla-${randomUUID()}`;
    const body = html === undefined ? messagePart("plain", text) : [
      `Content-Type: multipart/alternative; boundary="${boundary}"`, "",
      `--${boundary}`, messagePart("plain", text), `--${boundary}`, messagePart("html", html), `--${boundary}--`,
    ].join(newline);
    const raw = Buffer.from([...headers, body, ""].join(newline)).toString("base64url");
    const url = new URL("/gmail/v1/users/me/messages/send", providerUrl(
      this.config.apiUrl || "https://gmail.googleapis.com", this.config.allowLocalHttp,
    ));
    const submit = async () => {
      const token = await this.accessToken(input.signal);
      const result = await requestProvider(url, {
        method: "POST", signal: input.signal, body: JSON.stringify({ raw }),
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      }, this.config.fetcher);
      providerResult(z.object({ id: z.string().min(1).max(180) }), result);
    };
    try { await submit(); }
    catch (error) {
      if (!(error instanceof GatewayError) || error.httpStatus !== 401 || input.signal.aborted) throw error;
      this.token = undefined;
      await submit();
    }
  }
}
