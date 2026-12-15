// Conversations and messages, in one SQLite file under DATA_DIR (a persistent disk on Launchpad).
// Every query is scoped by the signed-in user's id, so one user can never read another's chats.
import type { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export type Role = "user" | "assistant";
export type Status = "done" | "stopped" | "error";
export type ConversationRow = { id: string; title: string; model: string | null; updatedAt: number };
/**
 * One tool call in an answer: what the model asked for and what it got back. A connector's tool also
 * names the connector, and, when it asked first, what the user decided.
 */
export type ToolCallRecord = {
  id: string;
  name: string;
  args: string;
  label: string;
  ok: boolean;
  result: string;
  connector?: string;
  approval?: Approval;
};
/** allowed / always: the user said yes (always: and not to ask again); denied; expired: no answer in time. */
export type Approval = "allowed" | "always" | "denied" | "expired";
/** One round of an answer that used tools: the words the model wrote first (often none), then its calls. */
export type Step = { text: string; calls: ToolCallRecord[] };
export type MessageRow = {
  id: number;
  role: Role;
  content: string;
  reasoning: string;
  model: string | null;
  status: Status;
  steps: Step[];
};
export type Conversation = ConversationRow & { messages: MessageRow[] };

const TITLE_MAX = 80;

let db: DatabaseSync | null = null;

/** The database, for the other stores (lib/connectors). */
export function database(): DatabaseSync {
  return open();
}

function open(): DatabaseSync {
  if (db) return db;
  const dir = process.env.DATA_DIR || join(process.cwd(), "data");
  mkdirSync(dir, { recursive: true });
  // getBuiltinModule keeps the bundler from trying to resolve node:sqlite itself.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const d = new DatabaseSync(join(dir, "xo-chat.db"));
  d.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      model TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS conversations_by_user ON conversations (user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      reasoning TEXT NOT NULL DEFAULT '',
      model TEXT,
      status TEXT NOT NULL DEFAULT 'done',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, id);
  `);
  // Added with tool calling: the tool rounds of an answer, as JSON (Step[]).
  const columns = d.prepare("PRAGMA table_info(messages)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "steps")) d.exec("ALTER TABLE messages ADD COLUMN steps TEXT NOT NULL DEFAULT '[]'");
  // Connectors: MCP servers a user added (lib/connectors). `secret` is sealed (lib/secrets): a key, or
  // OAuth tokens and the client registration. `tools` is the server's tool list as last read.
  d.exec(`
    CREATE TABLE IF NOT EXISTS connectors (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      url TEXT NOT NULL,
      transport TEXT NOT NULL DEFAULT 'auto',
      auth TEXT NOT NULL DEFAULT 'oauth',
      secret TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'new',
      error TEXT NOT NULL DEFAULT '',
      tools TEXT NOT NULL DEFAULT '[]',
      permissions TEXT NOT NULL DEFAULT '{}',
      info TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      checked_at INTEGER NOT NULL DEFAULT 0,
      UNIQUE (user_id, slug)
    );
    CREATE INDEX IF NOT EXISTS connectors_by_user ON connectors (user_id, created_at);
    CREATE TABLE IF NOT EXISTS connector_sign_ins (
      state TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
      redirect_url TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  db = d;
  return d;
}

// node:sqlite hands back null-prototype rows; React only passes plain objects to the browser.
const plain = <T>(rows: unknown[]) => rows.map((r) => ({ ...(r as object) })) as T[];

export const cleanTitle = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) || "New chat";

export function listConversations(userId: string): ConversationRow[] {
  return plain<ConversationRow>(
    open()
      .prepare("SELECT id, title, model, updated_at AS updatedAt FROM conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 500")
      .all(userId),
  );
}

export function getConversation(userId: string, id: string): Conversation | null {
  const d = open();
  const conv = d
    .prepare("SELECT id, title, model, updated_at AS updatedAt FROM conversations WHERE id = ? AND user_id = ?")
    .get(id, userId) as ConversationRow | undefined;
  if (!conv) return null;
  const rows = plain<Omit<MessageRow, "steps"> & { steps: string }>(
    d.prepare("SELECT id, role, content, reasoning, model, status, steps FROM messages WHERE conversation_id = ? ORDER BY id").all(id),
  );
  return { ...conv, messages: rows.map((m) => ({ ...m, steps: parseSteps(m.steps) })) };
}

export function createConversation(userId: string, title: string, model: string | null): string {
  const id = randomUUID();
  const now = Date.now();
  open()
    .prepare("INSERT INTO conversations (id, user_id, title, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, userId, cleanTitle(title), model, now, now);
  return id;
}

export function renameConversation(userId: string, id: string, title: string): boolean {
  const r = open().prepare("UPDATE conversations SET title = ? WHERE id = ? AND user_id = ?").run(cleanTitle(title), id, userId);
  return r.changes > 0;
}

export function deleteConversation(userId: string, id: string): boolean {
  const r = open().prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?").run(id, userId);
  return r.changes > 0;
}

/** Adds a message to a conversation the caller has already checked belongs to the user. */
export function addMessage(
  conversationId: string,
  m: { role: Role; content: string; reasoning?: string; model?: string | null; status?: Status; steps?: Step[] },
): number {
  const d = open();
  const now = Date.now();
  const r = d
    .prepare(
      "INSERT INTO messages (conversation_id, role, content, reasoning, model, status, steps, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(conversationId, m.role, m.content, m.reasoning ?? "", m.model ?? null, m.status ?? "done", JSON.stringify(m.steps ?? []), now);
  d.prepare("UPDATE conversations SET updated_at = ?, model = COALESCE(?, model) WHERE id = ?").run(now, m.model ?? null, conversationId);
  return Number(r.lastInsertRowid);
}

/** Drops the answers after the last question, so it can be asked again. */
export function dropTrailingAnswers(conversationId: string): void {
  open()
    .prepare(
      `DELETE FROM messages WHERE conversation_id = ? AND role = 'assistant'
       AND id > COALESCE((SELECT MAX(id) FROM messages WHERE conversation_id = ? AND role = 'user'), 0)`,
    )
    .run(conversationId, conversationId);
}

function parseSteps(raw: string): Step[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
