"use strict";
// ---------- Slagfält från en verklig plats ----------
// Spelaren väljer ett område på en karta (OpenStreetMap / satellit). Spelet hämtar
// kartdata (vatten, skog, bebyggelse, vägar och ortnamn) från Overpass och höjddata
// från Open-Meteo, och tolkar dem som hexterräng:
//   vatten → flod (väg över vatten → bro), hus/bostadsområde → by, skog → skog, höjder → kullar.
// Delar globala variabler och funktioner med game.js (MAP, REAL, neighbors, center …).

// Overpass-servrarna är ofta överbelastade, så frågan skickas till flera och det första giltiga svaret används
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const OVERPASS_TIMEOUT_MS = 45000;
const MIN_WIDTH_M = 250;
// Större kartor får täcka ett större område
const maxWidth = () => Math.min(9000, Math.round(6000 * CFG.cols / 13));
const PLACE_RANK = { city: 6, town: 5, village: 4, suburb: 3, quarter: 3, neighbourhood: 2, hamlet: 2, locality: 1, isolated_dwelling: 1, farm: 1 };
const MAJOR_ROAD = /^(motorway|trunk|primary|secondary|tertiary)$/;
const $id = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
let lmap = null, mapRot = 0;   // mapRot = hur många grader ramen är vriden medurs

// ---------- Kartväljaren ----------
function loadLeaflet() {
  if (window.L) return Promise.resolve();
  return new Promise((res, rej) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    js.onload = res; js.onerror = () => rej(new Error('Kunde inte ladda kartan – är du uppkopplad?'));
    document.head.appendChild(js);
  });
}
function setMsg(text, err) { const m = $id('mMsg'); m.textContent = text; m.className = err ? 'err' : ''; }

async function openMapPicker() {
  $id('overlay').style.display = 'none';
  $id('mapModal').style.display = 'flex';
  setMsg('Laddar kartan…');
  try { await loadLeaflet(); } catch (e) { setMsg(e.message, true); return; }
  if (!lmap) {
    // Börja där spelaren senast valde, annars vid Lützen (slagen 1632 och 1813)
    let start = [51.2535, 12.1405, 14];
    try { const s = JSON.parse(store.get('ornar_loc')); if (Array.isArray(s) && s.length === 3) start = s; } catch (e) {}
    lmap = L.map('lmap').setView([start[0], start[1]], start[2]);
    // OpenStreetMaps egna kartrutor kräver att sidan skickar sin adress (Referer). En fil som öppnas
    // direkt från disken (file://) har ingen, och blockeras. Då används CARTO:s rutor (samma OSM-data).
    const osm = (location.protocol === 'file:'
      ? L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { maxZoom: 19, subdomains: 'abcd', attribution: '&copy; OpenStreetMap-bidragsgivare &copy; CARTO' })
      : L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap-bidragsgivare' })).addTo(lmap);
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Bilder &copy; Esri' });
    L.control.layers({ 'Karta': osm, 'Satellit': sat }).addTo(lmap);
    lmap.on('moveend zoomend', checkFrame);
    lmap.on('locationerror', () => setMsg('Kunde inte hitta din position.', true));
    window.addEventListener('resize', () => { if ($id('mapModal').style.display === 'flex') { placeFrame(); checkFrame(); } });
  }
  setTimeout(() => { lmap.invalidateSize(); placeFrame(); checkFrame(); }, 30);
}
function closeMapPicker() { $id('mapModal').style.display = 'none'; }

// Ramen har samma proportioner som spelplanen. Vriden ram krymps så att hela syns.
function placeFrame() {
  const b = $id('mBox'), w = b.clientWidth, h = b.clientHeight, ratio = withCfgSize(() => LW / LH);
  const a = mapRot * Math.PI / 180, co = Math.abs(Math.cos(a)), si = Math.abs(Math.sin(a));
  const fw = Math.min(w * 0.9 / (co + si / ratio), h * 0.84 / (si + co / ratio)), fh = fw / ratio;
  Object.assign($id('mFrame').style, { width: fw + 'px', height: fh + 'px', left: (w - fw) / 2 + 'px', top: (h - fh) / 2 + 'px', transform: `rotate(${mapRot}deg)` });
  $id('mRotTxt').textContent = mapRot + '°';
}
// Ramens mitt, bredd, höjd och vridning, plus den rektangel (n, s, w, e) som täcker hela ramen
function frameBounds() {
  const f = $id('mFrame'), fw = f.offsetWidth, fh = f.offsetHeight, x = f.offsetLeft + fw / 2, y = f.offsetTop + fh / 2;
  const ll = (px, py) => lmap.containerPointToLatLng([px, py]);
  const m = ll(x, y), a = mapRot * Math.PI / 180;
  const b = { lat0: m.lat, lon0: m.lng, rot: mapRot,
    wLon: ll(x + fw / 2, y).lng - ll(x - fw / 2, y).lng, hLat: ll(x, y - fh / 2).lat - ll(x, y + fh / 2).lat };
  const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
    const dx = i * fw / 2, dy = j * fh / 2;
    return ll(x + dx * Math.cos(a) - dy * Math.sin(a), y + dx * Math.sin(a) + dy * Math.cos(a));
  });
  b.n = Math.max(...cs.map(p => p.lat)); b.s = Math.min(...cs.map(p => p.lat));
  b.e = Math.max(...cs.map(p => p.lng)); b.w = Math.min(...cs.map(p => p.lng));
  return b;
}
const fmtLen = m => m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(m) + ' m';
function checkFrame() {
  if (!lmap) return;
  const b = frameBounds(), m = lmap.distance([b.lat0, b.lon0 - b.wLon / 2], [b.lat0, b.lon0 + b.wLon / 2]), max = maxWidth();
  const ok = m <= max && m >= MIN_WIDTH_M;
  $id('mGo').disabled = !ok;
  if (ok) setMsg(`Flytta, zooma och vrid så att ramen täcker ditt slagfält. Bredd ca ${fmtLen(m)}, varje hexagon ≈ ${fmtLen(m / (CFG.cols + 0.5))}.`);
  else setMsg(m > max ? `Ramen är ${fmtLen(m)} bred – zooma in (högst ${fmtLen(max)}).` : 'Zooma ut lite.', true);
}

function setRot(v) { mapRot = ((Math.round(v) % 360) + 360) % 360; $id('mRot').value = mapRot; if (lmap) { placeFrame(); checkFrame(); } }
$id('mRot').oninput = e => setRot(+e.target.value);
$id('mRotL').onclick = () => setRot(mapRot - 15);
$id('mRotR').onclick = () => setRot(mapRot + 15);
$id('mCancel').onclick = closeMapPicker;
$id('mGo').onclick = buildFromFrame;
$id('mLoc').onclick = () => { if (lmap) { setMsg('Letar efter din position…'); lmap.locate({ setView: true, maxZoom: 15 }); } };
$id('mSearch').onsubmit = async e => {
  e.preventDefault();
  const q = $id('mQ').value.trim();
  if (!q || !lmap) return;
  setMsg('Söker…');
  // Nominatim först; går den inte att nå (t.ex. från en lokal fil) används Photon, som bygger på samma data
  const search = [
    async () => { const j = await (await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q))).json(); return j.length ? [+j[0].lat, +j[0].lon] : null; },
    async () => { const j = await (await fetch('https://photon.komoot.io/api/?limit=1&q=' + encodeURIComponent(q))).json(); const f = j.features && j.features[0]; return f ? [f.geometry.coordinates[1], f.geometry.coordinates[0]] : null; },
  ];
  for (const find of search) {
    try {
      const pos = await find();
      if (!pos) { setMsg('Hittade ingen plats med det namnet.', true); return; }
      lmap.setView(pos, 15); checkFrame(); return;
    } catch (err) { /* prova nästa */ }
  }
  setMsg('Sökningen misslyckades.', true);
};

async function buildFromFrame() {
  const b = frameBounds(), c = lmap.getCenter();
  store.set('ornar_loc', JSON.stringify([c.lat, c.lng, lmap.getZoom()]));
  $id('mGo').disabled = true;
  try {
    setMsg('Hämtar vatten, skog, byar och vägar från OpenStreetMap…');
    const els = await fetchOSM(b);
    setMsg('Mäter höjder…');
    const elev = await fetchElevation(b);
    setMsg('Tolkar terrängen…');
    await sleep(20);
    const real = withCfgSize(() => interpret(b, els, elev));
    closeMapPicker();
    init(real);
  } catch (e) {
    console.error(e);
    setMsg(e.message || 'Något gick fel.', true);
    $id('mGo').disabled = false;
  }
}

// ---------- Hämta data ----------
async function fetchOSM(b) {
  const q = `[out:json][timeout:45][bbox:${b.s},${b.w},${b.n},${b.e}];
(
  way["natural"="water"]; relation["natural"="water"];
  way["waterway"="riverbank"];
  way["landuse"~"^(reservoir|basin)$"];
  way["waterway"~"^(river|canal)$"];
  way["natural"="coastline"];
  way["landuse"="forest"]; relation["landuse"="forest"];
  way["natural"="wood"]; relation["natural"="wood"];
  way["landuse"~"^(residential|retail|commercial|industrial|farmyard)$"];
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|track)$"];
  node["place"]["name"];
  node["natural"~"^(peak|hill)$"]["name"];
);
out geom;
way["building"];
out center;`;
  // Upp till tre försök; varje försök går till alla servrar samtidigt
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) { setMsg(`Kartservrarna är upptagna – försöker igen (${attempt + 1}/3)…`); await sleep(4000 * attempt); }
    const ctrl = OVERPASS.map(() => new AbortController());
    const timer = setTimeout(() => ctrl.forEach(c => c.abort()), OVERPASS_TIMEOUT_MS);
    try {
      return await Promise.any(OVERPASS.map(async (url, i) => {
        const r = await fetch(url, { method: 'POST', signal: ctrl[i].signal, body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        if (!r.ok) throw new Error('status ' + r.status);
        const j = await r.json();
        if (j.remark && /runtime error|timed out/i.test(j.remark)) throw new Error(j.remark);
        ctrl.forEach((c, k) => { if (k !== i) c.abort(); });
        return j.elements || [];
      }));
    } catch (e) { /* alla servrar misslyckades – försök igen */ } finally { clearTimeout(timer); }
  }
  throw new Error('Kartservrarna är upptagna just nu. Försök igen om en stund, eller välj ett mindre område.');
}

// Höjd (m ö.h.) i varje hexagons mitt. Misslyckas det blir kartan platt.
async function fetchElevation(b) {
  const { cols, rows } = CFG, pts = [];
  withCfgSize(() => { for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const p = center(c, r); pts.push(unproj(b, p.x, p.y)); } });
  const out = [];
  try {
    for (let i = 0; i < pts.length; i += 100) {
      const part = pts.slice(i, i + 100);
      const url = 'https://api.open-meteo.com/v1/elevation?latitude=' + part.map(p => p.lat.toFixed(5)).join(',') +
        '&longitude=' + part.map(p => p.lon.toFixed(5)).join(',');
      const r = await fetch(url);
      if (!r.ok) return null;
      const j = await r.json();
      if (!j.elevation || j.elevation.length !== part.length) return null;
      out.push(...j.elevation);
    }
  } catch (e) { return null; }
  return Array.from({ length: rows }, (_, r) => out.slice(r * cols, r * cols + cols));
}

// ---------- Geometri ----------
// Lat/lon ↔ pixlar på spelplanen (området är litet nog att räkna linjärt)
// och tar hänsyn till ramens vridning
function proj(b, lat, lon) {
  const dx = (lon - b.lon0) / b.wLon * LW, dy = (b.lat0 - lat) / b.hLat * LH, a = b.rot * Math.PI / 180;
  return { x: LW / 2 + dx * Math.cos(a) + dy * Math.sin(a), y: LH / 2 - dx * Math.sin(a) + dy * Math.cos(a) };
}
function unproj(b, x, y) {
  const dx = x - LW / 2, dy = y - LH / 2, a = b.rot * Math.PI / 180;
  return { lat: b.lat0 - (dx * Math.sin(a) + dy * Math.cos(a)) / LH * b.hLat, lon: b.lon0 + (dx * Math.cos(a) - dy * Math.sin(a)) / LW * b.wLon };
}

function feature(lines, tags) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const l of lines) for (const p of l) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { lines, tags, name: tags.name || null, x0, y0, x1, y1 };
}
// Punkt i yta, jämn-udda-regeln över alla linjer. Fungerar även för multipolygoner
// vars ringar är uppdelade på flera vägar, utan att ringarna behöver sättas ihop.
function inArea(f, x, y) {
  if (x < f.x0 || x > f.x1 || y < f.y0 || y > f.y1) return false;
  let ins = false;
  for (const l of f.lines) for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) ins = !ins;
  }
  return ins;
}
function segDist(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / L2)) : 0;
  return Math.hypot(px - a.x - t * dx, py - a.y - t * dy);
}
function lineDist(f, x, y, max) {
  if (x < f.x0 - max || x > f.x1 + max || y < f.y0 - max || y > f.y1 + max) return 1e9;
  let d = 1e9;
  for (const l of f.lines) for (let i = 1; i < l.length; i++) d = Math.min(d, segDist(x, y, l[i - 1], l[i]));
  return d;
}
// Kustlinjer i OSM har land till vänster. Närmaste kustsegment avgör sidan.
function isSea(coast, x, y) {
  let best = 1e9, side = 0;
  for (const f of coast) for (const l of f.lines) for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i], d = segDist(x, y, a, b);
    if (d < best) { best = d; side = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x); }
  }
  return best < 1e9 && side > 0; // y växer nedåt på skärmen, så höger sida ger positivt värde
}

// Provpunkter i en hexagon: mitten plus två ringar
const SAMPLES = [[0, 0]];
for (let i = 0; i < 6; i++) {
  const a = Math.PI / 3 * i, b = a + Math.PI / 6;
  SAMPLES.push([Math.cos(a) * S * 0.72, Math.sin(a) * S * 0.72], [Math.cos(b) * S * 0.4, Math.sin(b) * S * 0.4]);
}

// ---------- Tolka kartdata till hexterräng ----------
function interpret(b, els, elev) {
  const water = [], forest = [], settle = [], rivers = [], coast = [], roads = [], places = [], peaks = [], buildings = [];
  const P = g => proj(b, g.lat, g.lon);
  for (const el of els) {
    const t = el.tags || {};
    if (el.type === 'node') {
      if (t.place && PLACE_RANK[t.place]) places.push({ ...P(el), name: t.name, rank: PLACE_RANK[t.place] });
      else if (t.natural) peaks.push({ ...P(el), name: t.name });
      continue;
    }
    if (t.building) { if (el.center) buildings.push(P(el.center)); continue; }
    const lines = el.type === 'way'
      ? [(el.geometry || []).filter(Boolean).map(P)]
      : (el.members || []).filter(m => m.type === 'way' && m.geometry).map(m => m.geometry.filter(Boolean).map(P));
    if (!lines.some(l => l.length > 1)) continue;
    const f = feature(lines, t);
    if (t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin') water.push(f);
    else if (t.waterway) rivers.push(f);
    else if (t.natural === 'coastline') coast.push(f);
    else if (t.landuse === 'forest' || t.natural === 'wood') forest.push(f);
    else if (t.highway) { f.major = MAJOR_ROAD.test(t.highway); f.track = t.highway === 'track'; roads.push(f); }
    else if (t.landuse) settle.push(f);
  }

  const g = Array.from({ length: ROWS }, () => Array(COLS).fill('.'));
  const info = {}, inf = (c, r) => (info[key(c, r)] = info[key(c, r)] || {});
  const frac = (list, x, y) => SAMPLES.filter(([dx, dy]) => list.some(f => inArea(f, x + dx, y + dy))).length / SAMPLES.length;
  const nearest = (list, x, y, max, pref) => {
    let best = null, bd = max;
    for (const f of list) { const d = lineDist(f, x, y, max) - (pref ? pref(f) : 0); if (d < bd) { bd = d; best = f; } }
    return best;
  };

  // Floder och kanaler: följ linjen och markera varje hex den passerar, så att vattendraget blir sammanhängande
  const riverHex = new Set();
  for (const f of rivers) for (const l of f.lines) for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b2 = l[i], n = Math.ceil(Math.hypot(b2.x - a.x, b2.y - a.y) / (S * 0.25)) || 1;
    for (let k = 0; k <= n; k++) { const h = pickHexAt(a.x + (b2.x - a.x) * k / n, a.y + (b2.y - a.y) * k / n); if (h) riverHex.add(key(h.c, h.r)); }
  }
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const { x, y } = center(c, r), I = inf(c, r);
    let wet = frac(water, x, y);
    if (coast.length) wet += SAMPLES.filter(([dx, dy]) => isSea(coast, x + dx, y + dy)).length / SAMPLES.length;
    const river = riverHex.has(key(c, r));
    const road = nearest(roads, x, y, S * 0.5, f => (f.name ? S * 0.2 : 0) + (f.major ? S * 0.1 : 0));
    const roadThrough = nearest(roads.filter(f => !f.track), x, y, S * 0.45);
    const houses = buildings.filter(p => (p.x - x) ** 2 + (p.y - y) ** 2 < (S * 0.85) ** 2).length;
    if (road && road.name) I.road = road.name;
    const settled = frac(settle, x, y), wood = frac(forest, x, y);
    I.dens = houses + settled * 20; I.wood = wood;
    if (wet >= 0.5 || river) g[r][c] = roadThrough ? 'B' : '~';
    else if (houses >= 4 || settled >= 0.5) g[r][c] = 'T';
    else if (wood >= 0.45) g[r][c] = 'F';
    if (elev) I.elev = Math.round(elev[r][c]);
  }

  // I tätorter blir bara de tätast bebyggda hexarna by (högst 30 %), annars blir det inget fältslag
  const towns = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (g[r][c] === 'T') towns.push([c, r]);
  const maxT = Math.round(ROWS * COLS * RULES.realMap.maxTownPct / 100);
  if (towns.length > maxT) {
    towns.sort((a, b2) => info[key(...b2)].dens - info[key(...a)].dens).slice(maxT)
      .forEach(([c, r]) => { g[r][c] = info[key(c, r)].wood >= 0.25 ? 'F' : '.'; });
  }
  for (const I of Object.values(info)) { delete I.dens; delete I.wood; }

  // Kullar: hexar som ligger högt i området eller tydligt högre än grannarna
  if (elev) {
    const land = [];
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (g[r][c] !== '~' && g[r][c] !== 'B') land.push([c, r]);
    const es = land.map(([c, r]) => elev[r][c]), lo = Math.min(...es), hi = Math.max(...es), range = hi - lo;
    if (range >= 6) {
      const cand = [];
      for (const [c, r] of land) {
        if (g[r][c] === 'T') continue;
        const nb = neighbors(c, r), mean = nb.reduce((s, [nc, nr]) => s + elev[nr][nc], 0) / nb.length;
        const local = elev[r][c] - mean, rel = (elev[r][c] - lo) / range;
        if (rel >= 0.65 || local >= Math.max(3, range * 0.15)) cand.push({ c, r, v: rel + 2 * local / range });
      }
      cand.sort((a, b2) => b2.v - a.v).slice(0, Math.round(land.length * RULES.realMap.hillPct / 100)).forEach(h => { g[h.r][h.c] = 'H'; });
    }
  }

  // Båda arméerna behöver plats att ställa upp och en väg till varandra
  for (const side of ['P', 'A']) {
    const n = ZONE[side].reduce((s, r) => s + g[r].filter(t => t !== '~').length, 0);
    if (n < Math.max(12, armySize() + 2)) throw new Error('För mycket vatten där arméerna ska ställa upp – flytta ramen och försök igen.');
  }
  ensureCrossing(g);

  // Medaljmål i mitten av kartan: byar och kullar först
  const K = objectiveCount(COLS), midR = (ROWS - 1) / 2;
  const objectives = Array.from({ length: K }, (_, i) => {
    const c0 = Math.ceil(COLS / K * i), c1 = Math.ceil(COLS / K * (i + 1)) - 1, ci = (c0 + c1) / 2;
    let best = null, bv = -1e9;
    for (let r = midR - 1; r <= midR + 1; r++) for (let c = c0; c <= c1; c++) {
      const t = g[r][c];
      if (t === '~') continue;
      const v = { T: 3, H: 2.2, F: 0.8, '.': 0.3, B: -1 }[t] - Math.abs(c - ci) * 0.35 - Math.abs(r - midR) * 0.9;
      if (v > bv) { bv = v; best = [c, r]; }
    }
    return best;
  }).filter(Boolean);

  const labels = nameThings(g, info, places, peaks, water, rivers, coast);
  const top = places.slice().sort((a, b2) => b2.rank - a.rank || (Math.hypot(a.x - LW / 2, a.y - LH / 2) - Math.hypot(b2.x - LW / 2, b2.y - LH / 2)))[0];
  const roadLines = roads.flatMap(f => f.lines.map(pts => ({ pts, major: f.major, track: f.track })));

  return {
    map: g.map(row => row.join('')), objectives, info, labels, roads: roadLines,
    name: top ? `Slaget vid ${top.name}` : 'Slaget på okänd mark',
    seed: Math.floor(Math.random() * 1e9), bounds: b, cols: COLS, rows: ROWS,
  };
}

// Om vatten skiljer arméerna åt byggs broar längs den kortaste vägen över
function ensureCrossing(g) {
  const cost = Array.from({ length: ROWS }, () => Array(COLS).fill(1e9)), prev = {};
  const dq = [];
  for (const r of ZONE.P) for (let c = 0; c < COLS; c++) if (g[r][c] !== '~') { cost[r][c] = 0; dq.push([c, r]); }
  while (dq.length) {
    const [c, r] = dq.shift();
    for (const [nc, nr] of neighbors(c, r)) {
      const w = cost[r][c] + (g[nr][nc] === '~' ? 1 : 0);
      if (w < cost[nr][nc]) { cost[nr][nc] = w; prev[key(nc, nr)] = [c, r]; w > cost[r][c] ? dq.push([nc, nr]) : dq.unshift([nc, nr]); }
    }
  }
  let end = null;
  for (const r of ZONE.A) for (let c = 0; c < COLS; c++) if (g[r][c] !== '~' && (!end || cost[r][c] < cost[end[1]][end[0]])) end = [c, r];
  const n = cost[end[1]][end[0]];
  if (n > 4) throw new Error('Vattnet är för brett för att arméerna ska kunna mötas – flytta ramen och försök igen.');
  for (let p = end; p; p = prev[key(p[0], p[1])]) if (g[p[1]][p[0]] === '~') g[p[1]][p[0]] = 'B';
}

// Sammanhängande grupper av hexar med samma sorts terräng
function groups(g, test) {
  const seen = new Set(), out = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    if (!test(g[r][c]) || seen.has(key(c, r))) continue;
    const grp = [], st = [[c, r]]; seen.add(key(c, r));
    while (st.length) {
      const [x, y] = st.pop(); grp.push([x, y]);
      for (const [nx, ny] of neighbors(x, y)) if (test(g[ny][nx]) && !seen.has(key(nx, ny))) { seen.add(key(nx, ny)); st.push([nx, ny]); }
    }
    out.push(grp);
  }
  return out;
}

// Ger namn åt byar, vatten och höjder och väljer ut några att skriva på kartan
function nameThings(g, info, places, peaks, water, rivers, coast) {
  const labels = [], used = new Set();
  const near = (grp, p) => Math.min(...grp.map(([c, r]) => { const q = center(c, r); return Math.hypot(q.x - p.x, q.y - p.y); }));
  const closest = (grp, p) => grp.slice().sort((a, b) => { const A = center(...a), B = center(...b); return Math.hypot(A.x - p.x, A.y - p.y) - Math.hypot(B.x - p.x, B.y - p.y); })[0];
  const mid = grp => { const m = grp.reduce((s, [c, r]) => { const q = center(c, r); return { x: s.x + q.x / grp.length, y: s.y + q.y / grp.length }; }, { x: 0, y: 0 }); return closest(grp, m); };

  // Byar: ortnamnet närmast gruppen av byhexar
  for (const grp of groups(g, t => t === 'T')) {
    const cand = places.filter(p => !used.has(p) && near(grp, p) < S * 2.2).sort((a, b) => b.rank - a.rank || near(grp, a) - near(grp, b));
    if (!cand.length) continue;
    const p = cand[0]; used.add(p);
    for (const [c, r] of grp) info[key(c, r)].town = p.name;
    const [c, r] = closest(grp, p);
    labels.push({ c, r, text: p.name, kind: 'town' });
  }
  // Andra ortnamn ute på fälten (gårdar, byar utan många hus)
  places.filter(p => !used.has(p) && p.x > 0 && p.x < LW && p.y > 0 && p.y < LH).sort((a, b) => b.rank - a.rank).slice(0, 4).forEach(p => {
    const h = pickHexAt(p.x, p.y);
    if (!h || g[h.r][h.c] === '~' || labels.some(l => hexDist(l.c, l.r, h.c, h.r) < 2)) return;
    info[key(h.c, h.r)].place = p.name;
    labels.push({ c: h.c, r: h.r, text: p.name, kind: 'place' });
  });
  // Vatten: vanligaste namnet bland vattendrag och sjöar som rör gruppen
  for (const grp of groups(g, t => t === '~' || t === 'B')) {
    const votes = {};
    for (const [c, r] of grp) {
      const { x, y } = center(c, r);
      for (const f of rivers) if (f.name && lineDist(f, x, y, S * 0.9) < S * 0.9) votes[f.name] = (votes[f.name] || 0) + 2;
      for (const f of water) if (f.name && SAMPLES.some(([dx, dy]) => inArea(f, x + dx, y + dy))) votes[f.name] = (votes[f.name] || 0) + 1;
    }
    const name = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0] || (coast.length ? 'Havet' : null);
    if (!name) continue;
    for (const [c, r] of grp) info[key(c, r)].water = name;
    // Namnet skrivs bara ut en gång, vid den största gruppen
    const prevL = labels.find(l => l.kind === 'water' && l.text === name);
    if (prevL && prevL.size >= grp.length) continue;
    if (prevL) labels.splice(labels.indexOf(prevL), 1);
    const [c, r] = mid(grp.filter(([c2, r2]) => g[r2][c2] === '~').length ? grp.filter(([c2, r2]) => g[r2][c2] === '~') : grp);
    labels.push({ c, r, text: name, kind: 'water', size: grp.length });
  }
  // Namngivna toppar på kullar
  for (const p of peaks) {
    const h = pickHexAt(p.x, p.y);
    if (!h || g[h.r][h.c] !== 'H' || info[key(h.c, h.r)].peak) continue;
    info[key(h.c, h.r)].peak = p.name;
    labels.push({ c: h.c, r: h.r, text: p.name, kind: 'peak' });
  }
  return labels;
}
function pickHexAt(x, y) {
  let best = null, bd = S * S;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) { const p = center(c, r), d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < bd) { bd = d; best = { c, r }; } }
  return best;
}

// ---------- Används av game.js ----------
// Vägar och namn ritas ovanpå terrängen
function drawRealOverlay(g) {
  // Vägar ritas inte över vattenhexar (där finns broar)
  g.save();
  g.beginPath();
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    if (ter(c, r) === '~') continue;
    const { x, y } = center(c, r);
    for (let i = 0; i < 6; i++) { const a = Math.PI / 180 * (60 * i - 90), px = x + S * Math.cos(a), py = y + S * Math.sin(a); i ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.closePath();
  }
  g.clip();
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const pass of [0, 1]) for (const rd of REAL.roads) {
    if (rd.track && pass) continue;
    g.beginPath(); rd.pts.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y));
    if (rd.track) { g.setLineDash([4, 3]); g.strokeStyle = 'rgba(110,80,45,.55)'; g.lineWidth = 1.4; }
    else if (!pass) { g.setLineDash([]); g.strokeStyle = 'rgba(95,70,40,.7)'; g.lineWidth = rd.major ? 5 : 3.4; }
    else { g.setLineDash([]); g.strokeStyle = rd.major ? '#e7cf8f' : '#dcc89c'; g.lineWidth = rd.major ? 3 : 1.8; }
    g.stroke();
  }
  g.setLineDash([]);
  g.restore();
  // Norrpil
  g.save(); g.translate(LW - PAD - 18, PAD + 24); g.rotate(-REAL.bounds.rot * Math.PI / 180);
  g.fillStyle = 'rgba(245,235,205,.9)'; g.strokeStyle = '#3b2412'; g.lineWidth = 1.2;
  g.beginPath(); g.arc(0, 0, 18, 0, 7); g.fill(); g.stroke();
  g.fillStyle = '#8a2420'; g.beginPath(); g.moveTo(0, -16); g.lineTo(5, 2); g.lineTo(-5, 2); g.fill();
  g.fillStyle = '#3b2412'; g.font = `bold 12px ${FONT_SC}`; g.textAlign = 'center'; g.fillText('N', 0, 14);
  g.restore();
  // Namn
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  for (const l of REAL.labels) {
    const { x, y } = center(l.c, l.r);
    const style = {
      town: [`26px ${FONT_T}`, '#3b2412', y + S * 0.58],
      place: [`21px ${FONT_T}`, '#4d3a24', y + S * 0.58],
      water: [`italic 15px ${FONT_B}`, '#173f66', y],
      peak: [`italic 13px ${FONT_B}`, '#5a3a14', y + S * 0.62],
    }[l.kind];
    g.font = style[0];
    const tx = Math.max(PAD + g.measureText(l.text).width / 2, Math.min(LW - PAD - g.measureText(l.text).width / 2, x));
    g.strokeStyle = l.kind === 'water' ? 'rgba(220,235,245,.85)' : 'rgba(245,235,205,.9)'; g.lineWidth = 4;
    g.strokeText(l.text, tx, style[2]); g.fillStyle = style[1]; g.fillText(l.text, tx, style[2]);
  }
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
}
// Extra rader i infotexten för hexen
function realInfo(c, r) {
  const I = REAL.info[key(c, r)];
  if (!I) return '';
  let h = '';
  if (I.town) h += `<br>By: <b>${esc(I.town)}</b>`;
  if (I.place) h += `<br>Plats: <b>${esc(I.place)}</b>`;
  if (I.water) h += `<br>Vatten: <b>${esc(I.water)}</b>`;
  if (I.peak) h += `<br>Höjd: <b>${esc(I.peak)}</b>`;
  if (I.road) h += `<br>Väg: <b>${esc(I.road)}</b> <span style="opacity:.7">(ingen effekt i spelet)</span>`;
  if (I.elev !== undefined) h += `<br><span style="opacity:.7">${I.elev} m ö.h.</span>`;
  return h;
}
// Klick på en tom hex visar dess namn (by, vatten, höjd eller väg)
function popPlaceName(h) {
  if (!REAL || !h) return;
  const I = REAL.info[key(h.c, h.r)];
  const name = I && (I.town || I.place || I.water || I.peak || I.road);
  if (name) pop(h.c, h.r, name, '#fff5d6', -28);
}
