// End-to-end check of the Developers page against the real Clerk instance and an inference gateway.
// Makes a throwaway user, signs in, and goes through every tab: makes keys (one limited to a model, one expiring),
// calls the gateway with them, reads usage and requests, the quickstart, tools, models, the playground, and asks for
// Pro, which it approves through the admin API as chat-admin would. Then a team: a throwaway organization with a key.
// Revokes every key and deletes the team and the user at the end.
// Run:  node --env-file=.env.local e2e/developers.mjs <app url> <gateway url ending in /v1> <screenshot dir>
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { chromium } from "@playwright/test";
import { hkdfSync } from "node:crypto";
import { mkdirSync } from "node:fs";

const [app = "http://localhost:3210", gateway = process.env.INFERENCE_BASE_URL, shots = "e2e/shots-dev"] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
process.env.CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const bapi = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const token = (write) =>
  Buffer.from(hkdfSync("sha256", process.env.CLERK_SECRET_KEY, "quirq-admin", `chat admin ${write ? "write " : ""}api v1`, 32)).toString("hex");
const stamp = Date.now().toString(36);
const email = `xo-chat-dev-${stamp}+clerk_test@example.com`;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) process.exitCode = 1;
};
const keysOf = async (subject) => (await bapi.apiKeys.list({ subject, limit: 100 })).data;
const ask = (secret, model, extra = {}) =>
  fetch(`${gateway}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, reasoning_effort: "none", max_tokens: 8, messages: [{ role: "user", content: "Say hi" }], ...extra }),
  });

const user = await bapi.users.createUser({ emailAddress: [email], username: `dev${stamp}`, firstName: "Dev", skipPasswordRequirement: true });
console.log("throwaway user made");
let org = null;
let browser, page;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  await clerkSetup();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(app).origin });
  page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setupClerkTestingToken({ page });

  await page.goto(app);
  await clerk.signIn({ page, emailAddress: email });
  await page.goto(app);
  const link = page.getByRole("link", { name: "Developers" });
  await link.waitFor({ timeout: 30_000 });
  check(true, "the sidebar has a Developers link");
  const offered = await (await page.request.get(`${app}/api/models`)).json();
  check(offered.models?.length > 0 && offered.models.every((m) => !/whisper|kokoro|maya|bge|embed/i.test(m)) && offered.models.includes(offered.default),
    `the chat offers only chat models, and one of them as the default (${offered.models?.join(", ")}; ${offered.default})`);
  await link.click();
  await page.waitForURL(/\/developers/);

  // ---- API keys ----
  await page.getByRole("heading", { name: "API keys" }).waitFor();
  await page.getByText("quirq chat uses this one").waitFor({ timeout: 30_000 });
  check(true, "the key quirq chat made at sign-in is listed, marked as the chat's own");
  check((await page.getByRole("button", { name: "Revoke" }).count()) === 0, "the chat's own key has no Revoke button");
  await page.screenshot({ path: `${shots}/1-keys.png` });

  const makeKey = async (name, { days, only } = {}) => {
    await page.getByPlaceholder("e.g. my-app, laptop").fill(name);
    if (days) await page.locator(".dev-form select").selectOption(String(days));
    if (only) {
      await page.getByText("Only the models I pick").click();
      await page.locator(".dev-model-picks label", { hasText: only }).locator("input").check();
    }
    await page.getByRole("button", { name: "Make key" }).click();
    const secret = (await page.getByTestId("new-key-secret").textContent({ timeout: 30_000 })).trim();
    return secret;
  };

  const all = await makeKey("e2e-all");
  check(all.startsWith("ak_"), "a new key is shown once, with its secret");
  await page.screenshot({ path: `${shots}/2-new-key.png` });
  check(await page.getByText("Try it").isVisible(), "the new key comes with a curl to try it");
  await page.getByRole("button", { name: "I saved it" }).click();
  check((await page.getByTestId("new-key-secret").count()) === 0, "the secret is gone once dismissed");

  const r1 = await ask(all, "qwen4-35b-a3b");
  check(r1.status === 200, `the new key works at the gateway (${r1.status})`);

  const speechOnly = await makeKey("e2e-speech", { days: 30, only: "kokoro" });
  await page.getByRole("button", { name: "I saved it" }).click();
  const r2 = await ask(speechOnly, "qwen4-35b-a3b");
  const r2b = await r2.json();
  check(r2.status === 403 && r2b.error?.code === "model_not_allowed", `a key limited to kokoro may not chat (${r2.status} ${r2b.error?.code})`);
  const made = await keysOf(user.id);
  const sk = made.find((k) => k.name === "e2e-speech");
  check(sk && sk.scopes.includes("inference") && sk.scopes.includes("model:kokoro"), "the limited key has the inference and model:kokoro scopes");
  const days = sk?.expiration ? (sk.expiration - Date.now()) / 86_400_000 : 0;
  check(days > 29.9 && days < 30.1, `the limited key expires in 30 days (${days.toFixed(2)})`);
  await page.reload();
  await page.getByText("Only kokoro").waitFor({ timeout: 30_000 });
  check(true, "the key list shows which models a key may use");
  const allRow = page.locator("tr", { hasText: "e2e-all" });
  await allRow.getByText(/1 req/).waitFor({ timeout: 30_000 });
  check(true, "the key list shows each key's requests in the last 30 days");
  await page.screenshot({ path: `${shots}/3-keys-list.png` });

  // ---- Usage ----
  await page.getByRole("link", { name: "Usage" }).click();
  await page.getByRole("heading", { name: "Latest requests" }).waitFor();
  await page.locator(".stats").first().waitFor({ timeout: 30_000 });
  check(true, "usage shows the token meters");
  const table = page.locator(".requests-table");
  await table.waitFor({ timeout: 30_000 });
  check(await table.getByText("e2e-all").first().isVisible(), "the latest requests list the request made with the new key");
  check(await table.getByText("Model not allowed for this key").isVisible(), "a refused request says why in words");
  await page.screenshot({ path: `${shots}/4-usage.png`, fullPage: true });
  await page.getByRole("button", { name: "Failed" }).click();
  await page.waitForTimeout(1500);
  const failedRows = await table.locator("tbody tr").allInnerTexts();
  check(failedRows.length >= 1 && failedRows.every((t) => !/\bOK\b/.test(t)), `Failed shows only failed requests (${failedRows.length})`);

  // ---- Quickstart ----
  await page.getByRole("link", { name: "Quickstart" }).click();
  check((await page.getByTestId("base-url").textContent()) === gateway, "the quickstart shows the API's address");
  await page.locator(".code-tabs").getByRole("tab", { name: "Python" }).click();
  check((await page.locator(".code pre").first().textContent()).includes("OpenAI(base_url="), "the Python example uses the OpenAI SDK with the base URL");
  for (const ex of ["Stream", "Tool calling", "Images", "Speech to text", "Text to speech", "Usage"]) {
    await page.locator(".seg--wrap").getByRole("tab", { name: ex }).click();
    check((await page.locator(".code pre").first().textContent()).length > 50, `the ${ex} example has code`);
  }
  await page.locator(".code-tabs").getByRole("tab", { name: "JavaScript" }).click();
  check((await page.locator(".code pre").first().textContent()).includes("fetch("), "the language choice carries across examples");
  await page.screenshot({ path: `${shots}/5-quickstart.png`, fullPage: true });

  // ---- Tools ----
  await page.getByRole("link", { name: "Tools", exact: true }).click();
  check((await page.locator(".code pre").first().textContent()).includes('"baseURL"'), "opencode's config has the base URL");
  for (const t of ["Continue", "Cursor", "Aider", "LangChain"]) {
    await page.getByRole("button", { name: new RegExp(`^${t}`) }).click();
    check((await page.locator(".tool--open .code pre").textContent()).includes("qwen4-35b-a3b"), `${t}'s setup names the model`);
  }
  await page.screenshot({ path: `${shots}/6-tools.png`, fullPage: true });

  // ---- Models ----
  await page.getByRole("link", { name: "Models" }).click();
  await page.getByTestId("model-qwen4-35b-a3b").waitFor();
  check(await page.getByTestId("model-kokoro").isVisible(), "the models list the speech models too");
  await page.screenshot({ path: `${shots}/7-models.png`, fullPage: true });

  // ---- Playground ----
  await page.getByRole("link", { name: "Playground" }).click();
  await page.locator(".play-settings select").nth(1).selectOption("none");
  await page.getByLabel("Message").fill("Reply with just the word pineapple.");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByTestId("play-stats").waitFor({ timeout: 90_000 });
  const answer = await page.getByTestId("play-answer").textContent();
  check(/pineapple/i.test(answer), `the playground streams an answer ("${answer.trim().slice(0, 40)}")`);
  check(/tokens in .* out .* s/.test(await page.getByTestId("play-stats").textContent()), "the playground shows tokens and timings");
  await page.getByRole("button", { name: "View code" }).click();
  check((await page.locator(".play-code pre").textContent()).includes("pineapple"), "View code shows this conversation as an API call");
  await page.screenshot({ path: `${shots}/8-playground.png`, fullPage: true });

  // ---- Plan ----
  await page.getByRole("link", { name: "Plan" }).click();
  await page.locator(".plan-table").waitFor();
  await page.getByText("You are on the", { exact: false }).waitFor();
  check(await page.locator(".plan-table th.on", { hasText: "Free" }).isVisible(), "the plan table marks the Free plan as the user's");
  await page.locator(".plan-note textarea").fill("e2e: testing the request flow");
  await page.getByRole("button", { name: "Request Pro" }).click();
  await page.getByTestId("plan-pending").waitFor();
  check(true, "asking for Pro shows the request as waiting");
  await page.screenshot({ path: `${shots}/9-plan.png`, fullPage: true });

  const list = await fetch(`${app}/api/admin/plan-requests?status=pending`, { headers: { Authorization: `Bearer ${token(false)}` } });
  const pending = (await list.json()).requests?.find((r) => r.userId === user.id);
  check(list.status === 200 && pending?.note === "e2e: testing the request flow", "chat-admin can list the waiting request with its note");
  const withRead = await fetch(`${app}/api/admin/plan-requests/${pending?.id}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token(false)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ decision: "approve", by: "e2e" }),
  });
  check(withRead.status === 401, `the read token cannot approve (${withRead.status})`);
  const approve = await fetch(`${app}/api/admin/plan-requests/${pending?.id}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token(true)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ decision: "approve", by: "e2e", reply: "welcome" }),
  });
  const approved = await approve.json();
  check(approve.status === 200 && approved.request?.status === "approved", `the write token approves it (${approve.status})`);
  check((await bapi.users.getUser(user.id)).publicMetadata.plan === "pro", "approving sets the user's plan to pro");
  const claims = (await keysOf(user.id)).filter((k) => k.scopes.includes("inference")).map((k) => k.claims?.plan);
  check(claims.length >= 3 && claims.every((p) => p === "pro"), `every inference key now carries plan pro (${claims.join(",")})`);
  await page.reload();
  await page.getByText("You are on the", { exact: false }).waitFor();
  check(await page.locator(".plan-table th.on", { hasText: "Pro" }).isVisible(), "the page then shows the Pro plan as the user's");

  // ---- Revoke ----
  await page.getByRole("link", { name: "API keys" }).click();
  page.once("dialog", (d) => void d.accept());
  await page.locator("tr", { hasText: "e2e-all" }).getByRole("button", { name: "Revoke" }).click();
  await page.locator("tr", { hasText: "e2e-all" }).waitFor({ state: "detached", timeout: 30_000 });
  check((await bapi.apiKeys.list({ subject: user.id, includeInvalid: true })).data.find((k) => k.name === "e2e-all")?.revoked === true, "Revoke revokes the key in Clerk");

  // ---- A team ----
  org = await bapi.organizations.createOrganization({ name: `e2e team ${stamp}`, createdBy: user.id });
  // The user's own keys answer slowly (as on a slow link), and the team is picked before they come.
  const mineSlow = (url) => url.pathname === "/api/developer/keys" && url.searchParams.get("owner") === user.id;
  await page.route(mineSlow, async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    await route.continue().catch(() => {});
  });
  await page.reload();
  const picker = page.locator(".owner-pick select");
  await picker.waitFor({ timeout: 30_000 });
  await picker.selectOption(org.id);
  await page.getByText("This team has no keys yet.").waitFor({ timeout: 30_000 });
  await page.waitForTimeout(5000);
  check(await page.getByText("This team has no keys yet.").isVisible() && (await page.locator("tr", { hasText: "e2e-speech" }).count()) === 0,
    "a team the user is in can be picked, and starts with no keys, even when their own keys answer late");
  await page.unroute(mineSlow);
  const teamKey = await makeKey("e2e-team");
  await page.getByRole("button", { name: "I saved it" }).click();
  const tk = (await keysOf(org.id)).find((k) => k.name === "e2e-team");
  check(tk?.subject === org.id && tk.createdBy === user.id, "a team key belongs to the team and records who made it");
  check((await ask(teamKey, "qwen4-35b-a3b")).status === 200, "the team key works at the gateway");
  await page.getByRole("link", { name: "Usage" }).click();
  await page.locator(".requests-table").getByText("e2e-team").first().waitFor({ timeout: 30_000 });
  check(true, "the team's usage shows its own requests");
  const mine = await page.locator(".owner-pick select").inputValue();
  check(mine === org.id, "the picked team stays picked across tabs");
  await page.screenshot({ path: `${shots}/10-team-usage.png`, fullPage: true });

  // ---- phone ----
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "API keys" }).click();
  await page.screenshot({ path: `${shots}/11-phone-keys.png`, fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(overflow <= 1, `nothing spills sideways on a phone (${overflow}px)`);

  check(errors.length === 0, `no errors in the page${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} catch (e) {
  check(false, `the run stopped early: ${e.message.split("\n")[0]}`);
  await page?.screenshot({ path: `${shots}/stopped.png`, fullPage: true }).catch(() => {});
} finally {
  await browser?.close();
  for (const subject of [user.id, org?.id].filter(Boolean)) {
    for (const k of await keysOf(subject)) await bapi.apiKeys.revoke({ apiKeyId: k.id }).catch(() => {});
  }
  if (org) await bapi.organizations.deleteOrganization(org.id).catch(() => {});
  await bapi.users.deleteUser(user.id);
  console.log("keys revoked, team and user deleted");
}
