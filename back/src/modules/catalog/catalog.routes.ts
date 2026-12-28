import { type RequestHandler, Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { escapeLike } from "../../lib/text.js";
import { AppError } from "../../middlewares/errors.js";
import { validate } from "../../middlewares/validate.js";
import { createCatalogListCache } from "./catalog-cache.js";

const listSchema = z.object({
  query: z.object({
    search: z.string().trim().max(120).optional(),
    category: z.string().trim().max(140).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
});

type ProductListQuery = z.infer<typeof listSchema>["query"];

async function listProducts({ search: text, category, page, limit }: ProductListQuery) {
  const search = text && escapeLike(text);
  const where = {
    active: true,
    deletedAt: null,
    category: { slug: category || undefined, active: true },
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" as const } },
            { brand: { contains: search, mode: "insensitive" as const } },
            { variants: { some: { sku: { contains: search, mode: "insensitive" as const } } } },
          ],
        }
      : {}),
  };
  const [items, total] = await prisma.$transaction([
    prisma.product.findMany({
      where,
      include: {
        category: { select: { name: true, slug: true } },
        variants: {
          where: { active: true },
          select: {
            id: true,
            sku: true,
            name: true,
            priceCents: true,
            tracking: true,
            onHandQuantity: true,
            reservedQuantity: true,
          },
        },
      },
      orderBy: { name: "asc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.product.count({ where }),
  ]);
  return {
    data: items.map((product) => ({
      ...product,
      variants: product.variants.map((variant) => ({
        ...variant,
        availableQuantity: Math.max(0, variant.onHandQuantity - variant.reservedQuantity),
        onHandQuantity: undefined,
        reservedQuantity: undefined,
      })),
    })),
    meta: { page, limit, total, pages: Math.ceil(total / limit) },
  };
}

export function createCatalogRouter() {
  const router = Router();
  const cachedList = createCatalogListCache(env.CATALOG_CACHE_TTL_SECONDS * 1_000);

  router.get("/products", validate(listSchema), async (request, response) => {
    const query = request.query as unknown as ProductListQuery;
    const key = JSON.stringify([query.search ?? "", query.category ?? "", query.page, query.limit]);
    const body = await cachedList(key, async () => JSON.stringify(await listProducts(query)));
    response.set("Cache-Control", env.staffOnly ? "no-store" : "no-cache").type("application/json").send(body);
  });
  router.get("/products/:slug", productDetails);
  router.get("/categories", categories);
  return router;
}

const productDetails: RequestHandler<{ slug: string }> = async (request, response) => {
  const product = await prisma.product.findFirst({
    where: { slug: request.params.slug, active: true, deletedAt: null, category: { active: true } },
    include: {
      category: true,
      variants: { where: { active: true }, omit: { costCents: true, minStock: true, stockVersion: true } },
    },
  });
  if (!product) throw new AppError(404, "PRODUCT_NOT_FOUND", "Produto nao encontrado.");
  response.json({
    data: {
      ...product,
      variants: product.variants.map((variant) => ({
        ...variant,
        availableQuantity: Math.max(0, variant.onHandQuantity - variant.reservedQuantity),
        onHandQuantity: undefined,
        reservedQuantity: undefined,
      })),
    },
  });
};

const categories: RequestHandler = async (_request, response) => {
  const categories = await prisma.category.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, slug: true },
  });
  response.json({ data: categories });
};
