// Renders site/apple-touch-icon.png, the 180×180 picture iPhone and iPad
// show when someone adds the site to their Home Screen. iOS ignores SVG icons
// and fills transparent corners with black, so this is the kidney from
// site/favicon.svg on an opaque background (iOS rounds the corners itself).
// Run it after changing favicon.svg, then commit the result:
//
//   node scripts/build-icon.mjs
//
// Needs Playwright.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = fileURLToPath(new URL("../site", import.meta.url));
const OUT = join(SITE, "apple-touch-icon.png");
const SIZE = 180;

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
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
await page.setContent(html);
await page.screenshot({ path: OUT, omitBackground: false });
await browser.close();
console.log("Rendered site/apple-touch-icon.png");
