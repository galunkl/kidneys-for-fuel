"use strict";

const STYLE_URL = "https://tiles.openfreemap.org/styles/positron";
const UK_BOUNDS = [[-8.2, 49.9], [1.8, 58.7]];
const TANK_LITRES = 55;
const TIER_COLOURS = ["#1a9641", "#a6d96a", "#fdae61", "#d7191c"];
const TIER_LABELS = [
  "No kidneys",
  "One kidney",
  "Both kidneys",
  "Both kidneys and your firstborn",
];
const TIER_DETAIL = [
  "Among the cheapest 25% in the UK. Your organs are safe.",
  "Cheaper than half the UK, dearer than the cheapest quarter.",
  "Dearer than half the UK. Hope you weren't using those.",
  "Among the dearest 25% in the UK. Start drafting the adoption papers.",
];
const FUEL_LABELS = {
  E10: "Unleaded",
  E5: "Super unleaded",
  B7_STANDARD: "Diesel",
  B7_PREMIUM: "Premium diesel",
  B10: "Diesel (B10)",
  HVO: "HVO",
};
// Stations columns before the prices (see scripts/build-data.mjs).
const LAT = 0, LON = 1, NAME = 2, BRAND = 3, TOWN = 4, POSTCODE = 5, MOTORWAY = 6, PRICES = 7;

const KIDNEY =
  '<svg viewBox="0 0 26 32" aria-hidden="true"><path fill="#b8323f" d="M15 1c6 0 10 6 10 15s-4 15-10 15c-4 0-6-2-6-5 0-3 3-5 3-10S8 10 8 7s3-6 7-6z"/>' +
  '<path fill="#7a1f2b" d="M9 16c-3 0-6 0-8 2l1.5 1.5C4 18.4 6.5 18 9 18z"/></svg>';
const BABY = '<span role="img" aria-label="firstborn">👶</span>';

let data;
let fuel = "E10";
let lastPoint = null;
let binZoom = null;

const $ = (id) => document.getElementById(id);
const fmtP = (p) => `${p.toFixed(1)}p`;
const fmtGBP = (n) => `£${n.toFixed(2)}`;

function tierOf(price, f = fuel) {
  const [q1, q2, q3] = data.fuels[f].quartiles;
  return price <= q1 ? 0 : price <= q2 ? 1 : price <= q3 ? 2 : 3;
}

function icons(tier, small) {
  if (tier === 0) return small ? '<span class="none">none</span>' : '<span role="img" aria-label="none">🎉</span>';
  return KIDNEY.repeat(tier === 1 ? 1 : 2) + (tier === 3 ? BABY : "");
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
      properties: { avg: +avg.toFixed(1), n: b.n, tier: tierOf(avg) },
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
      id: i,
      geometry: { type: "Point", coordinates: [s[LON], s[LAT]] },
      properties: { i, tier: s[fi] == null ? -1 : tierOf(s[fi]) },
    })),
  };
}

// ---------- area summary ----------
function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad, dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

function nearby(lat, lon) {
  const withDist = [];
  for (const s of data.stations) {
    if (Math.abs(s[LAT] - lat) > 0.3 || Math.abs(s[LON] - lon) > 0.5) continue;
    withDist.push([haversineKm(lat, lon, s[LAT], s[LON]), s]);
  }
  for (const km of [5, 10, 25]) {
    const hits = withDist.filter(([d, s]) => d <= km && !s[MOTORWAY]);
    if (hits.length >= 3 || km === 25) {
      hits.sort((a, b) => a[0] - b[0]);
      return { km, hits };
    }
  }
}

function showArea(lngLat) {
  lastPoint = lngLat;
  const { lat, lng } = lngLat;
  const { km, hits } = nearby(lat, lng);
  const body = $("panel-body");
  $("panel").hidden = false;

  if (!hits.length) {
    body.innerHTML = `<h2>Nothing for miles</h2>
      <p class="where">No filling stations within ${km} km of here. Try somewhere with roads.</p>`;
    return;
  }

  const town = hits[0][1][TOWN] || "here";
  const rows = [];
  let selected = null;
  for (const f of data.fuelOrder) {
    if (!data.fuels[f]) continue;
    const fi = PRICES + data.fuelOrder.indexOf(f);
    const prices = hits.map(([, s]) => s[fi]).filter((p) => p != null);
    if (!prices.length) continue;
    const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
    const row = { f, avg, min: Math.min(...prices), max: Math.max(...prices), n: prices.length, tier: tierOf(avg, f) };
    rows.push(row);
    if (f === fuel) selected = row;
  }
  const headline = selected || rows[0];

  const cheapest = hits
    .map(([d, s]) => [d, s, s[PRICES + data.fuelOrder.indexOf(headline.f)]])
    .filter(([, , p]) => p != null)
    .sort((a, b) => a[2] - b[2] || a[0] - b[0])[0];

  const national = data.fuels[headline.f];
  const diff = headline.avg - national.avg;
  const diffText = Math.abs(diff) < 0.05 ? "exactly the UK average"
    : `${Math.abs(diff).toFixed(1)}p ${diff > 0 ? "above" : "below"} the UK average`;

  body.innerHTML = `
    <h2>Near ${escapeHtml(title(town))}</h2>
    <p class="where">${hits.length} station${hits.length > 1 ? "s" : ""} within ${km} km</p>
    <div class="verdict tier-${headline.tier}">
      <div class="icons">${icons(headline.tier)}</div>
      <div>
        <div class="label">${TIER_LABELS[headline.tier]}</div>
        <div class="detail">${FUEL_LABELS[headline.f]} averages <b>${fmtP(headline.avg)}</b> a litre, ${diffText}.
        A ${TANK_LITRES}-litre tank: <b>${fmtGBP((headline.avg * TANK_LITRES) / 100)}</b>.</div>
        <div class="detail">${TIER_DETAIL[headline.tier]}</div>
      </div>
    </div>
    <table>
      <thead><tr><th>Fuel</th><th class="num">Average</th><th>Kidneys</th></tr></thead>
      <tbody>
        ${rows.map((r) => `
          <tr class="${r.f === headline.f ? "selected" : ""}">
            <td>${FUEL_LABELS[r.f]}<span class="range">${r.n} station${r.n > 1 ? "s" : ""}</span></td>
            <td class="num">${fmtP(r.avg)}<span class="range">${r.min === r.max ? "" : `${fmtP(r.min)} – ${fmtP(r.max)}`}</span></td>
            <td><span class="chip" title="${TIER_LABELS[r.tier]}">${icons(r.tier, true)}</span></td>
          </tr>`).join("")}
      </tbody>
    </table>
    ${cheapest ? `<div class="cheapest">Cheapest ${FUEL_LABELS[headline.f].toLowerCase()} nearby: <b>${fmtP(cheapest[2])}</b> at
      ${escapeHtml(title(cheapest[1][NAME]))}, ${escapeHtml(cheapest[1][POSTCODE])} (${cheapest[0].toFixed(1)} km away).</div>` : ""}
    <p class="note">Motorway services left out. Kidney counts compare the area average with every station in the UK.</p>`;
}

function title(s) {
  // Some station names arrive in capitals: make them readable.
  return s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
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

function renderLegend() {
  const [q1, q2, q3] = data.fuels[fuel].quartiles;
  const ranges = [`up to ${fmtP(q1)}`, `${fmtP(q1 + 0.1)} – ${fmtP(q2)}`, `${fmtP(q2 + 0.1)} – ${fmtP(q3)}`, `over ${fmtP(q3)}`];
  $("legend").innerHTML = TIER_LABELS.map((l, t) =>
    `<li><span class="sw" style="background:${TIER_COLOURS[t]}"></span><span>${l}</span><span class="range">${ranges[t]}</span></li>`
  ).join("");
}

function setFuel(f) {
  fuel = f;
  renderPicker();
  renderLegend();
  refreshLayers(true);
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
geolocate.on("geolocate", (e) => showArea({ lat: e.coords.latitude, lng: e.coords.longitude }));

function refreshLayers(force) {
  if (!data || !map.getSource("hexes")) return;
  const { z, size } = hexSizeFor(map.getZoom());
  if (force || z !== binZoom) {
    binZoom = z;
    map.getSource("hexes").setData(buildHexes(size));
  }
  if (force) map.getSource("stations").setData(stationsGeoJSON());
}

function firstSymbolLayer() {
  return map.getStyle().layers.find((l) => l.type === "symbol")?.id;
}

function addLayers() {
  if (map.getSource("hexes")) return;
  const colour = ["match", ["get", "tier"], 0, TIER_COLOURS[0], 1, TIER_COLOURS[1], 2, TIER_COLOURS[2], 3, TIER_COLOURS[3], "#bbbbbb"];
  const below = firstSymbolLayer();
  map.addSource("hexes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addSource("stations", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "hex-fill", type: "fill", source: "hexes",
    paint: {
      "fill-color": colour,
      "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.72, 10, 0.5, 13, 0.25],
    },
  }, below);
  map.addLayer({
    id: "hex-line", type: "line", source: "hexes",
    paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.3, 10, 1], "line-opacity": 0.7 },
  }, below);
  map.addLayer({
    id: "station-dots", type: "circle", source: "stations", minzoom: 10,
    paint: {
      "circle-color": colour,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3.5, 14, 7],
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.5,
    },
  });
  refreshLayers(true);
}

map.on("load", () => data && addLayers());
map.on("zoomend", () => refreshLayers(false));

map.on("click", (e) => {
  const hit = map.queryRenderedFeatures(e.point, { layers: map.getLayer("station-dots") ? ["station-dots"] : [] })[0];
  if (hit) showStationPopup(data.stations[hit.properties.i]);
  showArea(e.lngLat);
});
map.on("mouseenter", "station-dots", () => (map.getCanvas().style.cursor = "pointer"));
map.on("mouseleave", "station-dots", () => (map.getCanvas().style.cursor = ""));

function showStationPopup(s) {
  const lines = data.fuelOrder
    .map((f, i) => [f, s[PRICES + i]])
    .filter(([f, p]) => p != null && data.fuels[f])
    .map(([f, p]) => `<div>${FUEL_LABELS[f]}: <b>${fmtP(p)}</b> ${icons(tierOf(p, f), true).replace(/<svg/g, '<svg width="10" height="12"')}</div>`)
    .join("");
  new maplibregl.Popup({ closeButton: false, maxWidth: "260px" })
    .setLngLat([s[LON], s[LAT]])
    .setHTML(`<b>${escapeHtml(title(s[NAME]))}</b><br><small>${escapeHtml(s[POSTCODE])}${s[MOTORWAY] ? " · motorway services" : ""}</small>${lines}`)
    .addTo(map);
}

$("panel-close").onclick = () => { $("panel").hidden = true; };
$("about-link").onclick = (e) => { e.preventDefault(); $("about").showModal(); };

fetch("data/prices.json", { cache: "no-cache" })
  .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
  .then((json) => {
    data = json;
    const d = new Date(`${data.dataDate}T12:00:00Z`);
    $("asof").textContent = `Prices as of ${d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} · ${data.stations.length.toLocaleString("en-GB")} stations`;
    renderPicker();
    renderLegend();
    if (map.loaded() || map.isStyleLoaded()) addLayers();
  })
  .catch((err) => { $("asof").textContent = `Couldn't load prices (${err.message}).`; });
