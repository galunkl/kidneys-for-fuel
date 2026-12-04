"use strict";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const UK_BOUNDS = [[-8.2, 49.9], [1.8, 58.7]];
const TANK_LITRES = 55;
const TIER_COLOURS = ["#1a9641", "#a6d96a", "#fdae61", "#d7191c"];
const TIER_LABELS = ["No kidneys", "One kidney", "Both kidneys", "Both kidneys + your firstborn"];
const TIER_BANDS = [
  "the cheapest quarter of UK stations",
  "the second-cheapest quarter of UK stations",
  "the second-dearest quarter of UK stations",
  "the dearest quarter of UK stations",
];
const QUIPS = [
  ["Keep your organs where they are. Fill up and feel smug.", "Both kidneys stay home. Treat yourself to a meal deal."],
  ["One kidney. You've got a spare, technically.", "Cheaper than most, but it'll still cost you an organ."],
  ["Both kidneys. Hope you weren't attached to them.", "That's the pair. Walk a bit more carefully home."],
  ["Both kidneys and the firstborn. Start drafting the adoption papers.", "Have you considered a bicycle? Or a horse?"],
];
const FUEL_LABELS = {
  E10: "Unleaded",
  E5: "Super unleaded",
  B7_STANDARD: "Diesel",
  B7_PREMIUM: "Premium diesel",
  B10: "Diesel (B10)",
  HVO: "HVO",
};
// Station columns before the prices (see scripts/build-data.mjs).
const LAT = 0, LON = 1, NAME = 2, BRAND = 3, TOWN = 4, POSTCODE = 5, MOTORWAY = 6, SUPERMARKET = 7, RFDR = 8, PRICES = 9;

function kidneySvg(happy) {
  const mouth = happy ? "M25 26.5q3 3 6 0" : "M25 28.5q3-2.6 6 0";
  const eyes = happy
    ? '<circle cx="24.5" cy="20" r="2" fill="#2b1d1f"/><circle cx="31.5" cy="20" r="2" fill="#2b1d1f"/>'
    : '<path d="M23 18.5l3 3M26 18.5l-3 3M30 18.5l3 3M33 18.5l-3 3" stroke="#2b1d1f" stroke-width="1.8" stroke-linecap="round"/>';
  return '<svg viewBox="0 0 40 48" aria-hidden="true">' +
    '<path d="M24 3c9 0 14 9 14 21s-5 21-14 21c-6 0-9-3-9-7 0-5 5-7 5-14s-6-8-6-13 4-8 10-8z" fill="#e2566a" stroke="#2b1d1f" stroke-width="2.5" stroke-linejoin="round"/>' +
    '<path d="M15 24H5" stroke="#2b1d1f" stroke-width="2.5" stroke-linecap="round"/>' + eyes +
    '<circle cx="22.5" cy="25.5" r="2" fill="#ff9aa8"/><circle cx="34" cy="25.5" r="2" fill="#ff9aa8"/>' +
    `<path d="${mouth}" fill="none" stroke="#2b1d1f" stroke-width="2" stroke-linecap="round"/></svg>`;
}
const BABY = '<span class="baby" role="img" aria-label="firstborn">👶</span>';

let data;
let fuel = "E10";
let lastPoint = null;
let binZoom = null;
let popup = null;
let showSupermarkets = false;

const $ = (id) => document.getElementById(id);
const round1 = (p) => Math.round(p * 10) / 10;
const fmtP = (p) => `${round1(p).toFixed(1)}p`;
const fmtGBP = (n) => `£${n.toFixed(2)}`;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Prices are shown to 0.1p, so rank the rounded price: what you read on the
// receipt always matches the band printed in the legend.
function tierOf(price, f = fuel) {
  const p = round1(price);
  const [q1, q2, q3] = data.fuels[f].quartiles;
  return p <= q1 ? 0 : p <= q2 ? 1 : p <= q3 ? 2 : 3;
}

// The big picture: two kidneys (and, at worst, a baby), tagged KEEP or SOLD.
function figure(tier) {
  const items = [
    { html: kidneySvg(tier < 1), sold: tier >= 1 },
    { html: kidneySvg(tier < 2), sold: tier >= 2 },
  ];
  if (tier === 3) items.push({ html: BABY, sold: true });
  return `<div class="figure">${items.map((it) =>
    `<span class="item ${it.sold ? "sold" : "kept"}">${it.html}<span class="tag">${it.sold ? "SOLD" : "KEEP"}</span></span>`
  ).join("")}</div>`;
}

// The small version for tables and the legend: only what you hand over.
function chip(tier) {
  if (tier === 0) return '<span class="chip"><span class="none">none!</span></span>';
  return `<span class="chip" aria-label="${TIER_LABELS[tier]}">${kidneySvg(false).repeat(tier === 1 ? 1 : 2)}${tier === 3 ? BABY : ""}</span>`;
}

// ---------- hexagon binning, in Web Mercator metres ----------
const R = 6378137;
const toMerc = (lon, lat) => [
  (R * lon * Math.PI) / 180,
  R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
];
const fromMerc = (x, y) => [
  (x / R) * (180 / Math.PI),
  (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI),
];

function hexSizeFor(zoom) {
  const z = Math.max(5, Math.min(11, Math.floor(zoom)));
  return { z, size: 48000 / 2 ** (z - 5) };
}

function hexKey(x, y, size) {
  const q = ((Math.sqrt(3) / 3) * x - y / 3) / size;
  const r = ((2 / 3) * y) / size;
  let rx = Math.round(q), ry = Math.round(-q - r), rz = Math.round(r);
  const dx = Math.abs(rx - q), dy = Math.abs(ry + q + r), dz = Math.abs(rz - r);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy <= dz) rz = -rx - ry;
  return [rx, rz];
}

const hexCentre = (q, r, size) => [size * Math.sqrt(3) * (q + r / 2), size * 1.5 * r];

// scale < 1 draws the hexagon shrunk about its own middle (for the fuel swap).
function hexPolygon(q, r, size, scale = 1) {
  const [cx, cy] = hexCentre(q, r, size);
  const ring = [];
  for (let i = 0; i <= 6; i++) {
    const a = (Math.PI / 180) * (60 * (i % 6) - 30);
    ring.push(fromMerc(cx + size * scale * Math.cos(a), cy + size * scale * Math.sin(a)));
  }
  return [ring];
}

// Hexagon key -> { q, r, tier } for one fuel.
function binHexes(size, f = fuel) {
  const fi = PRICES + data.fuelOrder.indexOf(f);
  const bins = new Map();
  for (const s of data.stations) {
    const p = s[fi];
    if (p == null || s[MOTORWAY]) continue;
    const [x, y] = toMerc(s[LON], s[LAT]);
    const [q, r] = hexKey(x, y, size);
    const k = `${q},${r}`;
    const b = bins.get(k) || bins.set(k, { q, r, sum: 0, n: 0 }).get(k);
    b.sum += p;
    b.n++;
  }
  for (const b of bins.values()) b.tier = tierOf(b.sum / b.n, f);
  return bins;
}

const hexFeature = (q, r, size, tier, scale = 1) => ({
  type: "Feature",
  geometry: { type: "Polygon", coordinates: hexPolygon(q, r, size, scale) },
  properties: { tier },
});

function buildHexes(size) {
  const features = [];
  for (const b of binHexes(size).values()) features.push(hexFeature(b.q, b.r, size, b.tier));
  return { type: "FeatureCollection", features };
}

// ---------- the fuel swap: hexagons shrink away and pop back, middle first ----------
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const SWAP_SPREAD = 450; // ms for the ripple to reach the corners of the screen
const SWAP_SHRINK = 140;
const SWAP_GROW = 260;
let hexAnim = 0;

const easeInQuad = (t) => t * t;
// Fast then gentle, ending at exactly full size so neighbours never overlap.
const easeOutCubic = (t) => 1 - (1 - t) ** 3;

function stopHexAnim() {
  cancelAnimationFrame(hexAnim);
  hexAnim = 0;
}

function animateHexSwap(size, oldFuel) {
  stopHexAnim();
  const src = map.getSource("hexes");
  const before = binHexes(size, oldFuel), after = binHexes(size);
  const final = { type: "FeatureCollection", features: [...after.values()].map((b) => hexFeature(b.q, b.r, size, b.tier)) };
  if (reducedMotion.matches) return src.setData(final);

  // Distances in Mercator metres from the middle of the screen.
  const c = map.getCenter();
  const [mx, my] = toMerc(c.lng, c.lat);
  const ne = map.getBounds().getNorthEast();
  const [ex, ey] = toMerc(ne.lng, ne.lat);
  const reach = Math.hypot(ex - mx, ey - my) + size;

  // Hexagons off screen swap straight away; those on screen ripple.
  const still = [], moving = [];
  for (const k of new Set([...before.keys(), ...after.keys()])) {
    const b = before.get(k), a = after.get(k);
    const { q, r } = a || b;
    const [x, y] = hexCentre(q, r, size);
    const d = Math.hypot(x - mx, y - my);
    if (d > reach) { if (a) still.push(hexFeature(q, r, size, a.tier)); continue; }
    moving.push({ q, r, from: b?.tier, to: a?.tier, delay: (d / reach) * SWAP_SPREAD });
  }

  const start = performance.now();
  const frame = (now) => {
    const t0 = now - start;
    if (t0 >= SWAP_SPREAD + SWAP_SHRINK + SWAP_GROW) {
      hexAnim = 0;
      return src.setData(final);
    }
    const features = still.slice();
    for (const h of moving) {
      const t = t0 - h.delay;
      let tier, scale;
      if (t < SWAP_SHRINK) {
        tier = h.from;
        scale = 1 - easeInQuad(Math.max(0, t) / SWAP_SHRINK);
      } else {
        tier = h.to;
        scale = easeOutCubic(Math.min(1, (t - SWAP_SHRINK) / SWAP_GROW));
      }
      if (tier != null && scale > 0.01) features.push(hexFeature(h.q, h.r, size, tier, scale));
    }
    src.setData({ type: "FeatureCollection", features });
    hexAnim = requestAnimationFrame(frame);
  };
  hexAnim = requestAnimationFrame(frame);
}

function stationsGeoJSON() {
  const fi = PRICES + data.fuelOrder.indexOf(fuel);
  return {
    type: "FeatureCollection",
    features: data.stations.map((s, i) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s[LON], s[LAT]] },
      properties: { i, sm: s[SUPERMARKET], tier: s[fi] == null ? -1 : tierOf(s[fi]) },
    })),
  };
}

// ---------- the quote ----------
function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad, dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

// Ordinary (non-motorway) stations within 5 km, widening to 10 or 25 km
// when fewer than MIN_STATIONS are found, so one forecourt's price can't
// decide a whole area's verdict.
const MIN_STATIONS = 3;
function nearby(lat, lon) {
  const withDist = [];
  for (const s of data.stations) {
    if (s[MOTORWAY] || Math.abs(s[LAT] - lat) > 0.3 || Math.abs(s[LON] - lon) > 0.5) continue;
    withDist.push([haversineKm(lat, lon, s[LAT], s[LON]), s]);
  }
  const within5 = withDist.filter(([d]) => d <= 5).length;
  for (const km of [5, 10, 25]) {
    const hits = withDist.filter(([d]) => d <= km);
    if (hits.length >= MIN_STATIONS || km === 25) return { km, within5, hits: hits.sort((a, b) => a[0] - b[0]) };
  }
}

function circle(lng, lat, km) {
  const ring = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * 2 * Math.PI;
    const dLat = (km / 111.32) * Math.sin(a);
    const dLon = ((km / 111.32) * Math.cos(a)) / Math.cos((lat * Math.PI) / 180);
    ring.push([lng + dLon, lat + dLat]);
  }
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: {} };
}

function setPickArea(lngLat, km) {
  const src = map.getSource("pick");
  if (!src) return;
  src.setData({ type: "FeatureCollection", features: lngLat ? [circle(lngLat.lng, lngLat.lat, km)] : [] });
}

function showArea(lngLat) {
  lastPoint = lngLat;
  const { lat, lng } = lngLat;
  const { km, within5, hits } = nearby(lat, lng);
  const few = (n) => (n === 0 ? "No stations" : `Only ${n} station${n > 1 ? "s" : ""}`);
  const widened = km === 5 ? ""
    : hits.length >= MIN_STATIONS
      ? `<p class="widened">🔍 ${few(within5)} within 5 km, so we cast the net out to ${km} km. ` +
        `A fair quote needs at least ${MIN_STATIONS} stations.</p>`
      : `<p class="widened">🔍 ${few(within5)} within 5 km, and still ${few(hits.length).toLowerCase()} within ${km} km, ` +
        `the furthest we look. Take this quote with a pinch of salt.</p>`;
  setPickArea(lngLat, km);
  const body = $("panel-body");
  $("panel").hidden = false;
  // Restart the "printing" animation for each new quote.
  $("panel").style.animation = "none";
  void $("panel").offsetWidth;
  $("panel").style.animation = "";

  if (!hits.length) {
    $("panel-peek").innerHTML = `
      <div class="peek-row"><span class="label tier-0">Nowhere to fill up</span></div>
      <p class="peek-meta">No filling stations within ${km} km</p>`;
    body.innerHTML = `
      <div class="r-head">ORGAN EXCHANGE</div>
      <h2>Nowhere to fill up</h2>
      <p class="where">No filling stations within ${km} km of here, even after looking further afield.</p>
      <hr class="rule">
      <div class="verdict">${figure(0)}
        <p class="quip">Your kidneys are perfectly safe. Your legs, less so.</p></div>`;
    return;
  }

  const rows = [];
  for (const f of data.fuelOrder) {
    if (!data.fuels[f]) continue;
    const fi = PRICES + data.fuelOrder.indexOf(f);
    const prices = hits.map(([, s]) => s[fi]).filter((p) => p != null);
    if (!prices.length) continue;
    const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
    rows.push({ f, fi, avg, min: Math.min(...prices), max: Math.max(...prices), n: prices.length, tier: tierOf(avg, f) });
  }
  const selected = rows.find((r) => r.f === fuel);
  const head = selected || rows[0];

  const cheapest = hits
    .map(([d, s]) => [d, s, s[head.fi]])
    .filter(([, , p]) => p != null)
    .sort((a, b) => a[2] - b[2] || a[0] - b[0])[0];

  // Compare with the UK median (the middle station price), the same line
  // that splits one kidney from two, so "above" always means 2+ kidneys.
  const ukMid = data.fuels[head.f].quartiles[1];
  const diff = round1(round1(head.avg) - ukMid);
  const diffText = diff === 0 ? `bang on the typical UK price`
    : `${Math.abs(diff).toFixed(1)}p ${diff > 0 ? "above" : "below"} the typical UK price of ${fmtP(ukMid)}`;
  const town = title(hits[0][1][TOWN] || "here");
  const why = whyLines(head.f, head.fi, hits, km, within5);
  const tank = (round1(head.avg) * TANK_LITRES) / 100;
  const savings = cheapest ? ((round1(head.avg) - cheapest[2]) * TANK_LITRES) / 100 : 0;

  $("panel-peek").innerHTML = `
    <div class="peek-row"><span class="label tier-${head.tier}">${TIER_LABELS[head.tier]}</span>${chip(head.tier)}</div>
    <p class="peek-meta">${FUEL_LABELS[head.f]} <b>${fmtP(head.avg)}</b> · near ${escapeHtml(town)} · ${km} km</p>`;
  body.innerHTML = `
    <div class="r-head">ORGAN EXCHANGE · QUOTE</div>
    <h2>Near ${escapeHtml(town)}</h2>
    <p class="where">${hits.length} station${hits.length > 1 ? "s" : ""} within ${km} km (the dashed circle)</p>
    ${widened}
    <hr class="rule">
    ${selected ? "" : `<p class="swap">Nobody sells ${FUEL_LABELS[fuel].toLowerCase()} round here, so here's ${FUEL_LABELS[head.f].toLowerCase()}.</p>`}
    <div class="verdict">
      ${figure(head.tier)}
      <div class="label tier-${head.tier}">${TIER_LABELS[head.tier]}</div>
      <p class="quip">${pick(QUIPS[head.tier])}</p>
      <p class="facts">${FUEL_LABELS[head.f]} here averages <b>${fmtP(head.avg)}</b> a litre: ${diffText}. That's in ${TIER_BANDS[head.tier]}.</p>
    </div>
    <hr class="rule">
    <table class="lines">
      <thead><tr><th>Item</th><th class="num">Avg / litre</th><th class="num">Cost</th></tr></thead>
      <tbody>
        ${rows.map((r) => `
          <tr class="${r.f === head.f ? "selected" : ""}">
            <td>${FUEL_LABELS[r.f]}<span class="small">${r.n} station${r.n > 1 ? "s" : ""}</span></td>
            <td class="num">${fmtP(r.avg)}<span class="small">${r.min === r.max ? "one price" : `${fmtP(r.min)} – ${fmtP(r.max)}`}</span></td>
            <td class="num">${chip(r.tier)}</td>
          </tr>`).join("")}
      </tbody>
    </table>
    <hr class="rule">
    <div class="total"><span>${TANK_LITRES} litres of ${FUEL_LABELS[head.f].toLowerCase()}</span><span class="amount">${fmtGBP(tank)}</span></div>
    <p class="total-note">A typical family car's tank, at the local average.</p>
    ${cheapest ? `<div class="tip">💡 Cheapest nearby: <b>${fmtP(cheapest[2])}</b> at ${escapeHtml(title(cheapest[1][NAME]))}, ${escapeHtml(cheapest[1][POSTCODE])} (${cheapest[0].toFixed(1)} km away)${savings >= 0.01 ? `. That saves <b>${fmtGBP(savings)}</b> a tank.` : "."}</div>` : ""}
    <hr class="rule">
    <div class="why">
      <div class="r-head">WHY SO ${head.tier <= 1 ? "CHEAP" : "PRICEY"}?</div>
      <ul>${why.map(([icon, text]) => `<li><span class="why-icon" aria-hidden="true">${icon}</span><span>${text}</span></li>`).join("")}</ul>
      <p class="why-note">UK figures are medians for ${FUEL_LABELS[head.f].toLowerCase()}, motorway services left out. They show what tends to go with higher or lower prices, not what set any one price.</p>
    </div>
    <p class="footer">Motorway services not included (they'd want a lung too).<br>
      Prices as of ${longDate(data.dataDate)}. No refunds. Organs are non-returnable.</p>
    <div class="barcode" aria-hidden="true"></div>`;
}

// ---------- "Why so pricey?" ----------
// Plain facts about the tapped area, each set against a UK-wide pattern
// worked out in scripts/build-data.mjs. They describe what tends to go with
// higher or lower prices; they don't claim to know what set any one price.
const isNI = (s) => /^BT\d/i.test(s[POSTCODE].trim());
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const avgOf = (list, fi) => list.reduce((a, s) => a + s[fi], 0) / list.length;

function whyLines(f, fi, hits, km, within5) {
  const W = data.fuels[f].why;
  const sell = hits.map(([, s]) => s).filter((s) => s[fi] != null);
  const lines = [];

  // Supermarkets
  const sm = sell.filter((s) => s[SUPERMARKET]);
  const other = sell.filter((s) => !s[SUPERMARKET]);
  const ukSm = `Across the UK, supermarket forecourts charge a median ${fmtP(W.supermarket.median)}, against ${fmtP(W.notSupermarket.median)} elsewhere.`;
  if (sm.length && other.length) {
    lines.push(["🛒", `${plural(sm.length, "supermarket forecourt")} here, averaging <b>${fmtP(avgOf(sm, fi))}</b> against <b>${fmtP(avgOf(other, fi))}</b> at the other ${plural(other.length, "station")}. ${ukSm}`]);
  } else if (sm.length) {
    lines.push(["🛒", `Every station here is a supermarket forecourt. ${ukSm}`]);
  } else {
    lines.push(["🛒", `No supermarket forecourts within ${km} km. Across the UK, stations with no supermarket within 5 km charge a median ${fmtP(W.noSupermarketNearby.median)}, against ${fmtP(W.supermarketNearby.median)} for those with one nearby.`]);
  }

  // Competition. The UK figures count each station's rivals within 5 km.
  const bands = W.density;
  const band = bands.find((d) => within5 >= d.lo && (d.hi == null || within5 <= d.hi)) || bands[0];
  const rivals = (d) => (d.hi == null ? `${d.lo - 1}+ rivals` : `${d.lo - 1}–${d.hi - 1} rivals`);
  const other1 = band === bands[0] ? bands[bands.length - 1] : bands[0];
  const mood = within5 <= 2 ? "Not much competition" : within5 <= 5 ? "Some competition" : within5 <= 20 ? "Plenty of competition" : "Fierce competition";
  lines.push(["⛽", `${mood}: ${within5 === 0 ? "no stations" : plural(within5, "station")} within 5 km of here. Across the UK, stations with ${rivals(band)} within 5 km charge a median ${fmtP(band.median)}; those with ${rivals(other1)}, ${fmtP(other1.median)}.`]);

  // Brands
  const brands = new Map();
  for (const s of sell) {
    const b = brandName(s[BRAND]);
    if (!brands.has(b)) brands.set(b, []);
    brands.get(b).push(s);
  }
  if (brands.size >= 2) {
    const ranked = [...brands].map(([b, list]) => [b, avgOf(list, fi)]).sort((a, b) => a[1] - b[1]);
    const [lo, hi] = [ranked[0], ranked[ranked.length - 1]];
    if (round1(hi[1] - lo[1]) >= 0.1) {
      lines.push(["🏷️", `Brands set their own prices. Here, the cheapest is ${escapeHtml(lo[0])} at <b>${fmtP(lo[1])}</b> and the dearest ${escapeHtml(hi[0])} at <b>${fmtP(hi[1])}</b>: a ${(round1(hi[1]) - round1(lo[1])).toFixed(1)}p gap.`]);
    } else {
      lines.push(["🏷️", `All ${brands.size} brands here charge the same, to the tenth of a penny. Funny, that.`]);
    }
  } else if (sell.length >= 2) {
    lines.push(["🏷️", `All ${sell.length} stations here are ${escapeHtml([...brands.keys()][0])}, so no rival brand nearby to undercut them.`]);
  }

  // Northern Ireland
  if (isNI(hits[0][1]) && W.northernIreland.median != null) {
    lines.push(["🍀", `Northern Ireland is a fuel market of its own. Its median ${FUEL_LABELS[f].toLowerCase()} price is ${fmtP(W.northernIreland.median)}, against ${fmtP(W.greatBritain.median)} in Great Britain.`]);
  }

  // Rural Fuel Duty Relief
  const rf = sell.filter((s) => s[RFDR]);
  if (rf.length && W.rfdr.median != null) {
    lines.push(["🏝️", `${rf.length === sell.length ? "All these stations are" : `${plural(rf.length, "station")} here ${rf.length === 1 ? "is" : "are"}`} in the <a href="https://www.gov.uk/guidance/rural-duty-relief-scheme-notice-2001" target="_blank" rel="noopener">Rural Fuel Duty Relief</a> scheme: retailers claim back 5p a litre of duty to help with the cost of remote supply. Even so, stations in the scheme charge a median ${fmtP(W.rfdr.median)}, against ${fmtP(W.notRfdr.median)} elsewhere.`]);
  }
  return lines;
}

// Brands arrive in capitals. Short ones (BP, JET, MFG) are initials.
const BRAND_NAMES = { SAINSBURYS: "Sainsbury's", "EG ON THE MOVE": "EG On The Move", "CO-OPERATIVE": "Co-op" };
function brandName(b) {
  if (!b) return "Independent";
  return BRAND_NAMES[b] || (b.length <= 3 ? b : title(b));
}

function title(s) {
  // Some names arrive in capitals: make them readable.
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function longDate(iso) {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

// ---------- controls ----------
function renderPicker() {
  const picker = $("fuel-picker");
  picker.innerHTML = "";
  for (const f of data.fuelOrder) {
    if (!data.fuels[f] || data.fuels[f].stations < 1000) continue;
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(f === fuel));
    b.textContent = FUEL_LABELS[f];
    b.onclick = () => setFuel(f);
    picker.appendChild(b);
  }
}

function bandRanges() {
  const [q1, q2, q3] = data.fuels[fuel].quartiles;
  return [`up to ${fmtP(q1)}`, `${fmtP(q1 + 0.1)} – ${fmtP(q2)}`, `${fmtP(q2 + 0.1)} – ${fmtP(q3)}`, `${fmtP(q3 + 0.1)} and up`];
}

function renderLegend() {
  const ranges = bandRanges();
  $("legend").innerHTML = TIER_LABELS.map((l, t) =>
    `<li><span class="sw" style="background:${TIER_COLOURS[t]}"></span><span class="lbl">${l}</span><span class="range">${ranges[t]}</span><span class="mini" title="${l}">${chip(t)}</span></li>`
  ).join("");
  // Lots of stations share a price (152.9p, say), so the quarters are never
  // exactly 25%: show the real share of stations in each band.
  const fi = PRICES + data.fuelOrder.indexOf(fuel);
  const counts = [0, 0, 0, 0];
  for (const s of data.stations) if (s[fi] != null && !s[MOTORWAY]) counts[tierOf(s[fi])]++;
  const total = counts.reduce((a, b) => a + b, 0);
  $("about-tiers").innerHTML = TIER_LABELS.map((l, t) =>
    `<li>${chip(t)}<span><b>${l}</b>: ${FUEL_LABELS[fuel].toLowerCase()} ${ranges[t]}. ` +
    `That's ${Math.round((counts[t] / total) * 100)}% of stations.</span></li>`
  ).join("");
}

function setFuel(f) {
  const oldFuel = fuel;
  fuel = f;
  renderPicker();
  renderLegend();
  refreshLayers(true, oldFuel !== f && oldFuel);
  updateCheapestStar();
  if (popup) popup.remove();
  if (lastPoint && !$("panel").hidden) {
    showArea(lastPoint);
    setSheet(sheetState);
  }
}

// ---------- map ----------
const map = new maplibregl.Map({
  container: "map",
  style: STYLE_URL,
  bounds: UK_BOUNDS,
  fitBoundsOptions: { padding: 20 },
  maxBounds: [[-16, 47], [10, 63]],
  hash: true,
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

// A button that zooms back out to the whole UK, as the page first opens.
map.addControl({
  onAdd() {
    const box = document.createElement("div");
    box.className = "maplibregl-ctrl maplibregl-ctrl-group";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ctrl-full-extent";
    btn.title = btn.ariaLabel = "Show the whole UK";
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>';
    btn.addEventListener("click", () => map.fitBounds(UK_BOUNDS, { padding: 20 }));
    box.append(btn);
    return box;
  },
  onRemove() {},
}, "bottom-right");
const geolocate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false }, fitBoundsOptions: { maxZoom: 11 } });
map.addControl(geolocate, "bottom-right");
geolocate.on("geolocate", (e) => data && quote({ lat: e.coords.latitude, lng: e.coords.longitude }, { zoomIn: true }));

// oldFuel: the fuel just swapped away from, so the hexagons can animate.
function refreshLayers(force, oldFuel) {
  if (!data || !map.getSource("hexes")) return;
  const { z, size } = hexSizeFor(map.getZoom());
  if (oldFuel && z === binZoom) {
    animateHexSwap(size, oldFuel);
  } else if (force || z !== binZoom) {
    stopHexAnim();
    binZoom = z;
    map.getSource("hexes").setData(buildHexes(size));
  }
  if (force) map.getSource("stations").setData(stationsGeoJSON());
  updateCheapestStar();
}

// ---------- the star: cheapest station in view ----------
// Ordinary stations only (motorway services are left out everywhere else
// too). Ties go to the station nearest the middle of the screen.
let starMarker = null;
let starStation = null;
let starFrame = 0;

// Things that float over the map. A station under one of them isn't really
// "in view", and its star would be hidden, so it can't win.
const COVERS = ["#controls", "#panel", "#credits", ".maplibregl-ctrl-bottom-right", ".maplibregl-ctrl-bottom-left"];
// The star sits above its station: roughly this box around the point, in px.
const STAR_BOX = { left: 34, right: 34, up: 60, down: 6 };

function coveredRects() {
  const m = map.getContainer().getBoundingClientRect();
  const rects = [];
  for (const sel of COVERS) {
    const el = document.querySelector(sel);
    if (!el || el.hidden) continue;
    const r = el.getBoundingClientRect();
    if (r.width && r.height) rects.push([r.left - m.left, r.top - m.top, r.right - m.left, r.bottom - m.top]);
  }
  return { w: m.width, h: m.height, rects };
}

function starVisibleAt(pt, view) {
  const x0 = pt.x - STAR_BOX.left, x1 = pt.x + STAR_BOX.right;
  const y0 = pt.y - STAR_BOX.up, y1 = pt.y + STAR_BOX.down;
  if (x0 < 0 || y0 < 0 || x1 > view.w || y1 > view.h) return false;
  for (const [l, t, r, b] of view.rects) if (x0 < r && x1 > l && y0 < b && y1 > t) return false;
  return true;
}

function cheapestInView() {
  const fi = PRICES + data.fuelOrder.indexOf(fuel);
  const b = map.getBounds();
  const c = map.getCenter();
  const view = coveredRects();
  let best = null, bestP = Infinity, bestD = Infinity;
  for (const s of data.stations) {
    const p = s[fi];
    if (p == null || s[MOTORWAY] || p > bestP) continue;
    if (!b.contains([s[LON], s[LAT]])) continue;
    if (!starVisibleAt(map.project([s[LON], s[LAT]]), view)) continue;
    const d = (s[LAT] - c.lat) ** 2 + (s[LON] - c.lng) ** 2;
    if (p < bestP || d < bestD) { best = s; bestP = p; bestD = d; }
  }
  return best;
}

function updateCheapestStar() {
  if (!data) return;
  const s = cheapestInView();
  if (!s) {
    if (starMarker) starMarker.remove();
    starMarker = starStation = null;
    return;
  }
  const fi = PRICES + data.fuelOrder.indexOf(fuel);
  if (!starMarker) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "cheapest-star";
    el.innerHTML = '<span class="star" aria-hidden="true">★</span><span class="price"></span>';
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!starStation) return;
      if (popup) popup.remove();
      showStationPopup(starStation, { anchor: "top" });
    });
    starMarker = new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -8] });
  }
  const el = starMarker.getElement();
  el.querySelector(".price").textContent = fmtP(s[fi]);
  el.setAttribute("aria-label", `Cheapest ${FUEL_LABELS[fuel].toLowerCase()} in view: ${fmtP(s[fi])} at ${title(s[NAME])}`);
  el.title = `Cheapest in view: ${title(s[NAME])}`;
  if (s !== starStation) {
    starStation = s;
    starMarker.setLngLat([s[LON], s[LAT]]);
    // Replay the little pop each time the star jumps to a new station.
    el.classList.remove("moved");
    void el.offsetWidth;
    el.classList.add("moved");
  }
  if (!starMarker._map) starMarker.addTo(map);
}

function addLayers() {
  if (map.getSource("hexes")) return;
  const colour = ["match", ["get", "tier"], 0, TIER_COLOURS[0], 1, TIER_COLOURS[1], 2, TIER_COLOURS[2], 3, TIER_COLOURS[3], "#bbbbbb"];
  const below = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
  const empty = { type: "FeatureCollection", features: [] };
  map.addSource("hexes", { type: "geojson", data: empty });
  map.addSource("stations", { type: "geojson", data: empty });
  map.addSource("pick", { type: "geojson", data: empty });
  map.addLayer({
    id: "hex-fill", type: "fill", source: "hexes",
    paint: { "fill-color": colour, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.75, 10, 0.5, 13, 0.25] },
  }, below);
  map.addLayer({
    id: "hex-line", type: "line", source: "hexes",
    paint: { "line-color": "#fffaf2", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 10, 1.5], "line-opacity": 0.9 },
  }, below);
  map.addLayer({ id: "pick-fill", type: "fill", source: "pick", paint: { "fill-color": "#2b1d1f", "fill-opacity": 0.08 } });
  map.addLayer({
    id: "pick-line", type: "line", source: "pick",
    paint: { "line-color": "#2b1d1f", "line-width": 2.5, "line-dasharray": [2, 1.5] },
  });
  TIER_COLOURS.concat("#bbbbbb").forEach((c, t) => {
    const name = `sm${t === 4 ? -1 : t}`;
    if (!map.hasImage(name)) map.addImage(name, supermarketIcon(c), { pixelRatio: 2 });
  });
  map.addLayer({
    id: "station-dots", type: "circle", source: "stations", minzoom: 10,
    filter: ["==", ["get", "sm"], 0],
    paint: {
      "circle-color": colour,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 7, 14, 12],
      "circle-stroke-color": "#2b1d1f",
      "circle-stroke-width": 1.5,
    },
  });
  map.addLayer({
    id: "supermarket-icons", type: "symbol", source: "stations", minzoom: showSupermarkets ? 5 : 10,
    filter: ["==", ["get", "sm"], 1],
    layout: {
      "icon-image": ["concat", "sm", ["to-string", ["get", "tier"]]],
      "icon-size": ["interpolate", ["linear"], ["zoom"], 5, 0.5, 9, 0.75, 14, 1.15],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      "symbol-sort-key": ["get", "tier"],
    },
  });
  refreshLayers(true);
  if (lastPoint) showArea(lastPoint);
}

// A rounded square with a white trolley, filled with the tier colour.
function supermarketIcon(fill) {
  const c = document.createElement("canvas");
  c.width = c.height = 48;
  const g = c.getContext("2d");
  g.fillStyle = fill;
  g.strokeStyle = "#2b1d1f";
  g.lineWidth = 3.5;
  g.beginPath();
  if (g.roundRect) g.roundRect(3, 3, 42, 42, 10); else g.rect(3, 3, 42, 42);
  g.fill();
  g.stroke();
  g.strokeStyle = "#ffffff";
  g.lineWidth = 3.5;
  g.lineJoin = g.lineCap = "round";
  g.beginPath();
  g.moveTo(10, 13); g.lineTo(15, 13); g.lineTo(19, 29); g.lineTo(34, 29); g.lineTo(38, 18); g.lineTo(16.5, 18);
  g.stroke();
  g.fillStyle = "#ffffff";
  for (const x of [21, 32]) { g.beginPath(); g.arc(x, 35, 3, 0, 2 * Math.PI); g.fill(); }
  return g.getImageData(0, 0, 48, 48);
}

function setShowSupermarkets(on) {
  showSupermarkets = on;
  $("sm-toggle").setAttribute("aria-pressed", String(on));
  if (map.getLayer("supermarket-icons")) map.setLayerZoomRange("supermarket-icons", on ? 5 : 10, 24);
}

map.on("load", () => data && addLayers());
map.on("zoomend", () => refreshLayers(false));
function scheduleStar() {
  if (starFrame) return;
  starFrame = requestAnimationFrame(() => { starFrame = 0; updateCheapestStar(); });
}
map.on("move", scheduleStar);
// Re-pick when a floating box opens, closes, grows or slides into place.
const coverWatch = new ResizeObserver(scheduleStar);
for (const id of ["controls", "panel"]) {
  coverWatch.observe($(id));
  $(id).addEventListener("transitionend", scheduleStar);
  $(id).addEventListener("animationend", scheduleStar);
}

map.on("click", (e) => {
  if (!data) return;
  if (popup) popup.remove();
  const layers = ["station-dots", "supermarket-icons"].filter((l) => map.getLayer(l));
  const hit = map.queryRenderedFeatures(e.point, { layers })[0];
  // A tap on a station just opens its popup; it shouldn't also move the quote.
  if (hit) return showStationPopup(data.stations[hit.properties.i]);
  quote(e.lngLat);
});
for (const l of ["station-dots", "supermarket-icons"]) {
  map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", l, () => (map.getCanvas().style.cursor = ""));
}

function showStationPopup(s, opts = {}) {
  const lines = data.fuelOrder
    .map((f, i) => [f, s[PRICES + i]])
    .filter(([f, p]) => p != null && data.fuels[f])
    .map(([f, p]) => `<div class="pop-row"><span>${FUEL_LABELS[f]} <b>${fmtP(p)}</b></span>${chip(tierOf(p, f))}</div>`)
    .join("");
  popup = new maplibregl.Popup({ closeButton: true, maxWidth: "270px", offset: 10, ...opts })
    .setLngLat([s[LON], s[LAT]])
    .setHTML(`<div class="pop-title">${escapeHtml(title(s[NAME]))}</div>
      <div class="pop-sub">${escapeHtml(s[POSTCODE])}${s[MOTORWAY] ? " · motorway services, not in the averages" : ""}${s[SUPERMARKET] ? " · 🛒 supermarket" : ""}${s[RFDR] ? " · 🏝️ Rural Fuel Duty Relief area" : ""}</div>${lines}`)
    .addTo(map);
}

$("sm-toggle").onclick = () => setShowSupermarkets(!showSupermarkets);
$("panel-close").onclick = closePanel;
$("more-toggle").onclick = () => setControlsExpanded(!$("controls").classList.contains("expanded"));
$("about-link").onclick = (e) => { e.preventDefault(); $("about").showModal(); };

// ---------- a fresh quote: show it, then make room for it ----------
const MOBILE = window.matchMedia("(max-width: 760px)");
// Any phone, including one on its side: the controls collapse to a strip.
const COMPACT = window.matchMedia("(max-width: 760px), (max-height: 500px)");

function quote(lngLat, opts = {}) {
  const wasHidden = $("panel").hidden;
  showArea(lngLat);
  if (COMPACT.matches) setControlsExpanded(false);
  if (MOBILE.matches) openSheet(wasHidden);
  revealArea(lngLat, nearby(lngLat.lat, lngLat.lng).km, opts);
}

function closePanel() {
  $("panel").hidden = true;
  document.documentElement.style.removeProperty("--sheet-peek");
  setPickArea(null);
}

function setControlsExpanded(on) {
  $("controls").classList.toggle("expanded", on);
  $("more-toggle").setAttribute("aria-expanded", String(on));
  $("more-toggle").firstChild.textContent = on ? "Less" : "More";
}

// Pan (and zoom out only if it won't fit) so the quote's dashed circle sits
// in the part of the map nothing covers: on a phone, the gap between the
// collapsed controls and the sheet's peek; on a big screen, left of the receipt.
function revealArea(lngLat, km, { zoomIn = false } = {}) {
  const ring = circle(lngLat.lng, lngLat.lat, km).geometry.coordinates[0];
  const bounds = ring.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(ring[0], ring[0]));
  const { width: W, height: H } = map.getContainer().getBoundingClientRect();
  const m = 12;
  const pad = { top: m, bottom: m, left: m, right: m };
  if (MOBILE.matches) {
    pad.top = $("controls").getBoundingClientRect().bottom + m;
    if (!$("panel").hidden) pad.bottom = sheetMetrics().peek + m;
  } else if (!$("panel").hidden) {
    pad.right = W - $("panel").getBoundingClientRect().left + m;
  }
  if (W - pad.left - pad.right < 80 || H - pad.top - pad.bottom < 80) return;
  if (!zoomIn) {
    const ne = map.project(bounds.getNorthEast()), sw = map.project(bounds.getSouthWest());
    if (sw.x >= pad.left && ne.x <= W - pad.right && ne.y >= pad.top && sw.y <= H - pad.bottom) return;
  }
  map.fitBounds(bounds, { padding: pad, maxZoom: zoomIn ? 12 : map.getZoom(), duration: 600 });
}

// ---------- the bottom sheet (phones only) ----------
// Two resting places: "peek" shows just the grip and the kidney rating;
// "full" shows the whole receipt. Drag the top (or the receipt, once it's
// scrolled to the top) to move between them; drag well below the peek to close.
let sheetState = "peek";

function sheetMetrics() {
  const height = Math.round(window.innerHeight * 0.85);
  const safe = $("safe-probe").offsetHeight;
  const peek = Math.min(height, $("sheet-top").offsetHeight + safe + 2);
  return { height, peek, peekY: height - peek };
}

function placeSheet(y) {
  $("panel").style.setProperty("--sheet-y", `${y}px`);
}

function setSheet(state) {
  if (!MOBILE.matches || $("panel").hidden) return;
  sheetState = state;
  const { height, peek, peekY } = sheetMetrics();
  const panel = $("panel");
  panel.style.setProperty("--sheet-h", `${height}px`);
  placeSheet(state === "full" ? 0 : peekY);
  panel.classList.toggle("full", state === "full");
  $("sheet-top").setAttribute("aria-expanded", String(state === "full"));
  $("sheet-top").setAttribute("aria-label", state === "full" ? "Shrink the receipt" : "Show the full receipt");
  document.documentElement.style.setProperty("--sheet-peek", `${peek}px`);
}

function openSheet(fromHidden) {
  const panel = $("panel");
  $("panel-body").scrollTop = 0;
  if (fromHidden) {
    // Start just off the bottom of the screen so it slides up into place.
    panel.classList.add("dragging");
    panel.style.setProperty("--sheet-h", `${sheetMetrics().height}px`);
    placeSheet(sheetMetrics().height);
    void panel.offsetHeight;
    panel.classList.remove("dragging");
  }
  setSheet("peek");
}

let drag = null;
function dragStart(y) {
  const m = sheetMetrics();
  drag = { y0: y, base: sheetState === "full" ? 0 : m.peekY, m, cur: 0, moved: false, lastY: y, lastT: performance.now(), v: 0 };
  $("panel").classList.add("dragging");
}
function dragMove(y) {
  if (!drag) return;
  const dy = y - drag.y0;
  if (Math.abs(dy) > 5) drag.moved = true;
  // A little resistance past the top; free movement down (to close).
  let next = drag.base + dy;
  if (next < 0) next = next / 4;
  drag.cur = next;
  const now = performance.now();
  if (now > drag.lastT) drag.v = 0.7 * ((y - drag.lastY) / (now - drag.lastT)) + 0.3 * drag.v;
  drag.lastY = y;
  drag.lastT = now;
  placeSheet(next);
}
function dragEnd() {
  if (!drag) return;
  const { m, cur, moved, v } = drag;
  drag = null;
  $("panel").classList.remove("dragging");
  if (!moved) return setSheet(sheetState === "full" ? "peek" : "full");
  if (cur > m.peekY + Math.min(60, m.peek * 0.5) && v > -0.2) return closePanel();
  if (v < -0.4) return setSheet("full");
  if (v > 0.4) return setSheet("peek");
  setSheet(cur < m.peekY / 2 ? "full" : "peek");
}

const sheetTop = $("sheet-top");
sheetTop.addEventListener("pointerdown", (e) => {
  if (!MOBILE.matches || (e.pointerType === "mouse" && e.button !== 0)) return;
  sheetTop.setPointerCapture(e.pointerId);
  dragStart(e.clientY);
});
sheetTop.addEventListener("pointermove", (e) => drag && dragMove(e.clientY));
sheetTop.addEventListener("pointerup", dragEnd);
sheetTop.addEventListener("pointercancel", dragEnd);
sheetTop.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  setSheet(sheetState === "full" ? "peek" : "full");
});

// Pulling down on the receipt once it's scrolled to the top shrinks the sheet.
const panelBody = $("panel-body");
let pull = null;
panelBody.addEventListener("touchstart", (e) => {
  pull = MOBILE.matches && sheetState === "full" ? { y0: e.touches[0].clientY } : null;
}, { passive: true });
panelBody.addEventListener("touchmove", (e) => {
  if (!pull) return;
  const y = e.touches[0].clientY;
  if (!drag) {
    if (panelBody.scrollTop > 0 || y - pull.y0 < 8) { if (y < pull.y0) pull = null; return; }
    dragStart(y);
  }
  e.preventDefault();
  dragMove(y);
}, { passive: false });
panelBody.addEventListener("touchend", () => { pull = null; dragEnd(); });
panelBody.addEventListener("touchcancel", () => { pull = null; dragEnd(); });

window.addEventListener("resize", () => setSheet(sheetState));
MOBILE.addEventListener("change", () => setSheet(sheetState));
COMPACT.addEventListener("change", () => { if (!COMPACT.matches) setControlsExpanded(false); });

fetch("data/prices.json", { cache: "no-cache" })
  .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
  .then((json) => {
    data = json;
    $("asof").textContent = `Prices as of ${longDate(data.dataDate)} · ${data.stations.length.toLocaleString("en-GB")} stations`;
    renderPicker();
    renderLegend();
    if (map.isStyleLoaded()) addLayers();
    updateCheapestStar();
  })
  .catch((err) => { $("asof").textContent = `Couldn't count the kidneys (${err.message}). Try reloading.`; });
