"use client";
// Photos and clips in the chat: picking them (button, paste, drop), making them small in the browser,
// uploading them (/api/uploads) before the message is sent, and showing them in the conversation.
//
// Photos are drawn onto a canvas at most PHOTO_EDGE on the longer side and saved as JPEG, which also leaves
// out their EXIF data (where and when they were taken). Clips are converted with Mediabunny (WebCodecs, in
// the browser; loaded only when a clip is picked) to an MP4 at most CLIP_EDGE, CLIP_FPS and
// MAX_CLIP_SECONDS (longer ones are cut), with a still for the chat. A browser that can't convert a clip
// sends it as it is, when it is small and short enough.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Attachment } from "@/lib/db";
import {
  CLIP_EDGE,
  CLIP_FPS,
  clock,
  MAX_CLIP_SECONDS,
  MAX_CLIPS_PER_MESSAGE,
  MAX_PER_MESSAGE,
  MAX_RAW_CLIP_BYTES,
  PHOTO_EDGE,
} from "@/lib/media-limits";
import { AlertIcon, CloseIcon, PlayIcon } from "./Icons";

export type Pending = {
  key: string;
  kind: "image" | "video";
  name: string;
  state: "preparing" | "uploading" | "ready" | "error";
  /** 0 to 1, of the current state. */
  progress: number;
  /** An object URL: the photo, or a clip's still. */
  preview?: string;
  duration?: number;
  error?: string;
  attachment?: Attachment;
};

/** A refusal in words for the person. */
class Refused extends Error {}

const POSTER_EDGE = 480;
const CLIP_BITRATE = 1_000_000;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|3gp)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i;

export const kindOf = (f: File): Pending["kind"] | null =>
  f.type.startsWith("image/") || (!f.type && IMAGE_EXT.test(f.name))
    ? "image"
    : f.type.startsWith("video/") || (!f.type && VIDEO_EXT.test(f.name))
      ? "video"
      : null;

const even = (n: number) => Math.max(2, 2 * Math.round(n / 2));
const fit = (w: number, h: number, edge: number) => {
  const s = Math.min(1, edge / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
};
const megabytes = (n: number) => `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;

function canvasBlob(canvas: HTMLCanvasElement | OffscreenCanvas, type: string, quality: number): Promise<Blob> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture could not be saved."))), type, quality),
  );
}

// ---- photos ----

async function decodePhoto(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } catch {
      throw new Refused(`${file.name || "This photo"} can't be opened in this browser. Save it as JPEG or PNG and try again.`);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

async function preparePhoto(file: File) {
  const src = await decodePhoto(file);
  const w0 = src instanceof HTMLImageElement ? src.naturalWidth : src.width;
  const h0 = src instanceof HTMLImageElement ? src.naturalHeight : src.height;
  const { width, height } = fit(w0, h0, PHOTO_EDGE);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // transparent parts would turn black in a JPEG
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(src, 0, 0, width, height);
  if ("close" in src) src.close();
  return { blob: await canvasBlob(canvas, "image/jpeg", 0.88), width, height };
}

// ---- clips ----

type Clip = { blob: Blob; poster: Blob | null; width: number; height: number; duration: number; fullDuration: number };

async function prepareClip(file: File, onProgress: (p: number) => void): Promise<Clip> {
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") return asItIs(file);
  let mb: typeof import("mediabunny");
  try {
    mb = await import("mediabunny");
  } catch {
    return asItIs(file);
  }
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    let track;
    try {
      track = await input.getPrimaryVideoTrack();
    } catch {
      return asItIs(file); // a container Mediabunny can't read
    }
    if (!track) throw new Refused(`${file.name || "This file"} has no video in it.`);
    if (!(await track.canDecode())) return asItIs(file);
    const full = await input.computeDuration();
    const end = Math.min(full, MAX_CLIP_SECONDS);
    const size = fit(track.displayWidth, track.displayHeight, CLIP_EDGE);
    const width = even(size.width);
    const height = even(size.height);
    const fps = (await track.computePacketStats(120)).averagePacketRate;
    const quality = new mb.Quality({ bitrate: CLIP_BITRATE });
    const codec = await mb.getFirstEncodableVideoCodec(["avc", "vp9", "av1"], { width, height, quality });
    if (!codec) return asItIs(file);
    const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() });
    const conversion = await mb.Conversion.init({
      input,
      output,
      tracks: "primary",
      showWarnings: false,
      // Rotation is drawn into the frames: the model's video reader ignores rotation metadata.
      video: { width, height, fit: "fill", codec, quality, allowTransformationMetadata: false, ...(fps > CLIP_FPS + 1 ? { frameRate: CLIP_FPS } : {}) },
      ...(end < full - 0.05 ? { trim: { start: 0, end } } : {}),
    });
    if (!conversion.isValid) return asItIs(file);
    conversion.onProgress = (p) => onProgress(p);
    await conversion.execute();
    const buffer = (output.target as InstanceType<typeof mb.BufferTarget>).buffer;
    if (!buffer) throw new Error("The clip came out empty.");
    let poster: Blob | null = null;
    try {
      const p = fit(width, height, POSTER_EDGE);
      const sink = new mb.CanvasSink(track, { width: even(p.width), height: even(p.height), fit: "fill" });
      const frame = (await sink.getCanvas(Math.min(0.5, end / 2))) ?? (await sink.getCanvas(0));
      if (frame) poster = await canvasBlob(frame.canvas, "image/jpeg", 0.8);
    } catch {
      /* no still: the chat shows the clip without one */
    }
    return { blob: new Blob([buffer], { type: "video/mp4" }), poster, width, height, duration: end, fullDuration: full };
  } finally {
    input.dispose();
  }
}

/** A clip this browser can't convert: sent as it is, if small and short enough. */
async function asItIs(file: File): Promise<Clip> {
  if (file.size > MAX_RAW_CLIP_BYTES) {
    throw new Refused(
      `This browser can't make ${file.name || "this clip"} smaller, and it is too big to send as it is (${megabytes(file.size)}; at most ${megabytes(MAX_RAW_CLIP_BYTES)}). Try a shorter clip, or another browser.`,
    );
  }
  const meta = await peek(file);
  if (meta.duration > MAX_CLIP_SECONDS + 1) {
    throw new Refused(`${file.name || "This clip"} is ${clock(meta.duration)} long, and this browser can't cut it. Clips can be up to ${MAX_CLIP_SECONDS} seconds.`);
  }
  return { blob: file, poster: meta.poster, width: meta.width, height: meta.height, duration: meta.duration, fullDuration: meta.duration };
}

/** A clip's length, size and a still, from a <video> element; zeros and no still when it can't play here. */
function peek(file: File): Promise<{ duration: number; width: number; height: number; poster: Blob | null }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    let settled = false;
    const done = (poster: Blob | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve({ duration: Number.isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight, poster });
    };
    const timer = setTimeout(() => done(null), 8000);
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.onerror = () => done(null);
    v.onloadedmetadata = () => {
      v.currentTime = Math.min(0.5, (Number.isFinite(v.duration) ? v.duration : 1) / 2);
    };
    v.onseeked = () => {
      try {
        const p = fit(v.videoWidth, v.videoHeight, POSTER_EDGE);
        const c = document.createElement("canvas");
        c.width = p.width;
        c.height = p.height;
        c.getContext("2d")!.drawImage(v, 0, 0, p.width, p.height);
        canvasBlob(c, "image/jpeg", 0.8).then(done, () => done(null));
      } catch {
        done(null);
      }
    };
    v.src = url;
  });
}

// ---- upload ----

function upload(form: FormData, onProgress: (p: number) => void, signal: AbortSignal): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/uploads");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: { attachment?: Attachment; error?: string } | null = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status === 200 && body?.attachment) resolve(body.attachment);
      else reject(new Refused(body?.error || `The upload failed (the server answered ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Refused("The upload failed. Check your connection and try again."));
    xhr.onabort = () => reject(new DOMException("Stopped", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

// ---- the files waiting to be sent ----

let seq = 0;

/** The photos and clips picked for the next message, prepared and uploaded as soon as they are picked. */
export function useAttachments() {
  const [items, setItems] = useState<Pending[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const jobs = useRef(new Map<string, AbortController>());
  // Clips are converted one at a time: each one keeps the video decoder and encoder busy.
  const clipQueue = useRef<Promise<unknown>>(Promise.resolve());

  const patch = useCallback((key: string, p: Partial<Pending>) => {
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...p } : i)));
  }, []);

  const work = useCallback(
    async (key: string, kind: Pending["kind"], file: File, signal: AbortSignal) => {
      try {
        const form = new FormData();
        if (kind === "image") {
          const p = await preparePhoto(file);
          if (signal.aborted) return;
          patch(key, { preview: URL.createObjectURL(p.blob) });
          form.set("file", p.blob, (file.name || "photo").replace(/\.[^.]*$/, "") + ".jpg");
          form.set("width", String(p.width));
          form.set("height", String(p.height));
        } else {
          const run = clipQueue.current.then(() => (signal.aborted ? null : prepareClip(file, (progress) => patch(key, { progress }))));
          clipQueue.current = run.catch(() => undefined);
          const clip = await run;
          if (!clip || signal.aborted) return;
          patch(key, { preview: clip.poster ? URL.createObjectURL(clip.poster) : undefined, duration: clip.duration });
          form.set("file", clip.blob, clip.blob === file ? file.name || "clip" : (file.name || "clip").replace(/\.[^.]*$/, "") + ".mp4");
          if (clip.poster) form.set("poster", clip.poster, "poster.jpg");
          form.set("width", String(clip.width));
          form.set("height", String(clip.height));
          form.set("duration", String(clip.duration));
          form.set("fullDuration", String(clip.fullDuration));
        }
        form.set("name", file.name || "");
        patch(key, { state: "uploading", progress: 0 });
        const attachment = await upload(form, (progress) => patch(key, { progress }), signal);
        if (signal.aborted) return;
        patch(key, { state: "ready", progress: 1, attachment });
      } catch (e) {
        if (signal.aborted) return;
        if (!(e instanceof Refused)) console.warn("quirq: could not prepare", file.name, e);
        patch(key, {
          state: "error",
          error: e instanceof Refused ? e.message : `${file.name || "This file"} could not be prepared (${(e as Error).message || "unknown error"}).`,
        });
      } finally {
        jobs.current.delete(key);
      }
    },
    [patch],
  );

  const add = useCallback(
    (files: Iterable<File>) => {
      const now = itemsRef.current;
      let total = now.length;
      let clips = now.filter((i) => i.kind === "video").length;
      const added: Pending[] = [];
      const refused: string[] = [];
      for (const file of files) {
        const kind = kindOf(file);
        if (!kind) {
          refused.push(`${file.name || "That file"} isn't a photo or a clip.`);
          continue;
        }
        if (total >= MAX_PER_MESSAGE) {
          refused.push(`At most ${MAX_PER_MESSAGE} photos and clips go with one message.`);
          break;
        }
        if (kind === "video" && clips >= MAX_CLIPS_PER_MESSAGE) {
          refused.push(`At most ${MAX_CLIPS_PER_MESSAGE} clips go with one message.`);
          continue;
        }
        total++;
        if (kind === "video") clips++;
        const key = `f${Date.now().toString(36)}${(seq++).toString(36)}`;
        const ctrl = new AbortController();
        jobs.current.set(key, ctrl);
        added.push({ key, kind, name: file.name || (kind === "image" ? "Photo" : "Clip"), state: "preparing", progress: 0 });
        queueMicrotask(() => void work(key, kind, file, ctrl.signal));
      }
      setNotice(refused.length ? [...new Set(refused)].join(" ") : null);
      if (added.length) setItems((list) => [...list, ...added]);
    },
    [work],
  );

  const remove = useCallback((key: string) => {
    const item = itemsRef.current.find((i) => i.key === key);
    jobs.current.get(key)?.abort();
    jobs.current.delete(key);
    if (item?.preview) URL.revokeObjectURL(item.preview);
    if (item?.attachment) void fetch(`/api/uploads/${item.attachment.id}`, { method: "DELETE" }).catch(() => undefined);
    setNotice(null);
    setItems((list) => list.filter((i) => i.key !== key));
  }, []);

  /** Hands over what is ready to send, and empties the tray. */
  const take = useCallback((): Attachment[] => {
    const ready = itemsRef.current.flatMap((i) => (i.state === "ready" && i.attachment ? [i.attachment] : []));
    for (const i of itemsRef.current) if (i.preview) URL.revokeObjectURL(i.preview);
    setItems([]);
    setNotice(null);
    return ready;
  }, []);

  useEffect(
    () => () => {
      for (const c of jobs.current.values()) c.abort();
    },
    [],
  );

  const busy = items.some((i) => i.state === "preparing" || i.state === "uploading");
  const failed = items.some((i) => i.state === "error");
  return { items, notice, add, remove, take, busy, failed };
}

// ---- views ----

function progressLabel(i: Pending): string {
  const pct = `${Math.round(i.progress * 100)}%`;
  if (i.state === "preparing") return i.kind === "video" ? (i.progress > 0 ? `Shrinking ${pct}` : "Reading…") : "Preparing…";
  if (i.kind === "video" && i.progress >= 1) return "Listening…"; // the server writes down what is said
  return `Uploading ${pct}`;
}

/** The photos and clips waiting in the composer. */
export function AttachmentTray({ items, notice, onRemove }: { items: Pending[]; notice: string | null; onRemove: (key: string) => void }) {
  const errors = items.flatMap((i) => (i.error ? [i.error] : []));
  if (!items.length && !notice) return null;
  return (
    <div className="tray-wrap">
      {items.length > 0 && (
        <ul className="tray" aria-label="Photos and clips to send">
          {items.map((i) => (
            <li key={i.key} className={`tray-item tray-item--${i.state}`} title={i.error ?? i.name}>
              {i.preview ? <img src={i.preview} alt="" /> : <span className="tray-blank">{i.kind === "video" && <PlayIcon size={18} />}</span>}
              {i.kind === "video" && i.state === "ready" && i.duration != null && (
                <span className="tray-badge">
                  <PlayIcon size={9} />
                  {clock(i.duration)}
                </span>
              )}
              {(i.state === "preparing" || i.state === "uploading") && (
                <span className="tray-progress" aria-live="polite">
                  <span className="spinner" aria-hidden="true" />
                  <span>{progressLabel(i)}</span>
                </span>
              )}
              {i.state === "error" && (
                <span className="tray-failed" aria-hidden="true">
                  <AlertIcon size={18} />
                </span>
              )}
              <button type="button" className="tray-remove" onClick={() => onRemove(i.key)} aria-label={`Remove ${i.name}`} title="Remove">
                <CloseIcon size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {(errors.length > 0 || notice) && (
        <p className="tray-note" role="alert">
          {[...errors, ...(notice ? [notice] : [])].join(" ")}
        </p>
      )}
    </div>
  );
}

export const fileUrl = (a: Attachment, poster = false) => `/api/uploads/${a.id}${poster ? "?poster" : ""}`;

/** The photos and clips of a sent message. */
export function MessageMedia({ items, onOpen }: { items: Attachment[]; onOpen: (a: Attachment) => void }) {
  return (
    <div className={`msg-media${items.length === 1 ? " msg-media--one" : ""}`}>
      {items.map((a) =>
        a.kind === "image" ? (
          <button key={a.id} type="button" className="media-photo" onClick={() => onOpen(a)} aria-label="Open the photo">
            <img src={fileUrl(a)} alt={a.name || "Photo"} width={a.width || undefined} height={a.height || undefined} loading="lazy" decoding="async" />
          </button>
        ) : (
          <div key={a.id} className="media-clip">
            <video
              src={fileUrl(a)}
              poster={a.poster ? fileUrl(a, true) : undefined}
              width={a.width || undefined}
              height={a.height || undefined}
              controls
              playsInline
              preload="metadata"
              aria-label={a.name || "Clip"}
            />
            <span className="media-badge" title={a.fullDuration ? `quirq was sent the first ${clock(a.duration)} of this ${clock(a.fullDuration)} clip` : undefined}>
              {a.fullDuration ? `First ${clock(a.duration)} of ${clock(a.fullDuration)}` : clock(a.duration)}
            </span>
          </div>
        ),
      )}
    </div>
  );
}

/** A photo, large, over the page. Escape, the close button or a click outside closes it. */
export function Lightbox({ item, onClose }: { item: Attachment; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      before?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={item.name || "Photo"} onClick={onClose}>
      <img src={fileUrl(item)} alt={item.name || "Photo"} onClick={(e) => e.stopPropagation()} />
      <button ref={closeRef} type="button" className="icon-btn lightbox-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
        <CloseIcon size={18} />
      </button>
    </div>
  );
}
