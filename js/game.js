"use strict";
// ---------- Konstanter ----------
// Hexagonens radie och bredd i pixlar, samt marginal runt kartan
const S = 40, SQ3 = Math.sqrt(3), W = SQ3 * S, PAD = 14;
// Slagets inställningar. Standard är 13 × 9 hexar och 6 infanteri, 2 kavalleri, 2 artilleri.
const DEFAULT_CFG = { cols: 13, rows: 9, inf: 6, cav: 2, art: 2 };
let CFG = { ...DEFAULT_CFG };
let COLS, ROWS, LW, LH, ORDERS = 4, WIN = 6;
// Rader där respektive sida ställer upp sina trupper
let ZONE;
// Räknar ut spelplanens mått. Canvasen ändras först i applySize().
function setGeometry(cols, rows) {
  COLS = cols; ROWS = rows;
  LW = Math.ceil(PAD * 2 + W * (COLS + 0.5)); LH = Math.ceil(PAD * 2 + S * (2 + 1.5 * (ROWS - 1)));
  ZONE = { P: [ROWS - 3, ROWS - 2, ROWS - 1], A: [0, 1, 2] };
}
setGeometry(CFG.cols, CFG.rows);
// Kör fn som om planen hade storleken i CFG, utan att störa slaget som pågår
function withCfgSize(fn) {
  const c = COLS, r = ROWS;
  setGeometry(CFG.cols, CFG.rows);
  try { return fn(); } finally { setGeometry(c, r); }
}
const armySize = () => CFG.inf + CFG.cav + CFG.art;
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
  if (!R) return { '.': 'Inga effekter.', '~': 'Oframkomlig.', B: 'Vägen över floden.' }[t];
  const parts = [`${sgn(R.mod)} tärning${R.cavMod !== R.mod ? ` (${sgn(R.cavMod)} för kavalleri)` : ''} mot förband här${t === 'H' ? ' om anfallaren inte står på kulle' : ''}.`];
  if (R.blocksLOS) parts.push(t === 'H' ? 'Bryter sikt för lägre skyttar.' : 'Bryter sikt.');
  if (R.stopsMove) parts.push('Stoppar rörelse.');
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
const UNIT_NAMES = { inf: 'Infanteri', cav: 'Kavalleri', art: 'Artilleri' };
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
// Siktlinje: stega längs linjen mellan hexarna och kolla att inget skymmer.
// Den lilla förskjutningen (1e-6) avgör åt vilket håll linjen lutar när den går exakt längs en kant.
function hasLOS(c1, r1, c2, r2, level = -1) {
  const a = ax(c1, r1), b = ax(c2, r2), N = hexDist(c1, r1, c2, r2);
  for (let i = 1; i < N; i++) {
    const t = i / N;
    const [rq, rr] = cubeRound(a.q + 1e-6 + (b.q - a.q) * t, a.r + 2e-6 + (b.r - a.r) * t, a.s - 3e-6 + (b.s - a.s) * t);
    const [c, r] = axToOff(rq, rr);
    if (inB(c, r) && blocksLOS(c, r, level)) return false;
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
  // Mål, utspridda i sidled nära kartans mitt
  const K = objectiveCount(COLS), objs = [];
  for (let i = 0; i < K; i++) {
    const w = COLS / K, c = Math.floor(w * i + w * (0.2 + R() * 0.6));
    objs.push([c, mid + ri(3) - 1]);
  }
  for (const [c, r] of objs) g[r][c] = ['H', 'T', 'H', 'T', '.', 'F'][ri(6)];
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
  OBJECTIVES = objs;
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
const nameOf = u => (u.side === 'P' ? 'Blått ' : 'Rött ') + UT[u.type].n.toLowerCase();
const hitP = type => FACES.filter(f => f === type || f === 'sabre').length / FACES.length;
const inZone = (side, c, r) => ZONE[side].includes(r) && ter(c, r) !== '~';

// Vid start vänder sig förbanden mot fienden, snett in mot mitten
const startFace = (side, c) => side === 'P' ? (c <= (COLS - 1) / 2 ? 1 : 2) : (c <= (COLS - 1) / 2 ? 5 : 4);
function mkUnit(side, type, c, r) {
  return { id: uid++, side, type, c, r, str: UT[type].str, moved: false, moveDist: 0, attacked: false, activated: false, done: false, ax: null, ay: null,
    face: startFace(side, c), face0: startFace(side, c), byTurn: false };
}

// Automatisk uppställning: infanteri längst fram i mitten, artilleri bakom (gärna på kullar), kavalleri på flankerna.
// handicap = antal förband som sidan avstår (tas från den talrikaste typen)
function deploy(side, handicap = 0) {
  const n = { inf: CFG.inf, cav: CFG.cav, art: CFG.art }, midC = (COLS - 1) / 2;
  for (let i = 0; i < handicap; i++) n[Object.keys(n).sort((a, b) => n[b] - n[a])[0]]--;
  const list = ['inf', 'art', 'cav'].flatMap(t => Array(n[t]).fill(t));
  const rows = ZONE[side];
  const front = side === 'P' ? rows[0] : rows[2], mid = rows[1], back = side === 'P' ? rows[2] : rows[0];
  const pref = {
    inf: (c, r) => (r === front ? 0 : r === mid ? 3 : 6) + Math.abs(c - midC) * 0.6 + (ter(c, r) === 'F' || ter(c, r) === 'T' ? -0.8 : 0),
    art: (c, r) => (r === mid ? 0 : r === back ? 1.5 : 3) + Math.abs(c - midC) * 0.4 + (ter(c, r) === 'H' ? -2 : 0) + (ter(c, r) === 'F' ? 2 : 0),
    cav: (c, r) => (r === front ? 2 : 0) + (midC - Math.abs(c - midC)) * 0.6 + (ter(c, r) === 'F' || ter(c, r) === 'T' ? 2 : 0),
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
function init(real) {
  uid = 0; units = []; kills = { P: 0, A: 0 }; over = false; sel = null; selMoves = null; selTargets = [];
  busy = false; turnNo = 1; fx = []; aiIdle = 0; lastScore = { P: 0, A: 0 };
  REAL = real || null;
  if (REAL) setGeometry(REAL.cols, REAL.rows); else setGeometry(CFG.cols, CFG.rows);
  hover = null;
  applySize();
  // Order och segergräns följer arméns storlek (10 förband ger 4 order och 6 medaljer)
  setOrdersAndWin();
  if (REAL) { MAP = REAL.map.slice(); OBJECTIVES = REAL.objectives.map(o => o.slice()); mapSeed = REAL.seed; } else genMap();
  buildTerrain();
  document.querySelector('.sub').textContent = (REAL ? REAL.name : 'Ett fältslag anno 1809') + ' – du för de blå mot AI:ns röda';
  document.getElementById('ovSame').style.display = REAL ? '' : 'none';
  const edge = REAL ? 0 : terrainEdge(), hc = handicapFor(edge);
  deploy('A', edge < 0 ? hc : 0); deploy('P', edge > 0 ? hc : 0);
  objHolder = OBJECTIVES.map(() => null);
  document.getElementById('log').innerHTML = '';
  document.getElementById('dice').innerHTML = '<div class="dh">Tärningar visas här.</div>';
  document.getElementById('overlay').style.display = 'none';
  if (REAL) log(`${REAL.name}! Slagfältet bygger på verklig karta och höjddata.`, 'sys');
  log('Nytt slagfält! Ställ upp dina trupper i det blå området och tryck "Starta slaget".', 'sys');
  if (hc) log(`Terrängen gynnar ${edge > 0 ? 'dig, så du' : 'AI:n, så den'} får ${hc} förband färre.`, 'sys');
  phase = 'deploy';
  updateUI(); updateInfo();
}

// Order per drag och segergräns följer arméns storlek (RULES.battle anger värdet vid 10 förband)
function setOrdersAndWin() {
  ORDERS = Math.max(1, Math.min(20, Math.round(armySize() * RULES.battle.ordersPer10 / 10)));
  WIN = Math.max(objectiveCount(COLS) + 1, Math.min(30, Math.round(armySize() * RULES.battle.winPer10 / 10)));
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
  sel = null;
  log('Slaget börjar! Du har första draget.', 'sys');
  startPlayerTurn();
}

function resetFlags(side) {
  for (const u of units) if (u.side === side) Object.assign(u, { face0: u.face, byTurn: false, moved: false, moveDist: 0, attacked: false, activated: false, done: false });
}

// ---------- Regler ----------
// Bredd-först-sökning över hexar förbandet kan nå i detta drag.
// Skog, by eller att hamna intill en fiende stoppar vidare rörelse.
// Returnerar en Map "c,r" -> { d: antal steg, prev: föregående hex }.
function reachable(u) {
  const res = new Map();
  res.set(key(u.c, u.r), { d: 0, prev: null, c: u.c, r: u.r, stop: false });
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
const canFire = u => !u.attacked && u.moveDist <= UT[u.type].fireMove;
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
function terrainMod(attType, ac, ar, dc, dr) {
  const t = ter(dc, dr), R = RULES.terrain[t];
  if (!R || (t === 'H' && ter(ac, ar) === 'H')) return 0;
  return attType === 'cav' ? R.cavMod : R.mod;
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
function canTurnTo(u, f) { return phase === 'deploy' || Math.abs(turnDiff(u.face0, f)) <= UT[u.type].turn; }
function diceFor(a, ac, ar, d) {
  const n = UT[a.type].dice[hexDist(ac, ar, d.c, d.r) - 1] || 0;
  if (!n) return 0;
  return Math.max(RULES.combat.minDice, n + terrainMod(a.type, ac, ar, d.c, d.r) + aimMod(a.face, ac, ar, d.c, d.r) + flankMod(a.type, d.face, d.c, d.r, ac, ar));
}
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
      if (h) { pop(c, r, '★ +1 medalj', '#ffd24a', -34); log(`${h === 'P' ? 'Du' : 'AI:n'} tar ett medaljmål!`, h); }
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
  log(w === 'P' ? 'SEGER! Fienden flyr fältet.' : 'NEDERLAG. Dina trupper är slagna.', 'sys');
  setTimeout(() => {
    document.getElementById('ovTitle').textContent = w === 'P' ? 'Seger!' : 'Nederlag';
    document.getElementById('ovText').textContent = `Medaljer: du ${score('P')} – AI ${score('A')} efter ${turnNo} drag.`;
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
  const hits = rolls.filter(f => f === d.type || f === 'sabre').length;
  let flags = rolls.filter(f => f === 'flag').length;
  await attackAnimation(a, d, melee, hits);
  showDice(a, d, rolls);
  await sleep(350);
  const fs = flankSide(d.face, d.c, d.r, a.c, a.r);
  if (fs) pop(d.c, d.r, ['', 'I flanken!', 'Bakifrån i flanken!', 'I ryggen!'][fs], '#ffb347', -30);
  log(`${nameOf(a)} → ${nameOf(d).toLowerCase()}${fs ? ' ' + SIDE_NAME[fs] : ''}: ${n} tärn., ${hits} träff${flags ? `, ${flags}⚑` : ''}`, a.side);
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
      if (dest) { await animateMove(d, [dest], true); retreated = true; }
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
  fx.push({ ...base, type: 'aim', t0: now(), life: a.side === 'A' ? 1.5 : 1.1 });
  await sleep(a.side === 'A' ? 750 : 400);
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
function startPlayerTurn() {
  resetFlags('P');
  ordersLeft = ORDERS; phase = 'player'; sel = null;
  updateUI();
}
// Får spelaren välja förbandet? Ett förband förbrukar en order första gången det agerar.
function canAct(u) {
  if (u.side !== 'P' || u.attacked) return false;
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
  if (!sel || busy || over || sel.side !== 'P' || sel.attacked || (phase !== 'deploy' && phase !== 'player')) return;
  f = ((f % 6) + 6) % 6;
  if (f === sel.face) return;
  if (!canTurnTo(sel, f)) { pop(sel.c, sel.r, 'Kan inte vridas mer', '#f4f0e0', -30); return; }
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
  const m = UT[sel.type].turn * Math.sign(turnDiff(sel.face0, want));
  turnTo(sel.face0 + m);
}
function activate(u) { if (!u.activated) { u.activated = true; ordersLeft--; } }

// Uppställning: flytta till tom hex i zonen, eller byt plats med ett annat eget förband
function onDeployClick(h) {
  const u = unitAt(h.c, h.r);
  if (sel) {
    if (u === sel) { deselect(); return; }
    if (u && u.side === 'P') { [u.c, u.r, sel.c, sel.r] = [sel.c, sel.r, u.c, u.r]; updateInfo(); return; }
    if (!u && inZone('P', h.c, h.r)) { sel.c = h.c; sel.r = h.r; updateInfo(); return; }
  }
  if (u && u.side === 'P') { sel = u; updateInfo(); } else { deselect(); if (!u) popPlaceName(h); }
}

// Klick under spelarens drag: anfall valt mål, flytta, eller välj ett förband
async function onClick() {
  const h = hover;
  if (phase === 'deploy') { if (h) onDeployClick(h); else deselect(); return; }
  if (phase !== 'player' || busy || over) return;
  if (!h) { deselect(); return; }
  const u = unitAt(h.c, h.r);
  if (sel) {
    if (u && u.side === 'A' && selTargets.includes(u)) {
      busy = true; activate(sel); const a = sel;
      a.attacked = true; a.moved = true; a.done = true; deselect(); updateUI();
      await attack(a, u);
      busy = false; updateUI(); return;
    }
    const k = key(h.c, h.r);
    if (!u && selMoves && selMoves.has(k) && selMoves.get(k).d > 0) {
      busy = true; const a = sel; activate(a);
      const d = selMoves.get(k).d, path = pathTo(selMoves, k);
      selMoves = null; selTargets = []; updateUI();
      await animateMove(a, path);
      a.moved = true; a.moveDist = d;
      busy = false;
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
  deselect(); phase = 'ai'; updateUI();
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
  if (t === 'F' || t === 'T') v += 0.6;
  if (t === 'H') v += 0.5;
  if (isObj(c, r)) v += u.type === 'art' ? 1.0 : 2.2;
  let threat = 0;
  const en = enemiesOf(u.side);
  for (const e of en) {
    const d = hexDist(e.c, e.r, c, r), T = UT[e.type];
    if (d > T.fireMove + T.dice.length) continue;
    const near = Math.max(1, d - T.fireMove);
    const n = Math.max(1, T.dice[near - 1] + terrainMod(e.type, e.c, e.r, c, r));
    threat += n * hitP(u.type);
  }
  const frailty = 1 + (UT[u.type].str - u.str) * 0.35;
  v -= threat * 0.32 * frailty / agg;
  let nearE = 99; for (const e of en) nearE = Math.min(nearE, hexDist(e.c, e.r, c, r));
  const openObj = OBJECTIVES.filter(([oc, or]) => { const x = unitAt(oc, or); return !x || x.side !== u.side || x === u; });
  let nearO = 0; if (openObj.length) nearO = Math.min(...openObj.map(([oc, or]) => hexDist(oc, or, c, r)));
  if (u.type === 'art') v -= Math.abs(nearE - 3) * 0.3;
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
      u.c = e.c; u.r = e.r;
      const pos = posValue(u, e.c, e.r, agg);
      const tgts = e.d <= UT[u.type].fireMove ? targetsFrom(u, e.c, e.r) : [];
      for (let o = -b; o <= b; o++) {
        u.face = (f0 + o + 6) % 6;
        let atk = 0, tgt = null;
        for (const t of tgts) { const v = attackValue(u, t); if (v > atk) { atk = v; tgt = t; } }
        const gain = atk + pos + faceValue(u, e.c, e.r, u.face, en) - base + Math.random() * 0.05;
        if (!best || gain > best.gain) best = { u, k, reach, tgt, gain, d: e.d, face: u.face };
      }
      u.c = oc; u.r = or; u.face = of;
    }
  }
  return best && best.gain > 0.06 ? best : null;
}
async function aiTurn() {
  resetFlags('A');
  phase = 'ai'; updateUI();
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
    const s = score(side), l = side.toLowerCase() === 'p' ? 'p' : 'a';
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
  st.textContent = over ? 'Slaget är avgjort.' : phase === 'deploy' ? 'Ställ upp dina trupper' : phase === 'player' ? `Drag ${turnNo} – din tur` : 'AI:n manövrerar…';
  const o = document.getElementById('orders');
  if (phase === 'player' && !over) {
    o.innerHTML = 'Order: ' + Array.from({ length: ORDERS }, (_, i) => `<span class="tok ${i < ordersLeft ? '' : 'used'}"></span>`).join('');
  } else if (phase === 'deploy') {
    o.innerHTML = 'Klicka på ett förband och sedan på en ruta i det blå området (eller på ett annat förband för att byta plats).';
  } else o.innerHTML = '&nbsp;';
  for (const id of ['endTurn', 'hNext']) {
    const btn = document.getElementById(id);
    btn.textContent = phase === 'deploy' ? 'Starta slaget ⚔' : id === 'hNext' ? 'Nästa ⏎' : 'Avsluta drag ⏎';
    btn.disabled = !(phase === 'player' || phase === 'deploy') || over;
  }
  document.getElementById('mp').classList.toggle('many', WIN > 7);
  document.getElementById('ma').classList.toggle('many', WIN > 7);
  document.getElementById('hud').classList.toggle('many', WIN > 9);
  updateTurnBar();
  updateHud(st.textContent);
}
function updateTurnBar() {
  const can = sel && sel.side === 'P' && !sel.attacked && !over && (phase === 'deploy' || phase === 'player');
  document.getElementById('turnBar').classList.toggle('on', !!can);
  if (!can) return;
  document.getElementById('tLeft').disabled = !canTurnTo(sel, (sel.face + 1) % 6);
  document.getElementById('tRight').disabled = !canTurnTo(sel, (sel.face + 5) % 6);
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
    if (u.type === 'art') h += `<br><span style="opacity:.85">Skjuter över ${hexLevel(c, r) ? 'alla trupper och kullar' : 'trupper på låg mark, men inte över kullar'}.</span>`;
  }
  if (REAL) h += realInfo(c, r);
  if (phase === 'deploy' && sel) {
    if (!u && inZone('P', c, r)) h += '<br>Klicka för att placera här.';
    else if (u && u.side === 'P' && u !== sel) h += '<br>Klicka för att byta plats.';
  }
  if (phase === 'player' && sel && u && selTargets.includes(u)) {
    const n = diceFor(sel, sel.c, sel.r, u);
    h += `<br><span style="color:#8a2420"><b>Anfall: ${n} tärningar</b>, ${Math.round(hitP(u.type) * 100)}% träff/tärning (≈${(n * hitP(u.type)).toFixed(1)} träffar)<br>Anfallaren ${aimTxt(sel.face, sel.c, sel.r, c, r)}, ${flankTxt(sel.type, u.face, c, r, sel.c, sel.r)}</span>`;
  } else if (phase === 'player' && sel && selMoves && selMoves.has(key(c, r)) && !u) {
    const d = selMoves.get(key(c, r)).d;
    h += `<br>Flytta hit (${d} steg)${d > UT[sel.type].fireMove ? ' – kan inte skjuta efteråt' : ''}`;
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
    // Bron ligger på tvären mot floden
    const wet = [[c - 1, r], [c + 1, r]].some(([a, b]) => inB(a, b) && '~B'.includes(ter(a, b)));
    if (!wet) { g.translate(x, y); g.rotate(Math.PI / 2); g.translate(-x, -y); }
    g.fillStyle = '#8a6a43'; g.fillRect(x - 11, y - S, 22, S * 2);
    g.strokeStyle = '#4e3a22'; g.lineWidth = 1;
    for (let py = y - S; py < y + S; py += 5) { g.beginPath(); g.moveTo(x - 11, py); g.lineTo(x + 11, py); g.stroke(); }
    g.lineWidth = 2; g.beginPath(); g.moveTo(x - 12, y - S); g.lineTo(x - 12, y + S); g.moveTo(x + 12, y - S); g.lineTo(x + 12, y + S); g.stroke();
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
  g.font = `italic 13px ${FONT_B}`; g.fillStyle = 'rgba(60,40,20,.6)';
  g.textAlign = 'right'; g.fillText('Koalitionen ↑', LW - 10, 13); g.textAlign = 'left'; g.fillText('↓ Kejsarens armé', 10, LH - 4);
}

// --- Militär symbol (NATO-box) ---
function drawBox(u, x, y) {
  const w = 44, h = 34;
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.roundRect(x - w / 2 + 2, y - h / 2 + 3, w, h, 5); ctx.fill();
  const grd = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
  if (u.side === 'P') { grd.addColorStop(0, '#4468b8'); grd.addColorStop(1, '#253f80'); }
  else { grd.addColorStop(0, '#c4473f'); grd.addColorStop(1, '#8a2722'); }
  ctx.fillStyle = grd; ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, 5); ctx.fill();
  ctx.strokeStyle = u.side === 'P' ? '#d7e0f7' : '#f6d6c8'; ctx.lineWidth = 1.2; ctx.stroke();
  const sw = 26, sh = 15, sx = x - sw / 2, sy = y - h / 2 + 4;
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.strokeRect(sx, sy, sw, sh);
  ctx.beginPath();
  if (u.type === 'inf') { ctx.moveTo(sx, sy); ctx.lineTo(sx + sw, sy + sh); ctx.moveTo(sx + sw, sy); ctx.lineTo(sx, sy + sh); ctx.stroke(); }
  if (u.type === 'cav') { ctx.moveTo(sx, sy + sh); ctx.lineTo(sx + sw, sy); ctx.stroke(); }
  if (u.type === 'art') { ctx.fillStyle = '#fff'; ctx.arc(x, sy + sh / 2, 3.8, 0, 7); ctx.fill(); }
  drawPips(u, x, y + h / 2 - 7, '#ffe7a0', 'rgba(255,255,255,.18)');
}
function drawPips(u, x, y, on, off) {
  const max = UT[u.type].str, pw = 8, px0 = x - (max * pw) / 2 + pw / 2;
  for (let i = 0; i < max; i++) {
    ctx.beginPath(); ctx.arc(px0 + i * pw, y, 2.8, 0, 7);
    ctx.fillStyle = i < u.str ? on : off; ctx.fill();
  }
}
// --- Bilder ---
function soldier(x, y, coat, facing) {
  // y = fötternas nivå
  ctx.fillStyle = '#f4f1e8'; ctx.fillRect(x - 3, y - 8, 2.4, 7); ctx.fillRect(x + 0.6, y - 8, 2.4, 7);
  ctx.fillStyle = '#1c1712'; ctx.fillRect(x - 3.3, y - 2, 2.8, 2); ctx.fillRect(x + 0.4, y - 2, 2.8, 2);
  ctx.fillStyle = coat; ctx.fillRect(x - 4, y - 17, 8, 10);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 4, y - 17); ctx.lineTo(x + 4, y - 9); ctx.moveTo(x + 4, y - 17); ctx.lineTo(x - 4, y - 9); ctx.stroke();
  ctx.fillStyle = '#f0c8a0'; ctx.beginPath(); ctx.arc(x, y - 19.5, 2.6, 0, 7); ctx.fill();
  ctx.fillStyle = '#1c1712'; ctx.fillRect(x - 3, y - 27, 6, 5.5);
  ctx.fillStyle = coat === '#2f4f9a' ? '#d63a2e' : '#ffffff'; ctx.fillRect(x - 1, y - 30, 2, 3);
  // musköt med bajonett
  ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x + 5 * facing, y - 4); ctx.lineTo(x + 5 * facing, y - 27); ctx.stroke();
  ctx.strokeStyle = '#c8cdd2'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x + 5 * facing, y - 27); ctx.lineTo(x + 5 * facing, y - 33); ctx.stroke();
}
function cannon(x, y, coat, facing) {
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
  soldier(x - 15 * facing, y + 6, coat, -facing);
}
function horseman(x, y, coat, facing) {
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
  // sadel/schabrak
  ctx.fillStyle = coat; ctx.fillRect(-5, -9, 9, 5);
  // ryttare
  ctx.fillStyle = '#f4f1e8'; ctx.fillRect(-1.5, -10, 2.4, 7);
  ctx.fillStyle = coat; ctx.fillRect(-3, -19, 6.5, 10);
  ctx.fillStyle = '#f0c8a0'; ctx.beginPath(); ctx.arc(0.5, -21.5, 2.5, 0, 7); ctx.fill();
  ctx.fillStyle = '#c9a23a'; ctx.beginPath(); ctx.arc(0.5, -23.5, 3, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#1c1712'; ctx.beginPath(); ctx.moveTo(-2.5, -24); ctx.quadraticCurveTo(-7, -25, -9, -18); ctx.lineTo(-6, -21); ctx.fill();
  // sabel
  ctx.strokeStyle = '#d8dde2'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(3, -16); ctx.quadraticCurveTo(9, -24, 10, -31); ctx.stroke();
  ctx.restore();
}
function drawPicture(u, x, y) {
  const w = 50, h = 44, col = u.side === 'P' ? '#2f4f9a' : '#a8322d';
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.roundRect(x - w / 2 + 2, y - h / 2 + 3, w, h, 7); ctx.fill();
  const g = ctx.createRadialGradient(x, y - 6, 4, x, y, 30); g.addColorStop(0, '#fbf3dc'); g.addColorStop(1, '#e2d2a6');
  ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, 7); ctx.fill();
  ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.roundRect(x - w / 2 + 2, y - h / 2 + 2, w - 4, h - 4, 5); ctx.clip();
  const facing = Math.cos(faceAngle(u.face) * Math.PI / 180) >= 0 ? 1 : -1, base = y + 9;
  if (u.type === 'inf') { soldier(x - 12, base, col, facing); soldier(x, base, col, facing); soldier(x + 12, base, col, facing); }
  if (u.type === 'art') cannon(x + 4 * facing, base - 1, col, facing);
  if (u.type === 'cav') horseman(x, base - 1, col, facing);
  ctx.restore();
  ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(x - w / 2 + 3, y + h / 2 - 11, w - 6, 8, 3); ctx.fill();
  drawPips(u, x, y + h / 2 - 7, '#ffe7a0', 'rgba(255,255,255,.25)');
}
function drawUnit(u, x, y) {
  ctx.save();
  if (u.done && phase === (u.side === 'P' ? 'player' : 'ai')) ctx.globalAlpha = 0.55;
  const rot = (faceAngle(u.face) + 90) * Math.PI / 180;
  if (usePics) drawPicture(u, x, y);
  else { ctx.save(); ctx.translate(x, y); ctx.rotate(rot); drawBox(u, 0, 0); ctx.restore(); }
  // Pil som visar fronten
  ctx.translate(x, y); ctx.rotate(rot);
  ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(8, -23); ctx.lineTo(-8, -23); ctx.closePath();
  ctx.fillStyle = '#ffd95a'; ctx.fill(); ctx.strokeStyle = u.side === 'P' ? '#1c2f66' : '#661512'; ctx.lineWidth = 1.8; ctx.stroke();
  ctx.restore();
}
// Medaljmål: guldton, rörlig kant och en medalj med band i ägarens färg
function drawObjective(c, r, now) {
  const { x, y } = center(c, r), u = unitAt(c, r);
  const col = u ? (u.side === 'P' ? '#2f4f9a' : '#a8322d') : '#7d7362';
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
function render(now) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.drawImage(terrainLayer, 0, 0, LW, LH);
  // Uppställningszoner
  if (phase === 'deploy') {
    for (const r of ZONE.P) for (let c = 0; c < COLS; c++) if (inZone('P', c, r)) {
      const { x, y } = center(c, r); hexPath(ctx, x, y, S - 1); ctx.fillStyle = 'rgba(60,100,210,.18)'; ctx.fill();
    }
    for (const r of ZONE.A) for (let c = 0; c < COLS; c++) if (inZone('A', c, r)) {
      const { x, y } = center(c, r); hexPath(ctx, x, y, S - 1); ctx.fillStyle = 'rgba(200,50,40,.10)'; ctx.fill();
    }
  }
  // Dit valt förband kan gå (streckat = kan inte skjuta efteråt)
  if (sel && selMoves && phase === 'player') {
    for (const [, e] of selMoves) {
      if (e.d === 0) continue;
      const { x, y } = center(e.c, e.r);
      hexPath(ctx, x, y, S - 2);
      ctx.fillStyle = e.d <= UT[sel.type].fireMove ? 'rgba(255,250,190,.5)' : 'rgba(255,255,255,.28)';
      ctx.fill();
      if (e.d > UT[sel.type].fireMove) { ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(80,60,20,.5)'; ctx.stroke(); ctx.setLineDash([]); }
    }
  }
  if (hover && !over) {
    const { x, y } = center(hover.c, hover.r);
    hexPath(ctx, x, y, S - 1.5); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2; ctx.stroke();
  }
  // Förband
  for (const u of units) {
    const p = u.ax !== null ? { x: u.ax, y: u.ay } : center(u.c, u.r);
    // Träffat förband skakar en kort stund
    const st = u.shake ? (now - u.shake) / 1000 : 9;
    if (st < 0.5) { p.x += Math.sin(st * 55) * 4 * (1 - st / 0.5); p.y += Math.cos(st * 41) * 1.5 * (1 - st / 0.5); }
    if (u === sel) {
      hexPath(ctx, center(u.c, u.r).x, center(u.c, u.r).y, S - 3);
      ctx.strokeStyle = '#f2c84b'; ctx.lineWidth = 3.5; ctx.stroke();
    }
    drawUnit(u, p.x, p.y);
  }
  for (const [c, r] of OBJECTIVES) drawObjective(c, r, now);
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
  requestAnimationFrame(render);
}

// Effekter för anfallsanimationen (se attackAnimation)
function drawFx(f, t) {
  const dx = (f.x2 || 0) - (f.x1 || 0), dy = (f.y2 || 0) - (f.y1 || 0), ang = Math.atan2(dy, dx);
  if (f.type === 'aim') {
    // Pil som växer fram från anfallaren och en pulserande ring runt målet
    const p = Math.min(1, t / 0.35), fade = t > f.life - 0.3 ? Math.max(0, (f.life - t) / 0.3) : 1;
    const col = f.side === 'A' ? '200,30,20' : '40,80,190';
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
canvas.addEventListener('contextmenu', e => { e.preventDefault(); if (busy) return; const h = pickHex(e); if (sel && sel.side === 'P' && h && (h.c !== sel.c || h.r !== sel.r)) turnToward(h); else deselect(); });
document.addEventListener('keydown', e => {
  // Inte medan en dialogruta är öppen eller när ett fält eller en knapp har fokus
  if (['mapModal', 'cfgModal', 'overlay'].some(id => document.getElementById(id).style.display === 'flex')) return;
  if (/^(INPUT|SELECT|BUTTON|SUMMARY)$/.test(e.target.tagName) && e.key === 'Enter') return;
  if (e.key === 'q' || e.key === 'Q') turnTo(sel ? sel.face + 1 : 0);
  if (e.key === 'e' || e.key === 'E') turnTo(sel ? sel.face - 1 : 0);
  if (e.key === 'Escape') deselect();
  if (e.key === 'Enter') endPlayerTurn();
});
document.getElementById('endTurn').onclick = endPlayerTurn;
document.getElementById('hNext').onclick = endPlayerTurn;
document.getElementById('newGame').onclick = () => { if (!busy && phase !== 'ai') init(); };
document.getElementById('realMap').onclick = () => { if (!busy && phase !== 'ai') openMapPicker(); };
document.getElementById('ovBtn').onclick = () => init();
document.getElementById('ovReal').onclick = () => openMapPicker();
document.getElementById('ovSame').onclick = () => init(REAL);
document.getElementById('tLeft').onclick = () => { if (sel) turnTo(sel.face + 1); };
document.getElementById('tRight').onclick = () => { if (sel) turnTo(sel.face - 1); };

// Dialogen "Anpassa slag"
const cfgEl = id => document.getElementById(id);
function showCfg(c) {
  cfgEl('cSize').value = `${c.cols}x${c.rows}`;
  for (const t of ['inf', 'cav', 'art']) cfgEl('c_' + t).value = c[t];
  checkCfg();
}
// Läser dialogen. Returnerar null och visar varför om valet inte går att spela.
function checkCfg() {
  const [cols, rows] = cfgEl('cSize').value.split('x').map(Number), c = { cols, rows };
  let bad = false;
  for (const t of ['inf', 'cav', 'art']) { const v = cfgEl('c_' + t).value; c[t] = Number(v); if (v === '' || !Number.isInteger(c[t]) || c[t] < 0) bad = true; }
  const n = c.inf + c.cav + c.art, max = maxArmy(cols);
  const msg = bad ? 'Skriv hela tal, 0 eller högre.' : n < 2 ? 'Välj minst 2 förband.' : n > max ? `Högst ${max} förband får plats på den här kartan (du har valt ${n}).` : '';
  cfgEl('cMsg').textContent = msg || `${n} förband per armé (högst ${max}).`;
  cfgEl('cMsg').className = msg ? 'err' : '';
  cfgEl('cRandom').disabled = cfgEl('cReal').disabled = !!msg;
  return msg ? null : c;
}
const closeCfg = () => { cfgEl('cfgModal').style.display = 'none'; };
cfgEl('custom').onclick = () => { if (!busy && phase !== 'ai') { showCfg(CFG); cfgEl('cfgModal').style.display = 'flex'; } };
for (const id of ['cSize', 'c_inf', 'c_cav', 'c_art']) cfgEl(id).oninput = checkCfg;
cfgEl('cDefault').onclick = () => showCfg(DEFAULT_CFG);
cfgEl('cCancel').onclick = closeCfg;
cfgEl('cRandom').onclick = () => { const c = checkCfg(); if (c) { CFG = c; closeCfg(); init(); } };
cfgEl('cReal').onclick = () => { const c = checkCfg(); if (c) { CFG = c; closeCfg(); openMapPicker(); } };
const picToggle = document.getElementById('picToggle');
picToggle.checked = usePics;
picToggle.onchange = () => { usePics = picToggle.checked; store.set('ornar_pics', usePics ? '1' : '0'); };

// init() körs först när realmap.js har laddats (den definierar funktionerna för verkliga kartor)
window.addEventListener('DOMContentLoaded', () => { init(); requestAnimationFrame(render); });
if (document.fonts) document.fonts.ready.then(() => { if (MAP) buildTerrain(); });
