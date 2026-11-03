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

/**
 * Interactive transactions get 30 s (Prisma's default is 5 s). Several services write a whole schedule or plan inside one
 * transaction, one query per activity; when the database is busy that took longer than 5 s and the write failed with
 * "Transaction already closed". The wait for a free connection is 10 s for the same reason.
 */
export const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

export const prisma =
  globalThis.__prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    transactionOptions: TRANSACTION_OPTIONS,
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__prisma = prisma;
}
