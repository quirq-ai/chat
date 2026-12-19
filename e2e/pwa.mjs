// Checks that quirq chat installs as an app (PWA) and that its service worker keeps nothing private.
// Uses a production build (the service worker registers only there). Makes a throwaway user, revokes its
// keys and deletes it at the end.
// Run:  node --env-file=.env.local e2e/pwa.mjs <app url> <screenshot dir>
import { createClerkClient } from "@clerk/backend";
import { clerk, clerkSetup, setupClerkTestingToken } from "@clerk/testing/playwright";
import { chromium, devices } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [app = "http://localhost:3210", shots = "e2e/shots-pwa"] = process.argv.slice(2);
mkdirSync(shots, { recursive: true });
process.env.CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
const bapi = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
const stamp = Date.now().toString(36);
const email = `xo-chat-pwa-${stamp}+clerk_test@example.com`;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) process.exitCode = 1;
};
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];
const cached = (page) =>
  page.evaluate(async () => {
    const out = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) out.push(new URL(r.url).pathname);
    return out.sort();
  });

const launch = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
const profile = mkdtempSync(join(tmpdir(), "quirq-pwa-"));
let user, ctx, browser;
try {
  // A persistent profile: Chromium never offers to install from an incognito-like context.
  ctx = await chromium.launchPersistentContext(profile, { ...launch, viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await clerkSetup();
  await setupClerkTestingToken({ page });

  await page.goto(app);
  await page.getByRole("button", { name: "Sign in with xo" }).waitFor();
  const head = await page.evaluate(() => ({
    manifest: document.querySelector('link[rel="manifest"]')?.getAttribute("href"),
    apple: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href"),
    title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute("content"),
    theme: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
  }));
  check(head.manifest === "/manifest.webmanifest" && head.apple === "/apple-touch-icon.png" && head.title === "quirq" && head.theme === "#141414",
    "the page links the manifest, the Apple icon, the home-screen name and the theme colour");

  const res = await page.request.get(`${app}/manifest.webmanifest`);
  const m = await res.json();
  check(res.ok() && m.name === "quirq chat" && m.short_name === "quirq" && m.display === "standalone" && m.start_url === "/" && m.id === "/",
    "the manifest names the app and opens it standalone at /");
  for (const icon of m.icons.filter((i) => i.type === "image/png")) {
    const r = await page.request.get(app + icon.src);
    const [w, h] = pngSize(await r.body());
    check(r.ok() && `${w}x${h}` === icon.sizes, `icon ${icon.src} is a ${icon.sizes} PNG (${icon.purpose})`);
  }
  const apple = await page.request.get(`${app}/apple-touch-icon.png`);
  check(apple.ok() && pngSize(await apple.body()).join("x") === "180x180", "the Apple touch icon is 180x180");
  const sw = await page.request.get(`${app}/sw.js`);
  check(sw.ok() && /no-cache/.test(sw.headers()["cache-control"] ?? ""), "sw.js is served and never cached, so updates reach installed apps");

  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.getByRole("button", { name: "Sign in with xo" }).waitFor();
  check(await page.evaluate(() => !!navigator.serviceWorker.controller), "the service worker controls the page");

  const cdp = await ctx.newCDPSession(page);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  check(installabilityErrors.length === 0, `Chromium finds the app installable${installabilityErrors.length ? ": " + installabilityErrors.map((e) => e.errorId).join(", ") : ""}`);
  const { errors: manifestErrors } = await cdp.send("Page.getAppManifest");
  check(manifestErrors.length === 0, `the manifest parses without errors${manifestErrors.length ? ": " + manifestErrors.map((e) => e.message).join("; ") : ""}`);

  // Signed in: the sidebar offers to install, the chat still works through the service worker, nothing private is stored.
  user = await bapi.users.createUser({ emailAddress: [email], username: `pwa${stamp}`, firstName: "Pwa", skipPasswordRequirement: true });
  await clerk.signIn({ page, emailAddress: email });
  await page.goto(app);
  await page.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });
  const offer = page.locator(".side-link", { hasText: "Install app" });
  const offered = await offer.waitFor({ timeout: 15000 }).then(() => true, () => false);
  check(offered, "signed in, the sidebar offers Install app (the browser's install prompt)");
  const banner = page.getByRole("region", { name: "Install the app" });
  check((await banner.isVisible()) && (await banner.getByText("Install quirq chat").isVisible()) && (await banner.getByRole("button", { name: "Install" }).isVisible())
    && (await banner.boundingBox()).y < 1, "signed in, a banner at the top of the chat offers to install the app");
  await banner.evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished))); // its fade-in
  await page.screenshot({ path: `${shots}/1-install-offer.png` });
  const box = page.getByLabel("Message");
  await box.fill("Reply with just: ok");
  await box.press("Enter");
  await page.getByRole("button", { name: "Send" }).waitFor({ timeout: 120000 });
  check(/\/c\/[\w-]+$/.test(page.url()) && (await page.locator(".msg--assistant").count()) === 1, "a chat streams its answer with the service worker in place");
  const chatUrl = page.url();
  await page.goto(chatUrl);
  await page.locator(".msg--assistant").first().waitFor();
  check(JSON.stringify(await cached(page)) === JSON.stringify(["/offline.html"]), "the cache holds only the offline page, no pages or chats");

  await ctx.setOffline(true);
  await page.goto(chatUrl).catch(() => {});
  const offline = await page.getByRole("heading", { name: "You're offline" }).waitFor({ timeout: 10000 }).then(() => true, () => false);
  check(offline, "offline, the app shows its own offline page");
  check(!(await page.content()).includes("Reply with just"), "the offline page shows nothing of the chat");
  check(await page.locator("main svg").evaluate((el) => el.getBoundingClientRect().width === 56), "the offline page shows its icon without the network");
  await page.screenshot({ path: `${shots}/2-offline.png` });
  await ctx.setOffline(false);
  await page.goto(chatUrl);
  await page.locator(".msg--assistant").first().waitFor({ timeout: 15000 });
  check(true, "back online, the chat loads again");

  // The banner: Install opens the browser's prompt; saying no there, or the X, keeps it away on this device.
  await page.goto(app);
  await banner.waitFor({ timeout: 15000 });
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(e, { prompt: async () => void (window.__prompted = true), userChoice: Promise.resolve({ outcome: "dismissed" }) });
    window.dispatchEvent(e);
  });
  await banner.getByRole("button", { name: "Install" }).click();
  await banner.waitFor({ state: "hidden" });
  check(await page.evaluate(() => window.__prompted === true), "the banner's Install button opens the browser's install prompt");
  await page.reload();
  await offer.waitFor({ timeout: 15000 });
  check(!(await banner.isVisible()), "after saying no to the prompt, the banner stays away on reload");
  await page.evaluate(() => localStorage.removeItem("xo-chat:install-banner"));
  await page.reload();
  await banner.waitFor({ timeout: 15000 });
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await page.reload();
  await offer.waitFor({ timeout: 15000 });
  check(!(await banner.isVisible()) && (await offer.isVisible()), "the X hides the banner for good; the sidebar still offers Install app");

  // An iPhone has no install prompt: the banner and the sidebar give the steps instead.
  browser = await chromium.launch(launch);
  const signedIn = await ctx.storageState(); // a new device: the banner was never waved away there
  for (const o of signedIn.origins) o.localStorage = o.localStorage.filter((x) => x.name !== "xo-chat:install-banner");
  const phone = await browser.newContext({ ...devices["iPhone 15"], storageState: signedIn });
  const p2 = await phone.newPage();
  await setupClerkTestingToken({ page: p2 });
  await p2.goto(app);
  const phoneBanner = p2.getByRole("region", { name: "Install the app" });
  await phoneBanner.waitFor({ timeout: 15000 });
  check((await phoneBanner.getByText("Add quirq chat to your Home Screen").isVisible()) && (await phoneBanner.getByText("Tap Share, then Add to Home Screen.").isVisible())
    && (await phoneBanner.getByRole("button", { name: "Install" }).count()) === 0, "on an iPhone, the banner gives the Add to Home Screen steps");
  check(await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "on an iPhone, the banner fits the screen");
  await phoneBanner.evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)));
  await p2.screenshot({ path: `${shots}/3-iphone-banner.png` });
  await p2.getByRole("button", { name: "Open sidebar" }).click();
  await p2.locator(".side-link", { hasText: "Install app" }).click();
  check(await p2.locator(".side-hint", { hasText: "Tap Share, then Add to Home Screen." }).isVisible(), "on an iPhone, Install app shows the Add to Home Screen steps");
  await p2.screenshot({ path: `${shots}/4-iphone-steps.png` });
  await phone.close();

  // Opened from the Home Screen (installed), there is nothing to offer.
  const home = await browser.newContext({ ...devices["iPhone 15"], storageState: signedIn });
  const p3 = await home.newPage();
  await p3.addInitScript(() => Object.defineProperty(Navigator.prototype, "standalone", { get: () => true }));
  await setupClerkTestingToken({ page: p3 });
  await p3.goto(app);
  await p3.getByRole("heading", { name: "What can I help with?" }).waitFor({ timeout: 30000 });
  await p3.waitForTimeout(1500);
  check((await p3.getByRole("region", { name: "Install the app" }).count()) === 0, "in the installed app, no banner is shown");
  await home.close();

  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
} finally {
  await ctx?.close();
  await browser?.close();
  rmSync(profile, { recursive: true, force: true });
  if (user) {
    for (const k of (await bapi.apiKeys.list({ subject: user.id })).data.filter((k) => !k.revoked)) {
      await bapi.apiKeys.revoke({ apiKeyId: k.id, revocationReason: "e2e cleanup" });
    }
    await bapi.users.deleteUser(user.id);
    console.log("throwaway user deleted, keys revoked");
  }
}
