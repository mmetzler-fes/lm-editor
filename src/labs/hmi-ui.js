// ==================== SPS-LABOR PRO: HMI-BILD (Bedienung) ====================
//
// Aufgebaut wie die Anlage: Elemente aus der Leiste, ziehen, antippen → Eigenschaften (solange die SPS steht).
// Jedes Element hängt an einer Variable des HMI-Datenbausteins – das ist die Schnittstelle SPS–HMI; im
// Programm "HMI".Name. Im Lauf: Taster drücken, Schalter umlegen, Zahl eingeben. Zeichnen: hmiSvg (plc-core.js).

import { HMI_TYPES, hmiSvg, hmiFromDb, plcHmiDb, plcVars, plcNewBlock, plcInitValue } from './plc-core.js';
import { h, field, svgPoint, mountZoomViewport } from './labs.js';

const lc = (s) => String(s ?? '').trim().toLowerCase();
const snap = (v) => Math.round(v * 4) / 4;
const COLORS = [['green', 'grün'], ['red', 'rot'], ['yellow', 'gelb'], ['blue', 'blau'], ['white', 'weiß']];

/**
 * ctx: { getSt, changed, teacher, say, uid, running, values(): { vals, types }, pressed, inputs, onInput(var, wert),
 *        onPress(), openPop, closePop }. Liefert { render() }.
 */
export function mountHmi(host, ctx) {
  const { getSt, changed, teacher, say, uid, pressed, inputs, openPop, closePop } = ctx;
  const hmi = () => getSt().hmi;
  const canEdit = () => !ctx.running() && (teacher || !hmi()?.locked);
  let sel = null;
  const bar = h('div', { class: 'lab-row hmi-bar' });
  const stage = h('div', { class: 'hmi-stage' });
  const viewport = h('div', { class: 'hmi-viewport' }, stage);
  const zoom = mountZoomViewport(viewport, stage);
  host.append(h('div', { class: 'pro-hmi-title', text: '🖥 HMI' }), bar, viewport);

  /** HMI-Datenbaustein (legt ihn an, wenn es keinen gibt). */
  function hmiDb(create = false) {
    let db = plcHmiDb(getSt());
    if (!db && create) {
      const st = getSt();
      const used = new Set((st.blocks || []).map((b) => lc(b.name)));
      let name = 'HMI';
      for (let k = 2; used.has(lc(name)); k++) name = `HMI${k}`;
      db = plcNewBlock(st, 'DB', { name, hmi: true, comment: 'Schnittstelle SPS–HMI', vars: { static: [] } });
      (st.blocks ||= []).push(db);
    }
    return db;
  }
  const dbVars = () => plcVars(hmiDb(), 'static').filter((v) => v.name);
  const typeOf = (n) => String(dbVars().find((v) => lc(v.name) === lc(n))?.type || '').toUpperCase();

  function renderBar() {
    if (!hmi()) {
      bar.replaceChildren(h('button', { type: 'button', class: 'lab-btn', title: 'Bedienfeld mit Tastern, Lampen, Anzeigen – die Variablen stehen im HMI-Datenbaustein', onclick: () => {
        const db = hmiDb(true);
        getSt().hmi = hmiFromDb(db);
        changed();
      } }, '🖥 HMI-Bild anlegen'));
      return;
    }
    const edit = canEdit();
    bar.replaceChildren(...[
      ...(edit ? Object.entries(HMI_TYPES).map(([type, d]) => h('button', { type: 'button', class: 'lab-mini', title: d.what, onclick: () => add(type) }, d.label)) : []),
      edit ? h('button', { type: 'button', class: 'lab-mini', title: 'Größe des Bilds, festlegen, entfernen', onclick: (e) => popHmi(e) }, '⚙ HMI') : null,
      !teacher && hmi().locked ? h('span', { title: 'HMI-Bild vorgegeben', text: '🔒' }) : null,
    ].filter(Boolean));
  }

  function add(type) {
    const d = HMI_TYPES[type];
    const items = (hmi().items ||= []);
    const n = items.length;
    const it = { id: uid('h'), type, x: 0.5 + (n % 3) * 3.5, y: 0.8 + (Math.floor(n / 3) % 4) * 1.8, w: d.w, h: d.h, ...(d.none ? {} : { var: '' }), label: type === 'text' ? 'Text' : '' };
    if (type === 'lamp') it.color = 'green';
    if (type === 'bar') Object.assign(it, { min: 0, max: 100 });
    items.push(it);
    sel = it.id;
    changed();
    say('Neues Element oben links – ziehen zum Platzieren, antippen für Variable und Beschriftung.');
  }

  function popHmi(e) {
    const p = hmi();
    const num = (v, on) => field(String(v ?? ''), (x) => { const k = parseFloat(String(x).replace(',', '.')); if (Number.isFinite(k) && k > 0) { on(k); changed(); } }, { size: 4 });
    openPop(e, '⚙ HMI-Bild',
      h('div', { class: 'lab-row' }, h('span', { text: 'Breite ' }), num(p.w, (k) => { p.w = k; }), h('span', { text: ' Höhe ' }), num(p.h, (k) => { p.h = k; })),
      teacher ? h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!p.locked, onchange: (ev) => { if (ev.target.checked) p.locked = true; else delete p.locked; changed(); } }), ' 🔒 für Schüler fest (nur bedienen)') : null,
      h('div', { class: 'lab-row' }, h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => {
        if (!confirm('HMI-Bild entfernen? Die Variablen im HMI-Datenbaustein bleiben.')) return;
        delete getSt().hmi;
        closePop();
        changed();
      } }, '✕ HMI-Bild entfernen')));
  }

  /** Eigenschaften: Variable (vorhanden oder neu im HMI-DB), Beschriftung, Farbe, Größe … */
  function popItem(it, e) {
    const d = HMI_TYPES[it.type];
    const set = (k) => (v) => { if (v === '' || v === undefined) delete it[k]; else it[k] = v; changed(); };
    const num = (k, size = 4) => field(String(it[k] ?? ''), (x) => { const v = parseFloat(String(x).replace(',', '.')); if (Number.isFinite(v)) set(k)(v); else if (!String(x).trim()) set(k)(''); }, { size });
    const fits = (v) => (d.bool ? String(v.type).toUpperCase() === 'BOOL' : ['INT', 'DINT', 'REAL', 'TIME'].includes(String(v.type).toUpperCase()));
    const rows = [];
    if (!d.none) {
      const list = dbVars().filter(fits);
      const newName = field('', () => {}, { size: 10, placeholder: d.bool ? 'xName' : 'iName' });
      const newType = d.bool ? null : h('select', {}, ...['INT', 'DINT', 'REAL'].map((t) => h('option', { value: t }, t)));
      rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'Variable' }),
        h('select', { onchange: (ev) => set('var')(ev.target.value) },
          h('option', { value: '', selected: !it.var }, '–'),
          ...list.map((v) => h('option', { value: String(v.name).trim(), selected: lc(it.var) === lc(v.name) }, `${v.name} (${v.type})`)),
          ...(it.var && !list.some((v) => lc(v.name) === lc(it.var)) ? [h('option', { value: it.var, selected: true }, `${it.var} (fehlt im HMI-DB)`)] : []))));
      rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'oder neu' }), newName, newType,
        h('button', { type: 'button', class: 'lab-mini', title: 'Variable im HMI-Datenbaustein anlegen und hier verwenden', onclick: () => {
          const n = newName.value.trim();
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) { say('Name: Buchstaben, Ziffern, _ (z. B. xStart)'); return; }
          const db = hmiDb(true);
          const vars = ((db.vars ||= {}).static ||= []);
          if (!vars.some((v) => lc(v.name) === lc(n))) vars.push({ id: uid('v'), name: n, type: d.bool ? 'BOOL' : newType.value, init: '', comment: it.label || '' });
          it.var = n;
          changed();
          popItem(it, e);
        } }, '+ im HMI-DB')));
    }
    rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'Beschriftung' }), field(it.label ?? '', (v) => set('label')(v), { size: 16 })));
    if (it.type === 'lamp' || it.type === 'bar' || it.type === 'frame') {
      rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'Farbe' }), h('select', { onchange: (ev) => set('color')(ev.target.value) },
        ...COLORS.map(([k, l]) => h('option', { value: k, selected: (it.color || (it.type === 'bar' ? 'blue' : 'green')) === k }, l)))));
    }
    if (it.type === 'display' || it.type === 'input') rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'Einheit' }), field(it.unit ?? '', (v) => set('unit')(v.trim()), { size: 5, placeholder: 'z. B. °C' }),
      typeOf(it.var) === 'REAL' ? h('span', { text: ' Nachkommastellen ' }) : null, typeOf(it.var) === 'REAL' ? num('digits', 2) : null));
    if (it.type === 'bar') rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'Bereich' }), num('min'), h('span', { text: ' bis ' }), num('max')));
    if (it.type === 'text') rows.push(h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!it.bold, onchange: (ev) => set('bold')(ev.target.checked || '') }), ' fett'));
    rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'Größe' }), num('w'), h('span', { text: ' × ' }), num('h')));
    rows.push(h('div', { class: 'lab-row' },
      h('button', { type: 'button', class: 'lab-btn', onclick: closePop }, 'Fertig'),
      h('button', { type: 'button', class: 'lab-mini', title: 'Kopie daneben', onclick: () => { const c = { ...JSON.parse(JSON.stringify(it)), id: uid('h'), x: (it.x || 0) + 0.5, y: (it.y || 0) + 0.5 }; hmi().items.push(c); sel = c.id; closePop(); changed(); } }, '⧉ Kopie'),
      h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => { hmi().items = hmi().items.filter((x) => x !== it); sel = null; closePop(); changed(); } }, '✕ entfernen')));
    openPop(e, `${d.label}${d.write ? ' (HMI → SPS)' : d.none ? '' : ' (SPS → HMI)'}`, ...rows);
  }

  /** Zahl eingeben (im Lauf). */
  function popInput(n, e) {
    const t = typeOf(n) || 'INT';
    const cur = inputs[n] ?? ctx.values().vals[n] ?? plcInitValue(t, dbVars().find((v) => lc(v.name) === lc(n))?.init);
    const inp = h('input', { type: 'number', step: t === 'REAL' ? 'any' : '1', value: String(cur), class: 'pro-hmi-input' });
    const ok = () => { const v = Number(String(inp.value).replace(',', '.')); if (Number.isFinite(v)) ctx.onInput(n, v); closePop(); render(); };
    inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') ok(); });
    openPop(e, `Eingabe ${n} (${t})`, h('div', { class: 'lab-row' }, inp, h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: ok }, 'OK')));
  }

  function render() {
    renderBar();
    const p = hmi();
    stage.hidden = !p;
    if (!p) { stage.replaceChildren(); return; }
    const { vals, types } = ctx.values();
    // Eingabefelder: eingegebener Wert, sonst der Startwert der Variable im HMI-DB
    const starts = Object.fromEntries(dbVars().filter((v) => String(v.init ?? '').trim()).map((v) => [String(v.name).trim(), String(v.init).trim()]));
    stage.innerHTML = hmiSvg(p, { vals, types, edit: canEdit(), sel: canEdit() ? sel : null, pressed, inputs: { ...starts, ...inputs }, running: ctx.running() });
  }

  // ---------- Zeiger: ziehen (Aufbauen) bzw. bedienen (Lauf) ----------
  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('[data-hid]');
    const svg = stage.querySelector('svg');
    if (!g || !svg || !hmi()) return;
    const it = (hmi().items || []).find((x) => x.id === g.dataset.hid);
    if (!it) return;
    const n = String(it.var ?? '').trim();
    if (canEdit()) {
      e.preventDefault();
      const [px, py] = svgPoint(svg, e);
      drag = { it, dx: px - (it.x || 0), dy: py - (it.y || 0), moved: false, x0: e.clientX, y0: e.clientY, e };
      try { stage.setPointerCapture(e.pointerId); } catch (_) { /* ohne Zeiger */ }
      return;
    }
    if (!n) return;
    if (it.type === 'button') {
      e.preventDefault();
      pressed[n] = true;
      try { stage.setPointerCapture(e.pointerId); } catch (_) { /* ohne Zeiger */ }
      drag = { press: n };
      ctx.onPress();
    } else if (it.type === 'switch') {
      pressed[n] = !pressed[n];
      ctx.onPress();
    } else if (it.type === 'input') popInput(n, e);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag?.it) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
    drag.moved = true;
    const svg = stage.querySelector('svg');
    const [px, py] = svgPoint(svg, e);
    drag.it.x = Math.max(0, snap(px - drag.dx));
    drag.it.y = Math.max(0, snap(py - drag.dy));
    sel = drag.it.id;
    render();
  });
  const up = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.press) { pressed[d.press] = false; ctx.onPress(); return; }
    if (d.moved) { changed(); return; }
    sel = d.it.id;
    render();
    popItem(d.it, e);
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);

  return { render, destroy: () => zoom.destroy() };
}

/** Alle Variablen, die das HMI-Bild schreibt: { var: Art } (button/switch/input). */
export function hmiWrites(hmi) {
  const out = {};
  for (const it of hmi?.items || []) if (HMI_TYPES[it.type]?.write && String(it.var ?? '').trim()) out[String(it.var).trim()] = it.type;
  return out;
}
