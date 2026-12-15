// A connector's tool that may change something waits for the person to say yes in the chat. The answer
// stream stays open meanwhile; the browser posts the decision to /api/chat/approve, which hands it to
// the waiting answer here. Held in memory (on globalThis, shared by all routes): the app runs as one
// process. An answer that is stopped, or a reload, ends the wait (the tool doesn't run).
export type Decision = "allow" | "always" | "deny";
export type Outcome = Decision | "expired" | "stopped";

type Waiting = { userId: string; resolve: (d: Decision) => void };
const g = globalThis as { __quirqApprovals?: Map<string, Waiting> };
const waiting: Map<string, Waiting> = (g.__quirqApprovals ??= new Map());

/** Waits for the person's decision on one call; `tick` is called every 15 s meanwhile (keep-alive). */
export function waitForDecision(id: string, userId: string, signal: AbortSignal, ms: number, tick: () => void): Promise<Outcome> {
  return new Promise<Outcome>((resolve) => {
    const done = (o: Outcome) => {
      clearTimeout(timer);
      clearInterval(beat);
      signal.removeEventListener("abort", onAbort);
      waiting.delete(id);
      resolve(o);
    };
    const onAbort = () => done("stopped");
    const timer = setTimeout(() => done("expired"), ms);
    const beat = setInterval(tick, 15_000);
    if (signal.aborted) return done("stopped");
    signal.addEventListener("abort", onAbort, { once: true });
    waiting.set(id, { userId, resolve: done });
  });
}

/** The person's decision, from the browser. False if nothing of theirs is waiting under that id. */
export function decide(id: string, userId: string, decision: Decision): boolean {
  const w = waiting.get(id);
  if (!w || w.userId !== userId) return false;
  w.resolve(decision);
  return true;
}
