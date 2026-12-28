import { prisma } from "../src/lib/prisma.js";
import { runPrivacyRetention } from "../src/modules/privacy/privacy.retention.js";

try {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const periods = args.filter((arg) => /^--days=\d{1,4}$/.test(arg));
  if (periods.length > 1 || args.length !== Number(apply) + periods.length || (apply && !periods.length)) {
    throw new Error("Use --days=N e, para aplicar, --apply.");
  }
  const days = periods.length ? Number(periods[0]!.slice("--days=".length)) : 30;
  console.info(JSON.stringify(await runPrivacyRetention({ apply, days })));
} catch {
  console.error("Falha na retencao. Confira o banco e a sintaxe --days=N [--apply].");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
