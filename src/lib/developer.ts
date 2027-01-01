// The Developers page's server side: whose keys (the user's own, or a team's they belong to), making and revoking
// inference keys, and plans. Keys are Clerk API keys with the scope `inference`; the gateway checks them with Clerk.
// A key's secret leaves this server once, in the answer that made it.
import { clerkClient } from "@clerk/nextjs/server";
import { KEY_NAME, SCOPE, keyFor, planOf } from "./key";

export const MAX_LIVE_KEYS = 5; // per owner, not counting the key quirq chat uses for the user's chats
export const MAX_NEW_PER_DAY = 10; // keys one person makes in 24 hours, revoked ones too (Clerk bills each)
export const EXPIRY_DAYS = [30, 90, 365] as const;
const CHAT_KEYS = new Set([KEY_NAME, "xo-chat"]);
const MODEL_SCOPE = "model:";

/** Whose keys: the user themself, or a team (a Clerk organization) they are in. Admins of a team manage its keys. */
export type Owner = { id: string; name: string; kind: "personal" | "team"; canManage: boolean; plan: string };

export type KeyView = {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
  expiration: number | null;
  models: string[]; // empty: every model
  plan: string;
  chat: boolean; // the key quirq chat uses for the user's chats
  createdBy: string | null;
};

export class DevError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** The user and every team they belong to. */
export async function ownersOf(userId: string): Promise<Owner[]> {
  const clerk = await clerkClient();
  const [user, memberships] = await Promise.all([
    clerk.users.getUser(userId),
    clerk.users.getOrganizationMembershipList({ userId, limit: 100 }).catch(() => ({ data: [] })),
  ]);
  const teams: Owner[] = memberships.data.map((m) => ({
    id: m.organization.id,
    name: m.organization.name,
    kind: "team",
    canManage: m.role === "org:admin",
    plan: planOf(m.organization.publicMetadata as Record<string, unknown> | undefined),
  }));
  teams.sort((a, b) => a.name.localeCompare(b.name));
  return [{ id: userId, name: "Personal", kind: "personal", canManage: true, plan: planOf(user.publicMetadata) }, ...teams];
}

/** The owner if the user may see it (`manage`: and change its keys); else a DevError. */
export async function ownerFor(userId: string, ownerId: string | null, manage = false): Promise<Owner> {
  const owners = await ownersOf(userId);
  const owner = owners.find((o) => o.id === (ownerId || userId));
  if (!owner) throw new DevError(404, "You are not in that team.");
  if (manage && !owner.canManage) throw new DevError(403, "Only the team's admins can make or revoke its keys.");
  return owner;
}

const isInference = (scopes: string[] | null | undefined) => (scopes ?? []).includes(SCOPE);

function view(k: {
  id: string; name: string; createdAt: number; lastUsedAt: number | null; expiration: number | null;
  scopes: string[]; claims: Record<string, unknown> | null; createdBy: string | null; subject: string;
}): KeyView {
  const plan = typeof k.claims?.plan === "string" ? k.claims.plan : "free";
  return {
    id: k.id,
    name: k.name,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    expiration: k.expiration,
    models: (k.scopes ?? []).filter((s) => s.startsWith(MODEL_SCOPE)).map((s) => s.slice(MODEL_SCOPE.length)),
    plan,
    chat: k.subject.startsWith("user_") && CHAT_KEYS.has(k.name),
    createdBy: k.createdBy,
  };
}

/** The owner's live inference keys, newest first. xo's own login keys (no `inference` scope) are left out. */
export async function listKeys(owner: Owner): Promise<KeyView[]> {
  const clerk = await clerkClient();
  const { data } = await clerk.apiKeys.list({ subject: owner.id, limit: 100 });
  return data.filter((k) => !k.revoked && !k.expired && isInference(k.scopes)).map(view).sort((a, b) => b.createdAt - a.createdAt);
}

/** Makes a key for the owner. Returns it with its secret, which is never shown again. */
export async function createKey(
  userId: string,
  owner: Owner,
  o: { name: string; days: number | null; models: string[]; known: string[] },
): Promise<{ key: KeyView; secret: string }> {
  const name = o.name.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) throw new DevError(400, "Give the key a name, such as the app that will use it.");
  if (CHAT_KEYS.has(name)) throw new DevError(400, `"${name}" is the name of quirq chat's own key; pick another.`);
  if (o.days !== null && !(EXPIRY_DAYS as readonly number[]).includes(o.days)) throw new DevError(400, "Expiry is never, or 30, 90 or 365 days.");
  const models = [...new Set(o.models)];
  const unknown = models.filter((m) => !o.known.includes(m));
  if (unknown.length) throw new DevError(400, `No model called ${unknown.join(", ")} is served now.`);

  const clerk = await clerkClient();
  const live = (await listKeys(owner)).filter((k) => !k.chat);
  if (live.length >= MAX_LIVE_KEYS) throw new DevError(409, `${owner.kind === "team" ? "This team has" : "You have"} ${MAX_LIVE_KEYS} keys already. Revoke one first.`);
  // keys this person made in the last day, revoked and expired ones too, for themself and for their teams
  const since = Date.now() - 86_400_000;
  const subjects = [...new Set([userId, owner.id])];
  const lists = await Promise.all(subjects.map((subject) => clerk.apiKeys.list({ subject, includeInvalid: true, limit: 100 })));
  const today = lists.flatMap((l) => l.data).filter((k) => k.createdBy === userId && k.createdAt >= since && !CHAT_KEYS.has(k.name));
  if (today.length >= MAX_NEW_PER_DAY) throw new DevError(429, `You made ${MAX_NEW_PER_DAY} keys in the last 24 hours. Try again tomorrow.`);

  const made = await clerk.apiKeys.create({
    name,
    subject: owner.id,
    createdBy: userId,
    description: "Made on quirq chat's Developers page.",
    scopes: [SCOPE, ...models.map((m) => MODEL_SCOPE + m)],
    claims: { plan: owner.plan },
    secondsUntilExpiration: o.days === null ? null : o.days * 86_400,
  });
  if (!made.secret) throw new DevError(502, "Clerk did not return the new key.");
  return { key: view(made), secret: made.secret };
}

/** Revokes one of the owner's inference keys. quirq chat's own key is left alone: it would only be made again. */
export async function revokeKey(userId: string, owner: Owner, keyId: string): Promise<void> {
  const key = (await listKeys(owner)).find((k) => k.id === keyId);
  if (!key) throw new DevError(404, "No such key, or it is already revoked.");
  if (key.chat) throw new DevError(400, "quirq chat uses this key for your chats, so it stays.");
  const clerk = await clerkClient();
  await clerk.apiKeys.revoke({ apiKeyId: keyId, revocationReason: `Revoked on the Developers page by ${userId}` });
}

const teamSecrets = new Map<string, { secret: string; at: number }>();

/**
 * A key to read the owner's usage at the gateway with (usage is counted per user or team, across all their keys):
 * the user's own chat key, or any live key of the team. null: the team has no key, so nothing to read.
 */
export async function readingKey(owner: Owner, fresh = false): Promise<string | null> {
  if (owner.kind === "personal") return keyFor(owner.id, fresh);
  const known = teamSecrets.get(owner.id);
  if (known && !fresh && Date.now() - known.at < 10 * 60_000) return known.secret;
  teamSecrets.delete(owner.id);
  const clerk = await clerkClient();
  for (const k of await listKeys(owner)) {
    const { secret } = await clerk.apiKeys.getSecret(k.id).catch(() => ({ secret: "" }));
    if (secret) {
      teamSecrets.set(owner.id, { secret, at: Date.now() });
      return secret;
    }
  }
  return null;
}

/**
 * Moves a user (user_...) or team (org_...) to a plan: their public metadata `plan`, which new keys copy, and the
 * plan claim of every inference key they have now. The gateway picks the new limits up within a minute.
 */
export async function setPlan(subject: string, plan: string): Promise<{ keys: number }> {
  const clerk = await clerkClient();
  if (subject.startsWith("org_")) await clerk.organizations.updateOrganizationMetadata(subject, { publicMetadata: { plan } });
  else if (subject.startsWith("user_")) await clerk.users.updateUserMetadata(subject, { publicMetadata: { plan } });
  else throw new DevError(400, "A plan belongs to a user (user_...) or a team (org_...).");
  const { data } = await clerk.apiKeys.list({ subject, limit: 100 });
  let keys = 0;
  for (const k of data) {
    if (k.revoked || k.expired || !isInference(k.scopes)) continue;
    await clerk.apiKeys.update({ apiKeyId: k.id, subject, claims: { ...(k.claims ?? {}), plan } });
    keys++;
  }
  teamSecrets.delete(subject);
  return { keys };
}
