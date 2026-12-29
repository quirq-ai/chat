// End-to-end check that a full disk stops photos and clips but not the chat. Start the app with
// MIN_FREE_BYTES larger than its disk (e.g. MIN_FREE_BYTES=1e15), then:
//   node --env-file=.env.local e2e/disk-full.mjs <app url> <media dir>
// media dir: dog.png (e2e/make-media.sh makes it). Makes a throwaway Clerk user and deletes it.
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const [app = "http://localhost:3210", media] = process.argv.slice(2);
if (!media) throw new Error("usage: disk-full.mjs <app url> <media dir>");
process.env.CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const bapi = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const stamp = Date.now().toString(36);
let fails = 0;
let finished = false;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) (process.exitCode = 1), fails++;
};

const user = await bapi.users.createUser({
  emailAddress: [`xo-chat-e2e-${stamp}d+clerk_test@example.com`], username: `e2e${stamp}d`, firstName: "Test", skipPasswordRequirement: true,
});
console.log("throwaway user made");
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  await clerkSetup();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setupClerkTestingToken({ page });
  await page.goto(app);
  await clerk.signIn({ page, emailAddress: user.emailAddresses[0].emailAddress });
  await page.goto(app);
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });
  const send = page.getByRole("button", { name: "Send", exact: true });

  // the server refuses the file with words, and keeps nothing
  const direct = await page.request.post(`${app}/api/uploads`, {
    multipart: { file: { name: "dog.png", mimeType: "image/png", buffer: readFileSync(join(media, "dog.png")) }, name: "dog.png" },
  });
  const body = await direct.json().catch(() => ({}));
  check(direct.status() === 507 && /out of room/.test(body.error ?? ""), `an upload is refused while the disk is short of room (${direct.status()}: ${body.error})`);

  // the composer shows why
  await page.locator('input[type="file"]').setInputFiles(join(media, "dog.png"));
  await page.locator(".tray-item--error").waitFor({ timeout: 30000 });
  check(/out of room/.test(await page.locator(".tray-note").innerText()), "the composer says quirq is out of room for photos and clips");
  await page.locator(".tray-item").first().getByRole("button", { name: /^Remove/ }).click();

  // and the chat itself still works
  await page.getByRole("textbox", { name: "Message" }).fill("Say just the word: pineapple");
  await send.click();
  await page.locator(".send--stop").waitFor({ state: "detached", timeout: 120000 });
  const answer = await page.locator(".msg--assistant").last().innerText();
  check(/pineapple/i.test(answer), `a message without a file still gets an answer (${JSON.stringify(answer.slice(0, 60))})`);
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(" | ")}` : ""}`);
  finished = true;
} finally {
  await browser?.close();
  for (const k of (await bapi.apiKeys.list({ subject: user.id })).data.filter((k) => !k.revoked))
    await bapi.apiKeys.revoke({ apiKeyId: k.id, revocationReason: "xo-chat e2e cleanup" });
  await bapi.users.deleteUser(user.id);
  console.log("throwaway user's keys revoked and user deleted");
  console.log(!finished ? "STOPPED EARLY: not every check ran" : fails ? `${fails} FAILED` : "ALL PASS");
}
