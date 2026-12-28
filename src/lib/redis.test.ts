import type { Options } from "express-rate-limit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { rateLimitStore, runWithWorkerLease } from "./redis.js";

const redis = vi.hoisted(() => ({
  on: vi.fn(), set: vi.fn(), eval: vi.fn(), withAbortSignal: vi.fn(), sendCommand: vi.fn(),
}));

vi.mock("redis", () => ({ createClient: () => redis }));
vi.mock("../config/env.js", () => ({ env: {
  NODE_ENV: "production", ORLA_ENVIRONMENT: "staging", REDIS_URL: "rediss://redis:6379",
  REDIS_CA_FILE: "", LOG_LEVEL: "silent",
} }));

beforeEach(() => {
  redis.withAbortSignal.mockReturnValue(redis);
  redis.sendCommand.mockImplementation(async ([command]) => command === "SCRIPT" ? "sha-script" : [2, 1000]);
});

describe("Redis compartilhado", () => {
  it("envia incrementos de instâncias independentes à mesma chave e separa os tipos de limite", async () => {
    const first = rateLimitStore("login")!;
    const second = rateLimitStore("login")!;
    const other = rateLimitStore("export")!;
    for (const store of [first, second, other]) {
      store.init({ windowMs: 60_000 } as Options);
      expect(await store.increment("192.0.2.10")).toMatchObject({ totalHits: 2 });
    }
    const keys = redis.sendCommand.mock.calls.filter(([args]) => args[0] === "EVALSHA").map(([args]) => args[3]);
    expect(keys).toEqual([
      "orla:staging:rate:login:192.0.2.10", "orla:staging:rate:login:192.0.2.10", "orla:staging:rate:export:192.0.2.10",
    ]);
  });

  it("mantém o limite fechado se o Redis falhar", async () => {
    const store = rateLimitStore("login")!;
    store.init({ windowMs: 60_000 } as Options);
    await store.incrementScriptSha;
    redis.sendCommand.mockRejectedValue(new Error("detalhe de conexao"));
    await expect(store.increment("192.0.2.10")).rejects.toMatchObject({ statusCode: 503, code: "RATE_LIMIT_UNAVAILABLE" });
  });

  it("coordena execução por tarefa com prazo e solta apenas a própria reserva", async () => {
    const run = vi.fn().mockResolvedValue(undefined);
    redis.set.mockResolvedValueOnce(null).mockResolvedValueOnce("OK");
    await runWithWorkerLease("orders", run);
    expect(run).not.toHaveBeenCalled();
    await runWithWorkerLease("orders", run);
    expect(run).toHaveBeenCalledOnce();
    const [key, owner] = redis.set.mock.lastCall!;
    expect(redis.set.mock.lastCall).toEqual(["orla:staging:worker:orders", owner, { NX: true, PX: 120_000 }]);
    expect(redis.eval).toHaveBeenCalledWith(expect.stringContaining("== ARGV[1]"), { keys: [key], arguments: [owner] });
  });
});
