export type CheckoutInput = {
  orderId: string;
  orderNumber: string;
  amountCents: number;
  customer: { name: string; email: string };
  signal: AbortSignal;
};

export interface PaymentGateway {
  readonly name: string;
  createCheckout(input: CheckoutInput): Promise<{ externalId: string; checkoutUrl: string }>;
  cancelCheckout(input: { externalId: string; idempotencyKey: string; signal: AbortSignal }): Promise<void>;
  refund(input: { externalId: string; amountCents: number; idempotencyKey: string; signal: AbortSignal }): Promise<void>;
}

export type DeliveryAddress = {
  postalCode: string;
  street: string;
  number: string;
  city: string;
  state: string;
  district?: string;
  country?: string;
  complement?: string;
  recipient?: string;
  phone?: string;
};

export type DeliveryQuoteInput = { orderId: string; destination: DeliveryAddress; signal: AbortSignal };
export type DeliveryDispatchInput = DeliveryQuoteInput & {
  maxQuoteCents: number;
  attempt: number;
  packageWeight?: "1kg" | "5kg" | "10kg";
};

export interface DeliveryGateway {
  readonly name: string;
  quote(input: DeliveryQuoteInput): Promise<{ quoteCents: number }>;
  request(input: DeliveryDispatchInput): Promise<{
    externalId: string;
    trackingUrl?: string;
  }>;
}

export type EmailMessage = { to: string; subject: string; text: string; html?: string };

export interface EmailGateway {
  readonly name: string;
  send(input: EmailMessage & { messageId: string; signal: AbortSignal }): Promise<void>;
}
