"use client";
// API keys: the owner's keys with their use, a form to make one (name, expiry, models), and the new key, shown once.
import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyView, Owner } from "@/lib/developer";
import { Code, CopyButton } from "./Code";
import { OwnerPicker, compact, readJson, when } from "./Developers";
import type { Ctx } from "./snippets";

type Row = KeyView & { use: { requests: number; tokens: number; lastUsed: number | null } | null };
const EXPIRY: { days: number | null; label: string }[] = [
  { days: null, label: "Never" },
  { days: 30, label: "In 30 days" },
  { days: 90, label: "In 90 days" },
  { days: 365, label: "In a year" },
];

export function Keys(p: {
  owners: Owner[];
  owner: Owner;
  setOwner: (id: string) => void;
  models: string[];
  ctx: Ctx;
  onStart: () => void;
}) {
  const { owner } = p;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ key: KeyView; secret: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Only the latest answer counts: switching to a team while your own keys load must not show yours as the team's.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const body = await readJson<{ keys: Row[] }>(await fetch(`/api/developer/keys?owner=${encodeURIComponent(owner.id)}`));
      if (mine !== latest.current) return;
      setRows(body.keys);
      setError(null);
    } catch (e) {
      if (mine === latest.current) setError((e as Error).message);
    }
  }, [owner.id]);

  useEffect(() => {
    setRows(null);
    setMade(null);
    void load();
  }, [load]);

  const revoke = async (k: Row) => {
    if (!confirm(`Revoke "${k.name}"? Apps using it stop working within a minute. This cannot be undone.`)) return;
    setBusy(k.id);
    try {
      await readJson(await fetch(`/api/developer/keys/${encodeURIComponent(k.id)}?owner=${encodeURIComponent(owner.id)}`, { method: "DELETE" }));
      if (made?.key.id === k.id) setMade(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const own = rows?.filter((k) => !k.chat).length ?? 0;
  return (
    <>
      <div className="dev-head">
        <div>
          <h1>API keys</h1>
          <p className="dev-lead">
            Keys let your apps and tools call the quirq inference API. They share {owner.kind === "team" ? "the team's" : "your"} plan and
            usage limits.
          </p>
        </div>
        <OwnerPicker owners={p.owners} owner={owner} setOwner={p.setOwner} />
      </div>

      {made && <NewKey made={made} ctx={p.ctx} onDone={() => setMade(null)} onStart={p.onStart} />}
      {error && <p className="form-error" role="alert">{error}</p>}

      {!rows ? (
        <p className="dialog-note">Reading the keys…</p>
      ) : rows.length === 0 ? (
        <p className="dev-empty">{owner.kind === "team" ? "This team has no keys yet." : "You have no keys yet."}</p>
      ) : (
        <div className="table-wrap">
          <table className="dev-table keys-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Made</th>
                <th>Last used</th>
                <th>Expires</th>
                <th className="num">Last 30 days</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((k) => {
                const last = k.use?.lastUsed ? k.use.lastUsed * 1000 : k.lastUsedAt;
                return (
                  <tr key={k.id}>
                    <td>
                      <b className="key-name">{k.name}</b>
                      <span className="key-tags">
                        {k.chat && <span className="pill pill--quiet">quirq chat uses this one</span>}
                        {k.models.length > 0 && <span className="pill pill--quiet">Only {k.models.join(", ")}</span>}
                        {k.plan === "pro" && <span className="pill">Pro</span>}
                      </span>
                    </td>
                    <td>{when(k.createdAt)}</td>
                    <td>{last ? when(last) : "Never"}</td>
                    <td>{k.expiration ? when(k.expiration) : "Never"}</td>
                    <td className="num">{k.use ? `${compact(k.use.requests)} req · ${compact(k.use.tokens)} tok` : "—"}</td>
                    <td className="act">
                      {!k.chat && owner.canManage && (
                        <button type="button" className="link-btn link-btn--danger" disabled={busy === k.id} onClick={() => void revoke(k)}>
                          {busy === k.id ? "Revoking…" : "Revoke"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {owner.canManage ? (
        <CreateKey owner={owner} models={p.models} count={own} onMade={(m) => (setMade(m), void load())} />
      ) : (
        <p className="dialog-note">Only the team&apos;s admins can make or revoke its keys.</p>
      )}

      <p className="dialog-note">
        {owner.kind === "team" ? "Up to 5 keys per team" : "Up to 5 keys, not counting the one quirq chat uses for your chats"}, and 10 new
        keys a day.
        Your xo API keys work with the API too. Limits count all keys together, so more keys do not mean more tokens.
      </p>
    </>
  );
}

function CreateKey({ owner, models, count, onMade }: { owner: Owner; models: string[]; count: number; onMade: (m: { key: KeyView; secret: string }) => void }) {
  const [name, setName] = useState("");
  const [days, setDays] = useState<number | null>(null);
  const [limit, setLimit] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const full = count >= 5;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (limit && !chosen.length) return setError("Pick at least one model, or allow them all.");
    setBusy(true);
    setError(null);
    try {
      const made = await readJson<{ key: KeyView; secret: string }>(
        await fetch("/api/developer/keys", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ owner: owner.id, name, days, models: limit ? chosen : [] }),
        }),
      );
      setName("");
      setDays(null);
      setLimit(false);
      setChosen([]);
      onMade(made);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="add-form dev-form" onSubmit={(e) => void submit(e)}>
      <h3>New key{owner.kind === "team" ? ` for ${owner.name}` : ""}</h3>
      <div className="dev-form-row">
        <label>
          <span>Name</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. my-app, laptop" maxLength={60} required />
        </label>
        <label>
          <span>Expires</span>
          <select value={days ?? ""} onChange={(e) => setDays(e.target.value ? Number(e.target.value) : null)}>
            {EXPIRY.map((x) => (
              <option key={x.label} value={x.days ?? ""}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="dev-models">
        <legend>Models</legend>
        <label className="check">
          <input type="radio" name="limit" checked={!limit} onChange={() => setLimit(false)} />
          <span>Every model, now and later</span>
        </label>
        <label className="check">
          <input type="radio" name="limit" checked={limit} onChange={() => setLimit(true)} />
          <span>Only the models I pick</span>
        </label>
        {limit && (
          <div className="dev-model-picks">
            {models.map((m) => (
              <label key={m} className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(m)}
                  onChange={(e) => setChosen((c) => (e.target.checked ? [...c, m] : c.filter((x) => x !== m)))}
                />
                <span>
                  <code>{m}</code>
                </span>
              </label>
            ))}
          </div>
        )}
      </fieldset>
      {error && <p className="form-error" role="alert">{error}</p>}
      {full && <p className="form-hint">You have 5 keys. Revoke one to make another.</p>}
      <div className="form-actions">
        <button type="submit" className="btn btn--primary btn--small" disabled={busy || full || !name.trim()}>
          {busy ? "Making…" : "Make key"}
        </button>
      </div>
    </form>
  );
}

function NewKey({ made, ctx, onDone, onStart }: { made: { key: KeyView; secret: string }; ctx: Ctx; onDone: () => void; onStart: () => void }) {
  const test = `export QUIRQ_API_KEY=${made.secret}
curl ${ctx.base}/chat/completions \\
  -H "Authorization: Bearer $QUIRQ_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${ctx.model}", "reasoning_effort": "none", "messages": [{"role": "user", "content": "Say hello"}]}'`;
  return (
    <section className="new-key" aria-live="polite">
      <h2>Your new key &ldquo;{made.key.name}&rdquo;</h2>
      <p>Copy it now and keep it somewhere safe. It is not shown again; if you lose it, revoke it and make another.</p>
      <div className="secret">
        <code data-testid="new-key-secret">{made.secret}</code>
        <CopyButton text={made.secret} label="Copy key" />
      </div>
      <Code title="Try it" code={test} />
      <div className="form-actions">
        <button type="button" className="btn btn--ghost btn--small" onClick={onStart}>
          More examples
        </button>
        <button type="button" className="btn btn--primary btn--small" onClick={onDone}>
          I saved it
        </button>
      </div>
    </section>
  );
}
