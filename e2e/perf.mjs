// Timings of answers on a running app, split into the model's turns and the tools' time:
// a plain answer, the calculator, web searches and reading a page.
// Makes a throwaway Clerk user like flow.mjs, deletes its chats, keys and the user at the end.
// Run:  node --env-file=.env.local e2e/perf.mjs <app url> [rounds of searches]
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { chromium } from "@playwright/test";

const [app = "http://localhost:3210", rounds = "2"] = process.argv.slice(2);
process.env.CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const bapi = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const stamp = Date.now().toString(36);
const email = `xo-chat-e2e-${stamp}+clerk_test@example.com`;

const once = [
  ["plain", "Say hello in three words."],
  ["calculator", "Use the calculator: what is 12345 * 6789?"],
  ["read page", "Read https://en.wikipedia.org/wiki/Tailscale and tell me in one sentence what it is."],
];
const searches = [
  ["search: kernel", "Search the web: what is the latest stable Linux kernel version?"],
  ["search: CEO", "Search the web: who is the CEO of Microsoft?"],
  ["search: population", "Search the web: what is the population of Amsterdam?"],
  ["search: release", "Search the web: when was Next.js 16 released?"],
];

const user = await bapi.users.createUser({ emailAddress: [email], username: `e2e${stamp}`, firstName: "Perf", skipPasswordRequirement: true });
let browser;
const rows = [];
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  await clerkSetup();
  const page = await (await browser.newContext()).newPage();
  await setupClerkTestingToken({ page });
  await page.goto(app);
  await clerk.signIn({ page, emailAddress: email });
  await page.goto(app);
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });

  const cases = [...once];
  for (let r = 0; r < Number(rounds); r++) cases.push(...searches.map(([n, q]) => [`${n}${Number(rounds) > 1 ? ` #${r + 1}` : ""}`, q]));
  for (const [name, content] of cases) {
    const events = await page.evaluate(async (content) => {
      const t0 = performance.now();
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, timeZone: "Europe/Amsterdam" }),
      });
      if (!res.ok) return [{ type: "http", status: res.status, body: (await res.text()).slice(0, 200), t: Math.round(performance.now() - t0) }];
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      const out = [];
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (line.trim()) out.push({ ...JSON.parse(line), t: Math.round(performance.now() - t0) });
        }
      }
      return out;
    }, content);
    const at = (type) => events.find((e) => e.type === type)?.t;
    const calls = events.filter((e) => e.type === "tool_call");
    const tools = calls.map((c) => {
      const r = events.find((e) => e.type === "tool_result" && e.id === c.id);
      const results = r?.result?.match(/^\d+\. /gm)?.length ?? 0;
      return { name: c.name, ms: r ? r.t - c.t : null, ok: r?.ok, results, error: r && !r.ok ? r.result.slice(0, 90) : "" };
    });
    const toolMs = tools.reduce((s, t) => s + (t.ms ?? 0), 0);
    const done = at("done");
    const answer = events.filter((e) => e.type === "text").map((e) => e.text).join("");
    const failure = events.find((e) => e.type === "http" || e.type === "error");
    if (failure) console.log(`  ${name}: ${failure.type === "http" ? `HTTP ${failure.status} ${failure.body}` : `error: ${failure.message}`}`);
    if (process.env.PERF_FULL) console.log(`  ${name} full answer: ${JSON.stringify(answer)}`);
    const waitMs = events.filter((e) => e.type === "wait").reduce((sum, e) => sum + e.seconds * 1000, 0);
    rows.push({ name, done, firstText: at("text"), toolMs, waitMs, modelMs: done - toolMs - waitMs, tools, answer: answer.replace(/\s+/g, " ").slice(0, 70) });
    const start = events.find((e) => e.type === "start");
    if (start) await page.evaluate((id) => fetch(`/api/conversations/${id}`, { method: "DELETE" }), start.conversationId);
  }
} finally {
  await browser?.close();
  for (const k of (await bapi.apiKeys.list({ subject: user.id })).data.filter((k) => !k.revoked)) {
    await bapi.apiKeys.revoke({ apiKeyId: k.id, revocationReason: "xo-chat perf cleanup" });
  }
  await bapi.users.deleteUser(user.id);
}

const s = (ms) => (ms == null ? "   -  " : `${(ms / 1000).toFixed(1).padStart(5)}s`);
console.log(`${"case".padEnd(22)} total  1st word  tools  waited  model  calls`);
for (const r of rows) {
  const calls = r.tools.map((t) => `${t.name} ${s(t.ms).trim()}${t.name === "web_search" ? ` ${t.results} results` : ""}${t.ok ? "" : ` FAILED: ${t.error}`}`).join("; ");
  console.log(`${r.name.padEnd(22)} ${s(r.done)}  ${s(r.firstText)}  ${s(r.toolMs)} ${s(r.waitMs)} ${s(r.modelMs)}  ${calls || "-"}`);
}
const web = rows.flatMap((r) => r.tools.filter((t) => t.name === "web_search" && t.ms != null).map((t) => t.ms)).sort((a, b) => a - b);
if (web.length) console.log(`web_search: ${web.length} calls, median ${s(web[Math.floor(web.length / 2)]).trim()}, slowest ${s(web.at(-1)).trim()}, empty ${rows.flatMap((r) => r.tools).filter((t) => t.name === "web_search" && !t.results).length}`);
for (const r of rows) console.log(`  ${r.name}: ${JSON.stringify(r.answer)}`);
console.log("throwaway user's chats, keys and the user deleted");
