// Limits for photos and clips in the chat, shared by the browser (which prepares the files) and the
// server (which checks them). No Node imports here: the browser bundles this file.

/** Photos and clips on one message, and how many of those may be clips. */
export const MAX_PER_MESSAGE = 6;
export const MAX_CLIPS_PER_MESSAGE = 3;
/** A clip is cut to its first MAX_CLIP_SECONDS. A minute of video is about 12,000 tokens for Qwen4. */
export const MAX_CLIP_SECONDS = 60;
/** Photos are scaled so their longer side is at most this, and saved as JPEG. */
export const PHOTO_EDGE = 2048;
/** Clips are scaled so their longer side is at most this, at most CLIP_FPS frames a second. */
export const CLIP_EDGE = 720;
export const CLIP_FPS = 24;

/** What the server takes, after the browser has made the files small. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_CLIP_BYTES = 32 * 1024 * 1024;
export const MAX_POSTER_BYTES = 1024 * 1024;
/** A clip the browser can't convert is sent as it is, if it is no bigger than this. */
export const MAX_RAW_CLIP_BYTES = 25 * 1024 * 1024;
/** All the photos and clips one person keeps (they go when the chat is deleted). */
export const MAX_USER_BYTES = 500 * 1024 * 1024;

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
