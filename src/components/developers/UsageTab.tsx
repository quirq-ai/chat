"use client";
// Usage: meters for each token limit and use per model (the same view as the chat's usage panel), then the latest
// requests at the gateway, with why any failed.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Owner } from "@/lib/developer";
import type { RequestRow, Usage } from "@/lib/inference";
import { UsageDetails, planName } from "../Usage";
import { OwnerPicker, full, readJson } from "./Developers";

const WHAT: Record<string, string> = {
  chat: "Chat",
  completions: "Completion",
  embeddings: "Embeddings",
  transcription: "Speech to text",
  translation: "Speech translation",
  speech: "Text to speech",
  "realtime.transcription": "Voice call: listening",
  "realtime.chat": "Voice call: answer",
  "realtime.speech": "Voice call: speaking",
};
const REFUSED: Record<string, string> = {
  rate_limit: "Too many requests",
  token_limit: "Token limit reached",
  tokens_per_day: "Token limit reached",
  model_not_allowed: "Model not allowed for this key",
  model_not_loaded: "Model not loaded",
  missing_scope: "Key lacks a scope",
};

function outcome(r: RequestRow): { text: string; bad: boolean } {
  if (r.refused) return { text: REFUSED[r.refused] ?? r.refused.replace(/_/g, " "), bad: true };
  const s = r.status ?? 0;
  if (s > 0 && s < 400) return { text: "OK", bad: false };
  if (s === 499) return { text: "Stopped by the caller", bad: true };
  if (s === 502) return { text: "Model server did not answer", bad: true };
  if (s === 400) return { text: "Bad request", bad: true };
  return { text: s ? `Error ${s}` : "—", bad: true };
}

const time = (ts: number) => {
  const d = new Date(ts * 1000);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString("en-GB", today ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};
const secs = (ms: number | null) => (ms === null ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function UsageTab({ owners, owner, setOwner }: { owners: Owner[]; owner: Owner; setOwner: (id: string) => void }) {
  const [usage, setUsage] = useState<Usage | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true; // an answer for the owner picked before this one is dropped
    setUsage(undefined);
    setError(null);
    fetch(`/api/developer/usage?owner=${encodeURIComponent(owner.id)}`)
      .then((r) => readJson<{ usage: Usage | null }>(r))
      .then((b) => live && setUsage(b.usage))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [owner.id]);

  return (
    <>
      <div className="dev-head">
        <div>
          <h1>Usage</h1>
          <p className="dev-lead">
            What {owner.kind === "team" ? `${owner.name} has` : "you have"} used and have left, across all keys and quirq chat.
          </p>
        </div>
        <OwnerPicker owners={owners} owner={owner} setOwner={setOwner} />
      </div>
      {error ? (
        <p className="form-error" role="alert">{error}</p>
      ) : usage === undefined ? (
        <p className="dialog-note">Reading the usage…</p>
      ) : usage === null ? (
        <p className="dev-empty">This team has no keys yet, so nothing is used.</p>
      ) : (
        <div className="dev-usage">
          <p className="dev-plan-line">
            <span className="pill">{planName(usage.plan)} plan</span>
          </p>
          <UsageDetails usage={usage} />
        </div>
      )}
      <Requests owner={owner} />
    </>
  );
}

function Requests({ owner }: { owner: Owner }) {
  const [rows, setRows] = useState<RequestRow[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Only the latest answer counts, so another owner's or the other filter's list never lands here late.
  const latest = useRef(0);
  const load = useCallback(
    async (before?: number) => {
      const mine = ++latest.current;
      setBusy(true);
      try {
        const q = new URLSearchParams({ owner: owner.id });
        if (before) q.set("before", String(before));
        if (errorsOnly) q.set("errors", "1");
        const page = await readJson<{ requests: RequestRow[]; next_before_id: number | null }>(await fetch(`/api/developer/requests?${q}`));
        if (mine !== latest.current) return;
        setRows((r) => (before && r ? [...r, ...page.requests] : page.requests));
        setNext(page.next_before_id);
        setError(null);
      } catch (e) {
        if (mine === latest.current) setError((e as Error).message);
      } finally {
        if (mine === latest.current) setBusy(false);
      }
    },
    [owner.id, errorsOnly],
  );

  useEffect(() => {
    setRows(null);
    void load();
  }, [load]);

  return (
    <section className="dev-section">
      <div className="dev-section-head">
        <h2>Latest requests</h2>
        <div className="seg" role="group" aria-label="Which requests">
          <button type="button" aria-pressed={!errorsOnly} onClick={() => setErrorsOnly(false)}>
            All
          </button>
          <button type="button" aria-pressed={errorsOnly} onClick={() => setErrorsOnly(true)}>
            Failed
          </button>
        </div>
        <button type="button" className="link-btn link-btn--quiet" onClick={() => void load()} disabled={busy}>
          Refresh
        </button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!rows ? (
        <p className="dialog-note">Reading the requests…</p>
      ) : rows.length === 0 ? (
        <p className="dev-empty">{errorsOnly ? "No failed requests." : "No requests yet."}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="dev-table requests-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Key</th>
                  <th>What</th>
                  <th>Model</th>
                  <th>Result</th>
                  <th className="num">Tokens in</th>
                  <th className="num">Tokens out</th>
                  <th className="num">Took</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const o = outcome(r);
                  return (
                    <tr key={r.id}>
                      <td>{time(r.ts)}</td>
                      <td>{r.key}</td>
                      <td>{WHAT[r.endpoint ?? ""] ?? r.endpoint ?? "—"}</td>
                      <td>{r.model ?? "—"}</td>
                      <td className={o.bad ? "bad" : "ok"}>{o.text}</td>
                      <td className="num" title={r.cached_tokens ? `${full(r.cached_tokens)} read from the cache` : undefined}>
                        {r.prompt_tokens === null ? "—" : full(r.prompt_tokens)}
                        {r.cached_tokens ? <small> ({Math.round((100 * r.cached_tokens) / Math.max(1, r.prompt_tokens ?? 1))}% cached)</small> : null}
                      </td>
                      <td className="num">{r.completion_tokens === null ? "—" : full(r.completion_tokens)}</td>
                      <td className="num" title={r.ttft_ms !== null ? `first token after ${secs(r.ttft_ms)}` : undefined}>
                        {secs(r.latency_ms)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {next && (
            <button type="button" className="btn btn--ghost btn--small dev-more" disabled={busy} onClick={() => void load(next)}>
              {busy ? "Reading…" : "Show older"}
            </button>
          )}
        </>
      )}
      <p className="dialog-note">This list shows what happened, not what was said. Prompt tokens read from the cache count as a tenth toward your limits.</p>
    </section>
  );
}
