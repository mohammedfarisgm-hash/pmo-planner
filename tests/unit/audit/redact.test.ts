import { describe, expect, it } from "vitest";
import { REDACTED, redactSecrets } from "@/lib/audit/audit";

describe("redactSecrets", () => {
  it("redacts credential-like keys at any depth, keeps the rest", () => {
    const out = redactSecrets({
      providerId: "OPENAI",
      enabled: true,
      encryptedCredentials: "abc.def.ghi",
      nested: { apiKey: "sk-live-123", region: "eu", list: [{ password: "p" }] },
      defaultModel: "configured-elsewhere",
    });
    expect(out.encryptedCredentials).toBe(REDACTED);
    expect(out.nested.apiKey).toBe(REDACTED);
    expect(out.nested.list[0].password).toBe(REDACTED);
    expect(out.providerId).toBe("OPENAI");
    expect(out.nested.region).toBe("eu");
    expect(JSON.stringify(out)).not.toContain("sk-live-123");
    expect(JSON.stringify(out)).not.toContain("abc.def.ghi");
  });
  it("redacts passwordHash on user records", () => {
    expect(redactSecrets({ email: "a@b.c", passwordHash: "$2b$..." }).passwordHash).toBe(REDACTED);
  });
  it("leaves null, dates and primitives alone", () => {
    const d = new Date();
    expect(redactSecrets(null)).toBeNull();
    expect(redactSecrets({ at: d }).at).toBe(d);
    expect(redactSecrets(5)).toBe(5);
  });
});
