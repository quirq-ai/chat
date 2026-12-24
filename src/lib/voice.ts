// Voice mode: the browser talks to the gateway's realtime API (/v1/realtime) directly, so speech
// takes the shortest path to the GPU. This server only mints a single-use client secret for it,
// with the user's own key, and saves each finished exchange in the conversation.
import { BASE_URL, errorOf, gatewayFetch } from "@/lib/inference";

export const VOICE_MODEL = process.env.VOICE_MODEL || "qwen4-35b-a3b";
const CONTEXT_CHARS = 8_000; // of the conversation so far, given to the voice model
const PER_MESSAGE = 1_200;

const PROMPT =
  "You are quirq, a friendly voice assistant in the quirq chat app. You are talking with the user out loud: " +
  "everything you write is read aloud, so write the way people speak. Use plain sentences, with no markdown, " +
  "lists, headings, emojis, code or links. Keep replies short, one to three sentences, unless the user asks for " +
  "more. Reply in the language the user speaks. If you did not catch what the user said, ask them briefly to repeat it. " +
  "The user can turn on their camera or share their screen: then their words come with a picture of what it shows " +
  "right now. Answer about it as if you are looking at it together, and describe it only as much as the question needs.";

export function voiceInstructions(o: { today: string; timeZone: string; earlier: { role: string; content: string }[] }) {
  let context = "";
  for (const m of [...o.earlier].reverse()) {
    if (!m.content.trim()) continue;
    const line = `${m.role === "user" ? "User" : "You"}: ${m.content.replace(/\s+/g, " ").trim().slice(0, PER_MESSAGE)}\n`;
    if (context.length + line.length > CONTEXT_CHARS) break;
    context = line + context;
  }
  return (
    `${PROMPT}\n\nToday is ${o.today} where the user is (time zone ${o.timeZone}).` +
    (context ? `\n\nThe conversation so far, typed in the chat before the user switched to voice:\n${context}` : "")
  );
}

export type VoiceSession = { url: string; clientSecret: string; expiresAt: number };

export async function mintVoiceSession(key: string, instructions: string): Promise<VoiceSession> {
  const res = await gatewayFetch(key, "/realtime/sessions", {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      model: VOICE_MODEL,
      reasoning_effort: "none",
      instructions,
      voice: "af_heart",
      max_tokens: 400,
      turn_detection: { type: "server_vad" },
    }),
  });
  if (!res.ok) throw await errorOf(res);
  const body = (await res.json()) as { client_secret: { value: string; expires_at: number } };
  return {
    url: `${BASE_URL.replace(/^http/, "ws")}/realtime`,
    clientSecret: body.client_secret.value,
    expiresAt: body.client_secret.expires_at,
  };
}
