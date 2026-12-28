import { PrismaClient } from "@prisma/client";
import { env } from "../config/env.js";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  // O padrao espera so 2 s por uma conexao: num pico de vendas, quem esta na fila receberia erro interno.
  new PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 10_000 } });

if (env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
