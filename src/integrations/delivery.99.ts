import { z } from "zod";
import type { DeliveryAddress, DeliveryDispatchInput, DeliveryGateway, DeliveryQuoteInput } from "./contracts.js";
import { delivery99ApiOrigin } from "./provider-settings.js";
import { GatewayError, providerResult, providerUrl, requestProvider } from "./transport.js";

const addressSchema = z.object({
  street: z.string().min(1), number: z.string().min(1), complement: z.string().optional(),
  district: z.string().min(1), city: z.string().min(1), state: z.string().regex(/^[A-Z]{2}$/),
  country: z.enum(["BR", "BRASIL"]).optional(), postalCode: z.string().regex(/^\d{5}-?\d{3}$/),
});
const pickupSchema = addressSchema.extend({
  name: z.string().trim().min(2),
  phone: z.string().refine((value) => normalizePhone(value) !== undefined),
});
const quoteSchema = z.object({ id: z.string().min(1).max(180), fee: z.number().int().nonnegative().max(2_147_483_647), currency: z.literal("BRL") });

function normalizePhone(value: string | undefined) {
  const digits = value?.replace(/[\s()+-]/g, "");
  const phone = digits && digits.length > 11 && digits.startsWith("55") ? digits.slice(2) : digits;
  return phone && /^[1-9]\d{9,10}$/.test(phone) ? phone : undefined;
}

function phoneNumber(value: string | undefined) {
  const phone = normalizePhone(value);
  if (!phone) throw new GatewayError("REJECTED");
  return phone;
}

export function parseDelivery99Pickup(value: string) {
  return pickupSchema.parse(JSON.parse(value));
}

function structuredAddress(value: DeliveryAddress) {
  const result = addressSchema.safeParse(value);
  if (!result.success) throw new GatewayError("REJECTED");
  const address = result.data;
  return {
    street: address.street, number: address.number, complement: address.complement,
    neighborhood: address.district, city: address.city, state: address.state, country: "BRASIL", cep: address.postalCode,
  };
}

export class NinetyNineDeliveryGateway implements DeliveryGateway {
  readonly name = "99";
  private token?: { value: string; expiresAt: number };

  constructor(private config: {
    clientId: string; clientSecret: string; pickup: string; apiUrl?: string;
    vehicleType?: "entrega_moto" | "entrega_car"; allowLocalHttp?: boolean; fetcher?: typeof fetch;
  }) {}

  private url(path: string) {
    return new URL(path, providerUrl(this.config.apiUrl || delivery99ApiOrigin, this.config.allowLocalHttp));
  }

  private async oauth(signal: AbortSignal) {
    if (this.token && this.token.expiresAt > Date.now() + 20_000) return this.token.value;
    if (!this.config.clientId || !this.config.clientSecret) throw new GatewayError("NOT_CONFIGURED");
    const value = await requestProvider(this.url("/oauth/v1/token"), {
      method: "POST", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: this.config.clientId, client_secret: this.config.clientSecret, grant_type: "client_credentials", scope: "entrega.order",
      }),
    }, this.config.fetcher);
    const { access_token, expires_in } = this.unwrap(value, z.object({
      access_token: z.string().min(1).max(8192), expires_in: z.number().int().positive(),
    }));
    this.token = { value: access_token, expiresAt: Date.now() + expires_in * 1000 };
    return access_token;
  }

  private unwrap<T>(value: unknown, schema: z.ZodType<T>) {
    const header = providerResult(z.object({ errno: z.number().int(), data: z.unknown().optional() }), value);
    if (header.errno !== 0) throw new GatewayError("REJECTED");
    return providerResult(schema, header.data);
  }

  private async call(path: string, body: object | undefined, signal: AbortSignal) {
    const submit = async () => requestProvider(this.url(path), {
      method: body ? "POST" : "GET", signal, body: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: `Bearer ${await this.oauth(signal)}`, "Content-Type": "application/json" },
    }, this.config.fetcher);
    try { return await submit(); }
    catch (error) {
      if (!(error instanceof GatewayError) || error.httpStatus !== 401 || signal.aborted) throw error;
      this.token = undefined;
      return submit();
    }
  }

  private pickup() {
    try { return parseDelivery99Pickup(this.config.pickup); }
    catch { throw new GatewayError("NOT_CONFIGURED"); }
  }

  private serviceRequest(input: DeliveryQuoteInput) {
    const pickup = this.pickup();
    return {
      vehicle_type: this.config.vehicleType ?? "entrega_moto", external_order_id: input.orderId,
      pickup_info: { structured_address: structuredAddress(pickup) },
      dropoff_info: { structured_address: structuredAddress(input.destination) },
      return_type: 1,
    };
  }

  async quote(input: DeliveryQuoteInput) {
    const estimate = this.unwrap(await this.call("/entrega/v1/order/estimate", this.serviceRequest(input), input.signal), quoteSchema);
    return { quoteCents: estimate.fee };
  }

  private async findDispatch(input: DeliveryDispatchInput) {
    const query = new URLSearchParams({ external_order_id: input.orderId });
    const result = await this.call(`/entrega/v1/order/detail?${query}`, undefined, input.signal);
    const { errno } = providerResult(z.object({ errno: z.number().int() }), result);
    if (errno === 6201) return null;
    const existing = this.unwrap(result, z.object({
      order_id: z.string().min(1).max(180), external_order_id: z.string().optional(),
    }));
    if (existing.external_order_id && existing.external_order_id !== input.orderId) throw new GatewayError("BAD_RESPONSE");
    return { externalId: existing.order_id };
  }

  async webhookSnapshot(input: { externalId: string; orderId?: string; signal: AbortSignal }) {
    const schema = z.object({
      order_id: z.string().min(1).max(180), new_order_id: z.string().max(180).optional(),
      external_order_id: z.uuid(), status: z.enum(["finding", "waiting", "delivering", "completed", "canceled", "closed"]),
      return_res: z.number().int().min(0).max(2).optional(),
    });
    const query: Record<string, string> = input.orderId ? { external_order_id: input.orderId } : { order_id: input.externalId };
    const detail = async (params: Record<string, string>) => {
      const result = await this.call(`/entrega/v1/order/detail?${new URLSearchParams(params)}`, undefined, input.signal);
      const { errno } = providerResult(z.object({ errno: z.number().int() }), result);
      if (errno === 6201) throw new GatewayError("TEMPORARY");
      return this.unwrap(result, schema);
    };
    const first = await detail(query);
    const latest = first.new_order_id && first.new_order_id !== first.order_id
      ? await detail({ order_id: first.new_order_id }) : first;
    if (latest.external_order_id !== first.external_order_id
      || (input.orderId && latest.external_order_id !== input.orderId)) throw new GatewayError("BAD_RESPONSE");
    if (latest.status === "completed" && latest.return_res === undefined) throw new GatewayError("TEMPORARY");
    const status = {
      finding: "REQUESTED", waiting: "ACCEPTED", delivering: "IN_TRANSIT", canceled: "CANCELLED", closed: "FAILED",
      completed: latest.return_res === 0 ? "DELIVERED" : "FAILED",
    } as const;
    return { externalId: latest.order_id, orderId: latest.external_order_id, status: status[latest.status] };
  }

  async request(input: DeliveryDispatchInput) {
    if (!input.packageWeight || !input.destination.recipient?.trim()) throw new GatewayError("REJECTED");
    const recipientPhone = phoneNumber(input.destination.phone);
    const sender = this.pickup();
    if (input.attempt > 1) {
      const existing = await this.findDispatch(input);
      if (existing) return existing;
    }
    const body = this.serviceRequest(input);
    const estimate = this.unwrap(await this.call("/entrega/v1/order/estimate", body, input.signal), quoteSchema);
    if (estimate.fee > input.maxQuoteCents) throw new GatewayError("QUOTE_CHANGED");
    const result = await this.call("/entrega/v1/order/create", {
      ...body,
      pickup_info: { ...body.pickup_info, name: sender.name, phone: phoneNumber(sender.phone), note: "" },
      dropoff_info: { ...body.dropoff_info, name: input.destination.recipient, phone: recipientPhone, note: "" },
      package_info: { package_type: "electronics", package_weight: input.packageWeight },
      estimate_id: estimate.id, need_pickup_code: true, need_dropoff_code: true,
    }, input.signal);
    const { errno } = providerResult(z.object({ errno: z.number().int() }), result);
    if (errno === 6102 || errno === 6105) {
      const existing = await this.findDispatch(input);
      if (existing) return existing;
      throw new GatewayError("TEMPORARY");
    }
    if (errno === 3009 || errno === 4002) throw new GatewayError("TEMPORARY");
    const created = this.unwrap(result, z.object({
      order_id: z.string().min(1).max(180), external_order_id: z.string().min(1).max(255),
    }));
    if (created.external_order_id !== input.orderId) throw new GatewayError("BAD_RESPONSE");
    return { externalId: created.order_id };
  }
}
