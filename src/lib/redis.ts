import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import { createClient } from "redis";
import { env } from "../config/env.js";
import { AppError } from "../middlewares/errors.js";
import { logger } from "./logger.js";

const namespace = `orla:${env.NODE_ENV === "production" ? env.ORLA_ENVIRONMENT : env.NODE_ENV}:`;
const redis = env.REDIS_URL ? makeClient(env.REDIS_URL, env.REDIS_CA_FILE) : undefined;

function makeClient(url: string, caFile: string) {
  let ca: Buffer | undefined;
  try {
    ca = caFile ? readFileSync(caFile) : undefined;
  } catch {
    throw new Error("Certificado REDIS_CA_FILE indisponivel.");
  }
  const socket = { connectTimeout: 2_000, reconnectStrategy: (attempt: number) => Math.min(200 * (attempt + 1), 3_000) };
  const address = new URL(url);
  const client = createClient({
    url, disableOfflineQueue: true, disableClientInfo: true,
    socket: address.protocol === "rediss:" ? { ...socket, tls: true, ca, servername: address.hostname } : socket,
  });
  client.on("error", () => logger.warn("Conexao Redis indisponivel"));
  return client;
}

export async function connectRedis() {
  if (!redis || redis.isOpen) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      redis.connect(),
      new Promise<never>((_, reject) => { timer = setTimeout(reject, 8_000); }),
    ]);
    await pingRedis();
  } catch {
    closeRedis();
    throw new Error("Redis indisponivel. Revise conectividade e credenciais.");
  } finally {
    clearTimeout(timer);
  }
}

export function closeRedis() {
  if (redis?.isOpen) redis.destroy();
}

export async function pingRedis() {
  if (redis) await redis.withAbortSignal(AbortSignal.timeout(2_000)).ping();
}

export function rateLimitStore(scope: string) {
  if (!redis) return undefined;
  const store = new RedisStore({
    prefix: `${namespace}rate:${scope}:`,
    async sendCommand(...args) {
      try {
        return await redis.sendCommand<RedisReply>(args, { abortSignal: AbortSignal.timeout(2_000) });
      } catch {
        throw new AppError(503, "RATE_LIMIT_UNAVAILABLE", "Controle de requisicoes temporariamente indisponivel.");
      }
    },
  });
  // The store retries script loading on demand after a lost connection.
  void Promise.all([store.incrementScriptSha, store.getScriptSha]).catch(() => {});
  return store;
}

const release = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";

export async function runWithWorkerLease(scope: string, run: () => Promise<void>) {
  if (!redis) return run();
  const key = `${namespace}worker:${scope}`;
  const lease = randomUUID();
  const acquired = await redis.withAbortSignal(AbortSignal.timeout(2_000)).set(key, lease, { NX: true, PX: 120_000 });
  if (!acquired) return;
  try {
    await run();
  } finally {
    await redis.withAbortSignal(AbortSignal.timeout(2_000)).eval(release, { keys: [key], arguments: [lease] });
  }
}
