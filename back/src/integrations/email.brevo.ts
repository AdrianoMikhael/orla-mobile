import { z } from "zod";
import type { EmailGateway } from "./contracts.js";
import { GatewayError, providerResult, providerUrl, requestProvider } from "./transport.js";

const messageSchema = z.object({
  to: z.email(), subject: z.string().min(1).max(250).regex(/^[^\r\n]+$/),
  text: z.string().min(1).max(32_000), html: z.string().max(32_000).optional(),
});

/** E-mail pela API da Brevo: https://developers.brevo.com/reference/send-transac-email */
export class BrevoGateway implements EmailGateway {
  readonly name = "brevo";

  constructor(private config: {
    apiKey: string; from: string; fromName: string; apiUrl?: string; allowLocalHttp?: boolean; fetcher?: typeof fetch;
  }) {}

  async send(input: Parameters<EmailGateway["send"]>[0]) {
    const message = messageSchema.safeParse(input);
    if (!this.config.apiKey || !message.success || !z.email().safeParse(this.config.from).success) throw new GatewayError("NOT_CONFIGURED");
    const { to, subject, text, html } = message.data;
    const result = await requestProvider(new URL("/v3/smtp/email", providerUrl(
      this.config.apiUrl || "https://api.brevo.com", this.config.allowLocalHttp,
    )), {
      method: "POST", signal: input.signal,
      headers: { "api-key": this.config.apiKey, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        sender: { email: this.config.from, name: this.config.fromName }, to: [{ email: to }],
        subject, textContent: text, ...(html && { htmlContent: html }),
      }),
    }, this.config.fetcher);
    providerResult(z.object({ messageId: z.string().min(1).max(300) }), result);
  }
}
