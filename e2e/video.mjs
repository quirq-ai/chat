// End-to-end check of video in voice mode: Chromium plays an MJPEG file as its camera (an orange card
// with "42" on it) and a WAV file as its microphone (two spoken questions about it), against the real
// Clerk instance and a gateway with pictures in /v1/realtime. Checks that the camera shows in voice
// mode, that pictures of it go over the realtime socket (small JPEGs, about one a second, unmirrored),
// that both questions are answered from what the camera shows, that turning the camera off clears the
// picture, that screen sharing sends pictures marked "screen", that the chat notes the camera was on
// (and keeps no pictures), and that ending voice mode releases the camera. Then it revokes the
// throwaway user's keys and deletes it.
// Run:  node --env-file=.env.local e2e/video.mjs <app url> <mic.wav> <camera.mjpeg> [screenshot dir]
// mic.wav: 48 kHz mono, e.g. 7 s quiet, "What number is written on the card I'm holding up?",
//          9 s quiet, "And what colour is the card?", 9 s quiet.
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const [app = "http://localhost:3210", wav, cam, shots = "e2e/shots-video"] = process.argv.slice(2);
if (!wav || !cam) throw new Error("usage: video.mjs <app url> <mic.wav> <camera.mjpeg> [shots]");
mkdirSync(shots, { recursive: true });
process.env.CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const bapi = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const stamp = Date.now().toString(36);
const email = `xo-chat-e2e-${stamp}+clerk_test@example.com`;
let fails = 0;
let finished = false;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) (process.exitCode = 1), fails++;
};
const liveKeys = async (id) => (await bapi.apiKeys.list({ subject: id })).data.filter((k) => !k.revoked);

const user = await bapi.users.createUser({ emailAddress: [email], username: `e2e${stamp}`, firstName: "Test", skipPasswordRequirement: true });
console.log("throwaway user made");
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`,
      `--use-file-for-fake-video-capture=${cam}`, "--auto-select-desktop-capture-source=Entire screen", "--autoplay-policy=no-user-gesture-required"],
  });
  await clerkSetup();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2, permissions: ["microphone", "camera", "local-network-access"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // every media stream the page opens, to check that ending voice mode stops them
  await page.addInitScript(() => {
    window.__streams = [];
    const md = navigator.mediaDevices;
    for (const name of ["getUserMedia", "getDisplayMedia"]) {
      const real = md[name]?.bind(md);
      if (real) md[name] = async (c) => { const s = await real(c); window.__streams.push({ name, video: !!c?.video, s }); return s; };
    }
  });
  const timeline = [];
  const sent = [];
  page.on("websocket", (ws) => {
    if (!ws.url().includes("/realtime")) return;
    ws.on("framesent", (f) => {
      if (typeof f.payload !== "string") return;
      const ev = JSON.parse(f.payload);
      if (ev.type.startsWith("input_image")) sent.push({ t: Date.now(), ...ev });
    });
    ws.on("framereceived", (f) => {
      if (typeof f.payload !== "string") {
        if (timeline.at(-1)?.type !== "audio") timeline.push({ t: Date.now(), type: "audio" });
        return;
      }
      const ev = JSON.parse(f.payload);
      timeline.push({ t: Date.now(), type: ev.type, ev });
    });
  });
  await setupClerkTestingToken({ page });
  await page.goto(app);
  await clerk.signIn({ page, emailAddress: email });
  await page.goto(app);
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });

  await page.getByRole("button", { name: "Talk with voice" }).click();
  const dialog = page.getByRole("dialog", { name: "Voice mode" });
  await dialog.waitFor();
  await page.locator(".voice-status", { hasText: "Listening" }).waitFor({ timeout: 15000 });
  const camBtn = page.getByRole("button", { name: "Turn camera on" });
  check(await camBtn.isVisible(), "voice mode has a camera button");
  check(await page.getByRole("button", { name: "Share screen" }).isVisible(), "and, on a computer, a share-screen button");
  await camBtn.click();
  const video = dialog.locator("video");
  await page.waitForFunction(() => (document.querySelector(".voice video")?.videoWidth ?? 0) > 0, null, { timeout: 10000 });
  check(await page.getByText("quirq can see your camera").isVisible(), "the camera shows, with a note that quirq can see it");
  check(await page.getByRole("button", { name: "Turn camera off" }).getAttribute("aria-pressed") === "true", "the camera button shows it is on");
  const mirrored = await video.evaluate((v) => getComputedStyle(v).transform);
  console.log(`  preview transform: ${mirrored}`);
  await page.waitForTimeout(3500);
  const frames = sent.filter((e) => e.type === "input_image");
  const first = frames[0];
  const dims = first
    ? await page.evaluate((src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok([i.width, i.height]); i.src = src; }), first.image)
    : [0, 0];
  const kb = frames.map((f) => Math.round((f.image.length * 3) / 4 / 1024));
  console.log(`  ${frames.length} pictures in the first ~3.5 s, ${dims.join("x")}, ${kb.join(", ")} KB`);
  check(frames.length >= 1 && first.source === "camera" && /^data:image\/jpeg;base64,/.test(first.image), "pictures of the camera go over the realtime socket as JPEG, marked camera");
  check(Math.max(...dims) <= 768 && Math.max(...kb) < 200, "each picture is small (at most 768 px, under 200 KB)");
  await page.screenshot({ path: `${shots}/1-camera.png` });

  await page.locator(".voice-reply", { hasText: /42|forty[- ]two/i }).waitFor({ timeout: 40000 });
  check(/number/i.test(await page.locator(".voice-said").innerText()), "the first question was heard");
  const t1 = timeline.find((x) => x.type === "transcript");
  check(t1?.ev.image?.source === "camera", "its transcript says the camera picture went with it");
  await page.screenshot({ path: `${shots}/2-answer-42.png` });
  await page.locator(".voice-said", { hasText: /colou?r/i }).waitFor({ timeout: 40000 });
  await page.locator(".voice-reply", { hasText: /orange/i }).waitFor({ timeout: 30000 });
  check(true, "the follow-up was heard and answered from the camera (orange)");
  await page.screenshot({ path: `${shots}/3-answer-orange.png` });
  await page.waitForFunction(() => document.querySelector(".voice-status")?.textContent === "Listening", null, { timeout: 30000 });
  const done = timeline.filter((x) => x.type === "response.done" && x.ev.status === "completed");
  console.log(`  answers: ${done.map((d) => JSON.stringify(d.ev.text)).join(" / ")}`);
  console.log(`  end of speech to first audio: ${done.map((d) => d.ev.timings.speech_end_to_audio_ms).join(", ")} ms; prompt tokens ${done.map((d) => d.ev.usage.prompt_tokens).join(", ")}`);
  check(done.length >= 2 && done.slice(0, 2).every((d) => d.ev.timings.speech_end_to_audio_ms < 1500), "both answers started speaking within 1.5 s of the end of speech");
  const span = (sent.filter((e) => e.type === "input_image").at(-1).t - first.t) / 1000;
  const n = sent.filter((e) => e.type === "input_image").length;
  console.log(`  ${n} pictures over ${span.toFixed(1)} s (unchanged views are skipped, but one goes at least every 4 s)`);
  check(n >= span / 4.5 && n <= span * 2 + 2, "the picture rate stays between one per 4 s and two per second");

  // camera off
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Turn camera off" }).click();
  await video.waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  check(sent.at(-1)?.type === "input_image.clear", "turning the camera off tells the gateway (input_image.clear)");
  const camTracks = await page.evaluate(() => window.__streams.filter((x) => x.video).flatMap((x) => x.s.getVideoTracks().map((t) => t.readyState)));
  check(camTracks.length >= 1 && camTracks.every((s) => s === "ended"), "and stops the camera");

  // screen sharing
  const before = sent.length;
  await page.getByRole("button", { name: "Share screen" }).click();
  const shared = await page.waitForFunction(() => (document.querySelector(".voice video")?.videoWidth ?? 0) > 0, null, { timeout: 10000 }).then(() => true, () => false);
  if (shared) {
    await page.waitForTimeout(2500);
    const scr = sent.slice(before).filter((e) => e.type === "input_image");
    check(scr.length >= 1 && scr.every((e) => e.source === "screen"), `sharing the screen sends pictures marked screen (${scr.length})`);
    check(await page.getByText("quirq can see your screen").isVisible(), "with a note that quirq can see the screen");
    await page.screenshot({ path: `${shots}/4-screen.png` });
    await page.getByRole("button", { name: "Stop sharing screen" }).click();
    await video.waitFor({ state: "detached" });
  } else {
    const note = await page.locator(".voice-notice").innerText().catch(() => "");
    console.log(`  (this headless browser could not share a screen: "${note}")`);
    check(/not shared/i.test(note), "a screen that cannot be shared gives a short notice, and voice goes on");
  }

  await page.getByRole("button", { name: "End voice mode" }).click();
  await dialog.waitFor({ state: "detached" });
  const live = await page.evaluate(() => window.__streams.flatMap((x) => x.s.getTracks()).filter((t) => t.readyState === "live").length);
  check(live === 0, "ending voice mode releases the microphone, camera and screen");
  const users = page.locator(".msg--user");
  check((await users.count()) === 2, "both exchanges show in the chat");
  const notes = await page.locator(".msg-shown").allInnerTexts();
  check(notes.length === 2 && notes.every((t) => /camera on/i.test(t)), "each question notes it was asked with the camera on");
  await page.screenshot({ path: `${shots}/5-chat.png` });
  await page.reload();
  await page.locator(".msg--assistant").nth(1).waitFor({ timeout: 15000 });
  check((await page.locator(".msg-shown").count()) === 2, "the notes are still there after a reload");
  check((await page.locator(".thread img").count()) === 0, "no pictures are kept in the chat");

  // phone layout, back camera, no screen sharing
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, permissions: ["microphone", "camera", "local-network-access"], storageState: await ctx.storageState() });
  const p2 = await phone.newPage();
  p2.on("pageerror", (e) => errors.push(e.message));
  await setupClerkTestingToken({ page: p2 });
  await p2.goto(app);
  await p2.getByRole("button", { name: "Talk with voice" }).click();
  await p2.locator(".voice-status", { hasText: "Listening" }).waitFor({ timeout: 15000 });
  check((await p2.getByRole("button", { name: "Share screen" }).count()) === 0, "phones get no share-screen button");
  await p2.getByRole("button", { name: "Turn camera on" }).click();
  await p2.waitForFunction(() => (document.querySelector(".voice video")?.videoWidth ?? 0) > 0, null, { timeout: 10000 });
  const mirror = await p2.locator(".voice-view--mirror").count();
  check(mirror === 0, "a phone starts with the back camera (not mirrored)");
  await p2.waitForTimeout(800);
  await p2.screenshot({ path: `${shots}/6-phone-camera.png` });
  await p2.getByRole("button", { name: "End voice mode" }).click();
  await phone.close();
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  finished = true;
} finally {
  await browser?.close();
  for (const k of await liveKeys(user.id)) await bapi.apiKeys.revoke({ apiKeyId: k.id, revocationReason: "xo-chat e2e cleanup" });
  await bapi.users.deleteUser(user.id);
  console.log("throwaway user's keys revoked and user deleted");
  console.log(!finished ? "STOPPED EARLY: not every check ran" : fails ? `${fails} FAILED` : "ALL PASS");
}
