import "dotenv/config";
import argon2 from "argon2";
import { InventoryIdentifierKind, PrismaClient, StockTracking, UserRole, UserStatus } from "@prisma/client";

const prisma = new PrismaClient();
class SeedConfigurationError extends Error {}

async function main() {
  const url = URL.parse(process.env.DATABASE_URL ?? "");
  const profile = process.env.NODE_ENV ?? "development";
  if (!["development", "test"].includes(profile) || process.env.ORLA_ENVIRONMENT === "production"
    || process.env.ORLA_ENVIRONMENT === "staging" || !url || !["postgres:", "postgresql:"].includes(url.protocol)
    || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || !["/orla", "/orla_test"].includes(url.pathname)
    || url.searchParams.has("host")) {
    throw new SeedConfigurationError("Os dados de exemplo so podem ser instalados no PostgreSQL local de desenvolvimento ou teste.");
  }
  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!adminEmail || !adminPassword || adminPassword.length < 12) {
    throw new SeedConfigurationError("Defina SEED_ADMIN_EMAIL e uma SEED_ADMIN_PASSWORD com pelo menos 12 caracteres.");
  }

  const passwordHash = await argon2.hash(adminPassword, { type: argon2.argon2id });
  const admin = await prisma.user.upsert({
    where: { email: adminEmail.toLowerCase() },
    update: {},
    select: { role: true },
    create: {
      email: adminEmail.toLowerCase(),
      name: "Administrador Planeta Imports",
      passwordHash,
      role: UserRole.ADMIN,
      status: UserStatus.ACTIVE,
      emailVerifiedAt: new Date(),
    },
  });
  if (admin.role !== UserRole.ADMIN) throw new SeedConfigurationError("O e-mail do seed ja pertence a uma conta sem papel de administrador.");

  const phones = await prisma.category.upsert({
    where: { slug: "celulares" },
    update: {},
    create: { name: "Celulares", slug: "celulares" },
  });
  const accessories = await prisma.category.upsert({
    where: { slug: "acessorios" },
    update: {},
    create: { name: "Acessorios", slug: "acessorios" },
  });

  const products = [
    {
      categoryId: phones.id,
      slug: "iphone-15",
      name: "iPhone 15",
      brand: "Apple",
      variant: { sku: "APL-IP15-128-PT", name: "128 GB - Preto", priceCents: 459_900, costCents: 390_000, minStock: 3, tracking: StockTracking.SERIALIZED, identifierKind: InventoryIdentifierKind.IMEI },
    },
    {
      categoryId: phones.id,
      slug: "galaxy-s24",
      name: "Galaxy S24",
      brand: "Samsung",
      variant: { sku: "SAM-S24-256-CZ", name: "256 GB - Cinza", priceCents: 389_900, costCents: 320_000, minStock: 3, tracking: StockTracking.SERIALIZED, identifierKind: InventoryIdentifierKind.IMEI },
    },
    {
      categoryId: accessories.id,
      slug: "carregador-usb-c-20w",
      name: "Carregador USB-C 20 W",
      brand: "Orla",
      variant: { sku: "ORL-USB-C-20W-BR", name: "Branco", priceCents: 17_990, costCents: 9_000, minStock: 5, tracking: StockTracking.QUANTITY },
    },
  ];

  for (const entry of products) {
    const product = await prisma.product.upsert({
      where: { slug: entry.slug },
      update: { name: entry.name, brand: entry.brand, categoryId: entry.categoryId },
      create: { categoryId: entry.categoryId, slug: entry.slug, name: entry.name, brand: entry.brand },
    });
    const { identifierKind, ...details } = entry.variant;
    await prisma.productVariant.upsert({
      where: { sku: entry.variant.sku },
      update: { ...details, productId: product.id },
      create: { ...details, identifierKind, productId: product.id },
    });
  }

  await prisma.supplier.upsert({
    where: { taxIdHash: "seed-atlas-distribuidora" },
    update: { name: "Atlas Distribuidora" },
    create: { name: "Atlas Distribuidora", taxIdHash: "seed-atlas-distribuidora", email: "compras@atlas.exemplo" },
  });
}

main()
  .then(() => console.log("Seed concluido."))
  .catch((error: unknown) => {
    console.error(error instanceof SeedConfigurationError ? error.message : "Falha ao instalar os dados de exemplo.");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
