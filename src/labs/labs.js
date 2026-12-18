// ==================== LABORE: IM BROWSER ====================
//
// Baustein { type: 'lab', lab: 'zeiger', preset } – docspec.js zeigt das Bild (lab-core.js), hier wird
// daraus das bedienbare Labor. Schnittstelle für weitere Labore (auch von außen, docs/LABS.md):
//
//   registerLab(name, () => import('./mein-labor.js'))
//   Modul: export function mount(el, { state, mode, onChange }) → { getState(), setState(s), destroy?() }
//     state  – wirksamer Stand (Vorgabe + Schülerstand, labMerge)
//     mode   – 'teacher' (Vorgabe bearbeiten, 🔒 festlegen) oder 'student'
//     onChange(state) – nach jeder Änderung; gespeichert wird hier (Gerät) bzw. im Stift-Editor (forms)
//
// Gespeichert wird der Stand je Gerät (localStorage) – im Stift-Editor zusätzlich mit der Beschriftung
// (form-state.js im Gastgeber holt ihn über el._lab.getState()).

import { LABS, labMerge, labPasted, labSvg } from './lab-core.js';

/** Neue Scrollposition, damit der Punkt unter `cursor` (Pixel im Fenster) beim Zoomen stehen bleibt. */
export function zoomScrollOffset(scroll, cursor, oldZoom, newZoom) {
  return ((scroll + cursor) * newZoom) / oldZoom - cursor;
}

/**
 * Fenster eines Labors mit eigenem Zoom (nur Ansicht: nicht gespeichert, nicht im Druck): `content` wird mit
 * CSS-zoom vergrößert, `viewport` scrollt (Bildlaufleisten, Finger), sobald der Inhalt nicht hineinpasst.
 * Zoomen: Knöpfe (box: − % +), Strg/⌘ + Mausrad, zwei Finger. „%“ passt den Inhalt ins Fenster ein.
 * opts: { min, max, fit: 'width' | 'contain', what } – Liefert { box, zoomBy(f), fit(), get(), destroy() }.
 */
export function mountZoomViewport(viewport, content, { min = 0.25, max = 4, fit: fitMode = 'width', what = 'Fenster' } = {}) {
  let zoom = 1;
  const clamp = (v) => Math.max(min, Math.min(max, v));
  viewport.classList.add('lab-zoom-viewport');
  /** Verkleinertes Blatt (Stift-Editor: transform): Bildschirm- in Layoutpixel. */
  const scale = () => { const r = viewport.getBoundingClientRect(); return (r.width / (viewport.offsetWidth || r.width || 1)) || 1; };
  const box = h('span', { class: 'lab-zoom' });
  function paintBox() {
    box.replaceChildren(
      h('button', { type: 'button', class: 'lab-mini', title: `${what} verkleinern (Strg + Mausrad, zwei Finger)`, disabled: zoom <= min + 1e-3, onclick: () => zoomBy(1 / 1.25) }, '−'),
      h('button', { type: 'button', class: 'lab-mini lab-zoom-pct', title: `${what} einpassen`, onclick: () => fit() }, `${Math.round(zoom * 100)} %`),
      h('button', { type: 'button', class: 'lab-mini', title: `${what} vergrößern (Strg + Mausrad, zwei Finger auseinander)`, disabled: zoom >= max - 1e-3, onclick: () => zoomBy(1.25) }, '+'));
  }
  /** Zoom setzen; der Punkt (clientX, clientY) – sonst die Mitte des Fensters – bleibt stehen. */
  function set(next, clientX, clientY) {
    const old = zoom;
    zoom = clamp(next);
    if (Math.abs(zoom - old) < 1e-4) return;
    const r = viewport.getBoundingClientRect();
    const k = scale();
    const x = clientX === undefined ? viewport.clientWidth / 2 : (clientX - r.left) / k;
    const y = clientY === undefined ? viewport.clientHeight / 2 : (clientY - r.top) / k;
    const left = zoomScrollOffset(viewport.scrollLeft, x, old, zoom);
    const top = zoomScrollOffset(viewport.scrollTop, y, old, zoom);
    content.style.zoom = String(zoom);
    viewport.scrollLeft = Math.max(0, left);
    viewport.scrollTop = Math.max(0, top);
    paintBox();
  }
  const zoomBy = (f) => set(zoom * f);
  /** Einpassen: ganze Breite (Tabelle) bzw. ganz sichtbar (Kette); nie größer als 100 %, nie kleiner als `least`. */
  function fit(least = min) {
    content.style.zoom = '1';
    const w = content.scrollWidth || 1;
    const hgt = content.scrollHeight || 1;
    let z = (viewport.clientWidth - 2) / w;
    // Höhe nur, wenn das Fenster eine feste Höhe hat (sonst wächst es mit dem Inhalt)
    if (fitMode === 'contain' && viewport.scrollHeight > viewport.clientHeight + 1) z = Math.min(z, (viewport.clientHeight - 2) / hgt);
    zoom = clamp(Math.max(least, Math.min(1, z)));
    content.style.zoom = String(zoom);
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    paintBox();
  }
  const onWheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return; // ohne Strg: scrollen wie gewohnt
    e.preventDefault();
    set(zoom * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
  };
  // Zwei Finger: Abstand der Finger (Touch-Ereignisse) – auf dem iPad zusätzlich Safaris Geste (scale). Dort setzen die
  // Finger nacheinander auf; scrollt der erste schon, kommen keine verwertbaren Touch-Bewegungen mehr – die Schrittkette
  // rutschte nur nach oben, statt zu zoomen (Feedback 2026-12-08). Die Geste meldet den Faktor trotzdem.
  let pinch = null;
  const mid = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1;
  const safari = () => 'ongesturestart' in window;
  /** Pinch beginnen: Punkt des Inhalts (bei Zoom 1) unter der Fingermitte merken. */
  function pinchBegin(mx, my, d = 1) {
    const r = viewport.getBoundingClientRect();
    const k = scale();
    pinch = { d, z: zoom, mx, my, px: (viewport.scrollLeft + (mx - r.left) / k) / zoom, py: (viewport.scrollTop + (my - r.top) / k) / zoom };
  }
  /** Zoom = Ausgangszoom × Faktor; der gemerkte Punkt bleibt unter der Fingermitte – auch wenn die Finger wandern. */
  function pinchApply(f, mx = pinch.mx, my = pinch.my) {
    const r = viewport.getBoundingClientRect();
    const k = scale();
    pinch.mx = mx; pinch.my = my;
    zoom = clamp(pinch.z * f);
    content.style.zoom = String(zoom);
    viewport.scrollLeft = Math.max(0, pinch.px * zoom - (mx - r.left) / k);
    viewport.scrollTop = Math.max(0, pinch.py * zoom - (my - r.top) / k);
    paintBox();
  }
  const onTouchStart = (e) => {
    if (e.touches.length !== 2) { if (!safari()) pinch = null; return; }
    const [mx, my] = mid(e.touches);
    pinchBegin(mx, my, dist(e.touches));
    // Kein preventDefault beim Aufsetzen und an den Gesten: Am iPad blieb Safari danach in der Geste hängen und
    // erzeugte keine Klicks mehr – nirgends in der App (Aufzeichnung im Feedback 2026-12-08). Das Zoomen der Seite
    // verhindert touch-action (pan-x pan-y) am Fenster.
  };
  const onTouchMove = (e) => {
    if (!pinch || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    const [mx, my] = mid(e.touches);
    if (safari()) { pinch.mx = mx; pinch.my = my; return; } // den Faktor liefert die Geste
    pinchApply(dist(e.touches) / pinch.d, mx, my);
  };
  const onGestureStart = (e) => {
    e.stopPropagation();
    if (!pinch) {
      const r = viewport.getBoundingClientRect();
      pinchBegin(Number.isFinite(e.clientX) ? e.clientX : r.left + r.width / 2, Number.isFinite(e.clientY) ? e.clientY : r.top + r.height / 2);
    }
  };
  const onGestureChange = (e) => {
    e.stopPropagation();
    if (pinch && Number.isFinite(e.scale) && e.scale > 0) pinchApply(e.scale);
  };
  const onGestureEnd = (e) => { e.stopPropagation(); pinch = null; };
  const onTouchEnd = (e) => { if (e.touches.length < 2 && !safari()) pinch = null; };
  // Zweiter Finger im Fenster: nicht an den Stift-Editor weiterreichen (der würde das Blatt zoomen).
  const fingers = new Set();
  const onPointerDown = (e) => {
    if (e.pointerType !== 'touch') return;
    fingers.add(e.pointerId);
    if (fingers.size >= 2) e.stopPropagation();
  };
  const onPointerUp = (e) => { fingers.delete(e.pointerId); };
  viewport.addEventListener('wheel', onWheel, { passive: false });
  viewport.addEventListener('touchstart', onTouchStart, { passive: false });
  viewport.addEventListener('touchmove', onTouchMove, { passive: false });
  viewport.addEventListener('touchend', onTouchEnd);
  viewport.addEventListener('touchcancel', onTouchEnd);
  viewport.addEventListener('gesturestart', onGestureStart);
  viewport.addEventListener('gesturechange', onGestureChange);
  viewport.addEventListener('gestureend', onGestureEnd);
  viewport.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerUp, true);
  content.style.zoom = '1';
  paintBox();
  return {
    box,
    zoomBy,
    fit,
    get: () => zoom,
    destroy() {
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('touchstart', onTouchStart);
      viewport.removeEventListener('touchmove', onTouchMove);
      viewport.removeEventListener('touchend', onTouchEnd);
      viewport.removeEventListener('touchcancel', onTouchEnd);
      viewport.removeEventListener('gesturestart', onGestureStart);
      viewport.removeEventListener('gesturechange', onGestureChange);
      viewport.removeEventListener('gestureend', onGestureEnd);
      viewport.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerUp, true);
    },
  };
}

const LOADERS = {
  zeiger: () => import('./zeiger-ui.js'),
  bode: () => import('./curves-ui.js').then((m) => ({ mount: m.mountBode })),
  ortskurve: () => import('./curves-ui.js').then((m) => ({ mount: m.mountOrtskurve })),
  logik: () => import('./logik-ui.js'),
  struktogramm: () => import('./struktur-ui.js'),
  regelkreis: () => import('./regel-ui.js'),
  sps: () => import('./sps-ui.js'),
  spspro: () => import('./plcpro-ui.js'),
  sql: () => import('./sql-ui.js'),
  code: () => import('./code-ui.js'),
  esp32: () => import('./esp-ui.js'),
  antwort: () => import('./answer-ui.js'),
  zeichnung: () => import('./drawing-ui.js'),
};

/** Weiteres Labor anmelden (Name, Lader des Moduls mit mount()). */
export function registerLab(name, loader) {
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(name) || typeof loader !== 'function') throw new Error('registerLab(name, loader)');
  LOADERS[name] = loader;
}
export function labInfo(name) {
  return LABS.find((l) => l.name === name) || { name, label: name, icon: '🧪' };
}

const STORE = 'lm_lab:';
const hash = (v) => {
  const s = JSON.stringify(v ?? null);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return String(h);
};
function load(key) {
  try { return JSON.parse(localStorage.getItem(STORE + key) || 'null'); } catch (_) { return null; }
}
function save(key, record) {
  try { localStorage.setItem(STORE + key, JSON.stringify(record)); } catch (_) { /* voll oder gesperrt */ }
}
function forget(key) {
  try { localStorage.removeItem(STORE + key); } catch (_) { /* egal */ }
}
// Ausstehendes Merken je Labor (400 ms nach der letzten Änderung) – Zurücksetzen bricht es ab.
const pendingSave = new Map();
/** Gemerkter Stand eines Labors auf dem Gerät (roh) – für „Verwerfen“ im Stift-Editor. */
export const labMemory = (key) => { try { return localStorage.getItem(STORE + key); } catch (_) { return null; } };
/** Gemerkten Stand zurücksetzen (null = vergessen); bricht ein noch ausstehendes Merken ab. */
export function setLabMemory(key, raw) {
  clearTimeout(pendingSave.get(key));
  pendingSave.delete(key);
  try { if (raw == null) localStorage.removeItem(STORE + key); else localStorage.setItem(STORE + key, raw); } catch (_) { /* egal */ }
}

/** Kleiner Element-Baukasten für die Labor-Oberflächen. */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

/** Punkt im SVG (viewBox-Einheiten, hier cm) unter dem Zeiger. */
export function svgPoint(svg, e) {
  const r = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  return [vb.x + ((e.clientX - r.left) / r.width) * vb.width, vb.y + ((e.clientY - r.top) / r.height) * vb.height];
}

/** Eingabefeld, das erst beim Verlassen/Enter übernimmt (Tippen zerreißt nichts). */
export function field(value, onCommit, attrs = {}) {
  const el = h('input', { type: 'text', value: value ?? '', spellcheck: false, autocomplete: 'off', ...attrs });
  const commit = () => { if (el.value !== el.dataset.was) { el.dataset.was = el.value; onCommit(el.value, el); } };
  el.dataset.was = el.value;
  el.addEventListener('change', commit);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } e.stopPropagation(); });
  return el;
}

/** SVG-Text → PNG-Datei (für 📋 und ➕ Aufs Blatt). */
export async function svgToPng(svg, scale = 2.5) {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const pxPerCm = 37.8 * scale;
  const w = Math.round((m ? Number(m[1]) : 16) * pxPerCm);
  const hgt = Math.round((m ? Number(m[2]) : 10) * pxPerCm);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/width="[\d.]+cm" height="[\d.]+cm"/, `width="${w}" height="${hgt}"`))}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = hgt;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, hgt);
  g.drawImage(img, 0, 0, w, hgt);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Bild ließ sich nicht umwandeln.'))), 'image/png'));
}

async function copyPng(svg, say, name) {
  const blob = svgToPng(svg);
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      say('📋 Kopiert – im Blatt mit „Einfügen“ (Strg+V) einsetzen.');
      return;
    } catch (_) { /* weiter: speichern */ }
  }
  const url = URL.createObjectURL(await blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: `${name}.png` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  say('⬇ Kopieren geht hier nicht – das Bild wurde gespeichert.');
}

// ---------- Laborstand kopieren und einfügen (auch in ein anderes Arbeitsblatt) ----------
// Gemerkt auf dem Gerät (localStorage) und, wo es geht, als Text in der Zwischenablage – so kommt
// eine Lösung auch auf ein anderes Gerät. Eingefügt wird nur in ein Labor derselben Art.
const CLIP = 'lm_lab_clip';
const CLIP_MARK = 'lm-lab-state';

async function copyState(lab, state, say) {
  const rec = { [CLIP_MARK]: 1, lab, state, at: Date.now() };
  try { localStorage.setItem(CLIP, JSON.stringify(rec)); } catch (_) { /* nur Zwischenablage */ }
  try { await navigator.clipboard?.writeText(JSON.stringify(rec)); } catch (_) { /* nur auf dem Gerät */ }
  say('⧉ Kopiert – in einem anderen Labor dieser Art mit „📥 Einfügen“ übernehmen.');
}

async function pastedState(lab) {
  const parse = (txt) => {
    try {
      const r = JSON.parse(txt);
      return r && r[CLIP_MARK] && r.lab && r.state && typeof r.state === 'object' ? r : null;
    } catch (_) { return null; }
  };
  let rec = null;
  try { rec = parse(await navigator.clipboard?.readText?.()); } catch (_) { /* nicht erlaubt */ }
  if (!rec) { try { rec = parse(localStorage.getItem(CLIP)); } catch (_) { /* nichts */ } }
  if (!rec) return { error: 'Nichts kopiert – erst in einem Labor „⧉ Kopieren“ wählen.' };
  if (rec.lab !== lab) return { error: `Kopiert ist ein ${labInfo(rec.lab).label} – hier geht nur ${labInfo(lab).label}.` };
  return { state: rec.state };
}

/** Knöpfe ⧉ Kopieren / 📥 Einfügen; `get()` liefert den Stand, `set(state)` übernimmt ihn. */
function clipButtons(lab, get, set, say) {
  return [
    h('button', { type: 'button', class: 'lab-btn', title: 'Den ganzen Stand kopieren (z. B. eine Lösung), um ihn in ein anderes Arbeitsblatt einzufügen', onclick: () => copyState(lab, get(), say) }, '⧉ Kopieren'),
    h('button', { type: 'button', class: 'lab-btn', title: 'Einen kopierten Stand hier einsetzen (ersetzt den jetzigen)', onclick: async () => {
      const res = await pastedState(lab);
      if (res.error) { say(res.error); return; }
      if (!confirm('Den jetzigen Stand dieses Labors durch den kopierten ersetzen?')) return;
      set(res.state);
      say('📥 Eingefügt');
    } }, '📥 Einfügen'),
  ];
}

/**
 * Ein Labor in `host` aufbauen. `block`: { lab, preset }; `saved`: Schülerstand oder null.
 * Liefert { getState, setState, destroy } – oder null, wenn es das Labor nicht gibt.
 */
export async function mountLab(host, block, { mode = 'student', saved = null, onChange = () => {}, tools = true, exam = false } = {}) {
  const loader = LOADERS[block?.lab];
  if (!loader) {
    host.replaceChildren(h('p', { class: 'lab-msg', text: `Labor „${block?.lab}“ gibt es hier nicht.` }));
    return null;
  }
  const mod = await loader();
  const info = labInfo(block.lab);
  host.classList.add('lab-live', `lab-${block.lab}`);
  host.replaceChildren();
  const status = h('span', { class: 'lab-status', role: 'status' });
  const say = (t) => {
    status.textContent = t;
    clearTimeout(say.timer);
    say.timer = setTimeout(() => { if (status.textContent === t) status.textContent = ''; }, 5000);
  };
  const body = h('div', { class: 'lab-body' });
  let api = null;
  const current = () => api?.getState() ?? labMerge(block.lab, block.preset, saved);
  // Antwortfeld und Zeichnung: ohne Werkzeugleiste (Neu, Kopieren, Bild) – sie sind eine Antwort, kein Labor.
  if (tools && !info.bare) {
    const sheet = () => host.closest('[data-ink-figures]');
    // Neu, Kopieren, Einfügen, Bild, Aufs Blatt im ⋯-Menü – die Kopfzeile bleibt eine Zeile (Feedback 2026-12-18, iPad).
    const items = [
      mode === 'student' ? h('button', { type: 'button', class: 'lab-btn', title: 'Alles Eigene löschen und mit der Vorgabe neu beginnen', onclick: () => {
        if (!confirm('Eigene Änderungen in diesem Labor verwerfen und mit der Vorgabe neu beginnen?')) return;
        api.setState(labMerge(block.lab, block.preset, null));
        onChange(null);
        say('↺ Zurückgesetzt');
      } }, '↺ Neu') : null,
      ...clipButtons(block.lab, current, (st) => { api.setState(labPasted(block.lab, block.preset, st, mode === 'teacher')); onChange(api.getState()); }, say),
      h('button', { type: 'button', class: 'lab-btn', title: 'Bild kopieren (zum Einfügen in andere Programme)', onclick: () => copyPng(labSvg({ lab: block.lab, preset: current() }), say, info.label) }, '📋 Bild'),
      h('button', { type: 'button', class: 'lab-btn lab-to-sheet', title: 'Das Bild als freies Bild aufs Blatt legen (zum Beschriften)', hidden: true, onclick: async () => {
        const blob = await svgToPng(labSvg({ lab: block.lab, preset: current() }));
        const file = new File([blob], `${info.label}.png`, { type: 'image/png' });
        const taken = !host.dispatchEvent(new CustomEvent('lm-figure-to-sheet', { bubbles: true, cancelable: true, detail: { file } }));
        if (!taken) say('Aufs Blatt geht hier nicht – „📋 Bild“ kopieren und einfügen.');
      } }, '➕ Aufs Blatt'),
    ].filter(Boolean);
    const pop = h('div', { class: 'lab-menu-pop', hidden: true, role: 'menu' }, ...items);
    const closeMenu = () => { pop.hidden = true; document.removeEventListener('pointerdown', outside, true); };
    const outside = (e) => { if (!menu.contains(e.target)) closeMenu(); };
    // Ein Klick auf einen Eintrag führt ihn aus und schließt das Menü.
    pop.addEventListener('click', (e) => { if (e.target.closest('button')) closeMenu(); });
    const menuBtn = h('button', { type: 'button', class: 'lab-btn lab-menu-btn', title: 'Neu, Kopieren, Einfügen, Bild …', 'aria-haspopup': 'menu', onclick: () => {
      if (!pop.hidden) { closeMenu(); return; }
      pop.hidden = false;
      document.addEventListener('pointerdown', outside, true);
    } }, '⋯');
    const menu = h('span', { class: 'lab-menu' }, menuBtn, pop);
    const bar = h('div', { class: 'lab-bar' },
      h('span', { class: 'lab-title', text: `${info.icon} ${info.label}` }),
      // Klassenarbeit: nur der Titel – Neu/Kopieren/Einfügen/Bild braucht dort niemand, „Neu“ löschte die Abfrage.
      exam ? null : menu,
      status);
    host.append(bar);
    // ➕ nur im Stift-Editor (sein Blatt trägt data-ink-figures) – das Blatt entsteht erst nach dem Einhängen.
    requestAnimationFrame(() => { const to = bar.querySelector('.lab-to-sheet'); if (to) to.hidden = !sheet(); });
  }
  host.append(body);
  api = mod.mount(body, { state: labMerge(block.lab, block.preset, saved), mode, onChange, say, exam });
  return api;
}

/** labMerge – im Stift-Editor mit der Anlage aus dem Dokument (SPS-Labore), sonst wie gespeichert. */
function labMergeHere(el, block, state) {
  const plant = block.preset?.plant;
  if (!plant || plant.locked || !el.closest?.('.ink-overlay')) return labMerge(block.lab, block.preset, state);
  const out = labMerge(block.lab, { ...block.preset, plant: { ...plant, locked: true } }, state);
  if (out.plant) delete out.plant.locked;
  return out;
}

/**
 * Alle Labore in `root` beleben (Durchlauf, Vorschau, Notizbuch, Stift-Editor). `moduleId` trennt
 * die gemerkten Stände je Dokument; das Labor merkt sich seinen Baustein über die Block-ID.
 */
export function mountLabs(root, { moduleId = '', mode = 'student', exam = false } = {}) {
  root?.querySelectorAll('.ds-lab[data-block]:not(.lab-live)').forEach((el, i) => {
    let block;
    try { block = JSON.parse(decodeURIComponent(el.dataset.block)); } catch (_) { return; }
    const key = `${moduleId || 'doc'}:${el.closest('[data-bid]')?.dataset.bid || `n${i}`}`;
    el.dataset.labKey = key;
    let presetHash = hash(block.preset);
    // Vorgabe einstellen (Lehrkraft): Es gilt der Stand im Baustein, nichts wird auf dem Gerät gemerkt.
    const teacher = mode === 'teacher';
    let rec = teacher ? null : load(key);
    // Vorgabe inzwischen geändert und am gemerkten Stand nichts selbst verändert (nur ausprobiert):
    // Dann gilt die neue Vorgabe. Eigene Arbeit (Stand weicht vom Anfang ab) bleibt erhalten.
    // Bei Laboren mit Programmtext zählt nur der Text – Jumper, Poti u. Ä. sind keine eigene Arbeit.
    const work = (s) => hash(typeof s?.code === 'string' ? s.code : s);
    if (rec && rec.presetHash !== presetHash && rec.initHash && work(rec.state) === rec.initHash) { forget(key); rec = null; }
    const saved = rec?.state ?? null;
    let initHash = rec?.initHash ?? null; // Stand zu Beginn (aus der Vorgabe), um eigene Änderungen zu erkennen
    let timer = null;
    const persist = (state) => {
      if (teacher) return;
      clearTimeout(timer);
      if (state === null) { forget(key); return; }
      timer = setTimeout(() => { pendingSave.delete(key); save(key, { state, presetHash, initHash, at: Date.now() }); }, 400);
      pendingSave.set(key, timer);
    };
    el.classList.add('lab-live');
    void mountLab(el, block, { mode, saved, exam, onChange: (s) => { persist(s); el.dispatchEvent(new CustomEvent('lm-lab-change', { bubbles: true })); } })
      .then((api) => {
        if (!api) return;
        if (!saved && !teacher) initHash = work(api.getState());
        if (saved) el._lmSpace?.personal(); // Höhe mit eigenem Stand gilt nur auf diesem Gerät
        el._lab = {
          getState: () => api.getState(),
          // Gerätestand (localStorage) lesen/zurücksetzen – der Stift-Editor setzt ihn beim Verwerfen zurück.
          memory: { get: labMemory, set: setLabMemory },
          // Bewertbare Antwort (SQL-Labor mit Musterlösung) für Durchlauf und Klassenarbeit – sonst null.
          answer: () => api.answer?.(block.id || el.closest('[data-bid]')?.dataset.bid || key) ?? null,
          // Stift-Editor: Die Anlage gilt so, wie sie im Dokument steht (dort wird sie nur bedient) – auch wenn ein
          // gespeicherter Stand sie verschoben hatte.
          setState: (s) => { el._lmSpace?.personal(); api.setState(labMergeHere(el, block, s)); persist(s); },
          setPreset: (next) => {
            block = next || block;
            api.setState(labMerge(block.lab, block.preset, null));
            presetHash = hash(block.preset);
            initHash = work(api.getState());
            persist(api.getState());
            el.dispatchEvent(new CustomEvent('lm-lab-change', { bubbles: true }));
          },
        };
        el._labSavedHandler = (ev) => {
          if (!ev.detail || ev.detail.moduleId !== (moduleId || '')) return;
          const find = (blocks) => {
            const scan = (value) => {
              if (!value || typeof value !== 'object') return null;
              if (value.id === block.id) return value;
              for (const child of Object.values(value)) {
                if (child && typeof child === 'object') {
                  const found = Array.isArray(child) ? find(child) : scan(child);
                  if (found) return found;
                }
              }
              return null;
            };
            return scan({ content: blocks });
          };
          const content = ev.detail.content;
          const saved = find(content?.spec?.content);
          if (saved?.type === 'lab') el._lab.setPreset(saved);
        };
        document.addEventListener('lm-document-saved', el._labSavedHandler);
        el._lab.destroy = () => {
          document.removeEventListener('lm-document-saved', el._labSavedHandler);
          api.destroy?.();
        };
        // Stand, der vor dem Aufbau kam (Stift-Editor setzt gespeicherte Eingaben sofort).
        if (el._labPending !== undefined) { el._lab.setState(el._labPending); delete el._labPending; }
        // Im Stift-Editor: auch der auf dem Gerät gemerkte Stand mit der Anlage aus dem Dokument.
        else if (saved && block.preset?.plant && el.closest('.ink-overlay')) api.setState(labMergeHere(el, block, saved));
      })
      .catch((err) => el.replaceChildren(h('p', { class: 'lab-msg', text: `⚠️ Labor: ${err?.message || err}` })));
  });
}

/**
 * Den Fokus in den Dialog holen. Sonst bleibt er im Editor darunter, wo das Labor nach dem Doppelklick markiert
 * ist: Strg+V ersetzte es dort durch den Text aus der Zwischenablage, Entf löschte es (2026-12-19).
 */
function takeFocus(box) {
  box.tabIndex = -1;
  try { box.focus({ preventScroll: true }); } catch (_) { /* egal */ }
}

/**
 * Labor nur ansehen und ausprobieren (z. B. eine Abgabe in der Ergebnisübersicht): wie für Schüler, nichts wird
 * gespeichert. Schließen mit ✕, Escape oder Klick daneben.
 */
export function openLabViewer(block, { title = '' } = {}) {
  return new Promise((resolve) => {
    const info = labInfo(block.lab);
    const box = h('div', { class: 'lab-dialog' });
    const overlay = h('div', { class: 'lab-overlay', role: 'dialog', 'aria-modal': 'true' }, box);
    let api = null;
    const close = () => {
      api?.destroy?.();
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve();
    };
    const onKey = (e) => { if (e.key === 'Escape' && !box.classList.contains('lab-dialog-full') && !e.target.closest?.('input, textarea, select')) { e.preventDefault(); close(); } };
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) close(); });
    const host = h('div', { class: 'ds-lab' });
    box.append(
      h('div', { class: 'lab-dialog-head' },
        h('strong', { text: `${info.icon} ${title || info.label}` }),
        h('span', { class: 'lab-hint', text: 'Zum Ausprobieren – Änderungen hier werden nicht gespeichert.' })),
      host,
      h('div', { class: 'lab-dialog-foot' }, h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: close }, 'Schließen')));
    document.body.append(overlay);
    takeFocus(box);
    void mountLab(host, block, { mode: 'student', saved: null, tools: false }).then((a) => { api = a; });
  });
}

/**
 * Vorgabe bearbeiten (Lehrkraft, Doppelklick im Editor): Labor im Dialog, „Übernehmen“ liefert den neuen
 * Baustein, „Abbrechen“ null. `extras`: weitere Knöpfe links [{ label, action, title, danger }] – sie
 * liefern { action, block } (block mit dem Stand im Dialog), z. B. „Entfernen“ oder „Als YAML“.
 * `own`: für die eigene Ebene im Stift-Editor (auch Schüler) – ohne Musterlösung und Vorgabe-Schalter.
 */
export function openLabDialog(block, { extras = [], own = false } = {}) {
  return new Promise((resolve) => {
    const info = labInfo(block.lab);
    const box = h('div', { class: 'lab-dialog' });
    const overlay = h('div', { class: 'lab-overlay', role: 'dialog', 'aria-modal': 'true' }, box);
    let api = null;
    const close = (result) => {
      api?.destroy?.();
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(result);
    };
    // Escape im Vollbild verlässt nur das Vollbild (das Labor selbst) – nicht den Dialog samt Änderungen.
    const onKey = (e) => { if (e.key === 'Escape' && !box.classList.contains('lab-dialog-full') && !e.target.closest?.('input, textarea, select')) { e.preventDefault(); close(null); } };
    document.addEventListener('keydown', onKey, true);
    const host = h('div', { class: 'ds-lab' });
    const status = h('span', { class: 'lab-status', role: 'status' });
    const say = (t) => { status.textContent = t; };
    box.append(
      h('div', { class: 'lab-dialog-head' },
        h('strong', { text: `${info.icon} ${info.label}${own ? '' : ' – Vorgabe'}` }),
        h('span', { class: 'lab-row' }, ...clipButtons(block.lab, () => (api ? api.getState() : labMerge(block.lab, block.preset, null)), (st) => api?.setState(labPasted(block.lab, block.preset, st, true)), say), status),
        h('span', { class: 'lab-hint', text: own ? '„Ins Blatt übernehmen“ setzt das Diagramm als Bild in dein Blatt. Ein Doppelklick darauf öffnet es später wieder.' : 'Hier stellst du ein, wie die Schüler das Labor zu Beginn sehen. Ausprobieren ist erlaubt. „Als Vorgabe übernehmen“ speichert den jetzigen Stand (z. B. Programm, Einstellungen) im Blatt, „Abbrechen“ verwirft alle Änderungen. Mit 🔒 legst du Teile fest, die Schüler nicht ändern können.' })),
      host,
      h('div', { class: 'lab-dialog-foot' },
        ...extras.map((x) => h('button', { type: 'button', class: `lab-btn${x.danger ? ' lab-btn-danger' : ''}`, title: x.title, onclick: () => close({ action: x.action, block: { ...block, preset: api ? api.getState() : block.preset } }) }, x.label)),
        h('span', { class: 'lab-dialog-gap' }),
        h('button', { type: 'button', class: 'lab-btn', onclick: () => close(null) }, 'Abbrechen'),
        h('button', { type: 'button', class: 'lab-btn lab-btn-primary', title: own ? 'In dein Blatt setzen' : 'Diesen Stand als Anfang für die Schüler ins Blatt übernehmen', onclick: () => close({ ...block, preset: api ? api.getState() : block.preset }) }, own ? 'Ins Blatt übernehmen' : 'Als Vorgabe übernehmen')));
    document.body.append(overlay);
    takeFocus(box);
    void mountLab(host, block, { mode: own ? 'student' : 'teacher', saved: null, tools: false }).then((a) => { api = a; });
  });
}
