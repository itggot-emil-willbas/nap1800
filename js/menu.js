// Startskärmen: motståndare, färger, snabbstart, verklig plats, anpassat slag, historiska slag och grunderna.
const st = id => document.getElementById(id);
const startScreen = st('startScreen');
// Valt läge gäller från nästa slag som startas; "Tillbaka" behåller slaget som pågår
let menuTwo = store.get('ornar_mode') === 'two';

function setMenuMode(two) {
  menuTwo = two; store.set('ornar_mode', two ? 'two' : 'ai');
  st('stMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.mode === 'two') === two));
  st('stModeHint').textContent = two
    ? 'Turas om vid samma skärm. Den nedre armén ställer upp först och har första draget.'
    : 'Du för den nedre armén, datorn den övre.';
  st('stLblP').textContent = two ? 'Spelare 1 (nere)' : 'Din armé';
  st('stLblA').textContent = two ? 'Spelare 2 (uppe)' : 'Datorns armé';
}

// Färger eller länder. Med länder får arméerna historiska uniformsfärger och en flagga vid kartan.
// Valet gäller slumpade slag, anpassade slag och verkliga platser – historiska slag har egna länder.
let colMode = store.get('ornar_colmode') || (PALETTE[USER_COLORS.P].nation ? 'nat' : 'col');
function buildSwatches() {
  st('stColMode').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.cm === colMode));
  st('stColHint').textContent = colMode === 'nat'
    ? 'Historiska uniformsfärger och landets flagga vid kartans sida. Är två länders färger lika får den övre armén omvända rutor.'
    : 'De historiska slagen använder alltid länderna som slogs där.';
  const keys = colMode === 'nat' ? NATION_KEYS : COLOR_KEYS;
  document.querySelectorAll('#startScreen .swatches').forEach(box => {
    const side = box.dataset.side, other = side === 'P' ? 'A' : 'P';
    box.classList.toggle('nat', colMode === 'nat');
    box.innerHTML = keys.map(k => {
      const p = PALETTE[k], label = p.name || p.n;
      const inner = p.nation ? `<canvas class="flag" data-flag="${k}" width="60" height="40"></canvas>` : '';
      return `<button type="button" data-col="${k}" title="${label}" aria-label="${label}"${p.nation ? '' : ` style="background:linear-gradient(${p.hi},${p.lo})"`}` +
        ` class="${USER_COLORS[side] === k ? 'on' : ''}" ${USER_COLORS[other] === k ? 'disabled' : ''}>${inner}</button>`;
    }).join('') + (colMode === 'nat' ? `<span class="selname">${PALETTE[USER_COLORS[side]].name || ''}</span>` : '');
    box.querySelectorAll('canvas.flag').forEach(cv => { const g = cv.getContext('2d'); g.drawImage(flagCanvas(cv.dataset.flag), 0, 0, 60, 40); });
  });
}
function chooseColors(c) {
  USER_COLORS = c; store.set('ornar_colors', JSON.stringify(c));
  // Slaget som pågår byter också, utom historiska slag som har sina egna länder
  if (!(SCEN && SCEN.nat)) setColors({ ...c });
}
startScreen.addEventListener('click', e => {
  const m = e.target.closest('#stColMode button');
  if (m) {
    colMode = m.dataset.cm; store.set('ornar_colmode', colMode);
    // Byt till något i det valda läget om det som är valt hör till det andra
    const pick = (side, avoid) => {
      const cur = USER_COLORS[side], keys = colMode === 'nat' ? NATION_KEYS : COLOR_KEYS;
      if (keys.includes(cur) && cur !== avoid) return cur;
      const pref = colMode === 'nat' ? (side === 'P' ? 'fr' : 'gb') : (side === 'P' ? 'blue' : 'red');
      return pref !== avoid ? pref : keys.find(k => k !== avoid);
    };
    const P = pick('P'), A = pick('A', P);
    chooseColors({ P, A }); buildSwatches(); return;
  }
  const b = e.target.closest('.swatches button'); if (!b || b.disabled) return;
  const side = b.parentElement.dataset.side;
  chooseColors({ ...USER_COLORS, [side]: b.dataset.col });
  buildSwatches();
  if (!st('stTutBox').hidden) buildTutorial();
});

// Liten förhandsbild av ett historiskt slagfält
function drawScenarioPreview(cv, sc) {
  const { map, objs } = parseScenario(sc);
  const lw = PAD * 2 + W * (sc.cols + 0.5), lh = PAD * 2 + S * (1.5 * sc.rows + 0.5);
  cv.width = 240 * dpr; cv.height = Math.round(240 * lh / lw) * dpr;
  const g = cv.getContext('2d'), k = cv.width / lw, R = rng(sc.id.length * 7919);
  g.setTransform(k, 0, 0, k, 0, 0);
  for (let r = 0; r < sc.rows; r++) for (let c = 0; c < sc.cols; c++) {
    const { x, y } = center(c, r);
    drawTile(g, x, y, map[r][c], R);
  }
  g.font = `bold 46px ${FONT_SC}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [c, r] of objs) {
    const { x, y } = center(c, r);
    g.fillStyle = '#ffd95a'; g.strokeStyle = '#5c430c'; g.lineWidth = 3; g.strokeText('★', x, y); g.fillText('★', x, y);
  }
  // Arméernas sidor i ländernas färger, med flaggor
  const nat = sc.nat || { P: ['fr'], A: ['ru'] };
  g.fillStyle = `rgba(${PALETTE[nat.A[0]].rgb},.85)`; g.fillRect(0, 0, lw, 10);
  g.fillStyle = `rgba(${PALETTE[nat.P[0]].rgb},.85)`; g.fillRect(0, lh - 10, lw, 10);
  nat.A.forEach((f, i) => drawFlag(g, f, 22 + i * 100, 22, 78, 1, 1));
  nat.P.forEach((f, i) => drawFlag(g, f, 22 + i * 100, lh - 22 - 78 * 2 / 3 * 1.7, 78, 1, 1));
}
function buildScenarioCards() {
  const size = sc => sc.cols >= 21 ? 'Stort' : sc.cols >= 17 ? 'Medel' : 'Litet';
  const n = a => UNIT_KEYS.reduce((s, t) => s + (a[t] || 0), 0);
  st('stScen').innerHTML = SCENARIOS.map((sc, i) =>
    `<button type="button" class="scard" data-scen="${i}"><canvas></canvas>` +
    `<span class="sn">${sc.name}<small>${sc.year}</small></span>` +
    `<span class="ss">${size(sc)} slagfält ${sc.cols} × ${sc.rows} · ${n(sc.army.P)} mot ${n(sc.army.A)} förband · mot ${sc.enemy.toLowerCase()}</span>` +
    `<span class="sd">${sc.desc}</span></button>`).join('');
  st('stScen').querySelectorAll('.scard').forEach(b => drawScenarioPreview(b.querySelector('canvas'), SCENARIOS[b.dataset.scen]));
}

// Grunderna – en enkel genomgång tills den riktiga introduktionen finns
function buildTutorial() {
  const range = d => d.map((n, i) => n ? `${n}${i ? ` på ${i + 1} hex` : ' i närstrid'}` : '').filter(Boolean).join(', ');
  const special = {
    inf: 'Arméns ryggrad. Tål mycket och står bra i skog och byar.',
    cav: 'Snabbt och slagkraftigt i närstrid, särskilt mot flanken och ryggen. Rycker fram efter en seger.',
    art: 'Skjuter längst av alla och kan skjuta över trupper från en kulle, men är långsamt och sårbart.',
    ski: 'Lätt infanteri i öppen ordning: bara få man, men skjuter långt, rör sig snabbt och är svåra att träffa i skog.',
  };
  st('stTutBox').innerHTML = `<h3>Grunderna</h3>
    <div class="tutunits">${UNIT_KEYS.map(t => { const u = UT[t]; return `<div class="tutunit"><canvas data-type="${t}" width="112" height="88"></canvas>
      <b>${UNIT_NAMES[t]}</b><span>Styrka ${u.str} · rörelse ${u.move} · vrider ${u.turn} steg<br>Tärningar: ${range(u.dice)}</span>
      <span style="grid-column:1 / -1">${special[t]}</span></div>`; }).join('')}</div>
    <p><b>Ditt drag:</b> du får ge <b>${ORDERS} order</b>. En order = ett förband som går, vrider sig och/eller anfaller. Den gula pilen visar fronten.</p>
    <p><b>Strid:</b> varje tärning som visar målets symbol eller ⚔ är en träff. ⚑ tvingar målet bakåt. Anfall rakt framåt, och helst mot fiendens flank eller rygg.</p>
    <p><b>Seger:</b> först till <b>${WIN} medaljer</b> – en för varje utslaget fiendeförband och en för varje ★-mål du håller.</p>
    <p class="tutnote">Den här genomgången är en platshållare. En steg-för-steg-introduktion kommer när reglerna är finslipade. Alla exakta värden finns under 📜 Regelverket.</p>`;
  st('stTutBox').querySelectorAll('canvas').forEach(cv => {
    const g = cv.getContext('2d'), t = cv.dataset.type;
    g.setTransform(2, 0, 0, 2, 0, 0);
    withCtx(g, () => (usePics ? drawPicture({ side: 'P', type: t, str: UT[t].str, face: 0 }, 28, 22) : drawBox({ side: 'P', type: t, str: UT[t].str, face: 0 }, 28, 22)));
  });
}

function showMenu() {
  st('stVer').textContent = 'v' + VERSION;
  setMenuMode(menuTwo); buildSwatches(); buildScenarioCards();
  st('stResume').hidden = !units || !units.length || over;
  startScreen.hidden = false;
}
const hideMenu = () => { startScreen.hidden = true; };
// Starta ett nytt slag med valt läge
function begin(fn) { TWO_PLAYER = menuTwo; hideMenu(); fn(); }

st('stMode').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setMenuMode(b.dataset.mode === 'two'); });
st('stQuick').onclick = () => begin(() => init());
st('stReal').onclick = () => begin(() => openMapPicker());
st('stCustom').onclick = () => begin(() => { showCfg(CFG); cfgEl('cfgModal').style.display = 'flex'; });
st('stTut').onclick = () => {
  const box = st('stTutBox'); box.hidden = !box.hidden;
  st('stTut').classList.toggle('on', !box.hidden);
  if (!box.hidden) { buildTutorial(); box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
};
st('stScen').addEventListener('click', e => { const b = e.target.closest('.scard'); if (b) begin(() => init(null, SCENARIOS[b.dataset.scen])); });
st('stResume').onclick = hideMenu;
st('menuBtn').onclick = () => { if (!busy && phase !== 'ai') showMenu(); };
st('ovMenu').onclick = () => { st('overlay').style.display = 'none'; showMenu(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !startScreen.hidden && units && units.length && !over) hideMenu(); });

// Helskärm. iPhone saknar helskärm för webbsidor – där blir spelet en helskärmsapp
// via Dela → "Lägg till på hemskärmen" (manifest.webmanifest och apple-meta i index.html).
const docEl = document.documentElement;
const fsSupported = !!(docEl.requestFullscreen || docEl.webkitRequestFullscreen);
const inApp = (window.matchMedia && matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches) || navigator.standalone === true;
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const IOS_HINT = 'På iPhone: tryck på Dela-knappen (fyrkanten med pil) och välj "Lägg till på hemskärmen". Öppna sedan spelet från hemskärmen – då visas det utan adressfält.';
function toggleFullscreen() {
  if (isFull()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  if (fsSupported) {
    const p = (docEl.requestFullscreen || docEl.webkitRequestFullscreen).call(docEl, { navigationUI: 'hide' });
    if (p && p.catch) p.catch(() => {});
  } else { const hnt = st('fsHint'); hnt.textContent = IOS_HINT + ' (Tryck för att stänga.)'; hnt.hidden = !hnt.hidden; }
}
function updateFsButtons() {
  const b = st('fsBtn'), full = isFull(), label = full ? 'Lämna helskärm' : 'Helskärm';
  b.hidden = inApp; b.classList.toggle('full', full); b.title = label; b.setAttribute('aria-label', label);
}
st('fsBtn').onclick = toggleFullscreen;
st('fsHint').onclick = () => { st('fsHint').hidden = true; };
// Helskärm på dator: kartan tar hela bredden och sidopanelen hamnar under (css: body.fs)
function updateFsLayout() { document.body.classList.toggle('fs', isFull() && innerWidth > 1080); }
document.addEventListener('fullscreenchange', updateFsLayout);
document.addEventListener('webkitfullscreenchange', updateFsLayout);
window.addEventListener('resize', updateFsLayout);
document.addEventListener('fullscreenchange', updateFsButtons);
document.addEventListener('webkitfullscreenchange', updateFsButtons);
updateFsButtons();

setColors(battleColors());
TWO_PLAYER = menuTwo;
window.addEventListener('DOMContentLoaded', showMenu);
