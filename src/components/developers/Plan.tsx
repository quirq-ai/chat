"use client";
// Plan: what each plan allows (from the gateway), the user's plan, and a request for Pro that an admin decides on.
import { useEffect, useState } from "react";
import type { PlanRequest } from "@/lib/db";
import type { Owner } from "@/lib/developer";
import type { PlanLimits } from "@/lib/inference";
import { planName } from "../Usage";
import { full, readJson, when } from "./Developers";

const span = (seconds: number) => {
  const h = seconds / 3600;
  return h > 24 && h % 24 === 0 ? `${h / 24} days` : `${h} hours`;
};

export function Plan({ plans, owners }: { plans: Record<string, PlanLimits> | null; owners: Owner[] }) {
  const [plan, setPlan] = useState<string | null>(null);
  const [request, setRequest] = useState<PlanRequest | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/developer/plan")
      .then((r) => readJson<{ plan: string; request: PlanRequest | null }>(r))
      .then((b) => (setPlan(b.plan), setRequest(b.request)))
      .catch((e: Error) => setError(e.message));
  }, []);

  const act = async (method: "POST" | "DELETE") => {
    setBusy(true);
    setError(null);
    try {
      const b = await readJson<{ request: PlanRequest | null }>(
        await fetch("/api/developer/plan", { method, headers: { "Content-Type": "application/json" }, body: method === "POST" ? JSON.stringify({ note }) : undefined }),
      );
      setRequest(b.request);
      setNote("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const names = plans ? Object.keys(plans).sort((a, b) => (a === "free" ? -1 : b === "free" ? 1 : a.localeCompare(b))) : [];
  const windows = [...new Set(names.flatMap((n) => plans![n].tokens.map((t) => t.seconds)))].sort((a, b) => a - b);
  const cell = (n: number | null | undefined, unit = "") => (n === null || n === undefined ? "No limit" : `${full(n)}${unit}`);
  const teams = owners.filter((o) => o.kind === "team");
  const pending = request?.status === "pending";

  return (
    <>
      <div className="dev-head">
        <div>
          <h1>Plan</h1>
          <p className="dev-lead">
            {plan ? (
              <>
                You are on the <b>{planName(plan)}</b> plan. Its limits apply to quirq chat and all your keys together.
              </>
            ) : (
              "Reading your plan…"
            )}
          </p>
        </div>
      </div>

      {plans ? (
        <div className="table-wrap">
          <table className="dev-table plan-table">
            <thead>
              <tr>
                <th />
                {names.map((n) => (
                  <th key={n} className={n === plan ? "on" : undefined}>
                    {planName(n)}
                    {n === plan && <span className="pill">Yours</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Requests a minute</td>
                {names.map((n) => (
                  <td key={n} className={n === plan ? "on" : undefined}>{cell(plans[n].rpm)}</td>
                ))}
              </tr>
              <tr>
                <td>Requests at once</td>
                {names.map((n) => (
                  <td key={n} className={n === plan ? "on" : undefined}>{cell(plans[n].concurrency)}</td>
                ))}
              </tr>
              {windows.map((s) => (
                <tr key={s}>
                  <td>Tokens in any {span(s)}</td>
                  {names.map((n) => (
                    <td key={n} className={n === plan ? "on" : undefined}>{cell(plans[n].tokens.find((t) => t.seconds === s)?.limit)}</td>
                  ))}
                </tr>
              ))}
              <tr>
                <td>Price</td>
                {names.map((n) => (
                  <td key={n} className={n === plan ? "on" : undefined}>{n === "free" ? "Free" : "On request"}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="dialog-note">The plans could not be read from the API just now.</p>
      )}

      {error && <p className="form-error" role="alert">{error}</p>}

      {plan && plan !== "pro" && (
        <section className="dev-section plan-ask">
          <h2>Move to Pro</h2>
          {pending ? (
            <>
              <p data-testid="plan-pending">
                Your request for Pro, sent {when(request!.createdAt)}, is waiting for an admin. Your keys move to Pro as soon as it is approved.
              </p>
              <button type="button" className="btn btn--ghost btn--small" disabled={busy} onClick={() => void act("DELETE")}>
                Withdraw the request
              </button>
            </>
          ) : (
            <>
              {request?.status === "declined" && (
                <p className="dialog-note dialog-note--warn">
                  Your last request was declined{request.reply ? `: "${request.reply}"` : "."} You can ask again.
                </p>
              )}
              <p>Pro allows many more requests a minute and at once. Tell us what you are building, and an admin will look at it.</p>
              <label className="plan-note">
                <span>What will you use it for? (optional)</span>
                <textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <button type="button" className="btn btn--primary btn--small" disabled={busy} onClick={() => void act("POST")}>
                {busy ? "Sending…" : "Request Pro"}
              </button>
            </>
          )}
        </section>
      )}
      {plan === "pro" && request?.status === "approved" && <p className="dialog-note">Your request was approved {when(request.decidedAt)}.</p>}

      {teams.length > 0 && (
        <p className="dialog-note">
          Team keys use the team&apos;s own plan: {teams.map((t) => `${t.name} is on ${planName(t.plan)}`).join(", ")}. To move a team to Pro, say
          so in your request.
        </p>
      )}
    </>
  );
}
