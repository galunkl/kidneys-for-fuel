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
const LAT = 0, LON = 1, NAME = 2, BRAND = 3, TOWN = 4, POSTCODE = 5, MOTORWAY = 6, PRICES = 7;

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

function hexPolygon(q, r, size) {
  const cx = size * Math.sqrt(3) * (q + r / 2);
  const cy = size * 1.5 * r;
  const ring = [];
  for (let i = 0; i <= 6; i++) {
    const a = (Math.PI / 180) * (60 * (i % 6) - 30);
    ring.push(fromMerc(cx + size * Math.cos(a), cy + size * Math.sin(a)));
  }
  return [ring];
}

function buildHexes(size) {
  const fi = PRICES + data.fuelOrder.indexOf(fuel);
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
  const features = [];
  for (const b of bins.values()) {
    const avg = b.sum / b.n;
    features.push({
      type: "Feature",
      geometry: { type: "Polygon", coordinates: hexPolygon(b.q, b.r, size) },
      properties: { tier: tierOf(avg) },
    });
  }
  return { type: "FeatureCollection", features };
}

function stationsGeoJSON() {
  const fi = PRICES + data.fuelOrder.indexOf(fuel);
  return {
    type: "FeatureCollection",
    features: data.stations.map((s, i) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [s[LON], s[LAT]] },
      properties: { i, tier: s[fi] == null ? -1 : tierOf(s[fi]) },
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
  const tank = (round1(head.avg) * TANK_LITRES) / 100;
  const savings = cheapest ? ((round1(head.avg) - cheapest[2]) * TANK_LITRES) / 100 : 0;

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
    <p class="footer">Motorway services not included (they'd want a lung too).<br>
      Prices as of ${longDate(data.dataDate)}. No refunds. Organs are non-returnable.</p>
    <div class="barcode" aria-hidden="true"></div>`;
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
    `<li><span class="sw" style="background:${TIER_COLOURS[t]}"></span><span>${l}</span><span class="range">${ranges[t]}</span></li>`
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
  fuel = f;
  renderPicker();
  renderLegend();
  refreshLayers(true);
  if (popup) popup.remove();
  if (lastPoint && !$("panel").hidden) showArea(lastPoint);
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
const geolocate = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: false }, fitBoundsOptions: { maxZoom: 11 } });
map.addControl(geolocate, "bottom-right");
geolocate.on("geolocate", (e) => data && showArea({ lat: e.coords.latitude, lng: e.coords.longitude }));

function refreshLayers(force) {
  if (!data || !map.getSource("hexes")) return;
  const { z, size } = hexSizeFor(map.getZoom());
  if (force || z !== binZoom) {
    binZoom = z;
    map.getSource("hexes").setData(buildHexes(size));
  }
  if (force) map.getSource("stations").setData(stationsGeoJSON());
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
  map.addLayer({
    id: "station-dots", type: "circle", source: "stations", minzoom: 10,
    paint: {
      "circle-color": colour,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 4, 14, 8],
      "circle-stroke-color": "#2b1d1f",
      "circle-stroke-width": 1.5,
    },
  });
  refreshLayers(true);
  if (lastPoint) showArea(lastPoint);
}

map.on("load", () => data && addLayers());
map.on("zoomend", () => refreshLayers(false));

map.on("click", (e) => {
  if (!data) return;
  if (popup) popup.remove();
  const layers = map.getLayer("station-dots") ? ["station-dots"] : [];
  const hit = map.queryRenderedFeatures(e.point, { layers })[0];
  if (hit) showStationPopup(data.stations[hit.properties.i]);
  showArea(e.lngLat);
});
map.on("mouseenter", "station-dots", () => (map.getCanvas().style.cursor = "pointer"));
map.on("mouseleave", "station-dots", () => (map.getCanvas().style.cursor = ""));

function showStationPopup(s) {
  const lines = data.fuelOrder
    .map((f, i) => [f, s[PRICES + i]])
    .filter(([f, p]) => p != null && data.fuels[f])
    .map(([f, p]) => `<div class="pop-row"><span>${FUEL_LABELS[f]} <b>${fmtP(p)}</b></span>${chip(tierOf(p, f))}</div>`)
    .join("");
  popup = new maplibregl.Popup({ closeButton: false, maxWidth: "270px", offset: 10 })
    .setLngLat([s[LON], s[LAT]])
    .setHTML(`<div class="pop-title">${escapeHtml(title(s[NAME]))}</div>
      <div class="pop-sub">${escapeHtml(s[POSTCODE])}${s[MOTORWAY] ? " · motorway services, not in the averages" : ""}</div>${lines}`)
    .addTo(map);
}

$("panel-close").onclick = () => { $("panel").hidden = true; setPickArea(null); };
$("about-link").onclick = (e) => { e.preventDefault(); $("about").showModal(); };

fetch("data/prices.json", { cache: "no-cache" })
  .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
  .then((json) => {
    data = json;
    $("asof").textContent = `Prices as of ${longDate(data.dataDate)} · ${data.stations.length.toLocaleString("en-GB")} stations`;
    renderPicker();
    renderLegend();
    if (map.isStyleLoaded()) addLayers();
  })
  .catch((err) => { $("asof").textContent = `Couldn't count the kidneys (${err.message}). Try reloading.`; });
