import { Gauge } from "@prometheus-io/client";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { pingRedis } from "../lib/redis.js";
import { registry } from "./metrics.js";

const registers = [registry];
const postgresUp = new Gauge({
  name: "orla_postgres_collection_up", help: "Sucesso da ultima coleta de dados do PostgreSQL.", registers,
});
const collectSeconds = new Gauge({
  name: "orla_postgres_collection_duration_seconds", help: "Duracao da ultima coleta do PostgreSQL.", registers,
});
const postgres = new Gauge({
  name: "orla_postgres_stats", help: "Conexoes, limite de conexoes e tamanho em bytes do banco atual.",
  labelNames: ["measure"] as const, registers,
});
const redisUp = new Gauge({ name: "orla_redis_up", help: "Redis respondeu ao PING.", registers });
const depth = new Gauge({
  name: "orla_queue_items", help: "Itens em estados acionaveis por fila.",
  labelNames: ["queue", "state"] as const, registers,
});
const age = new Gauge({
  name: "orla_queue_oldest_ready_seconds", help: "Idade em segundos da tarefa elegivel mais atrasada em cada fila.",
  labelNames: ["queue"] as const, registers,
});
const lowStock = new Gauge({
  name: "orla_low_stock_variants", help: "Variacoes de produtos ativos no estoque minimo ou abaixo dele.", registers,
});
const orders = new Gauge({
  name: "orla_open_orders", help: "Total de pedidos por etapa em andamento.",
  labelNames: ["state"] as const, registers,
});
const ordersExpired = new Gauge({
  name: "orla_expired_order_reservations", help: "Reservas vencidas que ainda aguardam liberacao.", registers,
});

const queues = ["AUTH_EMAIL", "DELIVERY_DISPATCH", "PAYMENT_ACTION", "WEBHOOK_PAYMENT", "WEBHOOK_DELIVERY"] as const;
const states = ["PENDING_PAYMENT", "PAID", "PACKING", "READY_FOR_DELIVERY", "SHIPPED"] as const;

async function collectPostgres() {
  const started = performance.now();
  try {
    const { stats, backlog, stock, orderCounts } = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '1800ms'`;
      const [stats] = await tx.$queryRaw<{ connections: number; connection_limit: number; size_bytes: number }[]>`
        SELECT numbackends AS connections, current_setting('max_connections')::integer AS connection_limit,
          pg_database_size(current_database())::double precision AS size_bytes
        FROM pg_stat_database WHERE datname = current_database()`;
      const backlog = await tx.$queryRaw<{ queue: string; state: string; count: number; age: number }[]>`
        WITH items AS (
          SELECT kind::text AS queue, status::text AS state,
            CASE WHEN status = 'PROCESSING' THEN "leaseUntil" ELSE "nextAttemptAt" END AS due
          FROM "IntegrationJob" WHERE status IN ('PENDING', 'PROCESSING')
          UNION ALL
          SELECT 'PAYMENT_ACTION', status::text, CASE WHEN status = 'PROCESSING' THEN "leaseUntil" ELSE "nextAttemptAt" END
          FROM "PaymentAction" WHERE status IN ('PENDING', 'PROCESSING', 'NEEDS_REVIEW')
          UNION ALL
          SELECT 'WEBHOOK_' || channel::text, status::text, CASE WHEN status = 'PROCESSING' THEN "leaseUntil" ELSE "nextAttemptAt" END
          FROM "WebhookEvent" WHERE status IN ('PENDING', 'PROCESSING')
        )
        SELECT queue, state, count(*)::double precision AS count,
          greatest(0, extract(epoch FROM ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - min(due))))::double precision AS age
        FROM items GROUP BY queue, state`;
      const [stock] = await tx.$queryRaw<{ count: number }[]>`
        SELECT count(*)::double precision AS count
        FROM "ProductVariant" v JOIN "Product" p ON p.id = v."productId"
        WHERE v.active AND p.active AND p."deletedAt" IS NULL
          AND v."onHandQuantity" - v."reservedQuantity" <= v."minStock"`;
      const orderCounts = await tx.$queryRaw<{ state: string; count: number; expired: number }[]>`
        SELECT status::text AS state, count(*)::double precision AS count,
          (count(*) FILTER (WHERE "expiresAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')))::double precision AS expired
        FROM "Order" WHERE status IN ('PENDING_PAYMENT', 'PAID', 'PACKING', 'READY_FOR_DELIVERY', 'SHIPPED') GROUP BY status`;
      return { stats, backlog, stock, orderCounts };
    }, { maxWait: 750, timeout: 3_500 });

    if (!stats || !stock) throw new Error("Coleta PostgreSQL incompleta.");
    for (const measure of ["connections", "connection_limit", "size_bytes"] as const) postgres.set({ measure }, stats[measure]);
    for (const queue of queues) {
      let oldest = 0;
      for (const state of ["PENDING", "PROCESSING", "NEEDS_REVIEW"]) {
        const row = backlog.find((item) => item.queue === queue && item.state === state);
        if (state !== "NEEDS_REVIEW" || queue === "PAYMENT_ACTION") depth.set({ queue, state }, row?.count ?? 0);
        if (state !== "NEEDS_REVIEW") oldest = Math.max(oldest, row?.age ?? 0);
      }
      age.set({ queue }, oldest);
    }
    for (const state of states) orders.set({ state }, orderCounts.find((row) => row.state === state)?.count ?? 0);
    ordersExpired.set(orderCounts.find((row) => row.state === "PENDING_PAYMENT")?.expired ?? 0);
    lowStock.set(stock.count);
    postgresUp.set(1);
  } catch {
    for (const metric of [postgres, depth, age, lowStock, orders, ordersExpired]) metric.reset();
    postgresUp.set(0);
  } finally {
    collectSeconds.set((performance.now() - started) / 1_000);
  }
}

async function collectRedis() {
  if (!env.REDIS_URL) return;
  try {
    await pingRedis();
    redisUp.set(1);
  } catch {
    redisUp.set(0);
  }
}

let active: Promise<void> | undefined;
let nextCollect = 0;

export async function refreshSnapshot() {
  if (active) return active;
  if (performance.now() < nextCollect) return;
  active = Promise.all([collectPostgres(), collectRedis()]).then(() => {}).finally(() => {
    nextCollect = performance.now() + 25_000;
    active = undefined;
  });
  return active;
}
