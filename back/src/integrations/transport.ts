import { setTimeout as delay } from "node:timers/promises";
import type { ZodType } from "zod";

export type GatewayFailure = "TIMEOUT" | "TEMPORARY" | "REJECTED" | "BAD_RESPONSE" | "NOT_CONFIGURED" | "QUOTE_CHANGED";

export class GatewayError extends Error {
  constructor(readonly code: GatewayFailure, readonly retryAfterMs = 0, readonly httpStatus?: number) {
    super(code);
  }

  get retryable() {
    return this.code === "TEMPORARY" || this.code === "TIMEOUT";
  }
}

export function providerUrl(value: string, allowLocalHttp = false) {
  let url: URL;
  try { url = new URL(value); } catch { throw new GatewayError("NOT_CONFIGURED"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(allowLocalHttp && loopback && url.protocol === "http:"))
    || url.username || url.password || url.hash || url.search) throw new GatewayError("NOT_CONFIGURED");
  return url;
}

export function providerResult<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new GatewayError("BAD_RESPONSE");
  return parsed.data;
}

function retryAfter(value: string | null) {
  if (value === null) return 0;
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, Math.min(ms, 3_600_000)) : 0;
}

async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new GatewayError("BAD_RESPONSE");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 256 * 1024) {
        void reader.cancel().catch(() => {});
        throw new GatewayError("BAD_RESPONSE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new GatewayError("BAD_RESPONSE"); }
}

export async function requestProvider(url: URL, init: RequestInit & { signal: AbortSignal }, fetcher = fetch) {
  try {
    init.signal.throwIfAborted();
    const response = await fetcher(url, { ...init, redirect: "manual" });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      const temporary = response.status === 408 || response.status === 429 || response.status >= 500;
      throw new GatewayError(temporary ? "TEMPORARY" : "REJECTED", retryAfter(response.headers.get("retry-after")), response.status);
    }
    return await readJson(response);
  } catch (error) {
    if (init.signal.aborted) throw new GatewayError("TIMEOUT");
    if (error instanceof GatewayError) throw error;
    throw new GatewayError("TEMPORARY");
  }
}

export async function withDeadline<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new GatewayError("TIMEOUT"));
          controller.abort();
        }, timeoutMs);
      }),
      run(controller.signal),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function retryInteractive<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number) {
  try {
    return await withDeadline(run, timeoutMs);
  } catch (error) {
    if (!(error instanceof GatewayError) || !error.retryable || error.retryAfterMs > 1_000) throw error;
    await delay(Math.max(100, error.retryAfterMs));
    return withDeadline(run, timeoutMs);
  }
}

export function nextAttempt(attempts: number, error: unknown) {
  const backoffMs = Math.min(3_600_000, 15_000 * 2 ** Math.min(8, Math.max(0, attempts - 1)));
  return new Date(Date.now() + Math.max(backoffMs, error instanceof GatewayError ? error.retryAfterMs : 0));
}
