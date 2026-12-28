import { prisma } from "../src/lib/prisma.js";
import { protectLegacyData } from "../src/modules/privacy/privacy.backfill.js";

try {
  const counts = await protectLegacyData();
  console.info(JSON.stringify({ updated: counts }));
} catch {
  console.error("Falha ao proteger dados legados. Revise a configuracao e execute novamente.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
