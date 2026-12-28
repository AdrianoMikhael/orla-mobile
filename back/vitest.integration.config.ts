import { defineConfig } from "vitest/config";

const databaseUrl = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
if (process.env.NODE_ENV !== "test"
  || !databaseUrl
  || !["localhost", "127.0.0.1", "[::1]"].includes(databaseUrl.hostname)
  || databaseUrl.pathname !== "/orla_test"
  || !/^orla_it_[a-f0-9]{32}$/.test(databaseUrl.searchParams.get("schema") ?? "")) {
  throw new Error("Use npm run test:integration para preparar um banco isolado.");
}

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    fileParallelism: false,
    restoreMocks: true,
    testTimeout: 15_000,
  },
});
