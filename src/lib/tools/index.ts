// The tools the model may call. Only these run: the model names one and gives its inputs, the server
// checks the inputs, runs it and sends the result back to the model, which then answers (or calls more).
//
// They run here, in the app's server; the model only asks for them. To add a tool, write one object of
// type Tool below. Tools here only read; a tool that changes something for the user (sends, writes,
// deletes) must wait for the user to confirm it in the chat.
import { evaluate, formatNumber } from "./calculate";
import { hostOf, readPage, webSearch } from "./web";

export type ToolContext = { timeZone: string; signal: AbortSignal };

type Param = { type: "string" | "number" | "integer" | "boolean"; description: string };

export type Tool = {
  name: string;
  /** For the model: what the tool does and when to use it. */
  description: string;
  params: Record<string, Param & { required?: boolean }>;
  /** For the person: what the call did, in a few words ("Calculated 2^10"). */
  label: (args: Record<string, unknown>) => string;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<string> | string;
};

const MAX_RESULT = 16_000; // characters of a result sent back to the model
const TIMEOUT_MS = 30_000; // a search, or a page fetch (15 s) and reading it

// The descriptions go with every request that carries tools (about one token per four characters),
// so they are kept short.
const tools: Tool[] = [
  {
    name: "get_current_time",
    description: "The exact current time and date: in the user's own time zone (known to the tool, so don't ask), or in the one given.",
    params: { timezone: { type: "string", description: 'IANA zone, e.g. "Asia/Tokyo"' } },
    label: (a) => (typeof a.timezone === "string" && a.timezone ? `Checked the time in ${a.timezone}` : "Checked the time"),
    run: (a, ctx) => {
      const zone = typeof a.timezone === "string" && a.timezone ? a.timezone : ctx.timeZone;
      if (!validZone(zone)) throw new Error(`"${zone}" is not a time zone I know. Use an IANA name such as "Europe/Amsterdam".`);
      const now = new Date();
      const text = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        timeZoneName: "longOffset",
      }).format(now);
      return `${text} (${zone}). UTC: ${now.toISOString()}`;
    },
  },
  {
    name: "calculate",
    description: "Evaluate a math expression exactly. Use it for any non-trivial arithmetic. Has + - * / % ^ ! ( ), pi, e, sqrt, log, ln, sin, cos, tan, round(x, digits), min, max.",
    params: { expression: { type: "string", description: 'e.g. "(1234 * 5678 + 91) / 7"', required: true } },
    label: (a) => `Calculated ${short(String(a.expression ?? ""), 60)}`,
    run: (a) => {
      const expression = String(a.expression);
      return `${expression} = ${formatNumber(evaluate(expression))}`;
    },
  },
  {
    name: "web_search",
    description: "Search the web. Use it for recent events, current facts and anything you are unsure of. Cite pages you use as Markdown links.",
    params: { query: { type: "string", description: "Search words", required: true } },
    label: (a) => `Searched the web for \u201c${short(String(a.query ?? ""), 60)}\u201d`,
    run: (a, ctx) => webSearch(String(a.query), ctx.signal),
  },
  {
    name: "read_page",
    description: "Read the main text of a web page, e.g. a search result, to answer from it.",
    params: { url: { type: "string", description: "http(s) URL", required: true } },
    label: (a) => `Read ${hostOf(a.url)}`,
    run: (a, ctx) => readPage(String(a.url), ctx.signal),
  },
];

const byName = new Map(tools.map((t) => [t.name, t]));

/** The tools in the shape chat completions takes. */
export function toolSpecs() {
  return tools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: {
        type: "object",
        properties: Object.fromEntries(Object.entries(t.params).map(([k, p]) => [k, { type: p.type, description: p.description }])),
        required: Object.entries(t.params)
          .filter(([, p]) => p.required)
          .map(([k]) => k),
      },
    },
  }));
}

/** What a call is doing, in a few words, before it has run. */
export function labelFor(name: string, rawArgs: string): string {
  const tool = byName.get(name);
  if (!tool) return `Tried a tool that doesn't exist (${short(name, 40)})`;
  let args: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawArgs);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
  } catch {
    /* shown with no inputs */
  }
  return safeLabel(tool, args);
}

export type ToolOutcome = { label: string; ok: boolean; result: string };

/** Runs one call the model asked for. Never throws: a failure is a result the model can read and act on. */
export async function runTool(name: string, rawArgs: string, ctx: ToolContext): Promise<ToolOutcome> {
  const tool = byName.get(name);
  if (!tool) return { label: `Tried a tool that doesn't exist (${short(name, 40)})`, ok: false, result: `There is no tool named "${name}".` };

  let args: Record<string, unknown>;
  try {
    const parsed = rawArgs.trim() ? JSON.parse(rawArgs) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    args = parsed;
  } catch {
    return { label: tool.label({}), ok: false, result: "The arguments were not a JSON object. Call the tool again with valid JSON." };
  }
  const label = safeLabel(tool, args);
  const problem = checkArgs(tool, args);
  if (problem) return { label, ok: false, result: problem };

  try {
    const result = await withTimeout(Promise.resolve().then(() => tool.run(args, ctx)), ctx.signal);
    return { label, ok: true, result: cap(result) };
  } catch (e) {
    return { label, ok: false, result: `Error: ${(e as Error).message || "the tool failed."}` };
  }
}

function checkArgs(tool: Tool, args: Record<string, unknown>): string | null {
  for (const key of Object.keys(args)) if (!(key in tool.params)) return `"${key}" is not an input of ${tool.name}.`;
  for (const [key, p] of Object.entries(tool.params)) {
    const v = args[key];
    if (v === undefined || v === null) {
      if (p.required) return `${tool.name} needs "${key}".`;
      continue;
    }
    const ok =
      p.type === "string" ? typeof v === "string" : p.type === "boolean" ? typeof v === "boolean" : typeof v === "number" && (p.type === "number" || Number.isInteger(v));
    if (!ok) return `"${key}" must be a ${p.type}.`;
  }
  return null;
}

function withTimeout<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the tool took longer than ${TIMEOUT_MS / 1000} seconds.`)), TIMEOUT_MS);
    const onAbort = () => reject(new Error("stopped."));
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function safeLabel(tool: Tool, args: Record<string, unknown>): string {
  try {
    return tool.label(args);
  } catch {
    return tool.name;
  }
}

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const cap = (s: string) => (s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}\n[cut off at ${MAX_RESULT} characters]` : s);

export function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
