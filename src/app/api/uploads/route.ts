// POST /api/uploads: a photo or clip for the next message (multipart: file, name, and for clips also
// poster (a JPEG still), width, height, duration, fullDuration). The browser has already made it small
// (components/Attachments). Answers {attachment}; the message names it in /api/chat's `attachments`.
// A clip's speech is written down here, once, so it is ready when the question is sent. The answer's
// Server-Timing header says how long that took and what was sent for it (the clip's sound, or the clip).
import { auth } from "@clerk/nextjs/server";
import { saveUpload, transcribe, UploadError } from "@/lib/attachments";
import { keyFor } from "@/lib/key";

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Send the file as multipart/form-data." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof Blob) || file.size === 0) return Response.json({ error: "Attach a file." }, { status: 400 });
  const poster = form.get("poster");
  try {
    const attachment = await saveUpload(userId, {
      file: new Uint8Array(await file.arrayBuffer()),
      name: String(form.get("name") ?? (file instanceof File ? file.name : "")),
      width: form.get("width"),
      height: form.get("height"),
      duration: form.get("duration"),
      fullDuration: form.get("fullDuration"),
      poster: poster instanceof Blob ? new Uint8Array(await poster.arrayBuffer()) : null,
    });
    let timing = "";
    if (attachment.kind === "video") {
      const started = performance.now();
      try {
        const heard = await transcribe(attachment.id, await keyFor(userId));
        attachment.transcribed = heard.transcribed;
        timing = `transcribe;dur=${Math.round(performance.now() - started)};desc="${heard.sent} ${Math.round(heard.bytes / 1024)} KB"`;
      } catch {
        /* no key right now: the clip goes without its words */
      }
    }
    return Response.json({ attachment }, timing ? { headers: { "Server-Timing": timing } } : undefined);
  } catch (e) {
    if (e instanceof UploadError) return Response.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
