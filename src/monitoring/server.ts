import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { registry } from "./metrics.js";
import { refreshSnapshot } from "./snapshot.js";

export function createMetricsServer(token: string, refresh: () => Promise<void> = refreshSnapshot) {
  if (!/^[a-f0-9]{64}$/i.test(token)) throw new Error("O token de metricas precisa ter 32 bytes em hexadecimal.");
  const expected = Buffer.from(`Bearer ${token}`);
  return createServer({ requestTimeout: 5_000, headersTimeout: 5_000 }, async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.method !== "GET" || request.url !== "/metrics") return response.writeHead(404).end();
    const provided = Buffer.from(request.headers.authorization ?? "");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      response.setHeader("WWW-Authenticate", "Bearer");
      return response.writeHead(401).end();
    }
    try {
      await refresh();
      const samples = await registry.metrics();
      response.writeHead(200, { "Content-Type": registry.contentType }).end(samples);
    } catch {
      response.writeHead(503).end();
    }
  });
}

export async function startMetricsServer(port: number, tokenFile: string, host: string) {
  let token: string;
  try {
    token = readFileSync(tokenFile, "utf8").trim();
  } catch {
    throw new Error("Arquivo do token de metricas indisponivel.");
  }
  const server = createMetricsServer(token);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
}
