// ==================== LOGIKSCHALTUNGEN (Bedienung) ====================
//
// Teile aus der Leiste einfügen, ziehen (Raster), Eingänge antippen = schalten, vom Ausgang eines Teils
// (rechts) zu einem Eingang (links) ziehen = Draht. Draht oder Teil antippen und ✕ / Entf = löschen.
// Wahrheitstabelle für bis zu 6 Eingänge. Flipflops (SR, RS) und Zeitglieder (TON, TOF, TP) laufen in Echtzeit.
// ⏱ Zeitdiagramm: Eingänge über der Zeit (zeichnen, 🎲 Zufall, .ods), darunter die Ausgänge – Schüler zeichnen
// sie und prüfen gegen die Simulation. Rechnen und Zeichnen: lab-core.js.
// 🏭 Anlage (state.plant, wie in den SPS-Laboren, plant-ui.js): statt Zeitdiagramm die Schaltung an einer Anlage
// sehen – die Beschriftungen der Eingänge und Ausgänge sind die Zuordnungstabelle (logikPlantIo).

import { logikSvg, logikShape, logikPin, logikPv, logikWirePath, logikTruthTable, logikStep, logikHasMemory, logikPt, logikTiming, logikTimingSvg, logikGoalCheck, logikExamScore, logikFillSignals, logikCoverSignals, logikCoversAll, logikRng, logikIoRows,
  logikTimingGeom, logikTimingCheck, logikTimingRows, logikSteps, logikDt, logikScore, logikAnswerText, logikInLevel, logikPlantIo, LOGIK_STEPS_MAX, LOGIK_TYPES, LOGIK_UNIT, LabError } from './lab-core.js';
import { plantInit, plantStep, plantInputs, plantInputNames, plantUpgrade } from './plant-core.js';
import { mountPlant } from './plant-ui.js';
import { h, svgPoint, field, mountZoomViewport, svgToPng } from './labs.js';
import { fullView, keepFullWhile } from './full.js';
import { odsFromRows, rowsFromOds } from './logik-ods.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const PALETTE = [['in', 'Eingang', 'Schalter (0/1)'], ['out', 'Ausgang', 'Lampe'], ['and', '&', 'UND'], ['or', '≥1', 'ODER'], ['not', '1 ○', 'NICHT'],
  ['nand', '& ○', 'NAND'], ['nor', '≥1 ○', 'NOR'], ['xor', '=1', 'XOR (Exklusiv-ODER)'], ['xnor', '=1 ○', 'XNOR (Äquivalenz)'],
  ['sr', 'SR', 'SR-Flipflop, rücksetzdominant (S, R1)'], ['rs', 'RS', 'RS-Flipflop, setzdominant (R, S1)'],
  ['ton', 'TON', 'Einschaltverzögerung'], ['tof', 'TOF', 'Ausschaltverzögerung'], ['tp', 'TP', 'Impuls'],
  ['ctu', 'CTU', 'Vorwärtszähler (CU, R; Q = CV ≥ PV)'], ['ctd', 'CTD', 'Rückwärtszähler (CD, LD; Q = CV ≤ 0)'], ['ctud', 'CTUD', 'Vor-/Rückwärtszähler (CU, CD, R, LD; QU, QD)']];

export function mount(el, { state, mode, onChange, say: sayBar = () => {}, exam = false }) {
  let st = clone(state);
  plantUpgrade(st.plant);
  // Meldungen (✓ Prüfen, 🎲, .ods) stehen in der Kopfzeile des Labors – die bleibt beim Vollbild im Blatt zurück.
  // Darum im Vollbild zusätzlich in der eigenen Zeile oben (Feedback 2026-12-18).
  const fullStatus = h('span', { class: 'lab-status logik-full-status', role: 'status' });
  const say = (t) => {
    sayBar(t);
    fullStatus.textContent = t;
    el.classList.toggle('logik-has-status', !!t);
    clearTimeout(say.timer);
    say.timer = setTimeout(() => { if (fullStatus.textContent === t) { fullStatus.textContent = ''; el.classList.remove('logik-has-status'); } }, 8000);
  };
  let sel = null; // Teil-ID oder „w<Index>“ für einen Draht
  let drag = null;
  let pending = null;
  let showTable = false;
  const teacher = mode === 'teacher';
  const parts = () => (st.parts ||= []);
  const wires = () => (st.wires ||= []);
  const byId = (id) => parts().find((p) => p.id === id);
  const fixedPart = (p) => !teacher && (p.locked || st.lockAll);
  const fixedWire = (w) => !teacher && (w.locked || st.lockAll);
  const changed = () => { sim = null; onChange(clone(st)); };

  const palette = h('div', { class: 'lab-row lab-tools lab-palette' });
  const canvas = h('div', { class: 'lab-canvas', tabindex: '0', title: 'Teile ziehen · Eingang antippen = schalten · vom Ausgang (rechts) zum Eingang (links) ziehen = Draht' });
  const selBar = h('div', { class: 'lab-row lab-selbar' });
  const table = h('div', { class: 'lab-truth' });
  // Zuordnungstabelle (wie im SPS-Labor): Kontaktart und Beschreibung der Eingänge und Ausgänge.
  const ioTable = h('div', { class: 'logik-io' });
  // Schaltung und Zeitdiagramm in einem Fenster mit eigenem Zoom (− % +, Strg + Mausrad, zwei Finger) und Vollbild.
  const diag = h('div', { class: 'logik-diagram' });
  const stage = h('div', { class: 'logik-stage' }, canvas, diag);
  const viewport = h('div', { class: 'logik-viewport' }, stage);
  const zoom = mountZoomViewport(viewport, stage, { min: 0.3, max: 4, fit: 'contain', what: 'Schaltung und Diagramm' });
  const fullBtn = h('button', { type: 'button', class: 'lab-btn' });
  const diagBar = h('div', { class: 'lab-row logik-diagbar' });
  const diagOpts = h('div', { class: 'lab-row logik-diagopts' });
  el.classList.add('logik-root');
  // Kopf: Bauteile, Auswahl, Zeitdiagramm-Knöpfe – im Vollbild in einer Zeile (CSS .sps-full .logik-head).
  const head = h('div', { class: 'logik-head' }, palette, selBar, diagBar);
  el.append(head, viewport, ioTable, diagOpts, table);
  // (Die Anlage kommt unter die Schaltung – plantBox, siehe „🏭 Anlage“.)
  const PX = 50; // Bildschirmpunkte je cm bei 100 %
  let autoFit = true; // bis die Lehrkraft/der Schüler selbst zoomt: an die Breite anpassen
  const natural = () => {
    const dims = (box) => { const vb = box.querySelector('svg')?.viewBox?.baseVal; return vb ? [vb.width, vb.height] : [0, 0]; };
    const [w1, h1] = dims(canvas);
    const [w2, h2] = diag.hidden ? [0, 0] : dims(diag);
    return { w: Math.max(w1, w2) * PX + 4, h: (h1 + h2) * PX + 12 };
  };
  /** Einpassen: auf der Seite in die Breite (höchstens 130 %), im Vollbild ganz sichtbar. */
  function fitView(e) {
    const vw = viewport.clientWidth;
    if (!vw) return;
    const n = natural();
    let z = (vw - 2) / n.w;
    if (full.isFull()) z = Math.min(z, (viewport.clientHeight - 2) / n.h);
    else z = Math.min(z, 1.3);
    // Vom ResizeObserver: Beim Zoomen im Stift-Editor schwankt die Breite um ein, zwei Pixel. Passt die Schaltung
    // noch hinein und ist höchstens 2 % kleiner als nötig, bleibt sie stehen – sonst ruckelte sie ein Bild nach dem
    // Zoom noch einmal (Feedback 2026-12-18, iPad).
    const cur = zoom.get();
    if (e === 'resize' && !full.isFull() && cur * n.w <= vw && cur >= z * 0.98) return;
    zoom.zoomBy(z / zoom.get());
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
  }
  const full = fullView(el, fullBtn, (on) => { placeTools(on); autoFit = true; requestAnimationFrame(fitView); });
  const stopAuto = () => { autoFit = false; };
  zoom.box.addEventListener('pointerdown', stopAuto);
  viewport.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) stopAuto(); }, { passive: true });
  viewport.addEventListener('touchstart', (e) => { if (e.touches.length > 1) stopAuto(); }, { passive: true });
  zoom.box.addEventListener('click', (e) => { if (e.target.classList.contains('lab-zoom-pct')) { autoFit = true; fitView(); } });
  const resizeObs = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (autoFit) fitView('resize'); }) : null;
  resizeObs?.observe(viewport);

  // ---------- Echtzeit (ohne Zeitdiagramm): Speicher und Zeitglieder ----------
  let mem = {};
  let levels = null;
  let lastT = performance.now();
  let ticker = null;
  const hasTimers = () => parts().some((p) => LOGIK_TYPES[p.type]?.timer);
  function step() {
    const now = performance.now();
    const r = logikStep(st, plantLevels(), mem, (now - lastT) / 1000);
    lastT = now;
    mem = r.mem;
    const changedLv = JSON.stringify(r.levels) !== JSON.stringify(levels);
    levels = r.levels;
    return changedLv;
  }
  let tickMs = 0;
  function syncTicker() {
    const run = plantRun && plantOn();
    const want = !st.timing && (hasTimers() || run);
    const ms = run ? 50 : 100; // mit Anlage: so fein wie im SPS-Labor (Bänder, Zylinder)
    if (ticker && (!want || ms !== tickMs)) { clearInterval(ticker); ticker = null; }
    if (want && !ticker) {
      tickMs = ms;
      lastT = performance.now();
      plantT = lastT;
      ticker = setInterval(() => {
        if (!el.isConnected) { clearInterval(ticker); ticker = null; return; }
        if (run) plantTick();
        else if (!drag && step()) render(false);
      }, ms);
    }
  }

  // ---------- 🏭 Anlage ----------
  // plant-ui.js sieht ein Gegenstück zum SPS-Labor: { plant, io } mit io aus den Eingängen/Ausgängen der Schaltung.
  // Fehlende Symbole einer Bibliotheksanlage legt plantChanged als neue Eingänge (links) bzw. Ausgänge (rechts) an.
  const plantBox = h('div', { class: 'logik-plant' });
  const plantRunBar = h('div', { class: 'lab-row logik-plant-run' });
  const plantHost = h('div', { class: 'plant-host logik-plant-host' });
  plantBox.append(plantRunBar, plantHost);
  const pAd = { plant: st.plant, io: [] };
  const pressed = {}; // Taster der Anlage: Teil-ID → gedrückt (nur auf diesem Gerät, nicht im Dokument)
  let plantOpen = false; // Lehrkraft: Bereich zum Anlegen einer Anlage aufgeklappt
  let plantRun = false;
  let world = null;
  let plantT = 0;
  const plantOn = () => !st.timing && !!pAd.plant;
  /** Betätigt? Sensoren und Endlagen aus der laufenden Anlage, sonst Taster der Anlage oder der Schalter selbst. */
  function actOf(p, fromPlant, byPlant) {
    const n = String(p.label ?? '').trim();
    return byPlant.has(n) ? !!fromPlant[n] : !!(pressed[p.id] || p.on);
  }
  /** Eingangspegel für logikStep (null ohne Anlage = wie bisher aus p.on). */
  function plantLevels() {
    if (!plantOn()) return null;
    const fromPlant = world ? plantInputs(pAd.plant, world) : {};
    const byPlant = plantInputNames(pAd.plant);
    return Object.fromEntries(parts().filter((p) => p.type === 'in').map((p) => [p.id, logikInLevel({ contact: p.contact, on: actOf(p, fromPlant, byPlant) })]));
  }
  /** Schaltung zum Zeichnen: Eingänge so betätigt, wie die Anlage sie gerade schaltet. */
  function viewSt() {
    if (!plantOn()) return st;
    const fromPlant = world ? plantInputs(pAd.plant, world) : {};
    const byPlant = plantInputNames(pAd.plant);
    return { ...st, parts: parts().map((p) => (p.type === 'in' ? { ...p, on: actOf(p, fromPlant, byPlant) } : p)) };
  }
  /** Pegel nach Namen für die Anlage (Lampen, Motoren, Zylinder hängen an den Ausgängen). */
  function plantVars() {
    const v = {};
    for (const p of parts()) {
      const n = String(p.label ?? '').trim();
      if (n && (p.type === 'in' || p.type === 'out')) v[n] = levels?.[p.id] ? 1 : 0;
    }
    return v;
  }
  function plantTick() {
    const now = performance.now();
    const dt = Math.min(0.2, Math.max(0, (now - plantT) / 1000));
    plantT = now;
    world ||= plant.attach(plantInit(pAd.plant));
    const ch = step();
    plantStep(pAd.plant, world, plantVars(), dt);
    plant.render(world, plantVars());
    if (!drag && (ch || plantInputNames(pAd.plant).size)) render(false);
  }
  function startPlant() {
    plantRun = true;
    world = plant.attach(plantInit(pAd.plant));
    syncTicker();
    renderPlantArea();
  }
  function stopPlant(paint = true) {
    plantRun = false;
    world = null;
    Object.keys(pressed).forEach((k) => delete pressed[k]);
    syncTicker();
    if (paint) { renderPlantArea(); render(false); }
  }
  function plantChanged() {
    if (pAd.plant) st.plant = pAd.plant; else delete st.plant;
    const have = new Set(parts().filter((p) => p.type === 'in' || p.type === 'out').map((p) => String(p.label ?? '').trim()));
    const added = [];
    for (const r of pAd.io) {
      const n = String(r.name ?? '').trim();
      if (!n || have.has(n) || (r.kind !== 'in' && r.kind !== 'out')) continue;
      add(r.kind);
      const p = parts()[parts().length - 1];
      p.label = n;
      if (r.desc) p.desc = String(r.desc);
      if (r.kind === 'in' && r.contact === 'NC') p.contact = 'NC';
      have.add(n);
      added.push(n);
    }
    if (added.length) { sel = null; say(`🏭 Neu in der Schaltung: ${added.join(', ')}`); }
    world = null;
    changed();
    render();
  }
  let pop = null;
  const closePop = () => { pop?.remove(); pop = null; };
  function openPop(e, title, ...rows) {
    closePop();
    el.style.position = 'relative';
    const r = el.getBoundingClientRect();
    const k = r.width / (el.offsetWidth || r.width || 1) || 1; // Zoom des Blatts (Stift-Editor)
    const left = (e.clientX - r.left) / k;
    const top = (e.clientY - r.top) / k + 12;
    pop = h('div', { class: 'sps-pop', style: { left: `${Math.max(0, left)}px`, top: `${top}px` } },
      h('div', { class: 'sps-pop-head' }, h('strong', { text: title }), h('button', { type: 'button', class: 'lab-mini', title: 'Schließen', onclick: closePop }, '✕')),
      ...rows.filter(Boolean));
    pop.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    el.appendChild(pop);
    const pr = pop.getBoundingClientRect();
    const maxX = window.innerWidth - 8;
    if (pr.right > maxX) pop.style.left = `${Math.max(0, left + (maxX - pr.right) / k)}px`;
    pop.querySelector('input, select')?.focus({ preventScroll: true });
  }
  const plant = mountPlant(plantHost, {
    getSt: () => { pAd.io = logikPlantIo(st); return pAd; },
    changed: plantChanged, pressed, teacher, say,
    uid: (pre = 'x') => `${pre}${Math.random().toString(36).slice(2, 7)}`,
    ioByName: (n) => logikPlantIo(st).find((x) => x.name === String(n ?? '').trim()) || null,
    openPop, closePop,
    running: () => plantRun,
    onPress: (io, v) => {
      pressed[io.id] = v;
      if (plantRun) plantTick();
      else { render(false); plant.render(world, plantVars()); }
    },
  });
  function renderPlantArea() {
    const show = !st.timing && !!(pAd.plant || (teacher && plantOpen));
    plantBox.hidden = !show;
    el.classList.toggle('logik-has-plant', show);
    if (!show) { if (plantRun) stopPlant(false); return; }
    plantRunBar.replaceChildren(...(pAd.plant ? [
      h('button', { type: 'button', class: `lab-btn${plantRun ? ' lab-on' : ''}`, title: plantRun ? 'Anlage anhalten und in den Anfang zurücksetzen' : 'Anlage laufen lassen: Die Schaltung steuert sie, Sensoren schalten die Eingänge', onclick: () => (plantRun ? stopPlant() : startPlant()) }, plantRun ? '⏹ Stopp' : '▶ Anlage starten'),
      h('span', { class: 'lab-hint', text: plantRun ? 'Taster an der Anlage bedienen – die Ausgänge der Schaltung steuern sie.' : teacher ? 'Aufbauen, solange die Anlage steht. Namen = Beschriftung der Eingänge und Ausgänge.' : '' }),
    ] : []));
    plant.render(world, plantVars());
  }

  // ---------- Zeitdiagramm ----------
  let sim = null; // Simulation (wird nach jeder Änderung neu gerechnet)
  let cursor = null; // Schritt, dessen Pegel die Schaltung zeigt
  let marks = null; // Ergebnis von ✓ Prüfen
  let showSim = false;
  let paint = null;
  const getSim = () => (sim ||= logikTiming(st));
  const simVisible = () => teacher || (showSim && st.showSim && !exam);
  // Eingänge zeichnen/🎲: Lehrkraft, freeInputs – und Schüler, die das Zeitdiagramm selbst eingeschaltet haben (ownTiming).
  const canInputs = () => teacher || !!st.freeInputs || !!st.ownTiming;
  const steps = () => logikSteps(st);

  const nextLabel = (type) => {
    if (logikHasMemory({ type })) {
      const all = new Set(parts().map((p) => String(p.label ?? '').trim()));
      const pre = LOGIK_TYPES[type].timer ? 'T' : LOGIK_TYPES[type].counter ? 'Z' : 'Q';
      for (let n = 1; n < 100; n++) if (!all.has(`${pre}${n}`)) return `${pre}${n}`;
    }
    const used = new Set(parts().filter((p) => p.type === type).map((p) => p.label));
    if (type === 'in') { for (let c = 97; c < 123; c++) if (!used.has(String.fromCharCode(c))) return String.fromCharCode(c); }
    for (let n = 1; n < 100; n++) { const l = type === 'out' ? (n === 1 && !used.has('Q') ? 'Q' : `Q${n}`) : ''; if (!used.has(l)) return l; }
    return '';
  };
  const uid = () => {
    let n = parts().length + 1;
    while (byId(`t${n}`)) n++;
    return `t${n}`;
  };
  function add(type) {
    const w = Number(st.w) || 30;
    const hgt = Number(st.h) || 14;
    // Freier Platz: Eingänge links, Ausgänge rechts, Gatter von der Mitte aus – ohne Überlappung.
    const probe = { type, n: 2 };
    const sh = logikShape(probe);
    const free = (x, y) => parts().every((q) => {
      const qs = logikShape(q);
      return x + sh.w + 1 <= q.x || q.x + qs.w + 1 <= x || y + sh.h + 1 <= q.y || q.y + qs.h + 1 <= y;
    });
    const xs = type === 'in' ? [1, 4] : type === 'out' ? [w - 5, w - 8] : [Math.round(w / 2 - 1.5), Math.round(w / 2 + 3), Math.round(w / 2 - 6), Math.round(w / 2 + 7.5), Math.round(w / 2 - 10)];
    let spot = null;
    for (const x of xs) {
      for (let y = 1; y + sh.h <= Math.max(hgt, parts().reduce((m, q) => Math.max(m, q.y + logikShape(q).h), 0) + sh.h + 2); y++) if (free(x, y)) { spot = [x, y]; break; }
      if (spot) break;
    }
    const [x, y] = spot || [xs[0], parts().reduce((m, q) => Math.max(m, q.y + logikShape(q).h + 1), 1)];
    const p = { id: uid(), type, x, y };
    if (type === 'in' || type === 'out' || logikHasMemory(p)) p.label = nextLabel(type);
    if (LOGIK_TYPES[type]?.timer) p.pt = 2;
    if (LOGIK_TYPES[type]?.counter) p.pv = 3;
    if (!['in', 'out', 'not'].includes(type) && !LOGIK_TYPES[type]?.pins) p.n = 2;
    parts().push(p);
    sel = p.id;
    if (type === 'in' && (teacher || !st.lockAll)) fillSignals();
    changed();
    syncTicker();
    render();
  }
  function removeSel() {
    if (!sel) return;
    if (sel.startsWith('w') && !byId(sel)) {
      const i = Number(sel.slice(1));
      const w = wires()[i];
      if (!w || fixedWire(w)) return;
      st.wires = wires().filter((_, k) => k !== i);
    } else {
      const p = byId(sel);
      if (!p || fixedPart(p)) { say('🔒 Dieses Teil ist vorgegeben.'); return; }
      st.parts = parts().filter((x) => x !== p);
      st.wires = wires().filter((w) => w.from !== p.id && w.to !== p.id);
    }
    sel = null;
    changed();
    render();
  }

  // ---------- Treffer ----------
  const toGrid = (e) => {
    const [x, y] = svgPoint(canvas.querySelector('svg'), e);
    return [x / LOGIK_UNIT, y / LOGIK_UNIT];
  };
  const near = (a, b, r) => Math.hypot(a[0] - b[0], a[1] - b[1]) < r;
  function hitPin(g) {
    for (const p of parts()) {
      const sh = logikShape(p);
      for (let j = 0; j < sh.outs; j++) if (near(g, logikPin(p, 'out', j), 0.6)) return { part: p, kind: 'out', out: j };
      for (let k = 0; k < sh.ins; k++) if (near(g, logikPin(p, 'in', k), 0.6)) return { part: p, kind: 'in', pin: k };
    }
    return null;
  }
  function hitPart(g) {
    for (let i = parts().length - 1; i >= 0; i--) {
      const p = parts()[i];
      const sh = logikShape(p);
      if (g[0] >= p.x - 0.1 && g[0] <= p.x + sh.w + 0.1 && g[1] >= p.y - 0.1 && g[1] <= p.y + sh.h + 0.1) return p;
    }
    return null;
  }
  function hitWire(g) {
    let best = null;
    wires().forEach((w, i) => {
      const a = byId(w.from);
      const b = byId(w.to);
      if (!a || !b) return;
      const pts = logikWirePath(logikPin(a, 'out', w.out ?? 0), logikPin(b, 'in', w.pin ?? 0));
      for (let k = 1; k < pts.length; k++) {
        const [p, q] = [pts[k - 1], pts[k]];
        const dx = q[0] - p[0];
        const dy = q[1] - p[1];
        const l2 = dx * dx + dy * dy || 1e-9;
        const t = Math.max(0, Math.min(1, ((g[0] - p[0]) * dx + (g[1] - p[1]) * dy) / l2));
        const d = Math.hypot(g[0] - p[0] - t * dx, g[1] - p[1] - t * dy);
        if (d < 0.4 && (!best || d < best.d)) best = { i, d };
      }
    });
    return best;
  }
  function connect(a, b) {
    // a: Ausgang, b: Eingang (Reihenfolge egal beim Ziehen)
    const [out, inn] = a.kind === 'out' ? [a, b] : [b, a];
    if (!out || !inn || out.kind !== 'out' || inn.kind !== 'in') { say('Ein Draht geht von einem Ausgang (rechts) zu einem Eingang (links).'); return; }
    if (out.part.id === inn.part.id && out.part.type !== 'not') { /* Rückkopplung aufs selbe Gatter: erlaubt, zeigt „?“ */ }
    const taken = wires().find((w) => w.to === inn.part.id && (w.pin ?? 0) === inn.pin);
    if (taken && fixedWire(taken)) { say('🔒 Dieser Eingang ist vorgegeben verdrahtet.'); return; }
    st.wires = wires().filter((w) => w !== taken);
    st.wires.push({ from: out.part.id, to: inn.part.id, pin: inn.pin, ...(out.out ? { out: out.out } : {}), ...(taken?.neg ? { neg: true } : {}) });
    changed();
  }

  /** Negation (Kreis) am Eingang ein/aus – am Draht, der dort ankommt. */
  let negMode = false;
  function toggleNeg(pin) {
    if (!pin || pin.kind !== 'in') { say('○ Negation: auf einen Eingang eines Bauteils ziehen (linke Seite).'); return false; }
    const w = wires().find((x) => x.to === pin.part.id && (x.pin ?? 0) === pin.pin);
    if (!w) { say('○ Erst einen Draht an diesen Eingang anschließen, dann negieren.'); return false; }
    if (fixedWire(w)) { say('🔒 Dieser Eingang ist vorgegeben verdrahtet.'); return false; }
    w.neg = !w.neg;
    if (!w.neg) delete w.neg;
    sel = `w${wires().indexOf(w)}`;
    changed();
    render();
    say(w.neg ? '○ Eingang negiert' : 'Negation entfernt');
    return true;
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (negMode) {
      negMode = false;
      negBtn?.classList.remove('lab-on');
      e.preventDefault();
      toggleNeg(hitPin(toGrid(e)));
      return;
    }
    // Fokus auf die Zeichenfläche, damit Entf/⌫ das Ausgewählte löscht (preventDefault verhindert ihn sonst).
    canvas.focus({ preventScroll: true });
    const g = toGrid(e);
    const pin = hitPin(g);
    if (pin) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      drag = { kind: 'wire', from: pin, start: pin.kind === 'out' ? logikPin(pin.part, 'out', pin.out || 0) : logikPin(pin.part, 'in', pin.pin) };
      pending = drag.start;
      render(false);
      return;
    }
    const p = hitPart(g);
    if (p) {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      sel = p.id;
      drag = { kind: 'part', part: p, off: [g[0] - p.x, g[1] - p.y], moved: false, fixed: fixedPart(p) };
      render(false);
      return;
    }
    const w = hitWire(g);
    sel = w ? `w${w.i}` : null;
    render();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const g = toGrid(e);
    if (drag.kind === 'part') {
      if (drag.fixed) return;
      const nx = Math.max(0, Math.round((g[0] - drag.off[0]) * 2) / 2);
      const ny = Math.max(0, Math.round((g[1] - drag.off[1]) * 2) / 2);
      if (nx !== drag.part.x || ny !== drag.part.y) { drag.part.x = nx; drag.part.y = ny; drag.moved = true; render(false); }
    } else {
      pending = g;
      render(false);
      // Linie zum Finger: einfache Vorschau über das Bild gelegt.
      const svg = canvas.querySelector('svg');
      const u = LOGIK_UNIT;
      svg.insertAdjacentHTML('beforeend', `<line x1="${drag.start[0] * u}" y1="${drag.start[1] * u}" x2="${g[0] * u}" y2="${g[1] * u}" stroke="#c90" stroke-width="0.04" stroke-dasharray="0.12,0.08"/>`);
    }
  });
  const end = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    pending = null;
    if (d.kind === 'part') {
      if (d.moved) changed();
      else if (d.part.type === 'in' && st.timing) say('Im Zeitdiagramm kommen die Eingänge aus dem Diagramm unten.');
      else if (d.part.type === 'in') { d.part.on = !d.part.on; changed(); }
    } else if (e.type === 'pointerup') {
      const target = hitPin(toGrid(e));
      if (target && target.part !== d.from.part) connect(d.from, target);
      else if (target && target.part === d.from.part && target.kind !== d.from.kind) connect(d.from, target);
    }
    render();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('keydown', (e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeSel(); } });

  // ---------- Leisten ----------
  // Bauteile sehen Schüler nur, wenn sie die Schaltung selbst bauen sollen (Lehrkraft: „Schüler: Schaltung bauen“).
  // Bei „nur bedienen“ (lockAll) bleibt die Schaltung, wie sie ist (Feedback 2026-12-18).
  // Mit Zeitdiagramm dann auch keine Wahrheitstabelle: Sie verriete die Ausgänge, die gezeichnet werden sollen.
  const fixedAll = !teacher && !!st.lockAll;
  if (!fixedAll) palette.append(...PALETTE.map(([type, label, title]) => h('button', { type: 'button', class: 'lab-btn lab-gate', title: `${title} einfügen`, onclick: () => add(type) }, label)));
  // ○ Negation: auf einen Eingang ziehen – oder antippen und dann den Eingang antippen. Spart das NICHT-Glied.
  const negBtn = fixedAll ? null : h('button', { type: 'button', class: 'lab-btn lab-gate', style: 'touch-action:none', title: 'Negation (Kreis) an einem Eingang: auf den Eingang ziehen – oder antippen, dann den Eingang antippen. Nochmal = entfernen', onpointerdown: (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const btn = e.currentTarget;
    const up = (ev) => {
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      document.body.style.cursor = '';
      if (ev.type === 'pointercancel') return;
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      if (over && canvas.contains(over)) { toggleNeg(hitPin(toGrid(ev))); return; }
      if (over && btn.contains(over)) { negMode = !negMode; btn.classList.toggle('lab-on', negMode); if (negMode) say('○ Jetzt den Eingang antippen, der negiert werden soll.'); }
    };
    document.body.style.cursor = 'crosshair';
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  } }, '○ Negation');
  if (negBtn) palette.append(negBtn);
  // Soll-Schaltung: Schüler prüfen ihre gebaute Schaltung (ohne die Lösung zu sehen); die Lehrkraft probiert es aus.
  const goalBtn = h('button', { type: 'button', class: 'lab-btn logik-goal-check', title: 'Gebaute Schaltung mit der Soll-Schaltung vergleichen', onclick: () => checkGoal() }, '✓ Schaltung prüfen');
  if (!fixedAll && !exam) palette.append(goalBtn);
  if (teacher) palette.append(h('button', { type: 'button', class: 'lab-btn', title: 'Anlage zur Schaltung (wie im SPS-Labor): aus der Bibliothek oder selbst bauen – statt Zeitdiagramm', onclick: () => { plantOpen = !plantOpen || !!pAd.plant; renderPlantArea(); plantBox.scrollIntoView?.({ block: 'nearest' }); } }, '🏭 Anlage'));
  if (!(fixedAll && st.timing)) palette.append(h('button', { type: 'button', class: 'lab-btn', title: 'Wahrheitstabelle zeigen/ausblenden', onclick: () => { showTable = !showTable; render(); } }, '▦ Tabelle'));
  palette.append(fullStatus);
  const viewTools = h('span', { class: 'logik-viewtools' }, zoom.box, fullBtn);
  if (teacher || !st.timing || st.ownTiming) {
    palette.append(h('button', { type: 'button', class: `lab-btn${st.timing ? ' lab-on' : ''}`, title: 'Zeitdiagramm (Impulsdiagramm) unter der Schaltung ein/aus', onclick: (e) => {
      st.timing = !st.timing;
      if (!st.timing) { delete st.timing; delete st.ownTiming; }
      else {
        if (!st.steps) st.steps = 16;
        // Schüler schalten es selbst ein: Sie zeichnen die Eingänge (oder 🎲), Startverlauf ist schon da.
        // Jedes Einschalten bringt frische Verläufe mit allen Kombinationen – auch wenn noch alte gespeichert sind.
        if (!teacher) { st.ownTiming = true; delete st.signals; delete st.answers; }
        fillSignals();
      }
      e.currentTarget.classList.toggle('lab-on', !!st.timing);
      cursor = null;
      marks = null;
      changed();
      syncTicker();
      render();
    } }, '⏱ Zeitdiagramm'));
  }
  if (teacher) {
    palette.append(h('label', { class: 'lab-setting', title: 'Nur bedienen: ganze Schaltung fest, keine Bauteile (Eingänge schalten, Zeitdiagramm zeichnen). Bauen: Schüler fügen Bauteile und Drähte hinzu – feste Teile mit 🔒 markieren.' }, 'Schüler: ',
      h('select', { onchange: (e) => { if (e.target.value === 'use') st.lockAll = true; else delete st.lockAll; changed(); render(); } },
        h('option', { value: 'use', selected: !!st.lockAll }, 'Schaltung nur bedienen'),
        h('option', { value: 'build', selected: !st.lockAll }, 'Schaltung selbst bauen'))),
      h('button', { type: 'button', class: 'lab-btn logik-goal-set', title: 'Die jetzige Schaltung als Soll merken. Danach entfernen, was die Schüler selbst bauen sollen – ✓ Schaltung prüfen vergleicht mit dem Soll.', onclick: () => {
        if (st.goal && !confirm('Die gemerkte Soll-Schaltung durch die jetzige ersetzen?')) return;
        st.goal = { parts: clone(parts()).map(({ on: _on, ...p }) => p), wires: clone(wires()) };
        changed();
        render();
        say(`🎯 Soll gemerkt (${st.goal.parts.length} Teile). Jetzt entfernen, was die Schüler bauen sollen, und feste Teile mit 🔒 markieren.`);
      } }, '🎯 Als Soll merken'),
      h('button', { type: 'button', class: 'lab-btn logik-goal-clear', title: 'Soll-Schaltung entfernen (dann kein ✓ Schaltung prüfen)', onclick: () => {
        if (!confirm('Soll-Schaltung entfernen?')) return;
        delete st.goal;
        changed();
        render();
      } }, '🎯 Soll entfernen'));
  }
  function checkGoal() {
    const r = logikGoalCheck(st);
    if (r.error) { say(`⚠ ${r.error}`); return; }
    if (r.ok) { say(r.cases ? `✓ Schaltung stimmt – alle ${r.cases} Eingangskombinationen richtig.` : '✓ Schaltung stimmt – sie verhält sich wie gefordert.'); return; }
    const f = r.first;
    const at = f.inputs.map(([n, v]) => `${n} = ${v}`).join(', ');
    const lv = (v) => (v === null ? 'offen' : v);
    if (f.is === null && r.wrong === r.total) { say(`✗ ${f.out} ist noch nicht angeschlossen.`); return; }
    say(r.cases
      ? `✗ ${r.wrong} von ${r.total} Fällen falsch – z. B. bei ${at}: ${f.out} ist ${lv(f.is)}, soll ${lv(f.should)}.`
      : `✗ Schaltung verhält sich anders als gefordert – z. B. bei ${at} (nach dem Verlauf davor): ${f.out} ist ${lv(f.is)}, soll ${lv(f.should)}.`);
  }

  /** Zoom und Vollbild in die Kopfzeile des Labors (neben den Titel); im Vollbild und ohne Kopfzeile ans Ende der Bausteine. */
  function placeTools(isFull = false) {
    const bar = el.parentElement?.querySelector(':scope > .lab-bar');
    const status = bar?.querySelector(':scope > .lab-status');
    if (bar && !isFull) bar.insertBefore(viewTools, status || null); else palette.append(viewTools);
    viewTools.classList.toggle('logik-viewtools-head', !!bar && !isFull);
    // Leere Leiste (Schüler, Vorgabe fest) nicht als leere Zeile stehen lassen.
    palette.style.display = isFull || [...palette.children].some((c) => c !== fullStatus) ? '' : 'none';
  }
  placeTools();

  function renderSel() {
    // Schüler, Vorgabe fest, Zeitdiagramm: Es gibt nichts zu bearbeiten – keine leere Hinweiszeile.
    selBar.style.display = !sel && fixedAll && st.timing ? 'none' : '';
    if (!sel && fixedAll) { selBar.replaceChildren(st.timing ? '' : h('span', { class: 'lab-hint', text: 'Eingang antippen = schalten' })); return; }
    if (!sel) { selBar.replaceChildren(h('span', { class: 'lab-hint', text: st.timing ? `Teil oder Draht antippen zum Bearbeiten${simVisible() ? ' · Zeitpunkt im Diagramm zeigen/antippen = Pegel in der Schaltung' : ''}` : 'Teil oder Draht antippen zum Bearbeiten · Eingang antippen = schalten' })); return; }
    if (sel.startsWith('w') && !byId(sel)) {
      const w = wires()[Number(sel.slice(1))];
      const negToggle = w && !fixedWire(w) ? h('button', { type: 'button', class: `lab-btn${w.neg ? ' lab-on' : ''}`, title: 'Negation (Kreis) am Eingang ein/aus', onclick: () => { w.neg = !w.neg; if (!w.neg) delete w.neg; changed(); render(); } }, '○ Negation') : null;
      selBar.replaceChildren(h('span', { text: `Draht${w?.neg ? ' (negiert)' : ''} ` }), negToggle || '', w && !fixedWire(w) ? h('button', { type: 'button', class: 'lab-btn', onclick: removeSel }, '✕ Löschen') : h('span', { text: '🔒' }));
      return;
    }
    const p = byId(sel);
    if (!p) { selBar.replaceChildren(); return; }
    const fixed = fixedPart(p);
    const info = LOGIK_TYPES[p.type];
    const kids = [h('strong', { text: `${info?.label || p.type} ` })];
    if (p.type === 'in' || p.type === 'out' || logikHasMemory(p) || teacher) kids.push(h('label', {}, ' Name ', field(p.label ?? '', (v) => { p.label = v.trim(); changed(); render(); }, { size: 4, disabled: fixed && p.type !== 'in' && p.type !== 'out' ? true : fixed })));
    if (p.type === 'in') {
      kids.push(h('label', { title: 'Kontaktart des Tasters: Stopp und Not-Halt liegen aus Drahtbruchsicherheit als Öffner an (unbetätigt = 1)' }, ' Kontakt ',
        h('select', { disabled: fixed, onchange: (e) => { if (e.target.value === 'NC') p.contact = 'NC'; else delete p.contact; p.on = false; changed(); render(); } },
          h('option', { value: 'NO', selected: p.contact !== 'NC' }, 'Schließer'), h('option', { value: 'NC', selected: p.contact === 'NC' }, 'Öffner'))));
    }
    if (p.type === 'in' || p.type === 'out') {
      kids.push(h('label', {}, ' Beschreibung ', field(p.desc ?? '', (v) => { if (v.trim()) p.desc = v.trim(); else delete p.desc; changed(); render(); }, { size: 14, disabled: fixed, placeholder: p.type === 'in' ? 'z. B. Taster Stopp' : 'z. B. Motor' })));
    }
    if (LOGIK_TYPES[p.type]?.timer) {
      kids.push(h('label', { title: 'Zeitwert PT in Sekunden' }, ' PT ', field(String(logikPt(p)).replace('.', ','), (v) => {
        const n = Number(String(v).replace(',', '.'));
        if (!(n >= 0 && n <= 3600)) { say('PT: Zeit in Sekunden, 0 bis 3600.'); render(); return; }
        p.pt = n;
        changed();
        render();
      }, { size: 4, disabled: fixed }), ' s'));
    }
    if (LOGIK_TYPES[p.type]?.counter) {
      kids.push(h('label', { title: 'Vorgabewert PV (ganze Zahl)' }, ' PV ', field(String(logikPv(p)), (v) => {
        const n = Number(v);
        if (!(Number.isInteger(n) && n >= 0 && n <= 9999)) { say('PV: ganze Zahl von 0 bis 9999.'); render(); return; }
        p.pv = n;
        changed();
        render();
      }, { size: 4, disabled: fixed })));
    }
    if (!['in', 'out', 'not'].includes(p.type) && !LOGIK_TYPES[p.type]?.pins) {
      kids.push(h('label', {}, ' Eingänge ', h('select', { disabled: fixed, onchange: (e) => {
        p.n = Number(e.target.value);
        st.wires = wires().filter((w) => !(w.to === p.id && (w.pin ?? 0) >= p.n));
        changed();
        render();
      } }, ...[2, 3, 4].map((n) => h('option', { value: n, selected: (p.n || 2) === n }, String(n))))));
    }
    if (teacher) kids.push(h('button', { type: 'button', class: `lab-mini${p.locked ? ' lab-on' : ''}`, title: 'Für Schüler fest', onclick: () => { p.locked = !p.locked; if (!p.locked) delete p.locked; changed(); render(); } }, p.locked ? '🔒' : '🔓'));
    if (!fixed) kids.push(h('button', { type: 'button', class: 'lab-btn', onclick: removeSel }, '✕ Löschen'));
    else kids.push(h('span', { title: 'vorgegeben', text: ' 🔒' }));
    selBar.replaceChildren(...kids);
  }
  function renderIo() {
    const rows = logikIoRows(st);
    ioTable.hidden = !rows.length;
    if (!rows.length) { ioTable.replaceChildren(); return; }
    ioTable.replaceChildren(h('table', { class: 'lab-table logik-io-table' },
      h('caption', { text: 'Zuordnungstabelle' }),
      h('thead', {}, h('tr', {}, h('th', { text: 'Betriebsmittel' }), h('th', { text: 'Beschreibung' }), h('th', { text: 'Kontakt' }))),
      h('tbody', {}, ...rows.map((r) => h('tr', { class: r.contact === 'NC' ? 'logik-io-nc' : '' },
        h('td', {}, h('strong', { text: r.name })), h('td', { text: r.desc }),
        h('td', { text: r.kind === 'out' ? 'Ausgang' : r.contact === 'NC' ? 'Öffner – betätigt = 0' : 'Schließer – betätigt = 1' }))))));
  }
  function renderTable() {
    table.hidden = !showTable;
    if (!showTable) return;
    try {
      const tt = logikTruthTable(st);
      if (!tt.ins.length || !tt.outs.length) { table.replaceChildren(h('p', { class: 'lab-hint', text: 'Für die Tabelle braucht es mindestens einen Eingang und einen Ausgang.' })); return; }
      table.replaceChildren(h('table', { class: 'lab-table lab-tt' },
        h('thead', {}, h('tr', {}, ...tt.ins.map((n) => h('th', { text: n })), ...tt.outs.map((n) => h('th', { class: 'lab-tt-out', text: n })))),
        h('tbody', {}, ...tt.rows.map((r) => h('tr', {}, ...r.map((v, i) => h('td', { class: i >= tt.ins.length ? 'lab-tt-out' : '', text: v === null ? '?' : String(v) })))))));
    } catch (err) {
      table.replaceChildren(h('p', { class: 'lab-err', text: err instanceof LabError ? err.message : String(err) }));
    }
  }
  // ---------- Zeitdiagramm: Bedienung ----------
  const sigOf = (id) => String(st.signals?.[id] ?? '').padEnd(steps(), '0').slice(0, steps());
  const ansOf = (id) => String(st.answers?.[id] ?? '').padEnd(steps(), '-').slice(0, steps());
  const setChar = (str, k, c) => str.slice(0, k) + c + str.slice(k + 1);
  const editable = (row) => (row.kind === 'in' ? canInputs() : !teacher);
  const fileIn = h('input', { type: 'file', accept: '.ods,application/vnd.oasis.opendocument.spreadsheet', hidden: true, onchange: () => { const f = fileIn.files?.[0]; fileIn.value = ''; if (f) void importOds(f); } });
  el.append(fileIn);

  /**
   * Eingänge ohne Verlauf bekommen einen mit allen Kombinationen (logikFillSignals) – sonst stünde alles auf 0 und eine
   * gebaute Schaltung ließe sich nicht testen (Feedback 2026-12-18). Erzeugte Verläufe (autoSignals) werden bei einem
   * neuen Eingang ganz neu erzeugt, damit wieder alle Kombinationen vorkommen – nur bei der Lehrkraft und bei
   * selbst eingeschaltetem Zeitdiagramm; Gezeichnetes und .ods bleiben.
   */
  /** Verlauf, den der Stand vom 18.12.2026 (vor „alle Kombinationen“) je Eingang erzeugt hat – zum Wiedererkennen. */
  function legacySignal(id, n) {
    const rnd = logikRng(`${id}:${n}`);
    const lo = Math.max(1, Math.min(n - 1, Math.round(Number(st.randMin ?? 2))));
    const hi = Math.max(lo, Math.min(n - 1, Math.round(Number(st.randMax ?? 6))));
    const count = lo + Math.floor(rnd() * (hi - lo + 1));
    const at = new Set();
    for (let guard = 0; at.size < count && guard < 200; guard++) at.add(1 + Math.floor(rnd() * (n - 1)));
    let v = rnd() < 0.5 ? 1 : 0;
    let out = '';
    for (let k = 0; k < n; k++) { if (at.has(k)) v ^= 1; out += v; }
    return out;
  }
  function fillSignals() {
    if (!st.timing) return false;
    // Gespeicherte, damals automatisch erzeugte Verläufe ohne alle Kombinationen: neu erzeugen (Gezeichnetes bleibt).
    if (st.ownTiming && !st.autoSignals && st.signals) {
      const n = steps();
      const ins = logikTimingRows(st).ins;
      if (ins.length > 1 && ins.every((r) => st.signals[r.id] === legacySignal(r.id, n)) && !logikCoversAll(st.signals, ins.map((r) => r.id), n)) {
        delete st.signals;
        delete st.answers;
      }
    }
    const regenerate = !!st.autoSignals && (teacher || !!st.ownTiming) && logikTimingRows(st).ins.some((r) => !st.signals?.[r.id]);
    const allMissing = logikTimingRows(st).ins.every((r) => !st.signals?.[r.id]);
    const next = logikFillSignals(st, { regenerate });
    if (!next) return false;
    st.signals = next;
    if (regenerate || allMissing) st.autoSignals = true;
    sim = null;
    return true;
  }
  function randomize() {
    const n = steps();
    const lo = Math.max(0, Math.min(n - 1, Math.round(Number(st.randMin ?? 2))));
    const hi = Math.max(lo, Math.min(n - 1, Math.round(Number(st.randMax ?? 6))));
    const ids = logikTimingRows(st).ins.map((r) => r.id);
    // Erst wie eingestellt (lo…hi Wechsel je Eingang), bis alle Kombinationen vorkommen; klappt das nicht, Gray-Folge.
    const cover = 2 ** ids.length <= n;
    let next = null;
    for (let t = 0; t < 300 && !next; t++) {
      const per = Object.fromEntries(ids.map((id) => [id, logikCoverSignals([id], n, Math.random, { randMin: lo, randMax: hi })[id]]));
      if (!cover || ids.length < 2 || logikCoversAll(per, ids, n)) next = per;
    }
    next ||= logikCoverSignals(ids, n, Math.random, { randMin: lo, randMax: hi });
    st.signals = next || {};
    st.autoSignals = true;
    marks = null;
    changed();
    render();
    say(`🎲 Eingänge neu${logikCoversAll(st.signals, ids, n) ? ' – alle Kombinationen kommen vor' : `: ${lo === hi ? lo : `${lo} bis ${hi}`} Wechsel je Eingang`}`);
  }
  function exportOds() {
    const res = getSim();
    const { ins, outs } = res.rows;
    const dt = logikDt(st);
    const head = [`t in s`, ...ins.map((r) => r.name), ...outs.map((r) => r.name)];
    const rows = [head];
    for (let k = 0; k < res.steps; k++) {
      const outVals = outs.map((r) => {
        if (simVisible()) return res.levels[k][r.id] ?? '';
        const c = ansOf(r.id)[k];
        return c === '-' ? '' : Number(c);
      });
      rows.push([Math.round(k * dt * 1000) / 1000, ...ins.map((r) => Number(sigOf(r.id)[k])), ...outVals]);
    }
    // Zweites Blatt „Diagramm“: das Zeitdiagramm als Bild, wie es zu sehen ist (ohne Prüf-Markierungen) – zum Herauskopieren.
    const svg = logikTimingSvg(st, { sim: res, outs: teacher ? 'sim' : simVisible() ? 'both' : 'answer' });
    const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    const make = async () => {
      let image = null;
      try {
        const png = new Uint8Array(await (await svgToPng(svg)).arrayBuffer());
        // Höchstens 15 cm breit: passt so auch gedruckt auf eine Hochformat-Seite.
        const w = vb ? Number(vb[1]) : 16, hh = vb ? Number(vb[2]) : 10, k = Math.min(1, 15 / w);
        image = { png, wCm: w * k, hCm: hh * k, sheet: 'Diagramm' };
      } catch (_) { /* dann nur die Werte */ }
      return new Blob([odsFromRows(rows, 'Zeitdiagramm', { image })], { type: 'application/vnd.oasis.opendocument.spreadsheet' });
    };
    void saveOds(make, 'Zeitdiagramm.ods');
  }
  /**
   * Speichern mit Dialog, wo der Browser ihn anbietet (Chrome, Edge). Sonst Herunterladen – Chrome legt die Datei dann
   * ohne Rückfrage in „Downloads“, im Vollbild sah man davon nichts (Feedback 2026-12-18): darum die Meldung.
   */
  async function saveOds(make, name) {
    if (window.showSaveFilePicker && window.top === window) {
      try {
        // Erst der Dialog (braucht den frischen Klick), dann die Datei bauen.
        const handle = await keepFullWhile(el, () => window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'Tabelle (.ods)', accept: { 'application/vnd.oasis.opendocument.spreadsheet': ['.ods'] } }] }));
        const w = await handle.createWritable();
        await w.write(await make());
        await w.close();
        say(`⬇ Gespeichert: ${handle.name}`);
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
        // sonst: herunterladen wie bisher
      }
    }
    const a = h('a', { href: URL.createObjectURL(await make()), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    say(`⬇ ${name} heruntergeladen (Ordner „Downloads“)`);
  }
  async function importOds(file) {
    let rows;
    try { rows = rowsFromOds(await file.arrayBuffer()); } catch (err) { say(`⚠ ${err.message}`); return; }
    const head = (rows[0] || []).map((c) => String(c).trim().toLowerCase());
    const data = rows.slice(1).filter((r) => r.some((c) => String(c).trim() !== ''));
    const ins = logikTimingRows(st).ins;
    const cols = ins.map((r) => ({ r, c: head.indexOf(r.name.toLowerCase()) })).filter((x) => x.c >= 0);
    if (!cols.length) { say(`⚠ Keine Spalte passt – erste Zeile mit den Namen der Eingänge (${ins.map((r) => r.name).join(', ')}).`); return; }
    if (!data.length) { say('⚠ Unter den Namen stehen keine Werte.'); return; }
    if (teacher) st.steps = Math.min(Math.max(data.length, 2), LOGIK_STEPS_MAX);
    const n = steps();
    st.signals = { ...(st.signals || {}) };
    delete st.autoSignals;
    for (const { r, c } of cols) {
      let out = '';
      for (let k = 0; k < n; k++) { const v = String(data[k]?.[c] ?? '').trim().toLowerCase(); out += ['1', 'true', 'wahr', 'h', 'high'].includes(v) || Number(v.replace(',', '.')) >= 0.5 ? '1' : '0'; }
      st.signals[r.id] = out;
    }
    marks = null;
    changed();
    render();
    const miss = ins.filter((r) => !cols.some((x) => x.r === r)).map((r) => r.name);
    say(`⬆ ${cols.length} Eingänge, ${n} Schritte übernommen${miss.length ? ` – ohne Spalte: ${miss.join(', ')}` : ''}`);
  }
  function doCheck() {
    const res = logikTimingCheck(st, getSim());
    marks = res.marks;
    renderTiming();
    const wrong = Object.values(res.marks).flat();
    if (!res.total) say('Nichts zu prüfen – die Schaltung hat keinen Ausgang mit eindeutigem Pegel.');
    else if (!wrong.length) say('✓ Alles richtig.');
    else {
      const miss = wrong.filter((m) => m.kind === 'missing').length;
      say(`${res.right} von ${res.total} Feldern richtig${miss ? ` · ${miss} noch leer (gelb)` : ''} · falsch: rot`);
    }
  }

  function renderTimingBars() {
    const kids = [];
    if (canInputs()) {
      kids.push(h('button', { type: 'button', class: 'lab-btn', title: 'Eingänge zufällig erzeugen', onclick: randomize }, '🎲 Zufall'),
        h('label', { class: 'lab-setting', title: 'Wechsel je Eingang im Anzeigebereich' }, 'Wechsel ',
          field(String(st.randMin ?? 2), (v) => { st.randMin = Math.max(0, Math.round(Number(v) || 0)); changed(); }, { size: 2 }), ' bis ',
          field(String(st.randMax ?? 6), (v) => { st.randMax = Math.max(0, Math.round(Number(v) || 0)); changed(); }, { size: 2 })),
        h('button', { type: 'button', class: 'lab-btn', title: 'Eingänge aus einer Tabelle (.ods) übernehmen: erste Zeile Namen, darunter 0/1 je Schritt', onclick: () => fileIn.click() }, '⬆ .ods'));
    }
    // Klassenarbeit: kein Download
    if (!exam) kids.push(h('button', { type: 'button', class: 'lab-btn', title: 'Zeitdiagramm als Tabelle (.ods) speichern – Blatt 1 die Werte, Blatt 2 das Diagramm als Bild zum Herauskopieren', onclick: exportOds }, '⬇ .ods'));
    if (!teacher) {
      // Neben „✓ Schaltung prüfen“ (Schüler bauen) heißt es „✓ Diagramm prüfen“ – sonst wären es zwei gleiche Knöpfe.
      if (st.check !== false && !exam) kids.push(h('button', { type: 'button', class: 'lab-btn', title: 'Gezeichnete Ausgänge mit der Schaltung vergleichen', onclick: doCheck }, st.goal && !fixedAll ? '✓ Diagramm prüfen' : '✓ Prüfen'));
      if (st.showSim && !exam) {
        kids.push(h('button', { type: 'button', class: `lab-btn${showSim ? ' lab-on' : ''}`, title: 'Ausgänge der Schaltung blass hinter der eigenen Zeichnung zeigen', onclick: () => { showSim = !showSim; render(); } }, '👁 Simulation'));
      }
      kids.push(h('button', { type: 'button', class: 'lab-btn', title: 'Gezeichnete Ausgänge löschen', onclick: () => {
        if (!st.answers || !Object.keys(st.answers).length) return;
        if (!confirm('Alle gezeichneten Ausgänge löschen?')) return;
        delete st.answers;
        marks = null;
        changed();
        render();
      } }, '✕ Ausgänge leeren'));
    }
    kids.push(h('span', { class: 'lab-hint', title: teacher ? 'Eingänge: obere Hälfte antippen = 1, untere = 0. Die Ausgänge rechnet die Schaltung – nur in deiner Ansicht; gespeichert werden sie nicht, Schüler zeichnen sie selbst.' : 'Obere Hälfte einer Zeile antippen = 1, untere = 0; ziehen malt weiter',
      text: teacher ? 'Eingänge zeichnen: oben = 1, unten = 0 · Ausgänge = Simulation, nur für dich' : 'Ausgänge zeichnen: oben = 1, unten = 0' }));
    diagBar.replaceChildren(...kids);
    if (!teacher) { diagOpts.replaceChildren(); return; }
    const num = (v, d) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : d; };
    diagOpts.replaceChildren(
      h('label', { class: 'lab-setting', title: 'Anzahl der Rasterschritte' }, 'Schritte ', field(String(steps()), (v) => { st.steps = Math.min(Math.max(Math.round(num(v, 16)), 2), LOGIK_STEPS_MAX); changed(); render(); }, { size: 3 })),
      h('label', { class: 'lab-setting', title: 'Dauer eines Rasterschritts (für TON, TOF, TP)' }, 'Raster ', field(String(logikDt(st)).replace('.', ','), (v) => { const n = num(v, 1); if (n > 0) st.dt = n; changed(); render(); }, { size: 3 }), ' s'),
      h('span', { class: 'lab-label', text: 'Schüler:' }),
      ...[['freeInputs', 'Eingänge selbst zeichnen', 'Schüler zeichnen die Eingänge selbst bzw. erzeugen sie mit 🎲'],
        ['showSim', 'Simulation einblenden', 'Schüler dürfen die richtigen Ausgänge blass einblenden (verrät die Lösung)'],
        ['check', '✓ Prüfen', 'Schüler vergleichen ihre Zeichnung mit der Schaltung (falsche Felder rot)', true]].map(([k, label, title, dflt]) =>
        h('label', { class: 'lab-check', title }, h('input', { type: 'checkbox', checked: dflt ? st[k] !== false : !!st[k], onchange: (e) => {
          if (dflt) { if (e.target.checked) delete st[k]; else st[k] = false; } else if (e.target.checked) st[k] = true; else delete st[k];
          changed();
        } }), ` ${label}`)),
      h('label', { class: 'lab-setting', title: 'Punkte in Klassenarbeit und Übung: Anteil der richtigen Felder oder nur ganz richtige Zeilen (Aufgabenpunkte an der Aufgabe)' }, 'Punkte ',
        h('select', { onchange: (e) => { if (e.target.value === 'rows') st.score = 'rows'; else delete st.score; changed(); } },
          h('option', { value: 'cells', selected: st.score !== 'rows' }, 'je Feld'),
          h('option', { value: 'rows', selected: st.score === 'rows' }, 'je ganz richtiger Zeile'))));
  }
  function renderTiming() {
    for (const x of [diag, diagBar, diagOpts]) x.hidden = !st.timing;
    if (!st.timing) return;
    const res = getSim();
    const edit = {};
    for (const r of logikTimingGeom(st).rows) if (editable(r)) edit[r.id] = true;
    diag.innerHTML = logikTimingSvg(st, { sim: res, outs: teacher ? 'sim' : simVisible() ? 'both' : 'answer', marks, cursor, edit });
    sizeSvg(diag);
  }

  const diagHit = (e) => {
    const svg = diag.querySelector('svg');
    if (!svg) return null;
    const [x, y] = svgPoint(svg, e);
    const g = logikTimingGeom(st);
    const k = Math.floor((x - g.x0) / g.cw);
    const row = g.rows.find((r) => y >= r.y && y < r.y + g.rowH) || null;
    return { g, k: Math.max(0, Math.min(g.steps - 1, k)), inside: k >= 0 && k < g.steps, x, y, row };
  };
  const paintAt = (hit) => {
    const { g, row } = paint;
    const v = hit.y - row.y < (g.hi + g.lo) / 2 ? '1' : '0';
    const from = paint.last ?? hit.k;
    const [a, b] = from <= hit.k ? [from, hit.k] : [hit.k, from];
    let str = row.kind === 'in' ? sigOf(row.id) : ansOf(row.id);
    for (let k = a; k <= b; k++) str = setChar(str, k, v);
    paint.last = hit.k;
    if (row.kind === 'in') { (st.signals ||= {})[row.id] = str; delete st.autoSignals; }
    else (st.answers ||= {})[row.id] = str;
    sim = row.kind === 'in' ? null : sim;
    paint.dirty = true;
    renderTiming();
  };
  diag.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const hit = diagHit(e);
    if (!hit || !hit.inside) return;
    if (hit.row && editable(hit.row)) {
      e.preventDefault();
      diag.setPointerCapture(e.pointerId);
      paint = { g: hit.g, row: hit.row, last: null, dirty: false };
      marks = null;
      paintAt(hit);
      return;
    }
    cursor = cursor === hit.k ? null : hit.k;
    render(false);
  });
  diag.addEventListener('pointermove', (e) => {
    const hit = diagHit(e);
    if (paint) { if (hit) paintAt(hit); return; }
    if (e.pointerType !== 'mouse' || !hit) return;
    const k = hit.inside ? hit.k : null;
    if (k !== cursor) { cursor = k; render(false); }
  });
  const paintEnd = () => {
    if (!paint) return;
    const dirty = paint.dirty;
    paint = null;
    if (dirty) changed();
    render(false);
  };
  diag.addEventListener('pointerup', paintEnd);
  diag.addEventListener('pointercancel', paintEnd);
  diag.addEventListener('pointerleave', (e) => { if (!paint && e.pointerType === 'mouse' && cursor !== null) { cursor = null; render(false); } });

  /** Bild in seiner natürlichen Größe (cm × PX) – vergrößert wird über den Zoom des Fensters. */
  function sizeSvg(box) {
    const svg = box.querySelector('svg');
    const vb = svg?.viewBox?.baseVal;
    if (vb) svg.style.width = `${Math.round(vb.width * PX)}px`;
  }
  function render(all = true) {
    if (st.timing && !teacher && (!st.lockAll || st.ownTiming)) fillSignals();
    if (st.timing) {
      const res = getSim();
      const lv = cursor !== null && simVisible() ? res.levels[Math.min(cursor, res.steps - 1)] : null;
      canvas.innerHTML = logikSvg(st, { selected: sel, pending, levels: lv, neutral: !lv, tight: true });
      renderTiming();
    } else {
      step();
      canvas.innerHTML = logikSvg(viewSt(), { selected: sel, pending, levels, live: true }); // live: betätigte Taster mit dickem Rand
      for (const x of [diag, diagBar, diagOpts]) x.hidden = true;
    }
    sizeSvg(canvas);
    if (all && autoFit) requestAnimationFrame(fitView);
    if (all) { renderSel(); renderTable(); renderIo(); if (st.timing) renderTimingBars(); renderGoal(); renderPlantArea(); }
  }
  /** ✓ Schaltung prüfen nur mit Soll-Schaltung; Lehrkraft sieht, ob eine gemerkt ist. */
  function renderGoal() {
    goalBtn.hidden = !st.goal;
    const set = palette.querySelector('.logik-goal-set');
    const clear = palette.querySelector('.logik-goal-clear');
    if (set) set.textContent = st.goal ? '🎯 Soll neu merken' : '🎯 Als Soll merken';
    if (clear) clear.hidden = !st.goal;
  }

  /** Antwort für Klassenarbeit und Durchlauf (views/quiz.js): Anteil richtiger Felder bzw. Zeilen. */
  function answer(blockId) {
    if (teacher) return null;
    // Gleiche Rechnung wie der Server (logikExamScore): Zeitdiagramm bzw. gebaute Schaltung gegen das Soll.
    const sc = logikExamScore(st);
    if (!sc) return null;
    return {
      moduleId: `lab:${blockId}`, moduleTitle: sc.builds ? 'Schaltung' : 'Zeitdiagramm', moduleType: 'logikLab',
      isCorrect: sc.fraction === 1, points: sc.fraction, score: sc.label,
      userAnswer: sc.userAnswer, correctAnswer: sc.correctAnswer,
      logik: {
        answers: st.answers || {}, ...(st.freeInputs ? { signals: st.signals || {} } : {}),
        // Gebaute Schaltung: Der Server rechnet mit ihr – die festen Teile kommen dort wieder aus dem Dokument.
        ...(sc.builds ? { parts: parts(), wires: wires() } : {}),
      },
    };
  }

  viewport.after(plantBox);
  syncTicker();
  render();
  return {
    answer,
    getState: () => clone(st),
    setState: (s) => { st = clone(s); plantUpgrade(st.plant); pAd.plant = st.plant; stopPlant(false); sel = null; sim = null; marks = null; mem = {}; levels = null; syncTicker(); render(); },
    destroy: () => { if (ticker) clearInterval(ticker); ticker = null; resizeObs?.disconnect(); full.destroy(); zoom.destroy(); el.replaceChildren(); },
  };
}
