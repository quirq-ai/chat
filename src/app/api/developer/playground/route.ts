import { failure, signedIn } from "@/lib/developer-route";
import { keyFor } from "@/lib/key";
import { errorOf, gatewayFetch } from "@/lib/inference";

const EFFORTS = new Set(["none", "low", "high", "xhigh"]);
const MAX_CHARS = 100_000;

/**
 * One streamed chat completion for the playground, on the user's own key, so it counts against their limits like
 * any request. Sends back the gateway's event stream as it is, with usage at the end.
 */
export async function POST(req: Request) {
  try {
    const userId = await signedIn();
    const b = (await req.json().catch(() => ({}))) as {
      model?: unknown; system?: unknown; messages?: unknown; reasoning_effort?: unknown; temperature?: unknown; max_tokens?: unknown;
    };
    if (typeof b.model !== "string" || !b.model) return Response.json({ error: "Pick a model." }, { status: 400 });
    const turns = Array.isArray(b.messages) ? b.messages : [];
    const messages = turns
      .filter((m): m is { role: string; content: string } => !!m && typeof m === "object" && typeof m.content === "string")
      .filter((m) => m.role === "user" || m.role === "assistant")
      .map((m) => ({ role: m.role, content: m.content }));
    if (!messages.length || messages.at(-1)!.role !== "user") return Response.json({ error: "Write a message first." }, { status: 400 });
    const system = typeof b.system === "string" ? b.system.trim() : "";
    if (system.length + messages.reduce((n, m) => n + m.content.length, 0) > MAX_CHARS) {
      return Response.json({ error: "That is too long for the playground; use the API for long prompts." }, { status: 400 });
    }
    const body: Record<string, unknown> = {
      model: b.model,
      messages: system ? [{ role: "system", content: system }, ...messages] : messages,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (typeof b.reasoning_effort === "string" && EFFORTS.has(b.reasoning_effort)) body.reasoning_effort = b.reasoning_effort;
    if (typeof b.temperature === "number" && b.temperature >= 0 && b.temperature <= 2) body.temperature = b.temperature;
    if (typeof b.max_tokens === "number" && b.max_tokens >= 1) body.max_tokens = Math.min(Math.floor(b.max_tokens), 32_768);

    const send = (key: string) => gatewayFetch(key, "/chat/completions", { method: "POST", body: JSON.stringify(body), signal: req.signal });
    let res = await send(await keyFor(userId));
    if (res.status === 401) res = await send(await keyFor(userId, true));
    if (!res.ok || !res.body) {
      const e = await errorOf(res);
      return Response.json({ error: e.message }, { status: e.status });
    }
    return new Response(res.body, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
  } catch (e) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    return failure(e, "ask the model");
  }
}
