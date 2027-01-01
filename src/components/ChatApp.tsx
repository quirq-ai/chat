"use client";
import { UserButton } from "@clerk/nextjs";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Approval, Attachment, Conversation, ConversationRow, MessageRow, Shown, Step, ToolCallRecord } from "@/lib/db";
import type { Usage } from "@/lib/inference";
import {
  AlertIcon,
  ArrowDownIcon,
  CameraIcon,
  ChevronDownIcon,
  CloseIcon,
  DeleteIcon,
  EditIcon,
  InstallIcon,
  LightbulbIcon,
  MicIcon,
  MenuIcon,
  MoreIcon,
  NewChatIcon,
  PaperclipIcon,
  CodeIcon,
  PlugIcon,
  RetryIcon,
  ScreenShareIcon,
  SendIcon,
  SidebarIcon,
  QuirqIcon,
  QuirqMark,
  QuirqWordmark,
  StopIcon,
  ToolIcon,
} from "./Icons";
import { AttachmentTray, kindOf, Lightbox, MessageMedia, useAttachments } from "./Attachments";
import { type ConnectorView, ConnectorsMenu, ConnectorsPanel } from "./Connectors";
import { CopyButton, Markdown } from "./Markdown";
import { InstallBanner, useInstall } from "./Pwa";
import { UsageCard, UsagePanel } from "./Usage";
import { type SavedTurn, VoiceMode } from "./Voice";

type UiStatus = MessageRow["status"] | "streaming";
/** asking: waiting for the person to allow it (approvalId is the question); deciding: their answer is on its way. */
type UiCall = ToolCallRecord & { running?: boolean; asking?: boolean; approvalId?: string; deciding?: boolean; askError?: string };
type Decision = "allow" | "always" | "deny";
type UiStep = Omit<Step, "calls"> & { calls: UiCall[] };
type UiMessage = {
  key: string;
  id?: number;
  role: MessageRow["role"];
  content: string;
  reasoning: string;
  steps: UiStep[];
  status: UiStatus;
  error?: string;
  /** While the answer waits out a limit of the plan. */
  notice?: string;
  /** Asked in voice mode with the camera on or the screen shared. */
  shown?: Shown;
  /** Photos and clips sent with a question. */
  attachments?: Attachment[];
};
type Props = {
  conversations: ConversationRow[];
  initial: Conversation | null;
  userName: string;
  keyError: string | null;
};

const SUGGESTIONS = [
  { title: "Explain a concept", prompt: "Explain how a transformer language model works, in plain words." },
  { title: "Write some code", prompt: "Write a Python function that checks whether a string is a palindrome, with tests." },
  { title: "Help me plan", prompt: "Help me plan a focused week: three goals, and what to do each day." },
  { title: "Brainstorm", prompt: "Give me 10 name ideas for a small app that tracks reading habits." },
];

let seq = 0;
const nextKey = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`;
const toUi = (m: MessageRow): UiMessage => ({ key: `db${m.id}`, ...m });
/** Calls still running when an answer ends didn't finish. */
const settle = (steps: UiStep[]): UiStep[] =>
  steps.map((st) => ({
    ...st,
    calls: st.calls.map((c) =>
      c.running || c.asking ? { ...c, running: false, asking: false, deciding: false, ok: false, result: c.result || "Stopped before this finished." } : c,
    ),
  }));

function readStored(name: string): string | null {
  try {
    return localStorage.getItem(`xo-chat:${name}`);
  } catch {
    return null;
  }
}
function store(name: string, value: string) {
  try {
    localStorage.setItem(`xo-chat:${name}`, value);
  } catch {
    /* private mode */
  }
}

function groupOf(updatedAt: number, now: Date): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (updatedAt >= day) return "Today";
  if (updatedAt >= day - 86_400_000) return "Yesterday";
  if (updatedAt >= day - 7 * 86_400_000) return "Previous 7 days";
  if (updatedAt >= day - 30 * 86_400_000) return "Previous 30 days";
  return "Older";
}

export function ChatApp({ conversations: initialList, initial, userName, keyError }: Props) {
  const [conversations, setConversations] = useState(initialList);
  const [activeId, setActiveId] = useState<string | null>(initial?.id ?? null);
  const [messages, setMessages] = useState<UiMessage[]>(() => (initial ? initial.messages.map(toUi) : []));
  const [streaming, setStreaming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [toolModels, setToolModels] = useState<string[]>([]);
  const [model, setModel] = useState<string>(initial?.model ?? "");
  const [think, setThink] = useState(false);
  const [input, setInput] = useState("");
  const [sidebar, setSidebar] = useState(true); // desktop: shown or folded away
  const [drawer, setDrawer] = useState(false); // phone: the sidebar slides over the chat
  const [banner, setBanner] = useState<string | null>(keyError);
  const [atBottom, setAtBottom] = useState(true);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [connectors, setConnectors] = useState<ConnectorView[]>([]);
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const install = useInstall();
  const [installSteps, setInstallSteps] = useState(false);
  const [voice, setVoice] = useState<{ ctx: AudioContext; conversationId: string | null } | null>(null);
  const media = useAttachments();
  const fileRef = useRef<HTMLInputElement>(null);
  const [lightbox, setLightbox] = useState<Attachment | null>(null);
  const closeLightbox = useCallback(() => setLightbox(null), []);
  const [dragging, setDragging] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickRef = useRef(true);

  // Settings this device remembers.
  useEffect(() => {
    setThink(readStored("think") === "1");
    if (readStored("sidebar") === "0") setSidebar(false);
  }, []);

  useEffect(() => {
    let live = true;
    fetch("/api/models")
      .then((r) => r.json())
      .then((body: { models?: string[]; default?: string | null; tools?: string[]; error?: string }) => {
        if (!live) return;
        const list = body.models ?? [];
        setModels(list);
        setToolModels(body.tools ?? []);
        if (body.error && !list.length) setBanner((b) => b ?? `Models: ${body.error}`);
        setModel((current) => {
          if (current && list.includes(current)) return current;
          const saved = readStored("model");
          if (saved && list.includes(saved)) return saved;
          return body.default ?? list[0] ?? current;
        });
      })
      .catch(() => live && setBanner((b) => b ?? "Could not reach the server to list models."));
    return () => {
      live = false;
    };
  }, []);

  const loadUsage = useCallback(async () => {
    try {
      const res = await fetch("/api/usage");
      const body = await res.json();
      if (res.status === 403) {
        setUsage(null); // blocked: what was left no longer counts
        setBanner(body.error);
      }
      if (!res.ok) throw new Error(body.error || `The server answered ${res.status}.`);
      setUsage(body as Usage);
      setUsageError(null);
    } catch (e) {
      setUsageError((e as Error).message);
    }
  }, []);

  const loadConnectors = useCallback(async () => {
    try {
      const res = await fetch("/api/connectors");
      if (res.ok) setConnectors(((await res.json()) as { connectors: ConnectorView[] }).connectors);
    } catch {
      /* shown as none */
    }
  }, []);

  // A connector's sign-in finishes in its own window, which tells this one (or comes back here with ?connectors).
  useEffect(() => {
    void loadConnectors();
    const params = new URLSearchParams(window.location.search);
    if (params.has("connectors")) {
      setConnectorsOpen(true);
      params.delete("connectors");
      window.history.replaceState(null, "", window.location.pathname + (params.size ? `?${params}` : ""));
    }
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "quirq-connector") void loadConnectors();
    };
    const onWindowMessage = (e: MessageEvent) => e.origin === window.location.origin && onMessage(e);
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("quirq-connectors");
      channel.onmessage = onMessage;
    } catch {
      /* older browsers: the message below, or focus */
    }
    window.addEventListener("message", onWindowMessage);
    return () => {
      channel?.close();
      window.removeEventListener("message", onWindowMessage);
    };
  }, [loadConnectors]);

  const toggleConnector = useCallback(async (c: ConnectorView, enabled: boolean) => {
    setConnectors((list) => list.map((x) => (x.id === c.id ? { ...x, enabled } : x)));
    const res = await fetch(`/api/connectors/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
    if (res.ok) {
      const { connector } = (await res.json()) as { connector: ConnectorView };
      setConnectors((list) => list.map((x) => (x.id === connector.id ? connector : x)));
    } else setConnectors((list) => list.map((x) => (x.id === c.id ? { ...x, enabled: !enabled } : x)));
  }, []);

  useEffect(() => {
    void loadUsage();
    const onFocus = () => void loadUsage();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadUsage]);

  // Keep the newest words in view while the answer streams, unless the reader scrolled up.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    stickRef.current = near;
    setAtBottom(near);
  };
  const toBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [input]);

  const patchLast = useCallback((fn: (m: UiMessage) => UiMessage) => {
    setMessages((list) => {
      const i = list.length - 1;
      if (i < 0 || list[i].role !== "assistant") return list;
      const copy = list.slice();
      copy[i] = fn(list[i]);
      return copy;
    });
  }, []);

  const patchCall = useCallback(
    (id: string, fn: (c: UiCall) => UiCall) =>
      patchLast((m) => ({ ...m, steps: m.steps.map((st) => ({ ...st, calls: st.calls.map((c) => (c.id === id ? fn(c) : c)) })) })),
    [patchLast],
  );

  /** The person's answer to a connector tool that asked first. */
  const decide = useCallback(
    async (c: UiCall, decision: Decision) => {
      if (!c.approvalId) return;
      patchCall(c.id, (x) => ({ ...x, deciding: true, askError: undefined }));
      try {
        const res = await fetch("/api/chat/approve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: c.approvalId, decision }),
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `The server answered ${res.status}.`);
        patchCall(c.id, (x) => ({ ...x, asking: false, deciding: false }));
      } catch (e) {
        patchCall(c.id, (x) => ({ ...x, deciding: false, askError: (e as Error).message }));
      }
    },
    [patchCall],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const touch = (id: string, fields: Partial<ConversationRow> = {}) =>
    setConversations((list) => {
      const found = list.find((c) => c.id === id);
      const row: ConversationRow = { id, title: "New chat", model: null, ...found, ...fields, updatedAt: Date.now() };
      return [row, ...list.filter((c) => c.id !== id)];
    });

  function startVoice() {
    stop();
    // made here, in the click, so the browser lets it play sound
    const ctx = new AudioContext({ latencyHint: "interactive" });
    void ctx.resume();
    setVoice({ ctx, conversationId: activeId });
  }

  const endVoice = useCallback(() => setVoice(null), []);

  const voiceSaved = useCallback((t: SavedTurn) => {
    setActiveId(t.conversationId);
    if (window.location.pathname !== `/c/${t.conversationId}`) window.history.pushState(null, "", `/c/${t.conversationId}`);
    setConversations((list) => {
      const found = list.find((c) => c.id === t.conversationId);
      const row: ConversationRow = { id: t.conversationId, title: t.title ?? found?.title ?? "New chat", model: found?.model ?? null, updatedAt: Date.now() };
      return [row, ...list.filter((c) => c.id !== t.conversationId)];
    });
    setMessages((list) => [
      ...list,
      { key: `db${t.userMessageId}`, id: t.userMessageId, role: "user", content: t.user, reasoning: "", steps: [], status: "done", shown: t.shown },
      { key: `db${t.assistantMessageId}`, id: t.assistantMessageId, role: "assistant", content: t.assistant, reasoning: "", steps: [], status: t.stopped ? "stopped" : "done" },
    ]);
    stickRef.current = true;
  }, []);

  async function run(body: Record<string, unknown>) {
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    stickRef.current = true;
    let conversationId = (body.conversationId as string | undefined) ?? null;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, model, think, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `The server answered ${res.status}.`);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          switch (ev.type) {
            case "start":
              conversationId = ev.conversationId;
              if (ev.created) {
                setActiveId(ev.conversationId);
                window.history.replaceState(null, "", `/c/${ev.conversationId}`);
              }
              touch(ev.conversationId, ev.created ? { title: ev.title, model } : {});
              break;
            case "reasoning":
              patchLast((m) => ({ ...m, reasoning: m.reasoning + ev.text, notice: undefined }));
              break;
            case "text":
              patchLast((m) => ({ ...m, content: m.content + ev.text, notice: undefined }));
              break;
            case "wait":
              patchLast((m) => ({ ...m, notice: `Over your plan's limit: continuing in ${ev.seconds} s…` }));
              break;
            case "tool_call":
              // The first call of a round: what the model wrote so far belongs to that round.
              patchLast((m) => {
                const steps = m.steps.slice();
                let content = m.content;
                if (steps.length <= ev.round) {
                  steps.push({ text: content, calls: [] });
                  content = "";
                }
                const last = steps[steps.length - 1];
                const call: UiCall = { id: ev.id, name: ev.name, args: ev.args, label: ev.label, ok: false, result: "", running: true, connector: ev.connector };
                steps[steps.length - 1] = { ...last, calls: [...last.calls, call] };
                return { ...m, steps, content, notice: undefined };
              });
              break;
            case "approval":
              patchCall(ev.id, (c) => ({ ...c, asking: true, approvalId: ev.approvalId }));
              patchLast((m) => ({ ...m, notice: undefined }));
              break;
            case "tool_result":
              patchCall(ev.id, (c) => ({ ...c, ok: ev.ok, result: ev.result, approval: ev.approval, running: false, asking: false, deciding: false }));
              if (ev.approval === "always") void loadConnectors();
              break;
            case "ping":
              break;
            case "done":
              patchLast((m) => ({ ...m, id: ev.messageId, status: ev.status }));
              break;
            case "error":
              patchLast((m) => ({ ...m, status: "error", error: ev.message }));
              break;
            case "title":
              if (conversationId) touch(conversationId, { title: ev.title });
              break;
          }
        }
      }
      patchLast((m) => (m.status === "streaming" ? { ...m, status: "done", steps: settle(m.steps) } : { ...m, steps: settle(m.steps) }));
    } catch (e) {
      if (controller.signal.aborted) patchLast((m) => ({ ...m, status: "stopped", steps: settle(m.steps) }));
      else patchLast((m) => ({ ...m, status: "error", error: (e as Error).message, steps: settle(m.steps) }));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setStreaming(false);
      void loadUsage();
    }
  }

  function send(text?: string) {
    const content = (text ?? input).trim();
    // A suggestion sends its own words; what waits in the composer stays for the person's own message.
    const withMedia = text === undefined && media.items.length > 0;
    if ((!content && !withMedia) || streaming) return;
    if (withMedia && (media.busy || media.failed)) return;
    const attachments = withMedia ? media.take() : [];
    if (text === undefined) setInput("");
    setMessages((list) => [
      ...list,
      { key: nextKey(), role: "user", content, reasoning: "", steps: [], status: "done", attachments },
      { key: nextKey(), role: "assistant", content: "", reasoning: "", steps: [], status: "streaming" },
    ]);
    void run({ conversationId: activeId ?? undefined, content, attachments: attachments.map((a) => a.id) });
  }

  /** Files dragged onto the page, or pasted: photos and clips go to the composer. */
  function takeFiles(files: FileList | File[] | null | undefined): boolean {
    const list = Array.from(files ?? []);
    if (!list.length) return false;
    media.add(list);
    inputRef.current?.focus();
    return true;
  }
  const dragsFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  function regenerate() {
    if (!activeId || streaming) return;
    setMessages((list) => {
      let end = list.length;
      while (end > 0 && list[end - 1].role === "assistant") end--;
      return [...list.slice(0, end), { key: nextKey(), role: "assistant", content: "", reasoning: "", steps: [], status: "streaming" }];
    });
    void run({ conversationId: activeId, regenerate: true });
  }

  const open = useCallback(
    async (id: string | null, push = true) => {
      stop();
      setDrawer(false);
      setActiveId(id);
      if (push) window.history.pushState(null, "", id ? `/c/${id}` : "/");
      if (!id) {
        setMessages([]);
        setTimeout(() => inputRef.current?.focus(), 0);
        return;
      }
      setLoading(true);
      setMessages([]);
      try {
        const res = await fetch(`/api/conversations/${id}`);
        if (!res.ok) throw new Error();
        const { conversation } = (await res.json()) as { conversation: Conversation };
        setMessages(conversation.messages.map(toUi));
        if (conversation.model) setModel((m) => (models.length && !models.includes(conversation.model!) ? m : conversation.model!));
        stickRef.current = true;
      } catch {
        setActiveId(null);
        window.history.replaceState(null, "", "/");
      } finally {
        setLoading(false);
      }
    },
    [models, stop],
  );

  useEffect(() => {
    const onPop = () => {
      const m = /^\/c\/([\w-]+)/.exec(window.location.pathname);
      void open(m ? m[1] : null, false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [open]);

  async function rename(id: string, title: string) {
    const clean = title.trim();
    if (!clean) return;
    touch(id, { title: clean });
    await fetch(`/api/conversations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: clean }),
    });
  }

  async function remove(id: string) {
    const row = conversations.find((c) => c.id === id);
    if (!confirm(`Delete “${row?.title ?? "this chat"}”? This can't be undone.`)) return;
    const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (!res.ok) return;
    setConversations((list) => list.filter((c) => c.id !== id));
    if (id === activeId) void open(null);
  }

  // Shortcuts: ⌘/Ctrl+Shift+O starts a new chat, Esc stops an answer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void open(null);
      } else if (e.key === "Escape" && abortRef.current) stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, stop]);

  const groups = useMemo(() => {
    const now = new Date();
    const out: { label: string; rows: ConversationRow[] }[] = [];
    for (const c of conversations) {
      const label = groupOf(c.updatedAt, now);
      const last = out.at(-1);
      if (last?.label === label) last.rows.push(c);
      else out.push({ label, rows: [c] });
    }
    return out;
  }, [conversations]);

  const lastAssistant = messages.findLastIndex((m) => m.role === "assistant");
  const empty = messages.length === 0 && !loading;
  const toggleSidebar = () => {
    if (window.matchMedia("(max-width: 767px)").matches) setDrawer((d) => !d);
    else
      setSidebar((s) => {
        store("sidebar", s ? "0" : "1");
        return !s;
      });
  };

  return (
    <div className={`app ${sidebar ? "" : "app--folded"} ${drawer ? "app--drawer" : ""}`}>
      <aside className="side" aria-label="Chats">
        <div className="side-top">
          <a className="brand" href="/" onClick={(e) => (e.preventDefault(), void open(null))}>
            <QuirqWordmark height={19} />
            <span className="brand-name">chat</span>
          </a>
          <button className="icon-btn" type="button" onClick={toggleSidebar} aria-label="Close sidebar" title="Close sidebar">
            <SidebarIcon />
          </button>
        </div>
        <button className="new-chat" type="button" onClick={() => void open(null)}>
          <NewChatIcon size={16} />
          <span>New chat</span>
          <kbd>⇧⌘O</kbd>
        </button>
        <nav className="history">
          {groups.length === 0 && <p className="history-empty">Your chats will show up here.</p>}
          {groups.map((g) => (
            <section key={g.label}>
              <h3>{g.label}</h3>
              <ul>
                {g.rows.map((c) => (
                  <HistoryRow
                    key={c.id}
                    row={c}
                    active={c.id === activeId}
                    onOpen={() => void open(c.id)}
                    onRename={(t) => void rename(c.id, t)}
                    onDelete={() => void remove(c.id)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </nav>
        <button type="button" className="side-link" onClick={() => (setConnectorsOpen(true), setDrawer(false), void loadConnectors())}>
          <PlugIcon size={16} />
          <span>Connectors</span>
          {connectors.length > 0 && <span className="side-count">{connectors.filter((c) => c.enabled && c.status === "ok").length}</span>}
        </button>
        <a className="side-link" href="/developers">
          <CodeIcon size={16} />
          <span>Developers</span>
        </a>
        {install && (
          <>
            <button
              type="button" className="side-link" aria-expanded={install.kind === "steps" ? installSteps : undefined}
              onClick={() => (install.kind === "prompt" ? void install.run() : setInstallSteps((v) => !v))}
            >
              <InstallIcon size={16} />
              <span>Install app</span>
            </button>
            {install.kind === "steps" && installSteps && <p className="side-hint">{install.text}</p>}
          </>
        )}
        <UsageCard usage={usage} error={usageError} onOpen={() => (setUsageOpen(true), void loadUsage())} />
        <div className="side-foot">
          <UserButton />
          <div className="who">
            <span className="who-name">{userName}</span>
            <span className="who-plan">{usage?.plan === "pro" ? "Pro plan" : "Free plan"}</span>
          </div>
        </div>
      </aside>
      <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />

      <main
        className="main"
        onDragEnter={(e) => {
          if (dragsFiles(e)) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragOver={(e) => {
          if (dragsFiles(e)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(e) => {
          if (!dragsFiles(e)) return;
          e.preventDefault();
          setDragging(false);
          takeFiles(e.dataTransfer.files);
        }}
      >
        {dragging && (
          <div className="drop" aria-hidden="true">
            <PaperclipIcon size={28} />
            <span>Drop photos or clips to ask about them</span>
          </div>
        )}
        <InstallBanner install={install} />
        <header className="bar">
          <button className="icon-btn bar-toggle" type="button" onClick={toggleSidebar} aria-label="Open sidebar" title="Open sidebar">
            <span className="only-phone">
              <MenuIcon />
            </span>
            <span className="only-desk">
              <SidebarIcon />
            </span>
          </button>
          <ModelPicker models={models} toolModels={toolModels} model={model} onPick={(m) => (setModel(m), store("model", m))} />
          <button className="icon-btn bar-new" type="button" onClick={() => void open(null)} aria-label="New chat" title="New chat">
            <NewChatIcon />
          </button>
        </header>

        {banner && (
          <div className="banner" role="alert">
            <span>{banner}</span>
            <button className="icon-btn" type="button" onClick={() => setBanner(null)} aria-label="Dismiss">
              <CloseIcon size={16} />
            </button>
          </div>
        )}

        <div className="scroll" ref={scrollRef} onScroll={onScroll}>
          {empty ? (
            <div className="hero">
              <QuirqIcon size={48} />
              <h1>What can I help with?</h1>
            </div>
          ) : (
            <div className="thread">
              {loading && <div className="thread-loading">Loading…</div>}
              {messages.map((m, i) =>
                m.role === "user" ? (
                  <div key={m.key} className="msg msg--user">
                    {m.shown && (
                      <span className="msg-shown">
                        {m.shown === "camera" ? <CameraIcon size={14} /> : <ScreenShareIcon size={14} />}
                        {m.shown === "camera" ? "Asked with the camera on" : "Asked while sharing the screen"}
                      </span>
                    )}
                    {m.attachments && m.attachments.length > 0 && <MessageMedia items={m.attachments} onOpen={setLightbox} />}
                    {m.content && <div className="bubble">{m.content}</div>}
                  </div>
                ) : (
                  <AssistantMessage
                    key={m.key}
                    m={m}
                    last={i === lastAssistant}
                    busy={streaming}
                    onRetry={regenerate}
                    onDecide={decide}
                  />
                ),
              )}
            </div>
          )}
        </div>

        <div className="dock">
          {!atBottom && !empty && (
            <button className="to-bottom" type="button" onClick={toBottom} aria-label="Scroll to the newest message">
              <ArrowDownIcon size={16} />
            </button>
          )}
          {empty && (
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s.title} type="button" onClick={() => send(s.prompt)}>
                  <b>{s.title}</b>
                  <span>{s.prompt}</span>
                </button>
              ))}
            </div>
          )}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <AttachmentTray items={media.items} notice={media.notice} onRemove={media.remove} />
            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData.files).filter((f) => kindOf(f));
                if (takeFiles(files) && !e.clipboardData.getData("text/plain")) e.preventDefault();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder="Message quirq chat"
              rows={1}
              autoFocus
              aria-label="Message"
            />
            <div className="composer-row">
              <input
                ref={fileRef}
                type="file"
                accept="image/*,video/*"
                multiple
                hidden
                onChange={(e) => {
                  takeFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="icon-btn attach-btn"
                onClick={() => fileRef.current?.click()}
                aria-label="Add photos and clips"
                title="Add photos and clips"
              >
                <PaperclipIcon size={18} />
              </button>
              <button
                type="button"
                className={`chip ${think ? "chip--on" : ""}`}
                aria-pressed={think}
                title={think ? "The model thinks before it answers (slower, better on hard questions)" : "Fast answers, no thinking"}
                onClick={() =>
                  setThink((t) => {
                    store("think", t ? "0" : "1");
                    return !t;
                  })
                }
              >
                <LightbulbIcon size={16} />
                <span>Think</span>
              </button>
              {toolModels.includes(model) && (
                <ConnectorsMenu connectors={connectors} onToggle={(c, on) => void toggleConnector(c, on)} onManage={() => setConnectorsOpen(true)} />
              )}
              <span className="composer-model">
                {model}
                {toolModels.includes(model) && (
                  <span className="composer-tools" title="This model can use tools: web search, reading pages, a clock, a calculator and your connectors">
                    <ToolIcon size={13} />
                  </span>
                )}
              </span>
              <button
                type="button"
                className="icon-btn voice-start"
                onClick={startVoice}
                disabled={streaming}
                aria-label="Talk with voice"
                title="Talk with voice"
              >
                <MicIcon size={18} />
              </button>
              {streaming ? (
                <button type="button" className="send send--stop" onClick={stop} aria-label="Stop answering" title="Stop (Esc)">
                  <StopIcon size={18} />
                </button>
              ) : (
                <button
                  type="submit"
                  className="send"
                  disabled={(!input.trim() && !media.items.length) || !model || media.busy || media.failed}
                  aria-label="Send"
                  title={media.busy ? "Waiting for the photos and clips to upload" : media.failed ? "Remove the files that failed first" : "Send (Enter)"}
                >
                  <SendIcon size={18} />
                </button>
              )}
            </div>
          </form>
          <p className={`fineprint${empty ? " fineprint--empty" : ""}`}>
            Answers come from open models on quirq inference and can be wrong. Conversations may be reviewed by quirq admins for safety and support.
          </p>
        </div>
      </main>
      {lightbox && <Lightbox item={lightbox} onClose={closeLightbox} />}
      {voice && <VoiceMode ctx={voice.ctx} conversationId={voice.conversationId} onSaved={voiceSaved} onClose={endVoice} />}
      {usageOpen && <UsagePanel usage={usage} error={usageError} onClose={() => setUsageOpen(false)} />}
      {connectorsOpen && (
        <ConnectorsPanel connectors={connectors} setConnectors={setConnectors} reload={loadConnectors} onClose={() => setConnectorsOpen(false)} />
      )}
    </div>
  );
}

function AssistantMessage({
  m,
  last,
  busy,
  onRetry,
  onDecide,
}: {
  m: UiMessage;
  last: boolean;
  busy: boolean;
  onRetry: () => void;
  onDecide: (c: UiCall, d: Decision) => void;
}) {
  const live = m.status === "streaming";
  const running = m.steps.some((st) => st.calls.some((c) => c.running));
  const waiting = live && !m.content && !running && (m.steps.length > 0 || !m.reasoning);
  return (
    <div className="msg msg--assistant">
      <div className="avatar" aria-hidden="true">
        <QuirqMark height={13} />
      </div>
      <div className="msg-body">
        {m.reasoning && (
          <details className="reasoning" open={live && !m.content && !m.steps.length}>
            <summary>{live && !m.content ? "Thinking…" : "Thoughts"}</summary>
            <div className="reasoning-text">{m.reasoning}</div>
          </details>
        )}
        {m.steps.map((st, i) => (
          <div className="step" key={i}>
            {st.text && <Markdown text={st.text} />}
            {st.calls.map((c) => (
              <ToolCallView key={c.id} c={c} onDecide={(d) => onDecide(c, d)} />
            ))}
          </div>
        ))}
        {m.content ? <Markdown text={m.content} /> : waiting ? <Dots /> : null}
        {live && m.notice && <p className="note">{m.notice}</p>}
        {m.status === "streaming" && m.content && <span className="caret" aria-hidden="true" />}
        {m.status === "stopped" && <p className="note">Stopped.</p>}
        {m.status === "error" && (
          <div className="note note--error">
            <span>{m.error || "Something went wrong."}</span>
            {last && !busy && (
              <button type="button" className="link-btn" onClick={onRetry}>
                Try again
              </button>
            )}
          </div>
        )}
        {m.status !== "streaming" && m.status !== "error" && (
          <div className="msg-actions">
            {m.content && <CopyButton text={m.content} />}
            {last && !busy && (
              <button type="button" className="icon-btn" onClick={onRetry} aria-label="Answer again" title="Answer again">
                <RetryIcon size={16} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const DECIDED: Record<Approval, string> = {
  allowed: "you allowed it",
  always: "you allowed it from now on",
  denied: "you declined",
  expired: "not answered in time",
};

function ToolCallView({ c, onDecide }: { c: UiCall; onDecide: (d: Decision) => void }) {
  const state = c.asking ? "asking" : c.running ? "running" : c.ok ? "ok" : c.approval === "denied" ? "declined" : "failed";
  const icon = c.asking ? (
    <PlugIcon size={14} />
  ) : c.running ? (
    <span className="spinner" aria-label="Running" />
  ) : c.ok ? (
    c.connector ? <PlugIcon size={14} /> : <ToolIcon size={14} />
  ) : (
    <AlertIcon size={14} />
  );
  return (
    <div className="tool-wrap">
    <details className={`tool tool--${state}`}>
      <summary>
        <span className="tool-icon">{icon}</span>
        <span className="tool-label">{c.label}</span>
        {c.approval && <span className="tool-decided">· {DECIDED[c.approval]}</span>}
        <ChevronDownIcon size={12} className="tool-chevron" />
      </summary>
      <div className="tool-body">
        <div className="tool-part">
          <span>Input</span>
          <pre>{pretty(c.args)}</pre>
        </div>
        {!c.running && !c.asking && (
          <div className="tool-part">
            <span>{c.ok ? "Result" : c.approval === "denied" || c.approval === "expired" ? "Not run" : "Didn't work"}</span>
            <pre>{c.result}</pre>
          </div>
        )}
      </div>
    </details>
    {c.asking && (
      <div className="ask" role="group" aria-label="Allow this tool to run?">
        <p>
          <b>{c.connector ?? "A connector"}</b> wants to run this. It may change something there. Allow it?
        </p>
        <pre className="ask-args">{pretty(c.args)}</pre>
        <div className="ask-actions">
          <button type="button" className="btn btn--primary btn--small" onClick={() => onDecide("allow")} disabled={c.deciding}>
            Allow once
          </button>
          <button type="button" className="btn btn--ghost btn--small" onClick={() => onDecide("always")} disabled={c.deciding}>
            Always allow
          </button>
          <button type="button" className="btn btn--ghost btn--small btn--danger" onClick={() => onDecide("deny")} disabled={c.deciding}>
            Deny
          </button>
        </div>
        {c.askError && <p className="form-error">{c.askError}</p>}
      </div>
    )}
    </div>
  );
}

function pretty(args: string): string {
  try {
    return JSON.stringify(JSON.parse(args), null, 2);
  } catch {
    return args || "(none)";
  }
}

function Dots() {
  return (
    <span className="dots" role="status" aria-label="Answering">
      <i />
      <i />
      <i />
    </span>
  );
}

function ModelPicker({
  models,
  toolModels,
  model,
  onPick,
}: {
  models: string[];
  toolModels: string[];
  model: string;
  onPick: (m: string) => void;
}) {
  const [openMenu, setOpenMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!openMenu) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpenMenu(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [openMenu]);
  return (
    <div className="picker" ref={ref}>
      <button type="button" className="picker-btn" onClick={() => setOpenMenu((o) => !o)} aria-haspopup="listbox" aria-expanded={openMenu}>
        <span className="picker-name">quirq chat</span>
        <span className="picker-model">{model || "…"}</span>
        <ChevronDownIcon size={14} />
      </button>
      {openMenu && (
        <ul className="menu" role="listbox">
          {models.length === 0 && <li className="menu-empty">No models available.</li>}
          {models.map((id) => (
            <li key={id}>
              <button
                type="button"
                role="option"
                aria-selected={id === model}
                onClick={() => {
                  onPick(id);
                  setOpenMenu(false);
                }}
              >
                <span>{id}</span>
                {toolModels.includes(id) && (
                  <span className="tag" title="Can use tools">
                    tools
                  </span>
                )}
                {id === model && <span className="tick">✓</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HistoryRow({
  row,
  active,
  onOpen,
  onRename,
  onDelete,
}: {
  row: ConversationRow;
  active: boolean;
  onOpen: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(row.title);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  if (editing) {
    return (
      <li className="row row--editing" ref={ref}>
        <input
          autoFocus
          value={draft}
          aria-label="Chat title"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setEditing(false);
            if (draft.trim() && draft !== row.title) onRename(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setDraft(row.title);
              setEditing(false);
            }
          }}
        />
      </li>
    );
  }
  return (
    <li className={`row ${active ? "row--on" : ""} ${menu ? "row--menu" : ""}`} ref={ref}>
      <a href={`/c/${row.id}`} onClick={(e) => (e.preventDefault(), onOpen())} title={row.title}>
        {row.title}
      </a>
      <button type="button" className="row-more" aria-label={`Options for ${row.title}`} onClick={() => setMenu((m) => !m)}>
        <MoreIcon size={16} />
      </button>
      {menu && (
        <div className="menu row-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenu(false);
              setDraft(row.title);
              setEditing(true);
            }}
          >
            <EditIcon size={16} /> Rename
          </button>
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={() => {
              setMenu(false);
              onDelete();
            }}
          >
            <DeleteIcon size={16} /> Delete
          </button>
        </div>
      )}
    </li>
  );
}
