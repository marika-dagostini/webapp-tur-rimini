/* Torbidità (TUR) lungo la costa riminese - web app statica (Leaflet + Chart.js)
   Dati generati da python/03_build_data.py: vedi le codifiche descritte lì. */
(() => {
"use strict";

const NA = 65535;
const MONTHS = { 6: "Giugno", 7: "Luglio", 8: "Agosto", 9: "Settembre" };
const MON3 = { 6: "Giu", 7: "Lug", 8: "Ago", 9: "Set" };
// fasce di torbidità: colori presi dalla palette mako ai valori 2, 10, 35, 100 FNU (scala log 1-100)
const CLASS_COL = ["#80d6b2", "#357ba2", "#3f3b75", "#0b0405"];
const CLASS_LAB = ["< 4 FNU", "4–25 FNU", "25–50 FNU", "≥ 50 FNU"];
const RAMPS = {
  // mako invertita (viridisLite::mako(direction = -1)): verde menta chiaro -> nero
  tur:  ["#def5e5", "#a0dfb9", "#60ceac", "#3db4ad", "#3497a9", "#357ba2", "#395d9c", "#40498e", "#3e356b", "#2b1f42", "#0b0405"],
  miss: ["#f4f1f9", "#cdc4e4", "#a08fcc", "#7357b0", "#47237c"],
  cls:  ["#eef6f8", "#b6dae4", "#6cb0c8", "#2b7ea2", "#0b4a6b"],
  n:    ["#f1f7ec", "#c4e0b0", "#86c07a", "#3f9248", "#145a2a"],
  dist: ["#0b4a6b", "#2b7ea2", "#6cb0c8", "#b6dae4", "#eef6f8"],
};
// k = posizione nel file stats; kind = codifica; ramp; log = scala logaritmica; fixed = scala fissa
const LAYERS = {
  mean:   { k: 0, kind: "tur", ramp: "tur", log: true, fixed: [1, 100], label: "Media TUR", unit: "FNU" },
  median: { k: 1, kind: "tur", ramp: "tur", log: true, fixed: [1, 100], label: "Mediana TUR", unit: "FNU" },
  sd:     { k: 2, kind: "tur", ramp: "tur", log: true, fixed: [0.2, 100], label: "Dev. standard TUR", unit: "FNU" },
  n:      { k: 3, kind: "int", ramp: "n", log: false, label: "N. osservazioni", unit: "" },
  missing:{ k: 4, kind: "pct", ramp: "miss", log: false, fixed: [0, 100], label: "Dati mancanti", unit: "%" },
  lt4:    { k: 5, kind: "pct", ramp: "cls", log: false, fixed: [0, 100], label: "Giorni < 4 FNU", unit: "%" },
  c4_25:  { k: 6, kind: "pct", ramp: "cls", log: false, fixed: [0, 100], label: "Giorni 4–25 FNU", unit: "%" },
  c25_50: { k: 7, kind: "pct", ramp: "cls", log: false, fixed: [0, 100], label: "Giorni 25–50 FNU", unit: "%" },
  ge50:   { k: 8, kind: "pct", ramp: "cls", log: false, fixed: [0, 100], label: "Giorni ≥ 50 FNU", unit: "%" },
  dist:   { k: -1, kind: "dist", ramp: "dist", log: false, fixed: [0, 3000], label: "Distanza dalla costa", unit: "m" },
};

const $ = (id) => document.getElementById(id);
const dec = {
  tur: (c) => (c === NA ? NaN : Math.exp(c / 3000 - 6)),
  pct: (c) => (c === NA ? NaN : c / 100),
  int: (c) => (c === NA ? NaN : c),
};
const fmt = (v, d) => {
  if (!Number.isFinite(v)) return "–";
  if (d !== undefined) return v.toLocaleString("it-IT", { maximumFractionDigits: d, minimumFractionDigits: d });
  const a = Math.abs(v);
  const dig = a >= 100 ? 0 : a >= 10 ? 1 : 2;
  return v.toLocaleString("it-IT", { maximumFractionDigits: dig, minimumFractionDigits: dig });
};
const fmtVal = (v, L) => {
  if (!Number.isFinite(v)) return "n.d.";
  if (L.kind === "pct") return fmt(v, 1) + " %";
  if (L.kind === "int") return fmt(v, 0);
  if (L.kind === "dist") return fmt(v, 0) + " m";
  return fmt(v) + " FNU";
};
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

function rampFn(stops) {
  const rgb = stops.map(hex2rgb);
  return (t) => {
    t = Math.min(1, Math.max(0, t)) * (rgb.length - 1);
    const i = Math.min(rgb.length - 2, Math.floor(t)), f = t - i;
    return rgb[i].map((c, j) => Math.round(c + (rgb[i + 1][j] - c) * f));
  };
}
const quantile = (sorted, q) => {
  if (!sorted.length) return NaN;
  const p = (sorted.length - 1) * q, i = Math.floor(p), f = p - i;
  return i + 1 < sorted.length ? sorted[i] * (1 - f) + sorted[i + 1] * f : sorted[i];
};
function median(arr) { const s = arr.filter(Number.isFinite).sort((a, b) => a - b); return quantile(s, 0.5); }

// ------------------------------------------------------------------ stato
const S = { stat: "median", y: "all", m: "all", w: "all", fixed: false, maxDist: 3000, op: 0.9, base: "light",
            px: null, tsYear: "all", log: true, tsFixed: false };
let META, N, G, gridIdx, stTimes = {}, blockCache = {}, statsCache = {};
let map, overlay, canvas, ctx2d, comuniLayer, selRect, baseLayer;
let curVals = null, curRange = [0, 1], tsChart = null, charts = {};

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("s") && LAYERS[h.get("s")]) S.stat = h.get("s");
  if (h.get("y")) S.y = h.get("y");
  if (h.get("m")) S.m = h.get("m");
  if (h.get("w")) S.w = h.get("w");
  if (h.get("d")) S.maxDist = +h.get("d") || 3000;
  if (h.get("f")) S.fixed = h.get("f") === "1";
  if (h.get("p")) S.px = +h.get("p");
}
function writeHash() {
  const h = new URLSearchParams({ s: S.stat, y: S.y, m: S.m });
  if (S.w !== "all") h.set("w", S.w);
  if (S.maxDist < 3000) h.set("d", S.maxDist);
  if (S.fixed) h.set("f", "1");
  if (S.px !== null) h.set("p", S.px);
  history.replaceState(null, "", "#" + h.toString());
}

// ------------------------------------------------------------------ dati
// Dati: fetch() da server; da file:// (doppio clic) il browser blocca fetch, quindi
// si caricano le copie data_js/*.js (generate da python/04_local_js.py) con <script>.
const LOCAL = location.protocol === "file:" || /[?&]local\b/.test(location.search); // ?local per provarlo da server
const localWait = {};
window.TURDATA = (path, payload) => { const w = localWait[path]; if (w) { delete localWait[path]; w(payload); } };
function loadLocal(path) {
  return new Promise((resolve, reject) => {
    localWait[path] = resolve;
    const s = document.createElement("script");
    s.src = `data_js/${path}.js`;
    s.onload = () => s.remove();
    s.onerror = () => { delete localWait[path]; s.remove(); reject(new Error(path)); };
    document.head.appendChild(s);
  });
}
function loadJson(path) {
  return LOCAL ? loadLocal(path) : fetch(`data/${path}`).then((r) => { if (!r.ok) throw new Error(path); return r.json(); });
}
function loadBin(path) {
  if (!LOCAL) return fetch(`data/${path}`).then((r) => { if (!r.ok) throw new Error(path); return r.arrayBuffer(); }).then((b) => new Uint16Array(b));
  return loadLocal(path).then((b64) => {
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Uint16Array(u8.buffer);
  });
}
async function loadStats(y, m, w = "all") {
  const key = w === "all" ? `${y}_${m}` : `${y}_w${String(w).padStart(2, "0")}`;
  if (!statsCache[key]) {
    statsCache[key] = loadBin(`stats/${key}.bin`);
  }
  return statsCache[key];
}
async function loadBlock(b) {
  if (!blockCache[b.id]) {
    blockCache[b.id] = loadBin(`series/b${b.id}.bin`);
  }
  return blockCache[b.id];
}
function blockOf(i) { return META.blocks.find((b) => i >= b.start && i < b.start + b.n); }
async function pixelSeries(i) {
  const b = blockOf(i), arr = await loadBlock(b), T = META.dates.length, off = (i - b.start) * T;
  const v = new Float64Array(T);
  for (let t = 0; t < T; t++) { const c = arr[off + t]; v[t] = c === 0 ? NaN : Math.exp(c / 3000 - 6); }
  return v;
}
function periodInfo(y, m, w = "all") {
  return META.periods.find((p) => p.y === String(y) && p.m === String(m) && p.w === String(w));
}
const curPeriod = () => (S.w !== "all" ? periodInfo(S.y, "all", S.w) : periodInfo(S.y, S.m));
const dmy = (s) => { const [, m, d] = s.split("-"); return `${+d} ${MON3[+m] ? MON3[+m].toLowerCase() : m}`; };

// ------------------------------------------------------------------ mappa
function initMap() {
  map = L.map("map", { zoomControl: true, attributionControl: true })
    .setView([44.06, 12.6], 11);
  setBase();
  const g = G;
  const bounds = [[g.lat0 - g.dlat / 2, g.lon0 - g.dlon / 2],
                  [g.lat0 + (g.nrow - 0.5) * g.dlat, g.lon0 + (g.ncol - 0.5) * g.dlon]];
  canvas = document.createElement("canvas");
  canvas.width = g.ncol; canvas.height = g.nrow;
  ctx2d = canvas.getContext("2d");
  overlay = L.imageOverlay(canvas.toDataURL(), bounds, { opacity: S.op, interactive: false }).addTo(map);
  map.fitBounds(bounds, { paddingTopLeft: [60, 70], paddingBottomRight: [330, 10] });
  L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);
  window.TURAPP = { map, pixelAt: (ll) => pixelAt(ll) };   // utile per il debug dalla console

  map.on("mousemove", (e) => {
    const i = pixelAt(e.latlng);
    const tip = $("tip");
    if (i < 0 || META.pixels.dist[i] > S.maxDist) { tip.classList.add("hidden"); map.getContainer().style.cursor = ""; return; }
    map.getContainer().style.cursor = "pointer";
    const L_ = LAYERS[S.stat];
    tip.innerHTML = `<b>${fmtVal(curVals[i], L_)}</b> · ${L_.label}<br>${META.comuni[META.pixels.comune[i]]} · ${fmt(META.pixels.dist[i], 0)} m dalla costa`;
    tip.style.left = e.containerPoint.x + "px"; tip.style.top = e.containerPoint.y + "px";
    tip.classList.remove("hidden");
  });
  map.on("mouseout", () => $("tip").classList.add("hidden"));
  map.on("click", (e) => {
    const i = pixelAt(e.latlng);
    if (i >= 0 && META.pixels.dist[i] <= S.maxDist) selectPixel(i);
  });
}
function setBase() {
  if (baseLayer) map.removeLayer(baseLayer);
  const B = {
    light: ["https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
            "© Esri, HERE, Garmin, © OpenStreetMap contributors"],
    osm: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png",
          '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'],
    sat: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          "Immagini © Esri, Maxar, Earthstar Geographics"],
  }[S.base];
  baseLayer = L.tileLayer(B[0], { attribution: B[1] + " · Dati: Copernicus Marine Service", maxZoom: 19, maxNativeZoom: S.base === "light" ? 16 : 18 }).addTo(map);
  baseLayer.bringToBack();
}
function pixelAt(ll) {
  const c = Math.round((ll.lng - G.lon0) / G.dlon), r = Math.round((ll.lat - G.lat0) / G.dlat);
  if (c < 0 || r < 0 || c >= G.ncol || r >= G.nrow) return -1;
  return gridIdx[r * G.ncol + c];
}
function pixelBounds(i) {
  const lon = G.lon0 + (META.pixels.col[i] - G.col0) * G.dlon, lat = G.lat0 + (META.pixels.row[i] - G.row0) * G.dlat;
  return [[lat - G.dlat / 2, lon - G.dlon / 2], [lat + G.dlat / 2, lon + G.dlon / 2]];
}

// ------------------------------------------------------------------ livello corrente
async function computeLayer() {
  const L_ = LAYERS[S.stat];
  const v = new Float64Array(N);
  if (L_.kind === "dist") {
    for (let i = 0; i < N; i++) v[i] = META.pixels.dist[i];
  } else {
    const arr = await loadStats(S.y, S.m, S.w), off = L_.k * N, f = dec[L_.kind];
    for (let i = 0; i < N; i++) v[i] = f(arr[off + i]);
  }
  return v;
}
function scaleRange(v) {
  const L_ = LAYERS[S.stat];
  if (L_.kind === "int") {
    const p = curPeriod();
    return [0, p ? p.n_dates : 1];
  }
  if (L_.kind === "pct" || L_.kind === "dist" || S.fixed) return L_.fixed;
  const s = [];
  for (let i = 0; i < N; i++) if (Number.isFinite(v[i]) && v[i] > 0 && META.pixels.dist[i] <= S.maxDist) s.push(v[i]);
  s.sort((a, b) => a - b);
  let lo = quantile(s, 0.02), hi = quantile(s, 0.98);
  if (!(hi > lo)) { lo = lo * 0.9 || 0.1; hi = lo * 2; }
  return [lo, hi];
}
function toT(x, L_, rng) {
  if (L_.log) return (Math.log(x) - Math.log(rng[0])) / (Math.log(rng[1]) - Math.log(rng[0]));
  return (x - rng[0]) / (rng[1] - rng[0]);
}
async function refresh() {
  $("loading").classList.remove("hidden");
  try {
    curVals = await computeLayer();
  } catch (err) {
    $("loading").textContent = "Errore nel caricamento dei dati: " + err.message;
    return;
  }
  curRange = scaleRange(curVals);
  draw();
  drawLegend();
  updatePeriodNote();
  writeHash();
  if (!$("charts").classList.contains("hidden")) drawProfile();
  if (S.px !== null) { renderTsTable(); if (tsChart) tsChart.update("none"); }
  $("loading").classList.add("hidden");
}
function draw() {
  const L_ = LAYERS[S.stat], ramp = rampFn(RAMPS[L_.ramp]);
  const img = ctx2d.createImageData(G.ncol, G.nrow), d = img.data;
  for (let i = 0; i < N; i++) {
    if (META.pixels.dist[i] > S.maxDist) continue;
    const c = META.pixels.col[i] - G.col0, r = G.nrow - 1 - (META.pixels.row[i] - G.row0);
    const o = (r * G.ncol + c) * 4, x = curVals[i];
    if (Number.isFinite(x) && !(L_.log && x <= 0)) {
      const rgb = ramp(toT(x, L_, curRange));
      d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255;
    } else {
      d[o] = 170; d[o + 1] = 170; d[o + 2] = 170; d[o + 3] = 110;
    }
  }
  ctx2d.putImageData(img, 0, 0);
  overlay.setUrl(canvas.toDataURL());
}
function drawLegend() {
  const L_ = LAYERS[S.stat], st = RAMPS[L_.ramp], rng = curRange;
  const ticks = [];
  if (L_.log) {
    // tacche "tonde" (1, 4, 10, 25, 50, 100 ...) dentro l'intervallo; estremi se ne restano poche
    const nice = [0.1, 0.2, 0.5, 1, 4, 10, 25, 50, 100, 250, 500, 1000];
    const tOf = (v) => (Math.log(v) - Math.log(rng[0])) / (Math.log(rng[1]) - Math.log(rng[0]));
    let tv = nice.filter((v) => v >= rng[0] * 0.999 && v <= rng[1] * 1.001);
    if (tv.length > 7) tv = tv.filter((v) => [0.1, 1, 4, 10, 25, 50, 100, 1000].includes(v));
    if (tv.length < 3) {
      tv = [rng[0], ...tv.filter((v) => tOf(v) > 0.12 && tOf(v) < 0.88), rng[1]];
    }
    tv.forEach((v) => {
      const t = Math.min(1, Math.max(0, tOf(v)));
      const cls = t < 0.02 ? "first" : t > 0.98 ? "last" : "";
      const lab = nice.includes(v) ? fmt(v, v < 1 ? 1 : 0) : fmt(v);
      ticks.push(`<span class="${cls}" style="left:${t * 100}%">${lab}</span>`);
    });
  } else {
    const nt = 5;
    for (let k = 0; k < nt; k++) {
      const t = k / (nt - 1), val = rng[0] + t * (rng[1] - rng[0]);
      ticks.push(`<span class="${k === 0 ? "first" : k === nt - 1 ? "last" : ""}" style="left:${t * 100}%">${fmt(val, 0)}</span>`);
    }
  }
  const fin = [];
  for (let i = 0; i < N; i++) if (Number.isFinite(curVals[i]) && META.pixels.dist[i] <= S.maxDist) fin.push(curVals[i]);
  fin.sort((a, b) => a - b);
  const p = curPeriod();
  const per = L_.kind === "dist" ? "" : ` · ${periodLabel(S.y, S.m, S.w)}`;
  const scaleNote = L_.log ? "scala logaritmica" : "scala lineare";
  const autoNote = L_.kind === "tur" && !S.fixed ? ", estremi = 2°–98° percentile" : "";
  $("legend").innerHTML = `
    <div class="lg-title">${L_.label}${L_.unit ? " (" + L_.unit + ")" : ""}<span class="muted">${per}</span></div>
    <div class="lg-bar" style="background:linear-gradient(90deg,${st.join(",")})"></div>
    <div class="lg-ticks">${ticks.join("")}</div>
    <div class="lg-stats">${scaleNote}${autoNote}. Pixel mostrati: ${fin.length.toLocaleString("it-IT")}${
      L_.kind !== "dist" ? ` · mediana tra i pixel ${fmtVal(quantile(fin, 0.5), L_)}` : ""}${
      p && L_.kind !== "dist" ? ` · ${p.n_dates} date nel periodo` : ""}</div>
    <div class="lg-na"><i></i> nessuna osservazione nel periodo</div>`;
  $("fixed-wrap").classList.toggle("hidden", L_.kind !== "tur");
}
function periodLabel(y, m, w = "all") {
  if (w !== "all") { const p = periodInfo(y, "all", w); return `settimana ${w}, ${dmy(p.start)}–${dmy(p.end)} ${y}`; }
  const ys = y === "all" ? `${META.years[0]}–${META.years[META.years.length - 1]}` : y;
  return m === "all" ? `giu–set ${ys}` : `${MONTHS[m].toLowerCase()} ${ys}`;
}
function updatePeriodNote() {
  const p = curPeriod();
  const ds = p ? META.dates.filter((d) => inPeriod(d, S.y, S.m, S.w)) : [];
  $("period-note").textContent = !p ? "Nessuna data in questo periodo." :
    S.w !== "all" ? `${p.n_dates} date con dati: ${ds.map(dmy).join(", ")}.` : `${p.n_dates} date con dati nel file per questo periodo.`;
}

// ------------------------------------------------------------------ controlli
function initControls() {
  const sy = $("sel-year"), sm = $("sel-month"), sw = $("sel-week");
  sy.innerHTML = `<option value="all">Tutti</option>` + META.years.map((y) => `<option>${y}</option>`).join("");
  sm.innerHTML = `<option value="all">Tutti</option>` + META.months.map((m) => `<option value="${m}">${MONTHS[m]}</option>`).join("");
  const fixMonthAvail = () => {
    [...sm.options].forEach((o) => { o.disabled = !periodInfo(sy.value, o.value); });
    if (!periodInfo(sy.value, sm.value)) { sm.value = "all"; S.m = "all"; }
    // settimane dell'anno scelto (filtrate sul mese, se scelto)
    const wk = META.periods.filter((p) => p.w !== "all" && p.y === sy.value &&
      (sm.value === "all" || +p.start.slice(5, 7) === +sm.value || +p.end.slice(5, 7) === +sm.value));
    sw.innerHTML = `<option value="all">${sy.value === "all" ? "—" : "Tutte"}</option>` + wk.map((p) =>
      `<option value="${p.w}">Sett. ${p.w} · ${dmy(p.start)}–${dmy(p.end)} (${p.n_dates} ${p.n_dates === 1 ? "data" : "date"})</option>`).join("");
    sw.disabled = sy.value === "all";
    if (!wk.some((p) => p.w === S.w)) S.w = "all";
    sw.value = S.w;
  };
  if (S.w !== "all") S.m = "all";
  $("sel-stat").value = S.stat; sy.value = S.y; sm.value = S.m;
  if (!periodInfo(S.y, S.m)) { S.y = "all"; S.m = "all"; S.w = "all"; sy.value = "all"; sm.value = "all"; }
  fixMonthAvail();
  $("chk-fixed").checked = S.fixed;
  $("rng-dist").value = S.maxDist; $("rng-dist-lab").textContent = `≤ ${S.maxDist} m`;

  $("sel-stat").onchange = (e) => { S.stat = e.target.value; refresh(); };
  sy.onchange = (e) => { S.y = e.target.value; S.w = "all"; fixMonthAvail(); refresh(); };
  sm.onchange = (e) => { S.m = e.target.value; S.w = "all"; fixMonthAvail(); refresh(); };
  sw.onchange = (e) => { S.w = e.target.value; refresh(); };
  $("chk-fixed").onchange = (e) => { S.fixed = e.target.checked; refresh(); };
  $("rng-dist").oninput = (e) => { S.maxDist = +e.target.value; $("rng-dist-lab").textContent = `≤ ${S.maxDist} m`; };
  $("rng-dist").onchange = () => refresh();
  $("rng-op").oninput = (e) => { S.op = +e.target.value; overlay.setOpacity(S.op); };
  $("sel-base").onchange = (e) => { S.base = e.target.value; setBase(); };
  $("chk-comuni").onchange = (e) => { if (e.target.checked) comuniLayer.addTo(map); else map.removeLayer(comuniLayer); };
  $("panel-toggle").onclick = () => {
    const p = $("panel"); p.classList.toggle("collapsed");
    $("panel-toggle").textContent = p.classList.contains("collapsed") ? "+" : "−";
  };
  document.querySelectorAll(".sb-btn").forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.panel, el = $(id), open = el.classList.contains("hidden");
      document.querySelectorAll(".drawer").forEach((d) => d.classList.add("hidden"));
      document.querySelectorAll(".sb-btn").forEach((x) => x.classList.remove("active"));
      if (open) { el.classList.remove("hidden"); b.classList.add("active"); if (id === "charts") drawCharts(); }
    };
  });
  document.querySelectorAll(".drawer-close").forEach((b) => {
    b.onclick = () => { b.parentElement.classList.add("hidden"); document.querySelectorAll(".sb-btn").forEach((x) => x.classList.remove("active")); };
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") document.querySelectorAll(".drawer").forEach((d) => d.classList.add("hidden"));
  });
  $("ts-close").onclick = () => {
    $("ts").classList.add("hidden"); S.px = null; if (selRect) map.removeLayer(selRect); writeHash();
  };
  $("chk-log").onchange = (e) => { S.log = e.target.checked; drawTs(); };
  $("chk-tsfixed").onchange = (e) => { S.tsFixed = e.target.checked; drawTs(); };
}

// ------------------------------------------------------------------ serie storica
let tsVals = null;
const bandsPlugin = {
  id: "bands",
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea: a, scales: { y, x } } = chart;
    const edges = [0, 4, 25, 50, Infinity];
    ctx.save();
    for (let k = 0; k < 4; k++) {
      let y0 = y.getPixelForValue(Math.max(edges[k], y.min)), y1 = y.getPixelForValue(Math.min(edges[k + 1], y.max));
      if (edges[k + 1] <= y.min || edges[k] >= y.max) continue;
      y0 = Math.min(a.bottom, y0); y1 = Math.max(a.top, y1);
      ctx.fillStyle = CLASS_COL[k] + "2e";
      ctx.fillRect(a.left, y1, a.right - a.left, y0 - y1);
    }
    // date del periodo selezionato sulla mappa
    const labs = chart.data.labels;
    if (!(S.y === "all" && S.m === "all")) {
      ctx.fillStyle = "rgba(245,180,40,.28)";
      const w = labs.length > 1 ? x.getPixelForValue(1) - x.getPixelForValue(0) : a.right - a.left;
      labs.forEach((l, j) => {
        if (inPeriod(l, S.y, S.m, S.w)) ctx.fillRect(x.getPixelForValue(j) - w / 2, a.top, w, a.bottom - a.top);
      });
    }
    // separatori tra anni
    ctx.strokeStyle = "#999"; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
    ctx.fillStyle = "#5f5f5f"; ctx.font = "11px Segoe UI, sans-serif";
    let prev = null;
    labs.forEach((l, j) => {
      const yy = l.slice(0, 4);
      if (yy !== prev) {
        const px = j === 0 ? a.left : (x.getPixelForValue(j - 1) + x.getPixelForValue(j)) / 2;
        if (j > 0) { ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke(); }
        if (S.tsYear === "all") ctx.fillText(yy, px + 4, a.top + 12);
        prev = yy;
      }
    });
    ctx.restore();
  },
};
async function selectPixel(i) {
  S.px = i;
  if (selRect) map.removeLayer(selRect);
  selRect = L.rectangle(pixelBounds(i), { color: "#111", weight: 2, fill: false, interactive: false }).addTo(map);
  $("ts").classList.remove("hidden");
  const P = META.pixels;
  const lat = G.lat0 + (P.row[i] - G.row0) * G.dlat, lon = G.lon0 + (P.col[i] - G.col0) * G.dlon;
  $("ts-title").textContent = `${META.comuni[P.comune[i]]} · ${fmt(P.dist[i], 0)} m dalla costa`;
  $("ts-sub").textContent = ` pixel ${P.col[i]}/${P.row[i]} · ${lat.toFixed(5)} N, ${lon.toFixed(5)} E`;
  tsVals = await pixelSeries(i);
  const seg = $("ts-years");
  seg.innerHTML = ["all", ...META.years].map((y) => `<button data-y="${y}" class="${String(y) === S.tsYear ? "on" : ""}">${y === "all" ? "Tutti" : y}</button>`).join("");
  seg.querySelectorAll("button").forEach((b) => {
    b.onclick = () => { S.tsYear = b.dataset.y; seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); drawTs(); };
  });
  drawTs();
  renderTsTable();
  writeHash();
}
function drawTs() {
  if (!tsVals) return;
  const idx = [];
  META.dates.forEach((d, t) => { if (S.tsYear === "all" || d.startsWith(S.tsYear)) idx.push(t); });
  const labels = idx.map((t) => META.dates[t]);
  const data = idx.map((t) => (Number.isFinite(tsVals[t]) ? tsVals[t] : null));
  const fin = data.filter((x) => x !== null);
  let ymin = S.log ? Math.max(0.1, Math.min(...fin, 1) * 0.8) : 0;
  let ymax = Math.max(...fin, 5) * (S.log ? 1.4 : 1.08);
  if (S.tsFixed) {
    // stesso asse per tutti i pixel/periodi: range globale dei dati, arrotondato a valori "tondi"
    const [vmin, vmax] = META.value_range || [0.1, 1000];
    const p10 = (v) => 10 ** Math.floor(Math.log10(v));
    ymax = Math.ceil(vmax / p10(vmax)) * p10(vmax);          // es. 2521 -> 3000
    ymin = S.log ? Math.floor(vmin / p10(vmin)) * p10(vmin) : 0; // es. 0.32 -> 0.3
  }
  const cfg = {
    type: "line",
    data: { labels, datasets: [{
      label: "TUR", data, borderColor: "#262626", backgroundColor: "#262626", borderWidth: 1.5,
      pointRadius: S.tsYear === "all" ? 2 : 3, pointHoverRadius: 5, spanGaps: false, tension: 0,
    }] },
    options: {
      animation: false, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: {
          title: (it) => new Date(it[0].label).toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" }),
          label: (it) => (it.raw === null ? "dato mancante" : `TUR ${fmt(it.raw)} FNU · ${CLASS_LAB[clsOf(it.raw)]}`),
        } },
      },
      scales: {
        x: { ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: S.tsYear === "all" ? 14 : 10,
                      callback(v) { const l = this.getLabelForValue(v); return S.tsYear === "all" ? l.slice(5, 7) + "/" + l.slice(2, 4) : l.slice(8, 10) + "/" + l.slice(5, 7); } },
             grid: { display: false } },
        y: { type: S.log ? "logarithmic" : "linear", min: ymin, max: ymax,
             title: { display: true, text: "TUR (FNU)" }, grid: { color: "#eee" },
             ticks: { callback: (v) => ([0.1, 0.2, 0.5, 1, 2, 4, 5, 10, 25, 50, 100, 200, 500, 1000, 3000].includes(+v) || !S.log ? (+v).toLocaleString("it-IT", { maximumFractionDigits: 1 }) : "") } },
      },
    },
    plugins: [bandsPlugin],
  };
  if (tsChart) tsChart.destroy();
  tsChart = new Chart($("ts-canvas"), cfg);
}
function inPeriod(d, y, m, w) {
  if (w !== "all") { const p = periodInfo(y, "all", w); return d >= p.start && d <= p.end; }
  return (y === "all" || d.startsWith(y)) && (m === "all" || +d.slice(5, 7) === +m);
}
const clsOf = (v) => (v < 4 ? 0 : v < 25 ? 1 : v < 50 ? 2 : 3);
function summarize(ts) {
  const v = ts.filter(Number.isFinite), n = v.length;
  if (!n) return { n: 0, miss: 100 };
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : NaN;
  const cl = [0, 0, 0, 0]; v.forEach((x) => cl[clsOf(x)]++);
  return { n, miss: 100 * (1 - n / ts.length), mean, med: median(v), sd, cl: cl.map((c) => (100 * c) / n) };
}
function renderTsTable() {
  if (!tsVals) return;
  const rows = [];
  const add = (lab, sel, cur) => {
    const ts = [];
    META.dates.forEach((d, t) => { if (sel(d)) ts.push(tsVals[t]); });
    if (!ts.length) return;
    const s = summarize(ts);
    const bar = s.n ? `<div class="bar" title="${s.cl.map((c, k) => CLASS_LAB[k] + ": " + fmt(c, 0) + "%").join("\n")}">${
      s.cl.map((c, k) => (c > 0 ? `<span style="width:${c}%;background:${CLASS_COL[k]}"></span>` : "")).join("")}</div>` : "";
    rows.push(`<tr class="${cur ? "cur" : ""}"><td>${lab}</td><td>${fmt(s.miss, 0)}%</td><td>${fmt(s.mean)}</td><td>${fmt(s.med)}</td><td>${fmt(s.sd)}</td><td>${bar}</td></tr>`);
  };
  add("Tutti gli anni", () => true, S.y === "all" && S.m === "all");
  META.years.forEach((y) => add(String(y), (d) => d.startsWith(y), S.y === String(y) && S.m === "all" && S.w === "all"));
  rows.push(`<tr><td colspan="6" style="color:#5f5f5f;padding-top:8px">Per mese (tutti gli anni)</td></tr>`);
  META.months.forEach((m) => add(MONTHS[m], (d) => +d.slice(5, 7) === m, S.y === "all" && S.m === String(m)));
  if (S.w !== "all") {
    const p = curPeriod();
    rows.push(`<tr><td colspan="6" style="color:#5f5f5f;padding-top:8px">Settimana selezionata</td></tr>`);
    add(`Sett. ${S.w} ${S.y}`, (d) => d >= p.start && d <= p.end, true);
  } else if (S.y !== "all" && S.m !== "all") {
    rows.push(`<tr><td colspan="6" style="color:#5f5f5f;padding-top:8px">Periodo selezionato</td></tr>`);
    add(`${MON3[S.m]} ${S.y}`, (d) => d.startsWith(S.y) && +d.slice(5, 7) === +S.m, true);
  }
  $("ts-table").innerHTML = `<table><thead><tr><th>Periodo</th><th title="% di date senza dato">Manc.</th><th>Media</th><th>Mediana</th><th>SD</th><th title="Fasce: &lt;4, 4–25, 25–50, ≥50 FNU">Fasce</th></tr></thead><tbody>${rows.join("")}</tbody></table>
    <p class="muted" style="margin:6px 0 0">Valori in FNU. Manc. = % delle date del file senza dato in questo pixel.</p>`;
}
// ------------------------------------------------------------------ grafici di sintesi
Chart.defaults.font.family = '"Segoe UI", system-ui, sans-serif';
Chart.defaults.font.size = 11.5;
Chart.defaults.color = "#5f5f5f";
function mk(id, cfg) { if (charts[id]) charts[id].destroy(); charts[id] = new Chart($(id), cfg); }
function drawCharts() {
  const SY = META.summary_year, SYM = META.summary_year_month;
  $("charts-sub").textContent = `· ${META.summary_n_pixels.toLocaleString("it-IT")} pixel entro ${META.summary_coast_max} m dalla costa, ${META.dates.length} date (${META.date_range.join(" → ")})`;
  const barOpts = (ylab, max) => ({
    animation: false, maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: { x: { grid: { display: false } }, y: { beginAtZero: true, max, title: { display: true, text: ylab }, grid: { color: "#eee" } } },
  });
  // % mancanti per anno
  mk("c-miss-year", {
    type: "bar",
    data: { labels: SY.map((r) => r.year), datasets: [{ data: SY.map((r) => r.missing), backgroundColor: "#7357b0", borderRadius: 4, maxBarThickness: 46 }] },
    options: { ...barOpts("% mancanti"), plugins: { legend: { display: false }, tooltip: { callbacks: {
      label: (it) => { const r = SY[it.dataIndex]; return [`${fmt(r.missing, 2)} % di pixel-giorno mancanti`, `${r.n_dates} date · ${r.n_obs.toLocaleString("it-IT")} osservazioni`]; } } } } },
  });
  // heatmap anno x mese
  const mx = Math.max(...SYM.filter((r) => r.missing !== null).map((r) => r.missing), 1);
  const ramp = rampFn(RAMPS.miss);
  let h = `<table><tr><th></th>${META.months.map((m) => `<th>${MON3[m]}</th>`).join("")}</tr>`;
  META.years.forEach((y) => {
    h += `<tr><th>${y}</th>`;
    META.months.forEach((m) => {
      const r = SYM.find((x) => x.year === y && x.month === m);
      if (!r || r.missing === null) { h += `<td class="na" title="nessuna data nel file">n.d.</td>`; return; }
      const c = ramp(r.missing / mx), dark = r.missing / mx > 0.55;
      h += `<td style="background:rgb(${c});color:${dark ? "#fff" : "#191919"}" title="${r.n_dates} date, ${r.n_obs.toLocaleString("it-IT")} osservazioni">${fmt(r.missing, 1)}%</td>`;
    });
    h += "</tr>";
  });
  $("miss-heat").innerHTML = h + `</table><p class="muted" style="font-size:11.5px;margin:6px 0 0">% di pixel-giorno senza dato sulle date presenti nel file. Colore scalato sul massimo (${fmt(mx, 1)}%).</p>`;
  // classi per anno
  const stackOpts = (labels) => ({
    animation: false, maintainAspectRatio: false,
    plugins: { legend: { position: "bottom", labels: { boxWidth: 12, boxHeight: 12 } },
               tooltip: { callbacks: { label: (it) => `${it.dataset.label}: ${fmt(it.raw, 1)} %` } } },
    scales: { x: { stacked: true, grid: { display: false }, ticks: { autoSkip: false, maxRotation: 90, minRotation: labels ? 90 : 0 } },
              y: { stacked: true, min: 0, max: 100, title: { display: true, text: "% osservazioni" }, grid: { color: "#eee" } } },
  });
  const clsSets = (rows) => CLASS_LAB.map((lab, k) => ({
    label: lab, data: rows.map((r) => (r.classes ? r.classes[k] : null)), backgroundColor: CLASS_COL[k],
    borderColor: "#fff", borderWidth: { top: 1, bottom: 1 }, maxBarThickness: 46,
  }));
  mk("c-cls-year", { type: "bar", data: { labels: SY.map((r) => r.year), datasets: clsSets(SY) }, options: stackOpts(false) });
  const ym = SYM.filter((r) => r.classes);
  mk("c-cls-ym", { type: "bar", data: { labels: ym.map((r) => `${MON3[r.month]} ${r.year}`), datasets: clsSets(ym) }, options: stackOpts(true) });
  // copertura giornaliera
  mk("c-daily", {
    type: "bar",
    data: { labels: META.dates, datasets: [{ data: META.daily_coverage, backgroundColor: "#2b7ea2", barPercentage: 1, categoryPercentage: 0.9 }] },
    options: { ...barOpts("% pixel osservati", 100),
      plugins: { legend: { display: false }, tooltip: { callbacks: {
        label: (it) => [`${fmt(it.raw, 1)} % dei pixel con dato`, `mediana dell'area: ${fmt(META.daily_median[it.dataIndex])} FNU`] } } },
      scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 16, callback(v) { const l = this.getLabelForValue(v); return l.slice(5, 7) + "/" + l.slice(2, 4); } } },
                y: { beginAtZero: true, max: 100, title: { display: true, text: "% pixel" }, grid: { color: "#eee" } } } },
  });
  drawProfile();
  // tabella
  let t = `<table><tr><th style="text-align:left">Periodo</th><th>Date</th><th>Osservazioni</th><th>% mancanti</th><th>Mediana FNU</th>${CLASS_LAB.map((l) => `<th>${l}</th>`).join("")}</tr>`;
  SYM.forEach((r) => {
    t += `<tr><td style="text-align:left">${MON3[r.month]} ${r.year}</td><td>${r.n_dates}</td><td>${r.n_obs.toLocaleString("it-IT")}</td><td>${r.missing === null ? "–" : fmt(r.missing, 2)}</td><td>${fmt(r.median ?? NaN)}</td>${
      (r.classes || [NaN, NaN, NaN, NaN]).map((c) => `<td>${fmt(c, 1)}</td>`).join("")}</tr>`;
  });
  $("tbl-ym").innerHTML = t + "</table>";
}
function drawProfile() {
  const L_ = LAYERS[S.stat === "dist" ? "median" : S.stat];
  const useStat = S.stat === "dist" ? "median" : S.stat;
  // solo la fascia costiera (come gli altri riepiloghi): classi di 25 m fino a summary_coast_max
  const cm = META.summary_coast_max;
  const edges = [-150, 0, 25, 50, 75, cm + 0.5];
  const go = (vals) => {
    const lab = [], med = [], q1 = [], q3 = [], cnt = [];
    for (let k = 0; k < edges.length - 1; k++) {
      const s = [];
      for (let i = 0; i < N; i++) {
        const d = META.pixels.dist[i];
        if (d >= edges[k] && d < edges[k + 1] && Number.isFinite(vals[i])) s.push(vals[i]);
      }
      s.sort((a, b) => a - b);
      lab.push(k === 0 ? "centro sulla linea di riva (< 0 m)" : `${edges[k]}–${Math.min(Math.round(edges[k + 1]), cm)} m`);
      med.push(quantile(s, 0.5)); q1.push(quantile(s, 0.25)); q3.push(quantile(s, 0.75)); cnt.push(s.length);
    }
    $("prof-lab").textContent = `${L_.label} (${L_.unit || "n"}) · ${periodLabel(S.y, S.m, S.w)}`;
    mk("c-profile", {
      type: "line",
      data: { labels: lab, datasets: [
        { label: "75° percentile", data: q3, borderWidth: 0, pointRadius: 0, fill: "+1", backgroundColor: "rgba(31,111,139,.15)" },
        { label: "25° percentile", data: q1, borderWidth: 0, pointRadius: 0, fill: false },
        { label: "Mediana", data: med, borderColor: "#1f6f8b", backgroundColor: "#1f6f8b", borderWidth: 2, pointRadius: 4 },
      ] },
      options: { animation: false, maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        plugins: { legend: { display: false }, tooltip: { callbacks: {
          label: (it) => `${it.dataset.label}: ${fmtVal(it.raw, L_)}`,
          afterBody: (it) => `${cnt[it[0].dataIndex].toLocaleString("it-IT")} pixel` } } },
        scales: { x: { title: { display: true, text: "distanza dalla costa" }, grid: { display: false } },
                  y: { type: L_.log ? "logarithmic" : "linear", beginAtZero: !L_.log, title: { display: true, text: `${L_.label} (${L_.unit || "n"})` }, grid: { color: "#eee" } } } },
    });
  };
  if (S.stat === "dist") {
    loadStats(S.y, S.m, S.w).then((arr) => { const v = new Float64Array(N); for (let i = 0; i < N; i++) v[i] = dec.tur(arr[LAYERS.median.k * N + i]); go(v); });
  } else go(curVals);
  void useStat;
}

// ------------------------------------------------------------------ avvio
async function main() {
  readHash();
  try {
    META = await loadJson("meta.json");
  } catch (e) {
    $("loading").innerHTML = `Impossibile leggere i dati (<code>${LOCAL ? "data_js/meta.json.js" : "data/meta.json"}</code>).`;
    return;
  }
  N = META.n_pixels; G = META.grid;
  gridIdx = new Int32Array(G.ncol * G.nrow).fill(-1);
  for (let i = 0; i < N; i++) gridIdx[(META.pixels.row[i] - G.row0) * G.ncol + (META.pixels.col[i] - G.col0)] = i;
  $("yr-range").textContent = `${META.years[0]}–${META.years[META.years.length - 1]}`;
  const ny = META.summary_year.map((r) => `${r.year}: ${r.n_dates}`).join(", ");
  $("info-dates").textContent = `${META.dates.length} date in tutto (${ny}; il 2026 arriva al ${META.date_range[1].split("-").reverse().join("/")})`;
  initMap();
  initControls();
  loadJson("comuni_rn.geojson").then((gj) => {
    comuniLayer = L.geoJSON(gj, {
      style: { color: "#47237c", weight: 1.2, fill: false, opacity: 0.8 },
      interactive: false,
    }).addTo(map);
  });
  await refresh();
  if (S.px !== null && S.px >= 0 && S.px < N) selectPixel(S.px); else S.px = null;
}
main();
})();
