"use strict";
// ---------- Länder ----------
// Arméer kan ha en färg (PALETTE i game.js) eller ett land. Ett land har mer historiska
// uniformsfärger och en flagga som visas vid kartans sidor. De historiska slagen använder alltid
// länderna som slogs där (SCENARIOS[].nat i scenarios.js).
// Fälten är desamma som i PALETTE: hi/lo = toning, edge = kantlinje, ink = symbolfärg,
// plume = uppslag/plym på bilderna, pip = styrkeprickar. name = landets namn, n/adj/def = hur
// förbanden kallas ("Franska skärmytslare", "Franskt infanteri", "franska armén").
const NATION_PAL = {
  fr: { name: 'Frankrike', n: 'Franska', adj: 'Franskt', def: 'franska', hi: '#4468b8', lo: '#253f80', main: '#2f4f9a', edge: '#d7e0f7', dark: '#1c2f66', rgb: '47,79,154', plume: '#d63a2e', ink: '#fff', pip: '#ffe7a0' },
  gb: { name: 'Storbritannien', n: 'Brittiska', adj: 'Brittiskt', def: 'brittiska', hi: '#c94a3f', lo: '#8c2620', main: '#b0342c', edge: '#f6d6c8', dark: '#661512', rgb: '176,52,44', plume: '#f2e3b3', ink: '#fff', pip: '#ffe7a0' },
  pr: { name: 'Preussen', n: 'Preussiska', adj: 'Preussiskt', def: 'preussiska', hi: '#34466f', lo: '#141d38', main: '#1f2d52', edge: '#c9d3ea', dark: '#0c1428', rgb: '31,45,82', plume: '#c8352c', ink: '#fff', pip: '#ffe7a0' },
  ru: { name: 'Ryssland', n: 'Ryska', adj: 'Ryskt', def: 'ryska', hi: '#3d6c45', lo: '#1a3820', main: '#2a5232', edge: '#d4ead6', dark: '#0f2614', rgb: '42,82,50', plume: '#c8352c', ink: '#fff', pip: '#ffe7a0' },
  at: { name: 'Österrike', n: 'Österrikiska', adj: 'Österrikiskt', def: 'österrikiska', hi: '#ffffff', lo: '#dcd6c6', main: '#f4f1e8', edge: '#2b2116', dark: '#2b2116', rgb: '120,112,90', plume: '#a8322d', ink: '#2b2116', pip: '#8a6a14', light: true, trim: '#8e949b', card: '#56616d' },
  es: { name: 'Spanien', n: 'Spanska', adj: 'Spanskt', def: 'spanska', hi: '#fffaf0', lo: '#e3d8bf', main: '#f6f0e0', edge: '#5a1e14', dark: '#5a1e14', rgb: '140,100,70', plume: '#c8352c', ink: '#5a1e14', pip: '#9a3a20', light: true, trim: '#8e949b', card: '#7a4a32' },
  pt: { name: 'Portugal', n: 'Portugisiska', adj: 'Portugisiskt', def: 'portugisiska', hi: '#7a5636', lo: '#3e2a18', main: '#5e4128', edge: '#efdcc4', dark: '#2c1c0e', rgb: '94,65,40', plume: '#2c3a63', ink: '#fff', pip: '#ffe7a0' },
  se: { name: 'Sverige', n: 'Svenska', adj: 'Svenskt', def: 'svenska', hi: '#4777c0', lo: '#1f4380', main: '#2f5fa8', edge: '#f2d24a', dark: '#16305c', rgb: '47,95,168', plume: '#f2d24a', ink: '#fff', pip: '#f2d24a' },
  bav: { name: 'Bayern', n: 'Bayerska', adj: 'Bayerskt', def: 'bayerska', hi: '#9cc2ea', lo: '#5585bd', main: '#76a3d6', edge: '#14243c', dark: '#14243c', rgb: '118,163,214', plume: '#111111', ink: '#14243c', pip: '#14243c' },
  pl: { name: 'Polen', n: 'Polska', adj: 'Polskt', def: 'polska', hi: '#3a4a88', lo: '#18224a', main: '#27346a', edge: '#f0c8d0', dark: '#101838', rgb: '39,52,106', plume: '#c0263a', ink: '#fff', pip: '#ffd0d8' },
};
for (const k in NATION_PAL) NATION_PAL[k].nation = k;
const NATION_KEYS = Object.keys(NATION_PAL);

// Två arméer med för lite kontrast (t.ex. Frankrike–Preussen eller Sverige–Ryssland) blir svåra att skilja åt.
// Då får den övre armén omvända rutor: ljus botten med färgad kant och symbol (eller mörk botten
// för vita arméer). Själva uniformerna på bilderna behåller sin färg.
function colorsClash(a, b) {
  if (a === b) return true;
  if (a.light || b.light) return !!(a.light && b.light);
  // Viktat avstånd: ögat skiljer rött och grönt tydligt men blått dåligt, så mörkblått mot
  // mörkgrönt (Sverige–Ryssland) räknas som för lite kontrast, men blått mot rött inte
  const p = a.rgb.split(',').map(Number), q = b.rgb.split(',').map(Number);
  return Math.hypot(3 * (p[0] - q[0]), 4 * (p[1] - q[1]), p[2] - q[2]) < 170;
}
function invertedKit(K) {
  if (K.light) return { ...K, hi: '#717c88', lo: '#434c57', edge: '#f4f1e8', ink: '#fff', pip: '#ffe7a0', inv: true, card: '#9c6b4a' };
  return { ...K, hi: '#fbf6e8', lo: '#e3d8bd', edge: K.main, ink: K.main, pip: K.main, inv: true, card: '#a7afb6' };
}

// ---------- Flaggor ----------
// Ritas förenklat i proportionerna 3:2 på en egen liten canvas som sedan återanvänds.
const FLAG_ART = {
  fr: (g, w, h) => { band(g, w, h, ['#24418f', '#f7f4ec', '#d1302a'], true); },
  ru: (g, w, h) => { band(g, w, h, ['#f7f4ec', '#2a52a3', '#d1302a']); },
  at: (g, w, h) => { band(g, w, h, ['#1c1c1c', '#f2c318']); },
  es: (g, w, h) => { band(g, w, h, ['#c8261e', '#f2c318', '#f2c318', '#c8261e']); },
  pl: (g, w, h) => { band(g, w, h, ['#f7f4ec', '#d02234']); },
  pr: (g, w, h) => {
    // Svart och vit med en enkel örn i mitten
    band(g, w, h, ['#f7f4ec']);
    g.fillStyle = '#1c1c1c'; g.fillRect(0, 0, w, h * 0.16); g.fillRect(0, h * 0.84, w, h * 0.16);
    const cx = w / 2, cy = h / 2, s = h * 0.24;
    g.beginPath(); g.ellipse(cx, cy, s * 0.45, s * 0.8, 0, 0, 7); g.fill();
    g.beginPath(); g.moveTo(cx - s * 0.3, cy - s * 0.3); g.lineTo(cx - s * 1.6, cy - s * 0.9); g.lineTo(cx - s * 1.2, cy + s * 0.4); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(cx + s * 0.3, cy - s * 0.3); g.lineTo(cx + s * 1.6, cy - s * 0.9); g.lineTo(cx + s * 1.2, cy + s * 0.4); g.closePath(); g.fill();
  },
  se: (g, w, h) => {
    band(g, w, h, ['#1f5aa6']);
    g.fillStyle = '#f5c400'; g.fillRect(w * 0.31, 0, h * 0.2, h); g.fillRect(0, h * 0.4, w, h * 0.2);
  },
  pt: (g, w, h) => {
    // Vit med kunglig sköld
    band(g, w, h, ['#f7f4ec']);
    const cx = w / 2, cy = h / 2, s = h * 0.32;
    g.fillStyle = '#c8261e'; g.beginPath(); g.moveTo(cx - s * 0.8, cy - s); g.lineTo(cx + s * 0.8, cy - s); g.lineTo(cx + s * 0.8, cy + s * 0.2);
    g.quadraticCurveTo(cx, cy + s * 1.3, cx - s * 0.8, cy + s * 0.2); g.closePath(); g.fill();
    g.fillStyle = '#f7f4ec'; g.beginPath(); g.moveTo(cx - s * 0.45, cy - s * 0.65); g.lineTo(cx + s * 0.45, cy - s * 0.65); g.lineTo(cx + s * 0.45, cy + s * 0.1);
    g.quadraticCurveTo(cx, cy + s * 0.75, cx - s * 0.45, cy + s * 0.1); g.closePath(); g.fill();
    g.fillStyle = '#24418f'; for (const [dx, dy] of [[0, -0.3], [-0.22, 0], [0.22, 0], [0, 0.3], [0, 0]]) g.fillRect(cx + dx * s - s * 0.08, cy + dy * s - s * 0.08, s * 0.16, s * 0.16);
    g.fillStyle = '#e3b21b'; g.beginPath(); g.arc(cx, cy - s * 1.25, s * 0.22, 0, 7); g.fill();
  },
  bav: (g, w, h) => {
    // Vita och blå rutor (rutmönstret i Bayerns vapen)
    band(g, w, h, ['#f7f4ec']);
    g.fillStyle = '#2f7fd0';
    const n = 6, d = w / n;
    for (let i = -1; i <= n; i++) for (let j = -1; j <= n; j++) if ((i + j) % 2 === 0) {
      const x = i * d + (j % 2) * d / 2, y = j * d * 0.6;
      g.beginPath(); g.moveTo(x, y - d * 0.3); g.lineTo(x + d / 2, y); g.lineTo(x, y + d * 0.3); g.lineTo(x - d / 2, y); g.closePath(); g.fill();
    }
  },
  gb: (g, w, h) => {
    // Unionsflaggan från 1801, förenklad
    band(g, w, h, ['#1d3577']);
    g.save(); g.beginPath(); g.rect(0, 0, w, h); g.clip();
    const diag = (col, lw) => { g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.moveTo(0, 0); g.lineTo(w, h); g.moveTo(w, 0); g.lineTo(0, h); g.stroke(); };
    diag('#f7f4ec', h * 0.2); diag('#c8261e', h * 0.07);
    g.fillStyle = '#f7f4ec'; g.fillRect(w / 2 - h * 0.17, 0, h * 0.34, h); g.fillRect(0, h / 2 - h * 0.17, w, h * 0.34);
    g.fillStyle = '#c8261e'; g.fillRect(w / 2 - h * 0.1, 0, h * 0.2, h); g.fillRect(0, h / 2 - h * 0.1, w, h * 0.2);
    g.restore();
  },
};
// Lika breda ränder, vågräta eller (vertical) lodräta
function band(g, w, h, cols, vertical) {
  cols.forEach((c, i) => {
    g.fillStyle = c;
    if (vertical) g.fillRect(Math.floor(w * i / cols.length), 0, Math.ceil(w / cols.length) + 1, h);
    else g.fillRect(0, Math.floor(h * i / cols.length), w, Math.ceil(h / cols.length) + 1);
  });
}
const flagCache = {};
function flagCanvas(code) {
  if (!flagCache[code]) {
    const cv = document.createElement('canvas'); cv.width = 96; cv.height = 64;
    FLAG_ART[code](cv.getContext('2d'), 96, 64);
    flagCache[code] = cv;
  }
  return flagCache[code];
}
// Flagga med stång, lätt vajande. x, y = stångens topp, w = flaggans bredd. dir = −1 vajar åt vänster.
function drawFlag(g, code, x, y, w, dir = 1, alpha = 0.9) {
  if (!FLAG_ART[code]) return;
  const h = w * 2 / 3, src = flagCanvas(code), strips = 12;
  g.save(); g.globalAlpha = alpha;
  g.strokeStyle = '#4e3a22'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, y - 2); g.lineTo(x, y + h * 1.7); g.stroke();
  g.fillStyle = '#c9a54a'; g.beginPath(); g.arc(x, y - 2.5, 1.8, 0, 7); g.fill();
  for (let i = 0; i < strips; i++) {
    const f = i / strips, sw = w / strips, wave = Math.sin(f * 5.2) * h * 0.06 * f;
    const dx = dir > 0 ? x + 1 + f * w : x - 1 - (f + 1 / strips) * w;
    const sx = f * 96;   // flaggans inre kant (vid stången) först, åt båda hållen
    if (dir > 0) g.drawImage(src, sx, 0, 96 / strips, 64, dx, y + wave, sw + 0.6, h);
    else { g.save(); g.translate(dx + sw, y + wave); g.scale(-1, 1); g.drawImage(src, sx, 0, 96 / strips, 64, 0, 0, sw + 0.6, h); g.restore(); }
  }
  g.restore();
}
