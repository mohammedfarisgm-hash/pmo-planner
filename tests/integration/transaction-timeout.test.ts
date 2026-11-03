import { afterAll, describe, expect, it } from "vitest";
import { prisma, TRANSACTION_OPTIONS } from "@/lib/db/prisma";

// Writing a whole schedule or plan is one interactive transaction with a query per activity. On a busy database that took
// longer than Prisma's default 5 s and the write failed ("Transaction already closed"), which made the browser tests fail
// whenever the machine was slow. The shared client allows 30 s.
afterAll(() => prisma.$disconnect());

describe("interactive transactions", () => {
  it("the shared client allows more than Prisma's 5 s default", () => {
    expect(TRANSACTION_OPTIONS.timeout).toBeGreaterThanOrEqual(30_000);
    expect(TRANSACTION_OPTIONS.maxWait).toBeGreaterThanOrEqual(10_000);
  });

  it("a transaction that takes 6 s (longer than the old limit) commits instead of failing", async () => {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`select pg_sleep(6)`;
      return tx.$queryRaw<{ ok: number }[]>`select 1 as ok`;
    });
    expect(result[0].ok).toBe(1);
  }, 20_000);
});
