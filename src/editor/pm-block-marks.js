// ==================== MEHRERE BAUSTEINE MARKIEREN ====================
//
// Strg+Klick (Mac: ⌘) auf einen Baustein der obersten Ebene – z. B. eine Tabelle, ein Bild, einen
// Kasten – nimmt ihn zur Markierung dazu oder wieder heraus (schon der erste zeigt den Rahmen);
// Strg+Umschalt+Klick markiert alles vom markierten bis hier (bei Bildern und anderen Bausteinen ohne
// Text reicht Umschalt wie früher bei den Bildern). An ⠿ am Rand: Strg bzw. Umschalt. Die Markierung ist eine eigene Auswahl
// (BlockSelection) mit einem Bereich je Baustein: Strg+C/X, Entf und Ziehen an ⠿ gelten damit für
// alle zusammen (ProseMirror kopiert sel.content() und löscht über sel.replace()). Dazu Gruppieren:
// nebeneinander in Spalten oder in einen Kasten – und eine Gruppe wieder auflösen.
// Bausteine in Kästen, Spalten und Tabellen: nur einzeln (ein Klick), nicht mehrfach. Ein Bereich hoch/quer
// (orientation) ist eine eigene oberste Ebene: Darin markiert man wie im Dokument, nur nicht über seinen Rand.

import { Extension, Fragment, NodeSelection, Plugin, PluginKey, Slice, TextSelection } from '../vendor/tiptap/tiptap.mjs';

// ProseMirror exportiert die Basisklasse nicht – sie ist die Oberklasse von TextSelection.
const Selection = Object.getPrototypeOf(TextSelection);

/** Liegt bei `pos` ein Baustein der obersten Ebene (direkt im Dokument oder direkt in einem Bereich hoch/quer)? */
export function isTopBlock(doc, pos) {
  if (!(pos >= 0) || pos >= doc.content.size) return false;
  const node = doc.nodeAt(pos);
  if (!node || !node.isBlock) return false;
  const $p = doc.resolve(pos);
  return $p.depth === 0 || ($p.depth === 1 && $p.parent.type.name === 'orientation');
}

/** Ebene eines solchen Bausteins: 0 = Dokument, sonst die Stelle des Bereichs. */
const levelOf = (doc, pos) => { const $p = doc.resolve(pos); return $p.depth === 0 ? 0 : $p.before(1) + 1; };

/** Stelle des Bausteins der obersten Ebene, in dem `pos` liegt (oder der bei `pos` beginnt) – in einem Bereich der darin. */
export function topBlockAt(doc, pos) {
  if (pos < 0 || pos > doc.content.size) return null;
  const $p = doc.resolve(pos);
  if ($p.depth >= 1 && $p.node(1).type.name === 'orientation') {
    if ($p.depth >= 2) return $p.before(2);
    if (isTopBlock(doc, pos)) return pos;
    return $p.before(1);
  }
  if ($p.depth >= 1) return $p.before(1);
  return isTopBlock(doc, pos) ? pos : null;
}

/** Mehrere Bausteine der obersten Ebene, je ein Bereich – aufsteigend, ohne doppelte. */
export class BlockSelection extends Selection {
  constructor(doc, positions) {
    const list = [...new Set(positions)].filter((p) => isTopBlock(doc, p)).sort((a, b) => a - b);
    if (!list.length) throw new RangeError('BlockSelection ohne Baustein');
    const Range = Selection.atStart(doc).ranges[0].constructor;
    const ranges = list.map((p) => new Range(doc.resolve(p), doc.resolve(p + doc.nodeAt(p).nodeSize)));
    super(ranges[0].$from, ranges[ranges.length - 1].$to, ranges);
    this.positions = list;
  }

  /** Nach einer Änderung: die Bausteine, die es noch gibt. */
  map(doc, mapping) {
    const ps = this.positions.map((p) => mapping.mapResult(p, 1)).filter((r) => !r.deleted).map((r) => r.pos).filter((p) => isTopBlock(doc, p));
    return blocksSelection(doc, ps) || TextSelection.near(doc.resolve(Math.min(mapping.map(this.from), doc.content.size)));
  }

  content() {
    const doc = this.$anchor.doc;
    return new Slice(Fragment.from(this.positions.map((p) => doc.nodeAt(p))), 0, 0);
  }

  eq(other) {
    return other instanceof BlockSelection && other.positions.length === this.positions.length && other.positions.every((p, i) => p === this.positions[i]);
  }

  toJSON() { return { type: 'lmBlocks', positions: this.positions }; }

  static fromJSON(doc, json) { return new BlockSelection(doc, json.positions || []); }
}
// Kein Rahmen des Browsers – die Bausteine bekommen die Klasse lm-block-marked.
BlockSelection.prototype.visible = false;
Selection.jsonID('lmBlocks', BlockSelection);

/**
 * Markierung für diese Bausteine (auch nur einer – schon der erste Strg+Klick zeigt den Rahmen); keiner → null.
 * Alle auf einer Ebene: die des letzten (zuletzt angeklickten).
 */
export function blocksSelection(doc, positions) {
  let ps = [...new Set(positions)].filter((p) => isTopBlock(doc, p));
  if (ps.length) { const level = levelOf(doc, positions.filter((p) => ps.includes(p)).at(-1)); ps = ps.filter((p) => levelOf(doc, p) === level); }
  return ps.length ? new BlockSelection(doc, ps) : null;
}

/** Bausteine der obersten Ebene, die gerade ausgewählt sind (BlockSelection oder ein gewählter Baustein). */
export function markedBlocks(state) {
  const sel = state.selection;
  if (sel instanceof BlockSelection) return sel.positions;
  if (sel instanceof NodeSelection && isTopBlock(state.doc, sel.from)) return [sel.from];
  return [];
}

/** Ausgangspunkt fürs Dazunehmen: die Markierung bzw. der gewählte Baustein – nicht der mit der Schreibmarke. */
const basePositions = (state) => markedBlocks(state);

/** Strg+Klick: Baustein bei `pos` dazunehmen oder herausnehmen. */
export function toggleBlock(state, pos) {
  if (!isTopBlock(state.doc, pos)) return null;
  const base = basePositions(state);
  const next = base.includes(pos) ? base.filter((p) => p !== pos) : [...base, pos];
  return blocksSelection(state.doc, next) || TextSelection.near(state.doc.resolve(pos + 1));
}

/** Umschalt+Klick an ⠿: alle Bausteine vom ersten markierten (bzw. gewählten) bis `pos`. */
export function extendBlocks(state, pos) {
  if (!isTopBlock(state.doc, pos)) return null;
  const base = basePositions(state);
  const level = levelOf(state.doc, pos);
  const same = base.filter((p) => levelOf(state.doc, p) === level);
  if (!same.length) return blocksSelection(state.doc, [pos]);
  const from = Math.min(same[0], pos);
  const to = Math.max(same[same.length - 1], pos);
  const ps = [];
  const parent = level ? state.doc.nodeAt(level - 1) : state.doc;
  parent.forEach((_n, off) => { const p = level + off; if (p >= from && p <= to) ps.push(p); });
  return blocksSelection(state.doc, [...ps.filter((p) => p !== pos), pos]);
}

/**
 * Bausteine bei `positions` in einen Behälter: 'box', 'columns' (mit `cols` Spalten, der Reihe nach verteilt)
 * oder 'landscape'/'portrait' (Bereich im anderen Seitenformat – nie ein Bereich im Bereich).
 */
export function groupTr(state, positions, kind, cols = 2) {
  const { doc, schema } = state;
  const ps = [...new Set(positions)].filter((p) => isTopBlock(doc, p)).sort((a, b) => a - b);
  if (!ps.length) return null;
  const nodes = ps.map((p) => doc.nodeAt(p));
  let group;
  if (kind === 'landscape' || kind === 'portrait') {
    if (nodes.some((n) => n.type.name === 'orientation') || levelOf(doc, ps[0]) !== 0) return null;
    group = schema.nodes.orientation.create({ orientation: kind }, Fragment.from(nodes));
  } else if (kind === 'columns') {
    const k = Math.max(1, Math.min(cols, nodes.length));
    const chunks = [];
    let i = 0;
    for (let c = 0; c < k; c++) {
      const n = Math.ceil((nodes.length - i) / (k - c));
      chunks.push(nodes.slice(i, i + n));
      i += n;
    }
    group = schema.nodes.columns.create(null, chunks.map((c) => schema.nodes.column.create(null, Fragment.from(c))));
  } else {
    group = schema.nodes.box.create(null, Fragment.from(nodes));
  }
  const tr = state.tr;
  // Von hinten nach vorn: Die Stellen davor bleiben gültig.
  for (const p of ps.slice(1).reverse()) tr.delete(p, p + doc.nodeAt(p).nodeSize);
  tr.replaceWith(ps[0], ps[0] + nodes[0].nodeSize, group);
  return tr.setSelection(NodeSelection.create(tr.doc, ps[0]));
}

/** Kasten, Spalten oder Hoch-/Querformat-Bereich bei `pos` auflösen: der Inhalt kommt an ihre Stelle (Titel eines Kastens als fetter Absatz). */
export function ungroupTr(state, pos) {
  const { doc, schema } = state;
  const node = doc.nodeAt(pos);
  if (!node || !['box', 'columns', 'orientation', 'table'].includes(node.type.name)) return null;
  const inner = [];
  if (node.type.name === 'columns') node.forEach((col) => col.forEach((n) => inner.push(n)));
  // Tabelle als Rahmen um Bausteine (z. B. mehrere Aufgaben-Tabellen aus einem Import): Inhalt der Zellen
  // Zeile für Zeile untereinander; leere Zellen fallen weg.
  else if (node.type.name === 'table') {
    node.forEach((row) => row.forEach((cell) => {
      const empty = cell.childCount === 1 && cell.firstChild.type.name === 'paragraph' && !cell.firstChild.content.size;
      if (!empty) cell.forEach((n) => inner.push(n));
    }));
  }
  else {
    if (node.attrs.title) inner.push(schema.nodes.paragraph.create(null, schema.text(String(node.attrs.title), [schema.marks.bold.create()])));
    node.forEach((n) => inner.push(n));
  }
  const tr = state.tr;
  if (!inner.length) return tr.delete(pos, pos + node.nodeSize);
  tr.replaceWith(pos, pos + node.nodeSize, inner);
  // Die Bausteine bleiben markiert – zum Neu-Gruppieren.
  const ps = [];
  let at = pos;
  for (const n of inner) { ps.push(at); at += n.nodeSize; }
  const sel = blocksSelection(tr.doc, ps);
  return sel ? tr.setSelection(sel) : tr;
}

const key = new PluginKey('lmBlockMarks');
const EDGE_PX = 5;

/**
 * Tiptap-Erweiterung. Option `onMark(tr)`: wird vor dem Markieren aufgerufen (z. B. um die
 * Bilder-Markierung aufzuheben).
 */
export const BlockMarks = Extension.create({
  name: 'blockMarks',
  addOptions: () => ({ onMark: null }),
  addProseMirrorPlugins() {
    const { onMark } = this.options;
    return [new Plugin({
      key,
      view: () => ({
        update(view) {
          const sel = view.state.selection;
          const old = view.dom.querySelectorAll('.lm-block-marked');
          if (!old.length && !(sel instanceof BlockSelection)) return;
          // Am Absatz o. Ä. sähe ProseMirror die Klasse als fremde Änderung, läse den Text neu ein und höbe
          // dabei die Markierung auf – darum wie ProseMirror selbst: ohne Beobachtung ändern.
          const obs = view.domObserver;
          obs?.stop?.();
          try {
            old.forEach((el) => el.classList.remove('lm-block-marked'));
            if (sel instanceof BlockSelection) for (const p of sel.positions) view.nodeDOM(p)?.classList?.add('lm-block-marked');
          } finally {
            obs?.start?.();
          }
        },
      }),
      props: {
        // Tippen ersetzt keine Markierung aus mehreren Bausteinen (zu leicht versehentlich).
        handleTextInput: (view) => view.state.selection instanceof BlockSelection,
        handleKeyDown(view, event) {
          if (event.key !== 'Escape' || !(view.state.selection instanceof BlockSelection)) return false;
          view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(view.state.selection.from + 1))));
          return true;
        },
        handleDOMEvents: {
          mousedown(view, event) {
            if (event.button !== 0 || !view.editable) return false;
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (!at) return false;
            const { doc } = view.state;
            const top = topBlockAt(doc, at.inside >= 0 ? at.inside : at.pos);
            if (top === null) return false;
            const node = doc.nodeAt(top);
            const ctrl = event.ctrlKey || event.metaKey;
            // Umschalt allein nur bei Bausteinen ohne Text (Bild, Formel, Schreibfeld …) – im Text und in
            // Tabellen bleibt er die Text- bzw. Zellauswahl. Strg+Umschalt gilt überall.
            const range = event.shiftKey && (ctrl || node.isAtom);
            if (ctrl || range) {
              if (event.altKey) return false;
              // Bild in Kasten/Spalten/Tabelle: das markiert die Bilder-Markierung (draw.io).
              if (at.inside >= 0 && at.inside !== top && doc.nodeAt(at.inside)?.type.name === 'image') return false;
              const sel = range ? extendBlocks(view.state, top) : toggleBlock(view.state, top);
              if (!sel) return false;
              event.preventDefault();
              // Erst fokussieren: Der Fokus setzt sonst die Auswahl aus dem DOM (Schreibmarke) zurück.
              view.focus();
              const tr = view.state.tr.setSelection(sel);
              onMark?.(tr);
              view.dispatch(tr);
              return true;
            }
            // Am Rand einer Tabelle angeklickt: die ganze Tabelle wählen (wie ⠿).
            if (node.type.name === 'table' && !event.shiftKey && !event.altKey) {
              const r = view.nodeDOM(top)?.getBoundingClientRect?.();
              const edge = r && (event.clientX - r.left < EDGE_PX || r.right - event.clientX < EDGE_PX || event.clientY - r.top < EDGE_PX || r.bottom - event.clientY < EDGE_PX);
              if (!edge) return false;
              event.preventDefault();
              view.focus();
              view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, top)));
              return true;
            }
            return false;
          },
        },
      },
    })];
  },
});
