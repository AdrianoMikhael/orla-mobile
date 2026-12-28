import { describe, expect, it, vi } from "vitest";
import { arrivedOverHttps, isTrustedProxy } from "./proxy.js";

vi.mock("../config/env.js", () => ({ env: { NODE_ENV: "production", TRUSTED_PROXY_IP: "172.29.91.2" } }));

function request(remoteAddress: string, forwardedProto?: string) {
  return { socket: { remoteAddress }, headers: { "x-forwarded-proto": forwardedProto } };
}

describe("HTTPS atrás do proxy", () => {
  it("aceita HTTPS enviado pelo IP exato do proxy", () => {
    expect(isTrustedProxy("::ffff:172.29.91.2")).toBe(true);
    expect(arrivedOverHttps(request("::ffff:172.29.91.2", "https"))).toBe(true);
  });

  it("rejeita cabeçalho forjado ou transporte recebido em HTTP", () => {
    expect(arrivedOverHttps(request("172.29.91.3", "https"))).toBe(false);
    expect(arrivedOverHttps(request("172.29.91.2", "http"))).toBe(false);
    expect(arrivedOverHttps(request("172.29.91.2", "https,http"))).toBe(false);
  });
});
