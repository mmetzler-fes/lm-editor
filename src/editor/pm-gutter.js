// ==================== MODUL-EDITOR: (+) UND ⠿ AM RAND ====================
//
// Wie im Stift-Editor: Fährt die Maus über einen Baustein, erscheinen links daneben
// ⠿ (ziehen = verschieben) und (+) (einfügen). Obere Hälfte des Bausteins: davor,
// untere Hälfte: danach – eine Linie zeigt die Stelle, solange (+) unter der Maus ist.
// Bausteine der obersten Ebene, dazu die in Lösungen und Bereichen hoch/quer (sonst käme man
// z. B. nicht vor einen Zeichenrahmen, der allein in einer Lösung steht); in Kästen, Spalten und
// Tabellen bleibt die Schreibmarke mit ➕ in der Leiste.

import { NodeSelection } from '../vendor/tiptap/tiptap.mjs';
import { BlockSelection, toggleBlock, extendBlocks } from './pm-block-marks.js';

const GUTTER_PX = 46; // Abstand der Leiste links vom Text
const INNER = ['orientation', 'solution']; // Behälter, deren Bausteine eine eigene Leiste bekommen

/**
 * Am Rand der Fläche `scroller` (scrollt, enthält die ProseMirror-Fläche von `pm`).
 * `openMenu(x, y)`: Einfügen-Menü öffnen – `pm.setInsertTarget` ist dann schon gesetzt.
 */
export function mountBlockGutter(scroller, pm, openMenu) {
  const { view } = pm.editor;
  if (getComputedStyle(scroller).position === 'static') scroller.style.position = 'relative';
  const bar = document.createElement('div');
  bar.className = 'ds-pm-gutter';
  bar.contentEditable = 'false';
  bar.hidden = true;
  const grip = document.createElement('span');
  grip.className = 'ds-pm-grip';
  grip.textContent = '⠿';
  grip.title = 'Ziehen: Baustein verschieben · Antippen: Baustein wählen · Strg+Klick: dazunehmen · Umschalt+Klick: alles bis hier (im Text: Strg+Umschalt+Klick)';
  grip.draggable = true;
  const plus = document.createElement('button');
  plus.type = 'button';
  plus.className = 'ds-pm-gplus';
  plus.textContent = '+';
  // ↑/↓: Baustein eins nach oben/unten – für Tabellen, Überschriften und alles ohne eigene Leiste
  // (Lösung, Grafik haben ihre eigene). Feedback: bei Tabellen und Überschriften fehlte das.
  const mk = (text, title, dir) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ds-pm-gmove';
    b.textContent = text;
    b.title = title;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.preventDefault();
      if (!cur) return;
      const at = pm.moveAt(cur.pos, dir);
      if (at === null || at === undefined) return;
      const node = view.state.doc.nodeAt(at);
      const dom = view.nodeDOM(at);
      if (node && dom?.getBoundingClientRect) { cur = { pos: at, node, dom, before: cur.before }; requestAnimationFrame(place); } else hide();
    });
    return b;
  };
  const up = mk('↑', 'Nach oben', -1);
  const down = mk('↓', 'Nach unten', 1);
  const moves = document.createElement('span');
  moves.className = 'ds-pm-gmoves';
  moves.append(up, down);
  bar.append(grip, plus, moves);
  const line = document.createElement('div');
  line.className = 'ds-pm-gline';
  line.hidden = true;
  scroller.append(bar, line);
  // Textfläche im Stift-Editor: ⠿ und (+) links außerhalb des Rahmens, damit sie keinen Text verdecken
  // (die Fläche hat keinen Rand und schneidet bei fester Größe ab). Die Leiste liegt dann am äußeren Rahmen.
  let layer = scroller;
  const outside = () => {
    const free = scroller.closest('.ink-rich-inline-free');
    if (free && layer !== free) { layer = free; free.append(bar, line); bar.classList.add('ds-pm-gutter-out'); }
    return layer !== scroller;
  };

  let cur = null; // { pos, node, dom, before }
  let dragging = false;

  const blocks = () => {
    const out = [];
    const add = (node, pos) => {
      const dom = view.nodeDOM(pos);
      if (dom?.getBoundingClientRect) out.push({ pos, node, dom });
      // Bereich hoch/quer und Lösung: auch ihre Bausteine (sie liegen dahinter in der Liste und gehen bei
      // Gleichstand vor). Der Behälter selbst bleibt an seinem Rand erreichbar, die Lösung an „Lösung:“.
      if (INNER.includes(node.type.name)) node.forEach((child, off) => add(child, pos + 1 + off));
    };
    view.state.doc.forEach(add);
    return out;
  };
  /** Baustein auf Höhe `y` (Bildschirm) – auch knapp daneben, z. B. im Abstand zwischen zweien. */
  const hit = (y) => {
    let best = null;
    let bd = Infinity;
    for (const b of blocks()) {
      const r = b.dom.getBoundingClientRect();
      if (!r.height) continue;
      const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      if (d < bd || (d === 0 && bd === 0)) { bd = d; best = { ...b, r }; }
    }
    return bd < 24 ? best : null;
  };
  const contentLeft = () => {
    const vr = view.dom.getBoundingClientRect();
    const k = view.dom.offsetWidth ? vr.width / view.dom.offsetWidth || 1 : 1;
    return vr.left + (parseFloat(getComputedStyle(view.dom).paddingLeft) || 0) * k;
  };
  const place = () => {
    if (!cur) return;
    const out = outside();
    const sr = layer.getBoundingClientRect();
    // Das Blatt kann verkleinert sein (CSS zoom): Bildschirm-Pixel → Pixel im Blatt.
    const k = layer.offsetWidth ? sr.width / layer.offsetWidth || 1 : 1;
    const x = (cx) => (cx - sr.left - layer.clientLeft * k) / k + layer.scrollLeft;
    const y = (cy) => (cy - sr.top - layer.clientTop * k) / k + layer.scrollTop;
    const r = cur.dom.getBoundingClientRect();
    const left = x(contentLeft());
    // In einer Lösung beginnt die Linie eingerückt: So ist zu sehen, dass das Neue in die Lösung kommt.
    const $p = view.state.doc.resolve(cur.pos);
    const from = $p.parent.type.name === 'solution' ? x(r.left) : left;
    const pr = (parseFloat(getComputedStyle(view.dom).paddingRight) || 0) * k;
    // Außen: ⠿ und (+) (42 px) plus 6 px Polsterung reichen genau bis an den Text – die Maus verliert sie nicht.
    bar.style.left = out ? `${left - 48}px` : `${Math.max(0, left - GUTTER_PX)}px`;
    bar.style.top = `${y(r.top)}px`;
    bar.hidden = false;
    plus.title = cur.before ? 'Davor einfügen' : 'Danach einfügen';
    moves.hidden = cur.node.type.name === 'paragraph';
    up.disabled = $p.index() === 0;
    down.disabled = $p.index() >= $p.parent.childCount - 1;
    line.style.left = `${from}px`;
    line.style.width = `${Math.max(40, x(view.dom.getBoundingClientRect().right - pr) - from)}px`;
    line.style.top = `${y(cur.before ? r.top : r.bottom)}px`;
  };
  const hide = () => { bar.hidden = true; line.hidden = true; cur = null; };

  scroller.addEventListener('pointermove', (e) => {
    if (dragging || e.pointerType === 'touch' || !view.editable) return;
    if (bar.contains(e.target)) return; // über der Leiste: Baustein und Hälfte bleiben
    const b = hit(e.clientY);
    if (!b) { hide(); return; }
    cur = { ...b, before: e.clientY < b.r.top + b.r.height / 2 };
    place();
  });
  scroller.addEventListener('pointerleave', (e) => { if (!dragging && !bar.contains(e.relatedTarget)) hide(); });
  bar.addEventListener('pointerleave', (e) => { if (!dragging && layer !== scroller && !scroller.contains(e.relatedTarget) && !bar.contains(e.relatedTarget)) hide(); });
  scroller.addEventListener('scroll', () => { if (!dragging) hide(); }, { passive: true });

  plus.addEventListener('pointerenter', () => { if (cur) line.hidden = false; });
  plus.addEventListener('pointerleave', () => { line.hidden = true; });
  plus.addEventListener('mousedown', (e) => e.preventDefault()); // Schreibmarke bleibt, wo sie war
  plus.addEventListener('click', (e) => {
    e.preventDefault();
    if (!cur) return;
    const { pos, node, before } = cur;
    // Baustein wählen (zeigt, wo es hinkommt), dann die Stelle merken – die Auswahl löscht sie sonst.
    if (NodeSelection.isSelectable(node)) view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)));
    pm.setInsertTarget(before ? pos : pos + node.nodeSize);
    const r = plus.getBoundingClientRect();
    line.hidden = true;
    openMenu(r.right + 4, r.top);
  });

  grip.addEventListener('mousedown', (e) => e.stopPropagation());
  grip.addEventListener('click', (e) => {
    if (!cur) return;
    // Strg (Mac: ⌘): dazunehmen/herausnehmen, Umschalt: alles vom ersten markierten bis hier (pm-block-marks.js).
    const multi = e.ctrlKey || e.metaKey ? toggleBlock(view.state, cur.pos) : e.shiftKey ? extendBlocks(view.state, cur.pos) : null;
    if (multi) {
      view.dispatch(view.state.tr.setSelection(multi));
      view.focus();
      return;
    }
    if (!NodeSelection.isSelectable(cur.node)) return;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, cur.pos)));
    view.focus();
  });
  // Ziehen wie bei einem gewählten Baustein: ProseMirror verschiebt beim Loslassen (drop).
  grip.addEventListener('dragstart', (e) => {
    if (!cur || !NodeSelection.isSelectable(cur.node)) { e.preventDefault(); return; }
    // Gehört der Baustein zu einer Markierung aus mehreren: alle zusammen ziehen (beim Ablegen löscht sel.replace sie).
    const old = view.state.selection;
    const sel = old instanceof BlockSelection && old.positions.includes(cur.pos) ? old : NodeSelection.create(view.state.doc, cur.pos);
    if (sel !== old) view.dispatch(view.state.tr.setSelection(sel));
    const slice = view.state.selection.content();
    dragging = true;
    e.dataTransfer.clearData();
    e.dataTransfer.setData('text/plain', cur.node.textContent.slice(0, 200));
    e.dataTransfer.effectAllowed = 'copyMove';
    try { e.dataTransfer.setDragImage(cur.dom, 0, 0); } catch (_) { /* ohne Vorschau */ }
    const drag = { slice, move: true, node: view.state.selection };
    view.dragging = drag;
    // Daneben losgelassen: Der Zug gilt nicht mehr (sonst nähme ihn ein späteres Hineinziehen).
    grip.addEventListener('dragend', () => {
      dragging = false;
      hide();
      setTimeout(() => { if (view.dragging === drag) view.dragging = null; }, 50);
    }, { once: true });
  });

  return { hide, destroy: () => { bar.remove(); line.remove(); } };
}
