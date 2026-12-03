// Builds site/data/prices.json: the latest price of each fuel at every UK
// filling station, plus the national quartiles the kidney ranking uses
// (computed over every station except motorway services).
//
//   node scripts/build-data.mjs
//
// No dependencies: Node 20 or later.
//
// Data: the UK Government's Fuel Finder scheme (Motor Fuel Price (Open Data)
// Regulations 2025), as collected and republished under the Open Government
// Licence v3.0 by fuelpricetoday.co.uk. Sources, tried in order:
//   1. fuelpricetoday.co.uk/data      the current month, refreshed every 3 hours
//   2. github.com/fuelpricetoday/uk-fuel-prices-history
//                                     closed months only, so up to a month old
// If both fail the script exits non-zero and the committed snapshot is kept.

import { writeFile, mkdir } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

const SITE = "https://fuelpricetoday.co.uk";
const MIRROR = "https://raw.githubusercontent.com/fuelpricetoday/uk-fuel-prices-history/main";
const OUT = new URL("../site/data/prices.json", import.meta.url).pathname;
const UA = { "user-agent": "how-many-kidneys (github.com/galunkl/kidneys-for-fuel)" };

// A price untouched for longer than this probably belongs to a station that
// stopped reporting, so it is left out (as fuelpricetoday's own averages do).
const STALE_DAYS = 30;
// Pence per litre outside this range is a typing error, not a price.
const MIN_PPL = 100;
const MAX_PPL = 300;

const FUELS = ["E10", "E5", "B7_STANDARD", "B7_PREMIUM", "B10", "HVO"];

async function get(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// Minimal RFC 4180 CSV parser: quoted fields, doubled quotes, commas and
// newlines inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const monthsBack = (n) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};

async function fromSite() {
  const manifest = JSON.parse((await get(`${SITE}/data/manifest.json`)).toString("utf8"));
  const months = manifest.fichiers
    .map((f) => f.nom)
    .filter((n) => /^history-\d{4}-\d{2}\.csv\.gz$/.test(n))
    .sort();
  if (!months.length) throw new Error("manifest lists no history files");
  const latest = months.at(-1);
  return {
    source: `${SITE}/data`,
    stations: await get(`${SITE}/data/stations.csv`),
    history: await get(`${SITE}/data/${latest}`),
  };
}

async function fromMirror() {
  const stations = await get(`${MIRROR}/data/stations.csv`);
  for (let n = 0; n < 4; n++) {
    const name = `history-${monthsBack(n)}.csv.gz`;
    try {
      return { source: `${MIRROR}/data`, stations, history: await get(`${MIRROR}/data/${name}`) };
    } catch {
      // not published yet: try the month before
    }
  }
  throw new Error("no history file found in the last four months");
}

async function download() {
  const errors = [];
  for (const source of [fromSite, fromMirror]) {
    try {
      return await source();
    } catch (e) {
      errors.push(`${source.name}: ${e.message}`);
      console.warn(`warn: ${source.name} failed: ${e.message}`);
    }
  }
  throw new Error(`every source failed:\n  ${errors.join("\n  ")}`);
}

function quartiles(values) {
  const v = [...values].sort((a, b) => a - b);
  const q = (p) => {
    const i = (v.length - 1) * p;
    const lo = Math.floor(i);
    return +(v[lo] + (v[Math.ceil(i)] - v[lo]) * (i - lo)).toFixed(1);
  };
  return [q(0.25), q(0.5), q(0.75)];
}

const raw = await download();
console.log(`source: ${raw.source}`);

const stationRows = parseCsv(raw.stations.toString("utf8"));
const historyRows = parseCsv(gunzipSync(raw.history).toString("utf8"));

// Latest reading of each station and fuel.
const latest = new Map();
let dataDate = "";
for (const r of historyRows) {
  const key = `${r.node_id}|${r.fuel}`;
  const prev = latest.get(key);
  if (!prev || r.date > prev.date) latest.set(key, r);
  if (r.date > dataDate) dataDate = r.date;
}
const staleBefore = new Date(Date.parse(dataDate) - STALE_DAYS * 86400e3).toISOString();

const prices = new Map(); // node_id -> { fuel: ppl }
for (const r of latest.values()) {
  const ppl = Number(r.price_ppl);
  if (!FUELS.includes(r.fuel) || !(ppl >= MIN_PPL && ppl <= MAX_PPL)) continue;
  if (r.date < dataDate) continue; // station dropped out of the feed
  if (r.price_last_updated && r.price_last_updated < staleBefore) continue;
  if (!prices.has(r.node_id)) prices.set(r.node_id, {});
  prices.get(r.node_id)[r.fuel] = ppl;
}

// Rural Fuel Duty Relief: retailers in these places can claim back 5p a
// litre of duty on unleaded and diesel. HMRC defines the islands by
// geography, so they are matched here by postcode district, which is close
// but not exact. Sources: HMRC Excise Notice 2001 and Revenue and Customs
// Brief 3 (2015), which added the mainland districts and the town of Hawes.
const RFDR_AREAS = ["HS", "ZE"]; // Outer Hebrides, Shetland
const RFDR_DISTRICTS = new Set([
  "KW15", "KW16", "KW17", // Orkney
  "IV41", "IV42", "IV43", "IV44", "IV45", "IV46", "IV47", "IV48", "IV49", "IV51", "IV55", "IV56", // Skye
  "PA41", "PA42", "PA43", "PA44", "PA45", "PA46", "PA47", "PA48", "PA49", "PA60", // Gigha, Islay, Jura
  "PA61", "PA62", "PA63", "PA64", "PA65", "PA66", "PA67", "PA68", "PA69", "PA70", "PA71", "PA72", "PA73",
  "PA74", "PA75", "PA76", "PA77", "PA78", // Colonsay, Mull, Iona, Tiree, Coll
  "PH42", "PH43", "PH44", // Small Isles
  "KA27", "KA28", "PA20", // Arran, Cumbrae, Bute
  "TR21", "TR22", "TR23", "TR24", "TR25", // Isles of Scilly
  "EX35", "LA17", "NE48", "IV14", "IV21", "IV22", "IV26", "IV27", "IV54", "KW12",
  "PA38", "PA80", "PH19", "PH23", "PH36", "PH41", // mainland, added 2015
]);
const district = (postcode) => postcode.trim().toUpperCase().split(/\s+/)[0];
const isRfdr = (s) => {
  const d = district(s.postcode);
  return RFDR_AREAS.includes(d.replace(/\d.*$/, "")) || RFDR_DISTRICTS.has(d) || s.town.trim().toLowerCase() === "hawes";
};
const isNI = (s) => /^BT\d/i.test(s.postcode.trim());

// Compact rows: [lat, lon, name, brand, town, postcode, motorway, supermarket,
// rfdr, prices...] with prices in FUELS order, null where not sold.
const stations = [];
const ordinary = []; // non-motorway stations, for the national figures
for (const s of stationRows) {
  const p = prices.get(s.node_id);
  const lat = Number(s.latitude), lon = Number(s.longitude);
  if (!p || s.temporarily_closed === "1") continue;
  // UK bounding box: anything outside is a bad coordinate.
  if (!(lat > 49.8 && lat < 61 && lon > -8.7 && lon < 2)) continue;
  const sm = s.supermarket === "1", rfdr = isRfdr(s);
  stations.push([
    +lat.toFixed(5), +lon.toFixed(5), s.name, s.brand, s.town, s.postcode,
    s.motorway === "1" ? 1 : 0, sm ? 1 : 0, rfdr ? 1 : 0,
    ...FUELS.map((f) => p[f] ?? null),
  ]);
  // National figures leave out motorway services, which set their own
  // prices, so they compare like with like against the area averages.
  if (s.motorway !== "1") ordinary.push({ lat, lon, p, sm, rfdr, ni: isNI(s) });
}

// Competition: how many ordinary stations are within 5 km of each one
// (counting itself), and whether any of them is a supermarket.
function km(a, b) {
  const t = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * t) / 2) ** 2 +
    Math.cos(a.lat * t) * Math.cos(b.lat * t) * Math.sin(((b.lon - a.lon) * t) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
const grid = new Map();
const cell = (lat, lon) => `${Math.floor(lat * 10)},${Math.floor(lon * 10)}`;
for (const s of ordinary) {
  const k = cell(s.lat, s.lon);
  if (!grid.has(k)) grid.set(k, []);
  grid.get(k).push(s);
}
for (const s of ordinary) {
  s.within5 = 0;
  s.smWithin5 = false;
  const y = Math.floor(s.lat * 10), x = Math.floor(s.lon * 10);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) {
    for (const o of grid.get(`${y + dy},${x + dx}`) || []) {
      if (km(s, o) > 5) continue;
      s.within5++;
      if (o.sm) s.smWithin5 = true;
    }
  }
}

const median = (v) => (v.length ? quartiles(v)[1] : null);
const group = (f, test) => {
  const v = ordinary.filter((s) => s.p[f] != null && test(s)).map((s) => s.p[f]);
  return { median: median(v), n: v.length };
};
const DENSITY_BANDS = [[1, 2], [3, 5], [6, 10], [11, 20], [21, Infinity]];

const fuels = {};
for (const f of FUELS) {
  const v = ordinary.filter((s) => s.p[f] != null).map((s) => s.p[f]);
  if (v.length < 20) continue;
  fuels[f] = {
    stations: v.length,
    avg: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1),
    min: Math.min(...v),
    max: Math.max(...v),
    quartiles: quartiles(v),
    // Patterns behind the "Why so pricey?" lines. Medians, pence per litre.
    why: {
      supermarket: group(f, (s) => s.sm),
      notSupermarket: group(f, (s) => !s.sm),
      noSupermarketNearby: group(f, (s) => !s.sm && !s.smWithin5),
      supermarketNearby: group(f, (s) => !s.sm && s.smWithin5),
      density: DENSITY_BANDS.map(([lo, hi]) => ({
        lo, hi: hi === Infinity ? null : hi, ...group(f, (s) => s.within5 >= lo && s.within5 <= hi),
      })),
      northernIreland: group(f, (s) => s.ni),
      greatBritain: group(f, (s) => !s.ni),
      rfdr: group(f, (s) => s.rfdr),
      notRfdr: group(f, (s) => !s.rfdr),
    },
  };
}

if (stations.length < 1000) throw new Error(`only ${stations.length} stations: refusing to publish`);

const out = {
  dataDate,
  builtAt: new Date().toISOString(),
  source: raw.source,
  attribution:
    "Contains public sector information licensed under the Open Government Licence v3.0. Data: UK Government Fuel Finder, via fuelpricetoday.co.uk.",
  fuelOrder: FUELS,
  fuels,
  stations,
};

await mkdir(new URL("../site/data/", import.meta.url).pathname, { recursive: true });
await writeFile(OUT, JSON.stringify(out));
console.log(`wrote ${stations.length} stations, prices as of ${dataDate}`);
for (const [f, s] of Object.entries(fuels)) console.log(`  ${f}: ${s.stations} stations, avg ${s.avg}p, quartiles ${s.quartiles.join(" / ")}`);
const w = fuels.E10.why;
console.log(`  E10 medians: supermarket ${w.supermarket.median} vs ${w.notSupermarket.median}; ` +
  `no supermarket nearby ${w.noSupermarketNearby.median} vs ${w.supermarketNearby.median}; ` +
  `NI ${w.northernIreland.median} vs GB ${w.greatBritain.median}; RFDR ${w.rfdr.median} (n=${w.rfdr.n}) vs ${w.notRfdr.median}`);
console.log(`  E10 by stations within 5 km: ${w.density.map((d) => `${d.lo}-${d.hi ?? "+"}: ${d.median} (n=${d.n})`).join(", ")}`);
