import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { checkSessionOrigin, refreshCookieOptions } from "./auth.cookies.js";

vi.mock("../../config/env.js", () => ({ env: { NODE_ENV: "production", AUTH_COOKIE_SAME_SITE: "none", LOG_LEVEL: "silent" } }));

function check(headers: Record<string, string>) {
  const request = { get: (name: string) => headers[name.toLowerCase()] } as Request;
  const next = vi.fn();
  checkSessionOrigin(request, {} as Response, next);
  return next;
}

describe("Cookie em implantação entre sites", () => {
  it("exige Secure, mantém HttpOnly e limita o caminho", () => {
    expect(refreshCookieOptions).toEqual({
      httpOnly: true, secure: true, sameSite: "none", path: "/api/v1/auth",
    });
  });

  it("bloqueia uma requisição de outro site sem Origin ou sem o cabeçalho da sessão", () => {
    expect(check({ "sec-fetch-site": "cross-site", "x-orla-session": "1" }))
      .toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403, code: "SESSION_ORIGIN_REQUIRED" }));
    expect(check({ origin: "https://loja.example", "sec-fetch-site": "cross-site" }))
      .toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403, code: "SESSION_HEADER_REQUIRED" }));
    expect(check({ origin: "https://loja.example", "sec-fetch-site": "cross-site", "x-orla-session": "1" })).toHaveBeenCalledWith();
  });
});
