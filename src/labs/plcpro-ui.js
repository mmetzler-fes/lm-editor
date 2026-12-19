// ==================== SPS-LABOR PRO (Bedienung) ====================
//
// Links die Bausteinstruktur (Übersicht, Programmbausteine, Schnittstellen), rechts daneben der gewählte
// Baustein: Deklarationstabelle und Netzwerke – je Netzwerk SCL (Text) oder FUP (Grafik, antippen zum
// Bearbeiten). Darunter die Anlage (dieselbe wie im SPS-Labor, plant-ui.js) und das HMI. ▶ Start / ⏸ / ⏹ wie
// im SPS-Labor. Rechnen, Übersetzen, Laufzeit: plc-core.js.

import { plcCompile, plcInit, plcCycle, plcResume, plcErrorText, plcCallTree, plcBlocks, plcBlockByName, plcBlockLabel, plcVars, plcAllVars, plcHmiDb, plcUdt, plcConsts, plcNewBlock, plcShow, plcCoerce, tagType, hmiFromDb, fupSvg, fupToScl, fupPins, fupOuts, fupPinAt, fupSetPinAt, fupGetIn, fupHasOut, FUP_BOXES, FUP_CMP, PLC_ELEM, PLC_STD_FB, PLC_SECTIONS, PLC_SECTION_LABEL } from './plc-core.js';
import { spsInputSignal, spsNextAddr, spsInsertIo } from './lab-core.js';
import { h, field, mountZoomViewport } from './labs.js';
import { plantInit, plantStep, plantInputs, plantInputNames, plantAnalogNames, plantUpgrade } from './plant-core.js';
import { mountLabHardware } from './hardware.js';
import { mountPlant } from './plant-ui.js';
import { mountHmi } from './hmi-ui.js';
import { hmiWrites, hmiInternals, hmiEnsureDb } from './hmi-core.js';
import { mesInit, mesStep } from './mes-core.js';
import { mountMes } from './mes-ui.js';
import { PRO_EXAMPLES } from './pro-examples.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const CYCLE_MS = 50;
const lc = (s) => String(s ?? '').trim().toLowerCase();
const TYPE_ICON = { OB: '▣', FB: '◧', FC: 'ƒ', DB: '▤', UDT: '⊞' };
const CONTACTS = [['NO', 'Schließer'], ['NC', 'Öffner'], ['latch', 'rastend']];
const TAG_KINDS = [['in', 'Eingang'], ['out', 'Ausgang'], ['mem', 'Merker']];
const BOX_MENU = [
  ['Verknüpfung', ['AND', 'OR', 'XOR']],
  ['Speicher', ['SR', 'RS']],
  ['Zeiten', ['TON', 'TOF', 'TP']],
  ['Zähler', ['CTU', 'CTD', 'CTUD']],
  ['Vergleich', ['CMP']],
  ['Flanke', ['P_TRIG', 'N_TRIG', 'R_TRIG', 'F_TRIG']],
  ['Baustein', ['CALL']],
];

export function mount(el, { state, mode, onChange, say = () => {}, exam = false }) {
  let st = clone(state);
  plantUpgrade(st.plant);
  const teacher = mode === 'teacher';
  let prog = plcCompile(st);
  let rt = null;
  let world = null;
  let mesRt = null;      // MES im Lauf: Stand der Aufträge, Protokoll
  let timer = 0;
  const pressed = {};    // PLC-Eingang (id) → betätigt
  const hmiPress = {};   // HMI-Variable → gedrückt/eingeschaltet
  const hmiValue = {};   // HMI-Variable → eingegebene Zahl
  const hmiIm = hmiInternals(() => st); // Testtaster am HMI → Merker der Anlage
  const newWorld = () => (st.plant ? plant.attach(hmiIm.apply(plantInit(st.plant))) : null);
  for (const x of st.io || []) if (x.kind === 'in' && x.contact === 'latch' && x.start) pressed[x.id] = true;
  // HMI der ersten Fassung (Spalte HMI im Datenbaustein) → HMI-Bild
  const upgradeHmi = () => { const db = plcHmiDb(st); if (!st.hmi && db && plcVars(db, 'static').some((v) => v.hmi)) st.hmi = hmiFromDb(db); };
  upgradeHmi();
  let sel = { kind: 'overview' };
  const bps = new Set(); // Haltepunkte „baustein|netz|zeile“ (nur auf diesem Gerät, nicht gespeichert)
  const uid = (p) => `${p}${Math.random().toString(36).slice(2, 8)}`;
  const can = (x) => teacher || !x?.locked;
  const io = () => (st.io ||= []);
  const blocks = () => (st.blocks ||= []);
  const blockById = (id) => blocks().find((b) => b.id === id) || null;

  /** Nach jeder Änderung: speichern, neu übersetzen; `redraw` = Editor neu aufbauen (nicht beim Tippen im SCL). */
  const changed = (redraw = true) => {
    prog = plcCompile(st);
    onChange(clone(st));
    if (rt) restart();
    if (redraw) renderAll(); else { renderNav(); renderStatus(); showNetErrors(); }
  };

  const bar = h('div', { class: 'lab-row lab-tools pro-run' });
  const status = h('div', { class: 'sps-status pro-status' });
  const nav = h('div', { class: 'pro-nav' });
  const editor = h('div', { class: 'pro-edit' });
  const navViewport = h('div', { class: 'pro-pane-viewport' }, nav);
  const editorViewport = h('div', { class: 'pro-pane-viewport' }, editor);
  const navZoom = mountZoomViewport(navViewport, nav);
  const editorZoom = mountZoomViewport(editorViewport, editor);
  const plantHost = h('div', { class: 'plant-host' });
  const hmiHost = h('div', { class: 'pro-hmi' });
  // Anlage | HMI: die Trennlinie lässt sich ziehen; st.split = Anteil der Anlage (gespeichert, Doppelklick = Standard)
  const SPLIT0 = 0.68;
  const splitter = h('div', { class: 'pro-split', role: 'separator', 'aria-orientation': 'vertical', title: 'Ziehen: Anlage und HMI breiter/schmaler – Doppelklick: Standard' });
  const sim = h('div', { class: 'pro-sim' }, plantHost, splitter, hmiHost);
  const applySplit = (f = st.split) => {
    const k = Math.min(0.88, Math.max(0.3, Number(f) || SPLIT0));
    sim.style.gridTemplateColumns = `minmax(0, ${k}fr) 10px minmax(0, ${1 - k}fr)`;
  };
  applySplit();
  splitter.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    // Ohne setPointerCapture: Blieb der Finger am iPad daran hängen, landete jedes weitere Antippen hier –
    // Knöpfe (Zoom, ✕ Vollbild) reagierten nicht mehr, nur hartes Beenden half (Feedback 2026-12-08).
    const id = e.pointerId;
    let ended = false;
    splitter.classList.add('pro-split-drag');
    let f = st.split ?? SPLIT0;
    const move = (ev) => {
      if (ev.pointerId !== id) return;
      const r = sim.getBoundingClientRect();
      if (!r.width) return;
      f = Math.round(Math.min(0.88, Math.max(0.3, (ev.clientX - r.left) / r.width)) * 1000) / 1000;
      applySplit(f);
    };
    const up = (ev) => {
      if (ended || (ev?.type !== 'pointerdown' && ev?.type !== 'blur' && ev?.pointerId !== undefined && ev.pointerId !== id)) return;
      ended = true;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('pointerdown', up, true);
      window.removeEventListener('blur', up);
      splitter.classList.remove('pro-split-drag');
      st.split = f;
      onChange(clone(st)); // nur merken – die Simulation läuft weiter
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    setTimeout(() => { if (!ended) window.addEventListener('pointerdown', up, true); }, 0); // nächste Berührung beendet sicher
    window.addEventListener('blur', up);
  });
  splitter.addEventListener('dblclick', () => { delete st.split; applySplit(); onChange(clone(st)); });
  // Vollbild (⛶ an der Anlage): oben Bausteine (scrollt), unten Anlage | HMI; die waagrechte Trennlinie lässt
  // sich ziehen – st.vsplit = Anteil oben (gespeichert, Doppelklick = Standard).
  const VSPLIT0 = 0.5;
  const mainBox = h('div', { class: 'pro-main' }, navViewport, editorViewport);
  const vsplit = h('div', { class: 'pro-vsplit', role: 'separator', 'aria-orientation': 'horizontal', title: 'Ziehen: oben Bausteine, unten Anlage und HMI größer/kleiner – Doppelklick: Standard' });
  el.classList.add('pro-root');
  el.append(bar, status, mainBox, vsplit, sim);
  const isFull = () => el.classList.contains('sps-full');
  /** Höhe für beide Bereiche im Vollbild (ohne Leiste, Statuszeile, Trennlinie, Rand). */
  const avail = () => Math.max(160, el.clientHeight - mainBox.offsetTop - vsplit.offsetHeight - 10);
  function layoutFull(f = st.vsplit) {
    if (!isFull()) {
      mainBox.style.height = '';
      sim.style.height = '';
      el.style.removeProperty('--pro-sim-h');
      return;
    }
    const k = Math.min(0.88, Math.max(0.12, Number(f) || VSPLIT0));
    const a = avail();
    const top = Math.round(a * k);
    mainBox.style.height = `${top}px`;
    sim.style.height = `${a - top}px`;
    el.style.setProperty('--pro-sim-h', `${a - top}px`);
  }
  // Nur bei echter Größenänderung und höchstens einmal je Bild – ein Hin und Her der Höhen hielt sonst die Seite
  // beschäftigt (iPad im Vollbild: nichts reagierte mehr, Feedback 2026-12-08).
  let roSize = '';
  let roFrame = 0;
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => {
    const size = `${el.clientWidth}x${el.clientHeight}`;
    if (size === roSize || roFrame) return;
    roSize = size;
    roFrame = requestAnimationFrame(() => { roFrame = 0; layoutFull(); });
  }).observe(el);
  if (typeof MutationObserver !== 'undefined') new MutationObserver(() => layoutFull()).observe(el, { attributes: true, attributeFilter: ['class'] });
  vsplit.addEventListener('pointerdown', (e) => {
    if (!isFull()) return;
    e.preventDefault();
    // Ohne setPointerCapture: Blieb der Finger am iPad daran hängen, landete jedes weitere Antippen hier –
    // Knöpfe (Zoom, ✕ Vollbild) reagierten nicht mehr, nur hartes Beenden half (Feedback 2026-12-08).
    const id = e.pointerId;
    let ended = false;
    vsplit.classList.add('pro-split-drag');
    let f = st.vsplit ?? VSPLIT0;
    const move = (ev) => {
      if (ev.pointerId !== id) return;
      const top = mainBox.getBoundingClientRect().top;
      f = Math.round(Math.min(0.88, Math.max(0.12, (ev.clientY - top) / avail())) * 1000) / 1000;
      layoutFull(f);
    };
    const up = (ev) => {
      if (ended || (ev?.type !== 'pointerdown' && ev?.type !== 'blur' && ev?.pointerId !== undefined && ev.pointerId !== id)) return;
      ended = true;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('pointerdown', up, true);
      window.removeEventListener('blur', up);
      vsplit.classList.remove('pro-split-drag');
      st.vsplit = f;
      onChange(clone(st)); // nur merken – die Simulation läuft weiter
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    setTimeout(() => { if (!ended) window.addEventListener('pointerdown', up, true); }, 0); // nächste Berührung beendet sicher
    window.addEventListener('blur', up);
  });
  vsplit.addEventListener('dblclick', () => { delete st.vsplit; layoutFull(); onChange(clone(st)); });

  // ---------- Simulation ----------
  const inputs = () => {
    const fromPlant = st.plant && world ? plantInputs(st.plant, world) : {};
    const byPlant = st.plant ? plantInputNames(st.plant) : new Set();
    const analog = st.plant ? plantAnalogNames(st.plant) : new Set();
    return Object.fromEntries(io().filter((x) => x.kind === 'in' && x.name).map((x) => {
      const n = String(x.name).trim();
      const sim = analog.has(n) ? Number(fromPlant[n]) || 0 : byPlant.has(n) ? spsInputSignal(x, !!fromPlant[n]) : spsInputSignal(x, !!pressed[x.id]);
      return [n, hw.input(x, sim, analog.has(n))]; // 🔌 echte Hardware: betätigt hat sie Vorrang
    }));
  };
  /** Schalter des HMI stehen zu Beginn wie der Startwert ihrer Variable im HMI-DB. */
  function seedHmi() {
    const db = plcHmiDb(st);
    for (const [n0, kind] of Object.entries(hmiWrites(st.hmi))) {
      if (kind !== 'switch' || n0 in hmiPress) continue;
      const v = plcVars(db, 'static').find((x) => lc(x.name) === lc(n0));
      if (v) hmiPress[n0] = /^(true|1)$/i.test(String(v.init ?? '').trim());
    }
  }
  /** Bedienung am HMI in den HMI-DB schreiben (vor jedem Zyklus). */
  function hmiIn() {
    const db = plcHmiDb(st);
    if (!rt || !db || !rt.dbs[db.name]) return;
    const types = Object.fromEntries(plcVars(db, 'static').filter((v) => v.name).map((v) => [lc(v.name), [String(v.name).trim(), String(v.type).toUpperCase()]]));
    for (const [n0, kind] of Object.entries(hmiWrites(st.hmi))) {
      const [n, t] = types[lc(n0)] || [];
      if (!n) continue;
      if (kind === 'input') { if (n0 in hmiValue) rt.dbs[db.name][n] = plcCoerce(t, hmiValue[n0]); } else if (n0 in hmiPress) rt.dbs[db.name][n] = plcCoerce(t, !!hmiPress[n0]);
    }
  }
  /**
   * Ein Zyklus. Hält das Programm an einem Haltepunkt bzw. im Einzelschritt, steht es mitten im Zyklus
   * (rt.paused): die Anlage wartet, bis der Zyklus zu Ende ist.
   */
  function tick() {
    if (!rt) return;
    if (rt.gen) { renderLive(); return; } // angehalten: erst fortsetzen
    seedHmi();
    hmiIn();
    // Beobachten: der gewählte Baustein schreibt seine Werte je Zeile mit; Haltepunkte
    const b = sel.kind === 'block' ? blockById(sel.id) : null;
    rt.watch = b && b.type !== 'DB' && b.type !== 'UDT' ? lc(b.name) : null;
    rt.breaks = bps;
    plcCycle(st, rt, prog, inputs(), CYCLE_MS);
    afterCycle();
  }
  /** Nach plcCycle/plcResume: angehalten → anzeigen; fertig → Anlage einen Schritt weiter. */
  function afterCycle() {
    if (rt.paused) {
      clearInterval(timer);
      timer = 0;
      showPaused();
      renderBar();
      renderLive();
      return;
    }
    if (st.mes) mesStep(st, mesRt ||= mesInit(), rt, CYCLE_MS);
    if (st.plant) {
      world ||= newWorld();
      plantStep(st.plant, world, rt.tags, CYCLE_MS / 1000);
    }
    hw.cycle(rt.error ? null : rt.tags, world);
    if (rt.error) { clearInterval(timer); timer = 0; renderBar(); }
    renderLive();
  }
  /** Angehaltene Stelle zeigen: Baustein wählen, Netzwerk und Zeile markieren. */
  function showPaused() {
    const p = rt.paused;
    const hb = blocks().find((x) => lc(x.name) === p.key);
    const ni = hb ? (hb.nets || []).findIndex((n) => n.id === p.net) : -1;
    say(`⏸ ${p.bp ? 'Haltepunkt' : 'Einzelschritt'}: ${hb?.name || p.key}, NW ${ni + 1}${p.fup ? '' : `, Zeile ${p.line}`}`);
    if (hb && !(sel.kind === 'block' && sel.id === hb.id)) { sel = { kind: 'block', id: hb.id }; renderNav(); renderEditor(); }
    requestAnimationFrame(() => el.querySelector(`[data-net="${p.net}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }
  /** Angehaltenen Zyklus fortsetzen: 'step' = bis zur nächsten Anweisung, 'cycle' = Zyklus zu Ende, 'run' = weiterlaufen. */
  function cont(mode) {
    if (!rt?.gen) return;
    rt.breaks = bps;
    const b = sel.kind === 'block' ? blockById(sel.id) : null;
    rt.watch = b ? lc(b.name) : null;
    if (mode === 'cycle') { const keep = rt.breaks; rt.breaks = new Set(); plcResume(st, rt, 'cont'); rt.breaks = keep; } else plcResume(st, rt, mode === 'step' ? 'step' : 'cont');
    afterCycle();
    if (!rt.paused && mode === 'run' && !rt.error) { clearInterval(timer); timer = setInterval(tick, CYCLE_MS); }
    renderBar();
  }
  /** Einzelschritt: im angehaltenen Zyklus die nächste Anweisung, sonst einen neuen Zyklus Anweisung für Anweisung. */
  function stepInto() {
    if (!prog.ok) { start(); return; }
    if (rt?.gen) { cont('step'); return; }
    if (!rt || rt.error) { rt = plcInit(st); world = newWorld(); mesRt = mesInit(); }
    clearInterval(timer);
    timer = 0;
    rt.stepMode = 'into';
    tick();
    renderBar();
  }
  /** Genau einen Zyklus rechnen (auch aus STOP heraus), danach angehalten. */
  function step() {
    if (!prog.ok) { start(); return; }
    if (rt?.gen) { cont('cycle'); return; }
    if (!rt || rt.error) { rt = plcInit(st); world = newWorld(); mesRt = mesInit(); }
    clearInterval(timer);
    timer = 0;
    tick();
    renderBar();
  }
  function start() {
    if (!prog.ok) { say(`⚠️ Erst die Fehler beheben: ${plcErrorText(st, prog.errors[0])}`); renderStatus(); return; }
    rt = plcInit(st);
    world = newWorld();
    mesRt = mesInit();
    tick();
    clearInterval(timer);
    timer = setInterval(tick, CYCLE_MS);
    renderBar();
  }
  function restart() {
    if (!rt) return;
    if (!prog.ok) { stop(); return; }
    rt = plcInit(st);
    world = newWorld();
    mesRt = mesInit();
  }
  function pause() { clearInterval(timer); timer = 0; renderBar(); }
  function resume() { if (!rt || rt.error) return start(); if (rt.gen) { cont('run'); return; } clearInterval(timer); timer = setInterval(tick, CYCLE_MS); renderBar(); }
  function stop() { clearInterval(timer); timer = 0; rt = null; world = null; mesRt = null; hw.stop(); renderBar(); renderLive(); }

  function renderBar() {
    const running = !!timer;
    bar.replaceChildren(
      h('button', { type: 'button', class: 'lab-btn', onclick: running ? pause : resume, title: running ? 'Anhalten (Zustand bleibt)' : 'Programm übersetzen und starten (RUN)' }, running ? '⏸ Anhalten' : rt && !rt.error ? '▶ Weiter' : '▶ Start'),
      h('button', { type: 'button', class: 'lab-btn', onclick: stop, disabled: !rt, title: 'Stoppen und alle Werte zurücksetzen (STOP)' }, '⏹ Stopp'),
      h('button', { type: 'button', class: 'lab-btn', onclick: stepInto, disabled: running, title: rt?.gen ? 'Nächste Anweisung ausführen (auch in aufgerufene Bausteine hinein; FUP: Netzwerk für Netzwerk)' : 'Neuen Zyklus Anweisung für Anweisung abarbeiten' }, '⤵ Einzelschritt'),
      h('button', { type: 'button', class: 'lab-btn', onclick: step, disabled: running, title: rt?.gen ? 'Den angehaltenen Zyklus zu Ende rechnen (ohne Haltepunkte) und anhalten' : 'Genau einen Zyklus rechnen und anhalten – Werte im SCL und FUP ansehen' }, rt?.gen ? '⏭ Zyklus beenden' : '⏭ 1 Zyklus'),
      plant.fullButton(),
      hw.button(),
      h('span', { class: `pro-mode${running ? ' pro-mode-run' : rt?.error ? ' pro-mode-err' : rt?.paused ? ' pro-mode-hit' : ''}`, text: running ? 'RUN' : rt?.error ? 'STOP (Fehler)' : rt?.paused ? (rt.paused.bp ? 'HALT (Haltepunkt)' : 'HALT (Einzelschritt)') : rt ? 'HALT' : 'STOP' }),
      h('span', { class: 'lab-hint', text: rt ? '' : 'Bausteine links wählen · Netzwerke in SCL oder FUP · Eingänge an der Anlage, in „Anlage ↔ SPS“ oder am HMI betätigen.' }));
  }
  function renderStatus() {
    if (rt?.error) { status.textContent = `⚠️ STOP: ${rt.error}`; status.classList.add('sps-err'); return; }
    if (rt) { status.textContent = `Zyklus ${rt.cycle} · ${(rt.t / 1000).toFixed(1)} s${rt.paused ? ` · ⏸ mitten im Zyklus${rt.paused.fup ? '' : `, Zeile ${rt.paused.line}`} – Anlage wartet` : ''}${bps.size ? ` · ${bps.size} Haltepunkt${bps.size > 1 ? 'e' : ''}` : ''}`; status.classList.remove('sps-err'); return; }
    const n = prog.errors.length;
    status.textContent = n ? `⚠️ ${n} Fehler – ${plcErrorText(st, prog.errors[0])}` : '✓ Übersetzt ohne Fehler';
    status.classList.toggle('sps-err', n > 0);
  }
  /** Werte im Lauf: Anlage, HMI, Beobachten-Spalten, Lampen der PLC-Variablen. */
  function renderLive() {
    renderStatus();
    plant.render(world, rt ? rt.tags : {});
    renderHmi();
    el.querySelectorAll('[data-watch]').forEach((c) => {
      if (!c.dataset.watch) return;
      const [scope, path, type] = c.dataset.watch.split('|');
      c.textContent = rt ? plcShow(type, watchValue(scope, path)) : '';
      c.classList.toggle('pro-true', !!rt && type === 'BOOL' && watchValue(scope, path) === true);
    });
    el.querySelectorAll('[data-lamp]').forEach((l) => l.classList.toggle('sps-on', !!rt && !!rt.tags[l.dataset.lamp]));
    el.querySelectorAll('[data-num]').forEach((l) => { l.textContent = rt ? plcShow(l.dataset.type || 'INT', rt.tags[l.dataset.num]) : '–'; });
    if (sel.kind === 'block') { paintFupValues(); paintScl(); }
    if (sel.kind === 'mes') mes.live();
  }
  /** Wert zum Beobachten: scope = tag | db:<Name> | inst:<FB-Name>. */
  function watchValue(scope, path) {
    if (!rt) return undefined;
    if (scope === 'tag') return rt.tags[path];
    let o = null;
    if (scope.startsWith('db:')) o = rt.dbs[scope.slice(3)];
    else if (scope.startsWith('inst:')) o = rt.snap?.[lc(scope.slice(5))] || findInstance(scope.slice(5));
    for (const p of path.split('.')) o = o?.[p];
    return o;
  }
  /** Erste Instanz eines FB (Instanz-DB oder Multiinstanz) – für Beobachten im FB. */
  function findInstance(fbName) {
    const seen = new Set();
    const walk = (o) => {
      if (!o || typeof o !== 'object' || seen.has(o)) return null;
      seen.add(o);
      if (lc(o.__type) === lc(fbName)) return o;
      for (const k of Object.keys(o)) { const r = walk(o[k]); if (r) return r; }
      return null;
    };
    for (const db of Object.values(rt?.dbs || {})) { const r = walk(db); if (r) return r; }
    return null;
  }

  // ---------- Kleines Feld an der angetippten Stelle (wie im SPS-Labor) ----------
  let pop = null;
  const closePop = () => { pop?.remove(); pop = null; };
  function openPop(e, title, ...rows) {
    closePop();
    el.style.position = 'relative';
    const r = el.getBoundingClientRect();
    const k = r.width / (el.offsetWidth || r.width || 1) || 1;
    const left = (e.clientX - r.left) / k;
    const top = (e.clientY - r.top) / k + 12;
    pop = h('div', { class: 'sps-pop', style: { left: `${Math.max(0, left)}px`, top: `${top}px` } },
      h('div', { class: 'sps-pop-head' }, h('strong', { text: title }), h('button', { type: 'button', class: 'lab-mini', title: 'Schließen', onclick: closePop }, '✕')),
      ...rows.filter(Boolean));
    pop.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    el.appendChild(pop);
    const clip = el.closest('.ink-scroll, .lm-paper, .lab-dialog')?.getBoundingClientRect();
    const minX = Math.max(0, clip?.left ?? 0) + 8;
    const maxX = Math.min(window.innerWidth, clip?.right ?? window.innerWidth) - 8;
    const pr = pop.getBoundingClientRect();
    let dx = 0;
    if (pr.right > maxX) dx = maxX - pr.right;
    if (pr.left + dx < minX) dx = minX - pr.left;
    if (dx) pop.style.left = `${left + dx / k}px`;
    pop.querySelector('input, select')?.focus({ preventScroll: true });
  }

  // ---------- Navigation (Bausteinstruktur) ----------
  const errorsOf = (id) => prog.errors.filter((e) => e.block === id);
  function go(next) { sel = next; closePop(); renderAll(); }
  function renderNav() {
    const item = (label, next, { icon = '', bad = false, lock = false, title = '' } = {}) => h('button', {
      type: 'button', class: `pro-nav-item${sel.kind === next.kind && sel.id === next.id ? ' pro-on' : ''}${bad ? ' pro-bad' : ''}`, title, onclick: () => go(next),
    }, icon ? h('span', { class: 'pro-ico', text: icon }) : null, h('span', { class: 'pro-nav-label', text: label }), bad ? h('span', { text: ' ⚠' }) : null, lock ? h('span', { text: ' 🔒' }) : null);
    const order = { OB: 0, FB: 1, FC: 2, DB: 3 };
    const list = [...blocks()].filter((b) => b.type !== 'UDT').sort((a, b) => (order[a.type] - order[b.type]) || (Number(a.no) - Number(b.no)));
    const udts = blocks().filter((b) => b.type === 'UDT');
    nav.replaceChildren(
      item('Übersicht', { kind: 'overview' }, { icon: '🧭', title: 'Bausteinstruktur: wer ruft wen auf' }),
      h('div', { class: 'pro-nav-head' }, h('span', { text: 'Schnittstellen' })),
      item('Anlage ↔ SPS', { kind: 'io' }, { icon: '🔌', bad: errorsOf('io').length > 0, title: 'PLC-Variablen: Eingänge, Ausgänge, Merker der Anlage' }),
      item('SPS ↔ HMI', { kind: 'hmi' }, { icon: '🖥', title: 'Variablen des HMI (Datenbaustein) und ihre Bedienelemente' }),
      ...(teacher || st.mes ? [item('SPS ↔ MES', { kind: 'mes' }, { icon: '🏭', lock: !!st.mes?.locked, title: 'Auftragstabelle des MES: Was ist an welchem Werkstückträger zu tun?' })] : []),
      h('div', { class: 'pro-nav-head' }, h('span', { text: 'Programmbausteine' }),
        h('button', { type: 'button', class: 'lab-mini', title: 'Baustein hinzufügen', onclick: (e) => popNewBlock(e) }, '+')),
      ...list.map((b) => item(plcBlockLabel(b), { kind: 'block', id: b.id }, {
        icon: TYPE_ICON[b.type] || '', bad: errorsOf(b.id).length > 0, lock: !!(b.locked || b.lockVars),
        title: b.type === 'DB' && b.of ? `Instanz-DB von ${b.of}` : b.hmi ? 'Datenbaustein – Schnittstelle SPS–HMI' : b.comment || '',
      })),
      h('div', { class: 'pro-nav-head' }, h('span', { text: 'PLC-Datentypen' }),
        h('button', { type: 'button', class: 'lab-mini', title: 'PLC-Datentyp (Struktur, UDT) anlegen – Variablen dieses Typs haben Elemente: #motor.xEin', onclick: () => {
          const b = plcNewBlock(st, 'UDT', { name: freeName('UDT_Daten'), vars: { fields: [{ id: uid('v'), name: 'xEin', type: 'BOOL', init: '', comment: '' }] } });
          blocks().push(b);
          changed(false);
          go({ kind: 'block', id: b.id });
        } }, '+')),
      ...udts.map((b) => item(b.name, { kind: 'block', id: b.id }, { icon: TYPE_ICON.UDT, bad: errorsOf(b.id).length > 0, lock: !!b.locked, title: b.comment || 'PLC-Datentyp (Struktur)' })));
  }

  function popNewBlock(e) {
    const fbs = blocks().filter((b) => b.type === 'FB');
    const addBlock = (type, extra = {}) => {
      const b = plcNewBlock(st, type, extra);
      blocks().push(b);
      changed(false);
      go({ kind: 'block', id: b.id });
    };
    const lang = h('select', {}, h('option', { value: 'SCL' }, 'SCL'), h('option', { value: 'FUP' }, 'FUP'));
    const udts = blocks().filter((b) => b.type === 'UDT');
    const ofSel = h('select', {}, ...fbs.map((b) => h('option', { value: b.name }, b.name)), ...udts.map((b) => h('option', { value: b.name }, `${b.name} (PLC-Datentyp)`)));
    openPop(e, 'Neuer Baustein',
      h('div', { class: 'lab-row' }, h('span', { text: 'Sprache des ersten Netzwerks ' }), lang),
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', title: 'Funktionsbaustein mit Gedächtnis (Static), Zeiten und Zähler als Multiinstanz', onclick: () => addBlock('FB', { lang: lang.value }) }, '◧ FB'),
        h('button', { type: 'button', class: 'lab-btn', title: 'Funktion ohne Gedächtnis, wahlweise mit Rückgabewert', onclick: () => addBlock('FC', { lang: lang.value }) }, 'ƒ FC'),
        h('button', { type: 'button', class: 'lab-btn', title: 'Globaler Datenbaustein', onclick: () => addBlock('DB') }, '▤ Globaler DB'),
        h('button', { type: 'button', class: 'lab-btn', title: 'PLC-Datentyp (Struktur, UDT)', onclick: () => addBlock('UDT', { name: freeName('UDT_Daten'), vars: { fields: [] } }) }, '⊞ PLC-Datentyp')),
      fbs.length || udts.length ? h('div', { class: 'lab-row' }, h('span', { text: 'Instanz-DB von ' }), ofSel,
        h('button', { type: 'button', class: 'lab-btn', onclick: () => addBlock('DB', { of: ofSel.value, name: freeName(`${ofSel.value}_DB`) }) }, '▤ Instanz-DB')) : null,
      !plcHmiDb(st) ? h('div', { class: 'lab-row' }, h('button', { type: 'button', class: 'lab-btn', onclick: () => addBlock('DB', { name: freeName('HMI'), hmi: true, comment: 'Schnittstelle SPS–HMI' }) }, '🖥 HMI-Datenbaustein')) : null);
  }
  function freeName(base) {
    const used = new Set([...blocks().map((b) => lc(b.name)), ...io().map((x) => lc(x.name))]);
    let n = base;
    let k = 2;
    while (used.has(lc(n))) n = `${base}${k++}`;
    return n;
  }

  // ---------- Übersicht (Aufrufstruktur) ----------
  function renderOverview() {
    const tree = plcCallTree(st, prog);
    const node = (n) => {
      const b = n.block ? blockById(n.block) : null;
      const label = n.kind === 'STD' ? n.label : b ? plcBlockLabel(b) : `${n.label} (fehlt)`;
      const db = n.inst && /^"/.test(n.inst) ? plcBlockByName(st, n.inst.replace(/"/g, '')) : null;
      return h('li', { class: n.idle ? 'pro-idle' : '' },
        h('span', { class: 'pro-tree-row' },
          n.inst ? h('button', { type: 'button', class: 'pro-chip pro-inst', title: db ? 'Instanz-DB öffnen' : 'Multiinstanz (Static im FB)', disabled: !db, onclick: () => db && go({ kind: 'block', id: db.id }) }, n.inst) : null,
          h('button', { type: 'button', class: `pro-chip pro-${(n.type || n.kind).toLowerCase()}${b && errorsOf(b.id).length ? ' pro-bad' : ''}`, disabled: !b, onclick: () => b && go({ kind: 'block', id: b.id }) }, `${TYPE_ICON[b?.type] || '⏱'} ${label}`),
          n.idle ? h('span', { class: 'lab-hint', text: ' (deklariert, nicht aufgerufen)' }) : null),
        n.children.length ? h('ul', {}, ...n.children.map(node)) : null);
    };
    const dbs = blocks().filter((b) => b.type === 'DB');
    editor.replaceChildren(...[
      h('h4', { class: 'pro-h', text: '🧭 Bausteinstruktur' }),
      h('p', { class: 'lab-hint', text: 'Main [OB1] läuft in jedem Zyklus und ruft die übrigen Bausteine auf. Antippen öffnet den Baustein.' }),
      teacher ? h('div', { class: 'lab-row' }, h('span', { class: 'lab-label', text: 'Beispielprojekt einsetzen:' }),
        ...PRO_EXAMPLES.map((x) => h('button', { type: 'button', class: 'lab-btn', title: x.title, onclick: () => useExample(x) }, `📂 ${x.label}`))) : null,
      h('ul', { class: 'pro-tree' }, ...tree.roots.map(node)),
      tree.rest.length ? h('div', {}, h('div', { class: 'lab-label', text: 'Nicht aufgerufen' }), h('ul', { class: 'pro-tree' }, ...tree.rest.map(node))) : null,
      dbs.length ? h('div', {}, h('div', { class: 'lab-label', text: 'Datenbausteine' }), h('div', { class: 'lab-row' }, ...dbs.map((b) => h('button', { type: 'button', class: 'pro-chip pro-db', title: b.of ? `Instanz von ${b.of}` : b.hmi ? 'HMI' : 'global', onclick: () => go({ kind: 'block', id: b.id }) }, `▤ ${plcBlockLabel(b)}${b.of ? ` → ${b.of}` : b.hmi ? ' · HMI' : ''}`)))) : null,
      prog.errors.length ? h('div', { class: 'pro-errs' }, h('div', { class: 'lab-label', text: `Fehler (${prog.errors.length})` }),
        ...prog.errors.slice(0, 30).map((e) => h('button', { type: 'button', class: 'pro-err-item', onclick: () => go(e.block === 'io' ? { kind: 'io' } : e.block ? { kind: 'block', id: e.block } : { kind: 'overview' }) }, `⚠ ${plcErrorText(st, e)}`))) : null].filter(Boolean));
  }

  // ---------- Baustein ----------
  function renderBlock(b) {
    const ok = canDecl(b);
    const isInst = b.type === 'DB' && !!b.of;
    const head = h('div', { class: 'pro-block-head' },
      h('span', { class: `pro-chip pro-${b.type.toLowerCase()}`, text: `${TYPE_ICON[b.type]} ${b.type}` }),
      field(b.name ?? '', (v) => renameBlock(b, v.trim()), { size: 14, disabled: !ok || (b.type === 'OB' && Number(b.no) === 1), class: 'pro-name', title: 'Name des Bausteins' }),
      h('span', { class: 'lab-label', text: 'Nr.' }),
      field(String(b.no ?? ''), (v) => { b.no = Math.max(1, Math.round(Number(v) || 1)); changed(); }, { size: 3, disabled: !ok || b.type === 'OB' }),
      b.type === 'FC' ? h('label', { class: 'lab-setting', title: 'Rückgabewert der Funktion (Return) – im Code: #Name := Wert;' }, 'Return ',
        h('select', { disabled: !ok, onchange: (e) => { b.ret = e.target.value; changed(); } }, ...['VOID', ...PLC_ELEM].map((t) => h('option', { value: t, selected: (b.ret || 'VOID') === t }, t)))) : null,
      isInst ? h('span', { class: 'lab-hint', text: plcUdt(st, b.of) ? `Datenbaustein vom PLC-Datentyp ${b.of} – die Variablen legt er fest.` : `Instanz-DB von ${b.of} – die Variablen legt der FB fest.` }) : null,
      h('span', { style: { flex: '1' } }),
      // Lehrkraft: frei → 🔒 Schnittstelle (Deklaration fest, Netzwerke frei; nur OB/FB/FC) → 🔒 ganz fest → frei
      teacher ? h('button', { type: 'button', class: `lab-mini${b.locked || b.lockVars ? ' lab-on' : ''}`, title: b.locked ? 'Für Schüler ganz fest (nur ansehen) – klicken: freigeben' : b.lockVars ? 'Schnittstelle fest (Input, Output, InOut): Schüler ergänzen Static/Temp und programmieren die Netzwerke – klicken: ganz fest' : 'Für Schüler festlegen – klicken: erst Schnittstelle, dann ganz', onclick: () => {
        const hasNets = ['OB', 'FB', 'FC'].includes(b.type);
        if (b.locked) delete b.locked;
        else if (b.lockVars || !hasNets) { delete b.lockVars; b.locked = true; } else b.lockVars = true;
        changed();
      } }, b.locked ? '🔒 fest' : b.lockVars ? '🔒 Schnittstelle' : '🔓') : (b.locked ? h('span', { title: 'vorgegeben', text: '🔒' }) : b.lockVars ? h('span', { title: 'Schnittstelle (Input, Output, InOut) vorgegeben – Static, Temp und die Netzwerke gestaltest du', text: '🔒 Schnittstelle' }) : null),
      ok && !(b.type === 'OB' && Number(b.no) === 1) ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Baustein löschen', onclick: () => {
        if (!confirm(`${plcBlockLabel(b)} löschen?`)) return;
        st.blocks = blocks().filter((x) => x !== b);
        changed(false);
        go({ kind: 'overview' });
      } }, '✕') : null);
    const comment = field(b.comment ?? '', (v) => { b.comment = v; changed(false); }, { size: 50, disabled: !ok, placeholder: 'Kommentar zum Baustein', class: 'pro-comment' });
    const parts = [head, comment, declTable(b)];
    if (b.type !== 'DB' && b.type !== 'UDT') parts.push(...networks(b));
    if (b.type === 'UDT') parts.push(h('p', { class: 'lab-hint', text: `PLC-Datentyp (Struktur): Variablen dieses Typs deklarierst du mit dem Datentyp ${b.name} und greifst auf die Elemente mit einem Punkt zu, z. B. #motor.${plcVars(b, 'fields')[0]?.name || 'xEin'}. Auch als Feld: ARRAY[1..5] OF ${b.name} → #liste[2].${plcVars(b, 'fields')[0]?.name || 'xEin'}.` }));
    if (b.hmi) parts.push(h('p', { class: 'lab-hint', text: 'Dieser Datenbaustein ist die Schnittstelle zum HMI. Spalte „im HMI“: Elemente des HMI-Bilds, die die Variable verwenden (→ schreibt, ← liest).' }));
    editor.replaceChildren(...parts);
    paintFupValues();
  }

  /** Umbenennen – Verweise auf den Namen (Typ von Multiinstanzen, Instanz-DBs, FUP-Aufrufe) gehen mit. */
  function renameBlock(b, name) {
    if (!name || name === b.name) return;
    const old = b.name;
    for (const x of blocks()) {
      if (x.of && lc(x.of) === lc(old)) x.of = name;
      for (const sec of Object.keys(x.vars || {})) for (const v of x.vars[sec] || []) if (lc(v.type) === lc(old)) v.type = name;
      for (const n of x.nets || []) walkPins(n, (box) => { if (box.op === 'CALL' && lc(box.block) === lc(old)) box.block = name; if (box.op === 'CALL' && lc(box.inst) === lc(`"${old}"`)) box.inst = `"${name}"`; });
    }
    b.name = name;
    changed();
    say(`Umbenannt – in SCL-Text bitte „${old}“ selbst ersetzen.`);
  }
  function walkPins(net, fn) {
    const visit = (pin) => {
      if (!pin?.box) return;
      fn(pin.box);
      for (const p of pin.box.ins || []) visit(p);
      for (const p of Object.values(pin.box.args || {})) visit(p);
    };
    for (const r of net.rungs || []) visit(r.src);
  }

  // ---------- Deklarationstabelle ----------
  /** Elemente des HMI-Bilds an einer Variable: „→ Taster Start, ← Lampe“. */
  function hmiUse(name) {
    const lab = { button: 'Taster', switch: 'Schalter', lamp: 'Lampe', display: 'Anzeige', input: 'Eingabe', bar: 'Balken' };
    return (st.hmi?.items || []).filter((it) => lc(it.var) === lc(name)).map((it) => `${['button', 'switch', 'input'].includes(it.type) ? '→' : '←'} ${lab[it.type] || it.type}${it.label ? ` ${it.label}` : ''}`).join(', ');
  }
  /** Vorschläge für den Datentyp (frei eintippbar, z. B. ARRAY[1..10] OF INT). */
  function typeWords(b, sec) {
    const out = [...PLC_ELEM];
    const udts = blocks().filter((x) => x.type === 'UDT' && x !== b).map((x) => x.name);
    out.push(...udts, 'ARRAY[1..10] OF INT', 'ARRAY[1..10] OF BOOL', 'ARRAY[0..9] OF REAL', ...udts.map((u) => `ARRAY[1..5] OF ${u}`));
    if (b.type === 'FB' && sec === 'static') out.push(...Object.keys(PLC_STD_FB), ...blocks().filter((x) => x.type === 'FB' && x !== b).map((x) => x.name));
    return out;
  }
  /** Deklaration bearbeiten: Lehrkraft immer; Schüler nicht bei 🔒 (ganz) und 🔒 Schnittstelle. */
  const canDecl = (b) => teacher || !(b?.locked || b?.lockVars);
  function declTable(b) {
    const isInst = b.type === 'DB' && !!b.of;
    const secs = isInst ? [] : PLC_SECTIONS[b.type] || [];
    const scope = b.type === 'DB' ? `db:${b.name}` : b.type === 'FB' ? `inst:${b.name}` : null;
    const rows = [];
    if (isInst) {
      // PLC-Datentyp: Strukturen darin aufgeklappt (Query.xStart …)
      const flat = (list, pre = '', depth = 0) => list.flatMap((v) => {
        const u = depth < 5 ? plcUdt(st, v.type) : null;
        return u ? flat(plcVars(u, 'fields').map((x) => ({ ...x, sec: v.sec })), `${pre}${v.name}.`, depth + 1) : [{ ...v, name: pre + v.name }];
      });
      for (const v of plcUdt(st, b.of) ? flat(plcAllVars(st, b)) : plcAllVars(st, b)) {
        const t = String(v.type).toUpperCase();
        rows.push(h('tr', {}, h('td', { class: 'pro-sec', text: PLC_SECTION_LABEL[v.sec] }), h('td', { text: v.name }), h('td', { text: v.type }), h('td', { text: v.init || '' }), h('td', { text: v.comment || '' }),
          h('td', { class: 'pro-watch', 'data-watch': PLC_ELEM.includes(t) || /^ARRAY/.test(t) ? `db:${b.name}|${v.name}|${t}` : '' })));
      }
    }
    for (const sec of secs) {
      const ok = teacher || (!b.locked && !(b.lockVars && ['input', 'output', 'inout'].includes(sec))); // 🔒 Schnittstelle: Static, Temp, Constant bleiben frei
      const list = (b.vars ||= {})[sec] ||= [];
      rows.push(h('tr', { class: 'pro-sec-row' }, h('td', { colspan: b.hmi ? 8 : 7 },
        h('span', { class: 'pro-sec', text: PLC_SECTION_LABEL[sec] }),
        ok ? h('button', { type: 'button', class: 'lab-mini', title: `Variable unter ${PLC_SECTION_LABEL[sec]} anlegen`, onclick: () => {
          const used = new Set(plcAllVars(st, b).map((x) => lc(x.name)));
          let n = 1;
          const base = sec === 'static' || sec === 'temp' ? 'x' : sec === 'const' ? 'C' : sec === 'input' ? 'xIn' : sec === 'output' ? 'xOut' : 'xIo';
          while (used.has(lc(`${base}${n}`))) n++;
          list.push({ id: uid('v'), name: `${base}${n}`, type: 'BOOL', init: '', comment: '' });
          changed();
        } }, '+') : null)));
      const listId = uid('ty');
      rows.push(h('datalist', { id: listId }, ...typeWords(b, sec).map((w) => h('option', { value: w }))));
      for (const v of list) {
        const t = String(v.type ?? '').toUpperCase();
        const elem = PLC_ELEM.includes(t);
        const arr = /^ARRAY\s*\[/i.test(t);
        const udt = blocks().some((x) => x.type === 'UDT' && lc(x.name) === lc(v.type));
        rows.push(h('tr', {},
          h('td', {}),
          h('td', {}, field(v.name ?? '', (x) => { v.name = x.trim(); changed(); }, { size: 10, disabled: !ok })),
          h('td', {}, field(v.type ?? '', (x) => { v.type = x.trim(); if (!PLC_ELEM.includes(v.type.toUpperCase()) && !/^ARRAY/i.test(v.type)) v.init = ''; changed(); }, { size: 12, disabled: !ok, list: listId, class: 'pro-mono', title: 'Datentyp: BOOL, INT, DINT, UINT, UDINT, REAL, TIME, PLC-Datentyp, ARRAY[1..10] OF INT, im FB unter Static auch TON, CTU, … oder ein FB' })),
          h('td', {}, elem || arr ? field(v.init ?? '', (x) => { v.init = x.trim(); changed(); }, { size: 6, disabled: !ok, placeholder: arr ? '0 oder 1, 2, 3' : t === 'BOOL' ? 'FALSE' : t === 'TIME' ? 'T#0s' : '0', title: arr ? 'Startwert: eine Zahl für alle Elemente oder eine Liste' : 'Startwert' }) : ''),
          h('td', {}, field(v.comment ?? '', (x) => { v.comment = x; changed(false); }, { size: 16, disabled: !ok, placeholder: 'Kommentar' })),
          b.hmi ? h('td', { class: 'pro-hmi-use', text: hmiUse(v.name) }) : null,
          h('td', { class: 'pro-watch', 'data-watch': scope && (elem || arr || udt) && sec !== 'temp' ? `${scope}|${v.name}|${t}` : '' }),
          h('td', { class: 'lab-acts' }, ok ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Variable löschen', onclick: () => { b.vars[sec] = list.filter((x) => x !== v); changed(); } }, '✕') : null)));
      }
    }
    return h('details', { class: 'pro-decl', open: true },
      h('summary', { class: 'lab-label', text: isInst ? 'Variablen der Instanz' : 'Deklarationstabelle (Schnittstelle)' }),
      h('table', { class: 'lab-table pro-decl-table' },
        h('thead', {}, h('tr', {}, ...['', 'Name', 'Datentyp', 'Startwert', 'Kommentar', ...(b.hmi ? ['im HMI'] : []), 'Beobachten', ''].map((x) => h('th', { text: x })))),
        h('tbody', {}, ...rows)));
  }

  // ---------- Netzwerke ----------
  const netErrHosts = new Map(); // Netz-ID → Element für die Meldungen
  function networks(b) {
    const ok = can(b);
    netErrHosts.clear();
    const nets = (b.nets ||= []);
    const cards = nets.map((n, i) => {
      const move = (d) => () => { const j = i + d; if (j < 0 || j >= nets.length) return; [nets[i], nets[j]] = [nets[j], nets[i]]; changed(); };
      const errHost = h('div', { class: 'pro-net-errs' });
      netErrHosts.set(n.id, errHost);
      const langSel = h('select', { disabled: !ok, title: 'Sprache des Netzwerks', onchange: (e) => switchLang(b, n, e.target.value, e.target) },
        h('option', { value: 'SCL', selected: n.lang !== 'FUP' }, 'SCL'), h('option', { value: 'FUP', selected: n.lang === 'FUP' }, 'FUP'));
      return h('div', { class: 'pro-net' },
        h('div', { class: 'pro-net-head' },
          h('strong', { text: `Netzwerk ${i + 1}` }),
          field(n.title ?? '', (v) => { n.title = v; changed(false); }, { size: 24, disabled: !ok, placeholder: 'Titel', class: 'pro-net-title' }),
          langSel,
          h('span', { style: { flex: '1' } }),
          ok ? h('button', { type: 'button', class: 'lab-mini', title: 'Nach oben', disabled: i === 0, onclick: move(-1) }, '↑') : null,
          ok ? h('button', { type: 'button', class: 'lab-mini', title: 'Nach unten', disabled: i === nets.length - 1, onclick: move(1) }, '↓') : null,
          ok ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Netzwerk löschen', onclick: () => { if (!confirm(`Netzwerk ${i + 1} löschen?`)) return; b.nets = nets.filter((x) => x !== n); changed(); } }, '✕') : null),
        n.lang === 'FUP' ? fupEditor(b, n, ok) : sclEditor(b, n, ok),
        errHost);
    });
    const add = (lang) => () => {
      nets.push(lang === 'FUP' ? { id: uid('n'), lang, title: '', rungs: [{ id: uid('r'), src: null, coils: [{ op: '=', var: '' }] }] } : { id: uid('n'), lang, title: '', code: '' });
      changed();
    };
    setTimeout(showNetErrors, 0);
    return [...cards, ok ? h('div', { class: 'lab-row' },
      h('button', { type: 'button', class: 'lab-btn', onclick: add('SCL') }, '+ Netzwerk SCL'),
      h('button', { type: 'button', class: 'lab-btn', onclick: add('FUP') }, '+ Netzwerk FUP')) : null];
  }
  function switchLang(b, n, lang, selEl) {
    if (lang === n.lang || (lang === 'SCL' && n.lang !== 'FUP')) return;
    if (lang === 'SCL') {
      const code = fupToScl(st, n).code.replace(/^\/\/ !! /gm, '// ⚠ ');
      if (!confirm('FUP in SCL umwandeln? Die Grafik geht dabei verloren (der Code bleibt gleichwertig).')) { selEl.value = n.lang; return; }
      n.lang = 'SCL';
      n.code = code;
      delete n.rungs;
    } else {
      if (String(n.code ?? '').trim() && !confirm('SCL lässt sich nicht in FUP umwandeln – das Netzwerk wird leer. Weiter?')) { selEl.value = 'SCL'; return; }
      n.lang = 'FUP';
      n.rungs = [{ id: uid('r'), src: null, coils: [{ op: '=', var: '' }] }];
      delete n.code;
    }
    changed();
  }
  /** Meldungen unter jedem Netzwerk; im SCL die Zeilennummer rot. */
  function showNetErrors() {
    for (const [id, host] of netErrHosts) {
      const list = prog.errors.filter((e) => e.net === id);
      host.replaceChildren(...list.map((e) => h('div', { class: 'lab-err', text: `⚠ ${e.line && !e.rung ? `Zeile ${e.line}: ` : ''}${e.msg}` })));
      const gutter = host.parentElement?.querySelector('.pro-gutter');
      if (gutter) {
        const bad = new Set(list.map((e) => e.line));
        gutter.querySelectorAll('span').forEach((s, k) => s.classList.toggle('pro-bad-line', bad.has(k + 1)));
      }
    }
  }

  /**
   * SCL: Zeilennummern (antippen = Haltepunkt ●), Text, rechts die Werte des letzten Zyklus je Zeile
   * (bzw. bis zum Haltepunkt). Ausgeführte Zeilen sind in der Nummernspalte markiert.
   */
  function sclEditor(b, n, ok) {
    const ta = h('textarea', { class: 'pro-code', spellcheck: false, autocomplete: 'off', disabled: !ok, wrap: 'off' });
    ta.value = n.code ?? '';
    const gutter = h('div', { class: 'pro-gutter', title: 'Zeilennummer antippen: Haltepunkt setzen/entfernen' });
    const mon = h('div', { class: 'pro-mon' });
    const bpKey = (k) => `${lc(b.name)}|${n.id}|${k}`;
    const fit = () => {
      const rows = ta.value.split('\n');
      const lines = Math.max(3, rows.length + 1);
      ta.rows = lines;
      // so breit wie die längste Zeile – sonst schneidet das Feld lange Zeilen ab; der Baustein scrollt dann seitlich
      const widest = Math.max(20, ...rows.map((r) => r.replace(/\t/g, '    ').length));
      ta.style.minWidth = `calc(${widest + 2}ch + 12px)`;
      if (gutter.childElementCount !== lines) {
        gutter.replaceChildren(...Array.from({ length: lines }, (_, k) => h('span', { text: String(k + 1), 'data-line': k + 1, class: bps.has(bpKey(k + 1)) ? 'pro-bp' : '' })));
        mon.replaceChildren(...Array.from({ length: lines }, () => h('div', { class: 'pro-mon-line' })));
      }
    };
    gutter.addEventListener('click', (e) => {
      const ln = Number(e.target.closest('[data-line]')?.dataset.line);
      if (!ln) return;
      const k = bpKey(ln);
      if (bps.has(k)) bps.delete(k); else bps.add(k);
      e.target.classList.toggle('pro-bp', bps.has(k));
      renderStatus();
    });
    fit();
    let t = 0;
    const commit = () => { clearTimeout(t); if (n.code !== ta.value) { n.code = ta.value; changed(false); } };
    ta.addEventListener('input', () => { fit(); clearTimeout(t); t = setTimeout(commit, 700); });
    ta.addEventListener('blur', commit);
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = ta.selectionStart;
        ta.setRangeText('    ', s, ta.selectionEnd, 'end');
        fit();
      } else if (e.key === 'Enter') {
        // Einrückung der Zeile übernehmen
        const s = ta.selectionStart;
        const lineStart = ta.value.lastIndexOf('\n', s - 1) + 1;
        const indent = /^[ \t]*/.exec(ta.value.slice(lineStart))[0];
        if (indent) { e.preventDefault(); ta.setRangeText(`\n${indent}`, s, ta.selectionEnd, 'end'); fit(); }
      }
    });
    return h('div', { class: 'pro-scl', 'data-net': n.id }, gutter, ta, mon);
  }
  /** Werte des letzten Zyklus (angehalten: bis zur aktuellen Anweisung) neben die SCL-Zeilen schreiben. */
  function paintScl() {
    const b = sel.kind === 'block' ? blockById(sel.id) : null;
    const tr = rt && b ? rt.traces?.[lc(b.name)] : null;
    const p = rt?.paused;
    el.querySelectorAll('.pro-net').forEach((card) => {
      const id = card.querySelector('[data-net]')?.dataset.net;
      card.classList.toggle('pro-net-paused', !!p && p.net === id && p.key === lc(b?.name));
    });
    el.querySelectorAll('.pro-scl[data-net]').forEach((box) => {
      const lines = tr?.[box.dataset.net] || null;
      box.classList.toggle('pro-monitor', !!rt);
      const rows = box.querySelectorAll('.pro-mon-line');
      const nums = box.querySelectorAll('.pro-gutter [data-line]');
      rows.forEach((r, k) => {
        const l = lines?.[k + 1];
        const txt = l ? Object.entries(l).map(([nm, [v, t]]) => `${nm.replace(/^#/, '')}=${plcShow(t, v)}`).join('  ') : '';
        if (r.textContent !== txt) r.textContent = txt;
        r.title = txt;
        nums[k]?.classList.toggle('pro-ran', !!l);
        nums[k]?.classList.toggle('pro-hit-line', !!p && !p.fup && p.net === box.dataset.net && p.line === k + 1);
      });
    });
  }

  // ---------- FUP ----------
  function fupEditor(b, n, ok) {
    const host = h('div', { class: 'pro-fup', 'data-net': n.id });
    host.innerHTML = fupSvg(st, n, { edit: ok });
    const rung = (rid) => (n.rungs || []).find((r) => r.id === rid);
    const split = (s) => { const i = s.indexOf(':'); return [s.slice(0, i), s.slice(i + 1)]; };
    host.querySelectorAll('[data-pin]').forEach((g) => g.addEventListener('click', (e) => { const [rid, path] = split(g.dataset.pin); popPin(b, n, rung(rid), path, e); }));
    host.querySelectorAll('[data-box]').forEach((g) => g.addEventListener('click', (e) => { const [rid, path] = split(g.dataset.box); popBox(b, n, rung(rid), path, e); }));
    host.querySelectorAll('[data-after]').forEach((g) => g.addEventListener('click', (e) => { const [rid, path] = split(g.dataset.after); popAfter(b, rung(rid), path, e); }));
    host.querySelectorAll('[data-coil]').forEach((g) => g.addEventListener('click', (e) => { const [rid, k] = split(g.dataset.coil); popCoil(b, n, rung(rid), Number(k), e); }));
    host.querySelectorAll('[data-add-coil]').forEach((g) => g.addEventListener('click', (e) => {
      const r = rung(g.dataset.addCoil);
      (r.coils ||= []).push({ op: '=', var: '' });
      changed();
      popCoil(b, n, r, r.coils.length - 1, e);
    }));
    host.querySelectorAll('[data-add-in]').forEach((g) => g.addEventListener('click', () => {
      const [rid, path] = split(g.dataset.addIn);
      const box = fupPinAt(st, rung(rid), path)?.box;
      if (!box) return;
      (box.ins ||= []).push(null);
      changed();
    }));
    const code = h('pre', { class: 'pro-code-view' });
    return h('div', {}, host,
      ok ? h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-mini', title: 'Weitere Zuweisung (eigener Strang) in diesem Netzwerk', onclick: () => { (n.rungs ||= []).push({ id: uid('r'), src: null, coils: [{ op: '=', var: '' }] }); changed(); } }, '+ Zuweisung'),
        h('button', { type: 'button', class: 'lab-mini', title: 'FB oder FC aufrufen (wie in TIA den Baustein ins Netzwerk ziehen) – ein leerer Strang wird dafür verwendet', onclick: (e) => {
          const rs = (n.rungs ||= []);
          // Leerer Strang (nichts belegt, wie in der Vorgabe): den nehmen statt einen weiteren anzuhängen
          let r = rs.find((x) => !x.src && !(x.coils || []).some((c) => String(c.var ?? '').trim()));
          if (!r) { r = { id: uid('r'), src: null, coils: [] }; rs.push(r); }
          r.src = newCall(b);
          r.coils = [];
          changed();
          popBox(b, n, r, '', e);
        } }, '+ Bausteinaufruf'),
        h('details', { class: 'pro-as-scl', ontoggle: (e) => { if (e.target.open) code.textContent = fupToScl(st, n).code.replace(/^\/\/ !! /gm, '// ⚠ '); } }, h('summary', { text: 'als SCL' }), code)) : null);
  }
  /**
   * Im Lauf: Leitungen nach dem Wert im letzten Aufruf des Bausteins – TRUE grün, FALSE blau gestrichelt,
   * Zahlen klein unter der Leitung (Werte aus den Hilfsvariablen, die fupToScl mit trace anlegt).
   */
  function paintFupValues() {
    const b = sel.kind === 'block' ? blockById(sel.id) : null;
    const cb = b ? prog.blocks.get(lc(b.name)) : null;
    const mem = rt?.snap?.[lc(b?.name)];
    el.querySelectorAll('.pro-fup[data-net]').forEach((host) => {
      const map = cb?.maps?.[host.dataset.net] || {};
      host.querySelectorAll('[data-wire]').forEach((ln) => {
        const nm = map[ln.dataset.wire];
        const v = mem && nm ? mem[nm] : undefined;
        ln.setAttribute('stroke', v === true ? '#16a34a' : v === false ? '#2563eb' : '#334155');
        ln.setAttribute('stroke-width', v === true ? '0.07' : '0.03');
        if (v === false) ln.setAttribute('stroke-dasharray', '0.12 0.08'); else ln.removeAttribute('stroke-dasharray');
      });
      host.querySelectorAll('[data-val]').forEach((t) => {
        const nm = map[t.dataset.val];
        const v = mem && nm ? mem[nm] : undefined;
        const num = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000)) : '';
        // Ausgänge der Boxen: auch TRUE/FALSE (Eingänge zeigen das schon mit der Farbe der Leitung).
        if (t.dataset.valOut) {
          t.textContent = typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : num;
          t.setAttribute('fill', v === true ? '#15803d' : v === false ? '#475569' : '#1d4ed8');
        } else t.textContent = num;
      });
    });
  }

  /** Vorschläge für Operanden: lokale (#), PLC-Variablen ("…"), DB-Variablen, Ausgänge von Instanzen. */
  function operandWords(b) {
    const out = [];
    for (const v of PLC_SECTIONS[b.type] ? (PLC_SECTIONS[b.type].flatMap((s) => plcVars(b, s))) : []) {
      if (!v.name) continue;
      const t = String(v.type).toUpperCase();
      const std = PLC_STD_FB[t];
      if (std) for (const o of Object.keys(std.out)) out.push(`#${v.name}.${o}`);
      else if (PLC_ELEM.includes(t)) out.push(`#${v.name}`);
      else { const fb = plcBlockByName(st, v.type); for (const o of plcVars(fb, 'output')) out.push(`#${v.name}.${o.name}`); }
    }
    for (const x of io()) if (x.name) out.push(`"${String(x.name).trim()}"`);
    for (const c of plcConsts(st)) out.push(`"${String(c.name).trim()}"`);
    for (const db of blocks().filter((x) => x.type === 'DB')) {
      if (db.of) { const fb = plcBlockByName(st, db.of); for (const o of plcVars(fb, fb?.type === 'UDT' ? 'fields' : 'output')) out.push(`"${db.name}".${o.name}`); } else for (const v of plcVars(db, 'static')) if (v.name) out.push(`"${db.name}".${v.name}`);
    }
    return out;
  }
  function operandField(b, value, onSet, placeholder = 'z. B. "S1" oder #xStart') {
    const listId = uid('dl');
    const inp = field(value ?? '', (v) => onSet(v.trim()), { size: 22, placeholder, list: listId, class: 'pro-mono' });
    return [inp, h('datalist', { id: listId }, ...operandWords(b).map((w) => h('option', { value: w })))];
  }
  /** Box einsetzen: der bisherige Eingang wird ihr erster Eingang. */
  function makeBox(op, first) {
    const d = FUP_BOXES[op];
    const box = { id: uid('x'), op };
    if (d.n) box.ins = [first, null];
    else if (op === 'CALL') { box.block = ''; box.args = {}; box.outs = {}; } else {
      box.ins = d.pins.map((p, i) => (i === 0 ? first : p === 'PT' ? { var: 'T#1s' } : p === 'PV' ? { var: '3' } : null));
      if (op === 'CMP') box.cmp = '>=';
      if (d.extra) box.outs = {};
    }
    return { box };
  }
  /**
   * Bausteinaufruf (FB/FC): Gibt es nur einen aufrufbaren Baustein, ist er gleich gewählt – mit seinem Instanz-DB,
   * falls einer da ist (Steinmühle 2026-12-19: Die leere Box „?“ musste man erst noch antippen, das fand niemand).
   */
  function newCall(b) {
    const { box } = makeBox('CALL', null);
    const callable = blocks().filter((x) => (x.type === 'FB' || x.type === 'FC') && x !== b);
    if (callable.length === 1) setCallBlock(b, box, callable[0].name);
    return { box };
  }
  function setCallBlock(b, box, name) {
    box.block = name;
    const cb = plcBlockByName(st, name);
    if (cb?.type === 'FB' && !String(box.inst ?? '').trim()) {
      const db = blocks().find((x) => x.type === 'DB' && lc(x.of) === lc(cb.name));
      box.inst = b.type === 'FB' ? `#inst${cb.name}` : `"${db ? db.name : `${cb.name}_DB`}"`;
    }
    if (cb?.type === 'FC') delete box.inst;
  }
  function boxPicker(onPick, menu = BOX_MENU) {
    return h('div', { class: 'pro-boxes' }, ...menu.map(([group, ops]) => h('div', { class: 'lab-row' }, h('span', { class: 'lab-label', text: `${group}:` }),
      ...ops.map((op) => h('button', { type: 'button', class: 'lab-mini pro-boxbtn', title: FUP_BOXES[op].label, onclick: () => onPick(op) }, op === 'CMP' ? 'CMP ≥' : op === 'CALL' ? 'FB/FC' : FUP_BOXES[op].sym)))));
  }
  /** Auswahl „Box dahinter“: Die Box an `path` (samt Negation) wird erster Eingang der neuen. Ohne Vergleicher und FB/FC (kein BOOL-Eingang vorn). */
  function afterPicker(r, path) {
    return boxPicker((op) => { fupSetPinAt(st, r, path, makeBox(op, fupPinAt(st, r, path))); changed(); closePop(); },
      BOX_MENU.filter(([, ops]) => !ops.includes('CMP') && !ops.includes('CALL')));
  }
  function popAfter(b, r, path, e) {
    if (!r || !can(b) || !fupPinAt(st, r, path)?.box) return;
    openPop(e, 'Box hier einsetzen', h('div', { class: 'lab-hint', text: 'Die Box davor wird ihr erster Eingang:' }), afterPicker(r, path));
  }
  function popPin(b, n, r, path, e) {
    if (!r || !can(b)) return;
    const pin = fupPinAt(st, r, path) || null;
    const set = (p) => { fupSetPinAt(st, r, path, p); changed(); };
    const parent = path ? fupPinAt(st, r, path.split('.').slice(0, -1).join('.'))?.box : null;
    const pinName = parent ? fupPins(st, parent)[Number(path.split('.').pop())] : '';
    const boolPin = !parent || !!FUP_BOXES[parent.op]?.n || !['PT', 'PV', 'IN1', 'IN2'].includes(pinName);
    openPop(e, path ? `Eingang${pinName ? ` ${pinName}` : ''}` : 'Eingang der Zuweisung',
      h('div', { class: 'lab-row' }, ...operandField(b, pin?.var, (v) => set({ ...(pin?.neg ? { neg: true } : {}), var: v }), pinName === 'PT' ? 'T#3s' : pinName === 'PV' ? '5 oder #iSoll' : undefined)),
      boolPin ? h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!pin?.neg, onchange: (ev) => { const p = { ...(pin || { var: '' }) }; if (ev.target.checked) p.neg = true; else delete p.neg; set(p); } }), ' negiert (o)') : null,
      boolPin ? h('div', { class: 'lab-hint', text: 'Box davor einsetzen – der jetzige Eingang wird ihr erster Eingang:' }) : null,
      boolPin ? boxPicker((op) => {
        if (op === 'CALL') { set(newCall(b)); popBox(b, n, r, path, e); return; } // gleich Baustein und Instanz wählen
        set(makeBox(op, pin?.var || pin?.box ? pin : null));
        closePop();
      }) : null,
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', onclick: closePop }, 'Fertig'),
        pin ? h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => { set(null); closePop(); } }, '✕ leeren') : null,
        !path ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Ganze Zuweisung mit allen Boxen löschen', onclick: () => { n.rungs = n.rungs.filter((x) => x !== r); changed(); closePop(); } }, '✕ Zuweisung löschen') : null));
  }
  function popBox(b, n, r, path, e) {
    if (!r || !can(b)) return;
    const pin = fupPinAt(st, r, path);
    const box = pin?.box;
    if (!box) return;
    const d = FUP_BOXES[box.op] || {};
    const re = () => { changed(); closePop(); };
    const rows = [];
    if (d.inst || d.mem) {
      const what = d.inst ? 'Instanz' : box.op === 'SR' || box.op === 'RS' ? 'Operand (Speicher)' : 'Flankenmerker';
      const cur = String((d.inst ? box.inst : box.mem) ?? '').trim();
      rows.push(h('div', { class: 'lab-row' }, h('span', { text: `${what} ` }), ...operandField(b, cur, (v) => { if (d.inst) box.inst = v; else box.mem = v; changed(); }, d.inst ? `#${box.op.toLowerCase()}1` : '#xSpeicher')));
      // Fehlt die Deklaration? Im FB unter Static anlegen (Multiinstanz bzw. BOOL)
      const nm = /^#([A-Za-z_]\w*)$/.exec(cur)?.[1];
      if (nm && b.type === 'FB' && !PLC_SECTIONS.FB.some((s) => plcVars(b, s).some((v) => lc(v.name) === lc(nm)))) {
        rows.push(h('button', { type: 'button', class: 'lab-btn', onclick: () => { ((b.vars ||= {}).static ||= []).push({ id: uid('v'), name: nm, type: d.inst ? box.op : 'BOOL', init: '', comment: '' }); re(); } }, `In Static deklarieren (${d.inst ? box.op : 'BOOL'})`));
      }
      if (d.inst && b.type !== 'FB') rows.push(h('div', { class: 'lab-hint', text: 'Zeiten, Zähler und R_TRIG/F_TRIG gibt es hier nur als Multiinstanz in einem FB.' }));
    }
    if (box.op === 'CMP') {
      rows.push(h('div', { class: 'lab-row sps-qs' }, ...FUP_CMP.map((c) => h('button', { type: 'button', class: `lab-mini${(box.cmp || '==') === c ? ' lab-on' : ''}`, onclick: () => { box.cmp = c; re(); } }, c))));
    }
    if (box.op === 'CALL') {
      const callable = blocks().filter((x) => (x.type === 'FB' || x.type === 'FC') && x !== b);
      rows.push(h('div', { class: 'lab-row' }, h('span', { text: 'Baustein ' }), h('select', { onchange: (ev) => {
        setCallBlock(b, box, ev.target.value);
        changed();
        popBox(b, n, r, path, e); // offen lassen: Instanz und Ausgänge gleich darunter
      } }, h('option', { value: '', selected: !box.block }, '–'), ...callable.map((x) => h('option', { value: x.name, selected: lc(box.block) === lc(x.name) }, plcBlockLabel(x))))));
      const cb = plcBlockByName(st, box.block);
      if (!callable.length) rows.push(h('div', { class: 'lab-hint', text: 'Es gibt noch keinen FB oder FC – links unter Programmbausteine mit + anlegen.' }));
      if (cb && !['input', 'output', 'inout'].some((sec) => plcVars(cb, sec).some((v) => v.name))) {
        rows.push(h('div', { class: 'lab-hint', text: `${cb.name} hat noch keine Eingänge und Ausgänge: erst in ${plcBlockLabel(cb)} die Deklarationstabelle (Input, Output) ausfüllen – dann erscheinen sie hier an der Box.` }));
      } else if (cb) rows.push(h('div', { class: 'lab-hint', text: 'Eingänge: an der Box links antippen und belegen (z. B. "S1" oder T#5s).' }));
      if (cb?.type === 'FB') {
        rows.push(h('div', { class: 'lab-row' }, h('span', { text: 'Instanz ' }), ...operandField(b, box.inst, (v) => { box.inst = v; changed(); }, b.type === 'FB' ? '#instStation' : `"${cb.name}_DB"`)));
        const dbName = /^"([^"]+)"$/.exec(String(box.inst ?? '').trim())?.[1];
        const lname = /^#([A-Za-z_]\w*)$/.exec(String(box.inst ?? '').trim())?.[1];
        if (dbName && !plcBlockByName(st, dbName)) rows.push(h('button', { type: 'button', class: 'lab-btn', onclick: () => { blocks().push(plcNewBlock(st, 'DB', { name: dbName, of: cb.name })); re(); } }, `Instanz-DB „${dbName}“ anlegen`));
        if (lname && b.type === 'FB' && !plcVars(b, 'static').some((v) => lc(v.name) === lc(lname))) rows.push(h('button', { type: 'button', class: 'lab-btn', onclick: () => { ((b.vars ||= {}).static ||= []).push({ id: uid('v'), name: lname, type: cb.name, init: '', comment: 'Multiinstanz' }); re(); } }, `In Static deklarieren (${cb.name})`));
      }
    }
    const outs = fupOuts(st, box);
    if (outs.length) {
      rows.push(h('div', { class: 'lab-label', text: 'Ausgänge zuweisen (leer = nicht verwendet)' }));
      for (const o of outs) rows.push(h('div', { class: 'lab-row' }, h('span', { class: 'pro-mono', text: `${o} → ` }), ...operandField(b, box.outs?.[o], (v) => { box.outs ||= {}; if (v) box.outs[o] = v; else delete box.outs[o]; changed(); }, '#Variable')));
    }
    if (d.n) {
      rows.push(h('div', { class: 'lab-row' },
        ['AND', 'OR', 'XOR'].map((op) => h('button', { type: 'button', class: `lab-mini${box.op === op ? ' lab-on' : ''}`, title: FUP_BOXES[op].label, onclick: () => { box.op = op; re(); } }, FUP_BOXES[op].sym)),
        h('button', { type: 'button', class: 'lab-mini', onclick: () => { (box.ins ||= []).push(null); re(); } }, '+ Eingang'),
        (box.ins || []).length > 2 ? h('button', { type: 'button', class: 'lab-mini', title: 'Letzten Eingang entfernen', onclick: () => { box.ins.pop(); re(); } }, '− Eingang') : null));
    }
    if (fupHasOut(st, box) && path) {
      rows.push(h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!pin.neg, onchange: (ev) => { if (ev.target.checked) pin.neg = true; else delete pin.neg; changed(); } }), ' Ausgang negiert'));
    }
    if (fupHasOut(st, box)) rows.push(h('div', { class: 'lab-hint', text: 'Box dahinter einsetzen – diese Box wird ihr erster Eingang:' }), afterPicker(r, path));
    rows.push(h('div', { class: 'lab-row' },
      h('button', { type: 'button', class: 'lab-btn', onclick: closePop }, 'Fertig'),
      h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Box entfernen – ihr erster Eingang rückt an ihre Stelle', onclick: () => {
        const first = fupGetIn(box, 0, fupPins(st, box)[0]);
        fupSetPinAt(st, r, path, first && (first.var || first.box) ? first : null);
        re();
      } }, '✕ Box entfernen'),
      !path ? h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => { n.rungs = n.rungs.filter((x) => x !== r); re(); } }, '✕ Zuweisung löschen') : null));
    openPop(e, `${d.label || box.op}${d.sym && box.op !== 'CALL' ? ` (${d.sym})` : ''}`, ...rows);
  }
  function popCoil(b, n, r, k, e) {
    if (!r || !can(b)) return;
    const c = r.coils?.[k];
    if (!c) return;
    openPop(e, 'Zuweisung',
      h('div', { class: 'lab-row sps-qs' }, ...[['=', 'Zuweisen'], ['S', 'Setzen'], ['R', 'Rücksetzen']].map(([op, label]) => h('button', { type: 'button', class: `lab-mini${(c.op || '=') === op ? ' lab-on' : ''}`, title: label, onclick: () => { c.op = op; changed(); popCoil(b, n, r, k, e); } }, `${op} ${label}`))),
      h('div', { class: 'lab-row' }, h('span', { text: 'Operand ' }), ...operandField(b, c.var, (v) => { c.var = v; changed(); }, '"Y1" oder #xAus')),
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', onclick: closePop }, 'Fertig'),
        h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => { r.coils.splice(k, 1); changed(); closePop(); } }, '✕ entfernen')));
  }

  // ---------- Schnittstelle Anlage ↔ SPS (PLC-Variablen) ----------
  function renderIo() {
    const names = new Set();
    const rows = io().map((x) => {
      const ok = can(x);
      const name = String(x.name ?? '').trim();
      const dup = name && names.has(lc(name));
      names.add(lc(name));
      const t = tagType(x);
      let control;
      if (x.kind === 'in' && st.plant && plantAnalogNames(st.plant).has(name)) control = h('span', { class: 'sps-num', 'data-num': name, 'data-type': t, title: 'Analogwert von der Anlage' }, '–');
      else if (x.kind === 'in' && st.plant && plantInputNames(st.plant).has(name)) control = h('span', { class: 'sps-lamp', 'data-lamp': name, title: 'Kommt von der Anlage (Sensor bzw. Endlage)' });
      else if (x.kind === 'in') {
        control = h('button', { type: 'button', class: `lab-mini sps-key${pressed[x.id] ? ' lab-on' : ''}`, 'data-key': x.id, title: x.contact === 'latch' ? 'Antippen: einrasten / lösen' : 'Gedrückt halten = betätigt' }, x.contact === 'NC' ? '⊣/⊢' : x.contact === 'latch' ? '⇅' : '⊣⊢');
        if (x.contact === 'latch') control.addEventListener('click', () => press(x, !pressed[x.id]));
        else {
          control.addEventListener('pointerdown', (e) => { e.preventDefault(); try { control.setPointerCapture?.(e.pointerId); } catch (_) { /* ohne Zeiger */ } press(x, true); });
          for (const ev of ['pointerup', 'pointercancel']) control.addEventListener(ev, () => press(x, false));
        }
      } else control = t === 'BOOL' ? h('span', { class: 'sps-lamp', 'data-lamp': name }) : h('span', { class: 'sps-num', 'data-num': name, 'data-type': t }, '–');
      return h('tr', {},
        h('td', {}, h('select', { disabled: !ok, onchange: (e) => {
          x.kind = e.target.value;
          if (x.kind !== 'in') delete x.contact; else x.contact ||= 'NO';
          x.addr = spsNextAddr(io().filter((y) => y !== x), x.kind);
          changed();
        } }, ...TAG_KINDS.map(([k, l]) => h('option', { value: k, selected: x.kind === k }, l)))),
        h('td', {}, field(x.name ?? '', (v) => { x.name = v.trim(); changed(); }, { size: 8, disabled: !ok, class: dup ? 'lab-bad' : '', title: dup ? 'Name doppelt' : 'Name der PLC-Variable' })),
        h('td', {}, h('select', { disabled: !ok, onchange: (e) => { x.type = e.target.value; changed(); } }, ...['BOOL', 'INT', 'DINT', 'UINT', 'UDINT', 'REAL'].map((k) => h('option', { value: k, selected: t === k }, k)))),
        h('td', {}, field(x.addr ?? '', (v) => { x.addr = v.trim(); changed(false); }, { size: 6, disabled: !ok, placeholder: { in: '%I0.0', out: '%Q0.0', mem: '%M0.0' }[x.kind] || '' })),
        h('td', {}, field(x.desc ?? '', (v) => { x.desc = v; changed(false); }, { size: 16, disabled: !ok, placeholder: 'Kommentar' })),
        h('td', {}, x.kind === 'in' && t === 'BOOL' ? h('select', { disabled: !ok, onchange: (e) => { x.contact = e.target.value; pressed[x.id] = false; changed(); } }, ...CONTACTS.map(([k, l]) => h('option', { value: k, selected: (x.contact || 'NO') === k }, l))) : ''),
        h('td', {}, control),
        h('td', { class: 'lab-acts' },
          teacher ? h('button', { type: 'button', class: `lab-mini${x.locked ? ' lab-on' : ''}`, title: 'Für Schüler festlegen', onclick: () => { x.locked = !x.locked; if (!x.locked) delete x.locked; changed(); } }, x.locked ? '🔒' : '🔓') : (x.locked ? h('span', { text: '🔒' }) : null),
          ok ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Zeile löschen', onclick: () => { st.io = io().filter((y) => y !== x); changed(); } }, '✕') : null));
    });
    const add = (kind) => () => {
      const used = new Set(io().map((x) => lc(x.name)));
      const base = { in: 'S', out: 'Q', mem: 'M' }[kind];
      let k = io().filter((x) => x.kind === kind).length + 1;
      while (used.has(lc(`${base}${k}`))) k++;
      spsInsertIo(io(), { id: uid('io'), kind, name: `${base}${k}`, type: 'BOOL', addr: spsNextAddr(io(), kind), desc: '', ...(kind === 'in' ? { contact: 'NO' } : {}) });
      changed();
    };
    editor.replaceChildren(
      h('h4', { class: 'pro-h', text: '🔌 Schnittstelle Anlage ↔ SPS (PLC-Variablen)' }),
      h('p', { class: 'lab-hint', text: 'Im Programm als "Name" (PLC-Variable). Eingänge liefert die Anlage (Sensoren, Endlagen, Taster) – ohne Anlage hier betätigen; Ausgänge steuern die Anlage.' }),
      h('table', { class: 'lab-table sps-io' },
        h('thead', {}, h('tr', {}, ...['Art', 'Name', 'Datentyp', 'Adresse', 'Kommentar', 'Kontakt', 'Zustand', ''].map((x) => h('th', { text: x })))),
        h('tbody', {}, ...rows)),
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', onclick: add('in') }, '+ Eingang'),
        h('button', { type: 'button', class: 'lab-btn', onclick: add('out') }, '+ Ausgang'),
        h('button', { type: 'button', class: 'lab-btn', onclick: add('mem') }, '+ Merker')),
      ...constTable(),
      ...errorsOf('io').map((e) => h('div', { class: 'lab-err', text: `⚠ ${e.msg}` })));
  }
  /** Anwenderkonstanten: feste Werte mit Namen, im Programm "NAME" – z. B. Befehle einer Schnittstelle. */
  function constTable() {
    const list = st.consts || [];
    const canAdd = teacher || !list.some((c) => c.locked);
    const addConst = () => {
      const used = new Set([...list.map((c) => lc(c.name)), ...io().map((x) => lc(x.name)), ...blocks().map((b) => lc(b.name))]);
      let k = 1;
      while (used.has(`konst_${k}`)) k++;
      (st.consts ||= []).push({ id: uid('c'), name: `KONST_${k}`, type: 'INT', value: '0', comment: '' });
      changed();
    };
    const rows = list.map((c) => {
      const ok = can(c);
      const t = String(c.type || 'INT').toUpperCase();
      return h('tr', {},
        h('td', {}, field(c.name ?? '', (v) => { c.name = v.trim(); changed(); }, { size: 14, disabled: !ok, title: 'Name der Konstante' })),
        h('td', {}, h('select', { disabled: !ok, onchange: (e) => { c.type = e.target.value; changed(); } }, ...PLC_ELEM.map((k) => h('option', { value: k, selected: t === k }, k)))),
        h('td', {}, field(c.value ?? '', (v) => { c.value = v.trim(); changed(); }, { size: 6, disabled: !ok, placeholder: t === 'TIME' ? 'T#0s' : t === 'BOOL' ? 'FALSE' : '0' })),
        h('td', {}, field(c.comment ?? '', (v) => { c.comment = v; changed(false); }, { size: 20, disabled: !ok, placeholder: 'Kommentar' })),
        h('td', { class: 'lab-acts' },
          teacher ? h('button', { type: 'button', class: `lab-mini${c.locked ? ' lab-on' : ''}`, title: 'Für Schüler festlegen', onclick: () => { if (c.locked) delete c.locked; else c.locked = true; changed(); } }, c.locked ? '🔒' : '🔓') : c.locked ? h('span', { title: 'vorgegeben', text: '🔒' }) : null,
          ok ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Konstante löschen', onclick: () => { st.consts = list.filter((x) => x !== c); changed(); } }, '✕') : null));
    });
    return [
      h('div', { class: 'lab-label pro-consts', text: 'Anwenderkonstanten' }),
      rows.length ? h('table', { class: 'lab-table' }, h('thead', {}, h('tr', {}, ...['Name', 'Datentyp', 'Wert', 'Kommentar', ''].map((x) => h('th', { text: x })))), h('tbody', {}, ...rows)) : null,
      h('div', { class: 'lab-row' }, canAdd ? h('button', { type: 'button', class: 'lab-btn', title: 'Fester Wert mit Namen, im Programm als "NAME"', onclick: addConst }, '+ Konstante') : null),
    ].filter(Boolean);
  }
  function press(x, v) {
    pressed[x.id] = v;
    el.querySelectorAll(`[data-key="${x.id}"]`).forEach((k) => k.classList.toggle('lab-on', v));
    if (rt) tick(); else renderLive();
  }

  // ---------- Schnittstelle SPS ↔ HMI ----------
  function renderHmiEdit() {
    const db = plcHmiDb(st);
    if (!db) {
      editor.replaceChildren(h('h4', { class: 'pro-h', text: '🖥 Schnittstelle SPS ↔ HMI' }),
        h('p', { class: 'lab-hint', text: 'Das HMI liest und schreibt Variablen eines Datenbausteins. Noch gibt es keinen.' }),
        h('button', { type: 'button', class: 'lab-btn', onclick: () => { blocks().push(plcNewBlock(st, 'DB', { name: freeName('HMI'), hmi: true, comment: 'Schnittstelle SPS–HMI', vars: { static: [] } })); changed(); } }, '🖥 HMI-Datenbaustein anlegen'));
      return;
    }
    renderBlock(db);
    editor.prepend(h('h4', { class: 'pro-h', text: '🖥 Schnittstelle SPS ↔ HMI (HMI-Variablen)' }),
      h('p', { class: 'lab-hint', text: `Im Programm als "${db.name}".Name. Das HMI-Bild (unten neben der Anlage) baust du wie die Anlage: Element aus der Leiste, ziehen, antippen → Variable wählen oder neu anlegen. Taster, Schalter und Eingaben schreiben (HMI → SPS), Lampen, Anzeigen und Balken lesen (SPS → HMI).` }));
  }
  // ---------- HMI-Bild (hmi-ui.js) ----------
  const ioOf = (n) => io().find((x) => lc(x.name) === lc(n)) || null;
  /** Wofür ein Name am HMI steht: 'db' (HMI-Datenbaustein), 'tag' (PLC-Eingang) oder 'im' (Merker der Anlage). */
  const hmiKind = (n) => (plcVars(plcHmiDb(st), 'static').some((v) => lc(v.name) === lc(n)) ? 'db' : ioOf(n)?.kind === 'in' ? 'tag' : hmiIm.has(n) ? 'im' : 'db');
  const hmi = mountHmi(hmiHost, {
    getSt: () => st, changed: () => changed(), teacher, say, uid,
    running: () => !!rt, inputs: hmiValue,
    vars: () => [
      ...plcVars(plcHmiDb(st), 'static').filter((v) => v.name).map((v) => ({ name: String(v.name).trim(), type: v.type, init: v.init, group: 'HMI-Datenbaustein' })),
      ...io().filter((x) => x.name).map((x) => ({ name: String(x.name).trim(), type: tagType(x), readonly: x.kind !== 'in', group: 'PLC-Variablen' })),
      ...(st.plant?.internal || []).map((n) => ({ name: String(n).trim(), type: 'BOOL', group: 'Anlage (nur dort, z. B. Testtaster)' })),
    ],
    values: () => {
      const db = plcHmiDb(st);
      const types = Object.fromEntries([...io().filter((x) => x.name).map((x) => [String(x.name).trim(), tagType(x)]),
        ...plcVars(db, 'static').filter((v) => v.name).map((v) => [String(v.name).trim(), String(v.type).toUpperCase()])]);
      return { vals: rt ? { ...(world?.im || {}), ...rt.tags, ...((db && rt.dbs[db.name]) || {}) } : {}, types };
    },
    isOn: (n, it) => { const k = hmiKind(n); return k === 'tag' ? !!pressed[ioOf(n).id] : k === 'im' ? hmiIm.on(n, world, it) : !!hmiPress[n]; },
    setOn: (n, v, it) => {
      const k = hmiKind(n);
      if (k === 'tag') { press(ioOf(n), v); return; }
      if (k === 'im') hmiIm.set(n, v, world, it); else hmiPress[n] = v;
      if (rt) tick(); else renderHmi();
    },
    isLatch: (n) => hmiKind(n) === 'tag' && ioOf(n).contact === 'latch',
    contactOf: (n) => ioOf(n)?.contact,
    newVar: { label: '+ im HMI-DB', title: 'Variable im HMI-Datenbaustein anlegen und hier verwenden', types: ['BOOL', 'INT', 'DINT', 'UINT', 'REAL'], make: (n, type, comment) => {
      const vars = ((hmiEnsureDb(st).vars ||= {}).static ||= []);
      if (!vars.some((v) => lc(v.name) === lc(n))) vars.push({ id: uid('v'), name: n, type, init: '', comment });
    } },
    createTitle: 'Bedienfeld mit Tastern, Lampen, Anzeigen – die Variablen stehen im HMI-Datenbaustein',
    create: () => { st.hmi = hmiFromDb(hmiEnsureDb(st)); },
    onInput: (n, v) => { hmiValue[n] = v; if (rt) { hmiIn(); tick(); } else renderHmi(); },
    openPop: (e, title, ...rows) => openPop(e, title, ...rows), closePop: () => closePop(),
  });
  function renderHmi() { hmi.render(); }

  // ---------- Anlage ----------
  let hwRef = null; // 🔌 Hardware (unten angelegt) – welche Eingänge vom Board kommen
  const plant = mountPlant(plantHost, {
    hwInputs: () => hwRef?.names() || null,
    getSt: () => st, changed: () => changed(), pressed, teacher, say, uid,
    ioByName: (nm) => io().find((x) => nm && String(x.name ?? '').trim() === String(nm).trim()) || null,
    openPop: (e, title, ...rows) => openPop(e, title, ...rows), closePop: () => closePop(),
    running: () => !!rt,
    onPress: press,
    fullEl: el, // ⛶ Vollbild: Knopf in der Leiste mit ▶ Start
    onFull: () => renderBar(),
  });

  // ---------- 🔌 Echte Hardware (hardware.js, wie im SPS-Labor): Eingänge, Ausgänge, LC-Display ----------
  const hw = mountLabHardware({
    getSt: () => st, say, exam,
    openPop: (e, title, ...rows) => openPop(e, title, ...rows),
    onInput: () => { if (timer && !rt?.gen) tick(); else renderLive(); },
  });
  hwRef = hw;

  // ---------- Schnittstelle SPS ↔ MES (mes-ui.js) ----------
  const mes = mountMes({
    getSt: () => st, teacher, uid, run: () => mesRt, rt: () => rt,
    structure: () => changed(), save: () => { onChange(clone(st)); renderNav(); },
  });

  /** Beispielprojekt einsetzen (Lehrkraft): ersetzt den ganzen Stand des Labors. */
  async function useExample(ex) {
    if (!confirm(`„${ex.label}“ einsetzen? Bausteine, Anlage und HMI dieses Labors werden ersetzt.`)) return;
    let next;
    try { next = await ex.load(); } catch (_) { say('⚠️ Das Beispiel ließ sich nicht laden – besteht eine Verbindung?'); return; }
    stop();
    for (const k of Object.keys(pressed)) delete pressed[k];
    for (const k of [hmiPress, hmiValue]) for (const n of Object.keys(k)) delete k[n];
    hmiIm.clear();
    st = next;
    plantUpgrade(st.plant);
    for (const x of io()) if (x.kind === 'in' && x.contact === 'latch' && x.start) pressed[x.id] = true;
    applySplit();
    layoutFull();
    sel = { kind: 'overview' };
    changed();
    say(`„${ex.label}“ eingesetzt`);
  }

  function renderEditor() {
    if (sel.kind === 'block') {
      const b = blockById(sel.id);
      if (b) { renderBlock(b); return; }
      sel = { kind: 'overview' };
    }
    if (sel.kind === 'io') renderIo();
    else if (sel.kind === 'hmi') renderHmiEdit();
    else if (sel.kind === 'mes') mes.render(editor);
    else renderOverview();
  }
  function renderAll() { seedHmi(); renderBar(); renderNav(); renderEditor(); renderLive(); }

  renderAll();
  return {
    getState: () => clone(st),
    setState: (s) => {
      const wasRunning = !!timer;
      st = clone(s);
      hmiIm.clear();
      applySplit();
      plantUpgrade(st.plant);
      upgradeHmi();
      prog = plcCompile(st);
      if (wasRunning) start();
      else stop();
      renderAll();
    },
    destroy: () => { clearInterval(timer); hw.destroy(); navZoom.destroy(); editorZoom.destroy(); hmi.destroy?.(); el.replaceChildren(); },
  };
}
