import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { InvalidEnvironmentError, parseEnvironment } from "./settings.js";

function fixture(): Record<string, string | undefined> {
  const token = () => randomBytes(32).toString("base64url");
  return {
    NODE_ENV: "production",
    ORLA_ENVIRONMENT: "production",
    TRUSTED_PROXY_IP: "172.29.91.2",
    REDIS_URL: `rediss://orla:${token()}@redis:6379`,
    DATABASE_URL: `postgresql://orla_app:${token()}@db.orla.example/orla?sslmode=require&sslaccept=strict`,
    JWT_ACCESS_SECRET: token(),
    JWT_REFRESH_SECRET: token(),
    FIELD_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    PRIVACY_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    API_BASE_URL: "https://api.orla.example",
    FRONTEND_URLS: "https://orla.example, https://loja.orla.example/",
    ONLINE_STORE_ENABLED: "true",
    PAYMENT_PROVIDER: "stripe",
    PAYMENT_API_KEY: `rk_live_${token()}`,
    PAYMENT_WEBHOOK_SECRET: `whsec_${token()}`,
    PAYMENT_WEBHOOK_LIVE_MODE: "true",
    PAYMENT_CHECKOUT_SUCCESS_URL: "https://orla.example/pedido?checkout={CHECKOUT_SESSION_ID}",
    PAYMENT_CHECKOUT_CANCEL_URL: "https://orla.example/carrinho",
    DELIVERY_PROVIDER: "99",
    DELIVERY_99_CLIENT_ID: token(),
    DELIVERY_99_CLIENT_SECRET: token(),
    DELIVERY_WEBHOOK_SECRET: token(),
    DELIVERY_99_PICKUP_JSON: JSON.stringify({
      street: "Rua Ficticia", number: "1", district: "Bairro de Teste", city: "Sao Paulo",
      state: "SP", postalCode: "01001-000", name: "Loja ficticia", phone: "+55 (11) 90000-0000",
    }),
    EMAIL_PROVIDER: "gmail",
    EMAIL_FROM: "remetente@orla.example",
    GMAIL_CLIENT_ID: `${token()}.apps.googleusercontent.com`,
    GMAIL_CLIENT_SECRET: token(),
    GMAIL_REFRESH_TOKEN: token(),
  };
}

describe("Validação de produção", () => {
  it("aceita a configuração completa, normaliza origens e preserva chaves anteriores válidas", () => {
    const settings = fixture();
    settings.PRIVACY_ENCRYPTION_PREVIOUS_KEYS = JSON.stringify({ antiga: settings.FIELD_ENCRYPTION_KEY });
    const result = parseEnvironment(settings);
    expect(result.frontendUrls).toEqual(["https://orla.example", "https://loja.orla.example"]);
    expect(result.privacyKeys.get("antiga")).toEqual(result.fieldEncryptionKey);
  });

  it("valida origens locais e exige implantação HTTPS para cookies entre sites", () => {
    const settings = { ...fixture(), NODE_ENV: "development" };
    expect(parseEnvironment({ ...settings, FRONTEND_URLS: "http://localhost:5173/, http://localhost:5173" }).frontendUrls)
      .toEqual(["http://localhost:5173"]);
    expect(() => parseEnvironment({ ...settings, FRONTEND_URLS: "http://localhost:5173/*" })).toThrow("FRONTEND_URLS");
    expect(() => parseEnvironment({ ...settings, AUTH_COOKIE_SAME_SITE: "none" })).toThrow("AUTH_COOKIE_SAME_SITE");
    expect(parseEnvironment({ ...fixture(), AUTH_COOKIE_SAME_SITE: "none" }).AUTH_COOKIE_SAME_SITE).toBe("none");
  });

  it("aceita a Brevo com a chave de API e recusa chave de SMTP ou codigo da loja fraco", () => {
    const secret = randomBytes(32).toString("hex");
    const brevo = { ...fixture(), EMAIL_PROVIDER: "brevo", BREVO_API_KEY: `xkeysib-${secret}`, GMAIL_REFRESH_TOKEN: "" };
    expect(parseEnvironment(brevo).loginCode).toBe(false);
    expect(parseEnvironment({ ...brevo, LOGIN_CODE_ENABLED: "true" }).loginCode).toBe(true);
    expect(() => parseEnvironment({ ...brevo, BREVO_API_KEY: `xsmtpsib-${secret}` })).toThrow("BREVO_API_KEY");
    expect(() => parseEnvironment({ ...brevo, BREVO_API_KEY: "" })).toThrow("BREVO_API_KEY");
    expect(() => parseEnvironment({ ...brevo, EMAIL_FROM: "loja@localhost.local" })).toThrow("EMAIL_FROM");
    expect(() => parseEnvironment({ ...brevo, SIGNUP_CODE: "1234" })).toThrow("SIGNUP_CODE");
  });

  it("bloqueia o seed de exemplo no perfil de produção antes de tentar conectar", () => {
    const pathname = fileURLToPath(new URL("../../prisma/seed.ts", import.meta.url));
    const result = spawnSync(process.execPath, ["--import", "tsx", pathname], {
      env: { ...process.env, ...fixture(), NODE_ENV: "production", DATABASE_URL: "postgresql://127.0.0.1:1/orla" },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("PostgreSQL local");
    expect(result.stderr).not.toContain("postgresql://");
  });

  it.each([
    ["PAYMENT_PROVIDER", "mock"],
    ["DELIVERY_PROVIDER", "mock"],
    ["DELIVERY_PROVIDER", "gami"],
    ["EMAIL_PROVIDER", "console"],
    ["EMAIL_PROVIDER", "mock"],
    ["DEV_MAILBOX_ENABLED", "true"],
    ["API_BASE_URL", "http://api.orla.example"],
    ["API_BASE_URL", "https://localhost:3333"],
    ["API_BASE_URL", "https://user:senha@api.orla.example"],
    ["FRONTEND_URLS", "*"],
    ["FRONTEND_URLS", "https://orla.example, http://loja.orla.example"],
    ["FRONTEND_URLS", "https://orla.example/pagina"],
    ["FRONTEND_URLS", ""],
    ["PAYMENT_CHECKOUT_SUCCESS_URL", "http://orla.example/pedido"],
    ["PAYMENT_CHECKOUT_CANCEL_URL", "https://outro-dominio.example"],
    ["PAYMENT_API_URL", "https://api.stripe.com.outro-dominio.example"],
    ["DELIVERY_API_URL", "http://entrega-api.99app.com"],
    ["PAYMENT_API_KEY", "sk_test_exemplo"],
    ["PAYMENT_WEBHOOK_SECRET", "whsec_change-me-with-at-least-32-characters"],
    ["PAYMENT_WEBHOOK_LIVE_MODE", "false"],
    ["JWT_ACCESS_SECRET", "change-me-with-at-least-32-random-characters"],
    ["JWT_REFRESH_SECRET", "12345678901234567890123456789012"],
    ["FIELD_ENCRYPTION_KEY", Buffer.alloc(32).toString("base64")],
    ["PRIVACY_ENCRYPTION_KEY", ""],
    ["PRIVACY_ENCRYPTION_PREVIOUS_KEYS", JSON.stringify({ antiga: Buffer.alloc(32, 9).toString("base64") })],
    ["DATABASE_URL", "postgresql://orla:orla_dev_password@localhost:5432/orla?schema=public"],
    ["DELIVERY_99_CLIENT_ID", undefined],
    ["DELIVERY_99_PICKUP_JSON", "{\"phone\":\"0000000000\"}"],
    ["DELIVERY_WEBHOOK_SECRET", ""],
    ["GMAIL_CLIENT_SECRET", ""],
    ["GMAIL_REFRESH_TOKEN", undefined],
    ["EMAIL_FROM", "nao-responda@orla.local"],
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
    ["TRUSTED_PROXY_IP", "0.0.0.0/0"],
    ["REDIS_URL", "redis://localhost:6379"],
  ])("rejeita %s inválido na produção", (name, value) => {
    expect(() => parseEnvironment({ ...fixture(), [name]: value })).toThrow(name);
  });

  it("exige parâmetros TLS únicos no banco e segredos de autenticação distintos", () => {
    const settings = fixture();
    expect(() => parseEnvironment({
      ...settings, DATABASE_URL: settings.DATABASE_URL + "&sslmode=disable",
    })).toThrow("sslmode=require e sslaccept=strict");
    expect(() => parseEnvironment({ ...settings, JWT_REFRESH_SECRET: settings.JWT_ACCESS_SECRET })).toThrow("precisam ser diferentes");
    expect(() => parseEnvironment({ ...settings, PRIVACY_ENCRYPTION_KEY: settings.FIELD_ENCRYPTION_KEY })).toThrow("PRIVACY_ENCRYPTION_KEY");
    expect(() => parseEnvironment({ ...settings, DELIVERY_WEBHOOK_SECRET: settings.DELIVERY_99_CLIENT_SECRET })).toThrow("DELIVERY_WEBHOOK_SECRET");
  });

  it("aceita configurações locais de desenvolvimento e teste sem credenciais de provedores", () => {
    for (const NODE_ENV of ["development", "test"]) {
      const env = parseEnvironment({
        NODE_ENV, DATABASE_URL: "postgresql://orla:orla_dev_password@localhost:5432/orla",
        JWT_ACCESS_SECRET: "change-me-with-at-least-32-random-characters",
        JWT_REFRESH_SECRET: "change-me-with-another-32-random-characters",
        FIELD_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
      });
      expect(env).toMatchObject({ PAYMENT_PROVIDER: "mock", DELIVERY_PROVIDER: "mock", EMAIL_PROVIDER: "console" });
    }
  });

  it("aceita staging com mocks mantendo as travas de infraestrutura e rejeita pagamento ativo", () => {
    const settings = {
      ...fixture(), ORLA_ENVIRONMENT: "staging", PAYMENT_PROVIDER: "mock", DELIVERY_PROVIDER: "mock",
      EMAIL_PROVIDER: "mock", PAYMENT_WEBHOOK_LIVE_MODE: "false",
      PAYMENT_WEBHOOK_SECRET: randomBytes(32).toString("hex"),
    };
    expect(parseEnvironment(settings).ORLA_ENVIRONMENT).toBe("staging");
    expect(() => parseEnvironment({ ...settings, PAYMENT_PROVIDER: "stripe" })).toThrow("PAYMENT_PROVIDER");
    expect(() => parseEnvironment({ ...settings, REDIS_URL: "" })).toThrow("REDIS_URL");
  });

  it("sem loja online exige só e-mail, banco, Redis e chaves, e ignora pagamento e entrega", () => {
    const only = Object.fromEntries(Object.entries(fixture()).filter(([name]) => !/^(?:PAYMENT|DELIVERY|ONLINE)_/.test(name)));
    expect(parseEnvironment(only)).toMatchObject({ ONLINE_STORE_ENABLED: false, FISCAL_PROVIDER: "none" });
    for (const [name, value] of [["PAYMENT_API_KEY", "sk_test_x"], ["PAYMENT_PROVIDER", "stripe"], ["DELIVERY_PROVIDER", "99"], ["DELIVERY_99_PICKUP_JSON", "x"]] as const) {
      expect(parseEnvironment({ ...only, [name]: value }).ONLINE_STORE_ENABLED).toBe(false);
    }
    for (const [name, value] of [["EMAIL_PROVIDER", "mock"], ["GMAIL_REFRESH_TOKEN", ""], ["REDIS_URL", ""], ["JWT_ACCESS_SECRET", "x".repeat(40)], ["FISCAL_PROVIDER", "outro"]] as const) {
      expect(() => parseEnvironment({ ...only, [name]: value })).toThrow(name);
    }
    expect(() => parseEnvironment({ ...only, ONLINE_STORE_ENABLED: "true" })).toThrow("PAYMENT_PROVIDER");
  });

  it("na homologação sem loja online aceita e-mail simulado ou Gmail de verdade", () => {
    const only = { ...Object.fromEntries(Object.entries(fixture()).filter(([name]) => !/^(?:PAYMENT|DELIVERY|ONLINE)_/.test(name))), ORLA_ENVIRONMENT: "staging" };
    expect(parseEnvironment(only).EMAIL_PROVIDER).toBe("gmail");
    expect(parseEnvironment({ ...only, EMAIL_PROVIDER: "mock" }).EMAIL_PROVIDER).toBe("mock");
    expect(() => parseEnvironment({ ...only, EMAIL_PROVIDER: "console" })).toThrow("EMAIL_PROVIDER");
    expect(() => parseEnvironment({ ...only, GMAIL_CLIENT_SECRET: "" })).toThrow("GMAIL_CLIENT_SECRET");
  });

  it("informa campos inválidos sem reproduzir valores de entrada", () => {
    const value = "valor-privado-ficticio";
    try {
      parseEnvironment({ ...fixture(), PAYMENT_API_KEY: value, DELIVERY_99_PICKUP_JSON: value, API_BASE_URL: "https://" + value });
      throw new Error("A configuração deveria ser rejeitada.");
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidEnvironmentError);
      expect((error as InvalidEnvironmentError).issues).toHaveLength(3);
      expect((error as Error).message).not.toContain(value);
    }
  });

  it("aplica as travas no processo de início e permite a checagem offline", () => {
    const file = fileURLToPath(new URL("../start.ts", import.meta.url));
    const env = {
      ...fixture(),
      NODE_ENV: "development",
      DOTENV_CONFIG_PATH: join(tmpdir(), `orla-config-${randomUUID()}.env`),
    };
    const denied = spawnSync(process.execPath, ["--import", "tsx", file], {
      env: {
        ...env,
        DOTENV_CONFIG_OVERRIDE: "true",
        DOTENV_CONFIG_PATH: fileURLToPath(new URL("../../.env.example", import.meta.url)),
        PAYMENT_PROVIDER: "mock",
      },
      encoding: "utf8", timeout: 8_000, windowsHide: true,
    });
    expect(denied.status).toBe(1);
    expect(denied.stderr).toContain("PAYMENT_PROVIDER");
    expect(denied.stdout).not.toContain("Orla API iniciada");
    const checked = spawnSync(process.execPath, ["--import", "tsx", file, "--check-config"], {
      env, encoding: "utf8", timeout: 8_000, windowsHide: true,
    });
    expect(checked.status).toBe(0);
    expect(checked.stderr).toBe("");
    expect(checked.stdout.trim()).toBe("Configuracao de producao validada.");
  }, 20_000);
});
