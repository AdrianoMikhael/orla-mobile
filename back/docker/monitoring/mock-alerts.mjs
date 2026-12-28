import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const alerts = new Set([
  "OrlaApiUnavailable", "OrlaHighApiErrors", "OrlaApiSlow", "OrlaNodeMemoryHigh", "OrlaPostgresUnavailable",
  "OrlaPostgresConnectionsHigh", "OrlaRedisUnavailable", "OrlaQueueDelayed", "OrlaQueueFailures",
  "OrlaPaymentNeedsReview", "OrlaCheckoutOrQuoteFailures", "OrlaDeliveryFailed", "OrlaWebhookConflict",
  "OrlaWebhookInvalidSignatures", "OrlaLowStock", "OrlaExpiredReservations",
]);

export function createMockReceiver(onAlert = (record) => console.info(JSON.stringify(record))) {
  return createServer({ requestTimeout: 5_000, headersTimeout: 5_000 }, async (request, response) => {
    if (request.url !== "/alerts" || request.method !== "POST") return response.writeHead(404).end();
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 128_000) return response.writeHead(413).end();
        chunks.push(chunk);
      }
      const batch = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (!Array.isArray(batch.alerts) || batch.alerts.length > 30) return response.writeHead(400).end();
      for (const item of batch.alerts) {
        const name = item?.labels?.alertname;
        const severity = item?.labels?.severity;
        const status = item?.status;
        if (alerts.has(name) && ["warning", "critical"].includes(severity) && ["firing", "resolved"].includes(status)) {
          onAlert({ event: "mock_alert", name, severity, status });
        }
      }
      response.writeHead(204).end();
    } catch {
      response.writeHead(400).end();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createMockReceiver().listen(8080, "0.0.0.0");
}
