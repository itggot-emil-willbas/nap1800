// Före slaget: ändra kartan och lägg till eller ta bort förband fritt.
// EDIT = null (vanlig uppställning), { mode: 'terrain', t } eller { mode: 'units', side, type } (type 'erase' tar bort).
const BRUSHES = [
  ['.', 'Öppen mark'], ['F', 'Skog'], ['H', 'Kulle'], ['T', 'By'], ['~', 'Vatten'], ['B', 'Bro'], ['obj', 'Medaljmål ★'],
];
let editUnitSide = 'P', editUnitType = 'inf', editBrush = 'F', painting = false;
const editBar = document.getElementById('editBar');

function updateEditBar() {
  const show = phase === 'deploy' && !over;
  editBar.hidden = !show;
  if (!show) return;
  const tab = (m, label) => `<button type="button" data-emode="${m}" class="${EDIT && EDIT.mode === m ? 'on' : ''}">${label}</button>`;
  let h = `<div class="erow">${tab('terrain', '✏ Ändra kartan')}${tab('units', '➕ Lägg till trupper')}` +
    (EDIT ? `<button type="button" id="eDone" class="edone">✓ Klar</button>` : '') + `</div>`;
  if (EDIT && EDIT.mode === 'terrain') {
    h += `<div class="erow brushes">` + BRUSHES.map(([t, n]) =>
      `<button type="button" data-brush="${t}" class="${editBrush === t ? 'on' : ''}" title="${n}"><canvas class="ebi" data-ter="${t}" width="44" height="50"></canvas><span>${n}</span></button>`).join('') + `</div>`;
    h += `<p class="ehint">Klicka eller dra över kartan. Broar läggs på vatten – klicka på en bro för att vrida den. Medaljmål slås på och av.</p>`;
  }
  if (EDIT && EDIT.mode === 'units') {
    const count = s => units.filter(u => u.side === s).length;
    h += `<div class="erow">` + ['P', 'A'].map(s =>
      `<button type="button" data-eside="${s}" class="eside ${s.toLowerCase()} ${editUnitSide === s ? 'on' : ''}">${sideCol(s).n} (${count(s)})</button>`).join('') + `</div>`;
    h += `<div class="erow brushes">` + UNIT_KEYS.map(t =>
      `<button type="button" data-etype="${t}" class="${editUnitType === t ? 'on' : ''}"><canvas class="eui" data-type="${t}" width="112" height="88"></canvas><span>${UNIT_NAMES[t]}</span></button>`).join('') +
      `<button type="button" data-etype="erase" class="${editUnitType === 'erase' ? 'on' : ''}"><span class="ebig">🗑</span><span>Ta bort</span></button></div>`;
    h += `<p class="ehint">Klicka på en tom ruta i sidans uppställningsområde (de första raderna, markerade) för att ställa dit ett förband. Klicka på ett förband för att välja det, klicka igen för att vrida det och på en tom ruta för att flytta det. Order och segergräns följer den största armén.</p>`;
  }
  editBar.innerHTML = h;
  editBar.querySelectorAll('canvas.ebi').forEach(cv => {
    const g = cv.getContext('2d'), t = cv.dataset.ter, k = cv.width / (W + 2);
    g.setTransform(k, 0, 0, k, 0, 0);
    drawTile(g, W / 2 + 1, S + 2, t === 'obj' ? '.' : t, rng(11));
    if (t === 'obj') { g.fillStyle = '#b8860b'; g.font = `bold 40px ${FONT_SC}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('★', W / 2 + 1, S + 4); }
  });
  editBar.querySelectorAll('canvas.eui').forEach(cv => {
    const g = cv.getContext('2d'), t = cv.dataset.type;
    g.setTransform(2, 0, 0, 2, 0, 0);
    const u = { side: editUnitSide, type: t, str: UT[t].str, face: 0 };
    withCtx(g, () => (usePics ? drawPicture(u, 28, 22) : drawBox(u, 28, 22)));
  });
}

editBar.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || phase !== 'deploy') return;
  sel = null;   // knapparna under kartan avmarkerar valt förband
  if (b.dataset.emode) {
    const m = b.dataset.emode;
    EDIT = EDIT && EDIT.mode === m ? null : m === 'terrain' ? { mode: m, t: editBrush } : { mode: m, side: editUnitSide, type: editUnitType };
    sel = null;
  }
  if (b.id === 'eDone') EDIT = null;
  if (b.dataset.brush) { editBrush = b.dataset.brush; EDIT = { mode: 'terrain', t: editBrush }; }
  if (b.dataset.eside) { editUnitSide = b.dataset.eside; EDIT = { mode: 'units', side: editUnitSide, type: editUnitType }; }
  if (b.dataset.etype) { editUnitType = b.dataset.etype; EDIT = { mode: 'units', side: editUnitSide, type: editUnitType }; }
  updateEditBar(); updateUI(); updateInfo();
});

function setTer(c, r, t) { MAP[r] = MAP[r].slice(0, c) + t + MAP[r].slice(c + 1); }

// drag = true när musen dras över kartan: då slås medaljmål inte av och på igen
function editAt(h, drag) {
  if (!EDIT || !h || phase !== 'deploy') return;
  const { c, r } = h, u = unitAt(c, r), t0 = ter(c, r);
  if (EDIT.mode === 'terrain') {
    const t = EDIT.t;
    if (t === 'obj') {
      if (drag) return;
      const i = OBJECTIVES.findIndex(([a, b]) => a === c && b === r);
      if (i >= 0) OBJECTIVES.splice(i, 1);
      else if ('~B'.includes(t0)) { pop(c, r, 'Inte på vatten', '#7a1010'); return; }
      else if (inAnyZone(r)) { pop(c, r, 'Inte där trupperna ställer upp', '#7a1010'); return; }
      else OBJECTIVES.push([c, r]);
      objHolder = OBJECTIVES.map(() => null);
      setOrdersAndWin(); updateUI(); updateInfo(); return;
    }
    // Klick på en befintlig bro med bropenseln vrider den 60° (tre lägen, sedan tillbaka)
    if (t === 'B' && t0 === 'B') { if (!drag) { BRIDGE_DIR[key(c, r)] = (bridgeAxis(c, r) + 1) % 3; buildTerrain(); } return; }
    if (t === t0) return;
    if (t !== 'B' && t0 === 'B') delete BRIDGE_DIR[key(c, r)];
    if (t === 'B' && !'~B'.includes(t0)) { if (!drag) pop(c, r, 'Broar läggs på vatten', '#7a1010'); return; }
    if (t === '~' && u) { if (!drag) pop(c, r, 'Här står ett förband', '#7a1010'); return; }
    if (t === '~' && isObj(c, r)) OBJECTIVES.splice(OBJECTIVES.findIndex(([a, b]) => a === c && b === r), 1);
    setTer(c, r, t);
    buildTerrain(); updateInfo(); return;
  }
  // Förband
  if (EDIT.type === 'erase') {
    if (u) { units.splice(units.indexOf(u), 1); setOrdersAndWin(); updateEditBar(); updateUI(); updateInfo(); }
    return;
  }
  if (drag) return;
  // Klick på förband: välj det, eller vrid det om det redan är valt (byter aldrig plats)
  if (u) { if (u === sel) u.face = u.face0 = (u.face + 5) % 6; else sel = u; updateInfo(); return; }
  // Valt förband flyttas till en tom ruta i den egna uppställningszonen; utanför avmarkeras det
  if (sel) {
    if (inZone(sel.side, c, r)) { sel.c = c; sel.r = r; }
    sel = null; updateInfo(); return;
  }
  if (t0 === '~') { pop(c, r, 'Inte på vatten', '#7a1010'); return; }
  if (!inZone(EDIT.side, c, r)) { pop(c, r, `Bara i de ${ZONE.A.length} första raderna`, '#7a1010'); return; }
  units.push(mkUnit(EDIT.side, EDIT.type, c, r));
  setOrdersAndWin(); updateEditBar(); updateUI(); updateInfo();
}

canvas.addEventListener('mousedown', e => {
  if (!EDIT || phase !== 'deploy' || e.button !== 0) return;
  painting = true; pushUndo('edit'); editAt(pickHex(e), false);
});
canvas.addEventListener('mousemove', e => {
  // Dra för att måla terräng eller ta bort flera förband (inte för att ställa ut förband)
  if (painting && EDIT && (e.buttons & 1) && (EDIT.mode === 'terrain' ? EDIT.t !== 'obj' : EDIT.type === 'erase')) editAt(pickHex(e), true);
});
// Ändrade klicket/draget ingenting tas ångra-steget bort igen
const sameState = s0 => s0.MAP.join() === MAP.join() && JSON.stringify(s0.BR) === JSON.stringify(BRIDGE_DIR) && JSON.stringify(s0.OBJ) === JSON.stringify(OBJECTIVES) &&
  JSON.stringify(s0.units.map(u => [u.id, u.c, u.r, u.face])) === JSON.stringify(units.map(u => [u.id, u.c, u.r, u.face]));
window.addEventListener('mouseup', () => {
  if (painting && undoStack.length && sameState(undoStack[undoStack.length - 1])) { undoStack.pop(); updateUndo(); }
  painting = false;
});

// Klick utanför kartan (och dess knappar) avmarkerar valt förband
document.addEventListener('pointerdown', e => {
  if (!sel || busy || (phase !== 'deploy' && phase !== 'player')) return;
  if (e.target.closest('#board, #turnBar, #hud, .endrow, #startScreen, #rulesView')) return;
  deselect(); updateUI();
});
