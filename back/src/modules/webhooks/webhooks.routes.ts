import { Router, raw, type Request, type Response } from "express";
import { ZodError } from "zod";
import { env } from "../../config/env.js";
import { delivery99EventSchema, mockEventSchema, normalizeNinetyNineEvent, normalizeStripeEvent } from "../../integrations/webhook.formats.js";
import { AppError } from "../../middlewares/errors.js";
import { logger } from "../../lib/logger.js";
import { webhookReceived } from "../../monitoring/metrics.js";
import { deliveryPayloadSchema, enqueueWebhook, paymentPayloadSchema } from "./webhook.events.js";
import { verifyMockSignature, verifyNinetyNineSignature, verifyStripeSignature, withinWindow } from "./webhook.signatures.js";

export const webhooksRouter = Router();
webhooksRouter.use(raw({ type: "application/json", limit: "64kb", inflate: false }));

function readJson(body: Buffer): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); }
  catch { throw new AppError(400, "INVALID_JSON", "Corpo do webhook deve conter JSON valido."); }
}

function readDelivery99(value: unknown) {
  try { return normalizeNinetyNineEvent(value); }
  catch { throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "Evento de entrega invalido."); }
}

function readStripe(value: unknown) {
  try { return normalizeStripeEvent(value); }
  catch { throw new AppError(400, "INVALID_WEBHOOK_PAYLOAD", "Evento de pagamento invalido."); }
}

async function accept(channel: "PAYMENT" | "DELIVERY", request: Request, response: Response) {
  const provider = String(request.params.provider);
  const configured = channel === "PAYMENT" ? env.PAYMENT_PROVIDER : env.DELIVERY_PROVIDER;
  const secret = channel === "PAYMENT" ? env.PAYMENT_WEBHOOK_SECRET : env.DELIVERY_WEBHOOK_SECRET;
  const mockAllowed = provider === "mock" && env.allowMocks;
  const realSupported = (channel === "PAYMENT" && provider === "stripe") || (channel === "DELIVERY" && provider === "99");
  if (provider !== configured || (!mockAllowed && !realSupported) || !secret.trim()) {
    throw new AppError(404, "WEBHOOK_NOT_CONFIGURED", "Webhook deste provedor ainda nao esta habilitado.");
  }
  if (!Buffer.isBuffer(request.body)) throw new AppError(415, "WEBHOOK_CONTENT_TYPE", "Envie application/json sem compactacao.");
  const body = request.body;
  const now = Math.floor(Date.now() / 1000);
  const tolerance = env.WEBHOOK_SIGNATURE_TOLERANCE_SECONDS;
  const timestamp = request.get("x-webhook-timestamp");
  const signature = request.get("x-webhook-signature");
  const verified = provider === "mock"
    ? verifyMockSignature({ body, signature, timestamp, secret, now, tolerance })
    : provider === "stripe"
      ? verifyStripeSignature({ body, header: request.get("stripe-signature"), secret, now, tolerance })
      : verifyNinetyNineSignature({ body, signature, secret, encoding: env.DELIVERY_99_WEBHOOK_ENCODING });
  if (!verified) throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Assinatura ou timestamp invalido.");

  const value = readJson(body);
  let receipt: Awaited<ReturnType<typeof enqueueWebhook>> | undefined;
  if (provider === "stripe") {
    const event = readStripe(value);
    if (event) {
      if (event.live !== env.PAYMENT_WEBHOOK_LIVE_MODE) throw new AppError(400, "WEBHOOK_MODE_MISMATCH", "Ambiente do evento diferente do configurado.");
      if (event.occurredAt <= 0 || event.occurredAt > now + tolerance) throw new AppError(400, "INVALID_EVENT_TIME", "Hora do evento invalida.");
      receipt = await enqueueWebhook({
        channel, provider, eventId: event.id, type: event.type, occurredAt: event.occurredAt,
        payload: paymentPayloadSchema.parse(event),
      });
    }
  } else if (provider === "99") {
    const { timestamp: occurredAt } = delivery99EventSchema.parse(value);
    if (!withinWindow(occurredAt, now, env.DELIVERY_99_WEBHOOK_MAX_AGE_SECONDS, tolerance)) {
      throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Assinatura ou timestamp invalido.");
    }
    const event = readDelivery99(value);
    if (event) receipt = await enqueueWebhook({
      channel, provider, eventId: event.id, type: event.type, occurredAt, payload: deliveryPayloadSchema.parse(event),
    });
  } else {
    const event = mockEventSchema.parse(value);
    const occurredAt = event.occurredAt ?? Number(timestamp);
    if (occurredAt > now + tolerance) throw new AppError(400, "INVALID_EVENT_TIME", "Hora do evento invalida.");
    const status = event.data.status.toUpperCase();
    const payload = channel === "PAYMENT"
      ? paymentPayloadSchema.parse({ ...event.data, currency: event.data.currency?.toUpperCase(), status })
      : deliveryPayloadSchema.parse({ ...event.data, status });
    receipt = await enqueueWebhook({ channel, provider, eventId: event.id, type: event.type, occurredAt, payload });
  }
  webhookReceived.inc({ channel, outcome: receipt?.outcome ?? "ignored" });
  if (receipt) logger.info({
    eventId: receipt.id, channel, outcome: receipt.outcome, requestId: response.locals.requestId,
  }, "Recebimento de webhook");
  response.status(204).send();
}

function monitoredWebhook(channel: "PAYMENT" | "DELIVERY") {
  return async (request: Request, response: Response) => {
    try {
      await accept(channel, request, response);
    } catch (error) {
      let outcome = "error";
      if (error instanceof AppError && error.code === "INVALID_WEBHOOK_SIGNATURE") outcome = "invalid_signature";
      else if (error instanceof ZodError || (error instanceof AppError && error.statusCode < 500)) outcome = "rejected";
      webhookReceived.inc({ channel, outcome });
      throw error;
    }
  };
}

webhooksRouter.post("/payments/:provider", monitoredWebhook("PAYMENT"));
webhooksRouter.post("/deliveries/:provider", monitoredWebhook("DELIVERY"));
