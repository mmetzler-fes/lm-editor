// ==================== REGELUNGSTECHNIK-LABOR (Bedienung) ====================
//
// Links der Wirkungsplan aus Schaltsymbolen, rechts die Anlage, darunter das Zeitdiagramm. Symbol antippen =
// einfügen – ist ein Glied ausgewählt, dahinter in die Leitung (Hintereinanderschalten). Ziehen = verschieben,
// vom Ausgang (grün) zum Eingang (rot) ziehen = Leitung. ▶ lässt den Versuch laufen: Sollwert, Sprünge und alle
// Beiwerte wirken sofort. Rechnen und Zeichnen: regel-core.js.

import {
  RK_TYPES, RK_PARAM, RK_ANLAGEN, RK_SCHALTUNGEN, RK_N, rkKind, rkSwitching, rkFull, rkExample, rkSig, rkSim, rkCompile, rkInit, rkStep,
  rkAufbau, rkStreckenwerte, rkKreiswerte, rkZiele, rkChr, rkPruefeKennwerte, rkPins, rkPath, rkShape, rkPlanSvg, rkAnlageSvg, rkZeigt, rkDiagram, rkFmt, rkUnit, rkDiffUnit,
} from './regel-core.js';
import { evalExpr } from './lab-core.js';
import { h, svgPoint, field } from './labs.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const GROUPS = [['quelle', 'Quellen'], ['summe', 'Summe'], ['regler', 'Regler'], ['strecke', 'Strecke']];
const DAUER = [5, 10, 20, 60]; // Sekunden für das ganze Diagramm
const num = (v) => String(v).replace('.', ',');

export function mount(el, { state, mode, onChange, say: melde = () => {} }) {
  const msg = h('span', { class: 'lab-hint rk-msg', role: 'status' });
  /** Meldung in der Kopfzeile des Labors – im Vollbild ist die verdeckt, darum auch neben dem Knopf. */
  const say = (t) => { melde(t); msg.textContent = t; clearTimeout(say.timer); say.timer = setTimeout(() => { msg.textContent = ''; }, 5000); };
  const teacher = mode === 'teacher';
  let st = rkFull(state);
  let sel = null; // Glied-id oder 'l<Index>'
  let drag = null;
  let pending = null;
  let sim = null;
  let geom = null;
  let cursor = null;
  let live = null; // { rt, c, data, playing, acc, last }
  let ang = 0;
  let dauer = 20;
  let raf = 0;
  let chrZiel = 'fuehrung';
  let chrOs = 'aper';
  let pruef = null;
  let dead = false;

  const isFix = (g) => !teacher && !!(g.locked || g.verdeckt);
  const planFest = () => !teacher && !!st.fest;
  const byId = (id) => st.glieder.find((g) => g.id === id);
  const save = () => { const s = clone(st); delete s._edit; onChange(s); };

  const palette = h('div', { class: 'rk-palette' });
  const plan = h('div', { class: 'lab-canvas rk-plan', tabindex: '0' });
  const selBar = h('div', { class: 'rk-sel' });
  const anlage = h('div', { class: 'rk-anlage' });
  const bedien = h('div', { class: 'rk-bedien' });
  const diagram = h('div', { class: 'lab-canvas rk-diagram', title: 'Antippen oder darüberfahren: Werte zu diesem Zeitpunkt' });
  const read = h('div', { class: 'lab-readout' });
  const werte = h('div', { class: 'rk-werte' });
  const kopf = h('div', { class: 'lab-row' });
  const tools = h('div', { class: 'lab-row' });
  const fullBtn = h('button', { type: 'button', class: 'lab-btn', onclick: () => toggleFull() });
  el.classList.add('rk-root');
  // Zwei Hälften: im Blatt untereinander, im Vollbild nebeneinander
  el.append(
    h('div', { class: 'rk-half' }, h('div', { class: 'rk-kopf' }, kopf, msg, fullBtn), palette, h('div', { class: 'rk-top' }, h('div', { class: 'rk-left' }, plan, selBar), h('div', { class: 'rk-right' }, anlage, bedien))),
    h('div', { class: 'rk-half' }, tools, diagram, read, werte));

  // ---------- Vollbild (Tafel, Beamer) – wie im SPS-Labor ----------
  const isFull = () => el.classList.contains('sps-full');
  let placeholder = null; // Platz im Blatt, solange das Labor direkt an der Seite hängt
  let fullWatch = 0;
  function setFull(on) {
    // In der Vorgabe (Dialog) wird der Dialog bildschirmfüllend: Übernehmen/Abbrechen bleiben sichtbar.
    const dlg = el.closest('.lab-dialog');
    if (dlg) dlg.classList.toggle('lab-dialog-full', on);
    // Verkleinertes Blatt (Stift-Editor: transform) hielte „position: fixed“ fest – darum an die Seite hängen
    else if (on && !placeholder && el.parentNode) {
      placeholder = document.createComment('rk-full');
      el.parentNode.insertBefore(placeholder, el);
      document.body.appendChild(el);
    } else if (!on && placeholder) {
      if (placeholder.isConnected) placeholder.parentNode.insertBefore(el, placeholder); else el.remove();
      placeholder.remove();
      placeholder = null;
    }
    el.classList.toggle('sps-full', on);
    if (!on) el.classList.remove('sps-fs-touch');
    document.documentElement.classList.toggle('sps-full-open', on);
    // Blatt inzwischen geschlossen (Tab-Leiste): das Labor darf nicht über allem hängen bleiben
    clearInterval(fullWatch);
    if (on) fullWatch = setInterval(() => { if (placeholder && !placeholder.isConnected) leaveFull(); }, 500);
    renderFullBtn();
  }
  function leaveFull() {
    if (!isFull()) return;
    setFull(false);
    if (document.fullscreenElement || document.webkitFullscreenElement) { try { (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {}); } catch (_) { /* schon zu */ } }
  }
  function toggleFull() {
    if (isFull()) { leaveFull(); return; }
    setFull(true);
    // Echter Vollbildmodus, wo es geht; sonst (iPad) füllt das Labor das Fenster
    const fsEl = el.closest('.lab-overlay') || el;
    try { (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen)?.call(fsEl)?.catch?.(() => {}); } catch (_) { /* Fenster füllen reicht */ }
  }
  function renderFullBtn() {
    fullBtn.textContent = isFull() ? '✕ Vollbild' : '⛶ Vollbild';
    fullBtn.title = isFull() ? 'Vollbild beenden (Esc)' : 'Vollbild – Labor über den ganzen Bildschirm (Tafel, Beamer)';
    fullBtn.classList.toggle('lab-on', isFull());
  }
  const onFsChange = () => {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    // iPad: Safari legt im Vollbild sein ✕ oben links über die Seite – dort Platz lassen
    el.classList.toggle('sps-fs-touch', !!fs && fs === el && navigator.maxTouchPoints > 1);
    if (!fs && isFull()) setFull(false);
  };
  const onFsKey = (e) => { if (e.key === 'Escape') leaveFull(); };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  document.addEventListener('keydown', onFsKey);
  renderFullBtn();

  // ---------- Werte ----------
  const numField = (val, set, { label = '', title = '', unit = '', disabled = false, leer = false, size = 5 } = {}) => h('label', { class: 'lab-setting', title }, label ? `${label} ` : '',
    field(val === undefined || val === null ? '' : num(val), (v, input) => {
      if (leer && !v.trim()) { set(undefined); return; }
      try {
        const q = evalExpr(v)[0];
        if (!Number.isFinite(q)) throw new Error('Zahl eingeben.');
        set(Number(q.toPrecision(10)));
      } catch (err) { say(`⚠️ ${err.message}`); input.value = input.dataset.was = val === undefined || val === null ? '' : num(val); }
    }, { size, disabled, inputmode: 'text' }), unit ? ` ${unit}` : '');

  /** Etwas an der Schaltung oder den Werten hat sich geändert. */
  function changed({ bars = true } = {}) {
    st = rkFull(st);
    pruef = null;
    recompute();
    if (live) { live.c = rkCompile(st, live.c.h); live.sig = null; }
    if (bars) renderBars();
    renderPlan();
    renderView();
    save();
  }
  /** Umbau der Schaltung: ein laufender Versuch endet (seine Glieder passen nicht mehr). */
  function rebuilt() { stopLive(); cursor = null; changed(); }
  function recompute() { sim = rkSim(st); }

  // ---------- Schaltung ändern ----------
  const uid = (p) => { let n = 1; while (byId(`${p}${n}`)) n++; return `${p}${n}`; };
  const freeSig = (s) => (rkSig(st, s) ? undefined : s);
  function add(type) {
    if (planFest()) { say('🔒 Die Schaltung ist vorgegeben.'); return; }
    if (st.glieder.length >= 30) { say('Höchstens 30 Glieder.'); return; }
    const info = RK_TYPES[type];
    const g = { id: uid(info.kind[0]), type, ...(info.init ? clone(info.init) : {}) };
    // Passende Bereiche zur Anlage, z. B. Ventil 0 … 24 V, Sollwert 0 … 10 V
    const set = RK_ANLAGEN[st.anlage].set;
    if (type === 'soll') Object.assign(g, { wert: set.w, von: set.wr[0], bis: set.wr[1] });
    if (info.kind === 'regler') Object.assign(g, { ymin: set.regler.ymin, ymax: set.regler.ymax });
    const after = sel && byId(sel);
    if (after && info.kind !== 'quelle') {
      // Hintereinander: hinter das ausgewählte Glied, in die abgehenden Leitungen
      const outs = st.leitungen.filter((w) => w.from === after.id);
      const gap = rkShape(after).w + rkShape(g).w + 1;
      const dir = after.dreh ? -1 : 1;
      if (after.dreh) g.dreh = true;
      g.y = after.y;
      g.x = after.x + dir * Math.ceil(gap * 2) / 2;
      const push = rkShape(g).w * 2 + 1;
      const inWay = st.glieder.some((q) => Math.abs(q.y - g.y) < 1.2 && Math.abs(q.x - g.x) < rkShape(q).w + rkShape(g).w + 0.3);
      if (inWay && dir > 0) for (const q of st.glieder) if (q.x > after.x + 0.1) q.x += Math.ceil(push * 2) / 2;
      for (const w of outs) w.from = g.id;
      st.leitungen.push({ from: after.id, to: g.id, pin: 0 });
      if (info.kind === 'strecke' && after.sig === 'x' && !isFix(after)) { g.sig = 'x'; delete after.sig; }
    } else {
      const y = info.kind === 'quelle' && type !== 'soll' && st.glieder.length ? 1.25 : 4;
      g.x = 1.5;
      g.y = y;
      while (st.glieder.some((q) => Math.abs(q.x - g.x) < rkShape(q).w + rkShape(g).w + 0.4 && Math.abs(q.y - g.y) < 2)) { g.x += 1; if (g.x > 16) { g.x = 1.5; g.y += 2.5; } }
    }
    if (!g.sig) {
      const s = type === 'soll' ? freeSig('w') : info.kind === 'regler' ? freeSig('y') : info.kind === 'summe' ? freeSig('e') : info.kind === 'strecke' ? freeSig('x')
        : type === 'sprung' || type === 'rampe' ? (st.glieder.some((q) => rkKind(q) === 'regler' && rkSig(st, 'w')) ? freeSig('z') : undefined) : undefined;
      if (s) g.sig = s;
    }
    st.glieder.push(g);
    sel = g.id;
    rebuilt();
  }
  function removeSel() {
    if (!sel) return;
    if (planFest()) { say('🔒 Die Schaltung ist vorgegeben.'); return; }
    const g = byId(sel);
    if (!g) {
      const l = st.leitungen[Number(sel.slice(1))];
      if (l && isFix(byId(l.from)) && isFix(byId(l.to))) { say('🔒 Diese Leitung ist vorgegeben.'); return; }
      st.leitungen.splice(Number(sel.slice(1)), 1);
    } else {
      if (isFix(g)) { say('🔒 Dieses Glied ist vorgegeben.'); return; }
      // Lücke schließen: Vorgänger mit den Nachfolgern verbinden
      const prev = st.leitungen.find((w) => w.to === g.id && w.pin === 0)?.from;
      const next = st.leitungen.filter((w) => w.from === g.id && w.to !== g.id);
      st.leitungen = st.leitungen.filter((w) => w.from !== g.id && w.to !== g.id);
      if (prev && prev !== g.id) for (const w of next) if (w.to !== prev) st.leitungen.push({ ...w, from: prev });
      const before = prev && byId(prev);
      if (g.sig === 'x' && before && rkKind(before) === 'strecke' && !before.sig) before.sig = 'x';
      st.glieder = st.glieder.filter((q) => q !== g);
    }
    sel = null;
    rebuilt();
  }
  function setType(g, type) {
    const keep = { id: g.id, x: g.x, y: g.y, sig: g.sig, name: g.name, dreh: g.dreh, zeig: g.zeig, locked: g.locked };
    const t = RK_TYPES[type];
    const next = { ...(t.init ? clone(t.init) : {}) };
    for (const k of t.params) if (g[k] !== undefined) next[k] = g[k];
    Object.assign(g, next, keep, { type });
    for (const k of Object.keys(g)) if (g[k] === undefined || (!(k in keep) && k !== 'type' && !t.params.includes(k))) delete g[k];
    rebuilt();
  }

  // ---------- Treffer im Plan ----------
  const planPt = (e) => svgPoint(plan.querySelector('svg'), e);
  function hitPin(p) {
    let best = null;
    const look = (q, hit) => { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < 0.38 && (!best || d < best.d)) best = { ...hit, d, at: q }; };
    for (const g of st.glieder) {
      const pins = rkPins(g);
      look(pins.out, { g, kind: 'out' });
      pins.ins.forEach((q, pin) => { if (rkKind(g) !== 'summe' || g.vz[pin] || drag) look(q, { g, kind: 'in', pin }); });
    }
    return best;
  }
  /** Pfeil und Buchstabe hinter einem Ausgang zählen beim Ansetzen mit (nicht nur der kleine grüne Kreis). */
  const hitOut = (p) => {
    const g = st.glieder.find((q) => { const [x, y, d] = rkPins(q).out; const u = (p[0] - x) * d; return u > 0 && u < 1.3 && p[1] - y > -0.6 && p[1] - y < 0.4; });
    return g ? { g, kind: 'out', at: rkPins(g).out } : null;
  };
  /** Eingang, auf den eine Leitung bei p fällt: Glied oder Summierglied in der Nähe; freie Eingänge gehen vor. */
  function dropIn(p, not) {
    const near = (g) => Math.hypot(p[0] - g.x, p[1] - g.y);
    const g = [hitPin(p)?.g, hitGlied(p), ...st.glieder.filter((q) => rkKind(q) === 'summe' && near(q) < 0.8).sort((a, b) => near(a) - near(b))].find((q) => q && q !== not && rkKind(q) !== 'quelle');
    if (!g) return null;
    const list = rkPins(g).ins.map((q, pin) => ({ pin, d: Math.hypot(p[0] - q[0], p[1] - q[1]), free: !st.leitungen.some((w) => w.to === g.id && w.pin === pin), on: rkKind(g) !== 'summe' || !!g.vz[pin] })).sort((a, b) => a.d - b.d);
    const best = list[0].free && (list[0].on || list[0].d < 0.2) ? list[0] : list.find((q) => q.free && q.on) || list.find((q) => q.free) || list[0];
    return { g, kind: 'in', pin: best.pin };
  }
  const hitGlied = (p) => [...st.glieder].reverse().find((g) => { const s = rkShape(g); return Math.abs(p[0] - g.x) < s.w + 0.1 && Math.abs(p[1] - g.y) < s.h + 0.15; }) || null;
  function hitLine(p) {
    let best = null;
    st.leitungen.forEach((w, i) => {
      const pts = rkPath(st, byId(w.from), byId(w.to), w.pin);
      for (let k = 1; k < pts.length; k++) {
        const [a, b] = [pts[k - 1], pts[k]];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1e-9)));
        const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
        if (d < 0.25 && (!best || d < best.d)) best = { i, d };
      }
    });
    return best;
  }
  function connect(a, b) {
    const [out, inn] = a.kind === 'out' ? [a, b] : [b, a];
    if (out.kind !== 'out' || inn.kind !== 'in') { say('Eine Leitung geht von einem Ausgang (grün) zu einem Eingang (rot).'); return; }
    if (out.g.id === inn.g.id) { say('Ein Glied lässt sich nicht direkt mit sich selbst verbinden.'); return; }
    const old = st.leitungen.find((w) => w.to === inn.g.id && w.pin === inn.pin);
    if (isFix(inn.g) && ((old && isFix(byId(old.from))) || (rkKind(inn.g) === 'summe' && !inn.g.vz[inn.pin]))) { say('🔒 Dieser Eingang ist vorgegeben.'); return; }
    st.leitungen = st.leitungen.filter((w) => w !== old);
    st.leitungen.push({ from: out.g.id, to: inn.g.id, pin: inn.pin });
    if (rkKind(inn.g) === 'summe' && !inn.g.vz[inn.pin]) inn.g.vz[inn.pin] = '+';
    rebuilt();
  }
  let size = [0, 0]; // beim Ziehen bleibt der Ausschnitt gleich groß
  plan.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    plan.focus({ preventScroll: true });
    const p = planPt(e);
    const vb = plan.querySelector('svg').viewBox.baseVal;
    size = [vb.width, vb.height];
    const g = hitGlied(p);
    const pin = planFest() ? null : hitPin(p);
    // Anschluss geht vor – außer mitten im (kleinen) Summierglied
    if (pin && !(g && Math.hypot(p[0] - g.x, p[1] - g.y) < 0.2)) {
      e.preventDefault();
      plan.setPointerCapture(e.pointerId);
      drag = { kind: 'line', pin };
      return;
    }
    if (g) {
      e.preventDefault();
      plan.setPointerCapture(e.pointerId);
      sel = g.id;
      drag = { kind: 'glied', g, off: [p[0] - g.x, p[1] - g.y], moved: false };
      renderPlan();
      return;
    }
    const l = hitLine(p);
    const o = l || planFest() ? null : hitOut(p);
    if (o) {
      e.preventDefault();
      plan.setPointerCapture(e.pointerId);
      drag = { kind: 'line', pin: o };
      return;
    }
    sel = l ? `l${l.i}` : null;
    renderPlan();
    renderSel();
  });
  plan.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = planPt(e);
    if (drag.kind === 'line') { pending = [drag.pin.at, p]; renderPlan(); return; }
    if (planFest()) return;
    const x = Math.max(1.5, Math.round((p[0] - drag.off[0]) * 2) / 2);
    const y = Math.max(1, Math.round((p[1] - drag.off[1]) * 4) / 4);
    if (x !== drag.g.x || y !== drag.g.y) { drag.g.x = x; drag.g.y = y; drag.moved = true; renderPlan(); }
  });
  const endDrag = (e) => {
    if (!drag) return;
    const d = drag;
    if (d.kind === 'line' && e.type === 'pointerup') {
      const p = planPt(e);
      let t;
      if (d.pin.kind === 'out') t = dropIn(p, d.pin.g);
      else { const q = hitPin(p); const g = q?.kind === 'out' ? q.g : hitGlied(p) || hitOut(p)?.g; t = g && { g, kind: 'out' }; }
      drag = null;
      pending = null;
      if (t && t.g !== d.pin.g) { connect(d.pin, t); return; }
      sel = d.pin.g.id;
      if (Math.hypot(p[0] - d.pin.at[0], p[1] - d.pin.at[1]) > 0.8) say('Die Leitung endet im Leeren – auf ein Glied oder einen roten Eingang ziehen.');
    }
    drag = null;
    pending = null;
    size = [0, 0];
    if (d.moved) save();
    renderPlan();
    renderSel();
  };
  plan.addEventListener('pointerup', endDrag);
  plan.addEventListener('pointercancel', endDrag);
  plan.addEventListener('keydown', (e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeSel(); } });

  // ---------- Leiste über dem Plan ----------
  const select = (value, options, onPick, attrs = {}) => h('select', { ...attrs, onchange: (e) => onPick(e.target.value) }, ...options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
  function load(anl, art) {
    if (st.glieder.length && !confirm('Die jetzige Schaltung durch das Beispiel ersetzen?')) { renderBars(); return; }
    const keep = { fest: st.fest, ziele: st.ziele, ohneChr: st.ohneChr, erstStart: st.erstStart };
    stopLive();
    st = rkFull({ ...rkExample(anl, art), ...clone(keep) });
    // Vorgegebene Glieder kann auch ein Beispiel nicht ersetzen – sie kommen beim nächsten Öffnen aus der Vorgabe.
    sel = null;
    cursor = null;
    changed();
  }
  function renderBars() {
    const locked = planFest() || (!teacher && st.glieder.some(isFix));
    kopf.replaceChildren(...[
      locked ? h('span', { class: 'lab-label', text: `Anlage: ${RK_ANLAGEN[st.anlage].label}` }) : h('label', { class: 'lab-setting' }, 'Anlage ', select(st.anlage, Object.entries(RK_ANLAGEN).map(([k, a]) => [k, a.label]), (v) => load(v, 'kreis'))),
      locked ? null : h('label', { class: 'lab-setting' }, 'Schaltung ', select('', [['', 'aufbauen …'], ...Object.entries(RK_SCHALTUNGEN)], (v) => v && load(st.anlage, v), { title: 'Fertige Schaltung zur gewählten Anlage laden' })),
      teacher ? h('span', { class: 'lab-setting' }, 'Einheiten x ', field(st.xu ?? '', (v) => { st.xu = v.trim(); changed(); }, { size: 4 }), ' y ', field(st.yu ?? '', (v) => { st.yu = v.trim(); changed(); }, { size: 3 }), ' t ', field(st.tu ?? '', (v) => { st.tu = v.trim(); changed(); }, { size: 3 })) : null,
      teacher ? h('label', { class: 'lab-check', title: 'Schüler können nur Werte ändern (Glieder ohne 🔒), nichts umbauen' }, h('input', { type: 'checkbox', checked: !!st.fest, onchange: (e) => { if (e.target.checked) st.fest = true; else delete st.fest; changed(); } }), ' Schaltung fest') : null,
      teacher ? h('label', { class: 'lab-check', title: 'Das Diagramm bleibt leer, bis der Versuch mit ▶ läuft – im Druck zum Skizzieren' }, h('input', { type: 'checkbox', checked: !!st.erstStart, onchange: (e) => { if (e.target.checked) st.erstStart = true; else delete st.erstStart; changed(); } }), ' Kurve erst nach ▶') : null,
      teacher ? h('label', { class: 'lab-check', title: 'Schüler rechnen die Einstellregeln selbst (Tabellenbuch)' }, h('input', { type: 'checkbox', checked: !!st.ohneChr, onchange: (e) => { if (e.target.checked) st.ohneChr = true; else delete st.ohneChr; changed(); } }), ' ohne CHR-Rechner') : null,
    ].filter(Boolean));
    palette.hidden = planFest();
    renderSel();
    renderBedien();
    renderTools();
  }
  palette.append(...GROUPS.map(([kind, label]) => h('span', { class: 'rk-pal-group' }, h('span', { class: 'lab-label', text: label }),
    ...Object.entries(RK_TYPES).filter(([, t]) => t.kind === kind).map(([type, t]) => h('button', { type: 'button', class: 'lab-btn lab-gate', title: `${t.name} einfügen – hinter das ausgewählte Glied`, onclick: () => add(type) }, type === 'summe' ? '⊗' : t.label)))));

  // ---------- ausgewähltes Glied ----------
  /** Auswahl „von …“: woher kommt das Signal an diesem Eingang? Gleichwertig zum Ziehen der Leitung. */
  function inputSel(g, pin) {
    const l = st.leitungen.find((w) => w.to === g.id && w.pin === pin);
    const fixed = planFest() || (isFix(g) && ((l && isFix(byId(l.from))) || (rkKind(g) === 'summe' && !g.vz[pin])));
    const label = (q) => `${q.sig ? `${q.sig} – ` : ''}${q.name || (rkKind(q) === 'strecke' ? `${RK_TYPES[q.type].label}-Glied` : RK_TYPES[q.type].name)}`;
    return select(l?.from || '', [['', '– offen –'], ...st.glieder.filter((q) => q !== g).map((q) => [q.id, label(q)])], (v) => {
      if (v) connect({ kind: 'out', g: byId(v) }, { kind: 'in', g, pin });
      else { st.leitungen = st.leitungen.filter((w) => w !== l); rebuilt(); }
    }, { disabled: fixed, class: 'rk-von', title: 'Von welchem Glied kommt das Signal an diesem Eingang?' });
  }
  function renderSel() {
    const g = sel && byId(sel);
    if (!g) {
      const l = sel && st.leitungen[Number(sel.slice(1))];
      if (l) { selBar.replaceChildren(h('div', { class: 'lab-row' }, h('strong', { text: 'Leitung' }), planFest() || (isFix(byId(l.from)) && isFix(byId(l.to))) ? null : h('button', { type: 'button', class: 'lab-btn', onclick: removeSel }, '✕ Löschen'))); return; }
      sel = null;
      selBar.replaceChildren(h('p', { class: 'lab-hint', text: planFest() ? 'Symbol antippen: Werte ansehen und ändern.' : 'Symbol antippen = auswählen und Werte ändern · oben ein Symbol wählen = dahinter einfügen · Leitung: vom Ausgang (grün) auf das nächste Glied ziehen oder beim Glied unter „von“ auswählen · Entf = löschen' }));
      return;
    }
    const fix = isFix(g);
    const kind = rkKind(g);
    const info = RK_TYPES[g.type];
    if (g.verdeckt && !teacher) { selBar.replaceChildren(h('p', { class: 'lab-hint', text: '🔒 Unbekanntes Glied: Bestimme seine Kennwerte aus der Sprungantwort.' })); return; }
    const unit = (k) => (['T', 'TI', 'Ti', 'Td', 't0'].includes(k) ? st.tu : ['ymin', 'ymax'].includes(k) ? st.yu : ['xsd', 'xein', 'xaus'].includes(k) ? rkDiffUnit(st.xu) : '');
    const same = Object.entries(RK_TYPES).filter(([, t]) => t.kind === kind);
    const row1 = [
      same.length > 1 ? select(g.type, same.map(([k, t]) => [k, t.name]), (v) => setType(g, v), { disabled: fix || (planFest() && kind !== 'regler') }) : h('strong', { text: info.name }),
      ...info.params.map((k) => numField(g[k], (v) => { if (v === undefined) delete g[k]; else g[k] = v; changed(); }, {
        label: g.type === 'Tt' && k === 'T' ? 'T_t' : RK_PARAM[k][0], title: RK_PARAM[k][1], unit: unit(k), disabled: fix, leer: ['x0', 'lo', 'hi'].includes(k), size: 4,
      })),
    ];
    if (kind === 'summe') {
      row1.push(...['links', 'unten', 'oben'].map((where, i) => h('span', { class: 'lab-setting rk-ein' }, `${where} `, select(g.vz[i], [['+', '+'], ['-', '−'], ['', 'aus']], (v) => {
        g.vz[i] = v;
        if (!v) st.leitungen = st.leitungen.filter((w) => !(w.to === g.id && w.pin === i));
        rebuilt();
      }, { disabled: fix || planFest(), title: 'Vorzeichen dieses Eingangs' }), ...(g.vz[i] ? [' von ', inputSel(g, i)] : []))));
    } else if (kind !== 'quelle') row1.splice(1, 0, h('span', { class: 'lab-setting rk-ein' }, 'Eingang von ', inputSel(g, 0)));
    const w = rkSig(st, 'w');
    if (!hiddenCurve() && g.type === 'R2P' && w?.type === 'soll') row1.push(h('span', { class: 'lab-other', text: `x_o = ${rkUnit(w.wert + g.xsd / 2, st.xu)}, x_u = ${rkUnit(w.wert - g.xsd / 2, st.xu)}` }));
    if (!hiddenCurve() && g.type === 'R3P' && w?.type === 'soll') row1.push(h('span', { class: 'lab-other', text: `Schaltpunkte ${[-g.xein, -g.xaus, g.xaus, g.xein].map((q) => rkFmt(w.wert + q)).join(' · ')} ${st.xu}` }));
    const row2 = [
      h('label', { class: 'lab-setting', title: 'Name des Ausgangssignals. w, e, y, z und x kennt das Labor: Anlage, Diagramm und Auswertung richten sich danach.' }, 'Ausgang heißt ',
        select(g.sig || '', [['', '–'], ...['w', 'e', 'y', 'z', 'x', 'r'].filter((s) => !st.glieder.some((q) => q !== g && q.sig === s && isFix(q))).map((s) => [s, s])], (v) => {
          for (const q of st.glieder) if (v && q.sig === v) delete q.sig;
          if (v) g.sig = v; else delete g.sig;
          changed();
        }, { disabled: fix || planFest() })),
      h('label', { class: 'lab-setting' }, 'Name ', field(g.name ?? '', (v) => { if (v.trim()) g.name = v.trim().slice(0, 30); else delete g.name; changed(); }, { size: 12, disabled: fix || planFest(), placeholder: info.label })),
      h('label', { class: 'lab-check', title: 'Ausgangssignal dieses Glieds im Diagramm zeigen' }, h('input', { type: 'checkbox', checked: rkZeigt(st, g), onchange: (e) => { g.zeig = e.target.checked; changed(); } }), ' 👁 im Diagramm'),
      planFest() || fix ? null : h('button', { type: 'button', class: 'lab-btn', title: 'Eingang rechts, Ausgang links (z. B. Messeinrichtung in der Rückführung)', onclick: () => { g.dreh = !g.dreh; if (!g.dreh) delete g.dreh; changed(); } }, '⇄ Umdrehen'),
      teacher ? h('button', { type: 'button', class: `lab-mini${g.locked ? ' lab-on' : ''}`, title: g.locked ? 'Für Schüler fest – zum Freigeben klicken' : 'Für Schüler festlegen', onclick: () => { g.locked = !g.locked; if (!g.locked) delete g.locked; changed(); } }, g.locked ? '🔒' : '🔓') : fix ? h('span', { title: 'vorgegeben', text: '🔒' }) : null,
      teacher && kind === 'strecke' ? h('label', { class: 'lab-check', title: 'Schüler sehen nur „?“ und bestimmen die Kennwerte selbst' }, h('input', { type: 'checkbox', checked: !!g.verdeckt, onchange: (e) => { if (e.target.checked) g.verdeckt = true; else delete g.verdeckt; changed(); } }), ' unbekannt') : null,
      planFest() || fix ? null : h('button', { type: 'button', class: 'lab-btn', onclick: removeSel }, '✕ Löschen'),
    ];
    selBar.replaceChildren(h('div', { class: 'lab-row' }, ...row1), h('div', { class: 'lab-row' }, ...row2), ...chrBox(g, fix));
  }

  /** Einstellregeln nach CHR am Regler: rechnet mit den Kennwerten, die die Schüler selbst bestimmt haben. */
  function chrBox(g, fix) {
    if (!rkChr(g.type.slice(1), { K: 1, Te: 1, Tb: 1 }) || (st.ohneChr && !teacher) || fix) return [];
    const m = (st.mein ||= {});
    const k = rkStreckenwerte(st);
    const res = rkChr(g.type.slice(1), { ziel: chrZiel, os: chrOs, ...m });
    const set = (key) => (v) => { if (v === undefined) delete m[key]; else m[key] = v; save(); renderSel(); };
    return [h('details', { class: 'rk-chr', open: chrBox.open, ontoggle: (e) => { chrBox.open = e.target.open; } },
      h('summary', { text: 'Einstellregeln nach Chien, Hrones und Reswick (CHR)' }),
      h('div', { class: 'lab-row' },
        numField(m.K, set('K'), { label: 'K_PS', leer: true, size: 4 }), numField(m.Te, set('Te'), { label: 'T_e', title: 'Verzugszeit – mit Totzeit: Ersatztotzeit T_tE = T_t + T_e', unit: st.tu, leer: true, size: 4 }), numField(m.Tb, set('Tb'), { label: 'T_b', unit: st.tu, leer: true, size: 4 }),
        k?.Tb && k.Te + k.Tt > 0 && !(k.verdeckt && !teacher) ? h('button', { type: 'button', class: 'lab-btn', title: 'Kennwerte aus den Streckengliedern ausrechnen lassen', onclick: () => { st.mein = { K: Number(k.K.toPrecision(3)), Te: Number((k.Te + k.Tt).toPrecision(3)), Tb: Number(k.Tb.toPrecision(3)) }; save(); renderSel(); } }, 'aus der Strecke') : null),
      h('div', { class: 'lab-row' },
        select(chrZiel, [['fuehrung', 'gutes Führungsverhalten'], ['stoerung', 'gutes Störverhalten']], (v) => { chrZiel = v; renderSel(); }),
        select(chrOs, [['aper', 'aperiodisch (0 %)'], ['os20', '20 % Überschwingen']], (v) => { chrOs = v; renderSel(); })),
      res ? h('div', { class: 'lab-row' },
        h('span', { text: `K_PR = ${rkFmt(res.KPR)}${res.Ti ? `, T_i = ${rkUnit(res.Ti, st.tu)}` : ''}${res.Td ? `, T_d = ${rkUnit(res.Td, st.tu)}` : ''}` }),
        h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: () => { for (const [key, v] of Object.entries(res)) g[key] = Number(v.toPrecision(3)); changed(); } }, 'In den Regler übernehmen'))
        : h('p', { class: 'lab-hint', text: k && !k.Tb ? 'CHR gilt für Strecken mit Ausgleich und Verzögerung (PTn).' : 'K_PS, T_e und T_b aus der Sprungantwort der Strecke eintragen.' }))];
  }

  // ---------- Bedienfeld unter der Anlage ----------
  function renderBedien() {
    const rows = [];
    const run = h('div', { class: 'lab-row rk-run' },
      h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: toggleLive }, live?.playing ? '⏸ Pause' : live && live.data.t.length <= RK_N ? '▶ Weiter' : '▶ Start'),
      live ? h('button', { type: 'button', class: 'lab-btn', title: 'Versuch beenden und zurück auf Anfang', onclick: () => { stopLive(); save(); renderBedien(); renderPlan(); renderView(); } }, '⏹ Zurück') : null,
      h('label', { class: 'lab-setting', title: 'So lange dauert das ganze Diagramm' }, select(String(dauer), DAUER.map((s) => [String(s), `${s} s`]), (v) => { dauer = Number(v); })));
    rows.push(run);
    for (const g of st.glieder) {
      if (rkKind(g) !== 'quelle') continue;
      const name = g.sig || g.name || RK_TYPES[g.type].label;
      if (g.type === 'soll') {
        const lo = Math.min(g.von, g.bis);
        const hi = Math.max(g.von, g.bis);
        const out = h('output', { text: rkUnit(g.wert, g.sig === 'y' ? st.yu : st.xu) });
        rows.push(h('label', { class: 'lab-row rk-soll' }, h('strong', { text: name }), h('input', {
          type: 'range', class: 'lab-slider-wide', min: String(lo), max: String(hi), step: String((hi - lo) / 200 || 1), value: String(g.wert), disabled: isFix(g),
          oninput: (e) => { g.wert = Number(Number(e.target.value).toPrecision(6)); out.textContent = rkUnit(g.wert, st.xu); quick(); },
          onchange: () => changed({ bars: !live }),
        }), out));
      } else if (g.type === 'sprung' && live) {
        const on = live.rt.src[g.id] ?? live.rt.t >= g.t0;
        const label = g.sig === 'z' ? RK_ANLAGEN[st.anlage].z : g.name || 'Sprung';
        rows.push(h('div', { class: 'lab-row' }, h('button', { type: 'button', class: `lab-btn${on ? ' rk-on' : ''}`, title: 'Sprung jetzt ein- oder ausschalten', onclick: () => { live.rt.src[g.id] = !on; live.sig = null; renderBedien(); } }, `⚡ ${name}: ${label} – ${on ? 'ein' : 'aus'}`)));
      }
    }
    bedien.replaceChildren(...rows);
  }
  /** Während am Schieber gezogen wird: nur rechnen und zeichnen, nicht speichern. */
  function quick() {
    if (live) live.c = rkCompile(rkFull(st), live.c.h);
    else { recompute(); renderView(); }
    renderPlan();
  }

  // ---------- Versuch laufen lassen ----------
  function toggleLive() {
    if (live?.playing) { live.playing = false; renderBedien(); return; }
    if (!live || live.data.t.length > RK_N) {
      if (!st.glieder.length) { say('Erst eine Schaltung aufbauen.'); return; }
      const full = rkFull(st);
      live = { rt: rkInit(), c: rkCompile(full, full.tEnd / RK_N), data: { t: [], o: Object.fromEntries(full.glieder.map((g) => [g.id, []])) }, acc: 0 };
      cursor = null;
      ang = 0;
    }
    live.playing = true;
    live.last = performance.now();
    renderBedien();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }
  function stopLive() {
    cancelAnimationFrame(raf);
    if (live && st.erstStart && !teacher && live.data.t.length > RK_N / 4) st.gelaufen = true; // Kurve ist jetzt bekannt
    live = null;
  }
  let painted = 0;
  function tick(now) {
    if (!live?.playing || dead) return;
    if (!el.isConnected) { stopLive(); return; }
    const dt = Math.min(0.25, (now - live.last) / 1000);
    live.last = now;
    live.acc += (dt * RK_N) / dauer;
    const { rt, data } = live;
    const sprungAn = () => st.glieder.filter((g) => g.type === 'sprung').map((g) => (live.rt.src[g.id] ?? live.rt.t >= g.t0 ? 1 : 0)).join('');
    try {
      while (live.acc >= 1 && data.t.length <= RK_N) {
        live.acc -= 1;
        rkStep(live.c, rt);
        if (rt.v.some((q) => !Number.isFinite(q) || Math.abs(q) > 1e12)) throw new Error('Der Kreis ist instabil – die Werte wachsen über alle Grenzen.');
        data.t.push(rt.t);
        live.c.g.forEach((g, i) => data.o[g.id]?.push(rt.v[i]));
      }
    } catch (err) { say(`⚠️ ${err.message}`); live.playing = false; }
    const a = RK_ANLAGEN[st.anlage];
    const x = rkSig(st, 'x');
    if (x && data.t.length) ang += (dt * (data.o[x.id].at(-1) || 0)) / a.xr[1];
    if (data.t.length > RK_N) live.playing = false;
    if (now - painted > 45 || !live.playing) { painted = now; renderView(); renderPlan(); }
    const sig = sprungAn();
    if (sig !== live.sig || !live.playing) { live.sig = sig; renderBedien(); }
    if (live.playing) raf = requestAnimationFrame(tick);
  }

  // ---------- Zeichnen ----------
  /** Werte aller Glieder zum gezeigten Zeitpunkt (laufend: jetzt; sonst an der Messlinie). */
  function nowValues() {
    const d = live ? live.data : sim;
    if (!d?.t.length) return null;
    const k = cursor !== null ? Math.min(d.t.length - 1, Math.max(0, Math.round(cursor / d.h || cursor / (st.tEnd / RK_N)))) : live ? d.t.length - 1 : null;
    if (k === null) return null;
    return { t: d.t[k], o: Object.fromEntries(Object.entries(d.o).map(([id, a]) => [id, a[k]])) };
  }
  const hiddenCurve = () => !!st.erstStart && !st.gelaufen && !live && !teacher;
  function renderPlan() {
    const now = hiddenCurve() ? null : nowValues();
    plan.innerHTML = rkPlanSvg(st, { sel, pending, edit: !planFest(), now: now?.o, minW: drag ? size[0] : 14, minH: drag ? size[1] : 0 });
  }
  function renderView() {
    const now = hiddenCurve() ? null : nowValues();
    const sv = (s) => { const g = rkSig(st, s); return now && g ? now.o[g.id] : undefined; };
    const wg = rkSig(st, 'w');
    anlage.innerHTML = rkAnlageSvg(st, { x: sv('x'), y: sv('y'), z: sv('z'), w: sv('w') ?? (wg?.type === 'soll' ? wg.wert : undefined), ang });
    anlage.parentElement.classList.toggle('rk-ohne', st.anlage === 'keine');
    if (!st.glieder.length) { diagram.replaceChildren(); werte.replaceChildren(); read.textContent = ''; return; }
    const out = rkDiagram(st, { data: sim, live: live ? live.data : null, cursor, leer: hiddenCurve() });
    geom = out.geom;
    diagram.innerHTML = out.svg;
    read.classList.toggle('lab-err', !!sim.err);
    if (sim.err) read.textContent = `⚠️ ${sim.err}`;
    else if (hiddenCurve()) read.textContent = 'Überlege zuerst, wie die Kurve verläuft – dann ▶ Start.';
    else if (now && cursor !== null) {
      read.replaceChildren(h('strong', { text: `t = ${rkUnit(now.t, st.tu)}: ` }), ...st.glieder.filter((g) => g.sig).map((g) => h('span', { class: 'lab-read', text: `${g.sig} = ${rkUnit(now.o[g.id], g.sig === 'y' ? st.yu : g.sig === 'e' ? rkDiffUnit(st.xu) : ['x', 'w'].includes(g.sig) ? st.xu : '')}` })));
    } else read.textContent = live ? '' : 'Diagramm antippen: Werte zu diesem Zeitpunkt, auch im Wirkungsplan und an der Anlage.';
    if (!live?.playing || werte.childElementCount) renderWerte();
  }

  // ---------- Diagramm: Messlinie und Wendetangente ----------
  let grab = null;
  const diaPt = (e) => svgPoint(diagram.querySelector('svg'), e);
  diagram.addEventListener('pointerdown', (e) => {
    if (!geom || hiddenCurve()) return;
    const [px, py] = diaPt(e);
    diagram.setPointerCapture(e.pointerId);
    grab = 'cursor';
    if (st.hilfe === 'tangente' && st.tan && geom.xEnd !== null) {
      const da = Math.hypot(px - geom.tx(st.tan.a), py - geom.ay(geom.xs));
      const db = Math.hypot(px - geom.tx(st.tan.b), py - geom.ay(geom.xEnd));
      if (Math.min(da, db) < 0.7) grab = da < db ? 'a' : 'b';
    }
    moveDia(e);
  });
  const moveDia = (e) => {
    if (!geom || hiddenCurve() || (!grab && (e.pointerType === 'touch' || live?.playing))) return;
    const [px] = diaPt(e);
    const t = geom.tOf(px);
    if (grab === 'a' || grab === 'b') {
      st.tan[grab] = Number(Math.max(0, Math.min(st.tEnd, t)).toPrecision(4));
      if (st.tan.b <= st.tan.a) st.tan[grab] = grab === 'a' ? st.tan.b * 0.99 : st.tan.a * 1.01 + 1e-6;
      pruef = null;
    } else cursor = t >= 0 && t <= st.tEnd ? t : null;
    renderView();
    renderPlan();
  };
  diagram.addEventListener('pointermove', moveDia);
  const endDia = () => { if (grab === 'a' || grab === 'b') save(); grab = null; };
  diagram.addEventListener('pointerup', endDia);
  diagram.addEventListener('pointercancel', endDia);
  diagram.addEventListener('pointerleave', (e) => { if (!grab && e.pointerType === 'mouse' && cursor !== null) { cursor = null; renderView(); renderPlan(); } });

  function renderTools() {
    const auf = rkAufbau(st);
    const pins = st.pins || [];
    tools.replaceChildren(...[
      numField(st.tEnd, (v) => { if (!(v > 0)) { say('Die Dauer muss größer als 0 sein.'); return; } st.tEnd = v; rebuilt(); }, { label: 'Dauer', title: 'Länge der Zeitachse', unit: st.tu, size: 4 }),
      h('button', { type: 'button', class: 'lab-btn', title: 'Diese Kurve gestrichelt stehen lassen, dann etwas ändern und vergleichen (höchstens 3)', onclick: () => {
        const r = st.glieder.find((g) => rkKind(g) === 'regler');
        const label = r ? `${RK_TYPES[r.type].label}${r.KPR !== undefined && RK_TYPES[r.type].params.includes('KPR') ? ` K=${rkFmt(r.KPR)}` : r.type === 'R2P' ? ` xSD=${rkFmt(r.xsd)}` : ''}` : `Kurve ${pins.length + 1}`;
        st.pins = [...pins, { label, glieder: clone(st.glieder), leitungen: clone(st.leitungen) }].slice(-3);
        changed();
      } }, '📌 Kurve merken'),
      pins.length ? h('button', { type: 'button', class: 'lab-btn', onclick: () => { delete st.pins; changed(); } }, '✕ Vergleich löschen') : null,
      auf === 'strecke' && rkStreckenwerte(st) && !rkStreckenwerte(st).ints ? h('label', { class: 'lab-setting' }, 'Hilfslinien ', select(st.hilfe || '', [['', 'keine'], ['tangente', 'Wendetangente'], ['t63', '63 %']], (v) => {
        if (v) st.hilfe = v; else delete st.hilfe;
        if (v === 'tangente' && !st.tan) st.tan = { a: st.tEnd * 0.15, b: st.tEnd * 0.5 };
        changed();
      })) : null,
      st.hilfe === 'tangente' && auf === 'strecke' ? h('span', { class: 'lab-hint', text: 'Griffe ziehen, bis die Gerade im Wendepunkt anliegt.' }) : null,
    ].filter(Boolean));
  }

  // ---------- Kennwerte und Ziele ----------
  const item = (name, val, title = '') => h('span', { class: 'rk-wert', title }, h('b', { text: name }), ` ${val}`);
  function renderWerte() {
    if (hiddenCurve() || (live && live.data.t.length <= RK_N)) { werte.replaceChildren(); return; }
    if (live && Object.keys(live.rt.src).length) { werte.replaceChildren(h('p', { class: 'lab-hint', text: 'Störung von Hand geschaltet – Kennwerte zum eingestellten Versuch: ⏹ Zurück.' })); return; }
    const auf = rkAufbau(st);
    const kids = [];
    if (auf === 'strecke') kids.push(...streckenWerte());
    const k = auf === 'kreis' && !sim.err ? rkKreiswerte(st, sim) : null;
    if (k?.schaltend) {
      kids.push(h('div', { class: 'lab-row' },
        k.tan !== undefined ? item('t_an', rkUnit(k.tan, st.tu), 'Anlaufzeit bis zum ersten Ausschalten') : null,
        ...(k.TZ ? [item('t_ein', rkUnit(k.tein, st.tu)), item('t_aus', rkUnit(k.taus, st.tu)), item('T_Z', rkUnit(k.TZ, st.tu), 'Schaltzyklusdauer t_ein + t_aus'), item('f_Z', rkUnit(k.fZ, st.tu ? `1/${st.tu}` : ''), 'Schalthäufigkeit 1/T_Z'), item('x schwankt', `${rkFmt(k.xmin)} … ${rkUnit(k.xmax, st.xu)}`)] : [h('span', { class: 'lab-hint', text: 'Kein vollständiger Schaltzyklus im Diagramm – Dauer verlängern oder Störgröße einschalten.' })])));
    } else if (k) {
      const z = k.zustand;
      kids.push(h('div', { class: 'lab-row' },
        z === 'schwingt' ? h('span', { class: 'lab-err', text: 'Der Kreis schwingt, ohne abzuklingen.' }) : z === 'unterwegs' ? h('span', { class: 'lab-hint', text: 'Noch nicht eingeschwungen – Dauer verlängern oder Regler anders einstellen.' }) : null,
        ...(z === 'ruhig' ? [item('bleibende Regeldifferenz', rkUnit(k.einf, rkDiffUnit(st.xu))), k.os !== undefined ? item('Überschwingen', `${rkFmt(k.os)} %`) : null, k.tan !== undefined ? item('T_an', rkUnit(k.tan, st.tu), 'Anregelzeit: erstmals im Band ±5 % um den Endwert') : null, k.taus !== undefined ? item('T_aus', rkUnit(k.taus, st.tu), 'Ausregelzeit: bleibt im Band ±5 % um den Endwert') : null] : []),
        k.z ? item('nach der Störung', `Abweichung ${rkUnit(k.z.dx, rkDiffUnit(st.xu))}${k.z.einf !== undefined ? `, bleibend ${rkUnit(k.z.einf, rkDiffUnit(st.xu))}` : ''}`) : null));
    }
    // Ziele der Lehrkraft
    const ziele = rkZiele(st, k);
    if (ziele.length) kids.push(h('ul', { class: 'rk-ziele' }, ...ziele.map((q) => h('li', { class: q.ok ? 'rk-ok' : '' }, `${q.ok ? '✅' : '⬜'} ${q.text}`))));
    if (teacher && (auf === 'kreis' || ziele.length)) {
      const set = (key) => (v) => { st.ziele ||= {}; if (v === undefined) delete st.ziele[key]; else st.ziele[key] = Math.abs(v); if (!Object.keys(st.ziele).length) delete st.ziele; changed(); };
      const val = (key) => st.ziele?.[key];
      kids.push(h('div', { class: 'lab-row lab-settings' }, h('span', { class: 'lab-label', text: 'Ziele für Schüler (höchstens, leer = keins):' }),
        numField(val('einf'), set('einf'), { label: 'bleibende Regeldifferenz', unit: rkDiffUnit(st.xu), leer: true, size: 3 }), numField(val('os'), set('os'), { label: 'Überschwingen', unit: '%', leer: true, size: 3 }),
        numField(val('taus'), set('taus'), { label: 'Ausregelzeit', unit: st.tu, leer: true, size: 3 }), numField(val('zeinf'), set('zeinf'), { label: 'nach der Störung', unit: rkDiffUnit(st.xu), leer: true, size: 3 })));
    }
    werte.replaceChildren(...kids);
  }
  /** Sprungantwort der Strecke: eigene Kennwerte eintragen und prüfen; bei bekannter Strecke aufklappbar die Lösung. */
  function streckenWerte() {
    const k = rkStreckenwerte(st);
    if (!k) return [];
    const m = (st.mein ||= {});
    const mark = (key) => (pruef ? h('span', { class: pruef[key] ? 'rk-ok' : 'lab-err', text: pruef[key] ? '✓' : pruef[key] === null ? '…' : '✗' }) : null);
    const set = (key) => (v) => { if (v === undefined) delete m[key]; else m[key] = v; pruef = null; save(); renderWerte(); };
    const out = [h('div', { class: 'lab-row' }, h('strong', { text: 'Meine Kennwerte:' }),
      numField(m.K, set('K'), { label: k.ints ? 'K_IS' : 'K_PS', title: k.ints ? 'Δx / (Δy · Δt)' : 'Δx / Δy', leer: true }), mark('K'),
      ...(k.Tb ? [numField(m.Te, set('Te'), { label: 'T_e', title: 'Verzugszeit ab dem Sprung (mit Totzeit: T_tE = T_t + T_e; PT1 ohne Totzeit: 0)', unit: st.tu, leer: true }), mark('Te'), numField(m.Tb, set('Tb'), { label: 'T_b', title: 'Ausgleichszeit (bei PT1: T_1)', unit: st.tu, leer: true }), mark('Tb')] : []),
      st.hilfe === 'tangente' && st.tan && k.Tb ? h('button', { type: 'button', class: 'lab-btn', title: 'T_e und T_b aus der Lage der Wendetangente', onclick: () => { const t0 = geom?.t0 || 0; m.Te = Number(Math.max(0, st.tan.a - t0).toPrecision(3)); m.Tb = Number((st.tan.b - st.tan.a).toPrecision(3)); pruef = null; save(); renderWerte(); } }, '↧ von der Tangente') : null,
      h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: () => { pruef = rkPruefeKennwerte(st, m); renderWerte(); } }, '✓ Prüfen'))];
    if (m.Tb > 0 && m.Te > 0) out.push(h('p', { class: 'lab-hint', text: `T_b / T_e = ${rkFmt(m.Tb / m.Te)} (über 10 gut, 4 … 10 mäßig, unter 3 schlecht regelbar)` }));
    if (!k.verdeckt || teacher) out.push(h('details', {}, h('summary', { text: 'Kennwerte zeigen' }), h('div', { class: 'lab-row' },
      item('Verhalten', k.art), item(k.ints ? 'K_IS' : 'K_PS', rkFmt(k.K)), k.Tt ? item('T_t', rkUnit(k.Tt, st.tu)) : null,
      ...(k.order === 1 && !k.ints ? [item('T_1', rkUnit(k.T1, st.tu))] : k.Tb ? [item('T_e', rkUnit(k.Te, st.tu)), item('T_b', rkUnit(k.Tb, st.tu))] : []),
      k.Tb && Number.isFinite(k.ratio) ? item('T_b/T_tE', `${rkFmt(k.ratio)} – ${k.urteil}`) : null)));
    return out;
  }

  function renderAll() { recompute(); renderBars(); renderPlan(); renderView(); }
  renderAll();
  return {
    getState: () => { const s = clone(st); delete s._edit; return s; },
    setState: (s) => { stopLive(); st = rkFull(s); sel = null; cursor = null; pruef = null; renderAll(); },
    destroy: () => {
      dead = true;
      stopLive();
      leaveFull();
      clearInterval(fullWatch);
      clearTimeout(say.timer);
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      document.removeEventListener('keydown', onFsKey);
      el.replaceChildren();
    },
  };
}
