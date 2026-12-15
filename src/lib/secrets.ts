// Secrets kept in the database (a connector's OAuth tokens or key) are sealed with AES-256-GCM, bound
// to the row they belong to, so a copy of the database file alone gives nothing away.
// The key is SECRETS_KEY (32 bytes, hex or base64) if set; otherwise it is derived from
// CLERK_SECRET_KEY, so a deployment needs no new setting. Changing that key means connectors must be
// signed in to again (their secrets can no longer be read, and are treated as missing).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

let cached: Buffer | null = null;

function key(): Buffer {
  if (cached) return cached;
  const raw = process.env.SECRETS_KEY?.trim();
  if (raw) {
    const k = Buffer.from(raw, /^[0-9a-f]{64}$/i.test(raw) ? "hex" : "base64");
    if (k.length !== 32) throw new Error("SECRETS_KEY must be 32 bytes, written in hex or base64.");
    cached = k;
  } else {
    const clerk = process.env.CLERK_SECRET_KEY;
    if (!clerk) throw new Error("No key to protect connector secrets with: set SECRETS_KEY or CLERK_SECRET_KEY.");
    cached = Buffer.from(hkdfSync("sha256", clerk, "quirq-chat", "connector secrets v1", 32));
  }
  return cached;
}

/** Seals a value for one place (`context`, e.g. the row's user and id): it opens only there. */
export function seal(value: unknown, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context, "utf8"));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64")}`;
}

/** The sealed value, or null if there is none or it can't be opened (another key, another row). */
export function unseal<T>(sealed: string, context: string): T | null {
  if (!sealed.startsWith("v1.")) return null;
  try {
    const raw = Buffer.from(sealed.slice(3), "base64");
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAAD(Buffer.from(context, "utf8"));
    decipher.setAuthTag(raw.subarray(12, 28));
    const text = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
