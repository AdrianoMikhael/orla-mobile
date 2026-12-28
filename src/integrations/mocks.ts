import type { CheckoutInput, DeliveryGateway, DeliveryQuoteInput, EmailGateway, PaymentGateway } from "./contracts.js";
import { GatewayError } from "./transport.js";

function allowMock(production: boolean) {
  if (production) throw new GatewayError("NOT_CONFIGURED");
}

export class MockPaymentGateway implements PaymentGateway {
  readonly name = "mock";
  constructor(private baseUrl: string, private production = false) {}

  async createCheckout(input: CheckoutInput) {
    allowMock(this.production);
    const externalId = `pay_mock_${input.orderId}`;
    return { externalId, checkoutUrl: new URL(`/api/v1/integrations/mock-payments/${externalId}`, this.baseUrl).href };
  }
  async cancelCheckout() { allowMock(this.production); }
  async refund() { allowMock(this.production); }
}

export class MockDeliveryGateway implements DeliveryGateway {
  readonly name = "mock";
  constructor(private baseUrl: string, private production = false) {}
  async quote() { allowMock(this.production); return { quoteCents: 1_990 }; }
  async request(input: DeliveryQuoteInput) {
    allowMock(this.production);
    return {
      externalId: `delivery_mock_${input.orderId}`,
      trackingUrl: new URL(`/api/v1/integrations/mock-deliveries/${input.orderId}`, this.baseUrl).href,
    };
  }
}

export class MockEmailGateway implements EmailGateway {
  constructor(
    readonly name: "mock" | "console",
    private production = false,
    private preview?: (message: Parameters<EmailGateway["send"]>[0]) => void,
  ) {}

  async send(input: Parameters<EmailGateway["send"]>[0]) {
    allowMock(this.production);
    this.preview?.(input);
  }
}
