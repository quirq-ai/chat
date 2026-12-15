// End-to-end check of connectors (MCP servers), against the real Clerk instance and inference gateway.
// Makes throwaway users, signs in, adds connectors and chats with their tools:
//   - DeepWiki (public, no sign-in; its tools aren't marked read-only, so each call asks first):
//     allow once, deny, always allow;
//   - Linear (public, OAuth): the sign-in starts, with this app's callback and PKCE (not finished);
//   - refused addresses (internal, plain http);
//   - with `--local`, the servers in e2e/mcp-servers.mjs (start them first, and the app with
//     MCP_UNSAFE_ALLOW_ORIGINS=http://127.0.0.1:9101,http://127.0.0.1:9102,http://127.0.0.1:9103,http://127.0.0.1:9104):
//     a full OAuth sign-in in its own window, a tool that only reads, one that asks, a key, the old SSE
//     transport, and a wrong key;
//   - another user can't see or change them; keys and tokens never reach the browser.
// Then removes the connectors and chats, revokes the users' keys and deletes the users.
// Run:  node --env-file=.env.local e2e/connectors.mjs <app url> <screenshot dir> [--local]
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const local = args.includes("--local");
const [app = "http://localhost:3210", shots = "e2e/shots-connectors"] = args.filter((a) => !a.startsWith("--"));
const words = local ? JSON.parse(process.env.MCP_WORDS ?? "null") : null;
if (local && !words) throw new Error("Set MCP_WORDS to the first line e2e/mcp-servers.mjs printed.");
mkdirSync(shots, { recursive: true });
process.env.CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const bapi = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const stamp = Date.now().toString(36);
let passed = 0;
let failed = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  ok ? passed++ : failed++;
  if (!ok) process.exitCode = 1;
};

const users = [];
const makeUser = async (tag) => {
  const email = `xo-chat-e2e-${tag}-${stamp}+clerk_test@example.com`;
  const u = await bapi.users.createUser({ emailAddress: [email], username: `e2e${tag}${stamp}`, firstName: "Test", skipPasswordRequirement: true });
  users.push(u);
  return { ...u, email };
};

let browser;
try {
  const user = await makeUser("c");
  console.log("throwaway user made");
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  await clerkSetup();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2, timezoneId: "Europe/Amsterdam" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setupClerkTestingToken({ page });
  await page.goto(app);
  await clerk.signIn({ page, emailAddress: user.email });
  await page.goto(app);
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });
  await page.waitForFunction(() => document.querySelector(".composer-model")?.textContent?.length > 0, null, { timeout: 15000 });

  const api = async (path, init = {}) => {
    const res = await page.request.fetch(`${app}${path}`, { method: init.method ?? "GET", data: init.body, headers: { "Content-Type": "application/json" } });
    return { status: res.status(), body: await res.json().catch(() => ({})) };
  };
  const panel = page.getByRole("dialog", { name: "Connectors" });
  const openPanel = async () => {
    if (await panel.count()) return;
    await page.locator(".side-link").click();
    await panel.waitFor();
  };
  const closePanel = async () => {
    if (!(await panel.count())) return;
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
  };
  const card = (name) => panel.locator(".connector").filter({ hasText: name });
  /** Adds one through the form; returns its card once the panel says how it went. */
  const add = async ({ url, name, header, key }) => {
    await openPanel();
    if (!(await panel.locator(".add-form").count())) await panel.getByRole("button", { name: "Add a connector" }).click();
    const form = panel.locator(".add-form");
    await form.getByLabel("Server URL").fill(url);
    if (name) await form.getByLabel("Name (optional)").fill(name);
    if (key) {
      await form.getByLabel("It needs an API key or token").check();
      await form.getByLabel("Header").fill(header);
      await form.getByLabel("Value").fill(key);
    }
    await form.getByRole("button", { name: "Connect" }).click();
    await page.waitForFunction(() => !document.querySelector(".add-form button[type=submit]")?.textContent?.includes("Connecting"), null, { timeout: 60000 });
  };

  const box = page.getByLabel("Message");
  /** Asks; when a tool asks first, answers with `decisions` in turn (or leaves it). Returns the answer's element. */
  let shotAsk = false;
  /** waitFirst: wait this long before the first decision (the answer must stay open meanwhile). */
  const ask = async (text, decisions = [], waitFirst = 0) => {
    await box.fill(text);
    await box.press("Enter");
    await page.getByRole("button", { name: "Stop answering" }).waitFor({ timeout: 10000 }).catch(() => {});
    const answer = page.locator(".msg--assistant").last();
    const queue = [...decisions];
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      if (await page.getByRole("button", { name: "Send" }).count()) break;
      const asking = answer.locator(".ask");
      if ((await asking.count()) && queue.length) {
        if (!shotAsk) {
          shotAsk = true;
          await page.screenshot({ path: `${shots}/2a-asking.png` });
        }
        if (waitFirst && queue.length === decisions.length) await page.waitForTimeout(waitFirst);
        const d = queue.shift();
        await asking.first().getByRole("button", { name: d }).click();
        await asking.first().waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
      }
      await page.waitForTimeout(300);
    }
    await page.getByRole("button", { name: "Send" }).waitFor({ timeout: 10000 });
    return answer;
  };
  const words_ = async (el) => (await el.locator(".md").last().innerText().catch(() => "")) || "";

  // ── The panel, and DeepWiki ──────────────────────────────────────────────────────────────────────
  await openPanel();
  check((await panel.locator(".add-form").count()) === 1, "with no connectors, the panel opens on the add form");
  await add({ url: "https://mcp.deepwiki.com/mcp" });
  const deepwiki = card("DeepWiki");
  await deepwiki.waitFor({ timeout: 30000 });
  check((await deepwiki.locator(".status").innerText()) === "Connected", "DeepWiki connects, and takes its own name");
  await deepwiki.locator(".connector-tools-btn").click();
  const perms = await deepwiki.locator(".seg button[aria-pressed=true]").allInnerTexts();
  console.log(`  DeepWiki tools: ${(await deepwiki.locator(".ctool-what b").allInnerTexts()).join(", ")}; permissions ${perms.join(", ")}`);
  check(perms.length === 3 && perms.every((p) => p === "Ask"), "its 3 tools aren't marked read-only, so each starts as Ask");
  await page.screenshot({ path: `${shots}/1-panel.png` });
  await closePanel();
  check((await page.locator(".cmenu .chip-count").innerText()) === "1", "the composer shows one connector on");

  // It waits 20 s before allowing: the answer stays open meanwhile (pings every 15 s).
  let a = await ask("Use DeepWiki to find out what the GitHub repository facebook/react is. Answer in one sentence.", ["Allow once"], 20000);
  const dwRow = a.locator(".tool").filter({ hasText: /^DeepWiki · / });
  check((await dwRow.count()) > 0, "the model called a DeepWiki tool");
  check((await a.locator(".tool-decided").first().innerText().catch(() => "")).includes("you allowed it"), "it asked first, and the row says you allowed it");
  check((await a.locator(".tool--ok").count()) > 0, "the tool ran and came back");
  const reactAnswer = await words_(a);
  console.log(`  answer: ${JSON.stringify(reactAnswer.slice(0, 160))}`);
  check(/user interface|UI|JavaScript|library/i.test(reactAnswer), "the answer uses what DeepWiki said");
  await page.screenshot({ path: `${shots}/2-allowed.png` });

  a = await ask("Use DeepWiki again: what is the repository vercel/next.js? One sentence.", ["Deny"]);
  check((await a.locator(".tool--declined").count()) > 0 && (await a.locator(".tool-decided").first().innerText()).includes("you declined"), "Deny: the tool doesn't run, and the row says so");
  check((await a.locator(".note--error").count()) === 0 && (await words_(a)).length > 0, "the model answers without it");

  a = await ask("Use DeepWiki: what is the repository expressjs/express? One sentence.", ["Always allow", "Always allow", "Always allow"]);
  check((await a.locator(".tool-decided").first().innerText().catch(() => "")).includes("from now on"), "Always allow: it runs, and says it won't ask again");
  const after = (await api("/api/connectors")).body.connectors.find((c) => c.name === "DeepWiki");
  const allowedNow = after.tools.filter((t) => t.permission === "allow").map((t) => t.name);
  console.log(`  allowed from now on: ${allowedNow.join(", ")}`);
  check(allowedNow.length >= 1, "that tool is now set to Allow");

  // Off: a tool set to off isn't offered; its tokens leave the count.
  await openPanel();
  await deepwiki.locator(".connector-tools-btn").click().catch(() => {});
  const beforeTokens = (await api("/api/connectors")).body.connectors.find((c) => c.name === "DeepWiki").tokens;
  await deepwiki.locator(".connector-tools li").filter({ hasText: "read_wiki_structure" }).getByRole("button", { name: "Off" }).click();
  await page.waitForTimeout(800);
  const offView = (await api("/api/connectors")).body.connectors.find((c) => c.name === "DeepWiki");
  check(offView.tools.find((t) => t.name === "read_wiki_structure").permission === "off" && offView.tokens < beforeTokens, `Off: a tool can be left out (${beforeTokens} → ${offView.tokens} tokens a message)`);

  // ── Linear: the OAuth sign-in starts (we don't have an account to finish it) ───────────────────
  const linear = await api("/api/connectors", { method: "POST", body: { url: "https://mcp.linear.app/mcp" } });
  const signIn = linear.body.signInUrl ? new URL(linear.body.signInUrl) : null;
  console.log(`  Linear: ${linear.status} ${linear.body.connector?.status} ${signIn ? signIn.origin + signIn.pathname : linear.body.error ?? linear.body.connector?.error}`);
  check(linear.status === 200 && linear.body.connector?.status === "needs_auth" && Boolean(signIn), "Linear asks for a sign-in, and the app gets its sign-in URL");
  if (signIn) {
    check(signIn.searchParams.get("redirect_uri") === `${app}/api/connectors/callback`, `the sign-in comes back to this app (${signIn.searchParams.get("redirect_uri")})`);
    check(signIn.searchParams.get("code_challenge_method") === "S256" && Boolean(signIn.searchParams.get("state")), "with PKCE and a state");
  }
  await page.reload();
  await page.getByRole("heading", { name: "What can I help with?" }).or(page.locator(".msg").first()).waitFor();
  await openPanel();
  const linearCard = card("Linear");
  check((await linearCard.locator(".status").innerText()) === "Sign-in needed" && (await linearCard.getByRole("button", { name: /^Sign in to/ }).count()) === 1, "the panel shows Linear needs a sign-in, with a button for it");
  await page.screenshot({ path: `${shots}/3-sign-in-needed.png` });
  const stale = await page.request.get(`${app}/api/connectors/callback?state=not-a-real-state&code=x`);
  check(stale.status() === 400 && /expired|somewhere else/.test(await stale.text()), "the callback refuses a state it didn't make");

  // ── Refused addresses ───────────────────────────────────────────────────────────────────────────
  for (const [url, why] of [
    ["https://169.254.169.254/mcp", /not on the public internet/],
    ["https://localhost/mcp", /not on the public internet/],
    ["https://10.0.0.1/mcp", /not on the public internet/],
    ["http://example.com/mcp", /must use https/],
    ["https://user:pw@example.com/mcp", /key field/],
  ]) {
    const r = await api("/api/connectors", { method: "POST", body: { url } });
    check(r.status === 400 && why.test(r.body.error ?? ""), `refuses ${url} (${r.body.error})`);
  }
  const bogus = await api("/api/connectors", { method: "POST", body: { url: "https://example.com/mcp", headerName: "Host", headerValue: "x" } });
  check(bogus.status === 400, `refuses a key in the Host header (${bogus.body.error})`);
  const notMcp = await api("/api/connectors", { method: "POST", body: { url: "https://example.com/nope" } });
  console.log(`  example.com: ${notMcp.body.connector?.status} ${notMcp.body.connector?.error}`);
  check(notMcp.body.connector?.status === "error" && notMcp.body.connector.error.length > 0, "a URL with no MCP server shows what went wrong");
  if (notMcp.body.connector) await api(`/api/connectors/${notMcp.body.connector.id}`, { method: "DELETE" });

  // ── Local servers: OAuth all the way, a tool that asks, a key, the old transport ─────────────────
  if (local) {
    await closePanel();
    await add({ url: "http://127.0.0.1:9101/mcp" });
    const notes = card("127.0.0.1:9101"); // named after its address until it connects
    await notes.getByRole("button", { name: /^Sign in to/ }).waitFor({ timeout: 20000 });
    check((await notes.locator(".status").innerText()) === "Sign-in needed", "Notes needs a sign-in");
    const [popup] = await Promise.all([page.waitForEvent("popup"), notes.getByRole("button", { name: /^Sign in to/ }).click()]);
    await popup.waitForEvent("close", { timeout: 30000 }).catch(() => {});
    console.log(`  sign-in window closed by itself: ${popup.isClosed()}`);
    await page.waitForFunction(() => [...document.querySelectorAll(".connector")].some((c) => c.textContent.includes("Notes") && c.querySelector(".status")?.textContent === "Connected"), null, { timeout: 20000 });
    check(true, "signing in (OAuth with PKCE, in its own window) connects Notes, and the panel updates by itself");
    check((await notes.locator(".connector-what b").innerText()) === "Notes", "and it takes the server's own name, Notes");
    await notes.locator(".connector-tools-btn").click();
    const notePerms = Object.fromEntries(
      await notes.locator(".connector-tools li").evaluateAll((lis) => lis.map((li) => [li.querySelector("code")?.textContent || li.querySelector("b").textContent, li.querySelector("[aria-pressed=true]").textContent])),
    );
    console.log(`  Notes permissions: ${JSON.stringify(notePerms)}`);
    check(notePerms.list_notes === "Allow" && notePerms.secret_word === "Allow" && notePerms.add_note === "Ask", "read-only tools start as Allow, the one that writes as Ask");
    await page.screenshot({ path: `${shots}/4-notes.png` });
    await closePanel();

    a = await ask("Use the Notes connector to find my secret word. Reply with just the word.");
    check((await a.locator(".ask").count()) === 0 && (await a.locator(".tool--ok").filter({ hasText: /^Notes · / }).count()) > 0, "a read-only tool runs without asking");
    check((await words_(a)).includes(words.secret), `the answer has the secret word (${words.secret})`);

    a = await ask("Use the Notes connector to add a note that says: buy oat milk", ["Allow once", "Allow once"]);
    const saved = await (await fetch("http://127.0.0.1:9101/notes")).json();
    check(saved.some((n) => /oat milk/i.test(n)), "a tool that writes asks first, and after Allow it ran (the note is on the server)");
    await page.screenshot({ path: `${shots}/5-asked.png` });

    await add({ url: "http://127.0.0.1:9103/mcp", name: "Keyed", header: "X-Api-Key", key: "test-key-123" });
    await card("Keyed").locator(".status").filter({ hasText: "Connected" }).waitFor({ timeout: 20000 });
    check(true, "a server that needs a key connects with it");
    await add({ url: "http://127.0.0.1:9103/mcp", name: "Wrong key", header: "X-Api-Key", key: "nope" });
    await page.waitForTimeout(500);
    const wrong = (await api("/api/connectors")).body.connectors.find((c) => c.name === "Wrong key");
    console.log(`  wrong key: ${wrong?.status} ${wrong?.error}`);
    check(wrong && wrong.status !== "ok" && /key/i.test(wrong.error), "a wrong key is refused, and the panel says so");
    await api(`/api/connectors/${wrong.id}`, { method: "DELETE" });
    await add({ url: "http://127.0.0.1:9104/sse", name: "Legacy" });
    await card("Legacy").locator(".status").filter({ hasText: "Connected" }).waitFor({ timeout: 20000 });
    check(true, "a server with only the old HTTP+SSE transport connects");
    await closePanel();

    a = await ask("Use the Keyed connector's whoami tool and the Legacy connector's ping tool, then reply with both results.");
    const both = await words_(a);
    check(both.includes(words.keyed), `the key went with the call (${words.keyed})`);
    check(both.includes(words.legacy), `the old transport works for calls too (${words.legacy})`);

    const listed = JSON.stringify((await api("/api/connectors")).body);
    check(!listed.includes("test-key-123") && !/access_token|refresh_token|code_verifier/.test(listed), "keys and tokens never reach the browser");
  }

  // Switching a connector off in the composer (without --local the panel is still open from Linear).
  await closePanel();
  await page.locator(".cmenu .chip").click();
  await page.getByRole("menuitemcheckbox", { name: /DeepWiki/ }).click();
  await page.waitForTimeout(800);
  check((await api("/api/connectors")).body.connectors.find((c) => c.name === "DeepWiki").enabled === false, "the composer's menu switches a connector off");
  await page.screenshot({ path: `${shots}/6-menu.png` });
  await page.keyboard.press("Escape");

  // After a reload the calls are still shown, with what you decided.
  await page.reload();
  await page.locator(".msg--assistant").first().waitFor();
  check((await page.locator(".tool-decided").count()) >= 3, "after a reload the connector calls are still shown, with your decisions");

  // ── Another user ───────────────────────────────────────────────────────────────────────────────
  const mine = (await api("/api/connectors")).body.connectors;
  const other = await makeUser("d");
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  await setupClerkTestingToken({ page: page2 });
  await page2.goto(app);
  await clerk.signIn({ page: page2, emailAddress: other.email });
  await page2.goto(app);
  await page2.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });
  const theirs = await (await page2.request.get(`${app}/api/connectors`)).json();
  const poke = await page2.request.fetch(`${app}/api/connectors/${mine[0].id}`, { method: "PATCH", data: { enabled: false }, headers: { "Content-Type": "application/json" } });
  const del = await page2.request.fetch(`${app}/api/connectors/${mine[0].id}`, { method: "DELETE" });
  check(theirs.connectors.length === 0 && poke.status() === 404 && del.status() === 404, "another user sees none of them and can't change or remove them");
  await ctx2.close();

  // Remove: gone from the list.
  await openPanel();
  page.once("dialog", (d) => d.accept());
  await card("DeepWiki").getByRole("button", { name: "Remove" }).click();
  await card("DeepWiki").waitFor({ state: "detached", timeout: 10000 });
  check((await api("/api/connectors")).body.connectors.every((c) => c.name !== "DeepWiki"), "Remove takes it away");
  await closePanel();

  check(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
} finally {
  // Tidy up: the users' connectors and chats, their keys, the users.
  try {
    const pages = browser?.contexts().flatMap((c) => c.pages()) ?? [];
    const p = pages[0];
    if (p) {
      for (const c of (await (await p.request.get(`${app}/api/connectors`)).json()).connectors ?? []) await p.request.delete(`${app}/api/connectors/${c.id}`);
      for (const c of (await (await p.request.get(`${app}/api/conversations`)).json()).conversations ?? []) await p.request.delete(`${app}/api/conversations/${c.id}`);
    }
  } catch (e) {
    console.log(`  tidying up the app: ${e.message}`);
  }
  await browser?.close();
  for (const u of users) {
    for (const k of (await bapi.apiKeys.list({ subject: u.id })).data.filter((k) => !k.revoked)) {
      await bapi.apiKeys.revoke({ apiKeyId: k.id, revocationReason: "xo-chat e2e cleanup" });
    }
    await bapi.users.deleteUser(u.id);
  }
  console.log(`throwaway users' keys revoked and users deleted. ${passed} passed, ${failed} failed`);
}
