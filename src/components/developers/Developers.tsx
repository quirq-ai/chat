"use client";
// The Developers page: keys, usage, code to start with, tool setups, the models, a playground and the plan.
// One page with a tab per part; the tab is kept in the address (#keys, #usage, ...), so it can be linked to.
import { UserButton } from "@clerk/nextjs";
import { useCallback, useEffect, useState } from "react";
import type { Owner } from "@/lib/developer";
import type { PlanLimits } from "@/lib/inference";
import { QuirqWordmark } from "../Icons";
import { Keys } from "./Keys";
import { Models } from "./Models";
import { Plan } from "./Plan";
import { Playground } from "./Playground";
import { Quickstart, Tools } from "./Quickstart";
import type { Ctx } from "./snippets";
import { UsageTab } from "./UsageTab";

const TABS = [
  { id: "keys", label: "API keys" },
  { id: "usage", label: "Usage" },
  { id: "quickstart", label: "Quickstart" },
  { id: "tools", label: "Tools" },
  { id: "models", label: "Models" },
  { id: "playground", label: "Playground" },
  { id: "plan", label: "Plan" },
] as const;
export type Tab = (typeof TABS)[number]["id"];

export type DevProps = {
  base: string;
  owners: Owner[];
  models: string[]; // every model served now
  chatModels: string[];
  defaultModel: string;
  stt: string;
  tts: string;
  plans: Record<string, PlanLimits> | null;
  userName: string;
};

export function Developers(p: DevProps) {
  const [tab, setTab] = useState<Tab>("keys");
  const [example, setExample] = useState("chat");
  const [ownerId, setOwnerId] = useState(p.owners[0].id);
  const owner = p.owners.find((o) => o.id === ownerId) ?? p.owners[0];
  const ctx: Ctx = { base: p.base, model: p.defaultModel, stt: p.stt, tts: p.tts };

  useEffect(() => {
    const read = () => {
      const [t, q] = location.hash.slice(1).split("?");
      if (TABS.some((x) => x.id === t)) setTab(t as Tab);
      const ex = new URLSearchParams(q).get("example");
      if (ex) setExample(ex);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const go = useCallback((t: Tab, ex?: string) => {
    setTab(t);
    if (ex) setExample(ex);
    history.replaceState(null, "", `#${t}${ex ? `?example=${ex}` : ""}`);
    document.querySelector(".dev-main")?.scrollTo({ top: 0 });
  }, []);

  return (
    <div className="dev">
      <header className="dev-top">
        <a className="brand" href="/">
          <QuirqWordmark height={19} />
          <span className="brand-name">developers</span>
        </a>
        <a className="dev-back" href="/">
          ← Back to chat
        </a>
        <div className="dev-who">
          <span>{p.userName}</span>
          <UserButton />
        </div>
      </header>
      <div className="dev-body">
        <nav className="dev-tabs" aria-label="Developer sections">
          {TABS.map((t) => (
            <a
              key={t.id}
              href={`#${t.id}`}
              aria-current={tab === t.id ? "page" : undefined}
              onClick={(e) => (e.preventDefault(), go(t.id))}
            >
              {t.label}
            </a>
          ))}
        </nav>
        <main className="dev-main">
          <div className="dev-page">
            {tab === "keys" && (
              <Keys owners={p.owners} owner={owner} setOwner={setOwnerId} models={p.models} ctx={ctx} onStart={() => go("quickstart")} />
            )}
            {tab === "usage" && <UsageTab owners={p.owners} owner={owner} setOwner={setOwnerId} />}
            {tab === "quickstart" && <Quickstart ctx={ctx} example={example} setExample={setExample} />}
            {tab === "tools" && <Tools ctx={ctx} />}
            {tab === "models" && <Models models={p.models} ctx={ctx} onExample={(ex) => go("quickstart", ex)} onPlay={() => go("playground")} />}
            {tab === "playground" && <Playground models={p.chatModels} defaultModel={p.defaultModel} ctx={ctx} />}
            {tab === "plan" && <Plan plans={p.plans} owners={p.owners} />}
          </div>
        </main>
      </div>
    </div>
  );
}

/** Whose keys or usage: shown when the user is in a team. */
export function OwnerPicker({ owners, owner, setOwner }: { owners: Owner[]; owner: Owner; setOwner: (id: string) => void }) {
  if (owners.length < 2) return null;
  return (
    <label className="owner-pick">
      <span>For</span>
      <select value={owner.id} onChange={(e) => setOwner(e.target.value)}>
        {owners.map((o) => (
          <option key={o.id} value={o.id}>
            {o.kind === "personal" ? "You (personal)" : `${o.name} (team${o.canManage ? ", admin" : ""})`}
          </option>
        ))}
      </select>
    </label>
  );
}

export const when = (ms: number | null | undefined) => {
  if (!ms) return "—";
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `today ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};
export const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const full = (n: number) => n.toLocaleString("en-US");

export async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || `The server answered ${res.status}.`);
  return body as T;
}
