"use client";
// Connectors: the MCP servers a user added, in a panel to add, sign in to, switch on and off, and set
// what each tool may do; and a small menu in the composer to switch them on and off.
import { useEffect, useRef, useState } from "react";
import type { ConnectorView, Permission } from "@/lib/connectors";
import { ChevronDownIcon, CloseIcon, PlugIcon, PlusIcon } from "./Icons";

export type { ConnectorView };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `The server answered ${res.status}.`);
  return body as T;
}

type Outcome = { connector: ConnectorView; signInUrl?: string };

/** Opens a sign-in in a window of its own; in this tab if the browser blocks the window. */
function openSignIn(url: string, w?: Window | null) {
  if (w && !w.closed) {
    w.location.href = url;
    return;
  }
  const opened = window.open(url, "quirq-connector-sign-in", "popup,width=520,height=720");
  if (!opened) window.location.href = url;
}

const STATUS: Record<ConnectorView["status"], string> = { new: "Not connected", ok: "Connected", needs_auth: "Sign-in needed", error: "Not working" };
const PERMISSIONS: { value: Permission; label: string; title: string }[] = [
  { value: "allow", label: "Allow", title: "Runs when the model calls it" },
  { value: "ask", label: "Ask", title: "You confirm each call in the chat" },
  { value: "off", label: "Off", title: "Not offered to the model" },
];
const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

export function ConnectorsPanel({
  connectors,
  setConnectors,
  reload,
  onClose,
}: {
  connectors: ConnectorView[];
  setConnectors: (fn: (list: ConnectorView[]) => ConnectorView[]) => void;
  reload: () => Promise<void>;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(connectors.length === 0);
  const [signIns, setSignIns] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const put = (c: ConnectorView) => setConnectors((list) => (list.some((x) => x.id === c.id) ? list.map((x) => (x.id === c.id ? c : x)) : [...list, c]));
  const took = (o: Outcome) => {
    put(o.connector);
    setSignIns((s) => {
      const next = { ...s };
      if (o.signInUrl) next[o.connector.id] = o.signInUrl;
      else delete next[o.connector.id];
      return next;
    });
  };
  const doing = async (id: string, what: string, work: () => Promise<void>) => {
    setBusy((b) => ({ ...b, [id]: what }));
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy((b) => {
        const next = { ...b };
        delete next[id];
        return next;
      });
    }
  };

  const change = (c: ConnectorView, body: Record<string, unknown>) =>
    doing(c.id, "saving", async () => put((await api<{ connector: ConnectorView }>(`/api/connectors/${c.id}`, { method: "PATCH", body: JSON.stringify(body) })).connector));

  const refresh = (c: ConnectorView, signingIn: boolean) => {
    // A sign-in window must open while handling the click: open it now, and point it at the server once known.
    const w = signingIn ? window.open("", "quirq-connector-sign-in", "popup,width=520,height=720") : null;
    return doing(c.id, signingIn ? "signing in" : "refreshing", async () => {
      try {
        const o = await api<Outcome>(`/api/connectors/${c.id}/refresh`, { method: "POST" });
        took(o);
        if (o.signInUrl && signingIn) openSignIn(o.signInUrl, w);
        else w?.close();
      } catch (e) {
        w?.close();
        throw e;
      }
    });
  };

  const remove = (c: ConnectorView) => {
    if (!confirm(`Remove ${c.name}? Its tools stop working in your chats, and its key or sign-in is deleted here.`)) return;
    return doing(c.id, "removing", async () => {
      await api(`/api/connectors/${c.id}`, { method: "DELETE" });
      setConnectors((list) => list.filter((x) => x.id !== c.id));
    });
  };

  const total = connectors.filter((c) => c.enabled && c.status !== "needs_auth").reduce((n, c) => n + c.tokens, 0);

  return (
    <div className="dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog dialog--wide" role="dialog" aria-modal="true" aria-labelledby="connectors-title">
        <header className="dialog-head">
          <h2 id="connectors-title">Connectors</h2>
          <span className="pill pill--quiet">MCP</span>
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <CloseIcon size={16} />
          </button>
        </header>
        <p className="dialog-lead">
          Connect MCP servers to give the model more tools: your docs, tickets, code and more. Their tools run on quirq chat&apos;s server,
          on models marked <span className="tag tag--inline">tools</span>.
        </p>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <ul className="connectors">
          {connectors.map((c) => (
            <ConnectorCard
              key={c.id}
              c={c}
              busy={busy[c.id]}
              signInUrl={signIns[c.id]}
              onToggle={(enabled) => change(c, { enabled })}
              onPermission={(tool, permission) => change(c, { permissions: { [tool]: permission } })}
              onRefresh={() => refresh(c, false)}
              onSignIn={() => (signIns[c.id] ? openSignIn(signIns[c.id]) : refresh(c, true))}
              onRemove={() => remove(c)}
            />
          ))}
        </ul>
        {connectors.length > 0 && (
          <p className={`dialog-note ${total > 6000 ? "dialog-note--warn" : ""}`}>
            Your connectors&apos; tools add about {tokens(total)} tokens to every message, counted against your token limits.
            {total > 6000 && " Turn off tools you don't need."}
          </p>
        )}

        {adding ? (
          <AddForm
            onCancel={connectors.length ? () => setAdding(false) : undefined}
            onAdded={(o) => {
              took(o);
              setAdding(false);
            }}
          />
        ) : (
          <button type="button" className="btn btn--ghost btn--add" onClick={() => setAdding(true)}>
            <PlusIcon size={16} /> Add a connector
          </button>
        )}

        <p className="dialog-note">
          Only connect servers you trust. A tool the server says only reads runs when the model calls it; any other tool asks you first,
          in the chat. What a tool returns goes to the model, and text in it could try to steer the model, so check what you allow.
          Keys and sign-ins are stored encrypted and never sent to your browser.
        </p>
        <button type="button" className="link-btn link-btn--quiet" onClick={() => void reload()}>
          Reload the list
        </button>
      </section>
    </div>
  );
}

function ConnectorCard({
  c,
  busy,
  signInUrl,
  onToggle,
  onPermission,
  onRefresh,
  onSignIn,
  onRemove,
}: {
  c: ConnectorView;
  busy?: string;
  signInUrl?: string;
  onToggle: (enabled: boolean) => void;
  onPermission: (tool: string, p: Permission) => void;
  onRefresh: () => void;
  onSignIn: () => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const state = !c.enabled ? "off" : c.status;
  const offered = c.tools.filter((t) => t.permission !== "off").length;
  return (
    <li className={`connector connector--${state}`}>
      <div className="connector-top">
        <span className="connector-icon" aria-hidden="true">
          <PlugIcon size={16} />
        </span>
        <div className="connector-what">
          <b>{c.name}</b>
          <span className="connector-host" title={c.url}>
            {c.host}
            {c.auth === "header" ? ` · key in ${c.headerName}` : c.signedIn ? " · signed in" : ""}
          </span>
        </div>
        <span className={`status status--${state}`}>{busy ? `${busy[0].toUpperCase()}${busy.slice(1)}…` : c.enabled ? STATUS[c.status] : "Off"}</span>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={c.enabled}
          aria-label={`Use ${c.name} in chats`}
          title={c.enabled ? "On: its tools are offered to the model" : "Off"}
          onClick={() => onToggle(!c.enabled)}
          disabled={Boolean(busy)}
        >
          <i />
        </button>
      </div>

      {c.error && <p className="connector-error">{c.error}</p>}
      {c.status === "needs_auth" && (
        <div className="connector-signin">
          <span>{signInUrl || !c.signedIn ? `${c.host} asks you to sign in to it.` : "Sign in again to use its tools."}</span>
          <button type="button" className="btn btn--primary btn--small" onClick={onSignIn} disabled={Boolean(busy)}>
            Sign in to {c.host}
          </button>
        </div>
      )}

      <div className="connector-row">
        <button type="button" className="link-btn link-btn--quiet connector-tools-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)} disabled={!c.tools.length}>
          {c.tools.length ? `${offered} of ${c.tools.length} tool${c.tools.length === 1 ? "" : "s"} on · about ${tokens(c.tokens)} tokens a message` : "No tools yet"}
          {c.tools.length > 0 && <ChevronDownIcon size={12} className={open ? "flip" : ""} />}
        </button>
        <span className="connector-actions">
          <button type="button" className="link-btn link-btn--quiet" onClick={onRefresh} disabled={Boolean(busy)}>
            Refresh
          </button>
          <button type="button" className="link-btn link-btn--danger" onClick={onRemove} disabled={Boolean(busy)}>
            Remove
          </button>
        </span>
      </div>

      {open && (
        <ul className="connector-tools">
          {c.tools.map((t) => (
            <li key={t.name}>
              <div className="ctool-what">
                <b>{t.title || t.name}</b>
                {t.title && <code>{t.name}</code>}
                {t.readOnly ? <span className="tag tag--inline">reads only</span> : <span className="tag tag--inline tag--warn">may change things</span>}
                {t.description && <p title={t.description}>{t.description}</p>}
              </div>
              <div className="seg" role="group" aria-label={`What ${t.title || t.name} may do`}>
                {PERMISSIONS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    aria-pressed={t.permission === p.value}
                    title={p.title}
                    onClick={() => t.permission !== p.value && onPermission(t.name, p.value)}
                    disabled={Boolean(busy)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function AddForm({ onAdded, onCancel }: { onAdded: (o: Outcome) => void; onCancel?: () => void }) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [withKey, setWithKey] = useState(false);
  const [headerName, setHeaderName] = useState("Authorization");
  const [headerValue, setHeaderValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const o = await api<Outcome>("/api/connectors", {
        method: "POST",
        body: JSON.stringify({ url, name, ...(withKey && headerValue ? { headerName, headerValue } : {}) }),
      });
      onAdded(o);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="add-form" onSubmit={submit}>
      <h3>Add a connector</h3>
      <label>
        <span>Server URL</span>
        <input type="url" required placeholder="https://example.com/mcp" value={url} onChange={(e) => setUrl(e.target.value)} autoFocus inputMode="url" />
      </label>
      <label>
        <span>Name (optional)</span>
        <input type="text" maxLength={40} placeholder="Taken from the server if you leave it empty" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={withKey} onChange={(e) => setWithKey(e.target.checked)} />
        <span>It needs an API key or token</span>
      </label>
      {withKey ? (
        <div className="add-key">
          <label>
            <span>Header</span>
            <input type="text" value={headerName} onChange={(e) => setHeaderName(e.target.value)} spellCheck={false} />
          </label>
          <label>
            <span>Value</span>
            <input type="password" placeholder="Bearer …" value={headerValue} onChange={(e) => setHeaderValue(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
        </div>
      ) : (
        <p className="form-hint">Without a key, a server that needs one asks you to sign in to it (OAuth).</p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions">
        {onCancel && (
          <button type="button" className="btn btn--ghost btn--small" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn btn--primary btn--small" disabled={busy || !url.trim()}>
          {busy ? "Connecting…" : "Connect"}
        </button>
      </div>
    </form>
  );
}

/** The composer's connectors button: switch connectors on and off for chats, or open the panel. */
export function ConnectorsMenu({
  connectors,
  onToggle,
  onManage,
}: {
  connectors: ConnectorView[];
  onToggle: (c: ConnectorView, enabled: boolean) => void;
  onManage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const on = connectors.filter((c) => c.enabled && c.status === "ok").length;
  return (
    <div className="cmenu" ref={ref}>
      <button
        type="button"
        className={`chip ${on ? "chip--set" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Connectors: tools from MCP servers"
        onClick={() => (connectors.length ? setOpen((o) => !o) : onManage())}
      >
        <PlugIcon size={16} />
        <span className="chip-text">{connectors.length ? "Connectors" : "Connect"}</span>
        {on > 0 && <span className="chip-count">{on}</span>}
      </button>
      {open && (
        <div className="menu cmenu-list" role="menu">
          {connectors.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitemcheckbox"
              aria-checked={c.enabled}
              onClick={() => onToggle(c, !c.enabled)}
              title={c.status === "ok" ? `${c.tools.filter((t) => t.permission !== "off").length} tools` : STATUS[c.status]}
            >
              <span className={`dot dot--${!c.enabled ? "off" : c.status}`} aria-hidden="true" />
              <span className="cmenu-name">{c.name}</span>
              <span className="switch switch--small" aria-hidden="true" data-on={c.enabled}>
                <i />
              </span>
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            className="cmenu-manage"
            onClick={() => {
              setOpen(false);
              onManage();
            }}
          >
            Manage connectors…
          </button>
        </div>
      )}
    </div>
  );
}
