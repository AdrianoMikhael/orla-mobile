type Variables = Record<string, string | undefined>;

/** Completa o que a Vercel e o Neon ja informam, para sobrar so segredo a cadastrar no painel. */
export function vercelEnvironment(input: Variables): Record<string, string> {
  const hosts = [input.VERCEL_PROJECT_PRODUCTION_URL, input.VERCEL_BRANCH_URL, input.VERCEL_URL].filter(Boolean);
  const origins = [...new Set(hosts.map((host) => `https://${host}`))];
  const result: Record<string, string> = {
    NODE_ENV: "production",
    ORLA_HOSTING: "vercel",
    EMAIL_PROVIDER: input.EMAIL_PROVIDER || "none",
    // A primeira origem vai nos links de e-mail.
    FRONTEND_URLS: input.FRONTEND_URLS || origins.join(","),
    API_BASE_URL: input.API_BASE_URL || origins[0] || "",
  };
  const database = URL.parse(input.DATABASE_URL ?? "");
  if (database) {
    database.searchParams.delete("channel_binding");
    database.searchParams.set("sslmode", "require");
    database.searchParams.set("sslaccept", "strict");
    // Cada instancia abre poucas conexoes; o Neon as reune.
    if (!database.searchParams.has("connection_limit")) database.searchParams.set("connection_limit", "5");
    if (!database.searchParams.has("connect_timeout")) database.searchParams.set("connect_timeout", "15");
    result.DATABASE_URL = database.href;
  }
  return result;
}
