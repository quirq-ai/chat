// End-to-end check of photos and clips in the chat, against the real Clerk instance and gateway (Qwen4).
// Attaches a large photo with location data and a portrait phone clip (rotation in its metadata, a card
// that changes from "42" to "17", and a spoken question), asks about both, and checks: the files are
// made small in the browser (the photo loses its EXIF data, the clip is turned upright), the answer
// uses the photo, the clip's frames and its speech, follow-ups still see them, a pasted photo works
// without words (and the chat gets a title from the answer), a 75 s clip is cut to its first minute,
// the limits and bad files are refused with words, files are served only to their owner (with byte
// ranges for video), the media are still there after a reload, and deleting the chat deletes them.
// For a clip's speech only its sound track goes to the gateway (or nothing, for a clip with no sound):
// the upload's Server-Timing header says what was sent.
// Run:  node --env-file=.env.local e2e/attach.mjs <app url> <media dir> [screenshot dir]
// media dir: cat.jpg (4000x3000, "CAT", EXIF ImageDescription SECRET-LOCATION…), talk.mp4, dog.png,
//            long75.mp4, big.mp4, tiny1..7.png, notes.txt, fake.jpg (e2e/make-media.sh makes them).
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, request as pwRequest } from "playwright";

const [app = "http://localhost:3210", media, shots = "e2e/shots-attach"] = process.argv.slice(2);
if (!media) throw new Error("usage: attach.mjs <app url> <media dir> [shots]");
mkdirSync(shots, { recursive: true });
const file = (n) => join(media, n);
process.env.CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const bapi = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const stamp = Date.now().toString(36);
let fails = 0;
let finished = false;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) (process.exitCode = 1), fails++;
};
const liveKeys = async (id) => (await bapi.apiKeys.list({ subject: id })).data.filter((k) => !k.revoked);
const makeUser = (n) =>
  bapi.users.createUser({ emailAddress: [`xo-chat-e2e-${stamp}${n}+clerk_test@example.com`], username: `e2e${stamp}${n}`, firstName: "Test", skipPasswordRequirement: true });

const users = [await makeUser("a")];
console.log("throwaway user made");
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  await clerkSetup();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const deletes = [];
  page.on("response", (r) => r.request().method() === "DELETE" && r.url().includes("/api/uploads/") && deletes.push(r.status()));
  // What each upload's speech-to-text sent, by attachment id: "sound 34 KB", "clip 3900 KB" or "nothing 0 KB".
  const heard = new Map();
  const sentFor = (timing) => /transcribe;dur=(\d+);desc="([^"]*)"/.exec(timing ?? "");
  page.on("response", async (r) => {
    if (r.request().method() !== "POST" || !r.url().endsWith("/api/uploads")) return;
    const id = (await r.json().catch(() => ({}))).attachment?.id;
    const m = sentFor(r.headers()["server-timing"]);
    if (id && m) heard.set(id, { ms: Number(m[1]), sent: m[2] });
  });
  await setupClerkTestingToken({ page });
  await page.goto(app);
  await clerk.signIn({ page, emailAddress: users[0].emailAddresses[0].emailAddress });
  await page.goto(app);
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });

  const input = page.locator('input[type="file"]');
  const tray = page.locator(".tray-item");
  const send = page.getByRole("button", { name: "Send", exact: true });
  const box = page.getByRole("textbox", { name: "Message" });
  const settled = (n) =>
    page.waitForFunction((n) => document.querySelectorAll(".tray-item").length === n && !document.querySelector(".tray-progress"), n, { timeout: 120000 });
  const answered = async () => {
    await page.locator(".send--stop").waitFor({ state: "detached", timeout: 120000 });
    return page.locator(".msg--assistant").last().innerText();
  };

  // ---- a photo and a clip, picked with the button ----
  check(await page.getByRole("button", { name: "Add photos and clips" }).isVisible(), "the composer has an add-photos-and-clips button");
  let t0 = Date.now();
  await input.setInputFiles([file("cat.jpg"), file("talk.mp4")]);
  await page.locator(".tray-progress").first().waitFor({ timeout: 5000 });
  check(await send.isDisabled(), "Send waits while the files are prepared and uploaded");
  await settled(2);
  console.log(`  photo + clip ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check((await page.locator(".tray-item--ready").count()) === 2, "both show in the composer, ready");
  check(/0:1\d/.test(await tray.nth(1).locator(".tray-badge").innerText()), "the clip shows its length");
  await page.screenshot({ path: `${shots}/1-tray.png` });
  await box.fill("What word is in the photo? And in the clip: what does the person ask, and what number is on the card at the very end?");
  t0 = Date.now();
  await send.click();
  await page.waitForURL(/\/c\//, { timeout: 30000 });
  const chatId = new URL(page.url()).pathname.split("/").pop();
  const a1 = await answered();
  console.log(`  answer in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${JSON.stringify(a1.slice(0, 300))}`);
  check(/\bcat\b/i.test(a1), "the answer reads the photo (CAT)");
  check(/\b17\b|seventeen/i.test(a1), "and the end of the clip (17)");
  check(/number|holding/i.test(a1), "and what is said in the clip");
  const userMsg = page.locator(".msg--user").first();
  check((await userMsg.locator(".media-photo img").count()) === 1 && (await userMsg.locator(".media-clip video").count()) === 1, "the question shows its photo and clip");
  check((await page.locator(".tray-item").count()) === 0, "the composer is empty again");

  const conv = await (await page.request.get(`${app}/api/conversations/${chatId}`)).json();
  const [photo, clip] = conv.conversation.messages[0].attachments;
  console.log(`  kept: photo ${photo.width}x${photo.height} ${Math.round(photo.bytes / 1024)} KB; clip ${clip.width}x${clip.height} ${clip.duration.toFixed(1)} s ${Math.round(clip.bytes / 1024)} KB, transcribed ${clip.transcribed}`);
  check(photo.kind === "image" && photo.mime === "image/jpeg" && Math.max(photo.width, photo.height) === 2048, "the photo was scaled to 2048 px and saved as JPEG");
  const photoBytes = await (await page.request.get(`${app}/api/uploads/${photo.id}`)).body();
  check(!photoBytes.includes("SECRET-LOCATION") && !photoBytes.includes("Exif"), "the kept photo has no EXIF data (the location is gone)");
  check(clip.kind === "video" && clip.mime === "video/mp4" && clip.height > clip.width && Math.max(clip.width, clip.height) <= 720, "the clip was made small (at most 720 px) and turned upright");
  check(clip.transcribed === true && clip.poster === true, "the clip's speech was written down, and it has a still");
  const h1 = heard.get(clip.id);
  console.log(`  speech-to-text: sent ${h1?.sent} of a ${Math.round(clip.bytes / 1024)} KB clip, ${h1?.ms} ms`);
  check(/^sound \d+ KB$/.test(h1?.sent ?? "") && parseInt(h1.sent.slice(6)) * 1024 < clip.bytes, "only the clip's sound track was sent to be written down");
  const ranged = await page.request.get(`${app}/api/uploads/${clip.id}`, { headers: { Range: "bytes=0-99" } });
  check(ranged.status() === 206 && ranged.headers()["content-range"] === `bytes 0-99/${clip.bytes}` && (await ranged.body()).length === 100, "clips are served in byte ranges (206)");

  // ---- only the owner can read them ----
  const anon = await pwRequest.newContext();
  check((await anon.get(`${app}/api/uploads/${photo.id}`)).status() === 401, "signed out, a file can't be read (401)");
  await anon.dispose();
  users.push(await makeUser("b"));
  const other = await browser.newContext();
  const op = await other.newPage();
  await setupClerkTestingToken({ page: op });
  await op.goto(app);
  await clerk.signIn({ page: op, emailAddress: users[1].emailAddresses[0].emailAddress });
  const theirs = await op.request.get(`${app}/api/uploads/${photo.id}`);
  const theirChat = await op.request.post(`${app}/api/chat`, { data: { content: "what is this?", attachments: [photo.id] } });
  check(theirs.status() === 404 && theirChat.status() === 400, "another person can't read the files or send them (404, 400)");
  await other.close();

  // ---- a follow-up still sees them ----
  await box.fill("What colour is the photo's background, and what colour was the card at the start of the clip?");
  await send.click();
  const a2 = await answered();
  console.log(`  follow-up: ${JSON.stringify(a2.slice(0, 200))}`);
  check(/white/i.test(a2) && /orange/i.test(a2), "a follow-up still sees the photo and the clip (white, orange)");

  // ---- the photo, large ----
  await userMsg.locator(".media-photo").click();
  const lb = page.getByRole("dialog");
  await lb.waitFor();
  check(await lb.locator("img").evaluate((i) => i.complete && i.naturalWidth === 2048), "a photo opens large");
  await page.keyboard.press("Escape");
  check((await page.getByRole("dialog").count()) === 0, "and Escape closes it");

  // ---- still there after a reload ----
  await page.reload();
  await page.locator(".msg--user .media-photo img").first().waitFor({ timeout: 20000 });
  await page.waitForFunction(() => {
    const img = document.querySelector(".msg--user .media-photo img");
    const v = document.querySelector(".msg--user .media-clip video");
    return img?.complete && img.naturalWidth > 0 && v && v.readyState >= 1 && v.duration > 5;
  }, null, { timeout: 20000 });
  check(true, "after a reload the photo shows and the clip loads (it plays in the browser)");
  await page.screenshot({ path: `${shots}/2-chat.png` });

  // ---- the phone layout ----
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
  const p2 = await phone.newPage();
  p2.on("pageerror", (e) => errors.push(e.message));
  await setupClerkTestingToken({ page: p2 });
  await p2.goto(`${app}/c/${chatId}`);
  await p2.locator(".msg--user .media-photo img").first().waitFor({ timeout: 20000 });
  await p2.waitForTimeout(800);
  await p2.screenshot({ path: `${shots}/3-phone.png` });
  await phone.close();

  // ---- a pasted photo, no words, in a new chat ----
  await page.getByRole("button", { name: "New chat" }).first().click();
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor();
  const dog = readFileSync(file("dog.png")).toString("base64");
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "image.png", { type: "image/png" }));
    const ta = document.querySelector('textarea[aria-label="Message"]');
    ta.focus();
    ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, dog);
  await settled(1);
  check(true, "a pasted photo goes to the composer");
  check(await send.isEnabled(), "a photo can be sent without words");
  await send.click();
  await page.waitForURL(/\/c\//, { timeout: 30000 });
  const chat2 = new URL(page.url()).pathname.split("/").pop();
  const a3 = await answered();
  console.log(`  photo alone: ${JSON.stringify(a3.slice(0, 160))}`);
  check(/\bdog\b/i.test(a3) && /yellow/i.test(a3) && !/search/i.test(a3), "quirq describes it (DOG on yellow), without making up a question");
  await page.waitForTimeout(2500);
  const title2 = (await (await page.request.get(`${app}/api/conversations/${chat2}`)).json()).conversation.title;
  console.log(`  title: ${JSON.stringify(title2)}`);
  check(title2 && title2 !== "Photo", "the chat is named from the answer");

  // ---- a 75 s clip is cut to its first minute ----
  t0 = Date.now();
  await input.setInputFiles(file("long75.mp4"));
  await settled(1);
  console.log(`  75 s clip ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  check((await tray.first().locator(".tray-badge").innerText()).includes("1:00"), "a longer clip is cut to 1:00");
  await box.fill("What is the last number shown in the box at the bottom left of the clip?");
  await send.click();
  const a4 = await answered();
  console.log(`  last number: ${JSON.stringify(a4.slice(-300))}`);
  check(/\b(59|60)\b/.test(a4), "quirq sees up to the end of the first minute (59)");
  check((await page.locator(".msg--user").last().locator(".media-badge").innerText()).includes("First 1:00 of 1:15"), "the message says it is the first 1:00 of 1:15");
  const longClip = (await (await page.request.get(`${app}/api/conversations/${new URL(page.url()).pathname.split("/").pop()}`)).json()).conversation.messages.filter((m) => m.attachments?.length).at(-1)?.attachments[0];
  check(heard.get(longClip?.id)?.sent === "nothing 0 KB" && longClip?.transcribed === false, "a clip with no sound sends nothing to speech-to-text");

  // ---- a phone-sized clip (1080p, 30 s, ~30 MB) is made small in the browser ----
  const uploaded = [];
  page.on("response", async (r) => {
    if (r.request().method() === "POST" && r.url().endsWith("/api/uploads")) uploaded.push((await r.json().catch(() => ({}))).attachment);
  });
  t0 = Date.now();
  await input.setInputFiles(file("big.mp4"));
  await settled(1);
  await page.waitForTimeout(300);
  const big = uploaded.at(-1);
  console.log(`  1080p 30 s clip (${(readFileSync(file("big.mp4")).length / 1048576).toFixed(0)} MB) ready in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${big?.width}x${big?.height}, ${((big?.bytes ?? 0) / 1048576).toFixed(1)} MB`);
  check(big && Math.max(big.width, big.height) === 720 && big.bytes < 8 * 1048576 && Math.abs(big.duration - 30) < 1, "a 1080p phone clip is made 720p and a few MB before it is uploaded");
  await Promise.all([
    page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes(`/api/uploads/${big?.id}`)),
    tray.first().getByRole("button", { name: /^Remove/ }).click(),
  ]);
  deletes.length = 0;
  // and the server takes a body over Next's default 10 MB (a clip sent as it is can be up to 25 MB)
  const raw = readFileSync(file("big.mp4"));
  const direct = await page.request.post(`${app}/api/uploads`, { multipart: { file: { name: "big.mp4", mimeType: "video/mp4", buffer: raw }, name: "big.mp4", duration: "30" }, timeout: 120000 });
  const directBody = await direct.json().catch(() => ({}));
  check(direct.status() === 200 && directBody.attachment?.bytes === raw.length, `a ${(raw.length / 1048576).toFixed(0)} MB upload arrives whole`);
  const h2 = sentFor(direct.headers()["server-timing"]);
  console.log(`  speech-to-text for the ${(raw.length / 1048576).toFixed(0)} MB clip: sent ${h2?.[2]}, ${h2?.[1]} ms`);
  check(/^sound \d+ KB$/.test(h2?.[2] ?? "") && parseInt(h2[2].slice(6)) < 1024, "and only its sound (under 1 MB) goes to speech-to-text");
  if (directBody.attachment) await page.request.delete(`${app}/api/uploads/${directBody.attachment.id}`);

  // ---- limits and bad files ----
  await input.setInputFiles([1, 2, 3, 4, 5, 6, 7].map((i) => file(`tiny${i}.png`)));
  await settled(6);
  check(/At most 6/.test(await page.locator(".tray-note").innerText()), "a seventh file is refused: at most 6 a message");
  for (let i = 0; i < 6; i++) await tray.first().getByRole("button", { name: /^Remove/ }).click();
  await page.waitForTimeout(1500);
  check(deletes.length === 6 && deletes.every((s) => s === 200), `removed uploads are deleted on the server (${deletes.length} DELETE, ${[...new Set(deletes)]})`);
  await input.setInputFiles(file("notes.txt"));
  check(/isn't a photo or a clip/.test(await page.locator(".tray-note").innerText()), "a text file is refused with words");
  await input.setInputFiles(file("fake.jpg"));
  await page.locator(".tray-item--error").waitFor({ timeout: 10000 });
  await box.fill("hello");
  check(await send.isDisabled(), "a file that can't be read shows an error and holds Send until it is removed");
  console.log(`  ${JSON.stringify(await page.locator(".tray-note").innerText())}`);
  await tray.first().getByRole("button", { name: /^Remove/ }).click();
  check(await send.isEnabled(), "removing it frees Send");
  await box.fill("");

  // ---- deleting a chat deletes its files ----
  const del = await page.request.delete(`${app}/api/conversations/${chatId}`);
  const after = await page.request.get(`${app}/api/uploads/${photo.id}`);
  const afterClip = await page.request.get(`${app}/api/uploads/${clip.id}`);
  check(del.ok() && after.status() === 404 && afterClip.status() === 404, "deleting the chat deletes its photo and clip");
  await page.request.delete(`${app}/api/conversations/${chat2}`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  finished = true;
} finally {
  await browser?.close();
  for (const u of users) {
    for (const k of await liveKeys(u.id)) await bapi.apiKeys.revoke({ apiKeyId: k.id, revocationReason: "xo-chat e2e cleanup" });
    await bapi.users.deleteUser(u.id);
  }
  console.log(`throwaway users' keys revoked and users deleted (${users.length})`);
  console.log(!finished ? "STOPPED EARLY: not every check ran" : fails ? `${fails} FAILED` : "ALL PASS");
}
