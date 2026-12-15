"use client";
// What the user has used and has left at the inference gateway: a meter in the sidebar, details in a panel.
import { useEffect, useRef } from "react";
import type { ModelUsage, Usage } from "@/lib/inference";
import { CloseIcon } from "./Icons";

const full = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const planName = (p: string | null) => (p === "pro" ? "Pro" : p === "free" || !p ? "Free" : p[0].toUpperCase() + p.slice(1));

function share(u: Usage) {
  if (!u.tokensLimit) return 0;
  return Math.min(100, (u.tokensUsed / u.tokensLimit) * 100);
}
function tone(u: Usage) {
  const s = share(u);
  return s >= 100 ? "meter--out" : s >= 80 ? "meter--low" : "";
}

export function UsageCard({ usage, error, onOpen }: { usage: Usage | null; error: string | null; onOpen: () => void }) {
  return (
    <button type="button" className="usage" onClick={onOpen} aria-label="Usage: see what you have used and have left">
      <span className="usage-top">
        <span>Usage</span>
        <span className="usage-left">
          {usage ? (usage.tokensLeft === null ? "No limit" : `${compact(usage.tokensLeft)} left`) : error ? "Unavailable" : "…"}
        </span>
      </span>
      <span className={`meter ${usage ? tone(usage) : ""}`} aria-hidden="true">
        <i style={{ width: `${usage ? share(usage) : 0}%` }} />
      </span>
      <span className="usage-sub">
        {usage
          ? usage.tokensLimit === null
            ? `${compact(usage.tokensUsed)} tokens in the last 24 h`
            : `${compact(usage.tokensUsed)} of ${compact(usage.tokensLimit)} tokens · 24 h`
          : error
            ? "Could not read your usage"
            : "Reading your usage"}
      </span>
    </button>
  );
}

export function UsagePanel({ usage, error, onClose }: { usage: Usage | null; error: string | null; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="usage-title">
        <header className="dialog-head">
          <h2 id="usage-title">Usage</h2>
          {usage && <span className="pill">{planName(usage.plan)} plan</span>}
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon size={16} />
          </button>
        </header>

        {!usage ? (
          <p className="dialog-note">{error ?? "Reading your usage…"}</p>
        ) : (
          <>
            <div className="stats">
              <div className="stat">
                <span>Used</span>
                <b>{full(usage.tokensUsed)}</b>
                <small>tokens, last 24 hours</small>
              </div>
              <div className="stat">
                <span>Left</span>
                <b className={usage.tokensLeft === 0 ? "stat--out" : ""}>{usage.tokensLeft === null ? "No limit" : full(usage.tokensLeft)}</b>
                <small>{usage.tokensLeft === null ? "on your plan" : "tokens"}</small>
              </div>
              <div className="stat">
                <span>Daily limit</span>
                <b>{usage.tokensLimit === null ? "None" : full(usage.tokensLimit)}</b>
                <small>tokens per 24 hours</small>
              </div>
            </div>
            {usage.tokensLimit !== null && (
              <span className={`meter meter--big ${tone(usage)}`} aria-hidden="true">
                <i style={{ width: `${share(usage)}%` }} />
              </span>
            )}

            <h3>Limits on your plan</h3>
            <ul className="limits">
              <li>
                <span>Tokens (in and out)</span>
                <b>{usage.tokensLimit === null ? "No limit" : `${full(usage.tokensLimit)} per 24 hours`}</b>
              </li>
              <li>
                <span>Messages</span>
                <b>{usage.rpm === null ? "No limit" : `${full(usage.rpm)} a minute`}</b>
              </li>
              <li>
                <span>Answers at once</span>
                <b>{usage.concurrency === null ? "No limit" : full(usage.concurrency)}</b>
              </li>
            </ul>

            <h3>Last 24 hours</h3>
            <ByModel rows={usage.day} />
            <h3>Last 30 days</h3>
            <ByModel rows={usage.month} />

            <p className="dialog-note">
              The limit counts tokens in and out over a rolling 24 hours, across all your API keys: tokens you used free up
              24 hours later. Messages, titles and answers you stopped all count.
            </p>
          </>
        )}
      </section>
    </div>
  );
}

function ByModel({ rows }: { rows: ModelUsage[] }) {
  if (!rows.length) return <p className="dialog-note">Nothing yet.</p>;
  const total = rows.reduce(
    (t, r) => ({ requests: t.requests + r.requests, input: t.input + r.inputTokens, output: t.output + r.outputTokens }),
    { requests: 0, input: 0, output: 0 },
  );
  return (
    <div className="table-wrap">
      <table className="usage-table">
        <thead>
          <tr>
            <th>Model</th>
            <th>Requests</th>
            <th>Tokens in</th>
            <th>Tokens out</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.model}>
              <td>{r.model}</td>
              <td>{full(r.requests)}</td>
              <td>{full(r.inputTokens)}</td>
              <td>{full(r.outputTokens)}</td>
            </tr>
          ))}
          {rows.length > 1 && (
            <tr className="total">
              <td>Total</td>
              <td>{full(total.requests)}</td>
              <td>{full(total.input)}</td>
              <td>{full(total.output)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
