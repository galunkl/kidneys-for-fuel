// Writes the latest prices from site/data/prices.json into site/index.html as
// plain text, so search engines (and people without JavaScript) can read
// them without running the map:
//
//   - "Typical UK prices" on the welcome screen (the national medians)
//   - structured data (JSON-LD) describing the site and its dataset
//
// The publish workflow runs it after fetching new prices, so the live page is
// always current. scripts/build-edition.mjs runs it too, since the structured
// data uses the edition's name and address. To run it by hand:
//
//   node scripts/build-summary.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PAGE = join(ROOT, "site", "index.html");
const NAME = "How many kidneys?";

// The fuels most people buy, in the order the welcome screen lists them.
const SHOWN = [["E10", "Unleaded"], ["E5", "Super unleaded"], ["B7_STANDARD", "Diesel"], ["B7_PREMIUM", "Premium diesel"]];

const ed = JSON.parse(readFileSync(join(ROOT, "edition.json"), "utf8"));
const data = JSON.parse(readFileSync(join(ROOT, "site", "data", "prices.json"), "utf8"));
const url = ed.url.endsWith("/") ? ed.url : ed.url + "/";
const title = `${NAME} ${ed.tag[0].toUpperCase()}${ed.tag.slice(1)}`;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fmtP = (p) => `${p.toFixed(1)}p`;

// ---------- today's prices, on the welcome screen ----------

// The median is the middle quarter mark: half of stations charge more.
const MOTORWAY = 6; // station column (see scripts/build-data.mjs)
const counted = data.stations.filter((s) => !s[MOTORWAY]).length;
const rows = SHOWN.filter(([f]) => data.fuels[f]?.quartiles?.length === 3)
  .map(([f, label]) => `<li><span>${esc(label)}</span> <b>${fmtP(data.fuels[f].quartiles[1])}</b></li>`);
const prices = `<!-- prices:start (written by scripts/build-summary.mjs from site/data/prices.json) -->
      <p class="today-head">Typical UK prices a litre, ${esc(longDate(data.dataDate))}:</p>
      <ul class="today-list">
        ${rows.join("\n        ")}
      </ul>
      <p class="today-note">The middle price (half of stations charge more) across ${counted.toLocaleString("en-GB")} filling stations, motorway services left out.</p>
      <!-- prices:end -->`;

// ---------- structured data ----------

const ld = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication",
      "@id": `${url}#app`,
      name: title,
      alternateName: NAME,
      url,
      description: ed.description,
      applicationCategory: "TravelApplication",
      operatingSystem: "Any",
      browserRequirements: "Requires JavaScript",
      inLanguage: "en-GB",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "GBP" },
      image: `${url}share.png`,
    },
    {
      "@type": "Dataset",
      "@id": `${url}#prices`,
      name: "UK filling station fuel prices",
      description: "The latest pump price of unleaded, super unleaded, diesel and other fuels at every UK filling station that reports to the UK Government's Fuel Finder scheme, with national quarter marks for each fuel. Refreshed every day. Prices unchanged for over 30 days are left out.",
      url,
      inLanguage: "en-GB",
      isAccessibleForFree: true,
      license: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
      creditText: data.attribution,
      isBasedOn: ["https://www.gov.uk/guidance/access-fuel-price-data", "https://fuelpricetoday.co.uk/data"],
      spatialCoverage: { "@type": "Place", name: "United Kingdom" },
      temporalCoverage: data.dataDate,
      dateModified: data.builtAt,
      variableMeasured: "Pump price in pence a litre",
      distribution: {
        "@type": "DataDownload",
        encodingFormat: "application/json",
        contentUrl: `${url}data/prices.json`,
      },
    },
  ],
};
// "<" can't end the script element early when it's escaped like this.
const ldBlock = `<!-- ld:start (written by scripts/build-summary.mjs) -->
  <script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
  <!-- ld:end -->`;

// ---------- write the page ----------

const oldPage = readFileSync(PAGE, "utf8");
let page = oldPage;
const swap = (re, to, what) => {
  if (!re.test(page)) throw new Error(`Couldn't find ${what} in site/index.html`);
  page = page.replace(re, () => to);
};
swap(/<!-- prices:start[\s\S]*?<!-- prices:end -->/, prices, "the <!-- prices:start --> … <!-- prices:end --> block");
swap(/<!-- ld:start[\s\S]*?<!-- ld:end -->/, ldBlock, "the <!-- ld:start --> … <!-- ld:end --> block");

if (page === oldPage) {
  console.log("site/index.html already has these prices.");
} else {
  writeFileSync(PAGE, page);
  console.log(`Wrote prices as of ${data.dataDate} into site/index.html`);
}
