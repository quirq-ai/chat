// What the Developers page says about each model the gateway serves. Models it does not know get a plain card
// from their name; the list itself always comes from the gateway (GET /v1/models).
export type Kind = "chat" | "transcription" | "speech" | "embedding";
export type ModelInfo = { kind: Kind; title: string; about: string; abilities: string[]; endpoint: string; example: string };

const KNOWN: Record<string, Omit<ModelInfo, "example">> = {
  "qwen4-35b-a3b": {
    kind: "chat",
    title: "Qwen4 35B-A3B",
    about:
      "The main model: a mixture of experts with 35 billion parameters, of which 3 billion work on each token, so it answers quickly. It thinks before it answers; reasoning_effort sets how long (none, low, high or xhigh).",
    abilities: ["Chat", "Streaming", "Tool calling", "Sees images and video", "Reasoning levels"],
    endpoint: "/chat/completions",
  },
  "whisper-large-v3-turbo": {
    kind: "transcription",
    title: "Whisper large v3 turbo",
    about: "Speech to text in about 100 languages. response_format verbose_json adds timestamps for each part.",
    abilities: ["Speech to text", "Many languages", "Timestamps"],
    endpoint: "/audio/transcriptions",
  },
  "whisper-hinglish": {
    kind: "transcription",
    title: "Whisper Hinglish",
    about: "Speech to text tuned for Hindi and English mixed in one sentence, as many people in India speak.",
    abilities: ["Speech to text", "Hindi and English mixed"],
    endpoint: "/audio/transcriptions",
  },
  maya: {
    kind: "speech",
    title: "Maya",
    about: "Text to speech with voices that speak Hindi and English mixed, with Hindi numbers and times said as words.",
    abilities: ["Text to speech", "Hindi and English mixed"],
    endpoint: "/audio/speech",
  },
  "bge-m3": {
    kind: "embedding",
    title: "BGE-M3",
    about: "Turns text into vectors, for search by meaning across many languages.",
    abilities: ["Embeddings", "Many languages"],
    endpoint: "/embeddings",
  },
  kokoro: {
    kind: "speech",
    title: "Kokoro",
    about: "Text to speech with natural voices, such as af_heart, af_bella and am_adam, in mp3, wav, opus, flac, aac or pcm.",
    abilities: ["Text to speech", "Many voices"],
    endpoint: "/audio/speech",
  },
};

const GUESS: [RegExp, Kind, string, string][] = [
  [/whisper|transcri|parakeet/i, "transcription", "Speech to text.", "/audio/transcriptions"],
  [/kokoro|tts|speech|maya|piper/i, "speech", "Text to speech.", "/audio/speech"],
  [/embed|bge|e5-|gte-/i, "embedding", "Turns text into vectors for search and similarity.", "/embeddings"],
];

const EXAMPLE: Record<Kind, string> = { chat: "chat", transcription: "stt", speech: "tts", embedding: "" };

export function infoFor(id: string): ModelInfo {
  const known = KNOWN[id];
  if (known) return { ...known, example: EXAMPLE[known.kind] };
  const g = GUESS.find(([re]) => re.test(id));
  const [kind, about, endpoint] = g ? [g[1], g[2], g[3]] : (["chat", "A chat model.", "/chat/completions"] as const);
  return { kind, title: id, about, abilities: [], endpoint, example: EXAMPLE[kind] };
}

export const KIND_LABEL: Record<Kind, string> = {
  chat: "Chat",
  transcription: "Speech to text",
  speech: "Text to speech",
  embedding: "Embeddings",
};
