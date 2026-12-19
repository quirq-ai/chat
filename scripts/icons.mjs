// Draws the app icons in public/ from the quirq "q" (the path in src/components/Icons.tsx), with the headless
// Chromium that Playwright drives. Run: node scripts/icons.mjs   (CHROME_PATH to use another Chromium)
//   icons/icon-192.png, icons/icon-512.png   the rounded black square of favicon.svg, corners transparent
//   icons/icon-maskable-512.png              full-bleed black, the q inside the centre 80% (Android crops it)
//   apple-touch-icon.png (180)               full-bleed black; iOS rounds the corners itself
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const Q = "M50 0A50 50 0 0 1 100 50V118A14 14 0 0 1 86 132A14 14 0 0 1 72 118V94.87A50 50 0 1 1 50 0ZM50 33A17 17 0 1 0 50 67A17 17 0 1 0 50 33Z";
// The q is 100 x 132. `h` is its height as a share of the icon; it is centred.
const svg = (size, { rounded, h }) => {
  const s = (h * 64) / 132;
  const x = (64 - 100 * s) / 2;
  const y = (64 - 132 * s) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
    <rect width="64" height="64" rx="${rounded ? 14 : 0}" fill="#000"/>
    <path transform="translate(${x},${y}) scale(${s / 1})" fill="#f4f3f0" fill-rule="evenodd" d="${Q}"/></svg>`;
};
const icons = [
  ["public/icons/icon-192.png", 192, { rounded: true, h: 0.7 }],
  ["public/icons/icon-512.png", 512, { rounded: true, h: 0.7 }],
  ["public/icons/icon-maskable-512.png", 512, { rounded: false, h: 0.5 }],
  ["public/apple-touch-icon.png", 180, { rounded: false, h: 0.62 }],
];

mkdirSync("public/icons", { recursive: true });
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
try {
  for (const [file, size, look] of icons) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size, look).replace("width=", "style='display:block' width=")}</body></html>`);
    await page.screenshot({ path: file, omitBackground: true });
    await page.close();
    console.log(`${file} ${size}x${size}`);
  }
} finally {
  await browser.close();
}
