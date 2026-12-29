import { isIP } from "node:net";
import { parseDelivery99Pickup } from "../integrations/delivery.99.js";
import { delivery99ApiOrigin, stripeApiOrigin } from "../integrations/provider-settings.js";
import type { RawSettings } from "./settings.js";

const placeholder = /^(?:change[-_ ]?(?:me|this)|replace|your[-_]|orla_dev|password|secret(?:$|[-_])|postgres$|example[-_]|placeholder|dummy[-_]|0123456789|1234567890|abcdefghijklmnopqrstuvwxyz|qwertyuiop|\$\{)/i;

function configured(value: string, minimum = 1) {
  return value.length >= minimum && /^[\x21-\x7e]+$/.test(value) && !placeholder.test(value);
}

function strongSecret(value: string, minimum: number) {
  return configured(value, minimum) && new Set(value).size >= 8 && !/^(.{1,12})\1+$/.test(value);
}

function strongFieldKey(key: Buffer) {
  return new Set(key).size >= 12 && !/^(.{1,16})\1+$/s.test(key.toString("latin1"));
}

function publicDomain(host: string) {
  const name = host.toLowerCase().replace(/\.$/, "");
  return name.includes(".") && !isIP(name) && !/\.(?:local|localhost|internal|test|invalid)$/.test(name)
    && name.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

function httpsUrl(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\]/.test(value)) return null;
  const url = URL.parse(value);
  return url && url.protocol === "https:" && !url.username && !url.password && publicDomain(url.hostname) ? url : null;
}

function httpsOrigin(value: string) {
  const url = httpsUrl(value);
  return url && url.pathname === "/" && !/[?#]/.test(value) ? url.origin : null;
}

function databaseIssue(value: string) {
  const url = URL.parse(value);
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username
    || !/^\/[^/]+$/.test(url.pathname) || url.hash) {
    return "DATABASE_URL precisa ser uma URL PostgreSQL com host, usuario e banco.";
  }
  let password: string;
  try {
    password = decodeURIComponent(url.password);
  } catch {
    return "DATABASE_URL tem uma senha com codificacao invalida.";
  }
  if (!strongSecret(password, 16)) return "DATABASE_URL precisa de uma senha exclusiva e forte.";
  const options = url.searchParams;
  if (options.getAll("sslmode").join(",") !== "require" || options.getAll("sslaccept").join(",") !== "strict" || options.has("host")) {
    return "DATABASE_URL exige TLS com sslmode=require e sslaccept=strict.";
  }
  return null;
}

export function productionIssues(
  settings: RawSettings, frontends: string[], fieldKey: Buffer, privacyKeys: Map<string, Buffer>,
) {
  const issues: string[] = [];
  const production = settings.ORLA_ENVIRONMENT === "production";
  // Sem loja online, pagamento e entrega de terceiros nao sao usados: so o e-mail e exigido.
  const online = settings.ONLINE_STORE_ENABLED;
  const expected = {
    ...(online && { PAYMENT_PROVIDER: [production ? "stripe" : "mock"], DELIVERY_PROVIDER: [production ? "99" : "mock"] }),
    // "none": sem envio. Tudo funciona, menos recuperar a senha, que avisa em vez de fingir que enviou.
    EMAIL_PROVIDER: production ? ["brevo", "gmail", "none"] : ["mock", "brevo", "gmail", "none"],
  };
  for (const [field, accepted] of Object.entries(expected)) {
    if (!accepted.includes(settings[field as keyof typeof expected])) issues.push(`${field} precisa ser ${accepted.join(" ou ")} em ${settings.ORLA_ENVIRONMENT}.`);
  }
  if (online && !production && settings.PAYMENT_WEBHOOK_LIVE_MODE) issues.push("PAYMENT_WEBHOOK_LIVE_MODE precisa ser false em staging.");
  if (settings.DEV_MAILBOX_ENABLED) issues.push("DEV_MAILBOX_ENABLED precisa ser false em producao.");
  const vercel = settings.ORLA_HOSTING === "vercel";
  if (!vercel && isIP(settings.TRUSTED_PROXY_IP) !== 4) issues.push("TRUSTED_PROXY_IP precisa indicar o IPv4 exato do proxy.");
  const redis = URL.parse(settings.REDIS_URL);
  let redisPassword = "";
  try { redisPassword = decodeURIComponent(redis?.password ?? ""); } catch { /* diagnostic below */ }
  // Na Vercel sem Redis, o limite por IP vale por instancia. O de entrada por conta fica no PostgreSQL.
  if ((!vercel || settings.REDIS_URL) && (!redis || redis.protocol !== "rediss:" || !redis.hostname || !redis.username
    || !strongSecret(redisPassword, 16) || !["", "/", "/0"].includes(redis.pathname) || redis.search || redis.hash)) {
    issues.push("REDIS_URL precisa usar rediss com usuario e senha forte.");
  }

  if (!httpsOrigin(settings.API_BASE_URL)) issues.push("API_BASE_URL precisa ser uma origem publica HTTPS.");
  const allowed = frontends.map(httpsOrigin);
  if (!allowed.length || allowed.includes(null)) issues.push("FRONTEND_URLS precisa listar origens publicas HTTPS exatas.");
  const db = databaseIssue(settings.DATABASE_URL);
  if (db) issues.push(db);

  for (const field of ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"] as const) {
    if (!strongSecret(settings[field], 32)) issues.push(`${field} precisa ser um segredo forte de pelo menos 32 caracteres.`);
  }
  if (settings.JWT_ACCESS_SECRET === settings.JWT_REFRESH_SECRET) {
    issues.push("JWT_ACCESS_SECRET e JWT_REFRESH_SECRET precisam ser diferentes.");
  }
  if (fieldKey.toString("base64") !== settings.FIELD_ENCRYPTION_KEY || !strongFieldKey(fieldKey)) {
    issues.push("FIELD_ENCRYPTION_KEY precisa conter 32 bytes aleatorios em base64 canonico.");
  }
  const privacy = privacyKeys.get(settings.PRIVACY_ENCRYPTION_KEY_ID)!;
  if (!settings.PRIVACY_ENCRYPTION_KEY || !strongFieldKey(privacy) || privacy.equals(fieldKey)) {
    issues.push("PRIVACY_ENCRYPTION_KEY precisa conter 32 bytes aleatorios e ser diferente de FIELD_ENCRYPTION_KEY.");
  }
  if ([...privacyKeys].some(([id, key]) => id !== settings.PRIVACY_ENCRYPTION_KEY_ID && (!strongFieldKey(key) || key.equals(privacy)))) {
    issues.push("PRIVACY_ENCRYPTION_PREVIOUS_KEYS precisa conter chaves fortes diferentes da chave ativa.");
  }

  if (online && settings.PAYMENT_PROVIDER === "stripe") {
    const key = /^(?:sk|rk)_live_([A-Za-z0-9_-]+)$/.exec(settings.PAYMENT_API_KEY)?.[1];
    if (!key || !strongSecret(key, 20)) issues.push("PAYMENT_API_KEY precisa ser uma chave secreta Stripe de modo ativo.");
    const signingSecret = /^whsec_([A-Za-z0-9_-]+)$/.exec(settings.PAYMENT_WEBHOOK_SECRET)?.[1];
    if (!signingSecret || !strongSecret(signingSecret, 20)) issues.push("PAYMENT_WEBHOOK_SECRET precisa ser o segredo do endpoint Stripe.");
    if (!settings.PAYMENT_WEBHOOK_LIVE_MODE) issues.push("PAYMENT_WEBHOOK_LIVE_MODE precisa ser true em producao.");
    if (settings.PAYMENT_API_URL && httpsOrigin(settings.PAYMENT_API_URL) !== stripeApiOrigin) {
      issues.push("PAYMENT_API_URL precisa usar a origem oficial do Stripe.");
    }
    for (const field of ["PAYMENT_CHECKOUT_SUCCESS_URL", "PAYMENT_CHECKOUT_CANCEL_URL"] as const) {
      const url = httpsUrl(settings[field]);
      if (!url || !allowed.includes(url.origin)) issues.push(`${field} precisa usar HTTPS em uma origem de FRONTEND_URLS.`);
    }
  }

  if (online && !production) {
    for (const field of ["PAYMENT_WEBHOOK_SECRET", "DELIVERY_WEBHOOK_SECRET"] as const) {
      if (!strongSecret(settings[field], 32)) issues.push(`${field} precisa ser um segredo de teste exclusivo.`);
    }
  }

  if (online && settings.DELIVERY_PROVIDER === "99") {
    if (!configured(settings.DELIVERY_99_CLIENT_ID)) issues.push("DELIVERY_99_CLIENT_ID precisa ser configurado.");
    if (!strongSecret(settings.DELIVERY_99_CLIENT_SECRET, 16)) issues.push("DELIVERY_99_CLIENT_SECRET invalido ou ausente.");
    if (!strongSecret(settings.DELIVERY_WEBHOOK_SECRET, 16) || settings.DELIVERY_WEBHOOK_SECRET === settings.DELIVERY_99_CLIENT_SECRET) {
      issues.push("DELIVERY_WEBHOOK_SECRET precisa ser o segredo de webhook distinto da credencial OAuth.");
    }
    if (settings.DELIVERY_API_URL && httpsOrigin(settings.DELIVERY_API_URL) !== delivery99ApiOrigin) {
      issues.push("DELIVERY_API_URL precisa usar a origem oficial da 99Entrega.");
    }
    try {
      parseDelivery99Pickup(settings.DELIVERY_99_PICKUP_JSON);
    } catch {
      issues.push("DELIVERY_99_PICKUP_JSON precisa conter endereco brasileiro de coleta e telefone valido.");
    }
  }

  if (settings.SIGNUP_CODE && !strongSecret(settings.SIGNUP_CODE, 16)) issues.push("SIGNUP_CODE precisa ter pelo menos 16 caracteres aleatorios.");
  if (["brevo", "gmail"].includes(settings.EMAIL_PROVIDER) && !publicDomain(settings.EMAIL_FROM.split("@").at(-1)!)) {
    issues.push("EMAIL_FROM precisa usar um dominio publico.");
  }
  if (settings.EMAIL_PROVIDER === "brevo" && !(settings.BREVO_API_KEY.startsWith("xkeysib-") && strongSecret(settings.BREVO_API_KEY, 40))) {
    issues.push("BREVO_API_KEY invalida ou ausente. Use a chave de API, que comeca com xkeysib-, e nao a de SMTP.");
  }
  if (settings.EMAIL_PROVIDER === "gmail") {
    if (!configured(settings.GMAIL_CLIENT_ID)) issues.push("GMAIL_CLIENT_ID precisa ser configurado.");
    if (!strongSecret(settings.GMAIL_CLIENT_SECRET, 16)) issues.push("GMAIL_CLIENT_SECRET invalido ou ausente.");
    if (!strongSecret(settings.GMAIL_REFRESH_TOKEN, 24)) issues.push("GMAIL_REFRESH_TOKEN invalido ou ausente.");
  }
  return issues;
}
