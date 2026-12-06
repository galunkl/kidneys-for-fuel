// Writes this site's edition (edition.json: "for Fuel", its colour, tagline
// and so on) into site/index.html, and renders the link-preview image
// site/share.png. Run it after changing edition.json, then commit the result:
//
//   node scripts/build-edition.mjs
//
// The page is written in place, so it needs no script to show its branding,
// and link previews (WhatsApp, Slack, iMessage...) get the real title,
// description and picture. It also writes site/manifest.webmanifest, which
// names the app when it is installed on Android or added to a Home Screen.
// Finally it runs scripts/build-summary.mjs, whose structured data uses the
// edition's name and address. Rendering the image needs Playwright; with
// --no-image only the page is updated.

import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SITE = join(ROOT, "site");
const PAGE = join(SITE, "index.html");
const IMAGE = join(SITE, "share.png");
const MANIFEST = join(SITE, "manifest.webmanifest");
const SHORT_NAME = "Kidneys?"; // under the Home Screen icon, where space is tight
const NAME = "How many kidneys?";
const W = 1200, H = 630;

const ed = JSON.parse(readFileSync(join(ROOT, "edition.json"), "utf8"));
for (const k of ["tag", "colour", "tagline", "description", "url"]) {
  if (typeof ed[k] !== "string" || !ed[k].trim()) throw new Error(`edition.json needs "${k}"`);
}
if (!/^#[0-9a-f]{3,8}$/i.test(ed.colour)) throw new Error(`edition.json: "colour" should look like #fdae61`);
const url = ed.url.endsWith("/") ? ed.url : ed.url + "/";
const title = `${NAME} ${ed.tag[0].toUpperCase()}${ed.tag.slice(1)}`;
// Search results and link previews can carry a longer title that says what
// the page is in the words people search for; the app keeps the short name.
if (ed.searchTitle !== undefined && (typeof ed.searchTitle !== "string" || !ed.searchTitle.trim())) {
  throw new Error(`edition.json: "searchTitle" should be some text, or left out`);
}
const pageTitle = ed.searchTitle ?? title;

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---------- the share image ----------

function shareHtml() {
  const font = pathToFileURL(join(SITE, "vendor/fonts/fredoka-latin-wght-normal.woff2")).href;
  const kidney = readFileSync(join(SITE, "favicon.svg"), "utf8");
  // The four tiers from the map's legend, as a row of stickers.
  const tiers = [["#1a9641", "#fff", "No kidneys"], ["#a6d96a", "#2b1d1f", "One kidney"],
    ["#fdae61", "#2b1d1f", "Both kidneys"], ["#d7191c", "#fff", "Both + your firstborn"]];
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Fredoka; src: url("${font}") format("woff2"); font-weight: 300 700; }
* { box-sizing: border-box; margin: 0; }
html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
body {
  background: #f3efe6; font-family: Fredoka, sans-serif; color: #2b1d1f;
  padding: 44px;
  background-image: radial-gradient(#e4dccd 2.5px, transparent 2.5px); background-size: 28px 28px;
}
.card {
  height: 100%; background: #fffaf2; border: 6px solid #2b1d1f; border-radius: 40px;
  box-shadow: 10px 10px 0 #2b1d1f; padding: 52px 64px;
  display: flex; flex-direction: column; justify-content: space-between;
}
.top { display: flex; align-items: center; gap: 44px; }
.top svg { width: 170px; height: 204px; flex: none; transform: rotate(-6deg); }
h1 { font-weight: 650; font-size: 92px; line-height: 1; letter-spacing: -0.01em; color: #b8323f; }
.tag {
  display: inline-block; margin-top: 18px; font-weight: 600; font-size: 50px; line-height: 1.15;
  background: ${ed.colour}; border: 5px solid #2b1d1f; border-radius: 999px;
  padding: 2px 30px 6px; box-shadow: 5px 5px 0 #2b1d1f; transform: rotate(-3deg);
}
.tagline { margin-top: 22px; font-size: 32px; font-weight: 400; color: #76666a; font-style: italic; }
.tiers { display: flex; gap: 16px; }
.tiers span {
  flex: 1; text-align: center; font-weight: 600; font-size: 25px; white-space: nowrap;
  border: 4px solid #2b1d1f; border-radius: 999px; padding: 8px 10px; box-shadow: 4px 4px 0 #2b1d1f;
}
</style></head><body><div class="card">
  <div class="top">${kidney}<div>
    <h1>${esc(NAME)}</h1>
    <div class="tag">${esc(ed.tag)}</div>
    <p class="tagline">${esc(ed.tagline)}</p>
  </div></div>
  <div class="tiers">${tiers.map(([bg, fg, l]) => `<span style="background:${bg};color:${fg}">${l}</span>`).join("")}</div>
</div></body></html>`;
}

// The image's version goes in its URL, so link previews fetch a new picture
// when the edition changes rather than showing a cached old one.
const version = createHash("sha256").update(shareHtml().replace(/file:\/\/[^"]+/g, "")).digest("hex").slice(0, 10);
const oldPage = readFileSync(PAGE, "utf8");
const upToDate = existsSync(IMAGE) && oldPage.includes(`share.png?v=${version}"`);

if (process.argv.includes("--no-image")) {
  if (!upToDate) console.warn("Skipped the share image, so site/share.png doesn't match edition.json yet.");
} else if (upToDate) {
  console.log("site/share.png is already up to date.");
} else {
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    // A global install is found by require (NODE_PATH) but not by import.
    try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch {}
  }
  if (!chromium) {
    console.error("Rendering site/share.png needs Playwright (npm i -g playwright && npx playwright install chromium).\nOr run with --no-image to update only the page.");
    process.exit(1);
  }
  const dir = mkdtempSync(join(tmpdir(), "share-"));
  try {
    writeFileSync(join(dir, "share.html"), shareHtml());
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    await page.goto(pathToFileURL(join(dir, "share.html")).href);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: IMAGE });
    await browser.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("Rendered site/share.png");
}

// ---------- the page ----------

// Without a new picture, keep pointing at the old one (and its version, so
// the next full run still sees that the picture is out of date).
const kept = !upToDate && process.argv.includes("--no-image") && oldPage.match(/share\.png\?v=([0-9a-f]+)"/);
const image = `${url}share.png?v=${kept ? kept[1] : version}`;
const alt = `${NAME} ${ed.tag}: ${ed.tagline}`;
const head = `<!-- edition:start (written by scripts/build-edition.mjs from edition.json) -->
  <title>${esc(pageTitle)}</title>
  <meta name="description" content="${esc(ed.description)}">
  <link rel="canonical" href="${esc(url)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${esc(NAME)}">
  <meta property="og:locale" content="en_GB">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:title" content="${esc(pageTitle)}">
  <meta property="og:description" content="${esc(ed.description)}">
  <meta property="og:image" content="${esc(image)}">
  <meta property="og:image:width" content="${W}">
  <meta property="og:image:height" content="${H}">
  <meta property="og:image:alt" content="${esc(alt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(pageTitle)}">
  <meta name="twitter:description" content="${esc(ed.description)}">
  <meta name="twitter:image" content="${esc(image)}">
  <meta name="twitter:image:alt" content="${esc(alt)}">
  <!-- edition:end -->`;

let page = oldPage;
const swap = (re, to, what) => {
  if (!re.test(page)) throw new Error(`Couldn't find ${what} in site/index.html`);
  page = page.replace(re, to);
};
swap(/<!-- edition:start[\s\S]*?<!-- edition:end -->/, () => head, "the <!-- edition:start --> … <!-- edition:end --> block");
swap(/<html\b[^>]*>/, `<html lang="en-GB" style="--edition: ${ed.colour}">`, "<html>");
swap(/(data-edition="tag">)[^<]*(<)/, (_, a, b) => a + esc(ed.tag) + b, 'data-edition="tag"');
swap(/(data-edition="tagline">)[^<]*(<)/, (_, a, b) => a + esc(ed.tagline) + b, 'data-edition="tagline"');

if (page === oldPage) {
  console.log("site/index.html is already up to date.");
} else {
  writeFileSync(PAGE, page);
  console.log("Updated site/index.html");
}

// ---------- the web app manifest ----------

// Relative URLs are read against the manifest's own address, so this works
// wherever the site is hosted.
const manifest = JSON.stringify({
  name: title,
  short_name: SHORT_NAME,
  description: ed.description,
  lang: "en-GB",
  start_url: "./",
  scope: "./",
  display: "standalone",
  background_color: "#f3efe6",
  theme_color: "#e2566a",
  icons: [
    { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
}, null, 2) + "\n";

if (existsSync(MANIFEST) && readFileSync(MANIFEST, "utf8") === manifest) {
  console.log("site/manifest.webmanifest is already up to date.");
} else {
  writeFileSync(MANIFEST, manifest);
  console.log("Wrote site/manifest.webmanifest");
}

// ---------- prices and structured data ----------

await import("./build-summary.mjs");
