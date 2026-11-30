"use strict";
// ---------- Konstanter ----------
// Hexagonens radie och bredd i pixlar, samt marginal runt kartan
const S = 40, SQ3 = Math.sqrt(3), W = SQ3 * S, PAD = 14;
const COLS = 13, ROWS = 9, ORDERS = 4, WIN = 6;
const LW = Math.ceil(PAD * 2 + W * (COLS + 0.5)), LH = Math.ceil(PAD * 2 + S * (2 + 1.5 * (ROWS - 1)));
// Rader där respektive sida ställer upp sina trupper
const ZONE = { P: [6, 7, 8], A: [0, 1, 2] };
const FONT_SC = "'IM Fell English SC', 'Palatino Linotype', Palatino, serif";
const FONT_B = "'IM Fell English', 'Palatino Linotype', Palatino, serif";
const FONT_T = "'Pinyon Script', 'IM Fell English', cursive";
// REAL är null för slumpade kartor, annars data om en verklig plats (se realmap.js)
let MAP, OBJECTIVES, mapSeed = 1, REAL = null;
const TER = {
  '.': { n: 'Öppen mark', d: 'Inga effekter.' },
  F: { n: 'Skog', d: '−1 tärning mot förband här. Bryter sikt. Stoppar rörelse.' },
  H: { n: 'Kulle', d: '−1 tärning om anfallaren inte står på kulle. Bryter sikt.' },
  T: { n: 'By', d: '−1 tärning (−2 för kavalleri). Bryter sikt. Stoppar rörelse.' },
  '~': { n: 'Flod', d: 'Oframkomlig.' },
  B: { n: 'Bro', d: 'Vägen över floden.' },
};
// Förbandstyper: styrka, rörelse, max steg och ändå skjuta (fireMove),
// tärningar per avstånd (index 0 = intilliggande hex)
const UT = {
  inf: { n: 'Infanteri', str: 4, move: 2, fireMove: 1, dice: [3, 2] },
  cav: { n: 'Kavalleri', str: 3, move: 3, fireMove: 3, dice: [3] },
  art: { n: 'Artilleri', str: 2, move: 1, fireMove: 0, dice: [3, 3, 2, 2, 1] },
};
const ARMY = ['inf', 'inf', 'inf', 'inf', 'inf', 'inf', 'cav', 'cav', 'art', 'art'];
// Tärningens sex sidor
const FACES = ['inf', 'inf', 'cav', 'art', 'flag', 'sabre'];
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
// overUnits: artilleri på en kulle skjuter över andra förband (men inte genom terräng)
function blocksLOS(c, r, overUnits) { const t = ter(c, r); return t === 'F' || t === 'T' || t === 'H' || (!overUnits && !!unitAt(c, r)); }
// Siktlinje: stega längs linjen mellan hexarna och kolla att inget skymmer.
// Den lilla förskjutningen (1e-6) avgör åt vilket håll linjen lutar när den går exakt längs en kant.
function hasLOS(c1, r1, c2, r2, overUnits = false) {
  const a = ax(c1, r1), b = ax(c2, r2), N = hexDist(c1, r1, c2, r2);
  for (let i = 1; i < N; i++) {
    const t = i / N;
    const [rq, rr] = cubeRound(a.q + 1e-6 + (b.q - a.q) * t, a.r + 2e-6 + (b.r - a.r) * t, a.s - 3e-6 + (b.s - a.s) * t);
    const [c, r] = axToOff(rq, rr);
    if (inB(c, r) && blocksLOS(c, r, overUnits)) return false;
  }
  return true;
}

// ---------- Kartgenerator (punktsymmetrisk för rättvisans skull) ----------
// Slumpar terräng för kartans övre halva och speglar den till den nedre,
// så att båda sidor får likvärdiga förutsättningar.
function genMap() {
  const R = Math.random, ri = n => Math.floor(R() * n);
  const g = Array.from({ length: ROWS }, () => Array(COLS).fill('.'));
  const inHalf = (c, r) => r < 4 || (r === 4 && c <= 6);
  const set = (c, r, t) => { g[r][c] = t; g[ROWS - 1 - r][COLS - 1 - c] = t; };
  const free = (c, r) => g[r][c] === '.';
  // Mål
  const sideC = 1 + ri(4);
  const objs = [[6, 4], [sideC, 4], [COLS - 1 - sideC, 4]];
  set(6, 4, R() < 0.6 ? 'T' : 'H');
  set(sideC, 4, ['H', 'T', 'H', '.', 'F'][ri(5)]);
  // Flod på rad 3 (speglas till rad 5) från en kant
  if (R() < 0.85) {
    const fromLeft = R() < 0.5, len = 4 + ri(5);
    const cols = Array.from({ length: len }, (_, i) => fromLeft ? i : COLS - 1 - i);
    for (const c of cols) set(c, 3, '~');
    const b1 = 1 + ri(len - 2);
    set(cols[b1], 3, 'B');
    if (len >= 7) { const b2 = b1 < len / 2 ? len - 2 - ri(2) : 1 + ri(2); if (Math.abs(b2 - b1) >= 2) set(cols[b2], 3, 'B'); }
  }
  // Byar
  for (let i = 0, n = 1 + ri(2); i < n; i++) {
    for (let t = 0; t < 20; t++) { const c = ri(COLS), r = 1 + ri(3); if (free(c, r) && inHalf(c, r)) { set(c, r, 'T'); break; } }
  }
  // Skogsdungar
  const clusters = 3 + ri(3);
  for (let i = 0; i < clusters; i++) {
    let c = ri(COLS), r = ri(5);
    if (!inHalf(c, r) || !free(c, r) || isIn(objs, c, r)) continue;
    const size = 1 + ri(3);
    for (let k = 0; k < size; k++) {
      if (inHalf(c, r) && free(c, r) && !isIn(objs, c, r)) set(c, r, 'F');
      const nb = neighbors(c, r);
      [c, r] = nb[ri(nb.length)];
    }
  }
  // Kullar
  for (let i = 0, n = 2 + ri(3); i < n; i++) {
    for (let t = 0; t < 20; t++) { const c = ri(COLS), r = ri(5); if (inHalf(c, r) && free(c, r) && !isIn(objs, c, r)) { set(c, r, 'H'); break; } }
  }
  MAP = g.map(row => row.join(''));
  mapSeed = Math.floor(Math.random() * 1e9);
  OBJECTIVES = objs;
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
const hitP = type => (type === 'inf' ? 3 : 2) / 6;
const inZone = (side, c, r) => ZONE[side].includes(r) && ter(c, r) !== '~';

function mkUnit(side, type, c, r) {
  return { id: uid++, side, type, c, r, str: UT[type].str, moved: false, moveDist: 0, attacked: false, activated: false, done: false, ax: null, ay: null };
}

// Automatisk uppställning: infanteri längst fram i mitten, artilleri bakom (gärna på kullar), kavalleri på flankerna.
function deploy(side) {
  const rows = ZONE[side];
  const front = side === 'P' ? rows[0] : rows[2], mid = rows[1], back = side === 'P' ? rows[2] : rows[0];
  const pref = {
    inf: (c, r) => (r === front ? 0 : r === mid ? 3 : 6) + Math.abs(c - 6) * 0.6 + (ter(c, r) === 'F' || ter(c, r) === 'T' ? -0.8 : 0),
    art: (c, r) => (r === mid ? 0 : r === back ? 1.5 : 3) + Math.abs(c - 6) * 0.4 + (ter(c, r) === 'H' ? -2 : 0) + (ter(c, r) === 'F' ? 2 : 0),
    cav: (c, r) => (r === front ? 2 : 0) + (6 - Math.abs(c - 6)) * 0.6 + (ter(c, r) === 'F' || ter(c, r) === 'T' ? 2 : 0),
  };
  for (const type of ['inf', 'inf', 'inf', 'inf', 'inf', 'inf', 'art', 'art', 'cav', 'cav']) {
    let best = null, bv = 1e9;
    for (const r of rows) for (let c = 0; c < COLS; c++) {
      if (!inZone(side, c, r) || unitAt(c, r)) continue;
      const v = pref[type](c, r) + Math.random() * 1.2;
      if (v < bv) { bv = v; best = [c, r]; }
    }
    units.push(mkUnit(side, type, best[0], best[1]));
  }
}

// Nytt slag: ny karta, nya trupper och uppställningsfas
function init(real) {
  uid = 0; units = []; kills = { P: 0, A: 0 }; over = false; sel = null; selMoves = null; selTargets = [];
  busy = false; turnNo = 1; fx = []; aiIdle = 0; lastScore = { P: 0, A: 0 };
  REAL = real || null;
  if (REAL) { MAP = REAL.map.slice(); OBJECTIVES = REAL.objectives.map(o => o.slice()); mapSeed = REAL.seed; } else genMap();
  buildTerrain();
  document.querySelector('.sub').textContent = (REAL ? REAL.name : 'Ett fältslag anno 1809') + ' – du för de blå mot AI:ns röda';
  document.getElementById('ovSame').style.display = REAL ? '' : 'none';
  deploy('A'); deploy('P');
  objHolder = OBJECTIVES.map(() => null);
  document.getElementById('log').innerHTML = '';
  document.getElementById('dice').innerHTML = '<div class="dh">Tärningar visas här.</div>';
  document.getElementById('overlay').style.display = 'none';
  if (REAL) log(`${REAL.name}! Slagfältet bygger på verklig karta och höjddata.`, 'sys');
  log('Nytt slagfält! Ställ upp dina trupper i det blå området och tryck "Starta slaget".', 'sys');
  phase = 'deploy';
  updateUI(); updateInfo();
}

function startBattle() {
  if (phase !== 'deploy') return;
  sel = null;
  log('Slaget börjar! Du har första draget.', 'sys');
  startPlayerTurn();
}

function resetFlags(side) {
  for (const u of units) if (u.side === side) Object.assign(u, { moved: false, moveDist: 0, attacked: false, activated: false, done: false });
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
        const stop = t === 'F' || t === 'T' || adjEnemy(nc, nr, u.side);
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
// Artilleri som står på en kulle kan skjuta över egna och fientliga förband
const firesOver = (u, c, r) => u.type === 'art' && ter(c, r) === 'H';
// Möjliga mål. Står man intill en fiende får man bara anfalla de intilliggande.
function targetsFrom(u, c, r) {
  const en = enemiesOf(u.side);
  const adj = en.filter(e => hexDist(c, r, e.c, e.r) === 1);
  if (adj.length) return adj;
  const rng = UT[u.type].dice.length;
  const over = firesOver(u, c, r);
  return en.filter(e => { const d = hexDist(c, r, e.c, e.r); return d <= rng && hasLOS(c, r, e.c, e.r, over); });
}
// Tärningsavdrag beroende på målets terräng
function terrainMod(attType, ac, ar, dc, dr) {
  const t = ter(dc, dr);
  if (t === 'F') return -1;
  if (t === 'T') return attType === 'cav' ? -2 : -1;
  if (t === 'H' && ter(ac, ar) !== 'H') return -1;
  return 0;
}
function diceFor(a, ac, ar, d) {
  const n = UT[a.type].dice[hexDist(ac, ar, d.c, d.r) - 1] || 0;
  if (!n) return 0;
  return Math.max(1, n + terrainMod(a.type, ac, ar, d.c, d.r));
}
// Intilliggande egna förband (max 2 räknas) gör att förbandet lättare står emot ⚑
const supportOf = u => Math.min(2, neighbors(u.c, u.r).filter(([c, r]) => { const f = unitAt(c, r); return f && f !== u && f.side === u.side; }).length);
const HOLD_P = [0, 1 / 3, 2 / 3];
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
  const A = center(a.c, a.r), D = center(d.c, d.r);
  fx.push({ type: melee ? 'clash' : 'shot', x1: A.x, y1: A.y, x2: D.x, y2: D.y, t0: performance.now() });
  showDice(a, d, rolls);
  await sleep(650);
  log(`${nameOf(a)} → ${nameOf(d).toLowerCase()}: ${n} tärn., ${hits} träff${flags ? `, ${flags}⚑` : ''}`, a.side);
  if (hits > 0) { d.str -= hits; pop(d.c, d.r, '−' + hits, '#ff5a3c'); }
  else if (!flags) pop(d.c, d.r, 'Miss', '#f4f0e0');
  const oc = d.c, or = d.r;
  let gone = false, retreated = false;
  if (d.str <= 0) { await eliminate(d, a.side); gone = true; }
  else if (flags > 0) {
    const t = ter(d.c, d.r);
    if (t === 'F' || t === 'T') { flags--; log(`${nameOf(d)} håller ställningen (ignorerar ⚑)`, d.side); }
    // Stöd från grannar: varje ⚑ ignoreras med 1/3 (en granne) eller 2/3 (två eller fler) chans
    const sup = supportOf(d);
    if (sup && flags > 0) {
      let held = 0;
      for (let i = 0; i < flags; i++) if (Math.random() < HOLD_P[sup]) held++;
      if (held) {
        flags -= held;
        pop(d.c, d.r, 'Står fast!', '#cfe0ff', -30);
        log(`${nameOf(d)} får stöd av ${sup === 1 ? 'ett grannförband' : 'två grannförband'} och står emot ${held} ⚑`, d.side);
      }
    }
    for (let i = 0; i < flags; i++) {
      const dest = retreatHex(d);
      if (dest) { await animateMove(d, [dest]); retreated = true; }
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
  if (melee && a.type === 'cav' && (gone || retreated) && !unitAt(oc, or)) {
    await sleep(200); await animateMove(a, [[oc, or]]);
    log(`${nameOf(a)} rycker fram`, a.side); updateUI(); checkWin();
  }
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
async function animateMove(u, path) {
  for (const [c, r] of path) {
    await tween(u, center(u.c, u.r), center(c, r), 190);
    u.c = c; u.r = r;
  }
  u.ax = u.ay = null;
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
  if (u.side !== 'P' || u.done || u.attacked) return false;
  if (!u.activated && ordersLeft <= 0) return false;
  if (!u.moved) return true;
  return canFire(u) && targetsFrom(u, u.c, u.r).length > 0;
}
function select(u) {
  sel = u;
  selMoves = u.moved ? null : reachable(u);
  selTargets = canFire(u) ? targetsFrom(u, u.c, u.r) : [];
  updateInfo();
}
function deselect() { sel = null; selMoves = null; selTargets = []; updateInfo(); }
function activate(u) { if (!u.activated) { u.activated = true; ordersLeft--; } }

// Uppställning: flytta till tom hex i zonen, eller byt plats med ett annat eget förband
function onDeployClick(h) {
  const u = unitAt(h.c, h.r);
  if (sel) {
    if (u === sel) { deselect(); return; }
    if (u && u.side === 'P') { [u.c, u.r, sel.c, sel.r] = [sel.c, sel.r, u.c, u.r]; deselect(); return; }
    if (!u && inZone('P', h.c, h.r)) { sel.c = h.c; sel.r = h.r; deselect(); return; }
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
      if (canFire(a) && targetsFrom(a, a.c, a.r).length) select(a);
      else { a.done = true; deselect(); }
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
function aiBestPlan(used) {
  const agg = 1 + Math.max(0, score('P') - score('A')) * 0.15 + Math.min(turnNo, 10) * 0.03 + aiIdle * 0.3 + (score('A') >= WIN - 2 ? 0.4 : 0);
  let best = null;
  for (const u of units.filter(x => x.side === 'A' && !used.has(x))) {
    const base = posValue(u, u.c, u.r, agg);
    const reach = reachable(u);
    const oc = u.c, or = u.r;
    for (const [k, e] of reach) {
      u.c = e.c; u.r = e.r;
      let atk = 0, tgt = null;
      if (e.d <= UT[u.type].fireMove) {
        for (const t of targetsFrom(u, e.c, e.r)) { const v = attackValue(u, t); if (v > atk) { atk = v; tgt = t; } }
      }
      const gain = atk + posValue(u, e.c, e.r, agg) - base + Math.random() * 0.05;
      u.c = oc; u.r = or;
      if (!best || gain > best.gain) best = { u, k, reach, tgt, gain, d: e.d };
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
  updateHud(st.textContent);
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
  const el = document.getElementById('info');
  if (!hover) { el.innerHTML = sel ? `<b>${nameOf(sel)}</b> valt.` : 'Håll muspekaren över en hexagon.'; return; }
  const { c, r } = hover, t = TER[ter(c, r)], u = unitAt(c, r);
  let h = `<b>${t.n}</b>${isObj(c, r) ? ' – <b style="color:#8a6500">★ medaljmål</b> (ger 1 medalj så länge du står här)' : ''}<br><span style="opacity:.8">${t.d}</span>`;
  if (u) {
    const T = UT[u.type];
    h += `<br><b>${nameOf(u)}</b> – styrka ${u.str}/${T.str}, rörelse ${T.move}, räckvidd ${T.dice.length}`;
    const sup = supportOf(u);
    if (sup) h += `<br><span style="opacity:.85">Stöd från ${sup === 1 ? 'en granne' : 'två grannar'}: ${Math.round(HOLD_P[sup] * 100)}% chans att stå emot varje ⚑</span>`;
    if (firesOver(u, c, r)) h += '<br><span style="opacity:.85">Från kullen skjuter kanonerna över andra förband.</span>';
  }
  if (REAL) h += realInfo(c, r);
  if (phase === 'deploy' && sel) {
    if (!u && inZone('P', c, r)) h += '<br>Klicka för att placera här.';
    else if (u && u.side === 'P' && u !== sel) h += '<br>Klicka för att byta plats.';
  }
  if (phase === 'player' && sel && u && selTargets.includes(u)) {
    const n = diceFor(sel, sel.c, sel.r, u);
    h += `<br><span style="color:#8a2420"><b>Anfall: ${n} tärningar</b>, ${Math.round(hitP(u.type) * 100)}% träff/tärning (≈${(n * hitP(u.type)).toFixed(1)} träffar)</span>`;
  } else if (phase === 'player' && sel && selMoves && selMoves.has(key(c, r)) && !u) {
    const d = selMoves.get(key(c, r)).d;
    h += `<br>Flytta hit (${d} steg)${d > UT[sel.type].fireMove ? ' – kan inte skjuta efteråt' : ''}`;
  }
  el.innerHTML = h;
}

// ---------- Rendering ----------
const canvas = document.getElementById('board'), ctx = canvas.getContext('2d');
// Rita i högre upplösning på retinaskärmar
const dpr = Math.min(2, window.devicePixelRatio || 1);
canvas.width = LW * dpr; canvas.height = LH * dpr;
canvas.style.maxWidth = (LW * 1.15) + 'px';
// Terrängen ändras inte under ett slag, så den ritas en gång till en egen canvas
const terrainLayer = document.createElement('canvas');
terrainLayer.width = LW * dpr; terrainLayer.height = LH * dpr;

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
// Ritar all terräng (gräs, skog, kullar, byar, floder, broar) till terrainLayer
function buildTerrain() {
  const g = terrainLayer.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#e8d9b3'; g.fillRect(0, 0, LW, LH);
  const R = rng(mapSeed);
  const base = { '.': '#bcc58a', F: '#a2b26c', H: '#cfb67e', T: '#c6c491', '~': '#6b9ec4', B: '#6b9ec4' };
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const { x, y } = center(c, r), t = ter(c, r);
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
      g.fillStyle = '#8a6a43'; g.fillRect(x - 11, y - S, 22, S * 2);
      g.strokeStyle = '#4e3a22'; g.lineWidth = 1;
      for (let py = y - S; py < y + S; py += 5) { g.beginPath(); g.moveTo(x - 11, py); g.lineTo(x + 11, py); g.stroke(); }
      g.lineWidth = 2; g.beginPath(); g.moveTo(x - 12, y - S); g.lineTo(x - 12, y + S); g.moveTo(x + 12, y - S); g.lineTo(x + 12, y + S); g.stroke();
    }
    g.restore();
    hexPath(g, x, y, S); g.strokeStyle = 'rgba(60,45,25,.35)'; g.lineWidth = 1; g.stroke();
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
  const facing = u.side === 'P' ? 1 : -1, base = y + 9;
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
  usePics ? drawPicture(u, x, y) : drawBox(u, x, y);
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
  fx = fx.filter(f => now - f.t0 < 1600);
  for (const f of fx) {
    const t = (now - f.t0) / 1000;
    if (f.type === 'shot' && t < 0.5) {
      ctx.strokeStyle = `rgba(255,220,120,${1 - t * 2})`; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(f.x1, f.y1); ctx.lineTo(f.x2, f.y2); ctx.stroke();
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = `rgba(235,235,235,${0.7 - t * 1.3})`;
        ctx.beginPath(); ctx.arc(f.x1 + Math.sin(i * 2) * 10 * (1 + t * 2), f.y1 - 10 * t * 3 + Math.cos(i * 3) * 6, 6 + t * 16, 0, 7); ctx.fill();
      }
    }
    if (f.type === 'clash' && t < 0.6) {
      const mx = (f.x1 + f.x2) / 2, my = (f.y1 + f.y2) / 2;
      ctx.strokeStyle = `rgba(255,240,200,${1 - t / 0.6})`; ctx.lineWidth = 3;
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
canvas.addEventListener('contextmenu', e => { e.preventDefault(); if (!busy) deselect(); });
document.addEventListener('keydown', e => {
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
const picToggle = document.getElementById('picToggle');
picToggle.checked = usePics;
picToggle.onchange = () => { usePics = picToggle.checked; store.set('ornar_pics', usePics ? '1' : '0'); };

// init() körs först när realmap.js har laddats (den definierar funktionerna för verkliga kartor)
window.addEventListener('DOMContentLoaded', () => { init(); requestAnimationFrame(render); });
if (document.fonts) document.fonts.ready.then(() => { if (MAP) buildTerrain(); });
