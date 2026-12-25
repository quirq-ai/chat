// Photos and clips sent with chat messages: the files, on the app's disk, and their rows (lib/db).
//
// The browser makes them small first (components/Attachments): photos become JPEGs at most PHOTO_EDGE on
// the longer side (which also drops their location data), clips become MP4s at most CLIP_EDGE and
// MAX_CLIP_SECONDS. A file is uploaded as soon as it is picked and kept here, not yet on a message; sending
// the message joins it. Each file is read only by the person who sent it, and goes when the chat is deleted.
// Uploads never sent are removed after a day.
//
// Clips: the model sees a clip's frames but can't hear it, so the speech in it is written down once, at
// upload, by the gateway's speech-to-text (Whisper), and goes to the model next to the clip.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, statSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Attachment, type AttachmentKind, database, deleteConversation } from "./db";
import { BASE_URL } from "./inference";
import { MAX_CLIP_BYTES, MAX_CLIP_SECONDS, MAX_PHOTO_BYTES, MAX_POSTER_BYTES, MAX_USER_BYTES } from "./media-limits";

const TRANSCRIBE_MODEL = process.env.TRANSCRIBE_MODEL || "whisper-large-v3-turbo";
const MAX_PENDING = 30; // uploads not yet on a message, per person
const PENDING_TTL = 24 * 3600_000;

let dir: string | null = null;
function uploads(): string {
  if (dir) return dir;
  dir = join(process.env.DATA_DIR || join(process.cwd(), "data"), "uploads");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}
const ID = /^[0-9a-f-]{36}$/;
const fileOf = (id: string, poster = false) => join(uploads(), poster ? `${id}.poster` : id);

/** The file's real type, from its first bytes: what the server stores and tells the model. */
export function sniff(b: Uint8Array): { kind: AttachmentKind; mime: string } | null {
  const at = (i: number, s: string) => [...s].every((ch, j) => b[i + j] === ch.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "image", mime: "image/jpeg" };
  if (b[0] === 0x89 && at(1, "PNG\r\n\x1a\n")) return { kind: "image", mime: "image/png" };
  if (at(0, "RIFF") && at(8, "WEBP")) return { kind: "image", mime: "image/webp" };
  if (at(0, "GIF87a") || at(0, "GIF89a")) return { kind: "image", mime: "image/gif" };
  if (at(4, "ftyp")) return { kind: "video", mime: at(8, "qt  ") ? "video/quicktime" : "video/mp4" };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: "video", mime: "video/webm" };
  return null;
}

type Row = Omit<Attachment, "poster" | "transcribed"> & {
  userId: string;
  messageId: number | null;
  poster: number;
  transcript: string | null;
};
const COLUMNS = `id, user_id AS userId, message_id AS messageId, kind, mime, name, bytes, width, height, duration,
  full_duration AS fullDuration, poster, transcript`;

const view = (r: Row): Attachment => ({
  id: r.id,
  kind: r.kind,
  mime: r.mime,
  name: r.name,
  bytes: r.bytes,
  width: r.width,
  height: r.height,
  duration: r.duration,
  fullDuration: r.fullDuration,
  poster: Boolean(r.poster),
  transcribed: Boolean(r.transcript),
});

function row(id: string): Row | null {
  if (!ID.test(id)) return null;
  const r = database().prepare(`SELECT ${COLUMNS} FROM attachments WHERE id = ?`).get(id);
  return r ? ({ ...(r as object) } as Row) : null;
}

export class UploadError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const num = (v: unknown, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
};
const cleanName = (name: string) =>
  name.replace(/^.*[\\/]/, "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120);

/** Keeps an uploaded photo or clip (not yet on a message). Throws UploadError with words for the person. */
export async function saveUpload(
  userId: string,
  u: { file: Uint8Array; name: string; width?: unknown; height?: unknown; duration?: unknown; fullDuration?: unknown; poster?: Uint8Array | null },
): Promise<Attachment> {
  sweep();
  const type = sniff(u.file);
  if (!type) throw new UploadError(415, "That file isn't a photo or clip quirq can read (JPEG, PNG, WebP, GIF, MP4, MOV or WebM).");
  const max = type.kind === "image" ? MAX_PHOTO_BYTES : MAX_CLIP_BYTES;
  if (u.file.byteLength > max) throw new UploadError(413, `That ${type.kind === "image" ? "photo" : "clip"} is too big (at most ${max >> 20} MB).`);
  const poster = type.kind === "video" && u.poster && u.poster.byteLength <= MAX_POSTER_BYTES && sniff(u.poster)?.mime === "image/jpeg" ? u.poster : null;

  const d = database();
  const { pending, total } = d
    .prepare("SELECT COUNT(*) FILTER (WHERE message_id IS NULL) AS pending, COALESCE(SUM(bytes), 0) AS total FROM attachments WHERE user_id = ?")
    .get(userId) as { pending: number; total: number };
  if (pending >= MAX_PENDING) throw new UploadError(429, "Too many files waiting to be sent. Send or remove some first.");
  if (total + u.file.byteLength > MAX_USER_BYTES)
    throw new UploadError(413, `Your chats already keep ${MAX_USER_BYTES >> 20} MB of photos and clips. Delete some chats to add more.`);

  const id = randomUUID();
  await writeFile(fileOf(id), u.file, { mode: 0o600 });
  if (poster) await writeFile(fileOf(id, true), poster, { mode: 0o600 });
  const duration = type.kind === "video" ? num(u.duration, MAX_CLIP_SECONDS + 1) : 0;
  const full = type.kind === "video" ? num(u.fullDuration, 24 * 3600) : 0;
  d.prepare(
    `INSERT INTO attachments (id, user_id, kind, mime, name, bytes, width, height, duration, full_duration, poster, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id, userId, type.kind, type.mime, cleanName(u.name), u.file.byteLength,
    Math.round(num(u.width, 100_000)), Math.round(num(u.height, 100_000)), duration, full > duration + 0.5 ? full : 0,
    poster ? 1 : 0, Date.now(),
  );
  return view(row(id)!);
}

/**
 * Writes down the speech in a clip with the gateway's speech-to-text, with a timestamp a line, and keeps
 * it. '' when no speech was heard (or the clip has no sound). Never throws; on failure nothing is kept.
 */
export async function transcribe(id: string, key: string): Promise<boolean> {
  const r = row(id);
  if (!r || r.kind !== "video") return false;
  try {
    const form = new FormData();
    form.set("model", TRANSCRIBE_MODEL);
    form.set("response_format", "verbose_json");
    form.set("file", new Blob([await readFile(fileOf(id))], { type: r.mime }), r.mime === "video/webm" ? "clip.webm" : "clip.mp4");
    const res = await fetch(`${BASE_URL}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(90_000),
      cache: "no-store",
    });
    let text: string;
    if (res.ok) {
      const body = (await res.json()) as { text?: string; segments?: { start: number; text: string }[] };
      const segments = (body.segments ?? []).filter((s) => s.text?.trim());
      text = segments.length
        ? segments.map((s) => `[${clock(s.start)}] ${s.text.trim()}`).join("\n")
        : (body.text ?? "").trim();
    } else {
      // The speech server answers 400 invalid_audio for a clip with no sound track: nothing to hear.
      const body = await res.json().catch(() => null);
      if (res.status !== 400 || body?.error?.code !== "invalid_audio") return false;
      text = "";
    }
    database().prepare("UPDATE attachments SET transcript = ? WHERE id = ?").run(text.slice(0, 20_000), id);
    return Boolean(text);
  } catch {
    return false;
  }
}

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Uploads of this person's that are not on a message yet, in the order asked; null if any isn't. */
export function pendingUploads(userId: string, ids: string[]): Attachment[] | null {
  const out: Attachment[] = [];
  for (const id of ids) {
    const r = row(id);
    if (!r || r.userId !== userId || r.messageId !== null) return null;
    out.push(view(r));
  }
  return out;
}

/** Puts uploads on the message they were sent with. */
export function attachTo(messageId: number, userId: string, ids: string[]): void {
  const st = database().prepare("UPDATE attachments SET message_id = ?, position = ? WHERE id = ? AND user_id = ? AND message_id IS NULL");
  ids.forEach((id, i) => st.run(messageId, i, id, userId));
}

/** What the model is given for an attachment: the file as a data: URL, and for a clip what is said in it. */
export async function forModel(id: string): Promise<{ url: string; transcript: string | null } | null> {
  const r = row(id);
  if (!r) return null;
  try {
    const data = await readFile(fileOf(id));
    return { url: `data:${r.mime};base64,${data.toString("base64")}`, transcript: r.transcript };
  } catch {
    return null;
  }
}

/** The file to send back to its owner (the poster: a still from a clip), or null. */
export function fileFor(userId: string, id: string, poster: boolean): { path: string; mime: string; size: number } | null {
  const r = row(id);
  if (!r || r.userId !== userId || (poster && !r.poster)) return null;
  const path = fileOf(id, poster);
  try {
    return { path, mime: poster ? "image/jpeg" : r.mime, size: statSync(path).size };
  } catch {
    return null;
  }
}

/** Removes an upload the person took back before sending it. */
export async function discardUpload(userId: string, id: string): Promise<boolean> {
  const r = row(id);
  if (!r || r.userId !== userId || r.messageId !== null) return false;
  database().prepare("DELETE FROM attachments WHERE id = ?").run(id);
  await removeFiles([id]);
  return true;
}

/** Deletes a conversation with the photos and clips on its messages. */
export async function deleteConversationAndFiles(userId: string, conversationId: string): Promise<boolean> {
  const ids = (
    database()
      .prepare(
        `SELECT a.id FROM attachments a JOIN messages m ON m.id = a.message_id JOIN conversations c ON c.id = m.conversation_id
         WHERE m.conversation_id = ? AND c.user_id = ?`,
      )
      .all(conversationId, userId) as { id: string }[]
  ).map((r) => r.id);
  if (!deleteConversation(userId, conversationId)) return false; // the rows go with the messages (ON DELETE CASCADE)
  await removeFiles(ids);
  return true;
}

async function removeFiles(ids: string[]) {
  for (const id of ids) {
    await rm(fileOf(id), { force: true });
    await rm(fileOf(id, true), { force: true });
  }
}

let swept = 0;
/**
 * At most once an hour: removes uploads never sent (after a day), and files with no row left (their
 * message was deleted another way, or the app stopped part-way through an upload).
 */
function sweep() {
  if (Date.now() - swept < 3600_000) return;
  swept = Date.now();
  const d = database();
  const stale = (d.prepare("SELECT id FROM attachments WHERE message_id IS NULL AND created_at < ?").all(Date.now() - PENDING_TTL) as { id: string }[]).map((r) => r.id);
  for (const id of stale) d.prepare("DELETE FROM attachments WHERE id = ?").run(id);
  const known = new Set((d.prepare("SELECT id FROM attachments").all() as { id: string }[]).map((r) => r.id));
  const orphans: string[] = [];
  for (const f of readdirSync(uploads())) {
    const id = f.replace(/\.poster$/, "");
    try {
      if (!known.has(id) && Date.now() - statSync(join(uploads(), f)).mtimeMs > 3600_000) orphans.push(id);
    } catch {
      /* gone already */
    }
  }
  void removeFiles([...new Set([...stale, ...orphans])]);
}
