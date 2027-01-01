"use client";
// Playground: try a model with the settings an API call takes, see tokens and timings, and copy the request as code.
// Calls run on the user's own key, so they count toward their limits like any other request.
import { useRef, useState } from "react";
import { LangCode } from "./Code";
import { full } from "./Developers";
import { type Ctx, playgroundCode } from "./snippets";

type Turn = { role: "user" | "assistant"; content: string; reasoning?: string };
type Stats = { prompt: number; cached: number; completion: number; reasoning: number; ttft: number | null; total: number };
const EFFORTS = [
  { id: "", label: "Default" },
  { id: "none", label: "None" },
  { id: "low", label: "Low" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra high" },
];

export function Playground({ models, defaultModel, ctx }: { models: string[]; defaultModel: string; ctx: Ctx }) {
  const [model, setModel] = useState(defaultModel);
  const [system, setSystem] = useState("");
  const [effort, setEffort] = useState("low");
  const [temperature, setTemperature] = useState<number | null>(null);
  const [maxTokens, setMaxTokens] = useState<number | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [showCode, setShowCode] = useState(false);
  const stop = useRef<AbortController | null>(null);

  const history = turns.map(({ role, content }) => ({ role, content }));
  const pending = input.trim() ? [...history, { role: "user", content: input.trim() }] : history;

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    const asked: Turn[] = [...turns, { role: "user", content: text }];
    setTurns([...asked, { role: "assistant", content: "", reasoning: "" }]);
    setInput("");
    setError(null);
    setStats(null);
    setBusy(true);
    const ctl = new AbortController();
    stop.current = ctl;
    const started = performance.now();
    let first: number | null = null;
    let content = "";
    let reasoning = "";
    const show = () => setTurns([...asked, { role: "assistant", content, reasoning }]);
    try {
      const res = await fetch("/api/developer/playground", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctl.signal,
        body: JSON.stringify({
          model,
          system,
          messages: asked.map(({ role, content }) => ({ role, content })),
          reasoning_effort: effort || undefined,
          temperature: temperature ?? undefined,
          max_tokens: maxTokens ?? undefined,
        }),
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error || `The server answered ${res.status}.`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buf.indexOf("\n\n")) >= 0) {
          const event = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          for (const line of event.split("\n")) {
            if (!line.startsWith("data:")) continue;
            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            const j = JSON.parse(data);
            if (j.error) throw new Error(j.error.message || "The model stopped with an error.");
            const d = j.choices?.[0]?.delta;
            const piece = d?.content ?? "";
            const thought = d?.reasoning ?? d?.reasoning_content ?? "";
            if ((piece || thought) && first === null) first = performance.now() - started;
            content += piece;
            reasoning += thought;
            if (j.usage) {
              setStats({
                prompt: j.usage.prompt_tokens ?? 0,
                cached: j.usage.prompt_tokens_details?.cached_tokens ?? 0,
                completion: j.usage.completion_tokens ?? 0,
                reasoning: j.usage.completion_tokens_details?.reasoning_tokens ?? 0,
                ttft: first,
                total: performance.now() - started,
              });
            }
          }
          show();
        }
      }
      show();
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
      if (!content && !reasoning) setTurns(asked.slice(0, -1)), setInput(text);
      else show();
    } finally {
      setBusy(false);
      stop.current = null;
    }
  };

  const code = playgroundCode(ctx, { model, system, messages: pending, effort, temperature, maxTokens });
  // Speed after the first token; only for answers long enough to time (a few tokens arrive in one burst).
  const rate = stats && stats.ttft !== null && stats.completion >= 20 && stats.total - stats.ttft >= 250
    ? stats.completion / ((stats.total - stats.ttft) / 1000) : null;

  return (
    <>
      <div className="dev-head">
        <div>
          <h1>Playground</h1>
          <p className="dev-lead">Try a model with the settings an API call takes. It runs on your own limits, like any request.</p>
        </div>
      </div>
      <div className="play">
        <aside className="play-settings">
          <label>
            <span>Model</span>
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Reasoning effort</span>
            <select value={effort} onChange={(e) => setEffort(e.target.value)}>
              {EFFORTS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Temperature {temperature === null ? "(model default)" : temperature.toFixed(1)}</span>
            <input type="range" min={0} max={2} step={0.1} value={temperature ?? 0.7} onChange={(e) => setTemperature(Number(e.target.value))} />
            {temperature !== null && (
              <button type="button" className="link-btn link-btn--quiet" onClick={() => setTemperature(null)}>
                Use the default
              </button>
            )}
          </label>
          <label>
            <span>Max tokens</span>
            <input
              type="number"
              min={1}
              max={32768}
              placeholder="No limit"
              value={maxTokens ?? ""}
              onChange={(e) => setMaxTokens(e.target.value ? Math.max(1, Math.floor(Number(e.target.value))) : null)}
            />
          </label>
          <label>
            <span>System prompt</span>
            <textarea rows={5} value={system} onChange={(e) => setSystem(e.target.value)} placeholder="You are a helpful assistant." />
          </label>
        </aside>

        <section className="play-chat" aria-label="Conversation">
          <div className="play-turns">
            {turns.length === 0 && <p className="dev-empty">Write a message to start.</p>}
            {turns.map((t, i) => (
              <div key={i} className={`play-turn play-turn--${t.role}`}>
                <span className="play-role">{t.role === "user" ? "User" : "Assistant"}</span>
                {t.reasoning ? (
                  <details className="play-thought">
                    <summary>Thinking</summary>
                    <p>{t.reasoning}</p>
                  </details>
                ) : null}
                <p data-testid={t.role === "assistant" ? "play-answer" : undefined}>{t.content || (busy && i === turns.length - 1 ? "…" : "")}</p>
              </div>
            ))}
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          {stats && (
            <p className="play-stats" data-testid="play-stats">
              {full(stats.prompt)} tokens in{stats.cached ? ` (${full(stats.cached)} cached)` : ""} · {full(stats.completion)} out
              {stats.reasoning ? ` (${full(stats.reasoning)} thinking)` : ""}
              {stats.ttft !== null && ` · first token ${(stats.ttft / 1000).toFixed(2)} s`} · {(stats.total / 1000).toFixed(1)} s
              {rate ? ` · ${Math.round(rate)} tokens/s` : ""}
            </p>
          )}
          <form
            className="play-input"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              rows={3}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder="Message the model (Enter to send, Shift+Enter for a new line)"
              aria-label="Message"
            />
            <div className="form-actions">
              <button type="button" className="btn btn--ghost btn--small" onClick={() => setShowCode((v) => !v)}>
                {showCode ? "Hide code" : "View code"}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--small"
                disabled={busy || turns.length === 0}
                onClick={() => (setTurns([]), setStats(null), setError(null))}
              >
                Clear
              </button>
              {busy ? (
                <button type="button" className="btn btn--primary btn--small" onClick={() => stop.current?.abort()}>
                  Stop
                </button>
              ) : (
                <button type="submit" className="btn btn--primary btn--small" disabled={!input.trim()}>
                  Send
                </button>
              )}
            </div>
          </form>
          {showCode && (
            <div className="play-code">
              <p className="dialog-note">This conversation as an API call{input.trim() ? ", with the message you are writing" : ""}:</p>
              <LangCode code={code} />
            </div>
          )}
        </section>
      </div>
    </>
  );
}
