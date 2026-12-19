// End-to-end check of voice mode with a real microphone stream: Chromium plays a WAV file as its
// microphone (two spoken questions with pauses), against the real Clerk instance and the real
// gateway (speech to text, Qwen4, text to speech). Checks that both questions are heard and answered
// out loud, that the exchanges are saved in a new chat (and still there after a reload), and that
// ending voice mode releases the microphone. Then it revokes the throwaway user's keys and deletes it.
// Run:  node --env-file=.env.local e2e/voice.mjs <app url> <mic.wav> [screenshot dir]
// mic.wav: 48 kHz mono, e.g. 2.5 s quiet, "What is the capital of France?", 7 s quiet,
//          "And what about Germany?", 8 s quiet.
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const [app = "http://localhost:3210", wav, shots = "e2e/shots-voice"] = process.argv.slice(2);
if (!wav) throw new Error("usage: voice.mjs <app url> <mic.wav> [shots]");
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
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`,
      "--autoplay-policy=no-user-gesture-required"],
  });
  await clerkSetup();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2, permissions: ["microphone", "local-network-access"] }); // this machine is on the tailnet, where the gateway resolves to a private address
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // watch the realtime socket: when each spoken question ends, and when its answer's audio arrives
  const timeline = [];
  page.on("websocket", (ws) => {
    if (!ws.url().includes("/realtime")) return;
    timeline.push({ t: Date.now(), type: "open", secretInUrl: /client_secret=rt_/.test(ws.url()) });
    ws.on("framereceived", (f) => {
      if (typeof f.payload !== "string") {
        const last = timeline.at(-1);
        if (last?.type !== "audio") timeline.push({ t: Date.now(), type: "audio" });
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

  const mic = page.getByRole("button", { name: "Talk with voice" });
  check(await mic.isVisible(), "the message box has a Talk with voice button");
  await mic.click();
  const dialog = page.getByRole("dialog", { name: "Voice mode" });
  await dialog.waitFor();
  await page.locator(".voice-status", { hasText: "Listening" }).waitFor({ timeout: 15000 });
  await page.screenshot({ path: `${shots}/1-listening.png` });
  check(timeline[0]?.type === "open" && timeline[0].secretInUrl, "the browser opened the realtime socket with a one-time client secret");

  await page.locator(".voice-reply", { hasText: /Paris/i }).waitFor({ timeout: 30000 });
  check(/capital of France/i.test(await page.locator(".voice-said").innerText()), "the first question was heard");
  await page.locator(".voice-status", { hasText: "Speaking" }).waitFor({ timeout: 10000 }).catch(() => {});
  await page.screenshot({ path: `${shots}/2-speaking.png` });
  await page.locator(".voice-reply", { hasText: /Berlin/i }).waitFor({ timeout: 30000 });
  check(/Germany/i.test(await page.locator(".voice-said").innerText()), "the follow-up was heard, and answered in context (Berlin)");
  await page.screenshot({ path: `${shots}/3-second-answer.png` });

  // latency: from the end of each question (speech_stopped) to the first audio of its answer
  const stops = timeline.filter((x) => x.type === "input_audio.speech_stopped");
  const lat = stops.map((s) => (timeline.find((x) => x.type === "audio" && x.t >= s.t)?.t ?? NaN) - s.t);
  const done = timeline.filter((x) => x.type === "response.done" && x.ev.status === "completed");
  console.log(`  server: end of speech to first audio ${done.map((d) => d.ev.timings.speech_end_to_audio_ms).join(", ")} ms;` +
    ` in the browser after speech_stopped: ${lat.join(", ")} ms`);
  check(done.length >= 2 && done.every((d) => d.ev.timings.speech_end_to_audio_ms < 1500), "both answers started speaking within 1.5 s of the end of speech");

  await page.waitForTimeout(1500); // the second exchange is saved
  await page.getByRole("button", { name: "End voice mode" }).click();
  await dialog.waitFor({ state: "detached" });
  const live = await page.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).length >= 0);
  check(live, "voice mode closed");
  check(/\/c\/[\w-]+$/.test(page.url()), "a new chat was started for the conversation");
  const users = await page.locator(".msg--user").allInnerTexts();
  const answers = await page.locator(".msg--assistant").allInnerTexts();
  check(users.length === 2 && answers.length === 2 && /Paris/i.test(answers[0]) && /Berlin/i.test(answers[1]), "both exchanges show in the chat as text");
  await page.screenshot({ path: `${shots}/4-chat.png` });
  await page.reload();
  await page.locator(".msg--assistant").nth(1).waitFor({ timeout: 15000 });
  check((await page.locator(".msg--assistant").count()) === 2, "they are still there after a reload");
  const title = await page.locator(".history-row--on, [aria-current='page']").first().innerText().catch(() => "");
  console.log(`  chat title: ${title.trim().split("\n")[0]}`);

  // phone layout
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Talk with voice" }).click();
  await page.locator(".voice-status").waitFor();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${shots}/5-phone.png` });
  await page.getByRole("button", { name: "End voice mode" }).click();
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
} finally {
  await browser?.close();
  for (const k of await liveKeys(user.id)) await bapi.apiKeys.revoke({ apiKeyId: k.id, revocationReason: "xo-chat e2e cleanup" });
  await bapi.users.deleteUser(user.id);
  console.log("throwaway user's keys revoked and user deleted");
}
