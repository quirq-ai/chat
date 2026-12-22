// POST /api/chat: ask the model and stream its answer back as NDJSON events, one JSON object a line:
//   start {conversationId, title, created}   reasoning {text}   text {text}
//   tool_call {round, id, name, args, label, connector?}   tool_result {id, ok, result, approval?}
//   approval {id, approvalId}   ping {}   wait {seconds}   done {messageId, status}   title {title}   error {message}
// The question is saved first; the answer is saved when it ends, also when it was stopped part-way.
//
// Tools: for models that can call tools, the request carries the tools in lib/tools. When the model
// calls some, the server runs them, adds the calls and results to the conversation and asks again,
// until the model answers in words (at most MAX_ROUNDS rounds of calls). Text the model writes in a
// round before its calls goes with that round (a "step"); `text` events after a tool_call of a new
// round belong to the next round.
//
// Connectors (lib/connectors): the user's MCP servers add their tools to the built-in ones. A
// connector tool set to "ask" sends `approval` and waits (up to APPROVAL_MS, with a `ping` every 15 s
// to keep the stream open) for the person's answer at /api/chat/approve before it runs.
import { auth } from "@clerk/nextjs/server";
import { randomUUID } from "node:crypto";
import { waitForDecision } from "@/lib/approvals";
import { allowAlways, labelOf as connectorLabel, runConnectorTool, toolsFor } from "@/lib/connectors";
import { callbackUrl } from "@/lib/origin";
import {
  addMessage,
  cleanTitle,
  createConversation,
  dropTrailingAnswers,
  getConversation,
  type MessageRow,
  renameConversation,
  type Status,
  type Step,
  type ToolCallRecord,
} from "@/lib/db";
import { keyFor } from "@/lib/key";
import { type ChatMessage, errorOf, gatewayFetch, isChatModel, listModels, markNoTools, supportsTools, titleFor } from "@/lib/inference";
import { labelFor, runTool, toolSpecs, validZone } from "@/lib/tools";

const MAX_QUESTION = 100_000;
const MAX_HISTORY = 400_000; // characters of earlier turns sent along; the oldest are left out past it
const MAX_ROUNDS = 6; // rounds of tool calls in one answer; after them the model must answer in words
const MAX_CALLS = 8; // calls run in one round
// An answer with tools makes a request per round, so it can run into the plan's per-minute limit
// part-way. The gateway then says how long to wait (Retry-After: up to 60 s for the sliding minute,
// 1 s for "too many at once"): wait and go on, up to a minute in all. A longer wait (the daily token
// limit) ends the answer with the gateway's words instead.
const MAX_WAIT_MS = 61_000;
const APPROVAL_MS = 10 * 60_000; // how long a connector tool waits for the person to allow it

type Body = {
  conversationId?: string;
  content?: string;
  model?: string;
  think?: boolean;
  regenerate?: boolean;
  timeZone?: string;
};

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = ((await req.json().catch(() => null)) ?? {}) as Body;

  const question = typeof body.content === "string" ? body.content.trim() : "";
  if (!body.regenerate && !question) return Response.json({ error: "Write a message first." }, { status: 400 });
  if (question.length > MAX_QUESTION) return Response.json({ error: "That message is too long." }, { status: 413 });
  const timeZone = typeof body.timeZone === "string" && validZone(body.timeZone) ? body.timeZone : "UTC";

  let key: string;
  let model: string;
  try {
    key = await keyFor(userId);
    model = typeof body.model === "string" && body.model && isChatModel(body.model) ? body.model : await defaultModel(key);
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
  let tools = supportsTools(model);
  const connectors = tools ? toolsFor(userId) : { specs: [], byName: new Map(), left: 0 };
  const redirectUrl = callbackUrl(req);
  // The model doesn't know today's date: give it the user's, in a line (about 25 tokens).
  const today = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  const context: ChatMessage = { role: "system", content: `Today is ${today} where the user is (time zone ${timeZone}).` };
  let messages = [context, ...historyOf(conv.messages, tools)];
  if (messages.at(-1)?.role !== "user") return Response.json({ error: "Nothing to answer." }, { status: 400 });
  const firstQuestion = conv.messages.find((m) => m.role === "user")?.content ?? question;

  const upstream = new AbortController();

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
      const steps: Step[] = [];
      let waited = 0;
      try {
        for (let round = 0; ; round++) {
          const withTools = tools && round < MAX_ROUNDS;
          const payload = JSON.stringify({
            model,
            messages,
            stream: true,
            stream_options: { include_usage: true },
            ...(body.think ? {} : { reasoning_effort: "none" }),
            ...(withTools ? { tools: [...toolSpecs(), ...connectors.specs] } : {}),
          });
          const post = () => gatewayFetch(key, "/chat/completions", { method: "POST", body: payload, signal: upstream.signal });
          let res = await post();
          if (res.status === 401) {
            key = await keyFor(userId, true); // the key was revoked elsewhere: find or make another, once
            res = await post();
          }
          while (res.status === 429 && !upstream.signal.aborted) {
            const seconds = Number(res.headers.get("retry-after"));
            const ms = (Number.isFinite(seconds) && seconds > 0 ? seconds : 3) * 1000;
            if (waited + ms > MAX_WAIT_MS) break;
            await res.body?.cancel();
            send({ type: "wait", seconds: Math.ceil(ms / 1000) });
            await sleep(ms, upstream.signal);
            waited += ms;
            res = await post();
          }
          if (!res.ok || !res.body) {
            const err = await errorOf(res);
            if (res.status === 400 && withTools && round === 0 && /tool/i.test(err.message)) {
              // This model's server has tool calling off after all: answer without tools.
              markNoTools(model);
              tools = false;
              messages = [context, ...historyOf(conv.messages, false)];
              round--;
              continue;
            }
            throw err;
          }

          let text = "";
          let thoughtThisRound = false;
          const calls: { id: string; name: string; args: string }[] = [];
          for await (const delta of deltas(res.body)) {
            if (delta.reasoning) {
              const piece = reasoning && !thoughtThisRound ? `\n\n${delta.reasoning}` : delta.reasoning;
              thoughtThisRound = true;
              reasoning += piece;
              send({ type: "reasoning", text: piece });
            }
            if (delta.content) {
              text += delta.content;
              send({ type: "text", text: delta.content });
            }
            for (const tc of delta.toolCalls ?? []) {
              const c = (calls[tc.index] ??= { id: "", name: "", args: "" });
              if (tc.id) c.id = tc.id;
              if (tc.name) c.name = !c.name || c.name === tc.name ? tc.name : c.name + tc.name; // sent once, or in pieces
              if (tc.arguments) c.args += tc.arguments;
            }
          }

          const asked = calls.filter(Boolean);
          if (!withTools || asked.length === 0) {
            content = text;
            break;
          }

          // A round of tool calls: run them, then ask again with the results.
          const step: Step = { text, calls: [] };
          steps.push(step);
          asked.forEach((c, i) => (c.id ||= `call_${round}_${i}`));
          messages.push({
            role: "assistant",
            content: text || null,
            tool_calls: asked.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args } })),
          });
          for (const [i, c] of asked.entries()) {
            const linked = connectors.byName.get(c.name);
            const record: ToolCallRecord = {
              ...c,
              label: linked ? connectorLabel(linked) : labelFor(c.name, c.args),
              ok: false,
              result: "Stopped before this ran.",
              ...(linked ? { connector: linked.row.name } : {}),
            };
            step.calls.push(record);
            send({ type: "tool_call", round, id: c.id, name: c.name, args: c.args, label: record.label, connector: record.connector });
            if (i >= MAX_CALLS) {
              record.result = `Not run: at most ${MAX_CALLS} calls at a time. Call it again in the next round if you still need it.`;
            } else if (upstream.signal.aborted) {
              // stopped: leave it
            } else if (linked) {
              let allowed = linked.permission === "allow";
              if (linked.permission === "ask") {
                const approvalId = randomUUID();
                send({ type: "approval", id: c.id, approvalId });
                const outcome = await waitForDecision(approvalId, userId, upstream.signal, APPROVAL_MS, () => send({ type: "ping" }));
                if (outcome === "allow" || outcome === "always") {
                  allowed = true;
                  record.approval = outcome === "always" ? "always" : "allowed";
                  if (outcome === "always") {
                    allowAlways(userId, linked.row.id, linked.tool.name);
                    linked.permission = "allow"; // and for the rest of this answer
                  }
                } else if (outcome === "deny") {
                  record.approval = "denied";
                  record.result = "The user chose not to run this. Don't call it again unless they ask; go on without it.";
                } else if (outcome === "expired") {
                  record.approval = "expired";
                  record.result = "The user didn't answer in time, so this didn't run.";
                }
              }
              if (allowed && !upstream.signal.aborted) {
                Object.assign(record, await runConnectorTool(linked, c.args, upstream.signal, redirectUrl));
              }
            } else {
              Object.assign(record, await runTool(c.name, c.args, { timeZone, signal: upstream.signal }));
            }
            send({ type: "tool_result", id: c.id, ok: record.ok, result: record.result, approval: record.approval });
            messages.push({ role: "tool", tool_call_id: c.id, content: record.result });
          }
          if (upstream.signal.aborted) throw new Error("stopped");
        }
      } catch (e) {
        if (upstream.signal.aborted) status = "stopped";
        else {
          status = "error";
          send({ type: "error", message: (e as Error).message || "Something went wrong." });
        }
      }

      if (content || reasoning || steps.length || status === "stopped") {
        const messageId = addMessage(conversationId, { role: "assistant", content, reasoning, model, status, steps });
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

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });
}

async function defaultModel(key: string): Promise<string> {
  const models = await listModels(key);
  const preferred = process.env.INFERENCE_MODEL;
  const model = preferred && models.includes(preferred) ? preferred : models[0];
  if (!model) throw new Error("the inference API has no model loaded");
  return model;
}

/**
 * The conversation as chat messages: each answer with its tool calls and results (when the model can
 * take tools). The newest turns are kept first under the size limit; an older turn is left out whole.
 * Answers with no words (stopped before any) are left out.
 */
function historyOf(rows: MessageRow[], withTools: boolean): ChatMessage[] {
  const turns: ChatMessage[][] = rows
    .filter((m) => m.content)
    .map((m) => {
      if (m.role === "user") return [{ role: "user", content: m.content }];
      const out: ChatMessage[] = [];
      if (withTools) {
        for (const s of m.steps) {
          if (!s.calls.length) continue;
          out.push({
            role: "assistant",
            content: s.text || null,
            tool_calls: s.calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args } })),
          });
          for (const c of s.calls) out.push({ role: "tool", tool_call_id: c.id, content: c.result });
        }
      }
      out.push({ role: "assistant", content: m.content });
      return out;
    });
  let total = 0;
  let start = turns.length;
  while (start > 0) {
    const size = JSON.stringify(turns[start - 1]).length;
    if (total + size > MAX_HISTORY) break;
    total += size;
    start--;
  }
  return turns.slice(Math.min(start, turns.length - 1)).flat();
}

type Delta = { content?: string; reasoning?: string; toolCalls?: { index: number; id?: string; name?: string; arguments?: string }[] };

/** The text, reasoning and tool-call pieces of an OpenAI-style server-sent event stream. */
async function* deltas(body: ReadableStream<Uint8Array>): AsyncGenerator<Delta> {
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
        const out: Delta = {};
        if (typeof reasoning === "string" && reasoning) out.reasoning = reasoning;
        if (typeof d.content === "string" && d.content) out.content = d.content;
        if (Array.isArray(d.tool_calls)) {
          out.toolCalls = d.tool_calls
            .filter((tc: { index?: unknown }) => typeof tc?.index === "number")
            .map((tc: { index: number; id?: string; function?: { name?: string; arguments?: string } }) => ({
              index: tc.index,
              id: typeof tc.id === "string" ? tc.id : undefined,
              name: typeof tc.function?.name === "string" ? tc.function.name : undefined,
              arguments: typeof tc.function?.arguments === "string" ? tc.function.arguments : undefined,
            }));
        }
        if (out.reasoning || out.content || out.toolCalls?.length) yield out;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
