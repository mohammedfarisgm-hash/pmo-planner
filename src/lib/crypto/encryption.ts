import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";

/**
 * AES-256-GCM encryption for secrets at rest (AI provider API keys, etc.).
 *
 * Key source: `ENCRYPTION_KEY` env var. Accepts either:
 *  - a 64-char hex string (32 bytes), or
 *  - any other string, which is normalized via SHA-256 into a 32-byte key.
 *
 * Ciphertext format (single string, safe to store in a `String` column):
 *   base64(iv) + "." + base64(authTag) + "." + base64(ciphertext)
 */

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // 96-bit nonce recommended for GCM

function getKey(): Buffer {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) {
    throw new Error(
      "ENCRYPTION_KEY is not set. Generate one with `openssl rand -hex 32` and set it in your environment."
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, "hex");
  }
  // Fallback: derive a stable 32-byte key from any provided string so local
  ///dev setups with a non-hex ENCRYPTION_KEY still work deterministically.
  return createHash("sha256").update(raw, "utf8").digest();
}

export function encrypt(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv.toString("base64"), authTag.toString("base64"), encrypted.toString("base64")].join(
    "."
  );
}

export function decrypt(payload: string): string {
  const key = getKey();
  const [ivB64, tagB64, dataB64] = payload.split(".");
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed ciphertext payload");
  }
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const data = Buffer.from(dataB64, "base64");
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
}

/** Encrypts a JSON-serializable credentials object into a single string column. */
export function encryptJson(value: unknown): string {
  return encrypt(JSON.stringify(value));
}

export function decryptJson<T>(payload: string): T {
  return JSON.parse(decrypt(payload)) as T;
}

/**
 * Masks a secret for display in the UI, e.g. "sk-ab...wxyz". Never send the
 * real decrypted value to the client after initial save.
 */
export function maskSecret(secret: string, visibleChars = 4): string {
  if (secret.length <= visibleChars * 2) {
    return "*".repeat(secret.length);
  }
  return `${secret.slice(0, visibleChars)}...${secret.slice(-visibleChars)}`;
}
