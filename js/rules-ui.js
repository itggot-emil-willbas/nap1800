"use strict";
// ---------- Regelvyn (📜 Regelverket) ----------
// Visar alla värden i RULES (js/rules.js) som tabeller och låter dem ändras medan man spelar.
// Ändringar som inte är sparade ligger kvar i webbläsaren (localStorage) tills de sparas.
// Körs spelet med dev_server.py kan de sparas till js/rules.js och pushas till GitHub direkt.

const clone = o => JSON.parse(JSON.stringify(o));
const RULES_FILE = clone(RULES);              // så som js/rules.js ser ut
const DRAFT_KEY = 'ornar_rules_draft';
const LABELS = {};                            // sökväg → läsbart namn, för listan över ändringar
const rq = sel => document.querySelector(sel);

// Läs/skriv ett värde via en sökväg som 'units.cav.move' eller 'flank.inf.3'
function getAt(obj, path) { return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function setAt(obj, path, v) { const ks = path.split('.'), last = ks.pop(); ks.reduce((o, k) => o[k], obj)[last] = v; }
// Tärningslistor jämförs med nollor där listan är kortare
const valAt = (obj, path) => { const v = getAt(obj, path); return v === undefined && /\.dice\.\d+$/.test(path) ? 0 : v; };

// Osparade ändringar från förra besöket, men bara om de utgår från samma regelfil
(function loadDraft() {
  try {
    const d = JSON.parse(store.get(DRAFT_KEY));
    if (d && d.base === JSON.stringify(RULES_FILE)) { for (const k in RULES) RULES[k] = d.rules[k]; buildFaces(); }
  } catch (e) {}
})();
function saveDraft() {
  if (!changes().length) { try { localStorage.removeItem(DRAFT_KEY); } catch (e) {} return; }
  store.set(DRAFT_KEY, JSON.stringify({ base: JSON.stringify(RULES_FILE), rules: RULES }));
}

// Alla ändringar mot regelfilen: [{ path, label, from, to }]
function changes() {
  const out = [];
  for (const path of Object.keys(LABELS)) {
    const a = valAt(RULES_FILE, path), b = valAt(RULES, path);
    if (a !== b) out.push({ path, label: LABELS[path], from: a, to: b });
  }
  return out;
}
const fmtVal = v => v === true ? 'ja' : v === false ? 'nej' : String(v);

// ---------- Byggstenar ----------
// Sifferfält med − och +. section avgör vad i spelet som behöver uppdateras.
function num(path, label, min, max, section, opts = {}) {
  LABELS[path] = label;
  return `<span class="num" data-path="${path}" data-min="${min}" data-max="${max}" data-sec="${section}"${opts.sign ? ' data-sign="1"' : ''}>` +
    `<button type="button" class="dec" tabindex="-1" aria-label="Minska">−</button><input type="number" min="${min}" max="${max}" step="1" aria-label="${label}">` +
    `<button type="button" class="inc" tabindex="-1" aria-label="Öka">+</button></span>`;
}
function chk(path, label, section) {
  LABELS[path] = label;
  return `<label class="chk" data-path="${path}" data-sec="${section}"><input type="checkbox" aria-label="${label}"><span></span></label>`;
}
function card(id, icon, title, intro, body) {
  return `<section class="rcard" id="${id}"><h3><span class="ri">${icon}</span>${title}</h3>${intro ? `<p class="rintro">${intro}</p>` : ''}${body}</section>`;
}
const MAX_RANGE = 6;
const UNIT_TYPES = UNIT_KEYS;
const SIDE_LABEL = ['Framifrån', 'Främre flank', 'Bakre flank', 'Ryggen'];

function buildRulesView() {
  const N = UNIT_NAMES;
  // Förband
  let units = `<div class="tscroll"><table class="rtable"><thead><tr><th></th><th>Styrka</th><th>Rörelse</th><th title="Hur långt förbandet kan gå och ändå anfalla samma drag">Gå och ändå<br>anfalla</th><th title="Steg om 60° per drag">Vridning<br>(60°/drag)</th>` +
    Array.from({ length: MAX_RANGE }, (_, i) => `<th class="dcol">${i ? `${i + 1} hex` : 'Närstrid'}</th>`).join('') + `<th>Räckvidd</th></tr></thead><tbody>`;
  for (const t of UNIT_TYPES) {
    units += `<tr><th class="who"><canvas class="uicon" data-type="${t}" width="112" height="88"></canvas><span>${N[t]}</span></th>` +
      `<td>${num(`units.${t}.str`, `${N[t]} – styrka`, 1, 8, 'units')}</td>` +
      `<td>${num(`units.${t}.move`, `${N[t]} – rörelse`, 0, 8, 'units')}</td>` +
      `<td>${num(`units.${t}.fireMove`, `${N[t]} – gå och ändå anfalla`, 0, 8, 'units')}</td>` +
      `<td>${num(`units.${t}.turn`, `${N[t]} – vridning per drag`, 0, 3, 'units')}</td>` +
      Array.from({ length: MAX_RANGE }, (_, i) => `<td class="dcol">${num(`units.${t}.dice.${i}`, `${N[t]} – tärningar på avstånd ${i + 1}`, 0, 9, 'units')}</td>`).join('') +
      `<td class="range" data-type="${t}"></td></tr>`;
  }
  units += `</tbody></table></div>`;

  // Riktning
  let facing = `<div class="fwrap"><svg class="fdiag" viewBox="-130 -118 260 236" aria-label="Var målet träffas"></svg><div class="tscroll"><table class="rtable">` +
    `<thead><tr><th>Anfallaren</th>${SIDE_LABEL.map((l, i) => `<th><i class="sw s${i}"></i>${l}</th>`).join('')}</tr></thead><tbody>`;
  for (const t of UNIT_TYPES) facing += `<tr><th class="who"><canvas class="uicon" data-type="${t}" width="112" height="88"></canvas><span>${N[t]}</span></th>` +
    [0, 1, 2, 3].map(i => `<td>${num(`flank.${t}.${i}`, `${N[t]} anfaller ${SIDE_LABEL[i].toLowerCase()}`, -5, 9, 'flank', { sign: 1 })}</td>`).join('') + `</tr>`;
  facing += `</tbody></table>
    <table class="rtable aimt"><thead><tr><th>Anfallaren står</th><th>Rakt mot målet</th><th>Vinklad</th><th>Bakvänd</th></tr></thead><tbody><tr><th>Tärningar</th>` +
    ['straight', 'angled', 'back'].map((k, i) => `<td>${num(`aim.${k}`, `Anfallaren ${['rakt mot målet', 'vinklad', 'bakvänd'][i]}`, -5, 5, 'flank', { sign: 1 })}</td>`).join('') +
    `</tr></tbody></table></div></div>`;

  // Terräng
  let terr = `<div class="tscroll"><table class="rtable"><thead><tr><th></th><th>Tärningar mot<br>förband här</th><th>…om anfallaren<br>är kavalleri</th><th>Skymmer<br>sikt</th><th>Stoppar<br>rörelse</th><th>Ignorerade ⚑</th><th>…extra mot<br>skärmytslare</th><th>…extra om anfallaren<br>är artilleri</th><th>Ingen strid efter<br>att ha gått hit</th></tr></thead><tbody>`;
  for (const t of ['F', 'T', 'H']) {
    const n = TER[t].n;
    terr += `<tr><th class="who"><canvas class="ticon" data-ter="${t}" width="96" height="104"></canvas><span>${n}${t === 'H' ? '<small>gäller bara om anfallaren står lägre</small>' : ''}</span></th>` +
      `<td>${num(`terrain.${t}.mod`, `${n} – tärningar`, -5, 5, 'terrain', { sign: 1 })}</td>` +
      `<td>${num(`terrain.${t}.cavMod`, `${n} – tärningar mot kavalleri`, -5, 5, 'terrain', { sign: 1 })}</td>` +
      `<td>${chk(`terrain.${t}.blocksLOS`, `${n} – skymmer sikt`, 'terrain')}</td>` +
      `<td>${chk(`terrain.${t}.stopsMove`, `${n} – stoppar rörelse`, 'terrain')}</td>` +
      `<td>${num(`terrain.${t}.ignoreFlags`, `${n} – ignorerade ⚑`, 0, 3, 'terrain')}</td>` +
      `<td>${num(`terrain.${t}.skiExtra`, `${n} – extra tärningar mot skärmytslare`, -5, 5, 'terrain', { sign: 1 })}</td>` +
      `<td>${num(`terrain.${t}.artExtra`, `${n} – extra tärningar när artilleri anfaller`, -5, 5, 'terrain', { sign: 1 })}</td>` +
      `<td>${chk(`terrain.${t}.noFireAfterMove`, `${n} – ingen strid efter att ha gått hit`, 'terrain')}</td></tr>`;
  }
  terr += `</tbody></table></div><h4 class="tlhead">Så påverkar terrängen förbanden <small>(följer värdena ovan)</small></h4><div class="terrLegend"></div>`;

  // Tärningen
  const faceNames = { inf: 'Infanteri', cav: 'Kavalleri', art: 'Artilleri', flag: 'Reträtt', sabre: 'Sabel (träffar alla)' };
  let dice = `<div class="faces">` + Object.keys(RULES.faces).map(f =>
    `<div class="face"><span class="die ${f === 'flag' ? 'flag' : f === 'sabre' ? 'hit' : ''}">${FACE_LABEL[f]}</span><span>${faceNames[f]}</span>${num(`faces.${f}`, `Tärningssidor ${faceNames[f].toLowerCase()}`, 0, 6, 'faces')}</div>`).join('') +
    `</div><p class="calc" id="hitCalc"></p>`;

  // Moral, strid, slaget, verklig karta
  const small = (rows) => `<table class="rtable kv"><tbody>${rows.map(([l, h, inp]) => `<tr><th>${l}${h ? `<small>${h}</small>` : ''}</th><td>${inp}</td></tr>`).join('')}</tbody></table>`;
  const morale = small([
    ['Stöd från en granne', 'chans i % att stå emot varje ⚑', num('support.one', 'Stöd från en granne (%)', 0, 100, 'support')],
    ['Stöd från två grannar', 'eller fler', num('support.two', 'Stöd från två grannar (%)', 0, 100, 'support')],
    ['Minsta antal tärningar', 'efter alla avdrag', num('combat.minDice', 'Minsta antal tärningar', 0, 5, 'combat')],
    ['Kavalleri rycker fram', 'efter vunnen närstrid', chk('combat.cavAdvance', 'Kavalleri rycker fram', 'combat')],
  ]);
  const battle = small([
    ['Order per drag', 'vid 10 förband, skalas med arméns storlek', num('battle.ordersPer10', 'Order per drag (vid 10 förband)', 1, 20, 'battle')],
    ['Kavallerichock', 'extra tärningar när kavalleri har ridit fram till fienden och anfaller', num('charge.dice', 'Kavallerichock – extra tärningar', 0, 5, 'move')],
    ['…minsta ridsträcka för chock', 'steg kavalleriet måste ha ridit samma drag', num('charge.minMove', 'Kavallerichock – minsta antal steg', 1, 6, 'move')],
    ['Vridning efter ett steg bakåt', 'steg om 60° (3 = helt om), för alla förband', num('move.backStepTurn', 'Vridning efter ett steg rakt bakåt', 0, 3, 'move')],
    ['Medaljer för seger', 'vid 10 förband, skalas med arméns storlek', num('battle.winPer10', 'Medaljer för seger (vid 10 förband)', 1, 30, 'battle')],
  ]) + `<p class="calc" id="battleCalc"></p>`;
  const square = small([
    ['Fyrkantens anfall', 'tärningar när infanteri i fyrkant anfaller, åt alla håll', num('square.attack', 'Fyrkant – tärningar när den anfaller', -5, 5, 'square', { sign: 1 })],
    ['Fyrkantens skydd', 'tärningar mot fyrkanten, lika från alla håll', num('square.defense', 'Fyrkant – tärningar mot den', -5, 5, 'square', { sign: 1 })],
    ['…om anfallaren är kavalleri', 'ovanpå skyddet', num('square.vsCav', 'Fyrkant – extra tärningar för kavalleri mot den', -5, 5, 'square', { sign: 1 })],
  ]) + `<p class="calc">Att bilda eller bryta fyrkant kostar en order och är förbandets hela drag. I fyrkant kan förbandet inte gå, och det träffas aldrig i flanken eller ryggen.</p>`;
  const real = small([
    ['Högsta andel by', '% av hexarna, i tätorter', num('realMap.maxTownPct', 'Verklig karta – högsta andel by (%)', 0, 100, 'realMap')],
    ['Andel kullar', '% av markhexarna, i kuperad terräng', num('realMap.hillPct', 'Verklig karta – andel kullar (%)', 0, 60, 'realMap')],
  ]) + `<p class="calc">Gäller nästa slagfält som skapas från en verklig plats.</p>`;

  rq('#rulesBody').innerHTML =
    card('rUnits', '⚔', 'Förband', 'Tärningar per avstånd: närstrid är intilliggande hex. 0 = kan inte skjuta på det avståndet. Räckvidden blir sista avståndet med tärningar.', units) +
    card('rFacing', '➶', 'Anfallsriktning', 'Extra tärningar beroende på var målet träffas – högst i ryggen, minst framifrån. Anfallarens egen riktning ger bonus eller avdrag ovanpå.', facing) +
    card('rTerrain', '⛰', 'Terräng', 'Tärningsavdrag mot förband som står i terrängen. Floder går aldrig att korsa utom på broar.', terr) +
    '<div class="rgrid">' +
    card('rDice', '⚂', 'Tärningen', 'Antal sidor med varje symbol. En sida som matchar målets typ eller en sabel ger träff.', dice) +
    card('rMorale', '⚑', 'Moral och strid', '', morale) +
    card('rBattle', '★', 'Slaget', '', battle) +
    card('rSquare', '▣', 'Fyrkant (infanteri)', '', square) +
    card('rReal', '🗺', 'Verklig karta', '', real) +
    '</div>';

  // Händelser
  rq('#rulesBody').addEventListener('click', e => {
    const b = e.target.closest('.num button');
    if (!b) return;
    const box = b.parentElement, inp = box.querySelector('input');
    setNum(box, Number(inp.value) + (b.classList.contains('inc') ? 1 : -1));
  });
  rq('#rulesBody').addEventListener('change', e => {
    const box = e.target.closest('.num'), lab = e.target.closest('.chk');
    if (box) setNum(box, Number(e.target.value));
    if (lab) { setAt(RULES, lab.dataset.path, e.target.checked); afterChange(lab.dataset.sec); }
  });
  refreshRules();
}

function setNum(box, v) {
  const min = Number(box.dataset.min), max = Number(box.dataset.max), path = box.dataset.path;
  v = Math.max(min, Math.min(max, Math.round(Number.isFinite(v) ? v : 0)));
  const m = path.match(/^units\.(\w+)\.dice\.(\d+)$/);
  if (m) {
    // Tärningslistan: fyll ut med nollor, sätt värdet och ta bort nollor på slutet
    const d = RULES.units[m[1]].dice.slice();
    while (d.length <= Number(m[2])) d.push(0);
    d[Number(m[2])] = v;
    while (d.length > 1 && !d[d.length - 1]) d.pop();
    RULES.units[m[1]].dice = d;
  } else setAt(RULES, path, v);
  afterChange(box.dataset.sec);
}
function afterChange(section) {
  saveDraft();
  rulesChanged(section);
  refreshRules();
}

// Visar aktuella värden, markerar ändrade fält och räknar om ikoner och sammanfattningar
function refreshRules() {
  refreshTerrainLegend();
  if (!rq('#rulesBody').firstChild) return;
  document.querySelectorAll('#rulesBody .num').forEach(box => {
    const path = box.dataset.path, v = valAt(RULES, path), was = valAt(RULES_FILE, path), inp = box.querySelector('input');
    if (document.activeElement !== inp) inp.value = v;
    box.classList.toggle('pos', !!box.dataset.sign && v > 0);
    box.classList.toggle('neg', !!box.dataset.sign && v < 0);
    box.classList.toggle('chg', v !== was);
    box.title = v !== was ? `Sparat värde: ${was}` : '';
    box.querySelector('.dec').disabled = v <= Number(box.dataset.min);
    box.querySelector('.inc').disabled = v >= Number(box.dataset.max);
  });
  document.querySelectorAll('#rulesBody .chk').forEach(lab => {
    const v = getAt(RULES, lab.dataset.path), was = getAt(RULES_FILE, lab.dataset.path);
    lab.querySelector('input').checked = v;
    lab.classList.toggle('chg', v !== was);
    lab.title = v !== was ? `Sparat värde: ${fmtVal(was)}` : '';
  });
  document.querySelectorAll('#rulesBody td.range').forEach(td => { const n = UT[td.dataset.type].dice.length; td.textContent = n ? `${n} hex` : '–'; });
  document.querySelectorAll('#rulesBody canvas.uicon').forEach(drawUnitIcon);
  document.querySelectorAll('#rulesBody canvas.ticon').forEach(drawTerrainIcon);
  drawFacingDiagram();
  rq('#hitCalc').innerHTML = 'Träffchans per tärning mot ' + UNIT_TYPES.map(t => `${UNIT_NAMES[t].toLowerCase()} <b>${Math.round(hitP(t) * 100)}%</b>`).join(', ') +
    `, reträtt <b>${Math.round(FACES.filter(f => f === 'flag').length / FACES.length * 100)}%</b>.`;
  rq('#battleCalc').innerHTML = `I pågående slag (${armySize()} förband): <b>${ORDERS}</b> order per drag, <b>${WIN}</b> medaljer för seger.`;
  // Status och knappar
  const ch = changes();
  rq('#rulesDirty').textContent = ch.length || '';
  rq('#rStatus').innerHTML = ch.length
    ? `<b>${ch.length} osparad${ch.length === 1 ? '' : 'e'} ändring${ch.length === 1 ? '' : 'ar'}</b><ul>${ch.slice(0, 12).map(c => `<li>${c.label}: ${fmtVal(c.from)} → <b>${fmtVal(c.to)}</b></li>`).join('')}${ch.length > 12 ? `<li>… och ${ch.length - 12} till</li>` : ''}</ul>`
    : 'Alla värden är som i <code>js/rules.js</code>.';
  rq('#rRevert').disabled = !ch.length;
  rq('#rSave').disabled = !ch.length || rulesServer === null;
}

// ---------- Ikoner ----------
function drawUnitIcon(cv) {
  const g = cv.getContext('2d'), t = cv.dataset.type;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.setTransform(2, 0, 0, 2, 0, 0);
  const u = { side: 'P', type: t, str: UT[t].str, face: 0 };
  withCtx(g, () => (usePics ? drawPicture(u, 28, 22) : drawBox(u, 28, 22)));
}
// Terrängförklaring med en bild av varje hex – i reglerna vid sidan av kartan och i Regelverket
const TL_W = 58, TL_H = Math.round(TL_W * (2 * S + 4) / (W + 2));
function refreshTerrainLegend() {
  document.querySelectorAll('.terrLegend').forEach(el => {
    el.innerHTML = ['.', 'F', 'H', 'T', '~', 'B'].map(t =>
      `<div class="tl"><canvas class="ticon" data-ter="${t}" width="${TL_W * 2}" height="${TL_H * 2}" style="width:${TL_W}px;height:${TL_H}px"></canvas><div><b>${TER[t].n}</b> ${TER[t].d}</div></div>`).join('');
    el.querySelectorAll('canvas.ticon').forEach(drawTerrainIcon);
  });
}
function drawTerrainIcon(cv) {
  const g = cv.getContext('2d'), t = cv.dataset.ter, k = cv.width / (W + 2);
  g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, W + 2, 2 * S + 4);
  drawTile(g, W / 2 + 1, S + 2, t, rng(11));
}
// Hexagon med ett förband i mitten som är vänt åt höger, och de sex grannarna färgade efter träffzon
function drawFacingDiagram() {
  const svg = rq('#rulesBody .fdiag'); if (!svg) return;
  const r = 38, d = r * SQ3, hex = (x, y, s) => Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 180 * (60 * i - 30); return `${(x + s * Math.cos(a)).toFixed(1)},${(y + s * Math.sin(a)).toFixed(1)}`; }).join(' ');
  // Grannar: vinkel från fronten → zon (0 front, 60 främre flank, 120 bakre flank, 180 rygg)
  const zone = [0, 1, 2, 3, 2, 1], name = ['Front', 'Fr. flank', 'Bak. flank', 'Rygg'];
  const best = UNIT_TYPES.map(t => RULES.flank[t]);
  let h = '';
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 3 * i, x = Math.cos(a) * d, y = -Math.sin(a) * d, z = zone[i];
    const vals = [...new Set(best.map(v => sgn(v[z])))].join(' / ');
    h += `<polygon class="fz s${z}" points="${hex(x, y, r - 1.5)}"/><text x="${x.toFixed(1)}" y="${(y - 4).toFixed(1)}" class="fzl">${name[z]}</text><text x="${x.toFixed(1)}" y="${(y + 13).toFixed(1)}" class="fzv">${vals}</text>`;
  }
  h += `<polygon class="fc" points="${hex(0, 0, r - 1.5)}"/><rect x="-17" y="-12" width="34" height="24" rx="4" class="fu"/><path d="M-9-6 9 6M9-6-9 6" class="fx"/><path d="M33 0 22 8 22-8z" class="fa"/>`;
  svg.innerHTML = h;
}

// ---------- Spara ----------
// null = vet inte än, false = ingen utvecklingsserver, annars { branch }
let rulesServer = null;
async function detectServer() {
  // Utvecklingsservern körs bara lokalt – på GitHub Pages och från fil finns den inte
  if (!/^https?:$/.test(location.protocol) || !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { rulesServer = false; }
  else {
    try { const r = await fetch('/api/ping', { cache: 'no-store' }); const j = await r.json(); rulesServer = j.ok ? j : false; } catch (e) { rulesServer = false; }
  }
  rq('#rSave').hidden = !rulesServer;
  rq('#rDownload').hidden = !!rulesServer;
  rq('#rHint').innerHTML = rulesServer
    ? `Sparar <code>js/rules.js</code>, committar den och pushar grenen <b>${rulesServer.branch}</b> till GitHub.`
    : 'För att kunna pusha direkt: starta spelet med <code>python3 dev_server.py</code> och öppna <code>http://localhost:8765</code>. Utan den kan du ladda ner <code>rules.js</code> och lägga den i <code>js/</code>.';
  refreshRules();
}
function commitMessage(ch) {
  const head = ch.length === 1 ? `Regler: ${ch[0].label} ${fmtVal(ch[0].from)} → ${fmtVal(ch[0].to)}` : `Regler: justera ${ch.length} värden`;
  return ch.length === 1 ? head : head + '\n\n' + ch.map(c => `- ${c.label}: ${fmtVal(c.from)} → ${fmtVal(c.to)}`).join('\n');
}
async function saveRules() {
  const ch = changes(); if (!ch.length) return;
  const btn = rq('#rSave'), msg = rq('#rMsg');
  btn.disabled = true; msg.className = ''; msg.textContent = 'Sparar och pushar…';
  try {
    const r = await fetch('/api/rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: RULES, message: commitMessage(ch) }) });
    const j = await r.json();
    if (j.saved) {
      // Filen på disk har nu de nya värdena, även om pushen misslyckades
      for (const k in RULES) RULES_FILE[k] = clone(RULES[k]);
      saveDraft();
    }
    if (j.ok) { msg.className = 'ok'; msg.textContent = j.pushed ? `Pushat till GitHub ✓ (commit ${j.committed})` : (j.note || 'Sparat.'); }
    else { msg.className = 'err'; msg.textContent = j.error || 'Kunde inte spara.'; }
  } catch (e) { msg.className = 'err'; msg.textContent = 'Fick inget svar från dev_server.py – körs den?'; }
  refreshRules();
}
// Samma kompakta format som dev_server.py skriver: korta listor och innersta objekt på en rad
function compactRules(r) {
  return JSON.stringify(r, null, 2)
    .replace(/\[\s+([^\[\]{}]*?)\s+\]/g, (m, g) => '[' + g.replace(/\s*\n\s*/g, ' ') + ']')
    .replace(/\{\s+("[^{}]*?)\s+\}/g, (m, g) => '{ ' + g.replace(/\s*\n\s*/g, ' ') + ' }');
}
function downloadRules() {
  const text = `// Regelverket för Napoleonic Hex General. Alla siffror som styr striden finns här.\n// Ändra helst i spelets regelvy (📜 Regelverket). Körs spelet med \`python3 dev_server.py\`\n// kan regelvyn spara filen och pusha den till GitHub direkt.\nconst RULES = ${compactRules(RULES)};\n`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
  a.download = 'rules.js'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function revertRules() {
  if (!confirm('Återställ alla osparade ändringar till värdena i js/rules.js?')) return;
  for (const k in RULES) RULES[k] = clone(RULES_FILE[k]);
  saveDraft(); rulesChanged('all'); refreshRules();
  rq('#rMsg').textContent = '';
}

// ---------- Växla mellan slaget och regelverket ----------
function showView(v) {
  const rules = v === 'rules';
  if (rules && !rq('#rulesBody').firstChild) buildRulesView();
  rq('#wrap').hidden = rules;
  rq('#rulesView').hidden = !rules;
  document.querySelectorAll('#viewSwitch button[data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  if (rules) refreshRules();
  if (!rules && MAP) buildTerrain();
}
document.querySelectorAll('#viewSwitch button[data-view]').forEach(b => { b.onclick = () => showView(b.dataset.view); });
document.querySelectorAll('.openRules').forEach(a => { a.onclick = e => { e.preventDefault(); showView('rules'); }; });
rq('#rSave').onclick = saveRules;
rq('#rDownload').onclick = downloadRules;
rq('#rRevert').onclick = revertRules;
window.addEventListener('DOMContentLoaded', () => {
  buildRulesView();
  if (changes().length) log(`Du har ${changes().length} osparade regeländringar (se 📜 Regelverket).`, 'sys');
  detectServer();
});
