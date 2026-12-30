// Each user chats with their own inference key, a Clerk API key the gateway accepts (scope `inference`).
// On sign-in the app reuses the key the user already has (its own first), or makes one. The secret stays on the server:
// it is kept in memory only and never sent to the browser.
import { clerkClient } from "@clerk/nextjs/server";

export const SCOPE = "inference";
export const KEY_NAME = "quirq-chat";
const OURS = new Set([KEY_NAME, "xo-chat"]); // the app's keys, under its old name too
const PLANS = new Set(["free", "pro"]);

const keys = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

/** The user's plan as the gateway knows it: publicMetadata.plan, else free. */
export function planOf(publicMetadata: Record<string, unknown> | undefined): string {
  const p = publicMetadata?.plan;
  return typeof p === "string" && PLANS.has(p) ? p : "free";
}

/** The user's inference key. `fresh` forgets the one in memory first (after the gateway refused it). */
export async function keyFor(userId: string, fresh = false): Promise<string> {
  if (fresh) keys.delete(userId);
  const known = keys.get(userId);
  if (known) return known;
  let p = pending.get(userId);
  if (!p) {
    p = provision(userId).finally(() => pending.delete(userId));
    pending.set(userId, p);
  }
  const secret = await p;
  keys.set(userId, secret);
  return secret;
}

/** A key for chat: it has the scope, and isn't one an admin limited to certain models (`model:<name>`). */
const fits = (scopes: string[]) => scopes.includes(SCOPE) && !scopes.some((s) => s.startsWith("model:"));

async function provision(userId: string): Promise<string> {
  const clerk = await clerkClient();
  const { data } = await clerk.apiKeys.list({ subject: userId });
  const live = data
    .filter((k) => !k.revoked && !k.expired && fits(k.scopes ?? []))
    .sort((a, b) => Number(OURS.has(b.name)) - Number(OURS.has(a.name)) || b.createdAt - a.createdAt);
  for (const k of live) {
    const { secret } = await clerk.apiKeys.getSecret(k.id);
    if (secret) return secret;
  }
  const user = await clerk.users.getUser(userId);
  const made = await clerk.apiKeys.create({
    name: KEY_NAME,
    subject: userId,
    createdBy: userId,
    description: "Made by quirq chat when you signed in; used for your chats.",
    scopes: [SCOPE],
    claims: { plan: planOf(user.publicMetadata) },
  });
  if (!made.secret) throw new Error("Clerk did not return the new key.");
  return made.secret;
}
