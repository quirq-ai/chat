// POST /api/chat: ask the model and stream its answer back as NDJSON events, one JSON object a line:
//   start {conversationId, title, created}   reasoning {text}   text {text}
//   done {messageId, status}   title {title}   error {message}
// The question is saved first; the answer is saved when it ends, also when it was stopped part-way.
import { auth } from "@clerk/nextjs/server";
import {
  addMessage,
  cleanTitle,
  createConversation,
  dropTrailingAnswers,
  getConversation,
  renameConversation,
  type Status,
} from "@/lib/db";
import { keyFor } from "@/lib/key";
import { type ChatMessage, errorOf, gatewayFetch, listModels, titleFor } from "@/lib/inference";

const MAX_QUESTION = 100_000;
const MAX_HISTORY = 400_000; // characters of earlier turns sent along; the oldest are left out past it

type Body = { conversationId?: string; content?: string; model?: string; think?: boolean; regenerate?: boolean };

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = ((await req.json().catch(() => null)) ?? {}) as Body;

  const question = typeof body.content === "string" ? body.content.trim() : "";
  if (!body.regenerate && !question) return Response.json({ error: "Write a message first." }, { status: 400 });
  if (question.length > MAX_QUESTION) return Response.json({ error: "That message is too long." }, { status: 413 });

  let key: string;
  let model: string;
  try {
    key = await keyFor(userId);
    model = typeof body.model === "string" && body.model ? body.model : await defaultModel(key);
  } catch (e) {
    return Response.json({ error: `Could not get your inference key: ${(e as Error).message}` }, { status: 502 });
  }

  let conversationId = typeof body.conversationId === "string" ? body.conversationId : "";
  let created = false;
  if (conversationId) {
    if (!getConversation(userId, conversationId)) return Response.json({ error: "No such conversation." }, { status: 404 });
  } else {
    if (body.regenerate) return Response.json({ error: "Nothing to answer again." }, { status: 400 });
    conversationId = createConversation(userId, question, model);
    created = true;
  }
  if (body.regenerate) dropTrailingAnswers(conversationId);
  else addMessage(conversationId, { role: "user", content: question });

  const conv = getConversation(userId, conversationId)!;
  const history = trimHistory(conv.messages.filter((m) => m.content).map((m) => ({ role: m.role, content: m.content })));
  if (history.at(-1)?.role !== "user") return Response.json({ error: "Nothing to answer." }, { status: 400 });
  const firstQuestion = conv.messages.find((m) => m.role === "user")?.content ?? question;

  const upstream = new AbortController();
  const payload = JSON.stringify({
    model,
    messages: history,
    stream: true,
    stream_options: { include_usage: true },
    ...(body.think ? {} : { reasoning_effort: "none" }),
  });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder();
      let open = true;
      const send = (event: Record<string, unknown>) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(event) + "\n"));
        } catch {
          open = false;
        }
      };
      send({ type: "start", conversationId, title: conv.title, created });

      let content = "";
      let reasoning = "";
      let status: Status = "done";
      try {
        let res = await gatewayFetch(key, "/chat/completions", { method: "POST", body: payload, signal: upstream.signal });
        if (res.status === 401) {
          key = await keyFor(userId, true); // the key was revoked elsewhere: find or make another, once
          res = await gatewayFetch(key, "/chat/completions", { method: "POST", body: payload, signal: upstream.signal });
        }
        if (!res.ok || !res.body) throw await errorOf(res);
        for await (const delta of deltas(res.body)) {
          if (delta.reasoning) {
            reasoning += delta.reasoning;
            send({ type: "reasoning", text: delta.reasoning });
          }
          if (delta.content) {
            content += delta.content;
            send({ type: "text", text: delta.content });
          }
        }
      } catch (e) {
        if (upstream.signal.aborted) status = "stopped";
        else {
          status = "error";
          send({ type: "error", message: (e as Error).message || "Something went wrong." });
        }
      }

      if (content || reasoning || status === "stopped") {
        const messageId = addMessage(conversationId, { role: "assistant", content, reasoning, model, status });
        send({ type: "done", messageId, status });
      }
      if (created && (status === "done" || (status === "stopped" && content))) {
        const title = await titleFor(key, model, firstQuestion);
        if (title && renameConversation(userId, conversationId, title)) send({ type: "title", title: cleanTitle(title) });
      }
      if (open) controller.close();
    },
    cancel() {
      upstream.abort();
    },
  });
  req.signal.addEventListener("abort", () => upstream.abort());

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}

async function defaultModel(key: string): Promise<string> {
  const models = await listModels(key);
  const preferred = process.env.INFERENCE_MODEL;
  const model = preferred && models.includes(preferred) ? preferred : models[0];
  if (!model) throw new Error("the inference API has no model loaded");
  return model;
}

function trimHistory(messages: ChatMessage[]): ChatMessage[] {
  let total = 0;
  let start = messages.length;
  while (start > 0 && total + messages[start - 1].content.length <= MAX_HISTORY) {
    total += messages[start - 1].content.length;
    start--;
  }
  return messages.slice(Math.min(start, messages.length - 1));
}

/** The text and reasoning pieces of an OpenAI-style server-sent event stream. */
async function* deltas(body: ReadableStream<Uint8Array>): AsyncGenerator<{ content?: string; reasoning?: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        let chunk;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk?.error) throw new Error(chunk.error.message || "The model stopped with an error.");
        const d = chunk?.choices?.[0]?.delta;
        if (!d) continue;
        const reasoning = d.reasoning ?? d.reasoning_content;
        if (typeof reasoning === "string" || typeof d.content === "string") {
          yield { reasoning: typeof reasoning === "string" ? reasoning : undefined, content: typeof d.content === "string" ? d.content : undefined };
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
