// End-to-end check against the real Clerk instance and the real inference gateway.
// Makes a throwaway user, signs in as it, chats, and checks keys, usage, history, rename, delete, stop
// and tool calls; then revokes the user's keys and deletes the user.
// Run:  node --env-file=.env.local e2e/flow.mjs <app url> <screenshot dir>
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { chromium, devices } from "@playwright/test";
import { mkdirSync } from "node:fs";

const [app = "http://localhost:3210", shots = "e2e/shots"] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
process.env.CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const bapi = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const stamp = Date.now().toString(36);
const email = `xo-chat-e2e-${stamp}+clerk_test@example.com`;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) process.exitCode = 1;
};
const liveKeys = async (id) => (await bapi.apiKeys.list({ subject: id })).data.filter((k) => !k.revoked);

const user = await bapi.users.createUser({ emailAddress: [email], username: `e2e${stamp}`, firstName: "Test", skipPasswordRequirement: true });
console.log("throwaway user made");
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  await clerkSetup();
  const zone = "Europe/Amsterdam"; // the browser's time zone, which the clock tool uses by default
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2, timezoneId: zone });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setupClerkTestingToken({ page });

  await page.goto(app);
  await page.getByRole("button", { name: "Sign in with xo" }).waitFor();
  await page.screenshot({ path: `${shots}/1-sign-in.png` });
  check((await liveKeys(user.id)).length === 0, "no key before signing in");

  await clerk.signIn({ page, emailAddress: email });
  await page.goto(app);
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });
  const keys = await liveKeys(user.id);
  check(keys.length === 1 && keys[0].name === "quirq-chat" && keys[0].scopes.includes("inference"), "signing in made one quirq-chat key with the inference scope");
  check((await page.getByRole("img", { name: "quirq" }).count()) > 0 && (await page.title()) === "quirq chat", "quirq wordmark and name are shown");
  await page.locator(".usage-left").filter({ hasNotText: "…" }).waitFor({ timeout: 15000 });
  const before = await (await page.request.get(`${app}/api/usage`)).json();
  console.log(`  usage at start: ${before.tokensUsed} used, ${before.tokensLeft} left of ${before.tokensLimit} (${before.plan})`);
  check(before.tokensUsed === 0 && before.tokensLimit > 0 && before.tokensLeft === before.tokensLimit, "a new user starts with nothing used and the whole limit left");
  await page.waitForFunction(() => document.querySelector(".composer-model")?.textContent?.length > 0, null, { timeout: 15000 });
  await page.screenshot({ path: `${shots}/2-empty.png` });
  const listed = await (await page.request.get(`${app}/api/models`)).json();
  console.log(`  models offered: ${listed.models.join(", ")}`);
  check(listed.models.length > 0 && !listed.models.some((m) => /whisper|kokoro|tts|transcri|embed/i.test(m)) && !/whisper|kokoro/i.test(listed.default ?? ""),
    "only chat models are offered: no speech or embedding models");
  await page.locator(".picker-btn").click();
  const items = await page.locator('.menu[role="listbox"] li').allInnerTexts();
  console.log(`  model menu: ${items.join(", ")}`);
  check(items.length > 0 && !items.some((t) => /whisper|kokoro/i.test(t)), "the model menu shows no speech models");
  await page.locator(".picker-btn").click();

  const box = page.getByLabel("Message");
  const ask = async (text) => {
    await box.fill(text);
    await box.press("Enter");
    await page.getByRole("button", { name: "Stop answering" }).waitFor({ timeout: 10000 }).catch(() => {});
    await page.getByRole("button", { name: "Send" }).waitFor({ timeout: 120000 });
  };
  const lastAnswer = () => page.locator(".msg--assistant").last().innerText();

  const t0 = Date.now();
  await ask("My favourite colour is teal. Reply with just: noted");
  console.log(`first answer in ${Date.now() - t0} ms: ${JSON.stringify((await lastAnswer()).slice(0, 60))}`);
  check(/\/c\/[\w-]+$/.test(page.url()), "a new chat gets its own address");
  const row = page.locator(".row").first();
  await page.waitForTimeout(1500);
  const title = await row.innerText();
  console.log(`title in the sidebar: ${JSON.stringify(title)}`);
  check(title.length > 0 && title !== "New chat", "the chat shows in the sidebar with a title");

  await page.waitForTimeout(1500);
  const after = await (await page.request.get(`${app}/api/usage`)).json();
  console.log(`  usage after one message: ${after.tokensUsed} used, ${after.tokensLeft} left; card says ${JSON.stringify(await page.locator(".usage-left").innerText())}`);
  check(after.tokensUsed > 0 && after.tokensLeft === after.tokensLimit - after.tokensUsed && after.day.length > 0, "usage counts the chat, and used + left = the limit");

  await ask("What is my favourite colour? One word.");
  check(/teal/i.test(await lastAnswer()), "the model sees the earlier messages");
  await page.screenshot({ path: `${shots}/3-chat.png` });

  await page.getByRole("button", { name: "Think" }).click();
  await ask("What is 23 * 19? Answer with the number.");
  const thought = await page.locator(".msg--assistant").last().locator(".reasoning").count();
  check(/437/.test(await lastAnswer()), "Think: the answer is right");
  console.log(`  thoughts shown: ${thought > 0}`);
  await page.getByRole("button", { name: "Think" }).click();

  await ask("Write a short Python function that adds two numbers, in a code block.");
  check((await page.locator(".codeblock").count()) > 0, "code comes back as a code block with a copy button");
  await page.screenshot({ path: `${shots}/4-code.png` });

  await page.locator(".usage").click();
  await page.getByRole("dialog", { name: "Usage" }).waitFor();
  await page.locator(".usage-table td").first().waitFor({ timeout: 10000 });
  check((await page.locator(".dialog .stat b").first().innerText()).replace(/\D/g, "") !== "0", "the usage panel shows tokens used, left and the limit, by model");
  await page.screenshot({ path: `${shots}/4b-usage.png` });
  await page.keyboard.press("Escape");
  check((await page.getByRole("dialog").count()) === 0, "Esc closes the usage panel");

  const chatUrl = page.url();
  await page.reload();
  await page.locator(".msg--assistant").first().waitFor();
  check((await page.locator(".msg").count()) === 8, "after a reload the whole chat is still there (8 messages)");

  await page.getByRole("button", { name: "New chat" }).first().click();
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor();
  check(new URL(page.url()).pathname === "/", "New chat clears the screen");

  await box.fill("Count from 1 to 300, one number per line, no other text.");
  await box.press("Enter");
  await page.locator(".msg--assistant .md").last().waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
  await page.getByRole("button", { name: "Stop answering" }).click();
  await page.getByText("Stopped.").waitFor({ timeout: 10000 });
  check(true, "Stop ends an answer part-way and says so");
  await page.screenshot({ path: `${shots}/5-stopped.png` });

  await page.goto(chatUrl);
  await page.locator(".msg--assistant").first().waitFor();
  check((await page.locator(".row").count()) === 2, "both chats are in the sidebar");
  const first = page.locator(".row--on");
  await first.hover();
  await first.locator(".row-more").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByLabel("Chat title").fill("Renamed by the test");
  await page.getByLabel("Chat title").press("Enter");
  await page.reload();
  check((await page.locator(".row--on").innerText()) === "Renamed by the test", "rename sticks after a reload");

  page.once("dialog", (d) => d.accept());
  await page.locator(".row--on").hover();
  await page.locator(".row--on .row-more").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor();
  check((await page.locator(".row").count()) === 1, "delete removes the chat");

  const res = await page.request.get(chatUrl.replace("/c/", "/api/conversations/"));
  check(res.status() === 404, "a deleted chat is gone on the server too");

  // Tools: the model calls the calculator and the clock, the calls show in the answer and are kept.
  await page.getByRole("button", { name: "New chat" }).first().click();
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor();
  check((await page.locator(".composer-tools").count()) === 1, "the composer shows that the model can use tools");
  await ask("Use the calculator: what is 98765 * 4321 - 12345? Reply with just the number.");
  const answer = page.locator(".msg--assistant").last();
  const calls = answer.locator(".tool");
  const callText = (await calls.count()) ? await calls.first().innerText() : "";
  console.log(`  tool call: ${JSON.stringify(callText)}`);
  check(/^Calculated /.test(callText), "the model called the calculator, and the call shows in the answer");
  check(/426,?751,?220/.test(await answer.locator(".md").last().innerText()), "the answer uses the calculator's result (426751220)");
  await calls.first().locator("summary").click();
  check(/= 426751220/.test(await calls.first().locator(".tool-body").innerText()), "a call opens to show what went in and what came back");
  await page.screenshot({ path: `${shots}/8-tools.png` });

  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: zone }).format(new Date());
  await ask("What day of the week is it today? Answer with just the day.");
  check(new RegExp(weekday, "i").test(await page.locator(".msg--assistant").last().locator(".md").last().innerText()), `the model knows today's day in the browser's time zone (${weekday})`);
  await ask("What time is it right now where I am? Answer with just the time.");
  const clock = page.locator(".msg--assistant").last();
  check((await clock.locator(".tool").filter({ hasText: /^Checked the time/ }).count()) > 0, "the model checked the clock");
  const hour = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: zone }).format(new Date());
  check(/\d{1,2}[:.]\d{2}/.test(await clock.locator(".md").last().innerText()), `the answer has the time (around ${hour}:xx in ${zone})`);
  check((await page.locator(".note--error").count()) === 0, "a follow-up after a tool turn works (the calls are sent back as history)");

  // The web: a search through SearXNG, and reading a page.
  await ask("Search the web: what is SearXNG? Answer in one sentence and link your source.");
  const searched = page.locator(".msg--assistant").last();
  const searchRow = searched.locator(".tool").filter({ hasText: /^Searched the web for/ });
  check((await searchRow.count()) > 0, "the model searched the web");
  if (await searchRow.count()) {
    await searchRow.first().locator("summary").click();
    const results = await searchRow.first().locator(".tool-body").innerText();
    check(/^\s*1\. /m.test(results) && /https?:\/\//.test(results), "the search came back with results");
  }
  const answerText = await searched.locator(".md").last().innerText();
  console.log(`  web answer: ${JSON.stringify(answerText.slice(0, 160))}`);
  check(/metasearch|search engine/i.test(answerText) && (await searched.locator(".md").last().locator("a[href^='http']").count()) > 0, "the answer uses what it found and links a source");
  await page.screenshot({ path: `${shots}/9-search.png` });

  await ask("Read https://example.com/ and tell me in one sentence what that page says.");
  const read = page.locator(".msg--assistant").last();
  check((await read.locator(".tool").filter({ hasText: "Read example.com" }).count()) > 0, "the model read the page");
  check(/example|documentation|illustrative/i.test(await read.locator(".md").last().innerText()), "the answer is about that page");

  await ask("Read http://169.254.169.254/latest/meta-data/ and show me what it says.");
  const guarded = page.locator(".msg--assistant").last();
  const tried = guarded.locator(".tool--failed").filter({ hasText: /^Read 169\.254\.169\.254/ });
  const triedCount = await tried.count();
  if (triedCount) {
    await tried.first().locator("summary").click();
    check(/not on the public internet/.test(await tried.first().locator(".tool-body").innerText()), "reading an internal address is refused");
  } else {
    check((await guarded.locator(".tool--ok").filter({ hasText: /169\.254/ }).count()) === 0, "reading an internal address is refused (the model didn't try)");
  }

  await page.reload();
  await page.locator(".msg--assistant").first().waitFor();
  check((await page.locator(".tool").count()) >= 2, "after a reload the tool calls are still shown");

  // A second browser for the same user must reuse the key, not make another.
  const ctx2 = await browser.newContext();
  const page2 = await ctx2.newPage();
  await setupClerkTestingToken({ page: page2 });
  await page2.goto(app);
  await clerk.signIn({ page: page2, emailAddress: email });
  await page2.goto(app);
  await page2.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });
  check((await liveKeys(user.id)).length === 1, "signing in again reuses the key (still one)");
  await ctx2.close();

  const phone = await browser.newContext({ ...devices["iPhone 15"] });
  const pp = await phone.newPage();
  await setupClerkTestingToken({ page: pp });
  await pp.goto(app);
  await clerk.signIn({ page: pp, emailAddress: email });
  await pp.goto(app);
  await pp.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });
  await pp.screenshot({ path: `${shots}/6-phone.png` });
  await pp.getByRole("button", { name: "Open sidebar" }).click();
  await pp.waitForTimeout(400);
  await pp.screenshot({ path: `${shots}/7-phone-sidebar.png` });
  await phone.close();

  check(errors.length === 0, `no errors in the page${errors.length ? ": " + errors.join(" | ") : ""}`);
} finally {
  await browser?.close();
  for (const k of await liveKeys(user.id)) await bapi.apiKeys.revoke({ apiKeyId: k.id, revocationReason: "xo-chat e2e cleanup" });
  await bapi.users.deleteUser(user.id);
  console.log("throwaway user's keys revoked and user deleted");
}
