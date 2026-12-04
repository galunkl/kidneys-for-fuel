// Renders the Home Screen icons: the kidney from site/favicon.svg on an
// opaque background, because iOS ignores SVG icons and fills transparent
// corners with black. The phone rounds or crops the corners itself.
//
//   site/apple-touch-icon.png   180×180, for iPhone and iPad
//   site/icon-192.png           192×192 and 512×512, for Android and Chrome,
//   site/icon-512.png           listed in site/manifest.webmanifest
//
// Android may crop these to a circle or other shape ("maskable" in the
// manifest), so the kidney stays inside the middle 80% of the square.
// Run it after changing favicon.svg, then commit the results:
//
//   node scripts/build-icon.mjs
//
// Needs Playwright.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = fileURLToPath(new URL("../site", import.meta.url));
// Laid out at 180px, then rendered at each size, so they all look the same.
const SIZE = 180;
const OUTS = { "apple-touch-icon.png": 180, "icon-192.png": 192, "icon-512.png": 512 };

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  // A global install is found by require (NODE_PATH) but not by import.
  try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch {}
}
if (!chromium) {
  console.error("Rendering the icon needs Playwright (npm i -g playwright && npx playwright install chromium).");
  process.exit(1);
}

const kidney = readFileSync(join(SITE, "favicon.svg"), "utf8");
const html = `<!DOCTYPE html><html><head><style>
* { margin: 0; }
html, body { width: ${SIZE}px; height: ${SIZE}px; overflow: hidden; }
body {
  display: grid; place-items: center; background: #f3efe6;
  background-image: radial-gradient(#e4dccd 2px, transparent 2px); background-size: 18px 18px;
}
svg { width: 110px; height: 132px; transform: translate(-2px, 2px) rotate(-6deg); }
</style></head><body>${kidney}</body></html>`;

const browser = await chromium.launch();
for (const [file, px] of Object.entries(OUTS)) {
  const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE }, deviceScaleFactor: px / SIZE });
  await page.setContent(html);
  await page.screenshot({ path: join(SITE, file) });
  await page.close();
  console.log(`Rendered site/${file}`);
}
await browser.close();
