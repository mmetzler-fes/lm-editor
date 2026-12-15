// ==================== STRUKTOGRAMM / PAP: BEDIENUNG ====================
//
// Baustein in der Palette antippen, dann auf ein ➕ im Bild tippen – oder den Baustein dorthin ziehen. Angetippte
// Bausteine lassen sich umbenennen, verschieben, löschen. Struktogramm und PAP zeigen dasselbe Programm.
// Lehrkraft (Vorgabe): Textlücken, Baulücken, „Vorgabe fest“, Musterlösung. Baum und Zeichnen: struktur-core.js.

import { h, field, svgPoint } from './labs.js';
import { fullView } from './full.js';
import { labSvg } from './lab-core.js';
import { showContextMenu } from '../util/dom.js';
import { ST_TYPES, stState, stNormalize, stFind, stNew, stInsert, stRemove, stMove, stClone, stWalk, stSubs, stHandOver, strukturLayout, strukturSvg, strukturMermaid, strukturEditorJson, strukturFromEditorJson } from './struktur-core.js';

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
/** Kleine Zeichen für die Palette (24 × 16). */
const S = (body) => `<svg viewBox="0 0 24 16" width="24" height="16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">${body}</svg>`;
const ICONS = {
  cmd: S('<rect x="2" y="3" width="20" height="10"/>'),
  io: S('<path d="M6 3h17l-5 10H1z"/>'),
  if: S('<rect x="2" y="1.5" width="20" height="13"/><path d="M2 1.5l10 7 10-7M2 8.5h20M12 8.5v6"/>'),
  case: S('<rect x="2" y="1.5" width="20" height="13"/><path d="M2 1.5l13.5 7L22 1.5M2 8.5h20M9 8.5v6M15.5 8.5v6"/>'),
  while: S('<path d="M2 1.5h20v13H2zM7 14.5V6h15"/>'),
  for: S('<path d="M2 1.5h20v13H2zM7 14.5V6h15M12 8.5v4M15 8.5v4M10.5 9.7h6M10.5 11.5h6"/>'),
  repeat: S('<path d="M2 1.5h20v13H2zM7 1.5V10h15"/>'),
  sub: S('<rect x="2" y="3" width="20" height="10"/><path d="M5 3v10M19 3v10"/>'),
  exit: S('<rect x="2" y="3" width="20" height="10"/><path d="M7 3L2 8l5 5"/>'),
  slot: S('<rect x="2" y="3" width="20" height="10" stroke-dasharray="3 2"/>'),
};
const SHORT = { cmd: 'Anweisung', io: 'Ein-/Ausgabe', if: 'Verzweigung', case: 'Fallauswahl', while: 'Schleife (Kopf)', for: 'Zählschleife', repeat: 'Schleife (Fuß)', sub: 'Unterprogramm', exit: 'Aussprung', slot: 'Baulücke' };

/** Bild als { src, w, h } wie eine draw.io-Zeichnung – für Abgabe und Vergleich. */
export function strukturPicture(state) {
  const svg = strukturSvg(state);
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { src: `data:image/svg+xml;base64,${btoa(bin)}`, w: Math.round(Number(m?.[1] || 10) * 37.8), h: Math.round(Number(m?.[2] || 10) * 37.8) };
}

export function mount(el, { state, mode, onChange, say = () => {}, exam = false }) {
  const teacher = mode === 'teacher';
  const own = teacher ? 'b' : 'u';
  let st = stState(clone(state));
  let target = 'tree'; // Lehrkraft: 'tree' (Aufgabe) oder 'solution'
  let sel = ''; // Baustein-id oder „id:Zweig“
  let armed = null; // { type } | { move: id } – wartet auf eine Einfügestelle
  let hot = null; // Einfügestelle unter dem gezogenen Baustein
  let layout = null;
  let editor = null; // offenes Textfeld
  let undo = [];
  let redo = [];
  let openSubs = new Set(); // ausgeklappte Unterprogramme

  el.classList.add('st-root');
  const head = h('div', { class: 'lab-row st-head' });
  const palette = h('div', { class: 'lab-row lab-palette st-palette' });
  const canvas = h('div', { class: 'st-canvas', tabindex: 0 });
  const scroll = h('div', { class: 'st-scroll' }, canvas);
  const selBar = h('div', { class: 'lab-row st-selbar' });
  const setup = h('div', { class: 'lab-row st-setup' });
  const solBox = h('div', { class: 'st-solution' });
  const fullBtn = h('button', { type: 'button', class: 'lab-btn' });
  el.replaceChildren(setup, head, palette, selBar, scroll, solBox);
  const full = fullView(el, fullBtn);

  // ---------- Was darf wer? ----------
  const tree = () => (target === 'solution' ? st.solution.tree : st.tree);
  const fixed = () => !teacher && !!st.fest;
  /** Steht die Folge (Behälter c) in einer Baulücke? */
  const inSlot = (c) => {
    if (!c) return false;
    const f = stFind(tree(), c);
    return !!f && [f.node, ...f.parents].some((n) => n.type === 'slot');
  };
  const canInsert = (c) => !fixed() || inSlot(c);
  const canText = (n) => n.type !== 'slot' && (!fixed() || !!n.gap || inSlot(stFind(tree(), n.id)?.c));
  const canMove = (n) => !fixed() || inSlot(stFind(tree(), n.id)?.c);

  // ---------- Ändern mit Rückgängig ----------
  const snap = () => JSON.stringify({ tree: st.tree, solution: st.solution, title: st.title, fest: st.fest });
  function change(fn) {
    const before = snap();
    if (fn() === false) return;
    if (snap() !== before) { undo.push(before); if (undo.length > 100) undo.shift(); redo = []; onChange?.(getState()); }
    paint();
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(snap());
    const s = JSON.parse(from.pop());
    for (const k of ['tree', 'solution', 'title', 'fest']) { if (s[k] === undefined) delete st[k]; else st[k] = s[k]; }
    if (!st.solution) target = 'tree';
    armed = null;
    onChange?.(getState());
    paint();
  }

  const selNode = () => stFind(tree(), sel.split(':')[0])?.node || null;
  function arm(what) {
    closeText(true);
    armed = what;
    draw();
    if (!what) return;
    if (!layout.marks.length) { armed = null; say('Hier lässt sich nichts einfügen – fülle die gelben Lücken aus.'); paint(); return; }
    // Nur eine Möglichkeit (leeres Diagramm): gleich einsetzen
    if (layout.marks.length === 1 && what.type) { place(layout.marks[0]); return; }
    paint();
  }
  function place(mark) {
    const a = armed;
    armed = null;
    hot = null;
    if (a.move) { change(() => { if (stMove(tree(), a.move, mark)) sel = a.move; }); return; }
    let id = '';
    change(() => {
      const n = a.copy ? stClone(tree(), a.copy, own) : stNew(tree(), a.type, own);
      id = n.id;
      stInsert(tree(), mark, n);
      sel = id;
    });
    if (!a.copy && a.type !== 'slot') openText(id, true);
  }

  // ---------- Text ändern ----------
  function openText(key, all = false) {
    closeText(true);
    const [id, branch] = key.split(':');
    const node = stFind(tree(), id)?.node;
    const box = layout.boxes[key]?.t;
    if (!node || !box || !canText(node) || (branch !== undefined && fixed() && !inSlot(id))) return;
    const value = branch === undefined ? node.text : node.branches[Number(branch)].label;
    const area = h('textarea', { class: 'st-text', rows: 1, spellcheck: false, 'aria-label': 'Text des Bausteins' });
    area.value = value;
    const minW = Math.min(canvas.clientWidth || 300, branch === undefined ? 190 : 90);
    const w = Math.max(minW, (box.w / layout.w) * (canvas.clientWidth || 600));
    const left = Math.max(0, Math.min((canvas.clientWidth || 600) - w, ((box.x + box.w / 2) / layout.w) * (canvas.clientWidth || 600) - w / 2));
    Object.assign(area.style, { left: `${left}px`, width: `${w}px`, top: `${(box.y / layout.h) * 100}%`, minHeight: `${(box.h / layout.h) * 100}%` });
    const fit = () => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight + 2}px`; };
    area.addEventListener('input', fit);
    area.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); closeText(true); canvas.focus({ preventScroll: true }); }
      if (e.key === 'Escape') { e.preventDefault(); closeText(false); }
    });
    area.addEventListener('blur', () => closeText(true));
    editor = { area, at: performance.now(), done(save) {
      const v = area.value.replace(/\s+$/, '');
      area.remove();
      if (save && v !== value) change(() => { const n = stFind(tree(), id)?.node; if (!n) return; if (branch === undefined) n.text = v; else n.branches[Number(branch)].label = v; });
    } };
    canvas.append(area);
    fit();
    area.focus({ preventScroll: true });
    if (all) area.select(); else area.setSelectionRange(value.length, value.length);
  }
  function closeText(save) {
    const e = editor;
    editor = null;
    e?.done(save);
  }

  // ---------- Lehrkraft: Lücken und Musterlösung ----------
  const noGaps = (t) => { const c = clone(t); stWalk(c, (n) => { delete n.gap; }); return c; };
  const ensureSolution = () => { if (!st.solution) st.solution = { tree: noGaps(st.tree) }; };
  function toggleGap(n) {
    if (n.gap) { delete n.gap; if (!n.text) n.text = stFind(st.solution?.tree || [], n.id)?.node.text || ''; return; }
    ensureSolution();
    if (stFind(st.solution.tree, n.id)) n.text = '';
    else say('Der Baustein fehlt noch in der Musterlösung – sein Text bleibt stehen.');
    n.gap = true;
    st.fest = true;
  }
  function toSlot(n) {
    ensureSolution();
    stHandOver(st.tree, n);
    const f = stFind(st.tree, n.id);
    const s = stNew(st.tree, 'slot', own);
    f.list.splice(f.index, 1, s);
    st.fest = true;
    sel = s.id;
  }

  // ---------- Zeichnen ----------
  function draw() {
    layout = strukturLayout({ title: st.title, view: st.view, tree: tree() }, { edit: true, sel, open: openSubs, emptySubs: !fixed(), canInsert: armed ? (c, b) => {
      if (!canInsert(c)) return false;
      // Nicht in sich selbst verschieben
      return !armed.move || !c || (c !== armed.move && !stFind(tree(), c)?.parents.some((p) => p.id === armed.move));
    } : null });
    canvas.innerHTML = layout.svg;
    const svg = canvas.firstElementChild;
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    // Nicht riesig, aber auch breite Pläne lesbar (dann mit Bildlauf)
    canvas.style.maxWidth = `${(layout.w * 1.15).toFixed(2)}cm`;
    canvas.style.minWidth = `${Math.min(layout.w * 0.62, 60).toFixed(2)}cm`;
    canvas.classList.toggle('st-armed', !!armed);
    // Ausgewählter Baustein: lässt sich auch mit dem Finger ziehen, der Rest scrollt
    const n = selNode();
    const box = layout.boxes[sel];
    if (n && box && !armed && !sel.includes(':') && canMove(n)) {
      const t = box.t;
      const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      for (const [k, v] of Object.entries({ x: t.x, y: t.y, width: t.w, height: t.h, fill: '#000', 'fill-opacity': 0, class: 'st-grip' })) r.setAttribute(k, v);
      svg.insertBefore(r, svg.querySelector('.st-sub')); // die Schalter ▸ bleiben erreichbar
    }
  }
  const btn = (label, title, onclick, opts = {}) => h('button', { type: 'button', class: `lab-btn${opts.on ? ' lab-on' : ''}${opts.cls ? ` ${opts.cls}` : ''}`, title, onclick: (e) => { const box = e.currentTarget.getBoundingClientRect(); closeText(true); onclick(box); }, disabled: !!opts.disabled, 'aria-pressed': opts.on === undefined ? undefined : String(!!opts.on) }, label);
  function paint() {
    if (sel && !selNode()) sel = '';
    draw();
    const free = !fixed();
    const views = st.views === 'nsd' || st.views === 'pap';
    const setView = (v) => { closeText(true); armed = null; if (st.view !== v) { st.view = v; onChange?.(getState()); } paint(); };
    head.replaceChildren(...[
      views && !teacher ? null : h('span', { class: 'st-seg' }, btn('Struktogramm', 'Nassi-Shneiderman-Diagramm', () => setView('nsd'), { on: st.view === 'nsd', disabled: views && st.views !== 'nsd' }), btn('PAP', 'Programmablaufplan', () => setView('pap'), { on: st.view === 'pap', disabled: views && st.views !== 'pap' })),
      h('label', { class: 'lab-setting' }, 'Name ', field(st.title, (v) => change(() => { st.title = v.trim(); }), { class: 'st-title', placeholder: 'Programm', disabled: !free })),
      btn('↶', 'Rückgängig (Strg+Z)', () => { closeText(true); step(undo, redo); }, { disabled: !undo.length }),
      btn('↷', 'Wiederholen (Strg+Y)', () => step(redo, undo), { disabled: !redo.length }),
      fullBtn,
      exam ? null : btn('⋯', 'Weitere Befehle, z. B. in draw.io öffnen, als SVG speichern, Mermaid-Code kopieren (auch mit Rechtsklick ins Diagramm)', (box) => menu(box.left, box.bottom + 4))].filter(Boolean));

    let hasSlot = free;
    if (!free) stWalk(tree(), (n) => { if (n.type === 'slot') hasSlot = true; });
    palette.hidden = !hasSlot;
    palette.replaceChildren(...Object.keys(ST_TYPES).filter((t) => t !== 'slot' || (teacher && target === 'tree')).map((type) => {
      const b = h('button', { type: 'button', class: `lab-btn st-pal${armed?.type === type ? ' lab-on' : ''}`, 'data-type': type, title: `${ST_TYPES[type].label}: antippen und dann ➕ wählen – oder hineinziehen` });
      b.innerHTML = ICONS[type];
      b.append(SHORT[type]);
      b.addEventListener('pointerdown', (e) => startDrag(e, { type }, b));
      // Tippen meldet pointerup in startDrag; click bleibt für Tastatur (detail 0)
      b.addEventListener('click', (e) => { if (e.detail === 0) arm({ type }); });
      return b;
    }));

    const n = selNode();
    const bar = [];
    if (armed) {
      const name = armed.move ? SHORT[stFind(tree(), armed.move)?.node.type] : armed.copy ? SHORT[armed.copy.type] : SHORT[armed.type];
      bar.push(h('span', { class: 'st-say', text: `${name}: Stelle antippen (blaues Plus)` }), btn('Abbrechen', 'Nichts einfügen (Esc)', () => { arm(null); paint(); }));
    } else if (n) {
      const branch = sel.includes(':') ? Number(sel.split(':')[1]) : -1;
      const movable = canMove(n);
      bar.push(h('span', { class: 'lab-label', text: branch >= 0 ? `Zweig „${n.branches[branch]?.label}“` : ST_TYPES[n.type].label }));
      if (canText(n)) bar.push(btn('✎ Text', 'Text ändern (Doppelklick oder Enter)', () => openText(sel)));
      const sub = branch < 0 ? subOf(n) : null;
      if (sub) bar.push(btn(sub.open ? '▾ Ablauf einklappen' : '▸ Ablauf ausklappen', 'Das Unterprogramm als eigenes Diagramm darunter zeigen und bearbeiten', () => toggleSub(sub.id)));
      if (branch < 0 && movable) {
        bar.push(btn('Verschieben', 'An eine andere Stelle setzen – oder einfach ziehen', () => arm({ move: n.id })),
          btn('Verdoppeln', 'Kopie mit Inhalt an einer anderen Stelle einfügen', () => arm({ copy: clone(n) })));
      }
      if (n.type === 'if' && movable) bar.push(btn('⇄ Zweige tauschen', 'Inhalt von ja und nein tauschen', () => change(() => { const [a, b] = n.branches; [a.children, b.children] = [b.children, a.children]; })));
      if (n.type === 'case' && movable) {
        bar.push(btn('+ Fall', 'Weiterer Fall vor dem letzten', () => change(() => { if (n.branches.length >= 12) { say('Höchstens 12 Fälle.'); return; } n.branches.splice(-1, 0, { label: String(n.branches.length), children: [] }); }), { disabled: n.branches.length >= 12 }));
        if (branch >= 0 && n.branches.length > 2) bar.push(btn('− Fall', 'Diesen Fall mit Inhalt löschen', () => change(() => { n.branches.splice(branch, 1); sel = n.id; })));
      }
      if (teacher && target === 'tree' && branch < 0) {
        if (n.type !== 'slot') bar.push(btn('Textlücke', 'Schüler füllen diesen Text aus; der jetzige Text kommt in die Musterlösung', () => change(() => toggleGap(n)), { on: !!n.gap }));
        if (n.type !== 'slot') bar.push(btn('Zur Baulücke', 'Diesen Baustein herausnehmen – Schüler bauen ihn hier selbst; er bleibt in der Musterlösung', () => change(() => toSlot(n))));
      }
      if (branch < 0 && movable) bar.push(btn('Löschen', 'Baustein mit Inhalt löschen (Entf)', del, { cls: 'lab-btn-danger' }));
    } else if (tree().length) bar.push(h('span', { class: 'lab-hint', text: fixed() ? 'Gelbe Lücken antippen und ausfüllen.' : 'Baustein antippen, um ihn zu ändern; Doppelklick ändert den Text.' }));
    else bar.push(h('span', { class: 'lab-hint', text: 'Baustein oben antippen oder ins Feld ziehen.' }));
    selBar.replaceChildren(...bar);

    setup.hidden = !teacher;
    if (teacher) {
      const sol = target === 'solution';
      const go = (t) => { closeText(true); armed = null; sel = ''; if (t === 'solution' && !st.solution) change(ensureSolution); target = t; paint(); };
      const viewSel = h('select', { title: 'Welche Ansicht Schüler sehen', onchange: (e) => { closeText(true); if (e.target.value === 'beide') delete st.views; else { st.views = e.target.value; st.view = st.views; } onChange?.(getState()); paint(); } },
        ...[['beide', 'beide Ansichten'], ['nsd', 'nur Struktogramm'], ['pap', 'nur PAP']].map(([v, l]) => h('option', { value: v, selected: (st.views || 'beide') === v }, l)));
      setup.replaceChildren(...[
        h('span', { class: 'st-seg' }, btn('Aufgabe', 'So beginnen die Schüler', () => go('tree'), { on: !sol }), btn('💡 Musterlösung', 'Schüler sehen sie nur mit 💡 – beim ersten Mal eine Kopie der Aufgabe', () => go('solution'), { on: sol })),
        !sol ? h('label', { class: 'lab-check', title: 'An: Schüler füllen nur Textlücken und Baulücken. Aus: Schüler dürfen alles ändern.' }, h('input', { type: 'checkbox', checked: !!st.fest, onchange: (e) => change(() => { if (e.target.checked) st.fest = true; else delete st.fest; }) }), ' Vorgabe fest, nur Lücken füllen') : null,
        !sol ? h('label', { class: 'lab-setting' }, 'Schüler: ', viewSel) : null,
        sol ? btn('⟲ Neu aus der Aufgabe', 'Musterlösung durch den jetzigen Stand der Aufgabe ersetzen', () => { if (confirm('Musterlösung durch den Stand der Aufgabe ersetzen?')) change(() => { st.solution = { tree: noGaps(st.tree) }; }); }) : null,
        sol ? btn('Musterlösung entfernen', 'Aufgabe ohne Musterlösung', () => change(() => { delete st.solution; target = 'tree'; })) : null,
        !sol && st.fest && !hasGap() ? h('span', { class: 'lab-msg', text: 'Noch keine Lücke – Schüler können so nichts eintragen.' }) : null,
      ].filter(Boolean));
    }
    paintSolution();
  }
  const hasGap = () => { let hit = false; stWalk(st.tree, (n) => { if (n.gap || n.type === 'slot') hit = true; }); return hit; };
  let solOpen = false;
  function paintSolution() {
    solBox.replaceChildren();
    if (teacher || exam || !st.solution?.tree?.length) return;
    const panel = h('div', { class: 'st-solpic', hidden: !solOpen });
    panel.innerHTML = strukturSvg({ title: st.title, view: st.view, tree: st.solution.tree });
    solBox.append(h('button', { type: 'button', class: 'lab-btn', onclick: () => { solOpen = !solOpen; panel.hidden = !solOpen; } }, '💡 Musterlösung'), panel);
  }
  /** Unterprogramm aus- oder einklappen; beim Ausklappen ins Bild rollen. */
  function toggleSub(id) {
    closeText(true);
    const open = !openSubs.has(id);
    if (open) openSubs.add(id); else openSubs.delete(id);
    paint();
    if (open) [...canvas.querySelectorAll('.st-subhead')].find((g) => g.dataset.sub === id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  /** Schalter zum Aufruf `n`: { id, open } – oder null, wenn es nichts zu zeigen gibt. */
  function subOf(n) {
    const d = n?.type === 'sub' ? stSubs(tree()).of.get(n.id) : null;
    return d && (d.children.length || !fixed()) ? { id: d.id, open: openSubs.has(d.id) } : null;
  }
  /** Schüler: Unterprogramme mit Lücken stehen gleich offen da. */
  function openGaps() {
    openSubs = new Set();
    if (!teacher) stWalk(tree(), (n, _l, _i, at) => { if (n.gap || n.type === 'slot') at.parents.forEach((p) => { if (p.type === 'sub') openSubs.add(p.id); }); });
  }
  function del() {
    const n = selNode();
    if (n && !sel.includes(':') && canMove(n)) change(() => { stHandOver(tree(), n); stRemove(tree(), n.id); sel = ''; });
  }

  // ---------- Menü: Rechtsklick oder ⋯ ----------
  const mermaid = () => strukturMermaid({ title: st.title, tree: tree() });
  async function copyMermaid() {
    try { await navigator.clipboard.writeText(mermaid()); say('Mermaid-Code kopiert.'); } catch (_) { saveMermaid(); say('Kopieren geht hier nicht – der Code wurde als Datei gespeichert.'); }
  }
  /** Als Datei speichern; Name aus dem Programmnamen. */
  function download(text, ext, type) {
    const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    const name = st.title.replace(/[\\/:*?"<>|]+/g, '_').trim() || (st.view === 'pap' ? 'Programmablaufplan' : 'Struktogramm');
    const a = h('a', { href: url, download: `${name}.${ext}` });
    el.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  const saveMermaid = () => download(mermaid(), 'mmd', 'text/plain');
  const saveSvg = () => download(labSvg({ lab: 'struktogramm', preset: { title: st.title, view: st.view, tree: tree() } }), 'svg', 'image/svg+xml');
  /** In draw.io öffnen: eine Kopie zum Weiterzeichnen. „Speichern und beenden“ legt sie aufs Blatt (Stift-Editor), sonst als Datei ab. */
  async function openDrawio() {
    const name = st.title || (st.view === 'pap' ? 'Programmablaufplan' : 'Struktogramm');
    try {
      const [{ editInDrawio, svgFile }, { strukturDrawio }] = await Promise.all([import('../editor/drawio.js'), import('./struktur-drawio.js')]);
      const model = strukturDrawio({ title: st.title, view: st.view, tree: tree() });
      full.leave(); // im Vollbild läge draw.io unsichtbar dahinter
      const res = await editInDrawio({ model, title: name });
      if (!res?.src) return;
      const file = svgFile(res.src, `${name.replace(/[\\/:*?"<>|]+/g, '_')}.drawio.svg`);
      if (!el.dispatchEvent(new CustomEvent('lm-figure-to-sheet', { bubbles: true, cancelable: true, detail: { file } }))) { say('Die Zeichnung liegt auf dem Blatt; das Labor bleibt unverändert.'); return; }
      download(file, 'drawio.svg', 'image/svg+xml');
      say('Zeichnung als Datei gespeichert; das Labor bleibt unverändert.');
    } catch (e) { say(`draw.io ließ sich nicht öffnen: ${e.message}`); }
  }
  const saveEditor = () => download(JSON.stringify(strukturEditorJson({ title: st.title, tree: tree() }), null, 2), 'json', 'application/json');
  /** Datei des Struktogramm-Editors laden: ersetzt das Diagramm, das gerade offen ist (↶ holt das alte zurück). */
  function loadEditor() {
    const input = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      let got;
      try {
        if (file.size > 2e6) throw new Error('Die Datei ist zu groß.');
        let data;
        try { data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')); } catch (_) { throw new Error('Die Datei ist kein lesbares JSON.'); }
        got = strukturFromEditorJson(data);
      } catch (e) { alert(`Laden nicht möglich: ${e.message}`); return; }
      if (!got.tree.length) { alert('In der Datei steht kein Baustein – das Diagramm bleibt, wie es ist.'); return; }
      closeText(true);
      armed = null;
      sel = '';
      change(() => {
        if (target === 'solution') st.solution.tree = got.tree; else { st.tree = got.tree; st.title = got.title || file.name.replace(/\.json$/i, '').replace(/_+/g, ' ').trim(); }
      });
      say('Geladen – mit ↶ kommt das vorige Diagramm zurück.');
    });
    el.append(input); // Safari öffnet die Auswahl nur für ein Feld im Dokument
    input.click();
  }
  function menu(x, y) {
    const n = sel.includes(':') ? null : selNode();
    showContextMenu(x, y, [
      ...(n ? [
        { heading: ST_TYPES[n.type].label },
        ...(subOf(n) ? [{ label: subOf(n).open ? '▾ Ablauf einklappen' : '▸ Ablauf ausklappen', onClick: () => toggleSub(subOf(n).id) }] : []),
        ...(canText(n) ? [{ label: '✎ Text ändern', onClick: () => openText(n.id) }] : []),
        ...(canMove(n) ? [{ label: 'Verschieben', onClick: () => arm({ move: n.id }) }, { label: 'Verdoppeln', onClick: () => arm({ copy: clone(n) }) }, { label: 'Löschen', danger: true, onClick: del }] : []),
        '-'] : []),
      // Nur, wo draw.io eingerichtet ist (window.lmDrawio, siehe editor/drawio.js)
      ...(window.lmDrawio?.url ? [{ label: `${st.view === 'pap' ? 'PAP' : 'Struktogramm'} in draw.io öffnen…`, onClick: openDrawio }] : []),
      { label: `${st.view === 'pap' ? 'PAP' : 'Struktogramm'} als SVG speichern`, onClick: saveSvg },
      { label: 'Für den Struktogramm-Editor speichern (.json)', onClick: saveEditor },
      ...(fixed() ? [] : [{ label: 'Aus dem Struktogramm-Editor laden (.json)…', onClick: loadEditor }]),
      '-',
      { label: 'Mermaid-Code kopieren', onClick: copyMermaid },
      { label: 'Mermaid-Code speichern (.mmd)', onClick: saveMermaid },
    ]);
    // Über dem Vorgabe-Dialog; im echten Vollbild zeigt der Browser nur, was im Vollbild-Element liegt
    const m = document.querySelector('.ctx-menu');
    if (m) { m.style.zIndex = '10120'; (document.fullscreenElement || document.webkitFullscreenElement || document.body).append(m); }
  }
  canvas.addEventListener('contextmenu', (e) => {
    if (exam || e.target.closest?.('.st-text')) return;
    e.preventDefault();
    e.stopPropagation();
    closeText(true);
    armed = null;
    sel = hit(svgPoint(svgNow(), e));
    paint();
    menu(e.clientX, e.clientY);
  });

  // ---------- Zeigen, Tippen, Ziehen ----------
  /** Kleinster Baustein (oder Zweig-Beschriftung) unter dem Punkt. */
  function hit([x, y]) {
    let best = '';
    let area = Infinity;
    for (const [k, b] of Object.entries(layout.boxes)) {
      if (x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h) continue;
      const a = k.includes(':') ? 0 : b.w * b.h;
      if (a < area) { best = k; area = a; }
    }
    return best;
  }
  const svgNow = () => canvas.querySelector('svg');
  let stopDrag = null;
  /** Ziehen aus der Palette ({ type }) oder eines Bausteins ({ move }); ohne Bewegung: antippen. */
  function startDrag(e, what, source, onTap = () => { if (armed?.type === what.type) { arm(null); paint(); } else arm(what); }) {
    if (e.button > 0 || !e.isPrimary) return;
    stopDrag?.();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let ghost = null;
    const near = (ev) => {
      const r = scroll.getBoundingClientRect();
      if (ev.clientX < r.left - 20 || ev.clientX > r.right + 20 || ev.clientY < r.top - 20 || ev.clientY > r.bottom + 20) return null;
      const [x, y] = svgPoint(svgNow(), ev);
      let best = null;
      let d = Infinity;
      // Waagrecht zählt weniger: Im Struktogramm sind die Zeilen breit
      for (const m of layout.marks) { const q = Math.hypot((m.x - x) * (st.view === 'nsd' ? 0.35 : 1), m.y - y); if (q < d) { d = q; best = m; } }
      return best;
    };
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) return;
        closeText(true);
        armed = what;
        draw();
        const node = what.move ? stFind(tree(), what.move)?.node : null;
        ghost = h('div', { class: 'st-ghost', text: node ? node.text || SHORT[node.type] : SHORT[what.type] });
        (document.fullscreenElement || document.webkitFullscreenElement || document.body).append(ghost);
      }
      ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`;
      // Am Rand weiterrollen
      const r = scroll.getBoundingClientRect();
      if (ev.clientY > Math.min(r.bottom, innerHeight) - 24) scroll.scrollTop += 12; else if (ev.clientY < r.top + 24) scroll.scrollTop -= 12;
      hot = near(ev);
      canvas.querySelectorAll('.st-ins').forEach((g) => g.classList.toggle('st-hot', !!hot && g.dataset.ins === `${hot.c}|${hot.b}|${hot.i}`));
    };
    const end = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      stopDrag();
      if (!ghost) { if (ev.type === 'pointerup') onTap(ev); return; }
      const m = ev.type === 'pointerup' ? hot : null;
      hot = null;
      if (m) place(m); else { armed = null; paint(); }
    };
    stopDrag = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      ghost?.remove();
      stopDrag = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
  function tap(e) {
    const mark = e.target.closest?.('.st-ins');
    const sub = mark ? null : e.target.closest?.('.st-sub')?.dataset.sub;
    if (sub) { toggleSub(sub); return; } // auch beim Einfügen: so kommt man an die Stellen darin
    if (armed) {
      if (mark) { const [c, b, i] = mark.dataset.ins.split('|'); place({ c, b: Number(b), i: Number(i) }); } else { armed = null; paint(); }
      return;
    }
    const key = hit(svgPoint(svgNow(), e));
    const again = key && key === sel;
    const n = key ? stFind(tree(), key.split(':')[0])?.node : null;
    sel = key;
    paint();
    // Lücken der Aufgabe gehen mit einem Tipp auf, sonst der zweite auf denselben Baustein
    if (n && (again || (fixed() && n.gap && !key.includes(':')))) openText(key);
    else if (n?.type === 'slot' && !n.children.length && !teacher) say('Baulücke: Baustein oben antippen und einsetzen.');
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.target.closest?.('.st-text')) return;
    if (editor) closeText(true);
    if (e.button > 0 || !e.isPrimary) return;
    const key = armed ? '' : hit(svgPoint(svgNow(), e));
    const n = key && !key.includes(':') ? stFind(tree(), key)?.node : null;
    // Finger: nur der ausgewählte Baustein lässt sich ziehen, sonst rollt die Seite
    const drag = n && canMove(n) && (e.pointerType === 'mouse' || e.target.closest?.('.st-grip'));
    if (drag) { e.preventDefault(); canvas.focus({ preventScroll: true }); startDrag(e, { move: key }, canvas, tap); return; }
    const [x0, y0] = [e.clientX, e.clientY];
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (ev.type === 'pointerup' && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 10) tap(ev);
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  });
  // Finger: Nach dem Tippen schickt der Browser noch mousedown/click – das nähme dem neuen Textfeld den Fokus.
  const justOpened = (e) => editor && e.target !== editor.area && performance.now() - editor.at < 700;
  el.addEventListener('mousedown', (e) => { if (justOpened(e)) e.preventDefault(); });
  el.addEventListener('click', (e) => { if (justOpened(e) && document.activeElement !== editor.area) editor.area.focus({ preventScroll: true }); });
  canvas.addEventListener('keydown', (e) => {
    if (e.target !== canvas) return;
    const k = e.key.toLowerCase();
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if ((e.ctrlKey || e.metaKey) && k === 'z') { done(); if (e.shiftKey) step(redo, undo); else step(undo, redo); } else if ((e.ctrlKey || e.metaKey) && k === 'y') { done(); step(redo, undo); } else if ((k === 'delete' || k === 'backspace') && sel) { done(); del(); } else if (k === 'enter' && sel) { done(); openText(sel); } else if (k === 'escape' && (armed || sel)) { done(); armed = null; sel = ''; paint(); }
  });

  function getState() {
    const out = clone(st);
    if (!teacher) for (const k of ['solution', 'fest', 'views']) delete out[k];
    return out;
  }
  function setState(next) {
    closeText(false);
    st = stState({ ...(clone(next) || {}) });
    if (st.solution) st.solution.tree = stNormalize(st.solution.tree);
    undo = [];
    redo = [];
    armed = null;
    sel = '';
    if (!st.solution) target = 'tree';
    openGaps();
    paint();
  }
  /** Klassenarbeit: Bild des Diagramms – die Punkte vergibt die Lehrkraft. Sonst zählt das Labor nicht. */
  function answer(blockId) {
    if (!exam) return null;
    closeText(true);
    const name = st.view === 'pap' ? 'Programmablaufplan' : 'Struktogramm';
    return {
      moduleId: `lab:${blockId}`, moduleTitle: name, moduleType: 'drawingAnswer', pending: true, isCorrect: false, points: 0,
      userAnswer: st.tree.length ? `(${name})` : '(nichts gezeichnet)', drawing: st.tree.length ? strukturPicture(st) : null,
      score: 'wird von der Lehrkraft bewertet', correctAnswer: '',
    };
  }

  if (st.solution) st.solution.tree = stNormalize(st.solution.tree);
  openGaps();
  paint();
  return { getState, setState, answer, destroy() { stopDrag?.(); full.destroy(); } };
}
