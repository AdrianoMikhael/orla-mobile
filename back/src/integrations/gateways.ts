import { env } from "../config/env.js";
import { storeDevelopmentMail } from "./dev-mailbox.js";
import type { DeliveryGateway, EmailGateway, PaymentGateway } from "./contracts.js";
import { NinetyNineDeliveryGateway } from "./delivery.99.js";
import { GamiDeliveryGateway } from "./delivery.gami.js";
import { BrevoGateway } from "./email.brevo.js";
import { GmailGateway } from "./email.gmail.js";
import { MockDeliveryGateway, MockEmailGateway, MockPaymentGateway } from "./mocks.js";
import { StripePaymentGateway } from "./payment.stripe.js";
import { GatewayError } from "./transport.js";

const production = !env.allowMocks;
const allowLocalHttp = env.NODE_ENV !== "production";

async function unavailable(): Promise<never> { throw new GatewayError("NOT_CONFIGURED"); }

export const paymentGateway: PaymentGateway =
  env.PAYMENT_PROVIDER === "mock" ? new MockPaymentGateway(env.API_BASE_URL, production) :
  env.PAYMENT_PROVIDER === "stripe" ? new StripePaymentGateway({
    apiKey: env.PAYMENT_API_KEY, apiUrl: env.PAYMENT_API_URL, successUrl: env.PAYMENT_CHECKOUT_SUCCESS_URL,
    cancelUrl: env.PAYMENT_CHECKOUT_CANCEL_URL, allowLocalHttp,
  }) : { name: env.PAYMENT_PROVIDER, createCheckout: unavailable, cancelCheckout: unavailable, refund: unavailable };

export const deliveryGateway: DeliveryGateway =
  env.DELIVERY_PROVIDER === "mock" ? new MockDeliveryGateway(env.API_BASE_URL, production) :
  env.DELIVERY_PROVIDER === "99" ? new NinetyNineDeliveryGateway({
    apiUrl: env.DELIVERY_API_URL, clientId: env.DELIVERY_99_CLIENT_ID, clientSecret: env.DELIVERY_99_CLIENT_SECRET,
    pickup: env.DELIVERY_99_PICKUP_JSON, vehicleType: env.DELIVERY_99_VEHICLE_TYPE, allowLocalHttp,
  }) :
  env.DELIVERY_PROVIDER === "gami" ? new GamiDeliveryGateway() :
  { name: env.DELIVERY_PROVIDER, quote: unavailable, request: unavailable };

export const emailGateway: EmailGateway =
  env.EMAIL_PROVIDER === "brevo" ? new BrevoGateway({ apiKey: env.BREVO_API_KEY, from: env.EMAIL_FROM, fromName: env.EMAIL_FROM_NAME }) :
  env.EMAIL_PROVIDER === "gmail" ? new GmailGateway({
    clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET, refreshToken: env.GMAIL_REFRESH_TOKEN,
    from: env.EMAIL_FROM,
  }) :
  env.EMAIL_PROVIDER === "mock" ? new MockEmailGateway("mock", production) :
  env.EMAIL_PROVIDER === "console" ? new MockEmailGateway("console", production, storeDevelopmentMail)
    : { name: env.EMAIL_PROVIDER, send: unavailable };
