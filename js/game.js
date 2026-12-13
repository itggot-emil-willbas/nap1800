"use strict";
const VERSION = '0.43';
// ---------- Konstanter ----------
// Hexagonens radie och bredd i pixlar, samt marginal runt kartan
const S = 40, SQ3 = Math.sqrt(3), W = SQ3 * S, PAD = 14;
// Slagets inställningar. Standard är 13 × 9 hexar och 5 infanteri, 2 kavalleri, 2 artilleri, 1 skärmytslare.
const DEFAULT_CFG = { cols: 13, rows: 9, inf: 5, cav: 2, art: 2, ski: 1 };
let CFG = { ...DEFAULT_CFG };
let COLS, ROWS, LW, LH, ORDERS = 4, WIN = 6;
// Rader där respektive sida ställer upp sina trupper
let ZONE;
const ZONE_DEPTH = rows => rows < 12 ? 2 : rows < 15 ? 3 : 4;
const inAnyZone = r => ZONE.P.includes(r) || ZONE.A.includes(r);   // medaljmål får inte ligga här
// Räknar ut spelplanens mått. Canvasen ändras först i applySize().
function setGeometry(cols, rows) {
  COLS = cols; ROWS = rows;
  LW = Math.ceil(PAD * 2 + W * (COLS + 0.5)); LH = Math.ceil(PAD * 2 + S * (2 + 1.5 * (ROWS - 1)));
  // Uppställningsområdet: 2 rader på små slagfält (under 12 rader), 3 från 12 rader, 4 från 15 rader
  const z = ZONE_DEPTH(ROWS);
  ZONE = { P: Array.from({ length: z }, (_, i) => ROWS - z + i), A: Array.from({ length: z }, (_, i) => i) };
}
setGeometry(CFG.cols, CFG.rows);
// Kör fn som om planen hade storleken i CFG, utan att störa slaget som pågår
function withCfgSize(fn) {
  const c = COLS, r = ROWS;
  setGeometry(CFG.cols, CFG.rows);
  try { return fn(); } finally { setGeometry(c, r); }
}
const armySize = (c = CFG) => UNIT_KEYS.reduce((n, t) => n + (c[t] || 0), 0);
const maxArmy = cols => Math.floor(cols * 3 * 0.7);
const objectiveCount = cols => cols >= 21 ? 5 : 3;
const FONT_SC = "'IM Fell English SC', 'Palatino Linotype', Palatino, serif";
const FONT_B = "'IM Fell English', 'Palatino Linotype', Palatino, serif";
const FONT_T = "'Pinyon Script', 'IM Fell English', cursive";
// REAL är null för slumpade kartor, annars data om en verklig plats (se realmap.js)
let MAP, OBJECTIVES, mapSeed = 1, REAL = null;
// Alla regelvärden kommer från RULES i js/rules.js och kan ändras medan man spelar (se rules-ui.js)
const sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v);
// Terrängens beskrivning byggs av regelvärdena, så att den alltid stämmer
function terDesc(t) {
  const R = RULES.terrain[t];
  if (!R) return {
    '.': `Inga effekter. Fri sikt och fri rörelse – här gör kavalleriets chock (${sgn(RULES.charge.dice)} tärning efter minst ${RULES.charge.minMove} steg fram till fienden) mest nytta.`,
    '~': 'Oframkomlig. Går bara att korsa på broar. Skymmer inte sikten.',
    B: 'Vägen över floden. Som öppen mark, men inga medaljmål.' }[t];
  const parts = [`${sgn(R.mod)} tärning${R.cavMod !== R.mod ? ` (${sgn(R.cavMod)} för kavalleri)` : ''} mot förband här${t === 'H' ? ' om anfallaren inte står på kulle' : ''}.`];
  if (R.skiExtra) parts.push(`Mot skärmytslare här: ${sgn(R.skiExtra)} till.`);
  if (R.artExtra) parts.push(`När artilleri skjuter hit: ${sgn(R.artExtra)} till.`);
  if (R.blocksLOS) parts.push(t === 'H' ? 'Bryter sikt för lägre skyttar.' : 'Bryter sikt.');
  if (R.stopsMove) parts.push('Stoppar rörelse.');
  if (R.noFireAfterMove) parts.push('Den som går hit får inte strida samma drag.');
  if (R.ignoreFlags) parts.push(`Försvararen ignorerar ${R.ignoreFlags} ⚑.`);
  return parts.join(' ');
}
const TER = {
  '.': { n: 'Öppen mark' }, F: { n: 'Skog' }, H: { n: 'Kulle' }, T: { n: 'By' }, '~': { n: 'Flod' }, B: { n: 'Bro' },
};
for (const t in TER) Object.defineProperty(TER[t], 'd', { get: () => terDesc(t) });
// Förbandstyper: styrka, rörelse, max steg och ändå skjuta (fireMove),
// vridning i steg om 60° per drag (turn), tärningar per avstånd (index 0 = intilliggande hex)
// Räckvidden är sista avståndet med minst en tärning (nollor på slutet räknas inte)
const trimDice = d => { const out = d.map(n => Math.max(0, Math.round(n) || 0)); while (out.length && !out[out.length - 1]) out.pop(); return out; };
const UNIT_NAMES = { inf: 'Infanteri', cav: 'Kavalleri', art: 'Artilleri', ski: 'Skärmytslare' };
const UNIT_KEYS = Object.keys(UNIT_NAMES);
// Vilken tärningssida som träffar en förbandstyp. Skärmytslare är lätt infanteri.
const hitFace = type => type === 'ski' ? 'inf' : type;
const UT = {};
for (const t in UNIT_NAMES) Object.defineProperty(UT, t, { get: () => ({ n: UNIT_NAMES[t], ...RULES.units[t], dice: trimDice(RULES.units[t].dice) }) });
// Tärningens sidor, byggda av antalet per symbol i RULES.faces
let FACES;
function buildFaces() { FACES = Object.entries(RULES.faces).flatMap(([f, n]) => Array(Math.max(0, n)).fill(f)); if (!FACES.length) FACES = ['flag']; }
buildFaces();
const FACE_LABEL = { inf: 'Inf', cav: 'Kav', art: 'Art', flag: '⚑', sabre: '⚔' };
// De sex grannriktningarna i axiala koordinater
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

// ---------- Hexmatematik (odd-r offset, spetsig topp) ----------
const key = (c, r) => c + ',' + r;
// Broar går rakt från en hexkant till den motsatta, längs en av tre axlar: DIRS[k] och DIRS[k + 3].
// BRIDGE_DIR: key → k för broar med bestämd riktning (genererade kartor och vridna i kartredigeringen)
let BRIDGE_DIR = {};
function stepDir(c, r, k) { const { q } = ax(c, r); return axToOff(q + DIRS[k % 6][0], r + DIRS[k % 6][1]); }
// Utan bestämd riktning: helst mellan två landhexar, annars mot en angränsande bro
function autoBridgeAxis(c, r) {
  const end = k => { const [nc, nr] = stepDir(c, r, k); if (!inB(nc, nr)) return 0.5; const t = ter(nc, nr); return t === 'B' ? 1.5 : t === '~' ? 0 : 2; };
  let best = 0, bs = -1;
  for (let k = 0; k < 3; k++) { const v = end(k) + end(k + 3); if (v > bs) { bs = v; best = k; } }
  return best;
}
const bridgeAxis = (c, r) => BRIDGE_DIR[key(c, r)] ?? autoBridgeAxis(c, r);
// Genererade kartor: varje bro ska nå land i båda ändar. Annars förlängs den med fler brohexar
// (högst 3), och går det inte alls blir den vatten igen.
function connectBridges(g) {
  const dirs = {}, water = (x, y) => g[y][x] === '~' || g[y][x] === 'B';
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    if (g[r][c] !== 'B' || dirs[key(c, r)] !== undefined) continue;
    let best = null;
    for (let k = 0; k < 3; k++) {
      const add = []; let ok = true;
      for (const kk of [k, k + 3]) {
        let [x, y] = stepDir(c, r, kk);
        while (inB(x, y) && water(x, y)) { add.push([x, y]); [x, y] = stepDir(x, y, kk); }
        if (!inB(x, y)) ok = false;
      }
      if (ok && (!best || add.length < best.add.length)) best = { k, add };
    }
    if (!best || best.add.length > 3) { g[r][c] = '~'; continue; }
    for (const [x, y] of [[c, r], ...best.add]) { g[y][x] = 'B'; dirs[key(x, y)] = best.k; }
  }
  return dirs;
}
const inB = (c, r) => c >= 0 && c < COLS && r >= 0 && r < ROWS;
const ter = (c, r) => MAP[r][c];
const isObj = (c, r) => OBJECTIVES.some(([a, b]) => a === c && b === r);
// Kartan lagras som rader/kolumner ("offset"), men avstånd och grannar
// räknas enklast i axiala koordinater (q, r, s där q + r + s = 0).
function ax(c, r) { const q = c - (r - (r & 1)) / 2; return { q, r, s: -q - r }; }
function axToOff(q, r) { return [q + (r - (r & 1)) / 2, r]; }
function hexDist(c1, r1, c2, r2) {
  const a = ax(c1, r1), b = ax(c2, r2);
  return Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.s - b.s));
}
function neighbors(c, r) {
  const { q } = ax(c, r), out = [];
  for (const [dq, dr] of DIRS) {
    const [nc, nr] = axToOff(q + dq, r + dr);
    if (inB(nc, nr)) out.push([nc, nr]);
  }
  return out;
}
// Pixelposition för hexens mittpunkt
function center(c, r) { return { x: PAD + W * (c + 0.5 * (r & 1)) + W / 2, y: PAD + S + 1.5 * S * r }; }
function cubeRound(q, r, s) {
  let rq = Math.round(q), rr = Math.round(r), rs = Math.round(s);
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs; else if (dr > ds) rr = -rq - rs;
  return [rq, rr];
}
// Nivå: kulle = 1, annars 0. level är skyttens nivå för artilleri och −1 för alla andra.
// Artilleri skjuter över trupper och kullar på samma nivå eller lägre. Skog och by skymmer alltid.
const hexLevel = (c, r) => ter(c, r) === 'H' ? 1 : 0;
function blocksLOS(c, r, level) {
  const t = ter(c, r);
  if ((t === 'F' || t === 'T') && RULES.terrain[t].blocksLOS) return true;
  return ((t === 'H' && RULES.terrain.H.blocksLOS) || !!unitAt(c, r)) && hexLevel(c, r) > level;
}
// Siktlinje: en tänkt linje från mitten av den ena hexen till mitten av den andra.
// Varje hex linjen går igenom och som skymmer bryter sikten. Går linjen exakt längs kanten
// mellan två hexar (t.ex. två rader rakt norrut) bryts sikten bara om BÅDA skymmer.
// Linjen knuffas därför en liten bit åt vardera hållet och jämförs steg för steg.
function hasLOS(c1, r1, c2, r2, level = -1) {
  const a = ax(c1, r1), b = ax(c2, r2), N = hexDist(c1, r1, c2, r2);
  const at = (t, e) => axToOff(...cubeRound(a.q + e + (b.q - a.q) * t, a.r + 2 * e + (b.r - a.r) * t, a.s - 3 * e + (b.s - a.s) * t));
  const blocks = ([c, r]) => inB(c, r) && blocksLOS(c, r, level);
  for (let i = 1; i < N; i++) {
    const p = at(i / N, 1e-6), m = at(i / N, -1e-6);
    if (blocks(p) && blocks(m)) return false;   // samma hex, eller kant där båda skymmer
  }
  return true;
}

// ---------- Kartgenerator ----------
// Kartorna är osymmetriska. terrainEdge() mäter vem terrängen gynnar, och den sidan får färre trupper.
function genMap() {
  for (let i = 0; i < 80; i++) if (tryMap(i < 60)) return;
}
function tryMap(allowRiver) {
  const R = Math.random, ri = n => Math.floor(R() * n);
  const g = Array.from({ length: ROWS }, () => Array(COLS).fill('.'));
  const mid = (ROWS - 1) / 2, scale = COLS * ROWS / 117;
  const free = (c, r) => g[r][c] === '.' && !isIn(objs, c, r);
  // Mål nära kartans mitt. De kommer ungefär i par runt mittpunkten så att ingen sida får dem
  // mycket närmare, men tvillingen flyttas lite i sidled och ibland en rad, och terrängen slumpas
  // för sig. Vid udda antal hamnar det sista nära mitten.
  const K = objectiveCount(COLS), objs = [], midR = Math.floor(mid), objT = () => ['H', 'T', 'H', 'T', '.', 'F', 'T', 'H'][ri(8)];
  const zd = ZONE_DEPTH(ROWS), lo = Math.max(midR - 2, zd), hi = Math.min(ROWS - 1 - (midR - 2), ROWS - 1 - zd);
  const clampC = c => Math.max(0, Math.min(COLS - 1, c)), clampR = r => Math.max(lo, Math.min(hi, r));
  const add = (c, r) => {
    for (let k = 0; k < 8 && isIn(objs, c, r); k++) { c = clampC(c + ri(3) - 1); r = clampR(r + ri(3) - 1); }   // upptagen: flytta lite
    if (!isIn(objs, c, r)) { objs.push([c, r]); g[r][c] = objT(); }
  };
  const pairs = Math.floor(K / 2), w = Math.floor(COLS / 2) / pairs;
  for (let i = 0; i < pairs; i++) {
    const c = Math.floor(w * i + w * (0.1 + R() * 0.75)), r = clampR(midR + [0, 1, 1, 2][ri(4)] * (R() < 0.5 ? 1 : -1));
    const c2 = clampC(COLS - 1 - c + ri(5) - 2), r2 = clampR(ROWS - 1 - r + (R() < 0.35 ? (R() < 0.5 ? 1 : -1) : 0));
    add(c, r); add(c2, r2);
  }
  if (K % 2) add(clampC(Math.floor((COLS - 1) / 2) + ri(5) - 2), midR + (R() < 0.3 ? (R() < 0.5 ? 1 : -1) : 0));
  // Flod: en slingrande linje från en kant, antingen på tvären eller längs kartan
  if (allowRiver && R() < 0.8) {
    const across = R() < 0.65, path = [];
    const flip = R() < 0.5 ? 1 : -1;
    let c, r;
    if (across) { c = flip > 0 ? 0 : COLS - 1; r = 3 + ri(ROWS - 6); } else { c = 2 + ri(COLS - 4); r = flip > 0 ? 0 : ROWS - 1; }
    const len = Math.ceil((across ? COLS : ROWS) * (0.4 + R() * 0.8));
    while (path.length < len) {
      if (isIn(objs, c, r) || isIn(path, c, r)) break;
      path.push([c, r]);
      const next = neighbors(c, r).filter(([nc, nr]) => !isIn(path, nc, nr) && !isIn(objs, nc, nr) &&
        (across ? (center(nc, nr).x - center(c, r).x) * flip > 0 && nr >= 3 && nr <= ROWS - 4 : (nr - r) * flip > 0));
      if (!next.length) break;
      [c, r] = next[ri(next.length)];
    }
    if (path.length >= 3) {
      for (const [pc, pr] of path) g[pr][pc] = '~';
      for (let i = 1 + ri(2); i < path.length; i += 3 + ri(3)) g[path[i][1]][path[i][0]] = 'B';
    }
  }
  const bdirs = connectBridges(g);
  const place = (t, n) => {
    for (let i = 0, tries = 0; i < n && tries < 200; tries++) { const c = ri(COLS), r = ri(ROWS); if (free(c, r)) { g[r][c] = t; i++; } }
  };
  const clump = (t, n, size) => {
    for (let i = 0; i < n; i++) {
      let c = ri(COLS), r = ri(ROWS);
      for (let k = 1 + ri(size); k > 0; k--) {
        if (free(c, r)) g[r][c] = t;
        const nb = neighbors(c, r); [c, r] = nb[ri(nb.length)];
      }
    }
  };
  place('T', Math.round((2 + ri(3)) * scale));
  clump('F', Math.round((5 + ri(5)) * scale), 4);
  clump('H', Math.round((3 + ri(4)) * scale), 3);
  // All mark måste hänga ihop och båda sidor måste få plats
  if (groups(g, t => t !== '~').length !== 1) return false;
  for (const side of ['P', 'A']) if (ZONE[side].reduce((n, r) => n + g[r].filter(t => t !== '~').length, 0) < armySize() + 2) return false;
  MAP = g.map(row => row.join(''));
  mapSeed = Math.floor(R() * 1e9);
  OBJECTIVES = objs; BRIDGE_DIR = bdirs;
  return true;
}
// Positivt värde = terrängen gynnar spelaren, negativt = AI:n.
// Räknar skyddande terräng på egen planhalva och hur nära målen ligger.
function terrainEdge() {
  const mid = (ROWS - 1) / 2, val = { H: 1, T: 0.8, F: 0.5 };
  let edge = 0;
  for (let r = 0; r < ROWS; r++) {
    if (r === mid) continue;
    const w = Math.abs(r - mid) <= 2 ? 1 : 0.5;   // terräng nära mitten spelar störst roll
    for (let c = 0; c < COLS; c++) edge += (r > mid ? 1 : -1) * w * (val[ter(c, r)] || 0);
  }
  edge /= COLS / 13;
  const dist = { P: marchDist('P'), A: marchDist('A') };
  for (const [c, r] of OBJECTIVES) edge += (dist.A[key(c, r)] - dist.P[key(c, r)]) * 0.8;
  return edge;
}
// Marschkostnad från en sidas uppställningsområde till alla hexar (skog och by kostar extra)
function marchDist(side) {
  const d = {}, q = [];
  for (const r of ZONE[side]) for (let c = 0; c < COLS; c++) if (ter(c, r) !== '~') { d[key(c, r)] = 0; q.push([c, r]); }
  while (q.length) {
    const [c, r] = q.shift();
    for (const [nc, nr] of neighbors(c, r)) {
      const t = ter(nc, nr); if (t === '~') continue;
      const v = d[key(c, r)] + (t === 'F' || t === 'T' ? 1.5 : 1);
      if (!(d[key(nc, nr)] <= v)) { d[key(nc, nr)] = v; q.push([nc, nr]); }
    }
  }
  return d;
}
// Hur många förband den gynnade sidan avstår, högst cirka 15 % av armén
function handicapFor(edge) {
  const step = Math.abs(edge) < 2.5 ? 0 : Math.abs(edge) < 6 ? 0.08 : 0.15;
  return Math.min(armySize() - 1, Math.round(armySize() * step));
}
const isIn = (list, c, r) => list.some(([a, b]) => a === c && b === r);

// ---------- Speltillstånd ----------
// Globalt speltillstånd. phase är 'deploy', 'player', 'ai' eller 'over'.
let units, kills, ordersLeft, phase, over, sel, selMoves, selTargets, hover, busy, turnNo, fx, uid, objHolder, lastScore;
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
let usePics = store.get('ornar_pics') === '1';
const unitAt = (c, r) => units.find(u => u.c === c && u.r === r && u.str > 0);
const enemiesOf = side => units.filter(u => u.side !== side && u.str > 0);
const adjEnemy = (c, r, side) => neighbors(c, r).some(([nc, nr]) => { const u = unitAt(nc, nr); return u && u.side !== side; });
// "Blått infanteri" men "Blå skärmytslare" (en-ord)
const nameOf = u => (u.type === 'ski' ? sideCol(u.side).n : sideCol(u.side).adj) + ' ' + UT[u.type].n.toLowerCase();

// ---------- Färger och spelare ----------
// Arméernas färger kan väljas. hi/lo = toning, edge = kantlinje, ink = symbolfärg, plume = plym på bilderna.
const PALETTE = {
  blue: { n: 'Blå', adj: 'Blått', def: 'blå', hi: '#4468b8', lo: '#253f80', main: '#2f4f9a', edge: '#d7e0f7', dark: '#1c2f66', rgb: '47,79,154', plume: '#d63a2e', ink: '#fff', pip: '#ffe7a0' },
  red: { n: 'Röd', adj: 'Rött', def: 'röda', hi: '#c4473f', lo: '#8a2722', main: '#a8322d', edge: '#f6d6c8', dark: '#661512', rgb: '168,50,45', plume: '#ffffff', ink: '#fff', pip: '#ffe7a0' },
  green: { n: 'Grön', adj: 'Grönt', def: 'gröna', hi: '#45904f', lo: '#1f5a2a', main: '#2e7038', edge: '#d4ecd6', dark: '#123d1a', rgb: '46,112,56', plume: '#f2d24a', ink: '#fff', pip: '#ffe7a0' },
  white: { n: 'Vit', adj: 'Vitt', def: 'vita', hi: '#ffffff', lo: '#dcd6c6', main: '#f4f1e8', edge: '#2b2116', dark: '#2b2116', rgb: '120,112,90', plume: '#a8322d', ink: '#2b2116', pip: '#8a6a14', light: true, trim: '#8e949b', card: '#56616d' },
  black: { n: 'Svart', adj: 'Svart', def: 'svarta', hi: '#55555c', lo: '#1d1d22', main: '#2e2e33', edge: '#d0d0d6', dark: '#000', rgb: '46,46,51', plume: '#e8e0c8', ink: '#fff', pip: '#ffe7a0' },
  orange: { n: 'Orange', adj: 'Orange', def: 'orange', hi: '#e68f36', lo: '#a3561a', main: '#c46f22', edge: '#fbe1c4', dark: '#5a2f0a', rgb: '196,111,34', plume: '#2f4f9a', ink: '#fff', pip: '#fff3c0' },
  purple: { n: 'Lila', adj: 'Lila', def: 'lila', hi: '#8a5bb0', lo: '#4f2c70', main: '#6a4190', edge: '#ead8f6', dark: '#2c1342', rgb: '106,65,144', plume: '#f2d24a', ink: '#fff', pip: '#ffe7a0' },
  ...NATION_PAL,   // länder (js/nations.js)
};
const COLOR_KEYS = Object.keys(PALETTE).filter(k => !PALETTE[k].nation);
// USER_COLORS = det som valts på startskärmen (färg eller land). COLORS = det som gäller i slaget
// som pågår: de historiska slagen använder länderna som slogs där.
let USER_COLORS = { P: 'blue', A: 'red' };
try { const c = JSON.parse(store.get('ornar_colors')); if (c && PALETTE[c.P] && PALETTE[c.A] && c.P !== c.A) USER_COLORS = c; } catch (e) {}
let COLORS = { ...USER_COLORS }, SIDE_K = null;
const sideCol = side => SIDE_K ? SIDE_K[side] : PALETTE[COLORS[side]];
// Flaggor som visas vid kartans sidor: ländernas i historiska slag, annars bara om ett land är valt
const sideFlags = side => SCEN && SCEN.nat ? SCEN.nat[side] : PALETTE[COLORS[side]].nation ? [COLORS[side]] : [];
const battleColors = () => SCEN && SCEN.nat ? { P: SCEN.nat.P[0], A: SCEN.nat.A[0] } : USER_COLORS;
// Sätter färgerna och CSS-variablerna som sidopanelen, mobilraden och loggen använder
function setColors(c, refresh = true) {
  COLORS = c;
  const kP = PALETTE[c.P], kA = PALETTE[c.A];
  SIDE_K = { P: kP, A: colorsClash(kP, kA) ? invertedKit(kA) : kA };
  const root = document.documentElement.style;
  for (const side of ['P', 'A']) {
    const k = sideCol(side), x = side.toLowerCase();
    root.setProperty(`--${x}Hi`, k.hi); root.setProperty(`--${x}Lo`, k.lo); root.setProperty(`--${x}Main`, k.main);
    root.setProperty(`--${x}Ink`, k.ink); root.setProperty(`--${x}Text`, k.light || k.inv ? '#6b5f45' : k.main);
  }
  if (refresh && typeof updateUI === 'function' && units && MAP) { updateUI(); updateInfo(); }
}
// Två spelare vid samma dator, eller mot datorn. ACTIVE är sidan som just nu styrs av en människa.
let TWO_PLAYER = false, ACTIVE = 'P';
const isHuman = side => TWO_PLAYER || side === 'P';
const armyName = side => `${sideCol(side).def} armén`;
// Vad sidan kallas i texter: "Du"/"AI:n" mot datorn, annars arméns färg
const whoName = side => TWO_PLAYER ? armyName(side).replace(/^./, ch => ch.toUpperCase()) : side === 'P' ? 'Du' : 'AI:n';
const hitP = type => FACES.filter(f => f === hitFace(type) || f === 'sabre').length / FACES.length;
const inZone = (side, c, r) => ZONE[side].includes(r) && ter(c, r) !== '~';

// Vid start vänder sig förbanden mot fienden, snett in mot mitten
const startFace = (side, c) => side === 'P' ? (c <= (COLS - 1) / 2 ? 1 : 2) : (c <= (COLS - 1) / 2 ? 5 : 4);
function mkUnit(side, type, c, r) {
  return { id: uid++, side, type, c, r, str: UT[type].str, moved: false, moveDist: 0, attacked: false, activated: false, done: false, ax: null, ay: null,
    face: startFace(side, c), face0: startFace(side, c), byTurn: false, square: false };
}

// Automatisk uppställning: infanteri längst fram i mitten, artilleri bakom (gärna på kullar), kavalleri på flankerna.
// handicap = antal förband som sidan avstår (tas från den talrikaste typen)
function deploy(side, handicap = 0, counts = CFG) {
  const n = {}, midC = (COLS - 1) / 2;
  for (const t of UNIT_KEYS) n[t] = counts[t] || 0;
  for (let i = 0; i < handicap; i++) n[Object.keys(n).sort((a, b) => n[b] - n[a])[0]]--;
  const list = ['inf', 'art', 'ski', 'cav'].flatMap(t => Array(Math.max(0, n[t])).fill(t));
  const rows = ZONE[side];
  // depth: 0 = främsta raden (närmast fienden), sedan bakåt
  const depth = r => side === 'P' ? r - rows[0] : rows[rows.length - 1] - r, last = rows.length - 1;
  const pref = {
    inf: (c, r) => depth(r) * 3 + Math.abs(c - midC) * 0.6 + (ter(c, r) === 'F' || ter(c, r) === 'T' ? -0.8 : 0),
    // artilleriet näst längst fram (på två rader: bakre raden)
    art: (c, r) => Math.abs(depth(r) - Math.min(1, last)) * 1.5 + (depth(r) === 0 ? 1.5 : 0) + Math.abs(c - midC) * 0.4 + (ter(c, r) === 'H' ? -2 : 0) + (ter(c, r) === 'F' ? 2 : 0),
    cav: (c, r) => (depth(r) === 0 ? 2 : 0) + (midC - Math.abs(c - midC)) * 0.6 + (ter(c, r) === 'F' || ter(c, r) === 'T' ? 2 : 0),
    // Skärmytslare längst fram, gärna i skog
    ski: (c, r) => depth(r) * 2.5 + Math.abs(c - midC) * 0.3 + (ter(c, r) === 'F' ? -1.5 : 0),
  };
  for (const type of list) {
    let best = null, bv = 1e9;
    for (const r of rows) for (let c = 0; c < COLS; c++) {
      if (!inZone(side, c, r) || unitAt(c, r)) continue;
      const v = pref[type](c, r) + Math.random() * 1.2;
      if (v < bv) { bv = v; best = [c, r]; }
    }
    if (best) units.push(mkUnit(side, type, best[0], best[1]));
  }
}

// Nytt slag: ny karta, nya trupper och uppställningsfas
// Nytt slag. real = verklig plats (realmap.js), scen = historiskt slag (scenarios.js), annars slumpad karta.
let SCEN = null, EDIT = null;   // EDIT: kartredigering före slaget (js/editor.js)
function parseScenario(sc) {
  const objs = [], map = sc.map.map((row, r) => [...row].map((ch, c) => {
    if (/[thfo]/.test(ch)) { objs.push([c, r]); return ch === 'o' ? '.' : ch.toUpperCase(); }
    return ch;
  }).join(''));
  return { map, objs };
}
function init(real, scen) {
  uid = 0; units = []; kills = { P: 0, A: 0 }; over = false; sel = null; selMoves = null; selTargets = [];
  busy = false; turnNo = 1; fx = []; aiIdle = 0; lastScore = { P: 0, A: 0 };
  REAL = real || null; SCEN = scen || null; ACTIVE = 'P'; EDIT = null;
  setColors(battleColors(), false);
  if (REAL) setGeometry(REAL.cols, REAL.rows); else if (SCEN) setGeometry(SCEN.cols, SCEN.rows); else setGeometry(CFG.cols, CFG.rows);
  hover = null;
  applySize();
  // Order och segergräns följer arméns storlek (10 förband ger 4 order och 6 medaljer)
  BRIDGE_DIR = {};
  if (REAL) { MAP = REAL.map.slice(); OBJECTIVES = REAL.objectives.map(o => o.slice()); mapSeed = REAL.seed; }
  else if (SCEN) { const p = parseScenario(SCEN); MAP = p.map; OBJECTIVES = p.objs; mapSeed = SCEN.id.length * 7919; }
  else genMap();
  buildTerrain();
  document.getElementById('ovSame').style.display = REAL || SCEN ? '' : 'none';
  const edge = REAL || SCEN ? 0 : terrainEdge(), hc = handicapFor(edge);
  if (SCEN) { deploy('A', 0, SCEN.army.A); deploy('P', 0, SCEN.army.P); }
  else { deploy('A', edge < 0 ? hc : 0); deploy('P', edge > 0 ? hc : 0); }
  setOrdersAndWin();
  objHolder = OBJECTIVES.map(() => null);
  document.getElementById('log').innerHTML = '';
  document.getElementById('dice').innerHTML = '<div class="dh">Tärningar visas här.</div>';
  document.getElementById('overlay').style.display = 'none';
  if (REAL) log(`${REAL.name}! Slagfältet bygger på verklig karta och höjddata.`, 'sys');
  if (SCEN) log(`Slaget vid ${SCEN.name} ${SCEN.year}. ${SCEN.desc}`, 'sys');
  log(`Nytt slagfält! ${TWO_PLAYER ? sideCol('P').n + ' sida ställer upp först' : 'Ställ upp dina trupper'} i det markerade området. Under kartan kan du också ändra terrängen och lägga till trupper.`, 'sys');
  if (hc) log(`Terrängen gynnar ${edge > 0 ? (TWO_PLAYER ? armyName('P') + ', som' : 'dig, så du') : (TWO_PLAYER ? armyName('A') + ', som' : 'AI:n, så den')} får ${hc} förband färre.`, 'sys');
  phase = 'deploy';
  clearUndo(); updateEditBar(); updateUI(); updateInfo();
}

// Order per drag och segergräns följer arméns storlek (RULES.battle anger värdet vid 10 förband)
// Arméns storlek räknas på den största sidan på planen (efter handikapp och egna tillägg)
function setOrdersAndWin() {
  const n = units && units.length ? Math.max(...['P', 'A'].map(sd => units.filter(u => u.side === sd).length)) : armySize();
  ORDERS = Math.max(1, Math.min(20, Math.round(n * RULES.battle.ordersPer10 / 10)));
  WIN = Math.max(Math.min(OBJECTIVES ? OBJECTIVES.length : 3, 5) + 1, Math.min(30, Math.round(n * RULES.battle.winPer10 / 10)));
  document.querySelectorAll('.nOrders').forEach(e => e.textContent = ORDERS);
  document.querySelectorAll('.nWin').forEach(e => e.textContent = WIN);
}
// Anropas av regelvyn när ett värde ändrats: slaget som pågår följer de nya reglerna direkt
function rulesChanged(what) {
  buildFaces();
  for (const u of units) u.str = Math.min(u.str, RULES.units[u.type].str);
  if (what === 'battle' || what === 'all') { const before = ORDERS; setOrdersAndWin(); if (phase === 'player') ordersLeft = Math.max(0, ordersLeft + ORDERS - before); }
  if (sel && phase === 'player') select(sel);
  if (what === 'terrain' || what === 'all') buildTerrain();
  updateUI(); updateInfo();
}

function startBattle() {
  if (phase !== 'deploy') return;
  sel = null; EDIT = null; updateEditBar();
  // Två spelare: röda sidan ställer upp efter blå
  clearUndo();
  if (TWO_PLAYER && ACTIVE === 'P') { ACTIVE = 'A'; log(`${whoName('A')} ställer upp sina trupper.`, 'sys'); updateUI(); updateInfo(); return; }
  setOrdersAndWin();
  log(TWO_PLAYER ? `Slaget börjar! ${whoName('P')} har första draget.` : 'Slaget börjar! Du har första draget.', 'sys');
  startPlayerTurn('P');
  updateEditBar();
}

function resetFlags(side) {
  for (const u of units) if (u.side === side) Object.assign(u, { face0: u.face, byTurn: false, moved: false, moveDist: 0, attacked: false, activated: false, done: false, backStep: false });
}

// ---------- Regler ----------
// Bredd-först-sökning över hexar förbandet kan nå i detta drag.
// Skog, by eller att hamna intill en fiende stoppar vidare rörelse.
// Returnerar en Map "c,r" -> { d: antal steg, prev: föregående hex }.
function reachable(u) {
  const res = new Map();
  res.set(key(u.c, u.r), { d: 0, prev: null, c: u.c, r: u.r, stop: false });
  if (u.square) return res;   // fyrkanten står still
  let frontier = [[u.c, u.r]];
  for (let d = 1; d <= UT[u.type].move; d++) {
    const nf = [];
    for (const [c, r] of frontier) {
      if (res.get(key(c, r)).stop) continue;
      for (const [nc, nr] of neighbors(c, r)) {
        const k = key(nc, nr);
        if (res.has(k)) continue;
        const t = ter(nc, nr);
        if (t === '~' || unitAt(nc, nr)) continue;
        const stop = !!(RULES.terrain[t] && RULES.terrain[t].stopsMove) || adjEnemy(nc, nr, u.side);
        res.set(k, { d, prev: key(c, r), c: nc, r: nr, stop });
        nf.push([nc, nr]);
      }
    }
    frontier = nf;
  }
  return res;
}
// Bygger vägen baklänges från målhexen via prev-länkarna
function pathTo(reach, k) {
  const path = [];
  let n = reach.get(k);
  while (n && n.prev !== null) { path.unshift([n.c, n.r]); n = reach.get(n.prev); }
  return path;
}
// Får förbandet fortfarande anfalla, givet hur långt det har gått?
// Den som går in i skog eller by (RULES.terrain.X.noFireAfterMove) får inte strida samma drag.
const firesAfter = (type, d, c, r) => d <= UT[type].fireMove && !(d > 0 && RULES.terrain[ter(c, r)] && RULES.terrain[ter(c, r)].noFireAfterMove);
const canFire = u => !u.attacked && firesAfter(u.type, u.moveDist, u.c, u.r);
const fireLevel = (u, c, r) => u.type === 'art' ? hexLevel(c, r) : -1;
// Möjliga mål. Står man intill en fiende får man bara anfalla de intilliggande.
function targetsFrom(u, c, r) {
  const en = enemiesOf(u.side);
  const adj = en.filter(e => hexDist(c, r, e.c, e.r) === 1);
  if (adj.length) return adj;
  const rng = UT[u.type].dice.length;
  const level = fireLevel(u, c, r);
  const dice = UT[u.type].dice;
  return en.filter(e => { const d = hexDist(c, r, e.c, e.r); return d <= rng && dice[d - 1] > 0 && hasLOS(c, r, e.c, e.r, level); });
}
// Tärningsavdrag beroende på målets terräng
// defType: skärmytslare i skog m.m. får extra skydd (RULES.terrain.X.skiExtra); byar skyddar extra mot artilleri (artExtra)
function terrainMod(attType, ac, ar, dc, dr, defType) {
  const t = ter(dc, dr), R = RULES.terrain[t];
  if (!R || (t === 'H' && ter(ac, ar) === 'H')) return 0;
  return (attType === 'cav' ? R.cavMod : R.mod) + (defType === 'ski' ? R.skiExtra || 0 : 0) + (attType === 'art' ? R.artExtra || 0 : 0);
}
// Riktning: face är ett index i DIRS, 60° mellan varje. Skärmvinkeln är −60° · face.
const faceAngle = f => -60 * f;
function faceToward(c1, r1, c2, r2) {
  const a = center(c1, r1), b = center(c2, r2);
  return ((Math.round(-Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI / 60) % 6) + 6) % 6;
}
// Vinkeln (0–180°) mellan ett förbands riktning och linjen mot en annan hex
function offAngle(face, c1, r1, c2, r2) {
  const a = center(c1, r1), b = center(c2, r2);
  const d = Math.abs(Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI - faceAngle(face)) % 360;
  return d > 180 ? 360 - d : d;
}
// Anfallaren: rakt fram, vinklad eller bakvänd (RULES.aim)
const AIM_KEYS = ['straight', 'angled', 'back'], AIM_NAME = ['rakt mot målet', 'vinklad', 'bakvänd'];
function aimIdx(face, ac, ar, dc, dr) { const o = offAngle(face, ac, ar, dc, dr); return o < 31 ? 0 : o < 91 ? 1 : 2; }
function aimMod(face, ac, ar, dc, dr) { return RULES.aim[AIM_KEYS[aimIdx(face, ac, ar, dc, dr)]]; }
// Försvararen: var träffas den? 0 = framifrån, 1 = främre flank, 2 = bakre flank, 3 = ryggen.
// Tärningsbonusen beror på anfallarens typ (RULES.flank).
const SIDE_NAME = ['framifrån', 'i främre flanken', 'i bakre flanken', 'i ryggen'];
function flankSide(face, dc, dr, ac, ar) { const o = offAngle(face, dc, dr, ac, ar); return o < 31 ? 0 : o < 91 ? 1 : o < 151 ? 2 : 3; }
const flankBonus = (attType, side) => RULES.flank[attType][side] || 0;
function flankMod(attType, face, dc, dr, ac, ar) { return flankBonus(attType, flankSide(face, dc, dr, ac, ar)); }
const aimTxt = (face, ac, ar, dc, dr) => `${AIM_NAME[aimIdx(face, ac, ar, dc, dr)]} ${sgn(aimMod(face, ac, ar, dc, dr))}`;
const flankTxt = (attType, face, dc, dr, ac, ar) => { const s2 = flankSide(face, dc, dr, ac, ar); return `målet träffas ${SIDE_NAME[s2]} ${sgn(flankBonus(attType, s2))}`; };
// Kortaste vridningen mellan två riktningar, −2 till 3 steg
const turnDiff = (from, to) => { const d = (to - from + 6) % 6; return d > 3 ? d - 6 : d; };
// Ett steg rakt bakåt: förbandet får sedan vrida sig upp till RULES.move.backStepTurn steg (3 = 180°), oavsett typ
const turnLimit = u => u.backStep ? Math.max(UT[u.type].turn, RULES.move.backStepTurn) : UT[u.type].turn;
function canTurnTo(u, f) { return phase === 'deploy' || (!u.square && Math.abs(turnDiff(u.face0, f)) <= turnLimit(u)); }
// Fyrkant (RULES.square): anfaller åt alla håll med samma värde, och träffas aldrig i flank eller rygg
function diceFor(a, ac, ar, d) {
  const n = UT[a.type].dice[hexDist(ac, ar, d.c, d.r) - 1] || 0;
  if (!n) return 0;
  const aim = a.square ? RULES.square.attack : aimMod(a.face, ac, ar, d.c, d.r);
  let side = d.square ? RULES.square.defense + (a.type === 'cav' ? RULES.square.vsCav : 0) : flankMod(a.type, d.face, d.c, d.r, ac, ar);
  // Ett förband som inte har någon tärning kvar efter terräng och egen riktning kan inte få några
  // tillbaka för att målet är vänt fel – bara minsta antalet tärningar gäller då
  const pre = n + terrainMod(a.type, ac, ar, d.c, d.r, d.type) + aim + chargeBonus(a);
  if (pre <= 0 && side > 0) side = 0;
  a.flankLost = pre <= 0 && !d.square && flankMod(a.type, d.face, d.c, d.r, ac, ar) > 0;   // för infotexten
  return Math.max(RULES.combat.minDice, pre + side);
}
// Kavallerichock: kavalleri som har ridit minst RULES.charge.minMove steg detta drag och stannat
// intill en fiende får extra tärningar
const charging = a => a.type === 'cav' && !a.square && a.moveDist >= RULES.charge.minMove && adjEnemy(a.c, a.r, a.side);
const chargeBonus = a => charging(a) ? RULES.charge.dice : 0;
const canSquare = u => u.type === 'inf';
// Intilliggande egna förband (max 2 räknas) gör att förbandet lättare står emot ⚑
const supportOf = u => Math.min(2, neighbors(u.c, u.r).filter(([c, r]) => { const f = unitAt(c, r); return f && f !== u && f.side === u.side; }).length);
const holdP = n => n >= 2 ? RULES.support.two / 100 : n === 1 ? RULES.support.one / 100 : 0;
// Reträtt går mot den egna kanten, helst till en hex som inte gränsar till fiender
function retreatHex(u) {
  const dr = u.side === 'P' ? 1 : -1;
  const opts = neighbors(u.c, u.r).filter(([c, r]) => r === u.r + dr && ter(c, r) !== '~' && !unitAt(c, r));
  if (!opts.length) return null;
  opts.sort((a, b) => adjEnemy(a[0], a[1], u.side) - adjEnemy(b[0], b[1], u.side));
  return opts[0];
}
// Medaljer = utslagna fiender + mål man står på just nu
const objCount = side => OBJECTIVES.filter(([c, r]) => { const u = unitAt(c, r); return u && u.side === side; }).length;
const score = side => kills[side] + objCount(side);
// Visar en popup när ett mål byter ägare
function checkObjectives() {
  OBJECTIVES.forEach(([c, r], i) => {
    const u = unitAt(c, r), h = u ? u.side : null;
    if (h !== objHolder[i]) {
      if (h) { pop(c, r, '★ +1 medalj', '#ffd24a', -34); log(`${whoName(h)} tar ett medaljmål!`, h); }
      else if (objHolder[i]) pop(c, r, '★ −1', '#ddd', -34);
      objHolder[i] = h;
    }
  });
}
function checkWin() {
  if (over) return true;
  const p = score('P'), a = score('A');
  const pAlive = units.some(u => u.side === 'P'), aAlive = units.some(u => u.side === 'A');
  if (p >= WIN || !aAlive) { endGame('P'); return true; }
  if (a >= WIN || !pAlive) { endGame('A'); return true; }
  return false;
}
function endGame(w) {
  over = true; phase = 'over'; sel = null; updateUI();
  if (TWO_PLAYER) log(`${whoName(w).toUpperCase()} SEGRAR!`, 'sys');
  else log(w === 'P' ? 'SEGER! Fienden flyr fältet.' : 'NEDERLAG. Dina trupper är slagna.', 'sys');
  setTimeout(() => {
    document.getElementById('ovTitle').textContent = TWO_PLAYER ? `${sideCol(w).n} seger!` : w === 'P' ? 'Seger!' : 'Nederlag';
    document.getElementById('ovText').textContent = TWO_PLAYER
      ? `Medaljer: ${armyName('P')} ${score('P')} – ${armyName('A')} ${score('A')} efter ${turnNo} drag.`
      : `Medaljer: du ${score('P')} – AI ${score('A')} efter ${turnNo} drag.`;
    document.getElementById('overlay').style.display = 'flex';
  }, 900);
}

// ---------- Strid ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
function pop(c, r, text, color, dy = -10) { const p = center(c, r); fx.push({ type: 'pop', x: p.x, y: p.y + dy, text, color, t0: performance.now() }); }

async function eliminate(d, bySide) {
  d.str = 0;
  units = units.filter(u => u !== d);
  kills[bySide]++;
  const p = center(d.c, d.r);
  fx.push({ type: 'boom', x: p.x, y: p.y, t0: performance.now() });
  pop(d.c, d.r, 'Utslagen! ⚔ +1 medalj', '#ffd24a');
  log(`${nameOf(d)} är utslaget! (+1 medalj)`, bySide);
  if (sel === d) sel = null;
  checkObjectives();
  await sleep(350);
}

// Anfall – försvararen slår inte tillbaka, den får svara på sitt eget drag.
async function attack(a, d) {
  if (over || a.str <= 0 || d.str <= 0) return;
  const n = diceFor(a, a.c, a.r, d);
  if (!n) return;
  const melee = hexDist(a.c, a.r, d.c, d.r) === 1;
  const rolls = Array.from({ length: n }, () => FACES[Math.floor(Math.random() * 6)]);
  const hits = rolls.filter(f => f === hitFace(d.type) || f === 'sabre').length;
  let flags = rolls.filter(f => f === 'flag').length;
  await attackAnimation(a, d, melee, hits);
  showDice(a, d, rolls);
  await sleep(350);
  const fs = d.square ? 0 : flankSide(d.face, d.c, d.r, a.c, a.r);
  if (fs) pop(d.c, d.r, ['', 'I flanken!', 'Bakifrån i flanken!', 'I ryggen!'][fs], '#ffb347', -30);
  else if (chargeBonus(a)) pop(d.c, d.r, 'Chock!', '#ffb347', -30);
  log(`${nameOf(a)} → ${nameOf(d).toLowerCase()}${d.square ? ' i fyrkant' : fs ? ' ' + SIDE_NAME[fs] : ''}${chargeBonus(a) ? ' (chock)' : ''}: ${n} tärn., ${hits} träff${flags ? `, ${flags}⚑` : ''}`, a.side);
  if (hits > 0) { d.str -= hits; pop(d.c, d.r, '−' + hits, '#ff5a3c'); }
  else if (!flags) pop(d.c, d.r, 'Miss', '#f4f0e0');
  const oc = d.c, or = d.r;
  let gone = false, retreated = false;
  if (d.str <= 0) { await eliminate(d, a.side); gone = true; }
  else if (flags > 0) {
    const ign = Math.min(flags, (RULES.terrain[ter(d.c, d.r)] || {}).ignoreFlags || 0);
    if (ign) { flags -= ign; log(`${nameOf(d)} håller ställningen (ignorerar ${ign} ⚑)`, d.side); }
    // Stöd från grannar: varje ⚑ ignoreras med 1/3 (en granne) eller 2/3 (två eller fler) chans
    const sup = supportOf(d);
    if (sup && flags > 0) {
      let held = 0;
      for (let i = 0; i < flags; i++) if (Math.random() < holdP(sup)) held++;
      if (held) {
        flags -= held;
        pop(d.c, d.r, 'Står fast!', '#cfe0ff', -30);
        log(`${nameOf(d)} får stöd av ${sup === 1 ? 'ett grannförband' : 'två grannförband'} och står emot ${held} ⚑`, d.side);
      }
    }
    for (let i = 0; i < flags; i++) {
      const dest = retreatHex(d);
      if (dest) {
        await animateMove(d, [dest], true); retreated = true;
        if (!d.square) d.face = d.face0 = faceToward(d.c, d.r, a.c, a.r);   // backar undan med fronten mot anfallaren
      }
      else {
        d.str--; pop(d.c, d.r, '−1', '#ff5a3c');
        log(`${nameOf(d)} kan inte retirera och förlorar styrka`, d.side);
        if (d.str <= 0) { await eliminate(d, a.side); gone = true; break; }
      }
    }
    if (retreated && !gone) log(`${nameOf(d)} retirerar`, d.side);
  }
  updateUI();
  if (checkWin()) return;
  if (RULES.combat.cavAdvance && melee && a.type === 'cav' && (gone || retreated) && !unitAt(oc, or)) {
    await sleep(200); await animateMove(a, [[oc, or]]);
    log(`${nameOf(a)} rycker fram`, a.side); updateUI(); checkWin();
  }
}

// Anfallet i tre steg: siktpil, skott (eller stöt i närstrid) och eld på målet.
// AI:ns siktpil visas längre så att spelaren hinner se vem som anfaller vem.
async function attackAnimation(a, d, melee, hits) {
  const A = center(a.c, a.r), D = center(d.c, d.r), now = () => performance.now();
  const base = { x1: A.x, y1: A.y, x2: D.x, y2: D.y, side: a.side };
  const slow = !isHuman(a.side) || TWO_PLAYER;   // datorns anfall (och motspelarens) visas längre
  fx.push({ ...base, type: 'aim', t0: now(), life: slow ? 1.5 : 1.1 });
  await sleep(slow ? 750 : 400);
  if (melee) {
    // Anfallaren gör en stöt mot målet och drar sig tillbaka
    const mid = { x: A.x + (D.x - A.x) * 0.42, y: A.y + (D.y - A.y) * 0.42 };
    await tween(a, A, mid, 150);
    fx.push({ ...base, type: 'clash', t0: now() });
    fx.push({ type: 'fire', x: D.x, y: D.y, t0: now(), big: hits > 0, seed: Math.random() * 1e6 });
    d.shake = now();
    await tween(a, mid, A, 180);
    a.ax = a.ay = null;
  } else {
    const dur = a.type === 'art' ? 420 : 280;
    fx.push({ ...base, type: 'flash', t0: now(), art: a.type === 'art' });
    fx.push({ ...base, type: 'ball', t0: now(), dur: dur / 1000, art: a.type === 'art' });
    await sleep(dur);
    fx.push({ type: 'fire', x: D.x, y: D.y, t0: now(), big: a.type === 'art' || hits > 0, seed: Math.random() * 1e6 });
    d.shake = now();
  }
  await sleep(150);
}

// Mjuk förflyttning (ease-in-out). ax/ay används vid ritning medan animationen pågår.
function tween(u, from, to, dur) {
  return new Promise(res => {
    const t0 = performance.now();
    function step(now) {
      const t = Math.min(1, (now - t0) / dur), e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      u.ax = from.x + (to.x - from.x) * e; u.ay = from.y + (to.y - from.y) * e;
      if (t < 1) requestAnimationFrame(step); else res();
    }
    requestAnimationFrame(step);
  });
}
// Förbandet vänder sig dit det går. Vid reträtt (keepFace) backar det med fronten kvar.
async function animateMove(u, path, keepFace) {
  for (const [c, r] of path) {
    if (!keepFace) u.face = faceToward(u.c, u.r, c, r);
    await tween(u, center(u.c, u.r), center(c, r), 190);
    u.c = c; u.r = r;
  }
  u.ax = u.ay = null;
  u.face0 = u.face;
  checkObjectives(); updateUI();
}

// ---------- Spelarens drag ----------
function startPlayerTurn(side = 'P') {
  ACTIVE = side;
  resetFlags(side);
  ordersLeft = ORDERS; phase = 'player'; sel = null;
  clearUndo(); updateUI();
  if (TWO_PLAYER) { pop((COLS - 1) >> 1, (ROWS - 1) >> 1, `${whoName(side)}s tur`, sideCol(side).hi, 0); log(`Drag ${turnNo} – ${armyName(side)}s tur.`, side); }
}
// Får spelaren välja förbandet? Ett förband förbrukar en order första gången det agerar.
function canAct(u) {
  if (u.side !== ACTIVE || u.attacked) return false;
  if (!u.activated && ordersLeft <= 0) return false;
  return true;   // ett flyttat förband kan fortfarande vridas
}
function select(u) {
  sel = u;
  selMoves = u.moved ? null : reachable(u);
  selTargets = canFire(u) ? targetsFrom(u, u.c, u.r) : [];
  updateInfo();
}
function deselect() { sel = null; selMoves = null; selTargets = []; updateInfo(); }
// Vrid valt förband. Fritt under uppställningen, annars högst UT.turn steg från utgångsläget.
// Vrids förbandet tillbaka innan det gjort något annat får man ordern åter.
function turnTo(f) {
  if (!sel || busy || over || sel.side !== ACTIVE || sel.attacked || (phase !== 'deploy' && phase !== 'player')) return;
  f = ((f % 6) + 6) % 6;
  if (f === sel.face) return;
  if (!canTurnTo(sel, f)) { pop(sel.c, sel.r, sel.square ? 'Fyrkanten vrids inte' : 'Kan inte vridas mer', '#f4f0e0', -30); return; }
  pushUndo('turn', sel);
  if (phase === 'deploy') sel.face = sel.face0 = f;
  else {
    if (!sel.activated) { activate(sel); sel.byTurn = true; }
    sel.face = f;
    if (sel.byTurn && !sel.moved && f === sel.face0) { sel.activated = false; sel.byTurn = false; ordersLeft++; }
  }
  updateUI(); updateInfo();
}
// Högerklick: vrid så långt det går mot den hexen
function turnToward(h) {
  const want = faceToward(sel.c, sel.r, h.c, h.r);
  if (canTurnTo(sel, want)) { turnTo(want); return; }
  const m = turnLimit(sel) * Math.sign(turnDiff(sel.face0, want));
  turnTo(sel.face0 + m);
}
function activate(u) { if (!u.activated) { u.activated = true; ordersLeft--; } }

// ---------- Ångra ----------
// Ögonblicksbilder före varje flytt, vridning och fyrkant (och kartändring före slaget).
// Ett anfall kan inte ångras – tärningarna är kastade – så då töms listan.
let undoStack = [];
function pushUndo(tag, u) {
  const top = undoStack[undoStack.length - 1];
  if (tag === 'turn' && top && top.tag === 'turn' && top.id === (u && u.id)) return;   // flera vridningar i rad = ett steg
  undoStack.push({ tag, id: u && u.id, units: units.map(x => ({ ...x })), ordersLeft, MAP: MAP.slice(), BR: { ...BRIDGE_DIR }, OBJ: OBJECTIVES.map(o => o.slice()), objHolder: objHolder ? objHolder.slice() : null });
  if (undoStack.length > 60) undoStack.shift();
  updateUndo();
}
function clearUndo() { undoStack = []; updateUndo(); }
function undo() {
  if (busy || over || !undoStack.length || (phase !== 'player' && phase !== 'deploy')) return;
  const s0 = undoStack.pop(), mapChanged = s0.MAP.join() !== MAP.join() || JSON.stringify(s0.BR) !== JSON.stringify(BRIDGE_DIR);
  units = s0.units; ordersLeft = s0.ordersLeft; MAP = s0.MAP; BRIDGE_DIR = s0.BR; OBJECTIVES = s0.OBJ; objHolder = s0.objHolder;
  for (const u of units) { u.ax = u.ay = null; delete u.shake; }
  if (mapChanged) buildTerrain();
  if (phase === 'deploy') setOrdersAndWin();
  const u = units.find(x => x.id === s0.id);
  sel = null; selMoves = null; selTargets = [];
  if (u && phase === 'player' && canAct(u)) select(u);
  else if (u && phase === 'deploy' && !EDIT) sel = u;
  if (typeof updateEditBar === 'function') updateEditBar();
  updateUI(); updateInfo(); updateUndo();
}
function updateUndo() {
  const off = !undoStack.length || busy || over || (phase !== 'player' && phase !== 'deploy');
  for (const id of ['undoBtn', 'hUndo']) { const b = document.getElementById(id); if (b) b.disabled = off; }
}

// ---------- Fyrkant ----------
// Bilda eller bryt fyrkant: kostar en order och är förbandets hela drag (fritt under uppställningen)
function toggleSquare() {
  const u = sel;
  if (!u || busy || over || !canSquare(u) || u.side !== ACTIVE || EDIT) return;
  if (phase === 'deploy') { pushUndo('square', u); u.square = !u.square; updateUI(); updateInfo(); return; }
  if (phase !== 'player' || !canAct(u) || u.moved || u.attacked || u.moveDist > 0 || (u.activated && !u.byTurn)) return;
  pushUndo('square', u);
  if (u.byTurn) { u.face = u.face0; }
  activate(u); u.square = !u.square; u.moved = true; u.attacked = true; u.done = true;
  log(`${nameOf(u)} ${u.square ? 'bildar fyrkant' : 'bryter fyrkanten'}.`, u.side);
  deselect(); updateUI();
}

// Uppställning: flytta till tom hex i zonen, eller byt plats med ett annat eget förband
function onDeployClick(h) {
  const u = unitAt(h.c, h.r);
  if (sel) {
    if (u === sel) { turnTo(sel.face - 1); return; }   // klick/tryck på valt förband vrider det medurs
    if (u && u.side === ACTIVE) { sel = u; updateInfo(); return; }   // annat eget förband: välj det (byter inte plats)
    if (!u && inZone(ACTIVE, h.c, h.r)) { pushUndo('place', sel); sel.c = h.c; sel.r = h.r; updateInfo(); return; }
  }
  if (u && u.side === ACTIVE) { sel = u; updateInfo(); } else { deselect(); if (!u) popPlaceName(h); }
}

// Klick under spelarens drag: anfall valt mål, flytta, eller välj ett förband
async function onClick() {
  const h = hover;
  if (phase === 'deploy') { if (EDIT) return; if (h) onDeployClick(h); else deselect(); return; }   // redigering sköts av editor.js
  if (phase !== 'player' || busy || over) return;
  if (!h) { deselect(); return; }
  const u = unitAt(h.c, h.r);
  if (sel) {
    if (u && u.side !== ACTIVE && selTargets.includes(u)) {
      busy = true; activate(sel); const a = sel;
      a.attacked = true; a.moved = true; a.done = true; deselect(); clearUndo(); updateUI();
      await attack(a, u);
      busy = false; updateUI(); updateUndo(); return;
    }
    const k = key(h.c, h.r);
    if (!u && selMoves && selMoves.has(k) && selMoves.get(k).d > 0) {
      pushUndo('move', sel);
      busy = true; const a = sel; activate(a);
      const d = selMoves.get(k).d, path = pathTo(selMoves, k);
      const back = d === 1 && faceToward(a.c, a.r, h.c, h.r) === (a.face + 3) % 6;   // ett steg rakt bakåt
      selMoves = null; selTargets = []; updateUI();
      await animateMove(a, path);
      a.moved = true; a.moveDist = d; a.backStep = back;
      busy = false; updateUndo();
      if (checkWin()) return;
      select(a);   // kvar som valt, så att det kan vridas
      if (!selTargets.length) a.done = true;
      updateUI(); return;
    }
  }
  if (u && canAct(u)) select(u); else { deselect(); if (!u) popPlaceName(h); }
}

// "Avsluta drag": startar slaget under uppställningen, annars får AI:n sitt drag
async function endPlayerTurn() {
  if (phase === 'deploy') { startBattle(); return; }
  if (phase !== 'player' || busy || over) return;
  deselect();
  if (TWO_PLAYER) {
    if (ACTIVE === 'P') startPlayerTurn('A');
    else { turnNo++; startPlayerTurn('P'); }
    return;
  }
  phase = 'ai'; clearUndo(); updateUI();
  await aiTurn();
  if (over) return;
  turnNo++;
  startPlayerTurn();
}

// ---------- AI ----------
// AI:n provar varje förband på varje nåbar hex och väljer det drag som ger störst
// förbättring (anfallsvärde + positionsvärde), en gång per order.
// aiIdle räknar drag utan strid och gör AI:n gradvis mer offensiv.
let aiIdle = 0;
// Hur bra är det att stå på (c, r)? Plus för skyddande terräng och mål, minus för
// fiendens hot, och en dragning framåt mot fiender och mål. agg > 1 gör AI:n djärvare.
function posValue(u, c, r, agg) {
  let v = 0;
  const t = ter(c, r);
  if (t === 'F' || t === 'T') v += u.type === 'ski' ? 0.6 - (RULES.terrain[t].skiExtra || 0) * 0.4 : 0.6;
  if (t === 'H') v += 0.5;
  if (isObj(c, r)) v += u.type === 'art' ? 1.0 : 2.2;
  let threat = 0;
  const en = enemiesOf(u.side);
  for (const e of en) {
    const d = hexDist(e.c, e.r, c, r), T = UT[e.type];
    if (d > T.fireMove + T.dice.length) continue;
    const near = Math.max(1, d - T.fireMove);
    const n = Math.max(1, T.dice[near - 1] + terrainMod(e.type, e.c, e.r, c, r, u.type));
    threat += n * hitP(u.type);
  }
  const frailty = 1 + (UT[u.type].str - u.str) * 0.35;
  v -= threat * 0.32 * frailty / agg;
  let nearE = 99; for (const e of en) nearE = Math.min(nearE, hexDist(e.c, e.r, c, r));
  const openObj = OBJECTIVES.filter(([oc, or]) => { const x = unitAt(oc, or); return !x || x.side !== u.side || x === u; });
  let nearO = 0; if (openObj.length) nearO = Math.min(...openObj.map(([oc, or]) => hexDist(oc, or, c, r)));
  if (u.type === 'art') v -= Math.abs(nearE - 3) * 0.3;
  else if (u.type === 'ski') v -= Math.abs(nearE - 3) * 0.22 + nearO * 0.1 * agg;   // skärmytslare håller avstånd
  else v -= (nearE * 0.12 + nearO * 0.16) * agg;
  // Grannar i samma armé ger stöd mot reträtt
  let friends = 0;
  for (const [nc, nr] of neighbors(c, r)) { const f = unitAt(nc, nr); if (f && f.side === u.side && f !== u) friends++; }
  v += Math.min(2, friends) * 0.15;
  return v;
}
// Förväntade träffar, med bonus för skadade mål, troliga utslag och fiender på mål
function attackValue(a, t) {
  const n = diceFor(a, a.c, a.r, t);
  const exp = n * hitP(t.type);
  let v = exp * (1 + (UT[t.type].str - t.str) * 0.2) + n / 6 * 0.35;
  if (exp >= t.str * 0.85) v += 1.6;
  if (isObj(t.c, t.r)) v += 0.5;
  return v;
}
// Hur bra är riktningen? Helst rakt mot närmaste fiender, aldrig med ryggen till.
function faceValue(u, c, r, face, en) {
  let v = 0;
  for (const e of en) {
    const d = hexDist(c, r, e.c, e.r);
    if (d > 6) continue;
    v += (aimMod(face, c, r, e.c, e.r) * 0.12 - flankMod(e.type, face, c, r, e.c, e.r) * hitP(u.type) * 0.5) / Math.max(1, d - 1);
  }
  return v;
}
function aiBestPlan(used) {
  const agg = 1 + Math.max(0, score('P') - score('A')) * 0.15 + Math.min(turnNo, 10) * 0.03 + aiIdle * 0.3 + (score('A') >= WIN - 2 ? 0.4 : 0);
  let best = null;
  const en = enemiesOf('A');
  for (const u of units.filter(x => x.side === 'A' && !used.has(x))) {
    const oc = u.c, or = u.r, of = u.face, b = UT[u.type].turn;
    const base = posValue(u, oc, or, agg) + faceValue(u, oc, or, of, en);
    const reach = reachable(u);
    for (const [k, e] of reach) {
      const from = e.prev ? reach.get(e.prev) : null;
      const f0 = from ? faceToward(from.c, from.r, e.c, e.r) : of;
      u.c = e.c; u.r = e.r; u.moveDist = e.d;
      const pos = posValue(u, e.c, e.r, agg);
      const tgts = firesAfter(u.type, e.d, e.c, e.r) ? targetsFrom(u, e.c, e.r) : [];
      for (let o = -b; o <= b; o++) {
        u.face = (f0 + o + 6) % 6;
        let atk = 0, tgt = null;
        for (const t of tgts) { const v = attackValue(u, t); if (v > atk) { atk = v; tgt = t; } }
        const gain = atk + pos + faceValue(u, e.c, e.r, u.face, en) - base + Math.random() * 0.05;
        if (!best || gain > best.gain) best = { u, k, reach, tgt, gain, d: e.d, face: u.face };
      }
      u.c = oc; u.r = or; u.face = of; u.moveDist = 0;
    }
  }
  return best && best.gain > 0.06 ? best : null;
}
async function aiTurn() {
  resetFlags('A');
  phase = 'ai'; clearUndo(); updateUI();
  await sleep(400);
  const used = new Set();
  let n = 0, fought = false;
  for (let i = 0; i < ORDERS && !over; i++) {
    const plan = aiBestPlan(used);
    if (!plan) break;
    const u = plan.u; used.add(u); n++;
    u.activated = true;
    sel = u; updateUI(); await sleep(350);
    if (plan.d > 0) {
      await animateMove(u, pathTo(plan.reach, plan.k));
      u.moved = true; u.moveDist = plan.d;
      if (checkWin()) break;
    }
    u.face = plan.face;
    if (plan.tgt && plan.tgt.str > 0 && canFire(u) && targetsFrom(u, u.c, u.r).includes(plan.tgt)) {
      u.attacked = true; fought = true;
      await attack(u, plan.tgt);
    }
    u.done = true; sel = null; updateUI();
    await sleep(300);
  }
  aiIdle = fought ? 0 : Math.min(aiIdle + 1, 6);
  if (!over && n < ORDERS) log(`AI:n använde ${n} av ${ORDERS} order.`, 'sys');
  sel = null;
}

// ---------- UI ----------
function log(msg, cls) {
  const el = document.getElementById('log'), d = document.createElement('div');
  d.className = cls; d.textContent = msg; el.prepend(d);
  while (el.children.length > 60) el.lastChild.remove();
}
function showDice(a, d, rolls) {
  document.getElementById('dice').innerHTML =
    `<div class="dh"><b>Anfall:</b> ${nameOf(a)} mot ${nameOf(d).toLowerCase()}</div>` +
    rolls.map((f, i) => `<span class="die ${f === d.type || f === 'sabre' ? 'hit' : ''} ${f === 'flag' ? 'flag' : ''}" style="animation-delay:${i * 70}ms">${FACE_LABEL[f]}</span>`).join('');
}
// Sex medaljplatser: först ⚔ (utslagna fiender), sedan ★ (hållna mål), resten tomma
function medalRow(side) {
  const k = kills[side], o = objCount(side);
  let h = '';
  for (let i = 0; i < WIN; i++) {
    const cls = i < k ? 'kill' : i < k + o ? 'obj' : 'empty';
    const sym = cls === 'kill' ? '⚔' : cls === 'obj' ? '★' : '';
    h += `<div class="medal ${cls}" title="${cls === 'kill' ? 'Utslaget fiendeförband' : cls === 'obj' ? 'Hållet medaljmål' : ''}"><div class="rib"></div><div class="coin">${sym}</div></div>`;
  }
  return h;
}
// Sidopanelen: medaljer, status, order och knapptext
function updateUI() {
  for (const side of ['P', 'A']) {
    const s = score(side), l = side.toLowerCase();
    const label = TWO_PLAYER ? armyName(side).replace(/^./, ch => ch.toUpperCase()) : side === 'P' ? `Du – ${armyName('P')}` : `AI – ${armyName('A')}`;
    document.querySelector(`#box${side} .top span`).textContent = label;
    document.getElementById('box' + side).classList.toggle('turn', TWO_PLAYER && side === ACTIVE && (phase === 'player' || phase === 'deploy'));
    document.getElementById('s' + l).textContent = `${s} / ${WIN}`;
    document.getElementById('m' + l).innerHTML = medalRow(side);
    document.getElementById('d' + l).textContent = `⚔ ${kills[side]} utslagna fiender · ★ ${objCount(side)} av ${OBJECTIVES.length} mål hållna`;
    if (s !== lastScore[side]) {
      const box = document.getElementById('box' + side);
      box.classList.remove('bump'); void box.offsetWidth; box.classList.add('bump');
      lastScore[side] = s;
    }
  }
  const st = document.getElementById('status');
  st.textContent = over ? 'Slaget är avgjort.'
    : phase === 'deploy' ? (TWO_PLAYER ? `${whoName(ACTIVE)} ställer upp` : 'Ställ upp dina trupper')
    : phase === 'player' ? (TWO_PLAYER ? `Drag ${turnNo} – ${armyName(ACTIVE)}` : `Drag ${turnNo} – din tur`) : 'AI:n manövrerar…';
  document.querySelector('.sub').textContent = (REAL ? REAL.name : SCEN ? `Slaget vid ${SCEN.name} ${SCEN.year}` : 'Ett fältslag anno 1809') +
    (TWO_PLAYER ? ` – ${armyName('P')} mot ${armyName('A')}` : ` – du för ${armyName('P')} mot AI:ns ${armyName('A')}`);
  const o = document.getElementById('orders');
  if (phase === 'player' && !over) {
    o.innerHTML = 'Order: ' + Array.from({ length: ORDERS }, (_, i) => `<span class="tok ${i < ordersLeft ? '' : 'used'}"></span>`).join('');
  } else if (phase === 'deploy') {
    o.innerHTML = EDIT ? 'Klicka på kartan för att ' + (EDIT.mode === 'terrain' ? 'ändra terrängen.' : EDIT.type === 'erase' ? 'ta bort förband.' : 'lägga till förband.')
      : 'Klicka på ett förband och sedan på en ruta i det markerade området för att flytta det. Klicka på förbandet igen för att vrida det.';
  } else o.innerHTML = '&nbsp;';
  for (const id of ['endTurn', 'hNext']) {
    const btn = document.getElementById(id);
    btn.textContent = phase === 'deploy' ? (TWO_PLAYER && ACTIVE === 'P' ? (id === 'hNext' ? 'Klar ⏎' : `Klar – ${armyName('A')} ställer upp ⏎`) : 'Starta slaget ⚔') : id === 'hNext' ? 'Nästa ⏎' : 'Avsluta drag ⏎';
    btn.disabled = !(phase === 'player' || phase === 'deploy') || over;
  }
  document.getElementById('mp').classList.toggle('many', WIN > 7);
  document.getElementById('ma').classList.toggle('many', WIN > 7);
  document.getElementById('hud').classList.toggle('many', WIN > 9);
  updateTurnBar();
  updateHud(st.textContent);
}
function updateTurnBar() {
  const can = sel && sel.side === ACTIVE && !sel.attacked && !over && !EDIT && (phase === 'deploy' || phase === 'player');
  document.getElementById('turnBar').classList.toggle('on', !!can);
  if (!can) return;
  document.getElementById('tLeft').disabled = !canTurnTo(sel, (sel.face + 1) % 6);
  document.getElementById('tRight').disabled = !canTurnTo(sel, (sel.face + 5) % 6);
  const sq = document.getElementById('tSquare');
  sq.hidden = !canSquare(sel);
  sq.textContent = sel.square ? '▣ Bryt fyrkant' : '▣ Bilda fyrkant';
  sq.disabled = phase === 'player' && (sel.moved || sel.moveDist > 0 || (sel.activated && !sel.byTurn) || !canAct(sel));
}
// Mobil: kompakt rad under kartan med medaljer, order och nästa-knapp
function miniMedals(side) {
  const k = kills[side], o = objCount(side);
  let h = '';
  for (let i = 0; i < WIN; i++) h += `<i class="mini ${i < k ? 'kill' : i < k + o ? 'obj' : ''}">${i < k ? '⚔' : i < k + o ? '★' : ''}</i>`;
  return h;
}
function updateHud(status) {
  document.getElementById('hmp').innerHTML = miniMedals('P');
  document.getElementById('hma').innerHTML = miniMedals('A');
  document.getElementById('hsp').textContent = score('P');
  document.getElementById('hsa').textContent = score('A');
  document.getElementById('hstat').textContent = status;
  document.getElementById('hord').innerHTML = phase === 'player' && !over
    ? Array.from({ length: ORDERS }, (_, i) => `<span class="tok ${i < ordersLeft ? '' : 'used'}"></span>`).join('') : '';
}
// Infotexten för hexen under muspekaren
function updateInfo() {
  updateTurnBar();
  const el = document.getElementById('info');
  if (!hover) { el.innerHTML = sel ? `<b>${nameOf(sel)}</b> valt.` : 'Håll muspekaren över en hexagon.'; return; }
  const { c, r } = hover, t = TER[ter(c, r)], u = unitAt(c, r);
  let h = `<b>${t.n}</b>${isObj(c, r) ? ' – <b style="color:#8a6500">★ medaljmål</b> (ger 1 medalj så länge du står här)' : ''}<br><span style="opacity:.8">${t.d}</span>`;
  if (u) {
    const T = UT[u.type];
    h += `<br><b>${nameOf(u)}</b> – styrka ${u.str}/${T.str}, rörelse ${T.move}, räckvidd ${T.dice.length}`;
    const sup = supportOf(u);
    if (sup) h += `<br><span style="opacity:.85">Stöd från ${sup === 1 ? 'en granne' : 'två grannar'}: ${Math.round(holdP(sup) * 100)}% chans att stå emot varje ⚑</span>`;
    if (u.square) h += `<br><span style="opacity:.85">▣ I fyrkant: kan inte gå, lika skydd från alla håll, ${sgn(RULES.square.attack)} tärning när den anfaller.</span>`;
    if (u.type === 'art') h += `<br><span style="opacity:.85">Skjuter över ${hexLevel(c, r) ? 'alla trupper och kullar' : 'trupper på låg mark, men inte över kullar'}.</span>`;
  }
  if (REAL) h += realInfo(c, r);
  if (phase === 'deploy' && sel) {
    if (!u && inZone(ACTIVE, c, r)) h += '<br>Klicka för att placera här.';
    else if (u && u.side === ACTIVE && u !== sel) h += '<br>Klicka för att välja det här förbandet.';
  }
  if (phase === 'player' && sel && u && selTargets.includes(u)) {
    const n = diceFor(sel, sel.c, sel.r, u);
    const aTxt = sel.square ? `anfallaren i fyrkant ${sgn(RULES.square.attack)}` : `Anfallaren ${aimTxt(sel.face, sel.c, sel.r, c, r)}`;
    const dTxt = u.square ? `målet i fyrkant ${sgn(RULES.square.defense + (sel.type === 'cav' ? RULES.square.vsCav : 0))}` : flankTxt(sel.type, u.face, c, r, sel.c, sel.r);
    const cTxt = (chargeBonus(sel) ? `, kavallerichock ${sgn(chargeBonus(sel))}` : '') + (sel.flankLost ? ' (räknas inte – inga tärningar att bygga på)' : '');
    h += `<br><span style="color:#8a2420"><b>Anfall: ${n} tärningar</b>, ${Math.round(hitP(u.type) * 100)}% träff/tärning (≈${(n * hitP(u.type)).toFixed(1)} träffar)<br>${aTxt}, ${dTxt}${cTxt}</span>`;
  } else if (phase === 'player' && sel && selMoves && selMoves.has(key(c, r)) && !u) {
    const d = selMoves.get(key(c, r)).d;
    h += `<br>Flytta hit (${d} steg)${d > UT[sel.type].fireMove ? ' – kan inte skjuta efteråt' : !firesAfter(sel.type, d, c, r) ? ' – stannar i terrängen och kan inte strida detta drag' : sel.type === 'cav' && !sel.square && d >= RULES.charge.minMove && adjEnemy(c, r, sel.side) ? ` – chock: ${sgn(RULES.charge.dice)} tärning vid anfall` : ''}`;
  }
  el.innerHTML = h;
}

// ---------- Rendering ----------
const canvas = document.getElementById('board');
// ctx byts tillfälligt ut när regelvyn ritar ikoner med samma funktioner (withCtx)
let ctx = canvas.getContext('2d');
function withCtx(g, fn) { const old = ctx; ctx = g; try { fn(); } finally { ctx = old; } }
// Rita i högre upplösning på retinaskärmar
const dpr = Math.min(2, window.devicePixelRatio || 1);
// Terrängen ändras inte under ett slag, så den ritas en gång till en egen canvas
const terrainLayer = document.createElement('canvas');
// Anpassar canvasarna till kartans storlek. Stora kartor får mer plats, och går att rulla i sidled på mobil.
function applySize() {
  canvas.width = terrainLayer.width = LW * dpr;
  canvas.height = terrainLayer.height = LH * dpr;
  canvas.style.maxWidth = (LW * 1.15) + 'px';
  canvas.style.minWidth = COLS > 13 ? COLS * 34 + 'px' : '';
  document.getElementById('boardBox').style.maxWidth = Math.max(1000, LW) + 'px';
}

// Seedad slumpgenerator: terrängdetaljerna blir likadana om kartan ritas om
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function hexPath(g, x, y, s) {
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 90);
    const px = x + s * Math.cos(a), py = y + s * Math.sin(a);
    i ? g.lineTo(px, py) : g.moveTo(px, py);
  }
  g.closePath();
}
function drawTree(g, x, y, s) {
  g.fillStyle = '#5a4127'; g.fillRect(x - 1, y, 2, s * 0.5);
  g.fillStyle = '#2f5a2a'; g.beginPath(); g.arc(x, y, s * 0.55, 0, 7); g.fill();
  g.fillStyle = '#4c7a3b'; g.beginPath(); g.arc(x - s * 0.15, y - s * 0.15, s * 0.32, 0, 7); g.fill();
}
function drawHouse(g, x, y, w, h, roof) {
  g.fillStyle = '#e9dcc0'; g.fillRect(x - w / 2, y - h / 2, w, h);
  g.strokeStyle = '#5b4632'; g.lineWidth = 0.8; g.strokeRect(x - w / 2, y - h / 2, w, h);
  g.fillStyle = roof; g.beginPath(); g.moveTo(x - w / 2 - 2, y - h / 2); g.lineTo(x, y - h / 2 - h * 0.7); g.lineTo(x + w / 2 + 2, y - h / 2); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = '#5b4632'; g.fillRect(x - 1.5, y + h / 2 - 4, 3, 4);
}
// En hexagon med terräng. c, r används bara för att vrida broar (−1 = fristående ikon).
function drawTile(g, x, y, t, R, c = -1, r = -1) {
  const base = { '.': '#bcc58a', F: '#a2b26c', H: '#cfb67e', T: '#c6c491', '~': '#6b9ec4', B: '#6b9ec4' };
  g.save(); hexPath(g, x, y, S); g.fillStyle = base[t]; g.fill(); g.clip();
  if (t !== '~' && t !== 'B') {
    g.strokeStyle = 'rgba(70,90,40,.25)'; g.lineWidth = 1;
    for (let i = 0; i < 14; i++) { const px = x + (R() - .5) * W, py = y + (R() - .5) * S * 1.8; g.beginPath(); g.moveTo(px, py); g.lineTo(px + 1.5, py - 3); g.stroke(); }
  }
  if (t === 'F') {
    const spots = [[-14, -16], [6, -20], [18, -4], [-20, 2], [-4, -2], [12, 14], [-12, 16], [2, 22]];
    for (const [dx, dy] of spots) drawTree(g, x + dx + (R() - .5) * 4, y + dy + (R() - .5) * 4, 7 + R() * 2);
  }
  if (t === 'H') {
    for (let i = 0; i < 3; i++) {
      g.fillStyle = ['#bfa16a', '#d2b985', '#e3cfa0'][i];
      g.beginPath(); g.ellipse(x, y + 4 - i * 4, 30 - i * 9, 22 - i * 7, 0, 0, 7); g.fill();
    }
    g.strokeStyle = 'rgba(90,60,30,.35)'; g.lineWidth = 1;
    for (let i = 0; i < 3; i++) { g.beginPath(); g.ellipse(x, y + 4 - i * 4, 30 - i * 9, 22 - i * 7, 0, 0, 7); g.stroke(); }
  }
  if (t === 'T') {
    g.fillStyle = '#b5a77a'; g.fillRect(x - W / 2, y - 3, W, 6);
    drawHouse(g, x - 14, y - 10, 12, 9, '#9c3b2a');
    drawHouse(g, x + 12, y - 12, 11, 8, '#7d4a2c');
    drawHouse(g, x - 6, y + 14, 13, 9, '#9c3b2a');
    drawHouse(g, x + 15, y + 12, 10, 8, '#6d5a44');
    g.fillStyle = '#ddd0b0'; g.fillRect(x - 2, y - 26, 6, 14); g.strokeStyle = '#5b4632'; g.strokeRect(x - 2, y - 26, 6, 14);
    g.fillStyle = '#4c4a55'; g.beginPath(); g.moveTo(x - 3, y - 26); g.lineTo(x + 1, y - 34); g.lineTo(x + 5, y - 26); g.fill();
  }
  if (t === '~' || t === 'B') {
    g.strokeStyle = 'rgba(230,245,255,.55)'; g.lineWidth = 1.4;
    for (let i = -2; i <= 2; i++) {
      g.beginPath();
      for (let dx = -W / 2; dx <= W / 2; dx += 3) { const py = y + i * 11 + Math.sin((x + dx) / 7) * 2; dx === -W / 2 ? g.moveTo(x + dx, py) : g.lineTo(x + dx, py); }
      g.stroke();
    }
  }
  if (t === 'B') {
    // Bron går rakt från kant till kant (axel k pekar mot grannen i riktning DIRS[k], −60° per steg)
    const rot = -(c >= 0 ? bridgeAxis(c, r) : 1) * Math.PI / 3 - Math.PI / 2, L = W / 2 + 1;
    g.translate(x, y); g.rotate(rot); g.translate(-x, -y);
    g.fillStyle = '#8a6a43'; g.fillRect(x - 11, y - L, 22, L * 2);
    g.strokeStyle = '#4e3a22'; g.lineWidth = 1;
    for (let py = y - L + 2.5; py < y + L; py += 5) { g.beginPath(); g.moveTo(x - 11, py); g.lineTo(x + 11, py); g.stroke(); }
    g.lineWidth = 2; g.beginPath(); g.moveTo(x - 12, y - L); g.lineTo(x - 12, y + L); g.moveTo(x + 12, y - L); g.lineTo(x + 12, y + L); g.stroke();
  }
  g.restore();
  hexPath(g, x, y, S); g.strokeStyle = 'rgba(60,45,25,.35)'; g.lineWidth = 1; g.stroke();
}
// Ritar all terräng (gräs, skog, kullar, byar, floder, broar) till terrainLayer
function buildTerrain() {
  const g = terrainLayer.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#e8d9b3'; g.fillRect(0, 0, LW, LH);
  const R = rng(mapSeed);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const { x, y } = center(c, r);
    drawTile(g, x, y, ter(c, r), R, c, r);
  }
  if (REAL) drawRealOverlay(g);
  g.strokeStyle = '#8a6d3b'; g.lineWidth = 2; g.strokeRect(3, 3, LW - 6, LH - 6);
}

// --- Militär symbol (NATO-box) ---
function drawBox(u, x, y) {
  const w = 44, h = 34;
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.roundRect(x - w / 2 + 2, y - h / 2 + 3, w, h, 5); ctx.fill();
  const grd = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
  const K = sideCol(u.side);
  grd.addColorStop(0, K.hi); grd.addColorStop(1, K.lo);
  ctx.fillStyle = grd; ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, 5); ctx.fill();
  ctx.strokeStyle = K.edge; ctx.lineWidth = K.light || K.inv ? 2.4 : 1.2; ctx.stroke();
  const sw = 26, sh = 15, sx = x - sw / 2, sy = y - h / 2 + 4;
  ctx.strokeStyle = K.ink; ctx.lineWidth = 1.6;
  if (u.type === 'ski') ctx.setLineDash([4, 3]);   // lätt infanteri: streckad ram
  ctx.strokeRect(sx, sy, sw, sh); ctx.setLineDash([]);
  ctx.beginPath();
  if (u.type === 'inf' || u.type === 'ski') { ctx.moveTo(sx, sy); ctx.lineTo(sx + sw, sy + sh); ctx.moveTo(sx + sw, sy); ctx.lineTo(sx, sy + sh); ctx.stroke(); }
  if (u.type === 'ski') { ctx.beginPath(); ctx.moveTo(sx + 5, sy + sh + 0.5); ctx.lineTo(x, sy + sh - 5); ctx.lineTo(sx + sw - 5, sy + sh + 0.5); ctx.stroke(); }
  if (u.type === 'cav') { ctx.moveTo(sx, sy + sh); ctx.lineTo(sx + sw, sy); ctx.stroke(); }
  if (u.type === 'art') { ctx.fillStyle = K.ink; ctx.arc(x, sy + sh / 2, 3.8, 0, 7); ctx.fill(); }
  drawPips(u, x, y + h / 2 - 7, K.pip, K.ink === '#fff' ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.15)');
}
function drawPips(u, x, y, on, off) {
  const max = UT[u.type].str, pw = 8, px0 = x - (max * pw) / 2 + pw / 2;
  for (let i = 0; i < max; i++) {
    ctx.beginPath(); ctx.arc(px0 + i * pw, y, 2.8, 0, 7);
    ctx.fillStyle = i < u.str ? on : off; ctx.fill();
  }
}
// --- Bilder ---
// Byxor och korsbälten: vita, utom för ljusa arméer (vit uniform) där de blir grå. Sätts av drawPicture.
let picTrim = '#f4f1e8';
function soldier(x, y, coat, facing, plume = '#fff', kneel = false) {
  // y = fötternas nivå
  ctx.fillStyle = picTrim; ctx.fillRect(x - 3, y - 8, 2.4, 7); ctx.fillRect(x + 0.6, y - 8, 2.4, 7);
  ctx.fillStyle = '#1c1712'; ctx.fillRect(x - 3.3, y - 2, 2.8, 2); ctx.fillRect(x + 0.4, y - 2, 2.8, 2);
  ctx.fillStyle = coat; ctx.fillRect(x - 4, y - 17, 8, 10);
  ctx.strokeStyle = picTrim; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 4, y - 17); ctx.lineTo(x + 4, y - 9); ctx.moveTo(x + 4, y - 17); ctx.lineTo(x - 4, y - 9); ctx.stroke();
  ctx.fillStyle = '#f0c8a0'; ctx.beginPath(); ctx.arc(x, y - 19.5, 2.6, 0, 7); ctx.fill();
  ctx.fillStyle = '#1c1712'; ctx.fillRect(x - 3, y - 27, 6, 5.5);
  ctx.fillStyle = plume; ctx.fillRect(x - 1, y - 30, 2, 3);
  // musköt med bajonett
  ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x + 5 * facing, y - 4); ctx.lineTo(x + 5 * facing, y - 27); ctx.stroke();
  ctx.strokeStyle = '#c8cdd2'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x + 5 * facing, y - 27); ctx.lineTo(x + 5 * facing, y - 33); ctx.stroke();
}
// Skärmytslare: jägare med långa gevär, en stående och en knästående som siktar
function rifleman(x, y, coat, facing, plume, kneel) {
  ctx.save(); ctx.translate(x, y); ctx.scale(facing, 1);
  const k = kneel ? 7 : 0;
  ctx.fillStyle = '#3a3026';
  if (kneel) { ctx.fillRect(-3, -9, 9, 2.6); ctx.fillRect(4, -9, 2.6, 9); ctx.fillRect(-4, -8, 2.6, 8); ctx.fillStyle = '#1c1712'; ctx.fillRect(-6, -2, 4, 2); ctx.fillRect(4, -2, 4, 2); }
  else { ctx.fillRect(-3, -8, 2.4, 7); ctx.fillRect(0.6, -8, 2.4, 7); ctx.fillStyle = '#1c1712'; ctx.fillRect(-3.3, -2, 2.8, 2); ctx.fillRect(0.4, -2, 2.8, 2); }
  ctx.fillStyle = coat; ctx.fillRect(-3.5, -17 + k, 7.5, 9.5);
  ctx.fillStyle = '#1c1712'; ctx.fillRect(-3.5, -10.5 + k, 7.5, 1.6);   // bälte
  ctx.fillStyle = '#f0c8a0'; ctx.beginPath(); ctx.arc(1, -19.5 + k, 2.5, 0, 7); ctx.fill();
  ctx.fillStyle = '#1c1712'; ctx.beginPath(); ctx.moveTo(-2.5, -21 + k); ctx.lineTo(4.5, -21 + k); ctx.lineTo(3.8, -25.5 + k); ctx.lineTo(-1.8, -25.5 + k); ctx.fill();
  ctx.fillStyle = plume; ctx.beginPath(); ctx.arc(0.5, -26.5 + k, 1.6, 0, 7); ctx.fill();
  // långt gevär i axeln, riktat framåt
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(-1, -15 + k); ctx.lineTo(10, -17.5 + k); ctx.stroke();
  ctx.strokeStyle = '#3d3d42'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(10, -17.5 + k); ctx.lineTo(25, -20.5 + k); ctx.stroke();
  ctx.strokeStyle = coat; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(2, -15 + k); ctx.lineTo(9, -16.6 + k); ctx.stroke();   // armen
  ctx.restore();
}
function cannon(x, y, coat, facing, plume) {
  ctx.save(); ctx.translate(x, y); ctx.scale(facing, 1);
  // lavett
  ctx.strokeStyle = '#5a3d22'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(-2, -6); ctx.lineTo(-17, 2); ctx.stroke();
  // eldrör
  ctx.save(); ctx.translate(-3, -9); ctx.rotate(-0.18);
  const g = ctx.createLinearGradient(0, -3, 0, 3); g.addColorStop(0, '#e8c56a'); g.addColorStop(1, '#8a6420');
  ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(-6, -3.2, 25, 6.4, 3); ctx.fill();
  ctx.fillStyle = '#6a4a14'; ctx.fillRect(17, -3.8, 2.5, 7.6); ctx.restore();
  // hjul
  ctx.strokeStyle = '#3d2814'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(-2, -2, 7.5, 0, 7); ctx.stroke();
  ctx.lineWidth = 1; for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(-2, -2); ctx.lineTo(-2 + Math.cos(a) * 7.5, -2 + Math.sin(a) * 7.5); ctx.stroke(); }
  ctx.fillStyle = '#3d2814'; ctx.beginPath(); ctx.arc(-2, -2, 1.8, 0, 7); ctx.fill();
  // kulor
  ctx.fillStyle = '#2a2a2a'; for (const [bx, by] of [[13, 4], [16.5, 4], [14.7, 1]]) { ctx.beginPath(); ctx.arc(bx, by, 1.8, 0, 7); ctx.fill(); }
  ctx.restore();
  // liten kanonjär
  soldier(x - 15 * facing, y + 6, coat, -facing, plume);
}
function horseman(x, y, coat, facing, K) {
  ctx.save(); ctx.translate(x, y); ctx.scale(facing, 1);
  const horse = '#5b3a22';
  ctx.strokeStyle = horse; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
  // ben (galopp)
  for (const [x0, x1] of [[-8, -13], [-5, -3], [6, 2], [9, 14]]) { ctx.beginPath(); ctx.moveTo(x0, -2); ctx.lineTo(x1, 7); ctx.stroke(); }
  // svans
  ctx.beginPath(); ctx.moveTo(-11, -5); ctx.quadraticCurveTo(-17, -4, -16, 3); ctx.stroke();
  // kropp, hals, huvud
  ctx.fillStyle = horse;
  ctx.beginPath(); ctx.ellipse(0, -4, 12, 5.5, 0, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.moveTo(7, -8); ctx.lineTo(12, -16); ctx.lineTo(15, -14); ctx.lineTo(11, -3); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.ellipse(15.5, -15, 4.5, 2.4, 0.5, 0, 7); ctx.fill();
  ctx.fillStyle = '#2a1a0e'; ctx.beginPath(); ctx.moveTo(11, -17); ctx.lineTo(8, -10); ctx.lineTo(10, -10); ctx.fill();
  // Schabrak: mörkt med kant i uppslagsfärgen för ljusa arméer, annars rockfärg med guldkant
  const facingCol = K ? K.plume : '#fff';
  ctx.fillStyle = K && K.light ? '#3d4652' : coat; ctx.fillRect(-6, -9, 11, 5.5);
  ctx.fillStyle = K && K.light ? facingCol : '#c9a23a'; ctx.fillRect(-6, -4.5, 11, 1.2);
  // ryttare: byxor, höga svarta stövlar
  ctx.fillStyle = picTrim; ctx.fillRect(-1.5, -11, 2.6, 5);
  ctx.fillStyle = '#1c1712'; ctx.fillRect(-1.8, -6.5, 3, 4.5); ctx.fillRect(-1.8, -2.6, 4.2, 1.4);
  // rock med uppslag, korsbälte och epålett
  ctx.fillStyle = coat; ctx.fillRect(-3, -19, 6.5, 9);
  ctx.fillStyle = facingCol; ctx.fillRect(1.6, -19, 1.9, 9);                 // uppslag/plastron
  ctx.fillStyle = '#1c1712'; ctx.fillRect(-3, -11.5, 6.5, 1.4);              // midjebälte
  ctx.strokeStyle = picTrim === '#f4f1e8' ? '#e8e2d0' : '#6b7178'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(-3, -19); ctx.lineTo(3.5, -11.5); ctx.stroke();   // korsbälte
  ctx.fillStyle = '#e0b23a'; ctx.beginPath(); ctx.ellipse(-2.2, -18.6, 2, 1.1, 0, 0, 7); ctx.fill();   // epålett
  ctx.fillStyle = '#f0c8a0'; ctx.beginPath(); ctx.arc(0.5, -21.5, 2.5, 0, 7); ctx.fill();
  ctx.fillStyle = '#c9a23a'; ctx.beginPath(); ctx.arc(0.5, -23.5, 3, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#1c1712'; ctx.beginPath(); ctx.moveTo(-2.5, -24); ctx.quadraticCurveTo(-7, -25, -9, -18); ctx.lineTo(-6, -21); ctx.fill();
  // sabel: stålblad med mörk kant och mässingsfäste
  ctx.strokeStyle = '#59616a'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(3, -16); ctx.quadraticCurveTo(9, -24, 10, -31); ctx.stroke();
  ctx.strokeStyle = '#c3cad1'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(3, -16); ctx.quadraticCurveTo(9, -24, 10, -31); ctx.stroke();
  ctx.fillStyle = '#c9a23a'; ctx.beginPath(); ctx.arc(3.2, -15.6, 1.7, 0, 7); ctx.fill();
  ctx.restore();
}
function drawPicture(u, x, y) {
  const w = 50, h = 44, K = sideCol(u.side), col = K.main;
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.roundRect(x - w / 2 + 2, y - h / 2 + 3, w, h, 7); ctx.fill();
  // Ljusa uniformer (vit armé) syns bättre mot en mörkare bakgrund
  let g = K.card;   // ljusa arméer: helfärgad mörk bakgrund
  if (!g) { g = ctx.createRadialGradient(x, y - 6, 4, x, y, 30); g.addColorStop(0, '#fbf3dc'); g.addColorStop(1, '#e2d2a6'); }
  picTrim = K.trim || '#f4f1e8';
  ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, 7); ctx.fill();
  if (K.light) { ctx.strokeStyle = K.dark; ctx.lineWidth = 5; ctx.stroke(); }
  ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.roundRect(x - w / 2 + 2, y - h / 2 + 2, w - 4, h - 4, 5); ctx.clip();
  const facing = Math.cos(faceAngle(u.face) * Math.PI / 180) >= 0 ? 1 : -1, base = y + 9;
  if (u.type === 'inf') { soldier(x - 12, base, col, facing, K.plume); soldier(x, base, col, facing, K.plume); soldier(x + 12, base, col, facing, K.plume); }
  if (u.type === 'ski') { rifleman(x - 14 * facing, base - 2, col, facing, K.plume, false); rifleman(x + 1 * facing, base + 3, col, facing, K.plume, true); }   // två jägare i öppen ordning
  if (u.type === 'art') cannon(x + 4 * facing, base - 1, col, facing, K.plume);
  if (u.type === 'cav') horseman(x, base - 1, col, facing, K);
  ctx.restore();
  // Listen med styrkeprickar. Omvända färger (för lite kontrast mot motståndaren): ljus list med
  // prickar i uniformsfärgen i stället för tvärtom, så att prickarna syns
  ctx.fillStyle = K.inv ? K.hi : col; ctx.beginPath(); ctx.roundRect(x - w / 2 + 3, y + h / 2 - 11, w - 6, 8, 3); ctx.fill();
  if (K.inv) { ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.stroke(); }
  drawPips(u, x, y + h / 2 - 7, K.pip, K.ink === '#fff' ? 'rgba(255,255,255,.25)' : 'rgba(0,0,0,.15)');
}
const dimmed = u => u.done && (phase === 'player' ? u.side === ACTIVE : phase === 'ai' && u.side === 'A');
// noArrow: pilen ritas i ett eget lager ovanpå medaljmålen (drawArrow), så att den aldrig skyms
function drawUnit(u, x, y, noArrow) {
  ctx.save();
  if (dimmed(u)) ctx.globalAlpha = 0.55;
  const rot = (faceAngle(u.face) + 90) * Math.PI / 180;
  if (u.square) drawSquareRing(u, x, y);
  if (usePics) drawPicture(u, x, y);
  else { ctx.save(); ctx.translate(x, y); ctx.rotate(u.square ? 0 : rot); drawBox(u, 0, 0); ctx.restore(); }
  ctx.restore();
  if (!noArrow) drawArrow(u, x, y);
}
// Pil som visar fronten (fyrkanten har ingen front)
function drawArrow(u, x, y) {
  if (u.square) return;
  ctx.save();
  if (dimmed(u)) ctx.globalAlpha = 0.55;
  const rot = (faceAngle(u.face) + 90) * Math.PI / 180;
  ctx.translate(x, y); ctx.rotate(rot);
  ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(8, -23); ctx.lineTo(-8, -23); ctx.closePath();
  ctx.fillStyle = '#ffd95a'; ctx.fill(); ctx.strokeStyle = sideCol(u.side).dark; ctx.lineWidth = 1.8; ctx.stroke();
  ctx.restore();
}
// Fyrkant: en ram i arméns färg med bajonetter utåt åt alla håll
function drawSquareRing(u, x, y) {
  const K = sideCol(u.side), h = 30;
  ctx.save(); ctx.translate(x, y);
  ctx.strokeStyle = '#c8cdd2'; ctx.lineWidth = 1.3;
  for (let i = -2; i <= 2; i++) {
    const p = i * 12;
    for (const [ax0, ay0, dx, dy] of [[p, -h, 0, -6], [p, h, 0, 6], [-h, p, -6, 0], [h, p, 6, 0]]) { ctx.beginPath(); ctx.moveTo(ax0, ay0); ctx.lineTo(ax0 + dx, ay0 + dy); ctx.stroke(); }
  }
  ctx.strokeStyle = K.dark; ctx.lineWidth = 7; ctx.strokeRect(-h, -h, 2 * h, 2 * h);
  ctx.strokeStyle = K.main; ctx.lineWidth = 4.5; ctx.strokeRect(-h, -h, 2 * h, 2 * h);
  ctx.setLineDash([2, 4]); ctx.strokeStyle = '#f4f1e8'; ctx.lineWidth = 2; ctx.strokeRect(-h, -h, 2 * h, 2 * h);
  ctx.restore();
}
// Medaljmål: guldton, rörlig kant och en medalj med band i ägarens färg
function drawObjective(c, r, now) {
  const { x, y } = center(c, r), u = unitAt(c, r);
  const col = u ? sideCol(u.side).main : '#7d7362';
  // guldton och kant runt hexen
  ctx.save();
  hexPath(ctx, x, y, S - 1); ctx.fillStyle = 'rgba(240,190,50,.22)'; ctx.fill();
  hexPath(ctx, x, y, S - 3); ctx.strokeStyle = u ? col : '#b8860b'; ctx.lineWidth = 4; ctx.globalAlpha = .85; ctx.stroke();
  ctx.globalAlpha = 1; ctx.setLineDash([7, 5]); ctx.lineDashOffset = -now / 50;
  ctx.strokeStyle = '#ffd95a'; ctx.lineWidth = 2; ctx.stroke();
  ctx.restore();
  // stor medalj högst upp i hexen
  const my = y - S + 13, R = 12 + (u ? 0 : Math.sin(now / 300) * 1.3);
  ctx.save();
  ctx.shadowColor = 'rgba(255,210,60,.95)'; ctx.shadowBlur = 12 + Math.sin(now / 250) * 4;
  ctx.fillStyle = col;
  ctx.beginPath(); ctx.moveTo(x - 10, my - 2); ctx.lineTo(x - 3, my); ctx.lineTo(x - 7, my + 17); ctx.lineTo(x - 10, my + 13); ctx.lineTo(x - 14, my + 16); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + 10, my - 2); ctx.lineTo(x + 3, my); ctx.lineTo(x + 7, my + 17); ctx.lineTo(x + 10, my + 13); ctx.lineTo(x + 14, my + 16); ctx.fill();
  const g = ctx.createRadialGradient(x - 4, my - 4, 1, x, my, R + 2); g.addColorStop(0, '#fff6c8'); g.addColorStop(.55, '#e8b83a'); g.addColorStop(1, '#94690f');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, my, R, 0, 7); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = u ? col : '#5c430c'; ctx.lineWidth = u ? 3 : 1.5; ctx.beginPath(); ctx.arc(x, my, R, 0, 7); ctx.stroke();
  ctx.fillStyle = '#6b4a0a'; ctx.font = `bold 17px ${FONT_SC}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('★', x, my + 1); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
}

// Huvudloopen: ritar om hela kartan varje bildruta, lager för lager
// Ett fel i en enskild bildruta får inte stoppa ritandet (då syns bara en tom ruta)
let renderErr = 0;
function render(now) {
  requestAnimationFrame(render);
  if (!MAP || !units) return;
  try { renderFrame(now); }
  catch (e) { if (renderErr++ < 3) showFatal('Ritfel: ' + (e && e.message) + (e && e.stack ? ' – ' + String(e.stack).split('\n')[1] : '')); }
}
function renderFrame(now) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.drawImage(terrainLayer, 0, 0, LW, LH);
  drawSideFlags();
  // Uppställningszoner
  if (phase === 'deploy') {
    for (const side of ['P', 'A']) {
      const a = EDIT ? .08 : side === ACTIVE ? .2 : .08;
      for (const r of ZONE[side]) for (let c = 0; c < COLS; c++) if (inZone(side, c, r)) {
        const { x, y } = center(c, r); hexPath(ctx, x, y, S - 1); ctx.fillStyle = `rgba(${sideCol(side).rgb},${a})`; ctx.fill();
      }
    }
  }
  // Dit valt förband kan gå (streckat = kan inte skjuta efteråt)
  if (sel && selMoves && phase === 'player') {
    for (const [, e] of selMoves) {
      if (e.d === 0) continue;
      const { x, y } = center(e.c, e.r);
      hexPath(ctx, x, y, S - 2);
      const fires = firesAfter(sel.type, e.d, e.c, e.r);
      ctx.fillStyle = fires ? 'rgba(255,250,190,.5)' : 'rgba(255,255,255,.28)';
      ctx.fill();
      if (!fires) { ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(80,60,20,.5)'; ctx.stroke(); ctx.setLineDash([]); }
    }
  }
  if (hover && !over) {
    const { x, y } = center(hover.c, hover.r);
    hexPath(ctx, x, y, S - 1.5); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2; ctx.stroke();
  }
  // Förband (pilarna ritas efter medaljmålen)
  const arrows = [];
  for (const u of units) {
    const p = u.ax !== null ? { x: u.ax, y: u.ay } : center(u.c, u.r);
    // Träffat förband skakar en kort stund
    const st = u.shake ? (now - u.shake) / 1000 : 9;
    if (st < 0.5) { p.x += Math.sin(st * 55) * 4 * (1 - st / 0.5); p.y += Math.cos(st * 41) * 1.5 * (1 - st / 0.5); }
    if (u === sel) {
      hexPath(ctx, center(u.c, u.r).x, center(u.c, u.r).y, S - 3);
      ctx.strokeStyle = '#f2c84b'; ctx.lineWidth = 3.5; ctx.stroke();
    }
    drawUnit(u, p.x, p.y, true); arrows.push([u, p.x, p.y]);
  }
  for (const [c, r] of OBJECTIVES) drawObjective(c, r, now);
  for (const [u, x, y] of arrows) drawArrow(u, x, y);
  // Anfallsbara mål och siktlinje till målet under muspekaren
  if (sel && phase === 'player') {
    const pulse = 0.6 + 0.4 * Math.sin(now / 180);
    for (const t of selTargets) {
      const { x, y } = center(t.c, t.r);
      hexPath(ctx, x, y, S - 3); ctx.strokeStyle = `rgba(220,30,20,${pulse})`; ctx.lineWidth = 3.5; ctx.stroke();
      const n = diceFor(sel, sel.c, sel.r, t);
      ctx.fillStyle = 'rgba(120,10,10,.9)'; ctx.beginPath(); ctx.arc(x + W * 0.3, y + S * 0.55, 9, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `bold 12px ${FONT_SC}`; ctx.textAlign = 'center'; ctx.fillText(n, x + W * 0.3, y + S * 0.55 + 4); ctx.textAlign = 'left';
    }
    if (hover) {
      const t = unitAt(hover.c, hover.r);
      if (t && selTargets.includes(t)) {
        const a = center(sel.c, sel.r), b = center(t.c, t.r);
        ctx.strokeStyle = 'rgba(200,20,10,.85)'; ctx.lineWidth = 3; ctx.setLineDash([8, 5]);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
      }
    }
  }
  // Effekter: skott, närstrid, explosioner och flytande text
  fx = fx.filter(f => now - f.t0 < (f.life || 1.6) * 1000);
  for (const f of fx) {
    const t = (now - f.t0) / 1000;
    drawFx(f, t);
    if (f.type === 'shot' && t < 0.5) {
      ctx.strokeStyle = `rgba(255,220,120,${1 - t * 2})`; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(f.x1, f.y1); ctx.lineTo(f.x2, f.y2); ctx.stroke();
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = `rgba(235,235,235,${0.7 - t * 1.3})`;
        ctx.beginPath(); ctx.arc(f.x1 + Math.sin(i * 2) * 10 * (1 + t * 2), f.y1 - 10 * t * 3 + Math.cos(i * 3) * 6, 6 + t * 16, 0, 7); ctx.fill();
      }
    }
    if (f.type === 'clash' && t < 0.6) {
      const mx = f.x1 + (f.x2 - f.x1) * 0.7, my = f.y1 + (f.y2 - f.y1) * 0.7;
      ctx.strokeStyle = `rgba(255,240,200,${1 - t / 0.6})`; ctx.lineWidth = 3.5;
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + t * 4; ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(mx + Math.cos(a) * 20 * (0.5 + t), my + Math.sin(a) * 20 * (0.5 + t)); ctx.stroke(); }
    }
    if (f.type === 'boom' && t < 1) {
      ctx.fillStyle = `rgba(255,${150 + 100 * t},60,${1 - t})`; ctx.beginPath(); ctx.arc(f.x, f.y, 10 + t * 30, 0, 7); ctx.fill();
      ctx.fillStyle = `rgba(80,70,60,${0.6 - t * 0.6})`; ctx.beginPath(); ctx.arc(f.x, f.y - t * 20, 8 + t * 22, 0, 7); ctx.fill();
    }
    if (f.type === 'pop') {
      ctx.globalAlpha = Math.max(0, 1 - t / 1.6);
      ctx.font = `20px ${FONT_SC}`; ctx.textAlign = 'center';
      ctx.strokeStyle = '#000'; ctx.lineWidth = 3.5; ctx.strokeText(f.text, f.x, f.y - t * 26);
      ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y - t * 26);
      ctx.textAlign = 'left'; ctx.globalAlpha = 1;
    }
  }
  drawScoreBadge();
}

// Ländernas flaggor i de tomma halvhexarna vid kartans kanter: udda rader har en lucka till
// vänster och jämna rader en till höger. Den övre armén nära översta raderna, den nedre längst ned.
function drawSideFlags() {
  for (const side of ['A', 'P']) {
    const fl = sideFlags(side); if (!fl.length) continue;
    const odd = side === 'A' ? 1 : (ROWS - 1) % 2 ? ROWS - 1 : ROWS - 2;
    const even = side === 'A' ? 0 : (ROWS - 1) % 2 ? ROWS - 2 : ROWS - 1;
    const fw = 25, yl = center(0, odd).y - 12, yr = center(0, even).y - 12, xr = PAD + W * (COLS + 0.5) + 3;
    drawFlag(ctx, fl[0], PAD - 3, yl, fw, 1, 0.88);
    drawFlag(ctx, fl[1] || fl[0], xr, yr, fw, -1, 0.88);
  }
}

// Medaljer och order kvar i kartans övre högra hörn, så att de syns utan att man scrollar.
// Visas när medaljerna inte syns under kartan (på mobil/surfplatta finns de där i stället)
// och tonas ned när muspekaren är under den.
function drawScoreBadge() {
  if (phase === 'deploy' || document.getElementById('hsp').offsetParent) return;   // medaljerna syns redan under kartan
  const w = 168, h = phase === 'player' && !over ? 58 : 36, x = LW - w - 8, y = 8;
  let a = 0.92;
  if (hover) { const p = center(hover.c, hover.r); if (p.x > x - S && p.y < y + h + S) a = 0.25; }
  ctx.save(); ctx.globalAlpha = a;
  ctx.fillStyle = 'rgba(244,236,214,.96)'; ctx.strokeStyle = '#8a6d3b'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 7); ctx.fill(); ctx.stroke();
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ['P', 'A'].forEach((side, i) => {
    const k = sideCol(side), bx = x + 10 + i * 80, by = y + 18;
    ctx.fillStyle = k.main; ctx.strokeStyle = k.edge; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(bx, by - 8, 16, 16, 3); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#3b2412'; ctx.font = `bold 18px ${FONT_SC}`; ctx.fillText(score(side), bx + 22, by + 1);
    const sw = ctx.measureText(String(score(side))).width;
    ctx.font = `13px ${FONT_SC}`; ctx.fillStyle = '#7a6040'; ctx.fillText(`/ ${WIN}`, bx + 26 + sw, by + 2);
  });
  if (phase === 'player' && !over) {
    ctx.font = `13px ${FONT_SC}`; ctx.fillStyle = '#3b2412'; ctx.fillText('Order', x + 10, y + 43);
    const step = Math.min(17, (w - 74) / ORDERS);
    for (let i = 0; i < ORDERS; i++) {
      ctx.beginPath(); ctx.arc(x + 62 + i * step, y + 43, Math.min(6, step / 2 - 1), 0, 7);
      ctx.fillStyle = i < ordersLeft ? sideCol(ACTIVE).main : 'rgba(0,0,0,.08)'; ctx.fill();
      ctx.strokeStyle = i < ordersLeft ? sideCol(ACTIVE).edge : 'rgba(90,70,40,.45)'; ctx.lineWidth = 1.4; ctx.stroke();
    }
  }
  ctx.restore(); ctx.textBaseline = 'alphabetic';
}

// Effekter för anfallsanimationen (se attackAnimation)
function drawFx(f, t) {
  const dx = (f.x2 || 0) - (f.x1 || 0), dy = (f.y2 || 0) - (f.y1 || 0), ang = Math.atan2(dy, dx);
  if (f.type === 'aim') {
    // Pil som växer fram från anfallaren och en pulserande ring runt målet
    const p = Math.min(1, t / 0.35), fade = t > f.life - 0.3 ? Math.max(0, (f.life - t) / 0.3) : 1;
    const col = sideCol(f.side).rgb;
    const tx = f.x1 + dx * p * 0.86, ty = f.y1 + dy * p * 0.86;
    ctx.save(); ctx.globalAlpha = fade; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,250,235,.9)'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(f.x1, f.y1); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.strokeStyle = `rgb(${col})`; ctx.lineWidth = 4.5; ctx.setLineDash([12, 6]); ctx.lineDashOffset = -t * 60;
    ctx.beginPath(); ctx.moveTo(f.x1, f.y1); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]);
    ctx.translate(tx, ty); ctx.rotate(ang); ctx.fillStyle = `rgb(${col})`; ctx.strokeStyle = 'rgba(255,250,235,.95)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-8, -9); ctx.lineTo(-8, 9); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (p >= 1) { ctx.strokeStyle = `rgba(${col},${0.5 + 0.5 * Math.sin(t * 14)})`; ctx.lineWidth = 3.5; hexPath(ctx, f.x2, f.y2, S - 2 + Math.sin(t * 14) * 2); ctx.stroke(); }
    ctx.restore();
  }
  if (f.type === 'flash' && t < 1.3) {
    // Mynningseld en bit ut från anfallaren, sedan krutrök som stiger
    const mx = f.x1 + Math.cos(ang) * 24, my = f.y1 + Math.sin(ang) * 24;
    if (t < 0.22) {
      const R = (f.art ? 26 : 16) * (1 - t / 0.22 * 0.4);
      const g = ctx.createRadialGradient(mx, my, 1, mx, my, R); g.addColorStop(0, 'rgba(255,255,230,1)'); g.addColorStop(0.4, 'rgba(255,200,60,.95)'); g.addColorStop(1, 'rgba(255,90,0,0)');
      ctx.fillStyle = g; ctx.beginPath();
      for (let i = 0; i < 16; i++) { const a = ang + i * Math.PI / 8, rr = i % 2 ? R * 0.45 : R; i ? ctx.lineTo(mx + Math.cos(a) * rr, my + Math.sin(a) * rr) : ctx.moveTo(mx + Math.cos(a) * rr, my + Math.sin(a) * rr); }
      ctx.closePath(); ctx.fill();
    }
    for (let i = 0; i < (f.art ? 7 : 5); i++) {
      const a = ang + (i - 3) * 0.35, d = 8 + t * (f.art ? 40 : 26) * (0.6 + (i % 3) * 0.25);
      ctx.fillStyle = `rgba(230,228,220,${Math.max(0, 0.75 - t * 0.6)})`;
      ctx.beginPath(); ctx.arc(mx + Math.cos(a) * d, my + Math.sin(a) * d - t * 18, (f.art ? 9 : 6) + t * 14, 0, 7); ctx.fill();
    }
  }
  if (f.type === 'ball' && t < f.dur) {
    // Kanonkula i en båge, eller några musketkulor i rak linje
    const p = t / f.dur;
    if (f.art) {
      const x = f.x1 + dx * p, y = f.y1 + dy * p - Math.sin(p * Math.PI) * Math.min(60, Math.hypot(dx, dy) * 0.25);
      ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.beginPath(); ctx.ellipse(f.x1 + dx * p, f.y1 + dy * p + 6, 5, 2.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#1d1d1d'; ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,170,60,.6)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - dx * 0.06, y - dy * 0.06 + 3); ctx.stroke();
    } else {
      for (let i = -1; i <= 1; i++) {
        const q = Math.max(0, Math.min(1, p - Math.abs(i) * 0.12)), ox = -Math.sin(ang) * i * 6, oy = Math.cos(ang) * i * 6;
        const x = f.x1 + dx * q + ox, y = f.y1 + dy * q + oy;
        ctx.strokeStyle = 'rgba(255,225,120,.95)'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Math.cos(ang) * 12, y - Math.sin(ang) * 12); ctx.stroke();
      }
    }
  }
  if (f.type === 'fire' && t < 1.4) {
    // Eld och rök på målet. Seedad slump så att lågorna rör sig jämnt mellan bildrutorna.
    const R = rng(f.seed | 0), n = f.big ? 16 : 9;
    if (t < 0.35) { ctx.strokeStyle = `rgba(255,230,170,${1 - t / 0.35})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(f.x, f.y, 10 + t * 110, 0, 7); ctx.stroke(); }
    for (let i = 0; i < n; i++) {
      const ox = (R() - 0.5) * 40, delay = R() * 0.25, life = 0.6 + R() * 0.5, q = (t - delay) / life;
      if (q < 0 || q > 1) continue;
      const x = f.x + ox * (1 + q * 0.5), y = f.y + 8 - q * (30 + R() * 30), rr = (f.big ? 10 : 7) * (1 - q * 0.7) + R() * 3;
      ctx.fillStyle = q < 0.35 ? `rgba(255,${220 - q * 300},60,${1 - q})` : `rgba(${200 - q * 120},${70 - q * 40},30,${0.9 - q * 0.8})`;
      ctx.beginPath(); ctx.arc(x, y, rr, 0, 7); ctx.fill();
    }
    if (t > 0.3) for (let i = 0; i < 4; i++) {
      const q = (t - 0.3) / 1.1;
      ctx.fillStyle = `rgba(70,62,55,${0.45 * (1 - q)})`;
      ctx.beginPath(); ctx.arc(f.x + (i - 1.5) * 10, f.y - 10 - q * 40 - i * 4, 8 + q * 16, 0, 7); ctx.fill();
    }
  }
}

// Hexen under muspekaren (närmaste mittpunkt inom en radie)
function pickHex(e) {
  const rc = canvas.getBoundingClientRect();
  const x = (e.clientX - rc.left) / rc.width * LW, y = (e.clientY - rc.top) / rc.height * LH;
  let best = null, bd = 1e9;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const p = center(c, r), d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bd) { bd = d; best = { c, r }; }
  }
  return bd < S * S ? best : null;
}

// ---------- Händelser och start ----------
canvas.addEventListener('mousemove', e => {
  const h = pickHex(e);
  if ((h && hover && h.c === hover.c && h.r === hover.r) || (!h && !hover)) return;
  hover = h; updateInfo();
});
canvas.addEventListener('mouseleave', () => { hover = null; updateInfo(); });
canvas.addEventListener('click', e => { hover = pickHex(e); onClick(); });
canvas.addEventListener('contextmenu', e => { e.preventDefault(); if (busy) return; const h = pickHex(e); if (sel && sel.side === ACTIVE && h && (h.c !== sel.c || h.r !== sel.r)) turnToward(h); else deselect(); });
document.addEventListener('keydown', e => {
  // Inte medan en dialogruta är öppen eller när ett fält eller en knapp har fokus
  if (['mapModal', 'cfgModal', 'overlay'].some(id => document.getElementById(id).style.display === 'flex') || !document.getElementById('startScreen').hidden) return;
  if (/^(INPUT|SELECT|BUTTON|SUMMARY)$/.test(e.target.tagName) && e.key === 'Enter') return;
  if (e.key === 'q' || e.key === 'Q') turnTo(sel ? sel.face + 1 : 0);
  if (e.key === 'e' || e.key === 'E') turnTo(sel ? sel.face - 1 : 0);
  if (e.key === 'Escape') { if (EDIT) { EDIT = null; updateEditBar(); updateUI(); updateInfo(); } else deselect(); }
  if (e.key === 'Enter') endPlayerTurn();
  if ((e.key === 'z' || e.key === 'Z') && !e.altKey) { e.preventDefault(); undo(); }
  if (e.key === 'f' || e.key === 'F') toggleSquare();
});
document.getElementById('endTurn').onclick = endPlayerTurn;
document.getElementById('undoBtn').onclick = undo;
document.getElementById('hUndo').onclick = undo;
document.getElementById('tSquare').onclick = toggleSquare;
document.getElementById('hNext').onclick = endPlayerTurn;
document.getElementById('newGame').onclick = () => { if (!busy && phase !== 'ai') init(); };
document.getElementById('realMap').onclick = () => { if (!busy && phase !== 'ai') openMapPicker(); };
document.getElementById('ovBtn').onclick = () => init();
document.getElementById('ovReal').onclick = () => openMapPicker();
document.getElementById('ovSame').onclick = () => init(REAL, SCEN);
document.getElementById('tLeft').onclick = () => { if (sel) turnTo(sel.face + 1); };
document.getElementById('tRight').onclick = () => { if (sel) turnTo(sel.face - 1); };

// Dialogen "Anpassa slag"
const cfgEl = id => document.getElementById(id);
function showCfg(c) {
  cfgEl('cSize').value = `${c.cols}x${c.rows}`;
  for (const t of UNIT_KEYS) cfgEl('c_' + t).value = c[t];
  checkCfg();
}
// Läser dialogen. Returnerar null och visar varför om valet inte går att spela.
function checkCfg() {
  const [cols, rows] = cfgEl('cSize').value.split('x').map(Number), c = { cols, rows };
  let bad = false;
  for (const t of UNIT_KEYS) { const v = cfgEl('c_' + t).value; c[t] = Number(v); if (v === '' || !Number.isInteger(c[t]) || c[t] < 0) bad = true; }
  const n = armySize(c), max = maxArmy(cols);
  const msg = bad ? 'Skriv hela tal, 0 eller högre.' : n < 2 ? 'Välj minst 2 förband.' : n > max ? `Högst ${max} förband får plats på den här kartan (du har valt ${n}).` : '';
  cfgEl('cMsg').textContent = msg || `${n} förband per armé (högst ${max}).`;
  cfgEl('cMsg').className = msg ? 'err' : '';
  cfgEl('cRandom').disabled = cfgEl('cReal').disabled = !!msg;
  return msg ? null : c;
}
const closeCfg = () => { cfgEl('cfgModal').style.display = 'none'; };
cfgEl('custom').onclick = () => { if (!busy && phase !== 'ai') { showCfg(CFG); cfgEl('cfgModal').style.display = 'flex'; } };
for (const id of ['cSize', 'c_inf', 'c_cav', 'c_art', 'c_ski']) cfgEl(id).oninput = checkCfg;
cfgEl('cDefault').onclick = () => showCfg(DEFAULT_CFG);
cfgEl('cCancel').onclick = closeCfg;
cfgEl('cRandom').onclick = () => { const c = checkCfg(); if (c) { CFG = c; closeCfg(); init(); } };
cfgEl('cReal').onclick = () => { const c = checkCfg(); if (c) { CFG = c; closeCfg(); openMapPicker(); } };
const picToggle = document.getElementById('picToggle');
picToggle.checked = usePics;
picToggle.onchange = () => { usePics = picToggle.checked; store.set('ornar_pics', usePics ? '1' : '0'); updateEditBar(); };

// init() körs först när realmap.js har laddats (den definierar funktionerna för verkliga kartor)
window.addEventListener('DOMContentLoaded', () => {
  requestAnimationFrame(render);
  try { init(); } catch (e) { showFatal('Startfel: ' + (e && e.message) + (e && e.stack ? ' – ' + String(e.stack).split('\n')[1] : '')); }
});
if (document.fonts) document.fonts.ready.then(() => { if (MAP) buildTerrain(); });
