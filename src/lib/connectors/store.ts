// Connectors as stored: one row per MCP server a user added, scoped by the user's id in every query.
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import { randomUUID } from "node:crypto";
import { database } from "@/lib/db";
import { seal, unseal } from "@/lib/secrets";

/** allow: runs when the model calls it. ask: the user confirms each call in the chat. off: not offered. */
export type Permission = "allow" | "ask" | "off";
export type ConnectorStatus = "new" | "ok" | "needs_auth" | "error";
/** oauth: no key given; the server is signed in to if it asks. header: the user gave a key to send. */
export type AuthMode = "oauth" | "header";
export type Transport = "auto" | "http" | "sse";

/** A tool as the server described it, cut down to what the model and the person need. */
export type CachedTool = {
  name: string;
  title: string;
  description: string;
  schema: Record<string, unknown>;
  readOnly: boolean;
  destructive: boolean;
};

/** What is sealed in the row: the key to send, or the OAuth registration, tokens and sign-in state. */
export type Secret = {
  header?: { name: string; value: string };
  client?: OAuthClientInformationMixed;
  /** The redirect URL the client was registered with: a registration is only reused for the same one. */
  redirectUrl?: string;
  tokens?: OAuthTokens;
  verifier?: string;
  discovery?: OAuthDiscoveryState;
};

export type ServerInfo = { name?: string; title?: string; version?: string };

export type ConnectorRow = {
  id: string;
  userId: string;
  name: string;
  slug: string;
  url: string;
  transport: Transport;
  auth: AuthMode;
  enabled: boolean;
  status: ConnectorStatus;
  error: string;
  tools: CachedTool[];
  permissions: Record<string, Permission>;
  info: ServerInfo;
  createdAt: number;
  updatedAt: number;
  checkedAt: number;
  secret: string; // sealed; read it with readSecret
};

const COLUMNS = `id, user_id AS userId, name, slug, url, transport, auth, enabled, status, error, tools, permissions, info,
  created_at AS createdAt, updated_at AS updatedAt, checked_at AS checkedAt, secret`;

type Raw = Omit<ConnectorRow, "enabled" | "tools" | "permissions" | "info"> & { enabled: number; tools: string; permissions: string; info: string };

function parse<T>(raw: string, fallback: T): T {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

const toRow = (r: Raw): ConnectorRow => ({
  ...r,
  enabled: Boolean(r.enabled),
  tools: parse<CachedTool[]>(r.tools, []),
  permissions: parse<Record<string, Permission>>(r.permissions, {}),
  info: parse<ServerInfo>(r.info, {}),
});

export function listConnectors(userId: string): ConnectorRow[] {
  const rows = database().prepare(`SELECT ${COLUMNS} FROM connectors WHERE user_id = ? ORDER BY created_at`).all(userId);
  return rows.map((r) => toRow({ ...(r as Raw) }));
}

export function getConnector(userId: string, id: string): ConnectorRow | null {
  const r = database().prepare(`SELECT ${COLUMNS} FROM connectors WHERE id = ? AND user_id = ?`).get(id, userId);
  return r ? toRow({ ...(r as Raw) }) : null;
}

export function countConnectors(userId: string): number {
  const r = database().prepare("SELECT COUNT(*) AS n FROM connectors WHERE user_id = ?").get(userId) as { n: number };
  return r.n;
}

/** A short lowercase name for the connector's tools ("deepwiki" → deepwiki__ask_question), unique for the user. */
function uniqueSlug(userId: string, name: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 20) || "connector";
  const taken = new Set(
    (database().prepare("SELECT slug FROM connectors WHERE user_id = ?").all(userId) as { slug: string }[]).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}_${i}`)) return `${base}_${i}`;
}

export function createConnector(userId: string, c: { name: string; url: string; auth: AuthMode; secret: Secret }): ConnectorRow {
  const id = randomUUID();
  const now = Date.now();
  database()
    .prepare(
      "INSERT INTO connectors (id, user_id, name, slug, url, auth, secret, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(id, userId, c.name, uniqueSlug(userId, c.name), c.url, c.auth, seal(c.secret, context(userId, id)), now, now);
  return getConnector(userId, id)!;
}

type Fields = Partial<Pick<ConnectorRow, "name" | "transport" | "enabled" | "status" | "error" | "tools" | "permissions" | "info" | "checkedAt">>;

export function updateConnector(userId: string, id: string, f: Fields): void {
  const sets: string[] = [];
  const values: (string | number)[] = [];
  const put = (col: string, v: string | number) => (sets.push(`${col} = ?`), values.push(v));
  if (f.name !== undefined) put("name", f.name);
  if (f.transport !== undefined) put("transport", f.transport);
  if (f.enabled !== undefined) put("enabled", f.enabled ? 1 : 0);
  if (f.status !== undefined) put("status", f.status);
  if (f.error !== undefined) put("error", f.error.slice(0, 500));
  if (f.tools !== undefined) put("tools", JSON.stringify(f.tools));
  if (f.permissions !== undefined) put("permissions", JSON.stringify(f.permissions));
  if (f.info !== undefined) put("info", JSON.stringify(f.info));
  if (f.checkedAt !== undefined) put("checked_at", f.checkedAt);
  put("updated_at", Date.now());
  database()
    .prepare(`UPDATE connectors SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`)
    .run(...values, id, userId);
}

export function deleteConnector(userId: string, id: string): boolean {
  return database().prepare("DELETE FROM connectors WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
}

const context = (userId: string, id: string) => `connector:${userId}:${id}`;

export function readSecret(row: Pick<ConnectorRow, "userId" | "id" | "secret">): Secret {
  return unseal<Secret>(row.secret, context(row.userId, row.id)) ?? {};
}

/** Changes the sealed secret: reads the stored one fresh, so changes made meanwhile aren't lost. */
export function changeSecret(userId: string, id: string, change: (s: Secret) => Secret): Secret {
  const d = database();
  const r = d.prepare("SELECT secret FROM connectors WHERE id = ? AND user_id = ?").get(id, userId) as { secret: string } | undefined;
  if (!r) return {};
  const next = change(unseal<Secret>(r.secret, context(userId, id)) ?? {});
  d.prepare("UPDATE connectors SET secret = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(seal(next, context(userId, id)), Date.now(), id, userId);
  return next;
}

// Sign-ins in progress: the OAuth `state` sent to the server, and whose and which connector it is for.
const SIGN_IN_TTL = 15 * 60_000;

export function addSignIn(state: string, userId: string, connectorId: string, redirectUrl: string): void {
  const d = database();
  d.prepare("DELETE FROM connector_sign_ins WHERE created_at < ?").run(Date.now() - SIGN_IN_TTL);
  d.prepare("INSERT INTO connector_sign_ins (state, user_id, connector_id, redirect_url, created_at) VALUES (?, ?, ?, ?, ?)").run(
    state,
    userId,
    connectorId,
    redirectUrl,
    Date.now(),
  );
}

/** The sign-in a `state` belongs to, used up by reading it; null if unknown or too old. */
export function takeSignIn(state: string): { userId: string; connectorId: string; redirectUrl: string } | null {
  const d = database();
  const r = d
    .prepare("SELECT user_id AS userId, connector_id AS connectorId, redirect_url AS redirectUrl, created_at AS createdAt FROM connector_sign_ins WHERE state = ?")
    .get(state) as { userId: string; connectorId: string; redirectUrl: string; createdAt: number } | undefined;
  if (!r) return null;
  d.prepare("DELETE FROM connector_sign_ins WHERE state = ?").run(state);
  if (Date.now() - r.createdAt > SIGN_IN_TTL) return null;
  return { userId: r.userId, connectorId: r.connectorId, redirectUrl: r.redirectUrl };
}

export function permissionOf(row: Pick<ConnectorRow, "permissions">, tool: CachedTool): Permission {
  return row.permissions[tool.name] ?? (tool.readOnly ? "allow" : "ask");
}
