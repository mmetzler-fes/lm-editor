// ==================== HMI-BILD (Bedienung, SPS-Labor und SPS-Labor Pro) ====================
//
// Aufgebaut wie die Anlage: Elemente aus der Leiste, ziehen, antippen → Eigenschaften (solange die SPS steht).
// Seiten (Reiter) gliedern das Bild, z. B. Main | MAN. Jedes Element hängt an einer Variable: im SPS-Labor Pro aus dem
// HMI-Datenbaustein ("HMI".Name), im SPS-Labor aus der Zuordnungstabelle, in beiden auch an Merkern der Anlage
// (Testtaster). Im Lauf: Taster drücken, Schalter umlegen, Zahl eingeben. Zeichnen: hmiSvg (plc-core.js).

import { HMI_TYPES, hmiSvg, hmiPages, hmiPageItems, plcInitValue } from './plc-core.js';
import { hmiPlantPanels, hmiTakePanels } from './hmi-core.js';
import { h, field, svgPoint, mountZoomViewport } from './labs.js';

const lc = (s) => String(s ?? '').trim().toLowerCase();
const snap = (v) => Math.round(v * 4) / 4;
const COLORS = [['green', 'grün'], ['red', 'rot'], ['yellow', 'gelb'], ['blue', 'blau'], ['white', 'weiß']];

/**
 * ctx: { getSt, changed, teacher, say, uid, running, canBuild?(), openPop, closePop, inputs (Eingaben: Name → Zahl),
 *   vars(): [{ name, type, group, init? }]  – wählbare Variablen
 *   values(): { vals, types }               – Werte im Lauf
 *   isOn(name, element), setOn(name, wert, element), isLatch(name) – Taster und Schalter
 *   onInput(name, zahl), bind?(name, element) – beim Wählen einer Variable
 *   newVar: { label, title, types, make(name, typ, text) } – Variable anlegen
 *   create() – HMI-Bild anlegen, createTitle, types? – erlaubte Elemente, contactOf(name) }. Liefert { render() }.
 */
export function mountHmi(host, ctx) {
  const { getSt, changed, teacher, say, uid, inputs, openPop, closePop } = ctx;
  const hmi = () => getSt().hmi;
  const canEdit = () => !ctx.running() && (teacher || !hmi()?.locked) && (ctx.canBuild?.() ?? true);
  let page = ''; // angezeigte Seite (nur Ansicht)
  const curPage = () => { const l = hmiPages(hmi()); if (!l.some((p) => p.id === page)) page = l[0].id; return page; };
  let sel = null;
  const bar = h('div', { class: 'lab-row hmi-bar' });
  const tabs = h('div', { class: 'hmi-tabs', role: 'tablist' });
  const stage = h('div', { class: 'hmi-stage' });
  const viewport = h('div', { class: 'hmi-viewport' }, stage);
  const zoom = mountZoomViewport(viewport, stage);
  host.append(h('div', { class: 'pro-hmi-title', text: '🖥 HMI' }), bar, tabs, viewport);

  const typeOf = (n) => String(ctx.vars().find((v) => lc(v.name) === lc(n))?.type || '').toUpperCase();

  function renderBar() {
    if (!hmi()) {
      bar.replaceChildren(h('button', { type: 'button', class: 'lab-btn', title: ctx.createTitle || '', onclick: () => { ctx.create(); changed(); } }, '🖥 HMI-Bild anlegen'));
      return;
    }
    const edit = canEdit();
    bar.replaceChildren(...[
      ...(edit ? Object.entries(HMI_TYPES).filter(([type]) => !ctx.types || ctx.types.includes(type)).map(([type, d]) => h('button', { type: 'button', class: 'lab-mini', title: d.what, onclick: () => add(type) }, d.label)) : []),
      edit ? h('button', { type: 'button', class: 'lab-mini', title: 'Größe des Bilds, Seiten, festlegen, entfernen', onclick: (e) => popHmi(e) }, '⚙ HMI') : null,
      edit && teacher && hmiPlantPanels(getSt().plant).length ? h('button', { type: 'button', class: 'lab-mini', title: 'Bedienfelder der Anlage (z. B. „Testbetrieb“) auf eine Seite des HMI verschieben', onclick: (e) => popTake(e) }, '⇥ Aus Anlage…') : null,
      !teacher && hmi().locked ? h('span', { title: 'HMI-Bild vorgegeben', text: '🔒' }) : null,
    ].filter(Boolean));
  }

  // Reiter nur neu bauen, wenn sich etwas ändert – im Lauf wird 20-mal je Sekunde gezeichnet, ein Klick ginge verloren.
  let tabsKey = null;
  function renderTabs() {
    const p = hmi();
    const list = p ? hmiPages(p) : [];
    const edit = !!p && canEdit();
    const cur = p ? curPage() : '';
    const key = JSON.stringify([list, edit, cur]);
    if (key === tabsKey) return;
    tabsKey = key;
    const show = list.length > 1 || (p && list[0].name) || edit;
    tabs.style.display = show ? '' : 'none';
    tabs.replaceChildren(...[...(list.length > 1 || list[0]?.name ? list.map((x) => h('button', { type: 'button', role: 'tab', 'aria-selected': x.id === cur ? 'true' : 'false', class: `hmi-tab${x.id === cur ? ' hmi-tab-on' : ''}`, onclick: () => { page = x.id; sel = null; closePop(); render(); } }, x.name || 'Seite')) : []),
      edit ? h('button', { type: 'button', class: 'lab-mini', title: 'Weitere Seite (Reiter) – Name und Reihenfolge unter ⚙ HMI', onclick: (e) => { addPage(); popHmi(e); } }, '+ Seite') : null].filter(Boolean));
  }
  /** Neue Seite; die erste bekommt dabei den Namen Main. */
  function addPage() {
    const p = hmi();
    if (!p.pages?.length) p.pages = [{ id: uid('p'), name: 'Main' }];
    const used = new Set(p.pages.map((x) => lc(x.name)));
    let name = 'MAN';
    for (let k = p.pages.length + 1; used.has(lc(name)); k++) name = `Seite ${k}`;
    const n = { id: uid('p'), name };
    p.pages.push(n);
    page = n.id;
    changed();
  }

  /** ⇥ Bedienfelder der Anlage auf eine HMI-Seite verschieben. */
  function popTake(e) {
    const panels = hmiPlantPanels(getSt().plant);
    const boxes = panels.map((g) => h('input', { type: 'checkbox', checked: g.test || panels.length === 1 }));
    const name = h('input', { type: 'text', size: 10, value: 'MAN' });
    const crop = h('input', { type: 'checkbox', checked: true });
    openPop(e, '⇥ Bedienfelder ins HMI',
      ...panels.map((g, i) => h('label', { class: 'lab-check', title: g.buttons.map((b) => b.label || b.in).join(', ') }, boxes[i], ` ${g.title} (${g.buttons.length} Taster)`)),
      h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'auf Seite' }), name),
      h('label', { class: 'lab-check' }, crop, ' Anlage danach rechts zuschneiden'),
      h('div', { class: 'lab-row' }, h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: () => {
        const ids = panels.filter((_g, i) => boxes[i].checked).map((g) => g.id);
        if (!ids.length) { say('Kein Bedienfeld gewählt.'); return; }
        const n = hmiTakePanels(getSt(), ids, { page: name.value, crop: crop.checked, uid, contactOf: ctx.contactOf });
        page = hmiPages(hmi()).find((p) => lc(p.name) === lc(name.value || 'MAN'))?.id || page;
        closePop();
        changed();
        say(`⇥ ${n} Taster liegen jetzt am HMI.`);
      } }, 'Verschieben')));
  }

  function add(type) {
    const d = HMI_TYPES[type];
    const items = (hmi().items ||= []);
    const cur = curPage();
    const n = hmiPageItems(hmi(), cur).length;
    const it = { id: uid('h'), type, ...(cur ? { page: cur } : {}), x: 0.5 + (n % 3) * 3.5, y: 0.8 + (Math.floor(n / 3) % 4) * 1.8, w: d.w, h: d.h, ...(d.none ? {} : { var: '' }), label: type === 'text' ? 'Text' : '' };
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
    const pages = p.pages || [];
    const again = () => { changed(); popHmi(e); };
    openPop(e, '⚙ HMI-Bild',
      ...pages.map((x, i) => h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: `Seite ${i + 1}` }), field(x.name || '', (v) => { x.name = v.trim() || `Seite ${i + 1}`; changed(); }, { size: 10 }),
        h('button', { type: 'button', class: 'lab-mini', disabled: !i, title: 'Nach links', onclick: () => {
          // Elemente ohne Seite liegen auf der ersten – vor dem Tausch festschreiben
          const first = hmiPageItems(p, pages[0].id);
          first.forEach((it) => { it.page = pages[0].id; });
          pages.splice(i - 1, 2, x, pages[i - 1]);
          again();
        } }, '←'),
        pages.length > 1 ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Seite mit ihren Elementen löschen', onclick: () => {
          const its = hmiPageItems(p, x.id);
          if (its.length && !confirm(`Seite „${x.name}“ mit ${its.length} Elementen löschen?`)) return;
          p.items = p.items.filter((it) => !its.includes(it));
          p.pages = pages.filter((y) => y !== x);
          again();
        } }, '✕') : null)),
      h('div', { class: 'lab-row' }, h('span', { text: 'Breite ' }), num(p.w, (k) => { p.w = k; }), h('span', { text: ' Höhe ' }), num(p.h, (k) => { p.h = k; })),
      teacher ? h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!p.locked, onchange: (ev) => { if (ev.target.checked) p.locked = true; else delete p.locked; changed(); } }), ' 🔒 für Schüler fest (nur bedienen)') : null,
      h('div', { class: 'lab-row' }, h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => {
        if (!confirm('HMI-Bild entfernen? Die Variablen bleiben.')) return;
        delete getSt().hmi;
        closePop();
        changed();
      } }, '✕ HMI-Bild entfernen')));
  }

  /** Eigenschaften: Variable (vorhanden oder neu), Seite, Beschriftung, Farbe, Größe … */
  function popItem(it, e) {
    const d = HMI_TYPES[it.type];
    const set = (k) => (v) => { if (v === '' || v === undefined) delete it[k]; else it[k] = v; changed(); };
    const num = (k, size = 4) => field(String(it[k] ?? ''), (x) => { const v = parseFloat(String(x).replace(',', '.')); if (Number.isFinite(v)) set(k)(v); else if (!String(x).trim()) set(k)(''); }, { size });
    const fits = (v) => (d.bool ? String(v.type).toUpperCase() === 'BOOL' : ['INT', 'DINT', 'UINT', 'UDINT', 'REAL', 'TIME', ...(d.write ? [] : ['STRING'])].includes(String(v.type).toUpperCase()));
    const rows = [];
    if (!d.none) {
      const varSelect = (cur, list, on) => h('select', { onchange: (ev) => on(ev.target.value) },
        h('option', { value: '', selected: !cur }, '–'),
        ...[...new Set(list.map((v) => v.group || ''))].map((g) => h('optgroup', { label: g || 'Variablen' }, ...list.filter((v) => (v.group || '') === g)
          .map((v) => h('option', { value: String(v.name).trim(), selected: lc(cur) === lc(v.name) }, `${v.name}${v.type ? ` (${v.type})` : ''}`)))),
        ...(cur && !list.some((v) => lc(v.name) === lc(cur)) ? [h('option', { value: cur, selected: true }, `${cur} (fehlt)`)] : []));
      rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'Variable' }),
        varSelect(it.var, ctx.vars().filter((v) => fits(v) && (!d.write || !v.readonly)), (v) => { if (v && d.write) ctx.bind?.(v, it); set('var')(v); })));
      const nv = ctx.newVar;
      const types = (nv?.types || []).filter((t) => (d.bool ? t === 'BOOL' : t !== 'BOOL'));
      if (types.length) {
        const newName = field('', () => {}, { size: 10, placeholder: d.bool ? 'xName' : 'iName' });
        const newType = types.length > 1 ? h('select', {}, ...types.map((t) => h('option', { value: t }, t))) : null;
        rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'oder neu' }), newName, newType,
          h('button', { type: 'button', class: 'lab-mini', title: nv.title, onclick: () => {
            const n = newName.value.trim();
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)) { say('Name: Buchstaben, Ziffern, _ (z. B. xStart)'); return; }
            nv.make(n, newType?.value || types[0], it.label || '');
            it.var = n;
            changed();
            popItem(it, e);
          } }, nv.label)));
      }
      if (it.type === 'button') {
        rows.push(h('div', { class: 'lab-row' }, h('label', { class: 'lab-check', title: 'Antippen schaltet ein, noch einmal antippen schaltet aus' }, h('input', { type: 'checkbox', checked: !!it.latch, onchange: (ev) => set('latch')(ev.target.checked || '') }), ' rastend'),
          h('span', { text: ' Leuchte ' }), varSelect(it.lamp, ctx.vars().filter((v) => String(v.type).toUpperCase() === 'BOOL'), set('lamp'))));
      }
    }
    if (hmiPages(hmi()).length > 1) {
      const cur = curPage();
      rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: 'Seite' }), h('select', { onchange: (ev) => { it.page = ev.target.value; page = it.page; changed(); } },
        ...hmi().pages.map((x) => h('option', { value: x.id, selected: x.id === cur }, x.name)))));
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
    const cur = inputs[n] ?? ctx.values().vals[n] ?? plcInitValue(t, ctx.vars().find((v) => lc(v.name) === lc(n))?.init);
    const inp = h('input', { type: 'number', step: t === 'REAL' ? 'any' : '1', value: String(cur), class: 'pro-hmi-input' });
    const ok = () => { const v = Number(String(inp.value).replace(',', '.')); if (Number.isFinite(v)) ctx.onInput(n, v); closePop(); render(); };
    inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') ok(); });
    openPop(e, `Eingabe ${n} (${t})`, h('div', { class: 'lab-row' }, inp, h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: ok }, 'OK')));
  }

  function render() {
    renderBar();
    renderTabs();
    const p = hmi();
    stage.hidden = !p;
    if (!p) { stage.replaceChildren(); return; }
    const { vals, types } = ctx.values();
    // Eingabefelder: eingegebener Wert, sonst der Startwert der Variable im HMI-DB
    const starts = Object.fromEntries(ctx.vars().filter((v) => String(v.init ?? '').trim()).map((v) => [String(v.name).trim(), String(v.init).trim()]));
    const cur = curPage();
    const pressed = Object.fromEntries(hmiPageItems(p, cur).filter((it) => HMI_TYPES[it.type]?.bool && it.var).map((it) => [String(it.var).trim(), ctx.isOn(String(it.var).trim(), it)]));
    stage.innerHTML = hmiSvg(p, { page: cur, vals, types, edit: canEdit(), sel: canEdit() ? sel : null, pressed, inputs: { ...starts, ...inputs }, running: ctx.running() });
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
    if (it.type === 'button' && !it.latch && !ctx.isLatch?.(n)) {
      e.preventDefault();
      try { stage.setPointerCapture(e.pointerId); } catch (_) { /* ohne Zeiger */ }
      drag = { press: n, it2: it };
      ctx.setOn(n, true, it);
    } else if (it.type === 'switch' || it.type === 'button') {
      ctx.setOn(n, !ctx.isOn(n, it), it);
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
    if (d.press) { ctx.setOn(d.press, false, d.it2); return; }
    if (d.moved) { changed(); return; }
    sel = d.it.id;
    render();
    popItem(d.it, e);
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);

  return { render, destroy: () => zoom.destroy() };
}
