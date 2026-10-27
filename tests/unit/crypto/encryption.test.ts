import { describe, expect, it } from "vitest";
import { decrypt, decryptJson, encrypt, encryptJson, maskSecret } from "@/lib/crypto/encryption";

describe("encryption", () => {
  it("round-trips a plaintext string", () => {
    const plaintext = "sk-ant-super-secret-key-12345";
    const ciphertext = encrypt(plaintext);
    expect(ciphertext).not.toContain(plaintext);
    expect(decrypt(ciphertext)).toBe(plaintext);
  });

  it("produces different ciphertext for the same plaintext (random IV)", () => {
    const a = encrypt("same-value");
    const b = encrypt("same-value");
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe("same-value");
    expect(decrypt(b)).toBe("same-value");
  });

  it("round-trips a JSON credentials object", () => {
    const creds = { apiKey: "abc123", region: "us-east-1" };
    const ciphertext = encryptJson(creds);
    expect(decryptJson(ciphertext)).toEqual(creds);
  });

  it("throws on tampered ciphertext (auth tag mismatch)", () => {
    const ciphertext = encrypt("hello world");
    const [iv, tag, data] = ciphertext.split(".");
    const tampered = [iv, tag, data.slice(0, -2) + "AA"].join(".");
    expect(() => decrypt(tampered)).toThrow();
  });

  it("masks a secret, keeping only a few chars at each end", () => {
    expect(maskSecret("sk-ant-1234567890abcdef")).toBe("sk-a...cdef");
  });

  it("masks short secrets fully", () => {
    expect(maskSecret("abcd")).toBe("****");
  });
});
