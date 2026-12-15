// Talking to a connector's MCP server: connecting (Streamable HTTP, or the older HTTP+SSE transport for
// servers that only have that), reading its tools, and calling one. Every request goes through
// publicFetch, so a connector can only reach the public internet.
//
// Connecting costs a few round trips (often 1-3 s), so an open connection is kept for a few minutes
// after its last use and shared by that user's chats. The kept connections are held on globalThis:
// Next.js may load this module more than once (once per route bundle).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult, Tool as McpTool } from "@modelcontextprotocol/sdk/types.js";
import { publicFetch } from "@/lib/tools/fetch";
import { StoredOAuth } from "./oauth";
import { type CachedTool, type ConnectorRow, readSecret, type ServerInfo, type Transport, updateConnector } from "./store";

const IDLE_MS = 5 * 60_000; // a kept connection is closed after this long unused
const CONNECT_MS = 20_000;
export const CALL_MS = 60_000; // one tool call
const MAX_TOOLS_READ = 200;
const MAX_DESCRIPTION = 3_000; // characters of a tool's description kept (they go with every message)
const MAX_SCHEMA = 8_000; // characters of a tool's input schema; a tool with a bigger one is left out

const CLIENT_INFO = { name: "quirq-chat", title: "quirq chat", version: "1.0.0" };

/** The connector needs the person to sign in (again); `url` is where, when the server gave one. */
export class NeedsSignIn extends Error {
  constructor(public url: URL | null) {
    super("This connector needs you to sign in to it.");
  }
}

type Live = { client: Client; usedAt: number; key: string };
type Pool = { live: Map<string, Promise<Live>>; sweeper?: ReturnType<typeof setInterval> };
const g = globalThis as { __quirqConnectorPool?: Pool };
const pool: Pool = (g.__quirqConnectorPool ??= { live: new Map() });
pool.sweeper ??= setInterval(() => {
  for (const [id, p] of pool.live) {
    p.then((l) => Date.now() - l.usedAt > IDLE_MS && drop(id)).catch(() => pool.live.delete(id));
  }
}, 60_000);
pool.sweeper.unref?.();

/** What a kept connection was made with: when any of it changes, it is made again. */
const keyOf = (row: ConnectorRow) => `${row.url}|${row.auth}|${row.secret}`;

/** Closes a kept connection (after the connector changed, or was removed). */
export function drop(id: string): void {
  const p = pool.live.get(id);
  if (!p) return;
  pool.live.delete(id);
  p.then((l) => l.client.close()).catch(() => {});
}

/**
 * Connects to the connector's server. `redirectUrl` is where a sign-in comes back to; throws
 * NeedsSignIn when the server asks for one. Learns which transport the server speaks.
 */
async function connect(row: ConnectorRow, redirectUrl: string): Promise<{ client: Client; transport: Transport }> {
  const secret = readSecret(row);
  const oauth = row.auth === "oauth" ? new StoredOAuth(row.userId, row.id, redirectUrl) : undefined;
  const headers = row.auth === "header" && secret.header ? { [secret.header.name]: secret.header.value } : undefined;
  const opts = { fetch: publicFetch, authProvider: oauth, requestInit: headers ? { headers } : undefined };
  const url = new URL(row.url);

  const attempt = async (transport: "http" | "sse") => {
    const client = new Client(CLIENT_INFO, { capabilities: {} });
    const t = transport === "http" ? new StreamableHTTPClientTransport(url, opts) : new SSEClientTransport(url, opts);
    try {
      await client.connect(t, { timeout: CONNECT_MS });
      return client;
    } catch (e) {
      await client.close().catch(() => {});
      if (e instanceof UnauthorizedError || (oauth?.signInUrl && /unauthori[sz]ed|401/i.test(String((e as Error).message)))) {
        throw new NeedsSignIn(oauth?.signInUrl ?? null);
      }
      throw e;
    }
  };

  if (row.transport === "sse") return { client: await attempt("sse"), transport: "sse" };
  try {
    return { client: await attempt("http"), transport: "http" };
  } catch (e) {
    // Servers made before Streamable HTTP answer its POST with 404 or 405 (some 400): try the old way.
    const status = e instanceof StreamableHTTPError ? e.code : undefined;
    if (row.transport === "auto" && status !== undefined && [400, 404, 405].includes(status)) {
      try {
        return { client: await attempt("sse"), transport: "sse" };
      } catch {
        throw e; // the first answer says more
      }
    }
    throw e;
  }
}

/** A connection to use for a call: a kept one if it is still good, else a new one (kept after). */
async function liveFor(row: ConnectorRow, redirectUrl: string): Promise<Live> {
  const key = keyOf(row);
  const kept = pool.live.get(row.id);
  if (kept) {
    const l = await kept.catch(() => null);
    if (l && l.key === key) return l;
    drop(row.id);
  }
  const p: Promise<Live> = connect(row, redirectUrl).then(({ client, transport }) => {
    if (transport !== row.transport) updateConnector(row.userId, row.id, { transport });
    // The server closed it (an SSE stream ended, say): don't hand it out again.
    client.onclose = () => pool.live.get(row.id) === p && pool.live.delete(row.id);
    return { client, usedAt: Date.now(), key };
  });
  pool.live.set(row.id, p);
  p.catch(() => pool.live.get(row.id) === p && pool.live.delete(row.id));
  return p;
}

/** Connects and reads the server's tools: what adding or refreshing a connector does. */
export async function readTools(row: ConnectorRow, redirectUrl: string): Promise<{ tools: CachedTool[]; info: ServerInfo; left: number }> {
  drop(row.id); // start fresh: settings or the server may have changed
  const live = await liveFor(row, redirectUrl);
  const tools: CachedTool[] = [];
  let left = 0;
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await live.client.listTools(cursor ? { cursor } : {}, { timeout: CONNECT_MS });
    for (const t of res.tools) {
      const c = cached(t);
      if (c && tools.length < MAX_TOOLS_READ) tools.push(c);
      else left++;
    }
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  live.usedAt = Date.now();
  const v = live.client.getServerVersion();
  return { tools, info: { name: v?.name, title: v?.title, version: v?.version }, left };
}

function cached(t: McpTool): CachedTool | null {
  if (!t.name || t.name.length > 128) return null;
  const schema = { ...(t.inputSchema ?? { type: "object" }) } as Record<string, unknown>;
  delete schema.$schema;
  if (JSON.stringify(schema).length > MAX_SCHEMA) return null;
  let description = (t.description ?? "").trim();
  if (description.length > MAX_DESCRIPTION) description = `${description.slice(0, MAX_DESCRIPTION - 1)}…`;
  return {
    name: t.name,
    title: (t.title || t.annotations?.title || "").trim().slice(0, 80),
    description,
    schema,
    readOnly: t.annotations?.readOnlyHint === true,
    destructive: t.annotations?.readOnlyHint !== true && t.annotations?.destructiveHint !== false,
  };
}

/** Calls one tool. Throws NeedsSignIn when the server wants a new sign-in. */
export async function callTool(
  row: ConnectorRow,
  redirectUrl: string,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
): Promise<{ ok: boolean; text: string }> {
  const run = async () => {
    const live = await liveFor(row, redirectUrl);
    live.usedAt = Date.now();
    try {
      const res = (await live.client.callTool({ name, arguments: args }, undefined, { signal, timeout: CALL_MS })) as CallToolResult;
      return textOf(res);
    } finally {
      live.usedAt = Date.now();
    }
  };
  try {
    return await run();
  } catch (e) {
    if (e instanceof UnauthorizedError) throw new NeedsSignIn(null);
    // The server forgot the session (it restarted, say): it didn't run the call, so connect again and
    // call once more. Other failures are not repeated: the call may have done something.
    if (e instanceof StreamableHTTPError && e.code === 404 && !signal.aborted) {
      drop(row.id);
      return await run();
    }
    throw e;
  }
}

/** A tool's result as text for the model (it reads text only). */
function textOf(res: CallToolResult): { ok: boolean; text: string } {
  const parts: string[] = [];
  for (const c of res.content ?? []) {
    if (c.type === "text") parts.push(c.text);
    else if (c.type === "image") parts.push(`[An image (${c.mimeType}): not shown, the model reads text only.]`);
    else if (c.type === "audio") parts.push(`[A sound clip (${c.mimeType}): not shown, the model reads text only.]`);
    else if (c.type === "resource_link") parts.push(`[Link: ${c.name ?? ""} ${c.uri}]`.replace(/\s+\]/, "]"));
    else if (c.type === "resource") {
      const r = c.resource as { uri: string; mimeType?: string; text?: string };
      parts.push(typeof r.text === "string" ? r.text : `[A file, ${r.uri} (${r.mimeType ?? "binary"}): not shown.]`);
    }
  }
  if (!parts.length && res.structuredContent) parts.push(JSON.stringify(res.structuredContent, null, 1));
  const legacy = (res as { toolResult?: unknown }).toolResult;
  if (!parts.length && legacy !== undefined) parts.push(JSON.stringify(legacy));
  return { ok: !res.isError, text: parts.join("\n\n").trim() || "(The tool returned nothing.)" };
}
