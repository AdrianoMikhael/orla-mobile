import { InvalidEnvironmentError } from "./config/settings.js";

process.env.NODE_ENV = "production";

try {
  await import("./config/env.js");
  if (process.argv.includes("--check-config")) {
    console.info("Configuracao de producao validada.");
  } else {
    await import("./server.js");
  }
} catch (error) {
  if (!(error instanceof InvalidEnvironmentError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
