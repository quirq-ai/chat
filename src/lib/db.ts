// Conversations and messages, in one SQLite file under DATA_DIR (a persistent disk on Launchpad).
// Every query is scoped by the signed-in user's id, so one user can never read another's chats.
import type { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export type Role = "user" | "assistant";
export type Status = "done" | "stopped" | "error";
/** What the user was showing quirq as they asked, in voice mode: their camera, their screen, or nothing. */
export type Shown = "" | "camera" | "screen";
export type AttachmentKind = "image" | "video";
/**
 * A photo or clip the user sent with a message (lib/attachments keeps the file). duration and fullDuration are
 * seconds, for clips: fullDuration is the length of the video it was cut from, when it was longer.
 */
export type Attachment = {
  id: string;
  kind: AttachmentKind;
  mime: string;
  name: string;
  bytes: number;
  width: number;
  height: number;
  duration: number;
  fullDuration: number;
  poster: boolean;
  /** For clips: whether speech in it was written down for the model. */
  transcribed: boolean;
};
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
  shown: Shown;
  attachments: Attachment[];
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
  // Added with video in voice mode: 'camera' or 'screen' when the user asked while showing it (no pictures are kept).
  if (!columns.some((c) => c.name === "shown")) d.exec("ALTER TABLE messages ADD COLUMN shown TEXT NOT NULL DEFAULT ''");
  // Photos and clips sent with a message. A row is made when the file is uploaded (message_id NULL) and
  // joined to its message when that is sent. Files live in DATA_DIR/uploads (lib/attachments).
  // transcript: for clips, the speech in it with timestamps ('' none heard; NULL not written down).
  d.exec(`
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL,
      mime TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      bytes INTEGER NOT NULL,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      duration REAL NOT NULL DEFAULT 0,
      full_duration REAL NOT NULL DEFAULT 0,
      poster INTEGER NOT NULL DEFAULT 0,
      transcript TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS attachments_by_message ON attachments (message_id, position);
    CREATE INDEX IF NOT EXISTS attachments_by_user ON attachments (user_id, created_at);
  `);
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
  // Requests to move to another plan, made on the Developers page and decided by an admin in chat-admin.
  // status: pending, approved, declined or cancelled (by the user). At most one pending per user.
  d.exec(`
    CREATE TABLE IF NOT EXISTS plan_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL,
      from_plan TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      reply TEXT NOT NULL DEFAULT '',
      decided_by TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      decided_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS plan_requests_by_user ON plan_requests (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS plan_requests_by_status ON plan_requests (status, created_at);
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
  const rows = plain<Omit<MessageRow, "steps" | "attachments"> & { steps: string }>(
    d.prepare("SELECT id, role, content, reasoning, model, status, steps, shown FROM messages WHERE conversation_id = ? ORDER BY id").all(id),
  );
  const media = attachmentsOf(id);
  return { ...conv, messages: rows.map((m) => ({ ...m, steps: parseSteps(m.steps), attachments: media.get(m.id) ?? [] })) };
}

const ATTACHMENT_COLUMNS = `a.id, a.message_id AS messageId, a.kind, a.mime, a.name, a.bytes, a.width, a.height, a.duration,
  a.full_duration AS fullDuration, a.poster, (a.transcript IS NOT NULL AND a.transcript != '') AS transcribed`;

/** The photos and clips of a conversation's messages, by message id, in the order they were sent. */
function attachmentsOf(conversationId: string): Map<number, Attachment[]> {
  const rows = plain<Omit<Attachment, "poster" | "transcribed"> & { messageId: number; poster: number; transcribed: number }>(
    open()
      .prepare(
        `SELECT ${ATTACHMENT_COLUMNS} FROM attachments a JOIN messages m ON m.id = a.message_id
         WHERE m.conversation_id = ? ORDER BY a.message_id, a.position`,
      )
      .all(conversationId),
  );
  const out = new Map<number, Attachment[]>();
  for (const { messageId, poster, transcribed, ...a } of rows) {
    const list = out.get(messageId) ?? [];
    list.push({ ...a, poster: Boolean(poster), transcribed: Boolean(transcribed) });
    out.set(messageId, list);
  }
  return out;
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
  m: { role: Role; content: string; reasoning?: string; model?: string | null; status?: Status; steps?: Step[]; shown?: Shown },
): number {
  const d = open();
  const now = Date.now();
  const r = d
    .prepare(
      "INSERT INTO messages (conversation_id, role, content, reasoning, model, status, steps, shown, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(conversationId, m.role, m.content, m.reasoning ?? "", m.model ?? null, m.status ?? "done", JSON.stringify(m.steps ?? []), m.shown ?? "", now);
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

// ---- admin: read-only, across all users (only the admin API in app/api/admin uses these) ----
export type AdminConversationRow = {
  id: string; userId: string; title: string; model: string | null; createdAt: number; updatedAt: number;
  messages: number; userMessages: number;
};
export type AdminMessageRow = MessageRow & { createdAt: number };
export type AdminUserRow = { userId: string; conversations: number; userMessages: number; firstAt: number; lastAt: number };

/** Conversations, most recently active first. `q` matches the title or any message's text; `before` pages on updatedAt. */
export function adminConversations(o: { userId?: string; q?: string; before?: number; limit?: number }): AdminConversationRow[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (o.userId) { where.push("c.user_id = ?"); args.push(o.userId); }
  if (o.before) { where.push("c.updated_at < ?"); args.push(o.before); }
  if (o.q) {
    where.push("(c.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages s WHERE s.conversation_id = c.id AND s.content LIKE ? ESCAPE '\\'))");
    const like = `%${o.q.replace(/[\\%_]/g, (ch) => "\\" + ch)}%`;
    args.push(like, like);
  }
  const limit = Math.max(1, Math.min(o.limit ?? 50, 200));
  return plain<AdminConversationRow>(
    open()
      .prepare(
        `SELECT c.id, c.user_id AS userId, c.title, c.model, c.created_at AS createdAt, c.updated_at AS updatedAt,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messages,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.role = 'user') AS userMessages
         FROM conversations c ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY c.updated_at DESC LIMIT ?`,
      )
      .all(...args, limit),
  );
}

/** One conversation with every message, whoever it belongs to. */
export function adminConversation(id: string): (AdminConversationRow & { messageList: AdminMessageRow[] }) | null {
  const [conv] = adminConversationsById(id);
  if (!conv) return null;
  const rows = plain<Omit<AdminMessageRow, "steps" | "attachments"> & { steps: string }>(
    open()
      .prepare("SELECT id, role, content, reasoning, model, status, steps, shown, created_at AS createdAt FROM messages WHERE conversation_id = ? ORDER BY id")
      .all(id),
  );
  // What was attached (kind, size, length), not the files: the admin API has no way to serve them.
  const media = attachmentsOf(id);
  return { ...conv, messageList: rows.map((m) => ({ ...m, steps: parseSteps(m.steps), attachments: media.get(m.id) ?? [] })) };
}

function adminConversationsById(id: string): AdminConversationRow[] {
  return plain<AdminConversationRow>(
    open()
      .prepare(
        `SELECT c.id, c.user_id AS userId, c.title, c.model, c.created_at AS createdAt, c.updated_at AS updatedAt,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messages,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.role = 'user') AS userMessages
         FROM conversations c WHERE c.id = ?`,
      )
      .all(id),
  );
}

/** Every user who has a conversation: how many, how many messages they sent, first and last activity. */
export function adminUsers(): AdminUserRow[] {
  return plain<AdminUserRow>(
    open()
      .prepare(
        `SELECT c.user_id AS userId, COUNT(DISTINCT c.id) AS conversations,
           COUNT(m.id) AS userMessages, MIN(c.created_at) AS firstAt, MAX(c.updated_at) AS lastAt
         FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
         GROUP BY c.user_id ORDER BY lastAt DESC`,
      )
      .all(),
  );
}

// ---- plan requests ----
export type PlanRequestStatus = "pending" | "approved" | "declined" | "cancelled";
export type PlanRequest = {
  id: string;
  userId: string;
  email: string;
  name: string;
  plan: string;
  fromPlan: string;
  note: string;
  status: PlanRequestStatus;
  reply: string;
  decidedBy: string;
  createdAt: number;
  decidedAt: number | null;
};
const PLAN_REQUEST_COLUMNS = `id, user_id AS userId, email, name, plan, from_plan AS fromPlan, note, status, reply,
  decided_by AS decidedBy, created_at AS createdAt, decided_at AS decidedAt`;
const NOTE_MAX = 1000;

/** The user's latest plan request, pending or decided. */
export function latestPlanRequest(userId: string): PlanRequest | null {
  const row = open()
    .prepare(`SELECT ${PLAN_REQUEST_COLUMNS} FROM plan_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(userId);
  return row ? { ...(row as PlanRequest) } : null;
}

/** A new pending request, or null when the user already has one pending. */
export function createPlanRequest(r: { userId: string; email: string; name: string; plan: string; fromPlan: string; note: string }): PlanRequest | null {
  const d = open();
  if (d.prepare("SELECT 1 FROM plan_requests WHERE user_id = ? AND status = 'pending'").get(r.userId)) return null;
  const id = randomUUID();
  d.prepare(
    `INSERT INTO plan_requests (id, user_id, email, name, plan, from_plan, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, r.userId, r.email, r.name, r.plan, r.fromPlan, r.note.trim().slice(0, NOTE_MAX), Date.now());
  return latestPlanRequest(r.userId);
}

/** Withdraws the user's pending request. */
export function cancelPlanRequest(userId: string): boolean {
  const r = open()
    .prepare("UPDATE plan_requests SET status = 'cancelled', decided_at = ? WHERE user_id = ? AND status = 'pending'")
    .run(Date.now(), userId);
  return Number(r.changes) > 0;
}

/** For chat-admin: requests newest first, all or of one status. */
export function planRequests(status?: PlanRequestStatus, limit = 200): PlanRequest[] {
  const d = open();
  const rows = status
    ? d.prepare(`SELECT ${PLAN_REQUEST_COLUMNS} FROM plan_requests WHERE status = ? ORDER BY created_at DESC LIMIT ?`).all(status, limit)
    : d.prepare(`SELECT ${PLAN_REQUEST_COLUMNS} FROM plan_requests ORDER BY created_at DESC LIMIT ?`).all(limit);
  return plain<PlanRequest>(rows);
}

export function planRequest(id: string): PlanRequest | null {
  const row = open().prepare(`SELECT ${PLAN_REQUEST_COLUMNS} FROM plan_requests WHERE id = ?`).get(id);
  return row ? { ...(row as PlanRequest) } : null;
}

/** Records an admin's decision on a pending request; false if it is no longer pending. */
export function decidePlanRequest(id: string, status: "approved" | "declined", by: string, reply: string): boolean {
  const r = open()
    .prepare("UPDATE plan_requests SET status = ?, decided_by = ?, reply = ?, decided_at = ? WHERE id = ? AND status = 'pending'")
    .run(status, by.slice(0, 200), reply.trim().slice(0, NOTE_MAX), Date.now(), id);
  return Number(r.changes) > 0;
}
