// GET /api/uploads/<id>: a photo or clip, only for the person who sent it (?poster: a clip's still).
// Answers byte ranges, which browsers use to play and seek video (Safari plays nothing without them).
// DELETE /api/uploads/<id>: takes back an upload that hasn't been sent yet.
import { auth } from "@clerk/nextjs/server";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { discardUpload, fileFor } from "@/lib/attachments";

type Ctx = { params: Promise<{ id: string }> };
const notFound = () => Response.json({ error: "No such file." }, { status: 404 });

export async function GET(req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const f = fileFor(userId, (await params).id, new URL(req.url).searchParams.has("poster"));
  if (!f) return notFound();
  const headers: Record<string, string> = {
    "Content-Type": f.mime,
    "Accept-Ranges": "bytes",
    // The file under an id never changes; only its owner's browser keeps it.
    "Cache-Control": "private, max-age=31536000, immutable",
    "Content-Disposition": "inline",
    "X-Content-Type-Options": "nosniff",
  };
  let start = 0;
  let end = f.size - 1;
  let status = 200;
  const range = req.headers.get("range");
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (m && (m[1] || m[2]) && f.size > 0) {
    if (m[1]) {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), f.size - 1) : f.size - 1;
    } else {
      start = Math.max(0, f.size - Number(m[2])); // the last N bytes
    }
    if (start > end || start >= f.size) {
      return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${f.size}` } });
    }
    status = 206;
    headers["Content-Range"] = `bytes ${start}-${end}/${f.size}`;
  }
  headers["Content-Length"] = String(f.size === 0 ? 0 : end - start + 1);
  if (req.method === "HEAD" || f.size === 0) return new Response(null, { status, headers });
  const stream = Readable.toWeb(createReadStream(f.path, { start, end })) as ReadableStream<Uint8Array>;
  return new Response(stream, { status, headers });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  return (await discardUpload(userId, (await params).id)) ? Response.json({ ok: true }) : notFound();
}
