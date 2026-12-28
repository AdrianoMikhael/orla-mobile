import { afterEach, describe, expect, it, vi } from "vitest";
import { createCatalogListCache } from "./catalog-cache.js";

afterEach(() => vi.restoreAllMocks());

describe("cache da listagem pública", () => {
  it("compartilha consultas simultâneas, separa os filtros e expira o resultado", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValue(0);
    const cachedList = createCatalogListCache(2_000);
    const load = vi.fn(async () => "página 1");
    const first = cachedList("página:1", load);
    expect(cachedList("página:1", load)).toBe(first);
    expect(await first).toBe("página 1");
    expect(await cachedList("página:2", async () => "página 2")).toBe("página 2");
    clock.mockReturnValue(1_999);
    expect(await cachedList("página:1", load)).toBe("página 1");
    expect(load).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(2_000);
    expect(await cachedList("página:1", async () => "atualizada")).toBe("atualizada");
  });

  it("permite novas consultas após falhas e descarta respostas acima do limite", async () => {
    const cachedList = createCatalogListCache(2_000);
    await expect(cachedList("falha", async () => { throw new Error("banco indisponível"); }))
      .rejects.toThrow("banco indisponível");
    expect(await cachedList("falha", async () => "recuperada")).toBe("recuperada");
    await cachedList("grande", async () => "a".repeat(128 * 1024 + 1));
    expect(await cachedList("grande", async () => "pequena")).toBe("pequena");
  });
});
