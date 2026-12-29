import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { NinetyNineDeliveryGateway } from "./delivery.99.js";
import { GamiDeliveryGateway } from "./delivery.gami.js";
import { BrevoGateway } from "./email.brevo.js";
import { GmailGateway } from "./email.gmail.js";
import { MockDeliveryGateway, MockEmailGateway, MockPaymentGateway } from "./mocks.js";
import { StripePaymentGateway } from "./payment.stripe.js";
import { GatewayError, providerUrl, requestProvider, retryInteractive, withDeadline } from "./transport.js";
import { normalizeNinetyNineEvent, normalizeStripeEvent } from "./webhook.formats.js";

function fakeProvider(reply: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  return vi.fn<typeof fetch>(async (input, init = {}) => {
    if (!(input instanceof URL)) throw new Error("URL expected from adapter");
    return reply(input, init);
  });
}

const signal = () => new AbortController().signal;
const json = (value: unknown, init?: ResponseInit) => Response.json(value, init);
const authorization = (init: RequestInit) => new Headers(init.headers).get("authorization");
const key = (init: RequestInit) => new Headers(init.headers).get("idempotency-key");
const amountCents = 11990;
const orderId = "9a90767a-8aa5-459a-9dc7-faeba0d9e6f9";
const checkout = { orderId, orderNumber: "ORL-TESTE", amountCents, customer: { email: "buyer@example.test", name: "Cliente Fictício" } };
const destination = {
  postalCode: "01001-000", street: "Rua de Teste", number: "10", city: "São Paulo", state: "SP",
  district: "Centro", country: "BR", recipient: "Pessoa Fictícia", phone: "+55 (11) 99999-9999",
};
const dispatch = { orderId, destination, maxQuoteCents: 2000, attempt: 1, packageWeight: "1kg" as const };

describe("Contratos de pagamento", () => {
  it("cria sessão Stripe com referência e chave estáveis, expira checkout e concilia estorno pendente", async () => {
    const fetcher = fakeProvider((url, init) => {
      expect(authorization(init)).toBe("Bearer fixture-stripe");
      if (url.pathname === "/v1/checkout/sessions") {
        expect(key(init)).toBe(`checkout:${orderId}`);
        expect(Object.fromEntries(init.body as URLSearchParams)).toMatchObject({
          client_reference_id: orderId, "metadata[orla_order_id]": orderId,
          "line_items[0][price_data][unit_amount]": String(amountCents), "line_items[0][price_data][currency]": "brl",
        });
        return json({ id: "cs_test_checkout", url: "https://checkout.stripe.com/c/pay/cs_test_checkout" });
      }
      if (url.pathname.endsWith("/expire")) {
        expect(key(init)).toBe("cancel-operation");
        return json({ status: "expired" });
      }
      if (url.pathname === "/v1/refunds") {
        expect(key(init)).toBe("refund-operation");
        expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ payment_intent: "pi_fixture", amount: String(amountCents) });
        return json({ id: "re_fixture", status: "pending" });
      }
      if (url.pathname === "/v1/refunds/re_fixture") return json({ id: "re_fixture", status: "succeeded" });
      return json({ payment_intent: "pi_fixture", currency: "brl", amount_total: amountCents, payment_status: "paid" });
    });
    const gateway = new StripePaymentGateway({
      apiKey: "fixture-stripe", successUrl: "https://shop.example.test/success", cancelUrl: "https://shop.example.test/cancel", fetcher,
    });
    const { externalId } = await gateway.createCheckout({ ...checkout, signal: signal() });
    expect(externalId).toBe("cs_test_checkout");
    await gateway.cancelCheckout({ externalId, idempotencyKey: "cancel-operation", signal: signal() });
    await gateway.refund({ externalId, amountCents, idempotencyKey: "refund-operation", signal: signal() });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it("bloqueia um estorno se o valor do provedor divergir do pedido", async () => {
    const fetcher = fakeProvider(() => json({ payment_intent: "pi_fixture", currency: "brl", amount_total: 10, payment_status: "paid" }));
    const gateway = new StripePaymentGateway({ apiKey: "fixture", successUrl: "", cancelUrl: "", fetcher });
    await expect(gateway.refund({ externalId: "cs_test_checkout", amountCents, idempotencyKey: "refund", signal: signal() }))
      .rejects.toMatchObject({ code: "BAD_RESPONSE" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("Contrato de e-mail", () => {
  it("renova OAuth do Gmail, envia MIME base64url e preserva Message-ID", async () => {
    let oauth = 0;
    const messageId = randomUUID();
    const fetcher = fakeProvider((url, init) => {
      if (url.pathname === "/token") {
        expect(url.hostname).toBe("oauth2.googleapis.com");
        expect(Object.fromEntries(init.body as URLSearchParams)).toMatchObject({
          grant_type: "refresh_token", client_id: "fixture-client", client_secret: "fixture-secret", refresh_token: "fixture-refresh",
        });
        return json({ access_token: `fixture-${++oauth}`, expires_in: 3600 });
      }
      expect(url.href).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
      const raw = JSON.parse(init.body as string).raw as string;
      expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
      const mime = Buffer.from(raw, "base64url").toString("utf8");
      expect(mime).toContain(`Message-ID: <${messageId}@example.test>`);
      expect(mime).toContain("To: buyer@example.test");
      expect(mime).toContain("multipart/alternative");
      expect(mime).toContain(Buffer.from("Conteúdo de teste").toString("base64"));
      return authorization(init) === "Bearer fixture-1" ? json({}, { status: 401 }) : json({ id: "fake-message" });
    });
    const gateway = new GmailGateway({
      clientId: "fixture-client", clientSecret: "fixture-secret", refreshToken: "fixture-refresh",
      from: "sender@example.test", fetcher,
    });
    const input = {
      to: "buyer@example.test", subject: "Confirmação", text: "Conteúdo de teste", html: "<p>Teste</p>", messageId, signal: signal(),
    };
    await gateway.send(input);
    await gateway.send(input);
    expect(oauth).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(5);
    await expect(gateway.send({ ...input, subject: "inválido\r\nBcc: other@example.test" })).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });
});

describe("Contrato da Brevo", () => {
  const input = { to: "dono@example.test", subject: "Código", text: "Seu código: 123456", messageId: "7a1d2f0e-1111-4222-8333-444455556666" };
  const config = { apiKey: "xkeysib-fixture", from: "loja@example.test", fromName: "Orla" };

  it("envia o texto com a chave no cabecalho", async () => {
    const fetcher = fakeProvider((url, init) => {
      expect(url.href).toBe("https://api.brevo.com/v3/smtp/email");
      expect(new Headers(init.headers).get("api-key")).toBe("xkeysib-fixture");
      expect(JSON.parse(init.body as string)).toEqual({
        sender: { email: "loja@example.test", name: "Orla" }, to: [{ email: "dono@example.test" }],
        subject: "Código", textContent: "Seu código: 123456",
      });
      return json({ messageId: "<1@relay.example.test>" }, { status: 201 });
    });
    await new BrevoGateway({ ...config, fetcher }).send({ ...input, signal: signal() });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([[401, "REJECTED"], [429, "TEMPORARY"], [503, "TEMPORARY"]] as const)("trata a resposta %i como %s", async (status, code) => {
    const gateway = new BrevoGateway({ ...config, fetcher: fakeProvider(() => json({ code: "x" }, { status })) });
    await expect(gateway.send({ ...input, signal: signal() })).rejects.toMatchObject({ code });
  });

  it("sem chave ou com assunto quebrado nao chama o servico", async () => {
    const fetcher = fakeProvider(() => json({ messageId: "x" }));
    await expect(new BrevoGateway({ ...config, apiKey: "", fetcher }).send({ ...input, signal: signal() })).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    await expect(new BrevoGateway({ ...config, fetcher }).send({ ...input, subject: "a\r\nBcc: b", signal: signal() })).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("Contratos de entrega", () => {
  const config = { clientId: "fixture-client", clientSecret: "fixture-secret", pickup: JSON.stringify({ ...destination, name: "Loja Fictícia" }) };

  it("cota e solicita a 99Entrega com valores em centavos e solicitação estável", async () => {
    const fetcher = fakeProvider((url, init) => {
      const body = JSON.parse(init.body as string);
      if (url.pathname === "/oauth/v1/token") {
        expect(body).toMatchObject({ grant_type: "client_credentials", scope: "entrega.order" });
        return json({ errno: 0, data: { access_token: "fixture-99", expires_in: 3600 } });
      }
      expect(authorization(init)).toBe("Bearer fixture-99");
      expect(body.external_order_id).toBe(orderId);
      expect(body.dropoff_info.structured_address).toMatchObject({ neighborhood: "Centro", cep: "01001-000" });
      if (url.pathname.endsWith("/estimate")) {
        expect(body.dropoff_info).not.toHaveProperty("phone");
        return json({ errno: 0, data: { id: "estimate-99", fee: 1990, currency: "BRL" } });
      }
      expect(body).toMatchObject({
        estimate_id: "estimate-99", dropoff_info: { phone: "11999999999" },
        package_info: { package_type: "electronics", package_weight: "1kg" }, return_type: 1,
      });
      return json({ errno: 0, data: { order_id: "80001234567890", external_order_id: orderId } });
    });
    const gateway = new NinetyNineDeliveryGateway({ ...config, fetcher });
    await expect(gateway.quote({ orderId, destination, signal: signal() })).resolves.toEqual({ quoteCents: 1990 });
    await expect(gateway.request({ ...dispatch, signal: signal() })).resolves.toEqual({ externalId: "80001234567890" });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it("reconcilia a entrega já criada após timeout pelo ID do pedido", async () => {
    const fetcher = fakeProvider((url) => {
      if (url.pathname === "/oauth/v1/token") return json({ errno: 0, data: { access_token: "fixture", expires_in: 3600 } });
      expect(url.pathname).toBe("/entrega/v1/order/detail");
      expect(url.searchParams.get("external_order_id")).toBe(orderId);
      return json({ errno: 0, data: { order_id: "existing-99", external_order_id: orderId } });
    });
    const gateway = new NinetyNineDeliveryGateway({ ...config, fetcher });
    await expect(gateway.request({ ...dispatch, attempt: 2, signal: signal() })).resolves.toEqual({ externalId: "existing-99" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("bloqueia uma entrega quando a cotação nova excede o valor aceito", async () => {
    const fetcher = fakeProvider((url) => url.pathname.endsWith("/token")
      ? json({ errno: 0, data: { access_token: "fixture", expires_in: 3600 } })
      : json({ errno: 0, data: { id: "estimate", fee: 2500, currency: "BRL" } }));
    const gateway = new NinetyNineDeliveryGateway({ ...config, fetcher });
    await expect(gateway.request({ ...dispatch, signal: signal() })).rejects.toMatchObject({ code: "QUOTE_CHANGED" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(new GamiDeliveryGateway().quote()).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
  });

  it("consulta a 99Entrega para distinguir entrega concluída de devolução ao remetente", async () => {
    let returnResult = 1;
    const fetcher = fakeProvider((url) => {
      if (url.pathname.endsWith("/token")) return json({ errno: 0, data: { access_token: "fixture", expires_in: 3600 } });
      expect(url.pathname).toBe("/entrega/v1/order/detail");
      const id = url.searchParams.get("order_id");
      return json({ errno: 0, data: id === "old-99"
        ? { order_id: id, new_order_id: "new-99", external_order_id: orderId, status: "canceled" }
        : { order_id: "new-99", external_order_id: orderId, status: "completed", return_res: returnResult } });
    });
    const gateway = new NinetyNineDeliveryGateway({ ...config, fetcher });
    await expect(gateway.webhookSnapshot({ externalId: "old-99", signal: signal() })).resolves.toMatchObject({
      externalId: "new-99", orderId, status: "FAILED",
    });
    returnResult = 0;
    await expect(gateway.webhookSnapshot({ externalId: "new-99", signal: signal() })).resolves.toMatchObject({ status: "DELIVERED" });
  });
});

describe("Isolamento dos mocks e transporte", () => {
  it("devolve referências estáveis nos mocks e veta chamadas simuladas em produção", async () => {
    const payment = new MockPaymentGateway("http://localhost:3333");
    const delivery = new MockDeliveryGateway("http://localhost:3333");
    const message = { to: "buyer@example.test", subject: "Teste", text: "Conteúdo", messageId: randomUUID(), signal: signal() };
    const receive = vi.fn();
    const email = new MockEmailGateway("mock", false, receive);
    await expect(payment.createCheckout({ ...checkout, signal: signal() })).resolves.toMatchObject({ externalId: `pay_mock_${orderId}` });
    await expect(delivery.request({ orderId, destination, signal: signal() })).resolves.toMatchObject({ externalId: `delivery_mock_${orderId}` });
    await email.send(message);
    expect(receive).toHaveBeenCalledExactlyOnceWith(message);
    await expect(new MockEmailGateway("mock", true).send(message)).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    await expect(new MockPaymentGateway("http://localhost", true).refund()).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
    await expect(new MockDeliveryGateway("http://localhost", true).quote()).rejects.toMatchObject({ code: "NOT_CONFIGURED" });
  });

  it("interrompe um adaptador lento e faz no máximo uma nova tentativa interativa", async () => {
    let aborted = false;
    await expect(withDeadline((abort) => new Promise<void>(() => {
      abort.addEventListener("abort", () => { aborted = true; }, { once: true });
    }), 20)).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(aborted).toBe(true);
    const run = vi.fn().mockRejectedValue(new GatewayError("TEMPORARY"));
    await expect(retryInteractive(run, 50)).rejects.toMatchObject({ code: "TEMPORARY" });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("respeita Retry-After e rejeita redirects e respostas extensas", async () => {
    const target = providerUrl("https://integracao.example.test");
    const busy = fakeProvider(() => json({ secret: "fixture" }, { status: 429, headers: { "Retry-After": "15" } }));
    const call = (abort: AbortSignal) => requestProvider(target, { signal: abort }, busy);
    await expect(retryInteractive(call, 100)).rejects.toMatchObject({ code: "TEMPORARY", retryAfterMs: 15000 });
    expect(busy).toHaveBeenCalledTimes(1);
    const redirect = fakeProvider((_url, init) => {
      expect(init.redirect).toBe("manual");
      return Response.redirect("https://outro.example.test");
    });
    await expect(requestProvider(target, { signal: signal() }, redirect)).rejects.toMatchObject({ code: "REJECTED" });
    await expect(requestProvider(target, { signal: signal() }, fakeProvider(() => json({ huge: "z".repeat(280_000) }))))
      .rejects.toMatchObject({ code: "BAD_RESPONSE" });
    expect(() => providerUrl("http://example.test")).toThrow();
  });
});

describe("Formatos de eventos de fornecedores", () => {
  it("reconhece o Checkout Stripe confirmado e ignora finalização ainda sem pagamento", () => {
    const object = {
      id: "cs_test_checkout", client_reference_id: orderId, metadata: { orla_order_id: orderId },
      amount_total: amountCents, currency: "brl", payment_status: "paid",
    };
    const event = { id: "evt_fixture", type: "checkout.session.completed", created: 1720000000, livemode: false, data: { object } };
    expect(normalizeStripeEvent(event)).toMatchObject({ status: "PAID", amountCents, currency: "BRL", orderId, live: false });
    expect(normalizeStripeEvent({ ...event, data: { object: { ...object, payment_status: "unpaid" } } })).toBeNull();
    expect(normalizeStripeEvent({ ...event, type: "charge.updated" })).toBeNull();
  });

  it("extrai eventos da 99Entrega sem confundir a reatribuição com uma entrega finalizada", () => {
    const event = { event_id: "fixture-evt", timestamp: 1720000000 };
    expect(normalizeNinetyNineEvent({
      ...event, event: "DriverCanceled", message: JSON.stringify({ old_order_id: "old", new_order_id: "new", external_order_id: orderId }),
    })).toMatchObject({ status: "REQUESTED", externalId: "old", replacementExternalId: "new", orderId });
    expect(normalizeNinetyNineEvent({
      ...event, event: "OrderCompleted", message: JSON.stringify({ order_id: "new" }),
    })).toMatchObject({ status: "DELIVERED", externalId: "new" });
  });
});
