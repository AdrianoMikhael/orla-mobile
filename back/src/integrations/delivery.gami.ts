import type { DeliveryGateway } from "./contracts.js";
import { GatewayError } from "./transport.js";

// The partner must supply its contract before these operations can call a network endpoint.
export class GamiDeliveryGateway implements DeliveryGateway {
  readonly name = "gami";
  async quote(): Promise<never> { throw new GatewayError("NOT_CONFIGURED"); }
  async request(): Promise<never> { throw new GatewayError("NOT_CONFIGURED"); }
}
