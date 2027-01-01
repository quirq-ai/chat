import { hkdfSync, timingSafeEqual } from "node:crypto";

/**
 * The token the admin dashboard sends to /api/admin/* to read. Changes (plans) take the write token below. CHAT_ADMIN_TOKEN if set, else derived from the Clerk
 * secret key (HKDF-SHA256), so the dashboard, which holds the same key, needs no second secret. The gateway
 * derives its own with "gateway" in place of "chat" (inference repo, gateway/app.py admin_token_for).
 */
export function adminToken(write = false): string | null {
  const explicit = process.env[write ? "CHAT_ADMIN_WRITE_TOKEN" : "CHAT_ADMIN_TOKEN"]?.trim();
  if (explicit) return explicit;
  const secret = process.env.CLERK_SECRET_KEY?.trim();
  if (!secret) return null;
  return Buffer.from(hkdfSync("sha256", secret, "quirq-admin", `chat admin ${write ? "write " : ""}api v1`, 32)).toString("hex");
}

/**
 * null if the request carries the admin token (`write`: the write token), else the response to send (404 with no
 * token set up, else 401). chat-admin derives both the same way (src/lib/upstream.ts tokenFor).
 */
export function adminRefusal(req: Request, write = false): Response | null {
  const token = adminToken(write);
  if (!token) return Response.json({ error: "Not found." }, { status: 404 });
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${token}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return Response.json({ error: "Missing or invalid admin token." }, { status: 401 });
  }
  return null;
}
