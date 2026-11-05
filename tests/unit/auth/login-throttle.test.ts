import { describe, expect, it } from "vitest";
import {
  CLOCK_SKEW_MS,
  LOGIN_LIMITS,
  assessLogin,
  assessThrottle,
  clientAddress,
  lockedCode,
  waitFromCode,
  lockedMessage,
  throttleKey,
  type AttemptAt,
} from "@/lib/auth/login-throttle";

// The sign-in rate limit and lockout: the rules, with the time passed in.
const MIN = 60_000;
const NOW = Date.UTC(2026, 10, 5, 12, 0, 0);
const fail = (minutesAgo: number): AttemptAt => ({ at: NOW - minutesAgo * MIN, success: false });
const ok = (minutesAgo: number): AttemptAt => ({ at: NOW - minutesAgo * MIN, success: true });
const rule = LOGIN_LIMITS.account;
const account = (a: AttemptAt[], now = NOW) =>
  assessThrottle(a, rule, now, { resetOnSuccess: true });
const address = (a: AttemptAt[], now = NOW) =>
  assessThrottle(a, LOGIN_LIMITS.address, now, { resetOnSuccess: false });

describe("the account rule", () => {
  it("allows four failures and blocks the fifth", () => {
    expect(account([fail(4), fail(3), fail(2), fail(1)]).blocked).toBe(false);
    const r = account([fail(5), fail(4), fail(3), fail(2), fail(1)]);
    expect(r.blocked).toBe(true);
    expect(r.failures).toBe(5);
  });

  it("the wait runs from the NEWEST failure", () => {
    const r = account([fail(9), fail(8), fail(7), fail(6), fail(2)]);
    expect(r.retryAfterMs).toBe(13 * MIN); // the newest failure was 2 minutes ago: 15 - 2
    expect(account([fail(14), fail(13), fail(12), fail(11), fail(10)]).retryAfterMs).toBe(5 * MIN); // 15 - 10
  });

  it("is unblocked once the lock has run out, with the old failures out of the window too", () => {
    const old = [fail(30), fail(29), fail(28), fail(27), fail(26)];
    expect(account(old)).toMatchObject({ blocked: false, failures: 0 });
    // Exactly at the end of the lock: free.
    const edge = [fail(15), fail(15), fail(15), fail(15), fail(15)];
    expect(account(edge).blocked).toBe(false);
    // One millisecond before: still locked.
    expect(account(edge, NOW - 1).blocked).toBe(true);
  });

  it("a successful sign-in clears the failures before it", () => {
    expect(account([fail(8), fail(7), fail(6), fail(5), ok(4), fail(3), fail(2)]).blocked).toBe(
      false
    );
    expect(account([fail(8), fail(7), fail(6), fail(5), ok(4), fail(3), fail(2)]).failures).toBe(2);
    // Failures AFTER the success count again.
    expect(account([ok(10), fail(5), fail(4), fail(3), fail(2), fail(1)]).blocked).toBe(true);
  });

  it("counts an attempt stamped a hair ahead of now (same millisecond), ignores one from far in the future", () => {
    const ahead = (ms: number): AttemptAt => ({ at: NOW + ms, success: false });
    const five = (last: AttemptAt) => [fail(4), fail(3), fail(2), fail(1), last];
    expect(account(five(ahead(1))).blocked).toBe(true); // the race that let a fast sixth try through
    expect(account(five(ahead(CLOCK_SKEW_MS))).blocked).toBe(true);
    expect(account(five(ahead(CLOCK_SKEW_MS))).retryAfterMs).toBeLessThanOrEqual(rule.lockMs); // never told to wait longer than the lock
    expect(account(five(ahead(CLOCK_SKEW_MS + 1))).blocked).toBe(false); // a clock that really moved
    expect(account([{ at: NOW + MIN, success: false }, fail(1)]).failures).toBe(1);
    expect(account([fail(16), fail(16), fail(16), fail(16), fail(16)]).failures).toBe(0);
  });
});

describe("the address rule", () => {
  const many = (n: number, minutesAgo = 1) => Array.from({ length: n }, () => fail(minutesAgo));

  it("blocks after thirty failures from one address, whatever the accounts", () => {
    expect(address(many(29)).blocked).toBe(false);
    expect(address(many(30)).blocked).toBe(true);
  });

  it("a success does not clear it: a machine that gets one right among many wrong is still guessing", () => {
    expect(address([...many(30), ok(0)]).blocked).toBe(true);
  });
});

describe("both together", () => {
  it("allows when neither blocks", () => {
    expect(assessLogin({ forEmail: [fail(1)], forAddress: [fail(1)] }, NOW)).toEqual({
      allowed: true,
      reason: null,
      retryAfterMs: 0,
    });
  });

  it("names the rule that blocks, and the longer wait wins", () => {
    const five = [fail(5), fail(4), fail(3), fail(2), fail(1)];
    expect(assessLogin({ forEmail: five, forAddress: [] }, NOW)).toMatchObject({
      allowed: false,
      reason: "account",
      retryAfterMs: 14 * MIN,
    });
    const thirty = Array.from({ length: 30 }, () => fail(10));
    expect(assessLogin({ forEmail: [], forAddress: thirty }, NOW)).toMatchObject({
      allowed: false,
      reason: "address",
      retryAfterMs: 5 * MIN,
    });
    expect(assessLogin({ forEmail: five, forAddress: thirty }, NOW).reason).toBe("account");
  });

  it("through the combined rule too: one success among thirty failures does not free the address", () => {
    const thirty = Array.from({ length: 30 }, () => fail(10));
    expect(assessLogin({ forEmail: [], forAddress: [...thirty, ok(1)] }, NOW).allowed).toBe(false);
    // ... while the same success DOES free the account.
    const five = [fail(5), fail(4), fail(3), fail(2)];
    expect(
      assessLogin({ forEmail: [...five, ok(1), fail(0.5)], forAddress: [] }, NOW).allowed
    ).toBe(true);
  });
});

describe("the code a refused sign-in carries, and the wait read back from it", () => {
  it("round-trips: the wait in the code is the wait to tell the person, rounded up to whole seconds", () => {
    expect(lockedCode(15 * MIN)).toBe("locked_900");
    expect(lockedCode(1)).toBe("locked_1");
    expect(waitFromCode(lockedCode(15 * MIN))).toBe(15 * MIN);
    expect(waitFromCode("locked_61")).toBe(61_000);
  });

  it("any other error code is not a lock: a wrong password stays 'Invalid email or password'", () => {
    for (const code of [
      "credentials",
      "CredentialsSignin",
      "",
      undefined,
      null,
      7,
      "locked_",
      "locked_x",
      "locked_-5",
      "xlocked_5",
      "locked_5x",
      "locked_1234567",
    ])
      expect(waitFromCode(code), String(code)).toBeNull();
  });
});

describe("the words and the keys", () => {
  it("tells the wait in minutes, rounded UP, never zero", () => {
    expect(lockedMessage(15 * MIN)).toBe(
      "Too many failed sign-in attempts. Try again in 15 minutes."
    );
    expect(lockedMessage(14 * MIN + 1)).toBe(
      "Too many failed sign-in attempts. Try again in 15 minutes."
    );
    expect(lockedMessage(MIN)).toBe("Too many failed sign-in attempts. Try again in 1 minute.");
    expect(lockedMessage(1)).toBe("Too many failed sign-in attempts. Try again in 1 minute.");
  });

  it("keys an email the same however it is typed, and bounds it", () => {
    expect(throttleKey("  Sam@Example.COM ")).toBe("sam@example.com");
    expect(throttleKey("a".repeat(500)).length).toBe(254);
  });

  it("takes the caller's address from the proxy headers, the first one, or 'unknown'", () => {
    const h = (o: Record<string, string>) => ({ get: (n: string) => o[n] ?? null });
    expect(clientAddress(h({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientAddress(h({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientAddress(h({}))).toBe("unknown");
    expect(clientAddress(null)).toBe("unknown");
    expect(clientAddress(h({ "x-forwarded-for": "x".repeat(200) })).length).toBe(64);
  });
});
