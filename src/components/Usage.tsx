"use client";
// What the user has used and has left at the inference gateway: a meter in the sidebar, details in a panel.
import { Fragment, useEffect, useRef } from "react";
import type { ModelUsage, TokenLimit, Usage } from "@/lib/inference";
import { CloseIcon } from "./Icons";

const full = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const planName = (p: string | null) => (p === "pro" ? "Pro" : p === "free" || !p ? "Free" : p[0].toUpperCase() + p.slice(1));

const left = (t: TokenLimit) => Math.max(0, t.limit - t.used);
const share = (t: TokenLimit) => Math.min(100, (t.used / t.limit) * 100);
function tone(t: TokenLimit) {
  const s = share(t);
  return s >= 100 ? "meter--out" : s >= 80 ? "meter--low" : "";
}
/** A limit's window: "6 hours", "24 hours", "7 days"; narrow: "6h". */
function span({ seconds }: TokenLimit, unitDisplay: "long" | "narrow" = "long") {
  const hours = seconds / 3600;
  const [n, unit] = hours > 24 && hours % 24 === 0 ? [hours / 24, "day"] : [hours, "hour"];
  return new Intl.NumberFormat("en-US", { style: "unit", unit, unitDisplay }).format(n);
}

export function UsageCard({ usage, error, onOpen }: { usage: Usage | null; error: string | null; onOpen: () => void }) {
  const next = usage?.tokens.length ? usage.tokens.reduce((a, b) => (left(b) < left(a) ? b : a)) : null; // the limit reached first
  const [amount, detail] = next
    ? [`${compact(left(next))} left`, `${compact(next.used)} of ${compact(next.limit)} tokens · ${span(next, "narrow")}`]
    : usage
      ? ["No limit", "No token limit on your plan"]
      : error
        ? ["Unavailable", "Could not read your usage"]
        : ["…", "Reading your usage"];
  return (
    <button type="button" className="usage" onClick={onOpen} aria-label="Usage: see what you have used and have left">
      <span className="usage-top">
        <span>Usage</span>
        <span className="usage-left">{amount}</span>
      </span>
      <span className={`meter ${next ? tone(next) : ""}`} aria-hidden="true">
        <i style={{ width: `${next ? share(next) : 0}%` }} />
      </span>
      <span className="usage-sub">{detail}</span>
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

        {!usage ? <p className="dialog-note">{error ?? "Reading your usage…"}</p> : <UsageDetails usage={usage} />}
      </section>
    </div>
  );
}

/** When a full limit frees up again: "14:05", or "Tue 14:05" when that is not today. */
function freesAt(t: TokenLimit): string | null {
  if (!t.freesAt) return null;
  const at = new Date(t.freesAt * 1000);
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleString("en-GB", today ? { hour: "2-digit", minute: "2-digit" } : { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

/** Meters for each token limit, the plan's limits, and use per model: in the usage panel and on the Developers page. */
export function UsageDetails({ usage }: { usage: Usage }) {
  return (
    <>
      {usage.tokens.map((t) => (
        <Fragment key={t.seconds}>
          <div className="stats">
            <div className="stat">
              <span>Used</span>
              <b>{full(t.used)}</b>
              <small>tokens, last {span(t)}</small>
            </div>
            <div className="stat">
              <span>Left</span>
              <b className={left(t) === 0 ? "stat--out" : ""}>{full(left(t))}</b>
              <small>tokens</small>
            </div>
            <div className="stat">
              <span>Limit</span>
              <b>{full(t.limit)}</b>
              <small>tokens per {span(t)}</small>
            </div>
          </div>
          <span className={`meter meter--big ${tone(t)}`} aria-hidden="true">
            <i style={{ width: `${share(t)}%` }} />
          </span>
          {freesAt(t) && <p className="dialog-note dialog-note--warn frees">Full for now: tokens free up again at {freesAt(t)}.</p>}
        </Fragment>
      ))}

      <h3>Limits on your plan</h3>
      <ul className="limits">
        <li>
          <span>Tokens (in and out)</span>
          <b>{usage.tokens.map((t) => `${full(t.limit)} per ${span(t)}`).join(", ") || "No limit"}</b>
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
        Limits count tokens in and out, across all your API keys, and tokens you used free up as time passes. Messages,
        titles and answers you stopped all count.
      </p>
    </>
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
