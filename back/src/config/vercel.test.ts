import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseEnvironment } from "./settings.js";
import { vercelEnvironment } from "./vercel.js";

const secret = () => randomBytes(32).toString("base64url");
const key = () => randomBytes(32).toString("base64");
const vercel = () => ({
  VERCEL: "1", VERCEL_PROJECT_PRODUCTION_URL: "orla-exemplo.vercel.app", VERCEL_URL: "orla-exemplo-abc123.vercel.app",
  DATABASE_URL: `postgresql://dono:${secret()}@ep-x-pooler.sa-east-1.aws.neon.tech/neondb?channel_binding=require&sslmode=require`,
  JWT_ACCESS_SECRET: secret(), JWT_REFRESH_SECRET: secret(), FIELD_ENCRYPTION_KEY: key(), PRIVACY_ENCRYPTION_KEY: key(),
});
const parse = (input: Record<string, string | undefined>) => parseEnvironment({ ...input, ...vercelEnvironment(input) });

describe("Configuração na Vercel", () => {
  it("funciona só com o banco e os segredos, sem Redis, proxy fixo nem e-mail", () => {
    const env = parse(vercel());
    expect(env).toMatchObject({ NODE_ENV: "production", ORLA_HOSTING: "vercel", EMAIL_PROVIDER: "none", allowMocks: false, STAFF_ACCESS_ENABLED: false });
    expect(env.frontendUrls).toEqual(["https://orla-exemplo.vercel.app", "https://orla-exemplo-abc123.vercel.app"]);
    expect(env.DATABASE_URL).toMatch(/sslmode=require&sslaccept=strict/);
    expect(env.DATABASE_URL).not.toContain("channel_binding");
  });

  it("continua recusando segredo fraco, Redis sem TLS e e-mail simulado", () => {
    expect(() => parse({ ...vercel(), JWT_ACCESS_SECRET: "a".repeat(40) })).toThrow("JWT_ACCESS_SECRET");
    expect(() => parse({ ...vercel(), REDIS_URL: "redis://localhost:6379" })).toThrow("REDIS_URL");
    expect(() => parse({ ...vercel(), EMAIL_PROVIDER: "console" })).toThrow("EMAIL_PROVIDER");
  });

  it("fora da Vercel, a chave não afrouxa as exigências do servidor", () => {
    expect(() => parse({ ...vercel(), VERCEL: undefined })).toThrow("so vale dentro da Vercel");
    expect(() => parseEnvironment({ ...vercel(), ...vercelEnvironment(vercel()), ORLA_HOSTING: "server" })).toThrow(/TRUSTED_PROXY_IP[\s\S]*REDIS_URL/);
  });
});
