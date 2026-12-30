import { z } from "zod";
import { productionIssues } from "./production.js";

const keyId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  ORLA_ENVIRONMENT: z.enum(["staging", "production"]).default("production"),
  // "vercel": o endereco e o HTTPS chegam pelos cabecalhos que a propria Vercel escreve, e o Redis e opcional.
  ORLA_HOSTING: z.enum(["server", "vercel"]).default("server"),
  TRUSTED_PROXY_IP: z.string().default(""),
  REDIS_URL: z.string().refine((value) => !value || ["redis:", "rediss:"].includes(URL.parse(value)?.protocol ?? "")).default(""),
  REDIS_CA_FILE: z.string().default(""),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3333),
  METRICS_PORT: z.coerce.number().int().min(0).max(65_535).default(0),
  METRICS_TOKEN_FILE: z.string().default(""),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"]).default("info"),
  API_BASE_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3333"),
  FRONTEND_URLS: z.string().default("http://localhost:5173"),
  AUTH_COOKIE_SAME_SITE: z.enum(["lax", "none"]).default("lax"),
  CATALOG_CACHE_TTL_SECONDS: z.coerce.number().int().min(0).max(10).default(2),
  STORE_TIME_ZONE: z.string().refine((zone) => {
    try {
      new Intl.DateTimeFormat("pt-BR", { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }).default("America/Sao_Paulo"),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL: z.string().regex(/^\d+[smhd]$/).default("15m"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(180).default(30),
  ORDER_PAYMENT_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  INTEGRATION_TIMEOUT_MS: z.coerce.number().int().min(100).max(10_000).default(3000),
  FIELD_ENCRYPTION_KEY: z.string().min(40),
  PRIVACY_ENCRYPTION_KEY: z.string().default(""),
  PRIVACY_ENCRYPTION_KEY_ID: keyId.default("orla-v1"),
  PRIVACY_ENCRYPTION_PREVIOUS_KEYS: z.string().default(""),
  PRIVACY_NOTICE_VERSION: z.string().min(1).max(60).default("orla-privacy-v1"),
  DEV_MAILBOX_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // So para desenvolvimento: grava aqui as mensagens que o Gmail enviaria.
  DEV_MAILBOX_FILE: z.string().default(""),
  // Entrada de vendedor e gerente. Desligada, so o proprietario entra, e as contas antigas ficam para o historico.
  STAFF_ACCESS_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // Pedidos pela internet, chat e webhooks. Desligado, o codigo e as tabelas ficam, mas nada disso roda.
  ONLINE_STORE_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // Servico que autoriza a NFC-e ou a NF-e. Ao integrar um, inclua o nome aqui e em integrations/fiscal.ts.
  FISCAL_PROVIDER: z.enum(["none"]).default("none"),
  PAYMENT_PROVIDER: z.string().default("mock"),
  PAYMENT_API_URL: z.string().optional().default(""),
  PAYMENT_API_KEY: z.string().optional().default(""),
  PAYMENT_CHECKOUT_SUCCESS_URL: z.string().default(""),
  PAYMENT_CHECKOUT_CANCEL_URL: z.string().default(""),
  PAYMENT_WEBHOOK_SECRET: z.string().optional().default(""),
  PAYMENT_WEBHOOK_LIVE_MODE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  WEBHOOK_SIGNATURE_TOLERANCE_SECONDS: z.coerce.number().int().min(30).max(600).default(300),
  DELIVERY_PROVIDER: z.string().default("mock"),
  DELIVERY_API_URL: z.string().optional().default(""),
  DELIVERY_API_KEY: z.string().optional().default(""),
  DELIVERY_99_CLIENT_ID: z.string().default(""),
  DELIVERY_99_CLIENT_SECRET: z.string().default(""),
  DELIVERY_99_PICKUP_JSON: z.string().default(""),
  DELIVERY_99_VEHICLE_TYPE: z.enum(["entrega_moto", "entrega_car"]).default("entrega_moto"),
  DELIVERY_WEBHOOK_SECRET: z.string().optional().default(""),
  DELIVERY_99_WEBHOOK_ENCODING: z.enum(["base64", "hex"]).default("base64"),
  DELIVERY_99_WEBHOOK_MAX_AGE_SECONDS: z.coerce.number().int().min(300).max(259_200).default(86_400),
  EMAIL_PROVIDER: z.string().default("console"),
  GMAIL_CLIENT_ID: z.string().optional().default(""),
  GMAIL_CLIENT_SECRET: z.string().optional().default(""),
  GMAIL_REFRESH_TOKEN: z.string().optional().default(""),
  BREVO_API_KEY: z.string().default(""),
  EMAIL_FROM_NAME: z.string().trim().min(1).max(70).regex(/^[^\r\n<>"]+$/).default("Planeta Imports"),
  // Codigo por e-mail tambem a cada entrada. Desligada, ele so aparece no cadastro e na recuperacao da senha.
  LOGIN_CODE_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // Pedido na tela de criar conta. Vazio, o cadastro fica fechado.
  SIGNUP_CODE: z.string().trim().default(""),
  EMAIL_FROM: z.email().default("nao-responda@orla.local"),
});

export type RawSettings = z.infer<typeof schema>;

export class InvalidEnvironmentError extends Error {
  constructor(readonly issues: string[]) {
    super(`Configuracao de ambiente invalida.\n${issues.map((issue) => `- ${issue}`).join("\n")}`);
  }
}

export function decodeFieldKey(value: string) {
  const key = Buffer.from(value, "base64");
  return key.length === 32 && key.toString("base64") === value ? key : undefined;
}

function readPrivacyKeys(settings: RawSettings, fieldKey: Buffer) {
  const current = settings.PRIVACY_ENCRYPTION_KEY;
  const active = current ? decodeFieldKey(current) : fieldKey;
  if (!active) throw new InvalidEnvironmentError(["PRIVACY_ENCRYPTION_KEY precisa conter 32 bytes em base64."]);
  const keys = new Map([[settings.PRIVACY_ENCRYPTION_KEY_ID, active]]);
  if (settings.PRIVACY_ENCRYPTION_PREVIOUS_KEYS) {
    try {
      const previous = z.record(keyId, z.string()).parse(JSON.parse(settings.PRIVACY_ENCRYPTION_PREVIOUS_KEYS));
      for (const [id, value] of Object.entries(previous)) {
        const key = decodeFieldKey(value);
        if (!key || keys.has(id)) throw new Error();
        keys.set(id, key);
      }
    } catch {
      throw new InvalidEnvironmentError(["PRIVACY_ENCRYPTION_PREVIOUS_KEYS precisa conter IDs distintos do ativo e chaves de 32 bytes em base64."]);
    }
  }
  return keys;
}

export function parseEnvironment(input: Record<string, string | undefined>) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new InvalidEnvironmentError(parsed.error.issues.map((issue) => `${String(issue.path[0])} invalido ou ausente.`));
  }
  const settings = parsed.data;
  if (settings.METRICS_PORT && (settings.METRICS_PORT === settings.PORT || !settings.METRICS_TOKEN_FILE.trim())) {
    throw new InvalidEnvironmentError(["METRICS_PORT precisa ser diferente de PORT e requer METRICS_TOKEN_FILE."]);
  }
  if (settings.AUTH_COOKIE_SAME_SITE === "none" && settings.NODE_ENV !== "production") {
    throw new InvalidEnvironmentError(["AUTH_COOKIE_SAME_SITE=none exige o perfil HTTPS de implantacao."]);
  }
  const fieldEncryptionKey = Buffer.from(settings.FIELD_ENCRYPTION_KEY, "base64");
  if (fieldEncryptionKey.length !== 32) {
    throw new InvalidEnvironmentError(["FIELD_ENCRYPTION_KEY precisa conter 32 bytes em base64."]);
  }
  const frontendUrls = settings.FRONTEND_URLS.split(",").map((value) => value.trim()).filter(Boolean);
  if (!frontendUrls.length || frontendUrls.some((value) => {
    const url = URL.parse(value);
    return !/^https?:\/\/[^/?#\\\s*]+\/?$/i.test(value) || !url || url.username || url.password;
  })) {
    throw new InvalidEnvironmentError(["FRONTEND_URLS precisa listar origens HTTP ou HTTPS exatas, sem caminho ou credenciais."]);
  }
  const privacyKeys = readPrivacyKeys(settings, fieldEncryptionKey);
  if (settings.NODE_ENV === "production") {
    const issues = productionIssues(settings, frontendUrls, fieldEncryptionKey, privacyKeys);
    if (settings.ORLA_HOSTING === "vercel" && input.VERCEL !== "1") issues.push("ORLA_HOSTING=vercel so vale dentro da Vercel.");
    if (input.NODE_TLS_REJECT_UNAUTHORIZED === "0") issues.push("NODE_TLS_REJECT_UNAUTHORIZED nao pode desativar a verificacao TLS.");
    if (issues.length) throw new InvalidEnvironmentError(issues);
  }
  return {
    ...settings,
    staffOnly: true,
    loginCode: settings.LOGIN_CODE_ENABLED && settings.EMAIL_PROVIDER !== "none",
    allowMocks: settings.NODE_ENV !== "production" || settings.ORLA_ENVIRONMENT === "staging",
    frontendUrls: [...new Set(frontendUrls.map((url) => new URL(url).origin))],
    fieldEncryptionKey,
    privacyKeys,
  };
}
