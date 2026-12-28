import { collectDefaultMetrics, Counter, Histogram, Registry } from "@prometheus-io/client";

export const registry = new Registry();
collectDefaultMetrics({ register: registry, prefix: "orla_" });
const registers = [registry];

export const httpRequests = new Counter({
  name: "orla_http_requests_total", help: "Requisicoes HTTP concluidas.",
  labelNames: ["method", "group", "status_class"] as const, registers,
});

export const httpDuration = new Histogram({
  name: "orla_http_request_duration_seconds", help: "Duracao de requisicoes HTTP.",
  labelNames: ["group"] as const, buckets: [0.005, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10], registers,
});

export const webhookReceived = new Counter({
  name: "orla_webhook_received_total", help: "Resultado da validacao e da deduplicacao de webhooks.",
  labelNames: ["channel", "outcome"] as const, registers,
});

export const queueAttempts = new Counter({
  name: "orla_queue_attempts_total", help: "Resultados de tentativas registradas pelos workers.",
  labelNames: ["queue", "outcome"] as const, registers,
});

export const checkoutRequests = new Counter({
  name: "orla_provider_requests_total", help: "Resultados de checkout e cotacao no fluxo de pedidos.",
  labelNames: ["operation", "outcome"] as const, registers,
});

export const businessIncidents = new Counter({
  name: "orla_business_incidents_total", help: "Eventos adversos confirmados no fluxo de pedidos.",
  labelNames: ["kind"] as const, registers,
});

const failedQueues = ["AUTH_EMAIL", "DELIVERY_DISPATCH", "WEBHOOK_PAYMENT", "WEBHOOK_DELIVERY"];
for (const queue of failedQueues) queueAttempts.inc({ queue, outcome: "FAILED" }, 0);
for (const channel of ["PAYMENT", "DELIVERY"]) {
  for (const outcome of ["invalid_signature", "conflict"]) webhookReceived.inc({ channel, outcome }, 0);
}
for (const operation of ["quote", "checkout"]) checkoutRequests.inc({ operation, outcome: "error" }, 0);
for (const kind of ["payment_declined", "late_payment", "delivery_failed"]) businessIncidents.inc({ kind }, 0);

const workerDuration = new Histogram({
  name: "orla_worker_cycle_duration_seconds", help: "Duracao de cada ciclo do worker.",
  labelNames: ["worker", "outcome"] as const, buckets: [0.05, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120], registers,
});

export async function observeWorker(worker: "orders" | "integrations" | "webhooks", run: () => Promise<void>) {
  const end = workerDuration.startTimer({ worker });
  try {
    await run();
    end({ outcome: "ok" });
  } catch (error) {
    end({ outcome: "error" });
    throw error;
  }
}
