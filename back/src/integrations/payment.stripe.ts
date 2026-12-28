import { z } from "zod";
import type { CheckoutInput, PaymentGateway } from "./contracts.js";
import { stripeApiOrigin } from "./provider-settings.js";
import { GatewayError, providerResult, providerUrl, requestProvider } from "./transport.js";

const sessionId = z.string().regex(/^cs_[A-Za-z0-9_]+$/).max(180);
const paymentIntent = z.string().regex(/^pi_[A-Za-z0-9_]+$/).max(180);
const refundSchema = z.object({
  id: z.string().regex(/^re_[A-Za-z0-9_]+$/).max(180),
  status: z.enum(["succeeded", "pending", "requires_action", "failed", "canceled"]),
});
const redirectSchema = z.url({ protocol: /^https?$/ });

export class StripePaymentGateway implements PaymentGateway {
  readonly name = "stripe";

  constructor(private config: {
    apiKey: string; apiUrl?: string; successUrl: string; cancelUrl: string; allowLocalHttp?: boolean; fetcher?: typeof fetch;
  }) {}

  private call(path: string, signal: AbortSignal, form?: URLSearchParams, key?: string) {
    if (!this.config.apiKey) throw new GatewayError("NOT_CONFIGURED");
    const url = new URL(path, providerUrl(this.config.apiUrl || stripeApiOrigin, this.config.allowLocalHttp));
    const headers: Record<string, string> = { Authorization: `Bearer ${this.config.apiKey}` };
    if (key) headers["Idempotency-Key"] = key;
    return requestProvider(url, { headers, method: form ? "POST" : "GET", body: form, signal }, this.config.fetcher);
  }

  async createCheckout(input: CheckoutInput) {
    const successUrl = this.redirect(this.config.successUrl);
    const cancelUrl = this.redirect(this.config.cancelUrl);
    const form = new URLSearchParams({
      mode: "payment", success_url: successUrl, cancel_url: cancelUrl,
      client_reference_id: input.orderId, customer_email: input.customer.email,
      "metadata[orla_order_id]": input.orderId,
      "payment_intent_data[metadata][orla_order_id]": input.orderId,
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "brl",
      "line_items[0][price_data][product_data][name]": `Pedido ${input.orderNumber}`,
      "line_items[0][price_data][unit_amount]": String(input.amountCents),
    });
    const checkout = providerResult(z.object({ id: sessionId, url: z.url({ protocol: /^https$/ }) }),
      await this.call("/v1/checkout/sessions", input.signal, form, `checkout:${input.orderId}`));
    if (new URL(checkout.url).hostname !== "checkout.stripe.com") throw new GatewayError("BAD_RESPONSE");
    return { externalId: checkout.id, checkoutUrl: checkout.url };
  }

  private redirect(value: string) {
    if (!redirectSchema.safeParse(value).success) throw new GatewayError("NOT_CONFIGURED");
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== "https:" && !(local && this.config.allowLocalHttp))) {
      throw new GatewayError("NOT_CONFIGURED");
    }
    return value;
  }

  async cancelCheckout(input: Parameters<PaymentGateway["cancelCheckout"]>[0]) {
    const path = `/v1/checkout/sessions/${providerResult(sessionId, input.externalId)}`;
    try {
      providerResult(z.object({ status: z.literal("expired") }), await this.call(`${path}/expire`, input.signal,
        new URLSearchParams(), input.idempotencyKey));
    } catch (error) {
      if (!(error instanceof GatewayError) || error.httpStatus !== 400) throw error;
      const { status } = providerResult(z.object({ status: z.enum(["open", "complete", "expired"]) }),
        await this.call(path, input.signal));
      if (status === "open") throw error;
    }
  }

  async refund(input: Parameters<PaymentGateway["refund"]>[0]) {
    const session = providerResult(z.object({
      payment_intent: paymentIntent, currency: z.literal("brl"), amount_total: z.number().int().nonnegative(),
      payment_status: z.literal("paid"),
    }), await this.call(`/v1/checkout/sessions/${providerResult(sessionId, input.externalId)}`, input.signal));
    if (session.amount_total !== input.amountCents) throw new GatewayError("BAD_RESPONSE");
    let refund = providerResult(refundSchema, await this.call("/v1/refunds", input.signal, new URLSearchParams({
      payment_intent: session.payment_intent, amount: String(input.amountCents),
    }), input.idempotencyKey));
    if (refund.status === "pending" || refund.status === "requires_action") {
      refund = providerResult(refundSchema, await this.call(`/v1/refunds/${refund.id}`, input.signal));
    }
    if (refund.status === "pending") throw new GatewayError("TEMPORARY");
    if (refund.status !== "succeeded") throw new GatewayError("REJECTED");
  }
}
