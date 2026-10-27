import { PrismaClient } from "@prisma/client";

/**
 * Prisma client singleton.
 *
 * In Next.js dev mode, modules can be re-evaluated on every hot reload,
 * which would otherwise create a new PrismaClient (and a new connection
 * pool) each time. We cache the instance on `globalThis` in non-production
 * environments to avoid exhausting database connections.
 */
declare global {
  var __prisma: PrismaClient | undefined;
}

export const prisma =
  globalThis.__prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__prisma = prisma;
}
