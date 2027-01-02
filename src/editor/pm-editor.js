// ==================== DOKUMENT-EDITOR AUF TIPTAP (Phase 9.4) ====================
//
// Die Fläche, ohne Leiste und Dialoge: Der Gastgeber (in LearningModules
// docspec-tiptap.js) bekommt die Änderungen als Spec und ruft Befehle auf. Gespeichert
// wird weiter die Spec (pm-convert.js), bis Phase 9.5 das Format umstellt.

import {
  Editor, Extension, Fragment, DOMSerializer, NodeSelection, Plugin, PluginKey, PmNode, Slice, TextSelection, InputRule,
  history, undo, redo, gapCursor, dropCursor, tableEditing, goToNextCell, isInTable,
  addRowBefore, addRowAfter, addColumnBefore, addColumnAfter, deleteRow, deleteColumn, deleteTable, mergeCells, splitCell, TableMap, CellSelection,
} from '../vendor/tiptap/tiptap.mjs';
import { KARO_MAX_WIDTH_CM, karoHeightCm, INLINE_MATH_SOURCE, latexToMathml, tableLineStyle, TEXT_WIDTH_CM, equalWidths, parseSlashCommand, parseUnicodeEscape, headingNumber, tocHtml, areaPagesLabel } from '../doc/docspec.js';
import { widgetHtml } from '../doc/docspec-html.js';
import { isInlinePaste, pasteToSpec } from '../doc/paste.js';
import { LOCAL_IMG, replaceLocalImages, drawWmf } from '../doc/rtf-images.js';
import { pmExtensions, updateCellImages } from '../doc/pm-tiptap.js';
import { pmToSpec, specToPm, textToInline } from '../doc/pm-convert.js';
import { pmToMarkdown } from '../doc/pm-markdown.js';
import { missingIds } from './pm-ids.js';
import { deleteInLine } from './pm-delete.js';
import { splitTableCell } from './table-split.js';
import { linkPlan } from './pm-link.js';
import { penSelects } from '../util/dom.js';
import { BlockMarks, BlockSelection, groupTr, ungroupTr, markedBlocks } from './pm-block-marks.js';

const ATOMS = ['image', 'group', 'formula', 'karo', 'spacer', 'pagebreak', 'toc', 'quiz', 'lab', 'include', 'rawBlock'];
const BAR = [['up', '↑', 'Nach oben'], ['down', '↓', 'Nach unten'], ['dup', '⧉', 'Verdoppeln'], ['edit', '✏️', 'Bearbeiten'], ['del', '✕', 'Entfernen']];
/**
 * Auswahl aus Absätzen und Listen gemischt (z. B. eingefügte Liste, deren erster Punkt zum Absatz
 * wurde): alles zu EINER Liste der Art `listType` – Tiptaps toggleList würde die Liste auflösen.
 * Die Art (1./a)/i., Beginn) übernimmt sie von der ersten Liste dieser Art. Sonst null.
 */
export function unifyList(state, listType) {
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to);
  if (!range || range.endIndex - range.startIndex < 2) return null;
  const kids = [];
  for (let i = range.startIndex; i < range.endIndex; i++) kids.push(range.parent.child(i));
  const LISTS = ['bulletList', 'orderedList'];
  if (!kids.every((n) => n.type.name === 'paragraph' || LISTS.includes(n.type.name))) return null;
  if (kids.every((n) => n.type.name === listType)) return null; // schon ganz diese Liste: umschalten wie gewohnt
  const { schema } = state;
  const items = [];
  for (const n of kids) {
    if (n.type.name === 'paragraph') items.push(schema.nodes.listItem.create(null, n));
    else n.forEach((item) => items.push(item));
  }
  const model = kids.find((n) => n.type.name === listType);
  const list = schema.nodes[listType].create(model ? model.attrs : null, items);
  if (!range.parent.canReplace(range.startIndex, range.endIndex, Fragment.from(list))) return null;
  const tr = state.tr.replaceWith(range.start, range.end, list);
  return tr.setSelection(TextSelection.between(tr.doc.resolve(range.start + 1), tr.doc.resolve(range.start + list.nodeSize - 1)));
}

/**
 * SVG aus der Zwischenablage als Datei, sonst null. Erst aus dem Einfügen-Ereignis, dann über
 * navigator.clipboard.read() (Chrome: fragt beim ersten Mal nach der Erlaubnis). LibreOffice Draw legt
 * beim Kopieren ein SVG der markierten Grafik ab – unter Windows als „image/svg+xml“.
 */
async function svgFromClipboard(data) {
  const asFile = (text) => (text && /<svg[\s>]/i.test(text) ? new File([text], 'zeichnung.svg', { type: 'image/svg+xml' }) : null);
  const direct = [...(data?.types || [])].find((t) => t.startsWith('image/svg+xml'));
  if (direct) {
    const f = asFile(data.getData(direct));
    if (f) return f;
  }
  if (!navigator.clipboard?.read) return null;
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith('image/svg+xml'));
      if (type) return asFile(await (await item.getType(type)).text());
    }
  } catch (_) { /* keine Erlaubnis oder nicht unterstützt: dann das PNG */ }
  return null;
}

const blockOfNode = (node) => pmToSpec({ type: 'doc', content: [node.toJSON()] }).content[0];

const BlockIds = Extension.create({
  name: 'blockIds',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('blockIds'),
      appendTransaction(trs, _old, state) {
        if (!trs.some((t) => t.docChanged)) return null;
        const changes = missingIds(state.doc);
        if (!changes.length) return null;
        const { tr } = state;
        for (const c of changes) tr.setNodeAttribute(c.pos, 'id', c.id);
        return tr.setMeta('addToHistory', false);
      },
    })];
  },
});

/**
 * Slash-Commands („/befehl …“ allein in einem Absatz, Enter fügt den Baustein ein): Befehlstabelle
 * und Werte-Auswertung stehen in docspec.js (parseSlashCommand), gemeinsam mit docspec-editor.js in
 * LearningModules; hier nur das Auslösen. `/quiz` bleibt ohne Vorgabe – diese Fläche kennt keine
 * Dialoge (s. Kopf der Datei), die Quiz-Auswahl liegt beim Gastgeber (➕-Menü).
 */
function handleSlashCommand(editor) {
  const { state, view } = editor;
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type.name !== 'paragraph') return false;
  const cmd = parseSlashCommand($from.parent.textContent);
  if (!cmd) return false;
  const from = $from.before();
  const to = $from.after();
  if (cmd.escaped !== undefined) {
    // „//write“ → wörtlich „/write“, kein Kommando; Enter noch einmal drücken geht normal weiter.
    const text = cmd.escaped ? state.schema.text(cmd.escaped) : null;
    const tr = state.tr.replaceWith(from, to, state.schema.nodes.paragraph.create(null, text));
    view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(from + 1), 1)));
    return true;
  }
  if (!cmd.built) return false; // quiz: keine Vorgabe möglich, hier kein Dialog – Enter bleibt normal
  const nodes = specToPm({ content: [cmd.built] }).content.map((j) => PmNode.fromJSON(state.schema, j));
  const tr = state.tr.replaceWith(from, to, Fragment.fromArray(nodes));
  tr.setSelection(nodes[0].isAtom ? NodeSelection.create(tr.doc, from) : TextSelection.near(tr.doc.resolve(from + 1)));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/**
 * „U+03A6“ direkt vor der Schreibmarke, Enter → „Φ“ (parseUnicodeEscape in docspec.js). Ein
 * gewöhnliches Zeichen mit den Formatierungen davor; Strg+Z holt „U+03A6“ zurück.
 */
function handleUnicodeEscape(editor) {
  const { state, view } = editor;
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  const before = $from.parent.textBetween(0, $from.parentOffset, null, '￼');
  const hit = parseUnicodeEscape(before);
  if (!hit) return false;
  const from = $from.pos - hit.length;
  view.dispatch(state.tr.insertText(hit.char, from, $from.pos).scrollIntoView());
  return true;
}

/**
 * Mehrere Bilder markieren (für „📐 In draw.io übereinanderlegen“): Umschalt+Klick markiert alle Bilder vom
 * gewählten bzw. zuletzt markierten bis zum angeklickten, Strg+Klick (Mac: ⌘) schaltet ein Bild dazu oder weg.
 * Ein Klick ohne Taste hebt die Markierung auf. Die Positionen wandern mit jeder Änderung mit; sichtbar als
 * Klasse lm-img-marked am Bild.
 */
const markKey = new PluginKey('lmImageMarks');
const ImageMarks = Extension.create({
  name: 'imageMarks',
  addProseMirrorPlugins() {
    const isImage = (doc, pos) => doc.nodeAt(pos)?.type.name === 'image';
    return [new Plugin({
      key: markKey,
      state: {
        init: () => [],
        apply(tr, marks, _old, state) {
          const meta = tr.getMeta(markKey);
          if (meta) return meta.filter((pos) => isImage(state.doc, pos)).sort((a, b) => a - b);
          if (!tr.docChanged || !marks.length) return marks;
          return marks.map((pos) => tr.mapping.mapResult(pos, 1)).filter((r) => !r.deleted).map((r) => r.pos).filter((pos) => isImage(state.doc, pos));
        },
      },
      view: () => ({
        update(view) {
          const marks = markKey.getState(view.state) || [];
          view.dom.querySelectorAll('.lm-img-marked').forEach((el) => el.classList.remove('lm-img-marked'));
          for (const pos of marks) view.nodeDOM(pos)?.classList?.add('lm-img-marked');
        },
      }),
      props: {
        // Schon beim Drücken: Klicks auf (verschiebbare) Bilder fängt ProseMirror sonst selbst ab.
        handleDOMEvents: {
          mousedown(view, event) {
            if (event.button !== 0) return false;
            const marks = markKey.getState(view.state) || [];
            const multi = event.shiftKey || event.ctrlKey || event.metaKey;
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            // Bilder der obersten Ebene markiert BlockMarks (pm-block-marks.js) – zusammen mit Tabellen usw.
            const nodePos = at && at.inside >= 0 && isImage(view.state.doc, at.inside) && view.state.doc.resolve(at.inside).depth > 0 ? at.inside : null;
            if (!multi || nodePos === null) {
              if (marks.length && !multi) view.dispatch(view.state.tr.setMeta(markKey, []));
              return false;
            }
            const { selection, doc } = view.state;
            // Ausgangsbild: das zuletzt markierte oder das gewählte
            const start = marks.length ? marks[marks.length - 1] : (selection instanceof NodeSelection && selection.node.type.name === 'image' ? selection.from : null);
            let next;
            if (event.shiftKey && start !== null) {
              const [x, y] = start < nodePos ? [start, nodePos] : [nodePos, start];
              const range = [];
              doc.nodesBetween(x, y + doc.nodeAt(y).nodeSize, (n, p) => { if (n.type.name === 'image') { range.push(p); return false; } return true; });
              next = [...new Set([...marks, ...range])];
            } else {
              const base = marks.length ? marks : (start !== null ? [start] : []);
              next = base.includes(nodePos) ? base.filter((p) => p !== nodePos) : [...base, nodePos];
            }
            event.preventDefault();
            view.dispatch(view.state.tr.setMeta(markKey, next));
            return true;
          },
        },
      },
    })];
  },
});
/** Markierte Bilder (Positionen, aufsteigend). */
const imageMarks = (state) => markKey.getState(state) || [];

/** Felder einer Tiptap-Erweiterung: Tastenkürzel und was ProseMirror mitbringt. */
const Basics = Extension.create({
  name: 'basics',
  addProseMirrorPlugins() {
    // allowTableNodeSelection: ⠿ bzw. ein Klick auf den Rand wählt die Tabelle als Ganzes (Rahmen, Entf löscht sie) – sonst würde daraus eine Zellauswahl.
    return [history(), gapCursor(), dropCursor({ color: 'var(--accent, #2563eb)' }), tableEditing({ allowTableNodeSelection: true })];
  },
  addKeyboardShortcuts() {
    const mark = (name) => () => this.editor.commands.toggleMark(name);
    // Hoch- und Tiefstellung schließen sich aus: beim Einschalten die andere entfernen.
    const script = (name, other) => () => this.editor.chain().focus().unsetMark(other).toggleMark(name).run();
    return {
      'Mod-z': () => undo(this.editor.state, this.editor.view.dispatch),
      'Mod-y': () => redo(this.editor.state, this.editor.view.dispatch),
      'Shift-Mod-z': () => redo(this.editor.state, this.editor.view.dispatch),
      'Mod-b': mark('bold'),
      'Mod-i': mark('italic'),
      'Mod-u': mark('underline'),
      // Hoch-/Tiefstellen: Strg+H bzw. Strg+T (Chrome/Firefox geben Strg+T nicht her – dann Strg+# wie in Word)
      'Mod-h': script('superscript', 'subscript'),
      'Mod-t': script('subscript', 'superscript'),
      'Mod-#': script('subscript', 'superscript'),
      'Shift-Enter': () => this.editor.commands.insertContent({ type: 'hardBreak' }),
      Enter: () => handleUnicodeEscape(this.editor) || handleSlashCommand(this.editor) || this.editor.commands.splitListItem('listItem'),
      Tab: () => goToNextCell(1)(this.editor.state, this.editor.view.dispatch) || this.editor.commands.sinkListItem('listItem'),
      'Shift-Tab': () => goToNextCell(-1)(this.editor.state, this.editor.view.dispatch) || this.editor.commands.liftListItem('listItem'),
      // Wie in Word: Text unter einer leeren Überschrift rückt in deren Zeile – die Überschrift
      // (z. B. „1.1“ einer Aufgabe) bleibt, statt gelöscht zu werden.
      // Eine Auswahl bis ans Zeilenende (auch über „(6 P)“) löscht nur in der Zeile.
      Backspace: () => emptyCodeToParagraph(this.editor) || deleteInLine(this.editor) || joinIntoEmptyHeading(this.editor, -1),
      Delete: () => deleteInLine(this.editor) || joinIntoEmptyHeading(this.editor, 1),
      // Aus einem Code-Block heraus (z. B. allein in einer Tabellenzelle): ↓ am Ende bzw. ↑ am Anfang
      // legt dahinter/davor einen Absatz an, wenn dort keiner ist; Rücktaste im leeren Code macht ihn zum Absatz.
      ArrowDown: () => leaveCode(this.editor, 1),
      ArrowUp: () => leaveCode(this.editor, -1),
      'Alt-ArrowUp': () => moveBlock(this.editor, -1),
      'Alt-ArrowDown': () => moveBlock(this.editor, 1),
    };
  },
});

/**
 * Backspace am Anfang eines Absatzes hinter einer leeren Überschrift (dir -1)
 * bzw. Entf in einer leeren Überschrift vor einem Absatz (dir 1): Der Text des
 * Absatzes wird zum Titel der Überschrift. ProseMirror würde sonst die leere
 * Überschrift löschen – und mit ihr die Aufgabe. Sonst false (normales Verhalten).
 */
export function joinIntoEmptyHeading(editor, dir) {
  const { state } = editor;
  const { selection } = state;
  if (!selection.empty) return false;
  const $p = selection.$from;
  const here = $p.parent;
  if (dir < 0 ? $p.parentOffset !== 0 || here.type.name !== 'paragraph' : here.type.name !== 'heading' || here.content.size !== 0) return false;
  const index = $p.index($p.depth - 1);
  const container = $p.node($p.depth - 1);
  const other = container.maybeChild(index + dir);
  if (!other) return false;
  const [heading, para] = dir < 0 ? [other, here] : [here, other];
  if (heading.type.name !== 'heading' || heading.content.size !== 0 || para.type.name !== 'paragraph') return false;
  const headingPos = dir < 0 ? $p.before() - heading.nodeSize : $p.before();
  const tr = state.tr.replaceWith(headingPos, headingPos + heading.nodeSize + para.nodeSize, heading.type.create(heading.attrs, para.content));
  tr.setSelection(TextSelection.create(tr.doc, headingPos + 1));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** Der Baustein an der Auswahl: gewählter Baustein, sonst der Block der Schreibmarke (auf der Ebene seines Behälters). */
// `cells`: auch in einer Tabellenzelle (Einfügen: eine Tabelle in der Tabelle) – Verschieben und
// Verdoppeln meinen dagegen die ganze Tabelle.
function currentBlock(state, { cells = false } = {}) {
  const { selection, doc } = state;
  if (selection instanceof NodeSelection && selection.node.isBlock) return { pos: selection.from, node: selection.node };
  const $p = selection.$from;
  const holders = cells ? ['doc', 'box', 'solution', 'column', 'orientation', 'tableCell', 'tableHeader'] : ['doc', 'box', 'solution', 'column', 'orientation'];
  for (let d = $p.depth; d > 0; d--) {
    const parent = $p.node(d - 1).type.name;
    if (holders.includes(parent)) return { pos: $p.before(d), node: $p.node(d) };
  }
  return doc.childCount ? { pos: 0, node: doc.child(0) } : null;
}

/**
 * Schreibmarke ganz am Ende (dir 1) bzw. Anfang (dir -1) eines Code-Blocks, der der letzte bzw. erste in
 * seinem Behälter ist: Absatz dahinter/davor anlegen – sonst käme man nie heraus (Code allein in einer Zelle).
 */
function leaveCode(editor, dir) {
  const { state, view } = editor;
  const { selection } = state;
  if (!selection.empty) return false;
  const $c = selection.$from;
  const code = $c.parent;
  if (code.type.name !== 'codeBlock' || $c.depth < 1) return false;
  if (dir > 0 ? $c.parentOffset !== code.content.size : $c.parentOffset !== 0) return false;
  const holder = $c.node($c.depth - 1);
  const index = $c.index($c.depth - 1);
  if (dir > 0 ? index !== holder.childCount - 1 : index !== 0) return false;
  // Nur in Behältern für Bausteine – sonst entscheidet ProseMirror selbst.
  if (!['doc', 'tableCell', 'tableHeader', 'box', 'solution', 'column', 'orientation'].includes(holder.type.name)) return false;
  const at = dir > 0 ? $c.after() : $c.before();
  const para = state.schema.nodes.paragraph.create();
  if (!holder.canReplaceWith(dir > 0 ? index + 1 : index, dir > 0 ? index + 1 : index, para.type)) return false;
  const tr = state.tr.insert(at, para);
  tr.setSelection(TextSelection.create(tr.doc, at + 1));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** Rücktaste in einem leeren Code-Block: wird ein leerer Absatz (Tabellenzelle bleibt gültig). */
function emptyCodeToParagraph(editor) {
  const { state, view } = editor;
  const $c = state.selection.$from;
  if (!state.selection.empty || $c.parent.type.name !== 'codeBlock' || $c.parent.content.size) return false;
  view.dispatch(state.tr.setBlockType($c.before(), $c.after(), state.schema.nodes.paragraph));
  return true;
}

/** Baustein an der Auswahl um eins nach oben oder unten, innerhalb seines Behälters. */
function moveBlock(editor, dir) {
  const { state, view } = editor;
  const cur = currentBlock(state);
  if (!cur) return false;
  const $pos = state.doc.resolve(cur.pos);
  const parent = $pos.parent;
  const index = $pos.index();
  const other = index + dir;
  if (other < 0 || other >= parent.childCount) return false;
  const tr = state.tr.delete(cur.pos, cur.pos + cur.node.nodeSize);
  const target = dir < 0 ? cur.pos - parent.child(other).nodeSize : cur.pos + parent.child(other).nodeSize;
  tr.insert(target, cur.node);
  tr.setSelection(cur.node.isAtom ? NodeSelection.create(tr.doc, target) : TextSelection.near(tr.doc.resolve(target + 1)));
  view.dispatch(tr.scrollIntoView());
  return true;
}

/**
 * Lösung (Behälter mit Text): eigene Leiste beim Darüberfahren – nach oben/unten, verdoppeln, entfernen und
 * „danach weiterschreiben“ (ein leerer Absatz dahinter). Beginnt bzw. endet sie mit einem Baustein ohne
 * Schreibmarke (Zeichenrahmen, Bild …), legt „↵ Text oben/unten“ dort einen Absatz in der Lösung an. „Lösung:“ antippen wählt sie als Ganzes
 * (dann gehen auch Strg+X/C/V und Ziehen). Feedback: Hinter einer Lösung kam man schlecht weiter.
 */
function solutionView({ node, getPos, editor }) {
  const dom = document.createElement('div');
  dom.className = 'ds-pm-solution ds-pm-container';
  const contentDOM = document.createElement('div');
  contentDOM.className = 'ds-pm-solution-body';
  const bar = document.createElement('div');
  bar.className = 'ds-wbar ds-pm-cbar';
  bar.contentEditable = 'false';
  const act = (what) => {
    const pos = getPos();
    const { state } = editor;
    const cur = state.doc.nodeAt(pos);
    if (!cur) return;
    const end = pos + cur.nodeSize;
    const $pos = state.doc.resolve(pos);
    const parent = $pos.parent;
    const index = $pos.index();
    let tr = state.tr;
    if (what === 'del') tr = tr.delete(pos, end);
    else if (what === 'dup') tr = tr.insert(end, cur.copy(cur.content)).setSelection(TextSelection.near(tr.doc.resolve(end + 1)));
    else if (what === 'first' || what === 'last') {
      const at = what === 'first' ? pos + 1 : end - 1;
      tr = tr.insert(at, state.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, at + 1));
    } else if (what === 'after') {
      const para = state.schema.nodes.paragraph.create();
      tr = tr.insert(end, para);
      tr.setSelection(TextSelection.create(tr.doc, end + 1));
    } else {
      const other = index + (what === 'up' ? -1 : 1);
      if (other < 0 || other >= parent.childCount) return;
      tr = tr.delete(pos, end);
      const target = what === 'up' ? pos - parent.child(other).nodeSize : pos + parent.child(other).nodeSize;
      tr.insert(target, cur);
      tr.setSelection(NodeSelection.create(tr.doc, target));
    }
    editor.view.dispatch(tr.scrollIntoView());
    editor.view.focus();
  };
  const buttons = {};
  for (const [what, label, title] of [['up', '↑', 'Lösung nach oben'], ['down', '↓', 'Lösung nach unten'], ['dup', '⧉', 'Lösung verdoppeln'],
    ['first', '↵ Text oben', 'Text am Anfang der Lösung schreiben (neuer Absatz)'], ['last', '↵ Text unten', 'Text am Ende der Lösung schreiben (neuer Absatz)'],
    ['after', '↵ danach', 'Hinter der Lösung weiterschreiben (neuer Absatz)'], ['del', '✕', 'Lösung entfernen']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); act(what); });
    bar.appendChild(b);
    buttons[what] = b;
  }
  // Wo schon Text steht, reicht die Schreibmarke: Knöpfe nur neben Bausteinen (und in einer leeren Lösung nur oben).
  const paint = (cur) => {
    buttons.first.hidden = !!cur.firstChild?.isTextblock;
    buttons.last.hidden = !cur.lastChild || cur.lastChild.isTextblock;
  };
  paint(node);
  dom.append(bar, contentDOM);
  // „Lösung:“ (oberhalb des Textes) wählt den ganzen Baustein.
  dom.addEventListener('mousedown', (e) => {
    if (e.target !== dom || e.offsetY > contentDOM.offsetTop) return;
    e.preventDefault();
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, getPos())));
    editor.view.focus();
  });
  return {
    dom,
    contentDOM,
    update: (next) => { if (next.type !== node.type) return false; paint(next); return true; },
    stopEvent: (e) => !!e.target.closest?.('.ds-pm-cbar'),
    ignoreMutation: (m) => !contentDOM.contains(m.target) && m.type !== 'selection',
  };
}

/** Baustein am Stück: sieht aus wie in der Vorschau; wählen, ziehen, per Doppelklick bearbeiten. */
function atomView(host) {
  return ({ node, getPos, editor }) => {
    let current = node;
    let bar = null;
    let liveQuiz = null; // { id, box }: das laufende Quiz bleibt beim Neuzeichnen stehen
    const dom = document.createElement('div');
    const paint = () => {
      const t = document.createElement('div');
      t.innerHTML = widgetHtml(blockOfNode(current));
      const w = t.firstElementChild;
      dom.className = w.className;
      if (bar) dom.classList.add('ds-widget-selected');
      // Bild „neben dem Text“ (z. B. QR-Code eines Kurzlinks): auch beim Bearbeiten neben den Absätzen danach.
      const float = current.type.name === 'image' ? blockOfNode(current).float : null;
      const side = ['left', 'right'].includes(float) ? float : null;
      if (side) dom.classList.add(`ds-widget-float-${side}`);
      dom.title = w.title;
      dom.contentEditable = 'false';
      dom.dataset.pmAtom = current.type.name;
      dom.replaceChildren(...w.childNodes);
      // Inhaltsverzeichnis: Einträge aus den Überschriften des ganzen Dokuments, nicht nur aus sich selbst.
      if (current.type.name === 'toc') {
        const toc = dom.querySelector('.ds-toc');
        if (toc) toc.outerHTML = tocHtml(blockOfNode(current), pmToSpec(editor.getJSON()));
      }
      // Quiz: läuft im Baustein (Gastgeber, z. B. LearningModules), mit ✏️ in den Quiz-Editor.
      if (current.type.name === 'quiz' && host.quizView) {
        const box = dom.querySelector('.ds-quiz');
        const block = blockOfNode(current);
        if (box && liveQuiz?.id === block.module) box.replaceWith(liveQuiz.box);
        else if (box && block.module) { liveQuiz = { id: block.module, box }; host.quizView(box, block); }
      }
    };
    paint();
    // Überschriften geändert: das Verzeichnis nachziehen (gebündelt, nicht bei jedem Tastendruck).
    let tocTimer = null;
    const onDocUpdate = () => { clearTimeout(tocTimer); tocTimer = setTimeout(paint, 400); };
    if (node.type.name === 'toc') editor.on('update', onDocUpdate);
    const select = () => editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, getPos())));
    const act = (what) => {
      select();
      // Dialog darüber: Tastatur und Einfügen gehören ihm, nicht dem markierten Baustein im Editor (sonst ersetzt Strg+V ihn).
      if (what === 'edit') { editor.view.dom.blur(); host.editBlock?.(blockOfNode(current), applyAt(editor, getPos)); }
      else if (what === 'del') editor.commands.deleteSelection();
      else if (what === 'dup') duplicate(editor);
      else if (what === 'copy') void host.copyImage(blockOfNode(current));
      else moveBlock(editor, what === 'up' ? -1 : 1);
    };
    dom.addEventListener('dblclick', (e) => {
      if (e.target.closest?.('.ds-quiz-slot, .ds-quiz-tools')) return; // im laufenden Quiz: kein Baustein-Dialog
      e.preventDefault();
      act('edit');
    });
    return {
      dom,
      update(next) {
        if (next.type !== current.type) return false;
        current = next;
        paint();
        if (bar) { dom.appendChild(bar); addGrips(dom, current, editor, getPos, host); }
        return true;
      },
      selectNode() {
        dom.classList.add('ds-widget-selected');
        bar = document.createElement('div');
        bar.className = 'ds-wbar';
        bar.contentEditable = 'false';
        const copy = current.type.name === 'image' && host.copyImage ? [['copy', '📋', 'In die Zwischenablage kopieren (z. B. für LibreOffice Draw)']] : [];
        for (const [what, label, title] of [...BAR.slice(0, 3), ...copy, ...BAR.slice(3)]) {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = label;
          b.title = title;
          b.addEventListener('mousedown', (e) => e.preventDefault());
          b.addEventListener('click', (e) => { e.stopPropagation(); act(what); });
          bar.appendChild(b);
        }
        dom.appendChild(bar);
        addGrips(dom, current, editor, getPos, host);
      },
      deselectNode() {
        dom.classList.remove('ds-widget-selected');
        bar?.remove();
        bar = null;
        dom.querySelectorAll('.ds-karo-grip, .ds-img-grips').forEach((g) => g.remove());
      },
      // Im laufenden Quiz bedient man das Quiz – ProseMirror wählt und zieht dort nicht.
      stopEvent: (e) => !!e.target.closest?.('.ds-wbar, .ds-karo-grip, .ds-quiz-slot, .ds-quiz-tools, .ds-quiz-size'),
      ignoreMutation: () => true,
      destroy: () => { clearTimeout(tocTimer); editor.off('update', onDocUpdate); },
    };
  };
}

/** Schreibfeld ziehen: rechter Rand = Breite, unterer Rand = Höhe, im 0,5-cm-Raster. */
function addGrips(dom, node, editor, getPos, host) {
  if (node.type.name === 'image') { addImageGrips(dom, node, editor, getPos, host); return; }
  const karo = dom.querySelector('.ds-karo');
  if (node.type.name !== 'karo' || !karo || dom.querySelector('.ds-karo-grip')) return;
  for (const [dir, title] of [['e', 'Breite ziehen'], ['s', 'Höhe ziehen'], ['se', 'Breite und Höhe ziehen']]) {
    const grip = document.createElement('span');
    grip.className = `ds-karo-grip ds-karo-grip-${dir}`;
    grip.title = title;
    karo.appendChild(grip);
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const lines = Number.isInteger(node.attrs.lines) ? node.attrs.lines : 4;
      const box = karo.getBoundingClientRect();
      const pxPerCm = box.height / karoHeightCm(lines, node.attrs.pattern);
      const step = (px) => Math.round((px / pxPerCm) * 2) / 2;
      let width = node.attrs.width ? step(box.width) : null;
      let height = lines * 0.5;
      const size = Object.assign(document.createElement('span'), { className: 'ds-karo-size' });
      const show = () => { size.textContent = `${width ? `${String(width).replace('.', ',')} cm` : 'ganze Breite'} × ${String(height).replace('.', ',')} cm`; };
      karo.appendChild(size);
      show();
      grip.setPointerCapture(e.pointerId);
      const move = (ev) => {
        if (dir.includes('e')) {
          width = Math.max(1, Math.min(KARO_MAX_WIDTH_CM, step(box.width + ev.clientX - e.clientX)));
          karo.style.width = `${width}cm`;
          karo.style.maxWidth = '100%';
        }
        if (dir.includes('s')) {
          height = Math.max(0.5, Math.min(30, step(box.height + ev.clientY - e.clientY)));
          karo.style.height = `${height}cm`;
        }
        show();
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        size.remove();
        // Bis zum rechten Rand gezogen heißt „ganze Breite“: Das Feld folgt der Vorlage.
        const full = host.fullWidthCm?.() ?? 16.5;
        const attrs = { ...node.attrs, lines: Math.max(1, Math.min(60, Math.round(height * 2))), width: width && width < full ? `${width}cm` : null };
        const pos = getPos();
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, null, attrs));
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
  }
}

/**
 * Gewähltes Bild: Anfasser an den vier Ecken – Ziehen ändert die Größe im Seitenverhältnis (Breite in cm,
 * auf 0,1 cm gerundet). So lässt sich ein Bild kleiner setzen, etwa damit eine Seite weniger nötig ist.
 */
function addImageGrips(dom, node, editor, getPos, host) {
  const img = dom.querySelector('img');
  if (!img || dom.querySelector('.ds-img-grips')) return;
  const box = document.createElement('div');
  box.className = 'ds-img-grips';
  box.contentEditable = 'false';
  dom.appendChild(box);
  const place = () => {
    const d = dom.getBoundingClientRect();
    const r = img.getBoundingClientRect();
    const z = d.width / (dom.offsetWidth || 1) || 1; // Zoom der Fläche
    Object.assign(box.style, { left: `${(r.left - d.left) / z}px`, top: `${(r.top - d.top) / z}px`, width: `${r.width / z}px`, height: `${r.height / z}px` });
  };
  if (img.complete) place(); else img.addEventListener('load', place, { once: true });
  const size = Object.assign(document.createElement('span'), { className: 'ds-img-size' });
  for (const dir of ['nw', 'ne', 'sw', 'se']) {
    const grip = document.createElement('span');
    grip.className = `ds-img-grip ds-img-grip-${dir}`;
    grip.title = 'Ziehen: Bild größer oder kleiner (Seitenverhältnis bleibt)';
    box.appendChild(grip);
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      place();
      const r0 = img.getBoundingClientRect();
      const pxPerCm = r0.width / ((img.offsetWidth || 1) / (96 / 2.54)); // Bildschirm-px je cm, mit Zoom
      const w0 = r0.width / pxPerCm;
      const ratio = r0.height / (r0.width || 1);
      const full = host.fullWidthCm?.() ?? 16.5;
      const sx = dir.includes('e') ? 1 : -1;
      const sy = dir.includes('s') ? 1 : -1;
      let w = w0;
      const show = () => { size.textContent = `${String(w.toFixed(1)).replace('.', ',')} × ${String((w * ratio).toFixed(1)).replace('.', ',')} cm`; };
      box.appendChild(size);
      show();
      grip.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const byX = sx * (ev.clientX - e.clientX) / pxPerCm;
        const byY = sy * (ev.clientY - e.clientY) / pxPerCm / (ratio || 1);
        const d = Math.abs(byX) >= Math.abs(byY) ? byX : byY;
        w = Math.max(1, Math.min(full, Math.round((w0 + d) * 10) / 10));
        img.style.width = `${w}cm`;
        img.style.height = 'auto';
        place();
        show();
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        size.remove();
        if (Math.abs(w - w0) < 0.05) return;
        const attrs = { ...node.attrs, width: `${w}cm` };
        // Feste Höhe (zugeschnitten oder verzerrt): im selben Verhältnis mit
        const h = /^([\d.]+)cm$/.exec(String(node.attrs.height || ''));
        if (h) attrs.height = `${Math.round(Number(h[1]) * (w / w0) * 10) / 10}cm`;
        const pos = getPos();
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, null, attrs));
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
  }
}

/** Formel im Text: gesetzt; Doppelklick macht wieder Text daraus. */
function mathView({ node, getPos, editor }) {
  const dom = document.createElement('span');
  dom.className = 'ds-math';
  dom.contentEditable = 'false';
  const paint = (latex) => {
    try { dom.innerHTML = latexToMathml(latex, false); dom.classList.remove('ds-missing'); }
    catch (_) { dom.textContent = `$${latex}$`; dom.classList.add('ds-missing'); }
  };
  paint(node.attrs.latex);
  dom.addEventListener('dblclick', () => {
    const pos = getPos();
    const { latex } = editor.state.doc.nodeAt(pos).attrs;
    const tr = editor.state.tr.replaceWith(pos, pos + 1, editor.schema.text(`$${latex}`));
    tr.setSelection(TextSelection.create(tr.doc, pos + latex.length + 1));
    editor.view.dispatch(tr);
    editor.view.focus();
  });
  return { dom, update: (next) => (next.type === node.type ? (paint(next.attrs.latex), true) : false), ignoreMutation: () => true };
}

/** Bild im Text: wie ein Zeichen; Doppelklick öffnet den kleinen Dialog (Breite, Zuschneiden, als Baustein). */
function inlineImageView(host) {
  return ({ node, getPos, editor }) => {
    const dom = document.createElement('img');
    dom.className = 'ds-inline-img';
    dom.contentEditable = 'false';
    dom.draggable = false;
    dom.dataset.pmAtom = 'inlineImage';
    const paint = (attrs) => {
      dom.src = attrs.src || '';
      dom.alt = attrs.alt || '';
      dom.style.width = attrs.width || '';
      dom.title = 'Bild im Text – Doppelklick: Größe, Zuschneiden, als eigenes Bild';
    };
    paint(node.attrs);
    dom.addEventListener('dblclick', (e) => {
      e.preventDefault();
      editInlineImage(editor, getPos(), host);
    });
    return {
      dom,
      update: (next) => (next.type === node.type ? (paint(next.attrs), true) : false),
      selectNode: () => dom.classList.add('ProseMirror-selectednode'),
      deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
      ignoreMutation: () => true,
    };
  };
}

/** Dialog des Gastgebers für das Bild im Text an `pos`. */
function editInlineImage(editor, pos, host) {
  const node = editor.state.doc.nodeAt(pos);
  if (node?.type.name !== 'inlineImage' || !host.editInlineImage) return;
  host.editInlineImage({ ...node.attrs }, {
    apply: (attrs) => {
      const cur = editor.state.doc.nodeAt(pos);
      if (cur?.type.name !== 'inlineImage') return;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, null, { ...cur.attrs, ...attrs }));
    },
    remove: () => editor.view.dispatch(editor.state.tr.delete(pos, pos + 1)),
    toBlock: () => inlineToBlock(editor, pos),
  });
}

/** Bild im Text → eigener Bild-Baustein nach dem Absatz (bzw. statt des Absatzes, wenn sonst nichts darin steht). */
function inlineToBlock(editor, pos) {
  const { state } = editor;
  const node = state.doc.nodeAt(pos);
  if (node?.type.name !== 'inlineImage') return false;
  const $pos = state.doc.resolve(pos);
  // Der nächste Behälter, der Bausteine aufnimmt (Dokument, Zelle, Spalte …).
  let d = $pos.depth;
  while (d > 0 && !$pos.node(d - 1).type.contentMatch.matchType(state.schema.nodes.image)) d--;
  if (d < 1) return false;
  const width = node.attrs.width && /cm$/.test(node.attrs.width) ? node.attrs.width : null;
  const image = state.schema.nodes.image.create({ src: node.attrs.src, ...(node.attrs.alt ? { alt: node.attrs.alt } : {}), ...(width ? { width } : {}) });
  const para = $pos.node(d);
  const tr = state.tr;
  if (para.content.size === node.nodeSize) tr.replaceWith($pos.before(d), $pos.after(d), image);
  else {
    tr.insert($pos.after(d), image);
    tr.delete(pos, pos + 1);
  }
  editor.view.dispatch(tr);
  return true;
}

const lengthCss = (v) => (typeof v === 'number' ? `${v}cm` : v) || '';

/** Feste Spaltenbreiten einer Tabelle in cm – oder null, wenn eine Spalte keine feste Breite hat. */
function tableColumnsCm(node, cols) {
  const w = Array.isArray(node.attrs.widths) ? node.attrs.widths : [];
  const out = [];
  for (let i = 0; i < cols; i++) {
    const m = /^([\d.]+)\s*(cm|mm)?$/.exec(String(w[i] ?? '').trim());
    if (!m || !Number(m[1])) return null;
    out.push(m[2] === 'mm' ? Number(m[1]) / 10 : Number(m[1]));
  }
  return out.length ? out : null;
}

/**
 * Tabellenzeile wie gewohnt, aber die Zeilenhöhe, die tableView an das <tr> schreibt, ist kein
 * Tippen. Sonst zeichnete ProseMirror die Zeilen neu, tableView setzte die Höhe wieder … – eine
 * Tabelle mit festen Zeilenhöhen (heights) ließ die Seite hängen.
 */
function tableRowView({ node }) {
  const { dom, contentDOM } = DOMSerializer.renderSpec(document, node.type.spec.toDOM(node));
  return {
    dom,
    contentDOM,
    update: (next) => next.type === node.type && JSON.stringify(next.attrs) === JSON.stringify(node.attrs),
    ignoreMutation: (m) => m.type === 'attributes' && m.target === dom,
  };
}

/** Tabelle: Linien, Breite, Lage und Spaltenbreiten aus den Feldern; Spalten und Zeilen am Rand ziehen. */
function tableView({ node, getPos, editor }) {
  let current = node;
  const dom = document.createElement('table');
  dom.dataset.pm = 'table';
  const colgroup = document.createElement('colgroup');
  const body = document.createElement('tbody');
  dom.append(colgroup, body);
  const paint = () => {
    dom.setAttribute('style', /style="([^"]*)"/.exec(tableLineStyle(current.attrs))?.[1] || '');
    const { widths } = current.attrs;
    colgroup.replaceChildren(...(Array.isArray(widths) ? widths : []).map((w) => {
      const col = document.createElement('col');
      if (w) col.style.width = lengthCss(w);
      return col;
    }));
    const { heights } = current.attrs;
    [...body.children].forEach((tr, r) => { tr.style.height = lengthCss(Array.isArray(heights) ? heights[r] : ''); });
    // Alle Spalten fest → so breit wie ihre Summe, sonst füllt die Tabelle die Zeile (wie Vorschau und Druck).
    dom.classList.toggle('ds-header-col', current.attrs.headerColumn === true);
    const cols = TableMap.get(current).width;
    dom.classList.toggle('ds-table-fixed', cols > 0 && Array.isArray(widths) && widths.length >= cols && widths.slice(0, cols).every((w) => !!lengthCss(w)));
  };
  paint();
  queueMicrotask(paint); // die Zeilen setzt ProseMirror erst nach dem Anlegen

  const EDGE = 5;
  /** Rand unter dem Zeiger: { dir: 'col' | 'row', index } oder null. */
  const edgeAt = (e) => {
    const cell = e.target.closest?.('td, th');
    if (!cell || !dom.contains(cell)) return null;
    const r = cell.getBoundingClientRect();
    if (r.right - e.clientX <= EDGE && r.right - e.clientX >= -EDGE) {
      const tablePos = getPos();
      const map = TableMap.get(editor.state.doc.nodeAt(tablePos));
      const rect = map.findCell(editor.view.posAtDOM(cell, 0) - tablePos - 2);
      return { dir: 'col', index: rect.right - 1, cols: map.width };
    }
    if (r.bottom - e.clientY <= EDGE && r.bottom - e.clientY >= -EDGE) {
      return { dir: 'row', index: [...body.children].indexOf(cell.parentElement) + (cell.rowSpan || 1) - 1 };
    }
    return null;
  };
  dom.addEventListener('pointermove', (e) => {
    if (e.buttons) return;
    const edge = edgeAt(e);
    dom.style.cursor = !edge ? '' : edge.dir === 'col' ? 'col-resize' : 'row-resize';
  });
  dom.addEventListener('mousedown', (e) => {
    const edge = edgeAt(e);
    if (!edge) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const pxPerCm = 96 / 2.54;
    const zoom = dom.getBoundingClientRect().width / (dom.offsetWidth || 1);
    if (edge.dir === 'col' && edge.index === edge.cols - 1) {
      // Äußerer rechter Rand: die ganze Tabelle – alle Spalten im gleichen Verhältnis.
      while (colgroup.children.length < edge.cols) colgroup.appendChild(document.createElement('col'));
      const startCm = [...colgroup.children].slice(0, edge.cols).map((c) => c.getBoundingClientRect().width / zoom / pxPerCm);
      const startTotal = startCm.reduce((a, b) => a + b, 0) || 1;
      let widths = null;
      const move = (ev) => {
        const factor = Math.max(0.2, (startTotal + (ev.clientX - startX) / zoom / pxPerCm) / startTotal);
        widths = startCm.map((w) => `${Math.max(0.3, Math.round(w * factor * 20) / 20)}cm`);
        dom.classList.add('ds-table-fixed');
        dom.style.width = '';
        widths.forEach((w, i) => { colgroup.children[i].style.width = w; });
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (!widths) return;
        editor.view.dispatch(editor.state.tr.setNodeAttribute(getPos(), 'widths', widths).setNodeAttribute(getPos(), 'width', null));
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
      return;
    }
    if (edge.dir === 'col') {
      // Alle Spalten messen: Fest wird nur, was gezogen wurde; der Rest teilt sich den Platz.
      const was = Array.isArray(current.attrs.widths) ? current.attrs.widths : [];
      while (colgroup.children.length < edge.cols) colgroup.appendChild(document.createElement('col'));
      const startPx = colgroup.children[edge.index].getBoundingClientRect().width;
      let cm = 0;
      const move = (ev) => {
        cm = Math.max(0.5, Math.round(((startPx + ev.clientX - startX) / zoom / pxPerCm) * 10) / 10);
        colgroup.children[edge.index].style.width = `${cm}cm`;
      };
      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        if (!cm) return;
        const widths = Array.from({ length: edge.cols }, (_, i) => was[i] ?? '');
        widths[edge.index] = `${cm}cm`;
        editor.view.dispatch(editor.state.tr.setNodeAttribute(getPos(), 'widths', widths));
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
      return;
    }
    const row = body.children[edge.index];
    const startPx = row.getBoundingClientRect().height;
    const was = Array.isArray(current.attrs.heights) ? current.attrs.heights : [];
    let cm = 0;
    const move = (ev) => {
      cm = Math.max(0.4, Math.round(((startPx + ev.clientY - startY) / zoom / pxPerCm) * 10) / 10);
      row.style.height = `${cm}cm`;
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      if (!cm) return;
      const heights = Array.from({ length: body.children.length }, (_, i) => was[i] ?? '');
      heights[edge.index] = `${cm}cm`;
      editor.view.dispatch(editor.state.tr.setNodeAttribute(getPos(), 'heights', heights));
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }, true);
  return {
    dom,
    contentDOM: body,
    update(next) {
      if (next.type !== current.type) return false;
      current = next;
      queueMicrotask(paint);
      return true;
    },
    // Unsere eigenen Stile an Tabelle, Spalten und Zeilen sind kein Tippen.
    ignoreMutation: (m) => m.type === 'attributes' || m.target === colgroup || colgroup.contains(m.target),
  };
}

/**
 * Spalten nebeneinander: zwischen zwei Spalten ein Griff, um die Breite zu ziehen.
 * Die beiden Nachbarn tauschen Breite, die übrigen Spalten bleiben, wie sie sind
 * (beim ersten Ziehen werden alle Spalten mit ihrer gezeichneten Breite fest).
 */
function columnsView({ node, getPos, editor }) {
  let current = node;
  const dom = document.createElement('div');
  dom.className = 'ds-pm-columns-wrap';
  const contentDOM = document.createElement('div');
  contentDOM.className = 'ds-pm-columns';
  const handles = document.createElement('div');
  handles.className = 'ds-pm-col-handles';
  handles.contentEditable = 'false';
  dom.append(contentDOM, handles);
  const pxPerCm = 96 / 2.54;
  const zoomOf = () => dom.getBoundingClientRect().width / (dom.offsetWidth || 1) || 1;
  const cols = () => [...contentDOM.children].filter((c) => c.classList.contains('ds-pm-column'));
  const layout = () => {
    const list = cols();
    while (handles.children.length > Math.max(0, list.length - 1)) handles.lastChild.remove();
    while (handles.children.length < list.length - 1) {
      const h = document.createElement('div');
      h.className = 'ds-pm-col-handle';
      h.title = 'Ziehen: Spaltenbreite ändern';
      handles.appendChild(h);
    }
    const box = dom.getBoundingClientRect();
    const zoom = zoomOf();
    [...handles.children].forEach((h, i) => {
      const a = list[i].getBoundingClientRect();
      const b = list[i + 1].getBoundingClientRect();
      h.style.left = `${((a.right + b.left) / 2 - box.left) / zoom}px`;
      h.dataset.index = String(i);
    });
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => layout()) : null;
  ro?.observe(contentDOM);
  queueMicrotask(layout);
  handles.addEventListener('mousedown', (e) => {
    const h = e.target.closest('.ds-pm-col-handle');
    if (!h) return;
    e.preventDefault();
    e.stopPropagation();
    const i = Number(h.dataset.index);
    const list = cols();
    const zoom = zoomOf();
    const cssCm = (el) => parseFloat(getComputedStyle(el).width) / pxPerCm;
    const r1 = (v) => Math.round(v * 10) / 10;
    // Inhaltsbreite der Spalten (ohne Rand und Innenabstand) und der Platz der Zeile.
    const start = list.map((c) => r1(cssCm(c)));
    const frame = (c) => (c.offsetWidth - parseFloat(getComputedStyle(c).width)) / pxPerCm;
    const gap = (parseFloat(getComputedStyle(contentDOM).columnGap) || 0) / pxPerCm;
    const avail = cssCm(contentDOM) - gap * (list.length - 1) - list.reduce((s2, c) => s2 + frame(c), 0);
    // Nicht schmaler als die breiteste Tabelle bzw. das breiteste Bild darin – sonst ragte sie in die Nachbarspalte.
    const least = list.map((c) => Math.max(1, r1(Math.max(0, ...[...c.querySelectorAll('table, img')].map((t) => t.getBoundingClientRect().width / zoom / pxPerCm)) + 0.1)));
    const startX = e.clientX;
    let widths = null;
    const move = (ev) => {
      const next = [...start];
      next[i] = Math.max(least[i], r1(start[i] + (ev.clientX - startX) / zoom / pxPerCm));
      // Nur die linke Spalte ändert sich – bis die Zeile voll ist; dann gibt die rechte Nachbarin ab.
      const over = next.reduce((a, b) => a + b, 0) - avail;
      if (over > 0) {
        next[i + 1] = Math.max(least[i + 1], r1(start[i + 1] - over));
        const still = next.reduce((a, b) => a + b, 0) - avail;
        if (still > 0) next[i] = Math.max(least[i], r1(next[i] - still));
      }
      widths = next;
      list.forEach((c, k) => { c.style.flex = `0 0 ${widths[k]}cm`; });
      layout();
    };
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      if (!widths) return;
      const pos = getPos();
      let tr = editor.state.tr;
      let at = pos + 1;
      current.forEach((child, _o, k) => {
        if (widths[k] !== undefined) tr = tr.setNodeAttribute(at, 'width', `${widths[k]}cm`);
        at += child.nodeSize;
      });
      editor.view.dispatch(tr);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });
  return {
    dom,
    contentDOM,
    update(next) {
      if (next.type !== current.type) return false;
      current = next;
      queueMicrotask(layout);
      return true;
    },
    stopEvent: (e) => handles.contains(e.target),
    ignoreMutation: (m) => !contentDOM.contains(m.target) || m.target === contentDOM && m.type === 'attributes',
    destroy: () => ro?.disconnect(),
  };
}

const NUMBERED_ROLES = ['section', 'task', 'subtask'];

/**
 * Überschrift: Abschnitt/Aufgabe/Teilaufgabe bekommen die Nummer als eigenes, nicht editierbares
 * Objekt davor (wie in der Vorschau) – in einem eigenen Innenraum (contentDOM), damit ProseMirror
 * nur den Titel als Text sieht. Der Text selbst kommt wie gehabt aus VIEW.heading (pm-tiptap.js).
 */
function headingView({ node }) {
  const role = node.attrs.role || 'plain';
  const numbered = NUMBERED_ROLES.includes(role);
  const tag = numbered ? { section: 'h2', task: 'h3', subtask: 'h4' }[role] : `h${Math.min(6, (Number(node.attrs.level) || 1) + 1)}`;
  const dom = document.createElement(tag);
  dom.dataset.pm = 'heading';
  dom.dataset.ds = numbered ? role : 'heading';
  let contentDOM = dom;
  let pts = null;
  if (numbered) {
    const num = document.createElement('span');
    num.className = 'ds-num';
    num.contentEditable = 'false';
    dom.appendChild(num);
    contentDOM = document.createElement('span');
    dom.appendChild(contentDOM);
    // Punkte der Aufgabe (Klassenarbeit) – Kontextmenü „Punkte der Aufgabe …“ an der Überschrift.
    pts = document.createElement('span');
    pts.className = 'ds-points';
    pts.contentEditable = 'false';
    dom.appendChild(pts);
  }
  const paintPoints = (n) => {
    if (pts) pts.textContent = Number(n.attrs.points) > 0 ? ` (${String(n.attrs.points).replace('.', ',')} P)` : '';
  };
  paintPoints(node);
  return {
    dom,
    contentDOM,
    // Andere Art (Nummer da/weg): Tiptap baut die Fläche an der Stelle neu.
    update: (next) => {
      if (next.type.name !== 'heading' || NUMBERED_ROLES.includes(next.attrs.role || 'plain') !== numbered) return false;
      paintPoints(next);
      return true;
    },
    // Die Nummer schreibt HeadingNumbers hinein – kein Tippen. Sonst läse ProseMirror das als
    // Bearbeitung, zeichnete die Überschrift neu und die Nummer wäre wieder leer.
    ignoreMutation: (m) => m.type !== 'selection' && (!!dom.querySelector(':scope > .ds-num')?.contains(m.target) || !!pts?.contains(m.target)),
  };
}

/**
 * Eingebundenes Dokument: Seine Überschriften sind für sich gezeichnet und begännen je Dokument wieder bei 1 –
 * hier zählen sie im Blatt weiter wie im Druck und für Schüler.
 */
function numberIncluded(dom, counters) {
  if (dom?.nodeType !== 1) return;
  for (const span of dom.querySelectorAll('.ds-heading > .ds-num')) {
    const role = NUMBERED_ROLES.find((r) => span.parentElement.classList.contains(`ds-${r}`));
    if (!role) continue;
    const label = headingNumber(role, counters);
    if (span.textContent !== label) span.textContent = label;
  }
}

/**
 * Zahlen der Nummern-Objekte aktuell halten: läuft bei jeder Änderung einmal durchs ganze
 * Dokument (wie headingNumber in docspec.js, dieselbe Zählung) – nötig, weil sich die Nummer
 * einer Überschrift ändert, wenn sich eine andere davor einfügt oder verschiebt, nicht nur bei
 * einer Änderung an ihr selbst (das sähe headingView() allein nicht).
 */
const HeadingNumbers = Extension.create({
  name: 'headingNumbers',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('headingNumbers'),
      view: (editorView) => {
        const refresh = () => {
          const counters = [0, 0, 0];
          editorView.state.doc.descendants((node, pos) => {
            if (node.type.name === 'include') { numberIncluded(editorView.nodeDOM(pos), counters); return; }
            if (node.type.name !== 'heading' || !NUMBERED_ROLES.includes(node.attrs.role)) return;
            const label = headingNumber(node.attrs.role, counters);
            const dom = editorView.nodeDOM(pos);
            const span = dom?.nodeType === 1 ? dom.querySelector(':scope > .ds-num') : null;
            if (span && span.textContent !== `${label} `) span.textContent = `${label} `;
          });
        };
        // Nicht nur bei Änderungen am Dokument: Tiptap baut die Überschriften auch ohne solche neu
        // (Node-Views kommen nach dem Start über setProps) – dann wären die Nummern leer.
        refresh();
        queueMicrotask(refresh);
        return { update: refresh };
      },
    })];
  },
});

/** Baustein an `getPos()` durch die neue Fassung (auch mehrere) ersetzen. */
function applyAt(editor, getPos) {
  return (next) => {
    const pos = getPos();
    const old = editor.state.doc.nodeAt(pos);
    const blocks = next === null ? [] : [].concat(next);
    const nodes = specToPm({ content: blocks }).content?.map((j) => PmNode.fromJSON(editor.schema, j)) || [];
    editor.view.dispatch(editor.state.tr.replaceWith(pos, pos + old.nodeSize, nodes));
    editor.view.focus();
  };
}

function duplicate(editor) {
  const cur = currentBlock(editor.state);
  if (!cur) return;
  const at = cur.pos + cur.node.nodeSize;
  const tr = editor.state.tr.insert(at, cur.node); // doppelte ID: BlockIds vergibt eine neue
  if (cur.node.isAtom) tr.setSelection(NodeSelection.create(tr.doc, at));
  editor.view.dispatch(tr);
}

const MATH_END = new RegExp(`(?<![\\\\$])${INLINE_MATH_SOURCE}$`);

/**
 * Editor in `element` öffnen. `host`: { onChange(spec), editBlock(block, apply),
 * fullWidthCm(), onWarnings(list), onSelection(), copyImage(block) }.
 */
/** Markierte Zellen, aber nicht die ganze Tabelle? */
const partialCells = (sel) => sel instanceof CellSelection && !(sel.isRowSelection() && sel.isColSelection());

export function createPmEditor(element, spec, host = {}) {
  let lastCopy = null;
  // „Als Text einfügen“ (Strg+Umschalt+V bzw. Menü): ProseMirror liest dann nur den reinen Text –
  // ohne Tabellen, Formatierung und Bausteine der Quelle.
  let plainUntil = 0;
  // Stelle vom (+) am Rand (pm-gutter.js): gilt für das nächste Einfügen, solange Dokument und Auswahl gleich bleiben.
  let insertTarget = null;
  const nodeViews = Object.fromEntries(ATOMS.map((t) => [t, atomView(host)]));
  nodeViews.inlineMath = mathView;
  nodeViews.inlineImage = inlineImageView(host);
  nodeViews.table = tableView;
  nodeViews.tableRow = tableRowView;
  nodeViews.columns = columnsView;
  nodeViews.heading = headingView;
  nodeViews.solution = solutionView;
  const toDoc = (s) => {
    const json = specToPm(s);
    return json.content?.length ? json : { ...json, content: [{ type: 'paragraph' }] };
  };
  const editor = new Editor({
    element,
    content: toDoc(spec),
    extensions: [
      ...pmExtensions({
        nodeViews,
        inputRules: {
          // Beim schließenden $: Das Getippte wird die Formel, die Schreibmarke steht dahinter.
          inlineMath: (type) => [new InputRule({
            find: MATH_END,
            handler: ({ state, range, match }) => { state.tr.replaceWith(range.from, range.to, type.create({ latex: match.groups.math })); },
          })],
        },
        inlineAtomText: { inlineMath: ({ node }) => `$${node.attrs.latex}$`, inlineImage: ({ node }) => (node.attrs.alt ? `[${node.attrs.alt}]` : '') },
      }),
      BlockIds,
      Basics,
      HeadingNumbers,
      BlockMarks.configure({ onMark: (tr) => tr.setMeta(markKey, []) }),
      ImageMarks,
    ],
    editorProps: {
      attributes: { spellcheck: 'true', 'aria-label': 'Inhalt bearbeiten' },
      // Bilddatei hineinziehen: an die Stelle der Maus.
      handleDrop: (view, event, _slice, moved) => {
        const file = !moved && [...(event.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
        if (!file || !host.imageFromFile) return false;
        event.preventDefault();
        void host.imageFromFile(file).then((block) => { if (block) insertAtSelection([block]); });
        return true;
      },
      // Was zuletzt kopiert wurde: markierte Zellen oder etwas anderes (z. B. die ganze Tabelle).
      // Alle Zellen markiert („Ganze Tabelle auswählen“ ergibt eine solche Zellauswahl) zählt als ganze Tabelle.
      handleDOMEvents: {
        keydown: (_view, e) => {
          if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'v') plainUntil = Date.now() + 2000;
          return false;
        },
        copy: (view) => { lastCopy = { cells: partialCells(view.state.selection), at: Date.now() }; return false; },
        cut: (view) => { lastCopy = { cells: partialCells(view.state.selection), at: Date.now() }; return false; },
      },
      handlePaste: (view, event, slice) => {
        if (Date.now() < plainUntil) { plainUntil = 0; return false; } // reiner Text: wie ProseMirror ihn setzt
        const { clipboardData: data } = event;
        // Ganze Tabelle (nicht nur markierte Zellen) in eine Zelle: als Tabelle in der Tabelle.
        // Nur eine geschlossene Tabelle: Text aus einer Zelle bringt seine Tabelle als offenen Rahmen mit
        // (openStart > 0) – der fügt sich als Text ein, nicht als Tabelle in der Tabelle.
        // Sonst übernähme prosemirror-tables sie Zelle für Zelle in die Zieltabelle.
        // Zuletzt hier kopierte Zellen (Mehrfachmarkierung) fügen sich dagegen wie gewohnt Zelle für Zelle ein.
        const cellsCopied = lastCopy?.cells && Date.now() - lastCopy.at < 30 * 60_000;
        if (slice && !cellsCopied && slice.content.childCount > 0 && slice.openStart === 0 && slice.openEnd === 0
          && slice.content.content.every((n) => n.type.name === 'table')
          && !(view.state.selection instanceof CellSelection)) {
          const { $from } = view.state.selection;
          let inCell = false;
          for (let d = $from.depth; d > 0; d--) if (['tableCell', 'tableHeader'].includes($from.node(d).type.name)) { inCell = true; break; }
          if (inCell) {
            view.dispatch(view.state.tr.replaceSelection(new Slice(slice.content, 0, 0)).scrollIntoView());
            return true;
          }
        }
        // Bild in der Zwischenablage (Bildschirmfoto, Grafik aus LibreOffice Draw): wenn möglich als SVG
        // (verlustfrei), sonst das PNG. Nur SVG ohne Datei (z. B. über draw-svg-clipboard.sh) auch.
        const shot = [...(data?.files || [])].find((f) => f.type.startsWith('image/'));
        const onlySvg = !shot && [...(data?.types || [])].some((t) => t.startsWith('image/svg+xml'));
        if ((shot || onlySvg || (!data?.types?.length && navigator.clipboard?.read)) && host.imageFromFile && !data?.getData('text/plain')) {
          void (async () => {
            const svg = await svgFromClipboard(data);
            const file = svg || shot;
            if (!file) return;
            const block = await host.imageFromFile(file);
            if (block) insertAtSelection([block]);
          })();
          return true;
        }
        const html = data?.getData('text/html') || '';
        const text = data?.getData('text/plain') || '';
        // Aus diesem Editor: Felder stehen im HTML, ProseMirror fügt selbst ein.
        if (html.includes('data-pm=')) return false;
        if (view.state.selection.$from.parent.type.spec.code) return false;
        // LibreOffice: Bilder zeigen auf lokale Zwischendateien (file:…) – dieselben Bilder stehen im RTF daneben.
        LOCAL_IMG.lastIndex = 0;
        const rtf = LOCAL_IMG.test(html) ? data?.getData('text/rtf') || '' : '';
        if (rtf) {
          void replaceLocalImages(html, rtf, pictureSrc).then((withImages) => pasteForeign(view, text, withImages));
          return true;
        }
        return pasteForeign(view, text, html);
      },
      // Reiner Text in der Zwischenablage ist Markdown – Karos und Lösungen gehen auch anderswo nicht verloren.
      clipboardTextSerializer: (slice) => {
        const content = slice.content.toJSON() || [];
        if (content.every((n) => n.type !== 'text' && n.type !== 'listItem' && n.type !== 'tableRow' && n.type !== 'hardBreak' && n.type !== 'inlineMath' && n.type !== 'inlineImage')) {
          return pmToMarkdown({ type: 'doc', content }, { ids: false });
        }
        return slice.content.textBetween(0, slice.content.size, '\n', (leaf) => (leaf.type.name === 'inlineMath' ? `$${leaf.attrs.latex}$` : leaf.type.name === 'hardBreak' ? '\n' : ''));
      },
    },
    onUpdate: ({ editor: e }) => host.onChange?.(pmToSpec(e.getJSON())),
    onSelectionUpdate: () => { insertTarget = null; host.onSelection?.(); },
  });

  /** Fremdes HTML/Text als Bausteine einfügen. false: nichts Brauchbares (ProseMirror fügt selbst ein). */
  function pasteForeign(view, text, html) {
    const pasted = pasteToSpec({ text, html });
    if (!pasted) return false;
    if (pasted.warnings?.length) host.onWarnings?.(pasted.warnings);
    const schema = view.state.schema;
    if (isInlinePaste(pasted.spec)) {
      const nodes = textToInline(pasted.spec.content[0].text).map((j) => PmNode.fromJSON(schema, j));
      view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0)).scrollIntoView());
      return true;
    }
    const nodes = specToPm(pasted.spec).content.map((j) => PmNode.fromJSON(schema, j));
    view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.fromArray(nodes), 0, 0)).scrollIntoView());
    return true;
  }

  /** Bild aus dem RTF → PNG, abgelegt wie ein hineingezogenes Bild (sonst als data:-Adresse). */
  async function pictureSrc({ type, bytes, wmf, widthPx, heightPx }) {
    let blob = new Blob([bytes], { type });
    if (wmf?.ops.length) {
      // Doppelte Auflösung, damit Linien und Schrift scharf bleiben.
      const ratio = wmf.win.w && wmf.win.h ? wmf.win.h / wmf.win.w : 0.6;
      const width = Math.min(2400, Math.max(400, (widthPx || 500) * 2));
      const height = Math.round(width * (widthPx && heightPx ? heightPx / widthPx : ratio));
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      await drawWmf(canvas.getContext('2d'), wmf, width, height, (b) => createImageBitmap(new Blob([b], { type: 'image/bmp' })));
      blob = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
      type = 'image/png';
    } else if (type === 'image/bmp') {
      const bmp = await createImageBitmap(blob);
      const canvas = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
      canvas.getContext('2d').drawImage(bmp, 0, 0);
      blob = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
      type = 'image/png';
    }
    const file = new File([blob], `eingefuegt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${type === 'image/jpeg' ? 'jpg' : 'png'}`, { type });
    const block = host.imageFromFile ? await host.imageFromFile(file) : null;
    if (block?.src) return block.src;
    return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(file); });
  }

  function insertAtSelection(blocks) {
    const { state, view } = editor;
    const cur = currentBlock(state, { cells: true });
    let at = cur ? cur.pos + cur.node.nodeSize : 0;
    const nodes = specToPm({ content: blocks }).content.map((j) => PmNode.fromJSON(state.schema, j));
    const tr = state.tr;
    const target = insertTarget && insertTarget.doc === state.doc ? insertTarget.pos : null;
    insertTarget = null;
    // Nur in der obersten Ebene (Bereich, eingebundenes Dokument): hinter dem Baustein der obersten Ebene.
    if (nodes.some((n) => n.type.spec.group === 'area')) {
      const $f = state.selection.$from;
      const top = target !== null && state.doc.resolve(target).depth === 0 ? target
        : $f.depth >= 1 ? $f.after(1) : state.selection instanceof NodeSelection ? state.selection.to : state.doc.content.size;
      tr.insert(top, nodes);
      tr.setSelection(nodes[0].isAtom ? NodeSelection.create(tr.doc, top) : TextSelection.near(tr.doc.resolve(top + 1)));
      view.dispatch(tr.scrollIntoView());
      view.focus();
      return;
    }
    if (target !== null) {
      tr.insert(target, nodes);
      tr.setSelection(nodes[0].isAtom ? NodeSelection.create(tr.doc, target) : TextSelection.near(tr.doc.resolve(target + 1)));
      view.dispatch(tr.scrollIntoView());
      view.focus();
      return;
    }
    // Schreibmarke mitten in einem Absatz oder Code-Block: dort teilen – obere Hälfte, das Neue, untere Hälfte.
    // Die untere Hälfte bekommt eine eigene ID (missingIds vergibt sie).
    const sel = state.selection;
    const $c = sel.$from;
    if (cur && sel.empty && !(sel instanceof NodeSelection) && cur.node === $c.parent
      && ['paragraph', 'codeBlock'].includes($c.parent.type.name)
      && $c.parentOffset > 0 && $c.parentOffset < $c.parent.content.size) {
      let pos = $c.pos;
      // Im Code den Zeilenumbruch an der Trennstelle nicht mitnehmen.
      if ($c.parent.type.name === 'codeBlock') {
        const text = $c.parent.textContent;
        if (text[$c.parentOffset] === '\n') tr.delete(pos, pos + 1);
        if (text[$c.parentOffset - 1] === '\n') { tr.delete(pos - 1, pos); pos -= 1; }
      }
      tr.split(pos, 1, [{ type: $c.parent.type, attrs: { ...$c.parent.attrs, id: null, caption: null } }]);
      at = pos + 1;
    }
    tr.insert(at, nodes);
    tr.setSelection(nodes[0].isAtom ? NodeSelection.create(tr.doc, at) : TextSelection.near(tr.doc.resolve(at + 1)));
    view.dispatch(tr.scrollIntoView());
    view.focus();
  }
  /** Absätze (bzw. Zellen) der Auswahl: `fn(attrs)` liefert die neuen Felder. */
  const eachParagraph = (fn) => {
    const { state, view } = editor;
    const tr = state.tr;
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos) => {
      if (node.type.name !== 'paragraph') return true;
      tr.setNodeMarkup(pos, null, { ...node.attrs, ...fn(node.attrs) });
      return false;
    });
    if (tr.docChanged) view.dispatch(tr);
    view.focus();
  };
  /** Zellen der Auswahl (markierte oder die der Schreibmarke); false außerhalb von Tabellen. */
  const eachCell = (fn) => {
    const { state, view } = editor;
    const tr = state.tr;
    if (state.selection instanceof CellSelection) {
      state.selection.forEachCell((cell, pos) => tr.setNodeMarkup(pos, null, { ...cell.attrs, ...fn(cell.attrs) }));
    } else {
      const { $from } = state.selection;
      let d = $from.depth;
      while (d > 0 && !['tableCell', 'tableHeader'].includes($from.node(d).type.name)) d--;
      if (!d) return false;
      tr.setNodeMarkup($from.before(d), null, { ...$from.node(d).attrs, ...fn($from.node(d).attrs) });
    }
    view.dispatch(tr);
    view.focus();
    return true;
  };
  const run = (command) => { const ok = command(editor.state, editor.view.dispatch); editor.view.focus(); return ok; };
  /** Für jeden Textblock der Auswahl: Art wechseln; die ID bleibt. */
  const setBlockKind = (kind) => {
    const { state, view } = editor;
    const { schema } = state;
    const target = kind === 'p' ? schema.nodes.paragraph : kind === 'note' ? schema.nodes.note : schema.nodes.heading;
    const attrs = kind === 'p' || kind === 'note' ? {}
      : kind.startsWith('heading') ? { role: 'plain', level: Number(kind.slice(7)) || 1 } : { role: kind };
    const tr = state.tr;
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos, parent, index) => {
      if (!node.isTextblock || node.type.spec.code) return true;
      if (!parent.canReplaceWith(index, index + 1, target)) return false;
      tr.setNodeMarkup(pos, target, { ...attrs, id: node.attrs.id ?? null });
      return false;
    });
    if (tr.docChanged) view.dispatch(tr);
    view.focus();
  };

  // iPad: Der Stift markiert, statt Handschrift in Text zu verwandeln (penSelects, util/dom.js).
  const unpen = host.penSelects === false ? () => {} : penSelects(editor.view.dom);

  return {
    editor,
    getSpec: () => pmToSpec(editor.getJSON()),
    /** Stand von außen (YAML, Markdown, Stift-Editor): gilt nicht als Änderung und nicht als Rückgängig-Schritt. */
    setSpec(next) {
      editor.commands.setContent(toDoc(next), { emitUpdate: false });
    },
    destroy: () => { unpen(); editor.destroy(); },
    focus: () => editor.view.focus(),
    /**
     * Text an der Schreibmarke (ersetzt eine Markierung), mit den Formatierungen davor – ohne den
     * Fokus zu holen (Sonderzeichen-Dialog bleibt bedienbar). false, wenn keine Schreibmarke im
     * Text steht (z. B. ein Bild gewählt) – ein Baustein würde sonst ersetzt.
     */
    insertText(text) {
      const { selection } = editor.state;
      if (selection.node || !selection.$from.parent.isTextblock) return false;
      editor.view.dispatch(editor.state.tr.insertText(text).scrollIntoView());
      return true;
    },
    /** Absatzart an der Auswahl: p, note, section, task, subtask, heading1–3, ul, ol. */
    blockKind() {
      const { $from } = editor.state.selection;
      for (let d = $from.depth; d > 0; d--) {
        const name = $from.node(d).type.name;
        if (name === 'bulletList') return 'ul';
        if (name === 'orderedList') return 'ol';
      }
      const n = $from.parent;
      if (n.type.name === 'note') return 'note';
      if (n.type.name !== 'heading') return 'p';
      const { role, level } = n.attrs;
      return role === 'plain' ? `heading${level > 1 ? level : ''}` : role;
    },
    setBlockKind(kind) {
      if (kind === 'ul' || kind === 'ol') {
        const tr = unifyList(editor.state, kind === 'ul' ? 'bulletList' : 'orderedList');
        if (tr) { editor.view.dispatch(tr.scrollIntoView()); editor.view.focus(); return; }
        editor.chain().focus().toggleList(kind === 'ul' ? 'bulletList' : 'orderedList', 'listItem').run();
        return;
      }
      if (this.blockKind() === 'ul' || this.blockKind() === 'ol') editor.chain().focus().liftListItem('listItem').run();
      setBlockKind(kind);
    },
    isActive: (name, attrs) => editor.isActive(name, attrs),
    toggleMark: (name) => editor.chain().focus().toggleMark(name).run(),
    setSize(pt) {
      const cur = editor.getAttributes('textStyle');
      const attrs = { color: cur.color ?? null, fontSize: pt || null };
      const chain = editor.chain().focus();
      (attrs.color || attrs.fontSize ? chain.setMark('textStyle', attrs) : chain.unsetMark('textStyle')).run();
    },
    setColor(color) {
      const cur = editor.getAttributes('textStyle');
      const attrs = { color: color || null, fontSize: cur.fontSize ?? null };
      const chain = editor.chain().focus();
      (attrs.color || attrs.fontSize ? chain.setMark('textStyle', attrs) : chain.unsetMark('textStyle')).run();
    },
    setHighlight(color) {
      const chain = editor.chain().focus();
      (color ? chain.setMark('highlight', { color }) : chain.unsetMark('highlight')).run();
    },
    setLink(href) {
      const chain = editor.chain().focus().extendMarkRange('link');
      (href ? chain.setMark('link', { href }) : chain.unsetMark('link')).run();
    },
    linkHref: () => editor.getAttributes('link').href || '',
    /** Link an der Auswahl: Adresse und angezeigter Text (ganzer Link, sonst die Markierung). */
    linkInfo() {
      const href = editor.getAttributes('link').href || '';
      if (href) editor.commands.extendMarkRange('link');
      const { from, to, empty } = editor.state.selection;
      return { href, text: empty ? '' : editor.state.doc.textBetween(from, to, ' ') };
    },
    /**
     * Link setzen: `text` leer → die Adresse selbst wird angezeigt. Ohne Markierung kommt der
     * Text an die Schreibmarke; mit Markierung bzw. in einem Link wird dieser ersetzt, wenn sich
     * der Text ändert. `href` leer entfernt den Link. false, wenn keine Schreibmarke im Text steht.
     */
    applyLink(href, text) {
      const chain = editor.chain().focus();
      if (editor.getAttributes('link').href) chain.extendMarkRange('link');
      chain.run();
      const { state } = editor;
      const { selection } = state;
      if (selection.node || !selection.$from.parent.isTextblock) return false;
      const { from, to, empty } = selection;
      const plan = linkPlan(state.doc, from, to, href, text);
      const link = state.schema.marks.link;
      const tr = state.tr;
      if (plan.kind === 'none') return true;
      if (plan.kind === 'remove') tr.removeMark(from, to, link);
      else if (plan.kind === 'mark') tr.addMark(from, to, link.create({ href }));
      else {
        const marks = (empty ? selection.$from.marks() : state.doc.resolve(from + 1).marks()).filter((m) => m.type !== link);
        tr.replaceWith(from, to, state.schema.text(plan.text, [...marks, link.create({ href })]));
        tr.setSelection(TextSelection.create(tr.doc, from + plan.text.length));
        tr.removeStoredMark(link);
      }
      editor.view.dispatch(tr.scrollIntoView());
      return true;
    },
    clearMarks: () => editor.chain().focus().unsetAllMarks().run(),
    /** Felder des Absatzes bzw. der Liste an der Auswahl (align, indent …). */
    paragraphAttrs() {
      const { $from } = editor.state.selection;
      for (let d = $from.depth; d > 0; d--) {
        const n = $from.node(d);
        if (n.type.name === 'bulletList' || n.type.name === 'orderedList') return { pos: $from.before(d), node: n };
      }
      return $from.parent.type.name === 'paragraph' ? { pos: $from.before(), node: $from.parent } : null;
    },
    updateAttrsAt(pos, attrs) {
      const { state, view } = editor;
      view.dispatch(state.tr.setNodeMarkup(pos, null, { ...state.doc.nodeAt(pos).attrs, ...attrs }));
      view.focus();
    },
    /** Innerster Knoten dieser Arten um die Auswahl: { pos, node } oder null. */
    enclosing(...names) {
      const { $from } = editor.state.selection;
      for (let d = $from.depth; d > 0; d--) if (names.includes($from.node(d).type.name)) return { pos: $from.before(d), node: $from.node(d) };
      return null;
    },
    /** Bausteine hinter dem Block an der Auswahl einfügen (bzw. an der Stelle von setInsertTarget); der erste wird gewählt. */
    insertBlocks: insertAtSelection,
    /**
     * Neuer Bereich hoch/quer (`orientation`: 'landscape' | 'portrait') mit einem leeren Absatz – in der obersten Ebene
     * hinter dem Baustein an der Auswahl (steht sie in einem Kasten oder Bereich: hinter diesem). Schreibmarke darin.
     */
    insertArea(orientation) {
      const { state, view } = editor;
      const { selection } = state;
      const target = insertTarget && insertTarget.doc === state.doc ? insertTarget.pos : null;
      insertTarget = null;
      let at;
      if (target !== null && state.doc.resolve(target).depth === 0) at = target;
      else if (selection.$from.depth >= 1) at = selection.$from.after(1);
      else at = selection instanceof NodeSelection ? selection.to : state.doc.content.size;
      const area = state.schema.nodes.orientation.create({ orientation }, state.schema.nodes.paragraph.create());
      const tr = state.tr.insert(at, area);
      tr.setSelection(TextSelection.create(tr.doc, at + 2));
      view.dispatch(tr.scrollIntoView());
      view.focus();
      return true;
    },
    /** Nächstes Einfügen an `pos` (oberste Ebene, zwischen zwei Bausteinen) – bis sich Auswahl oder Dokument ändern. */
    setInsertTarget(pos) { insertTarget = { pos, doc: editor.state.doc }; },
    /** Ausrichtung: in einer Tabelle für die Zelle, sonst für die Absätze. */
    setAlign(dir) {
      if (eachCell(() => ({ align: dir === 'justify' ? 'left' : dir }))) return;
      eachParagraph(() => ({ align: dir === 'left' ? null : dir }));
    },
    setLineHeight: (lh) => eachParagraph(() => ({ lineHeight: lh === 1 ? null : lh })),
    /** Einzug: Liste = Unterpunkt, sonst ±1 cm wie im alten Editor. */
    indent(delta) {
      if (this.enclosing('listItem')) {
        editor.chain().focus()[delta > 0 ? 'sinkListItem' : 'liftListItem']('listItem').run();
        return;
      }
      eachParagraph((a) => ({ indent: Math.max(0, Math.min(6, (Number(a.indent) || 0) + delta)) || null }));
    },
    /** Tabelle um die Auswahl: { pos, node, row, col } oder null. */
    tableAt() {
      const { $from } = editor.state.selection;
      const { selection } = editor.state;
      if (selection instanceof NodeSelection && selection.node.type.name === 'table') return { pos: selection.from, node: selection.node, row: 0, col: 0 };
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name !== 'table') continue;
        return { pos: $from.before(d), node: $from.node(d), row: $from.index(d), col: $from.index(d + 1) };
      }
      return null;
    },
    /** Tabelle an `pos` als Baustein lesen bzw. durch Bausteine ersetzen. */
    blockAt: (pos) => blockOfNode(editor.state.doc.nodeAt(pos)),
    replaceAt: (pos, blocks) => applyAt(editor, () => pos)(blocks),
    selectAt(pos) {
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
      editor.view.focus();
    },
    /** Schreibmarke an die Stelle der Maus (Rechtsklick), außer sie steht schon in der Markierung. */
    /**
     * Baustein unter der Maus (äußerster unter der Dokumentebene, der den Punkt enthält) – auch leere
     * Kästen/Spalten/Tabellen, in die keine Schreibmarke passt. → { pos, node } oder null.
     */
    blockAt(x, y) {
      const { view, state } = editor;
      const at = view.posAtCoords({ left: x, top: y });
      if (!at) return null;
      const p = at.inside >= 0 ? at.inside : at.pos;
      const $p = state.doc.resolve(Math.max(0, Math.min(p, state.doc.content.size)));
      if ($p.depth >= 1) return { pos: $p.before(1), node: $p.node(1) };
      const node = state.doc.nodeAt(p);
      return node ? { pos: p, node } : null;
    },
    /**
     * Innerster Baustein unter der Maus, der kein Text ist (Code, Kasten, Liste … – auch in Tabellenzellen
     * und Spalten); Absätze, Überschriften, Zellen und Zeilen zählen nicht. → { pos, node } oder null.
     */
    innerBlockAt(x, y) {
      const { view, state } = editor;
      const at = view.posAtCoords({ left: x, top: y });
      if (!at) return null;
      const p = at.inside >= 0 ? at.inside : at.pos;
      const $p = state.doc.resolve(Math.max(0, Math.min(p, state.doc.content.size)));
      const skip = ['paragraph', 'heading', 'listItem', 'tableRow', 'tableCell', 'tableHeader', 'column'];
      for (let d = $p.depth; d >= 1; d--) {
        const node = $p.node(d);
        if (node.isBlock && !skip.includes(node.type.name)) return { pos: $p.before(d), node };
      }
      const node = state.doc.nodeAt(p);
      return node?.isBlock && !skip.includes(node.type.name) ? { pos: p, node } : null;
    },
    /** Baustein an `pos` entfernen (nur wenn dort noch `node` steht). Einziger Inhalt einer Zelle o. Ä.: leerer Absatz statt dessen. */
    removeBlock({ pos, node }) {
      const { state, view } = editor;
      if (state.doc.nodeAt(pos) !== node) return false;
      const $pos = state.doc.resolve(pos);
      const tr = $pos.parent.childCount === 1 && $pos.depth > 0
        ? state.tr.replaceWith(pos, pos + node.nodeSize, state.schema.nodes.paragraph.create())
        : state.tr.delete(pos, pos + node.nodeSize);
      if ($pos.parent.childCount === 1 && $pos.depth > 0) tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
      view.dispatch(tr.scrollIntoView());
      view.focus();
      return true;
    },
    /** Leeren Absatz vor bzw. hinter den Baustein `{ pos, node }` setzen, Schreibmarke hinein. */
    paragraphBeside({ pos, node }, after = true) {
      const { state, view } = editor;
      if (state.doc.nodeAt(pos) !== node) return false;
      const at = after ? pos + node.nodeSize : pos;
      const tr = state.tr.insert(at, state.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, at + 1));
      view.dispatch(tr.scrollIntoView());
      view.focus();
      return true;
    },
    placeAt(x, y) {
      const { view, state } = editor;
      const at = view.posAtCoords({ left: x, top: y });
      if (!at || (at.pos >= state.selection.from && at.pos <= state.selection.to && !state.selection.empty && !(state.selection instanceof BlockSelection))) return;
      view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(at.pos))));
    },
    /** Rechtsklick auf eine Überschrift: Schreibmarke an die Maus, wenn sie im Titel landet, sonst an dessen Ende. */
    placeInHeading(dom, x, y) {
      const { view, state } = editor;
      const start = view.posAtDOM(dom, 0);
      const inHeading = (p) => {
        const $p = state.doc.resolve(Math.max(0, Math.min(p, state.doc.content.size)));
        const d = [...Array($p.depth + 1).keys()].reverse().find((k) => $p.node(k).type.name === 'heading');
        return d === undefined ? null : { $s: $p, depth: d };
      };
      // posAtDOM liefert je nach NodeView die Stelle vor oder in der Überschrift.
      const hit = inHeading(start) || inHeading(start + 1);
      const $s = hit?.$s;
      const depth = hit?.depth;
      if (depth === undefined) { this.placeAt(x, y); return; }
      const from = $s.start(depth);
      const to = $s.end(depth);
      const at = view.posAtCoords({ left: x, top: y });
      const pos = at && at.pos >= from && at.pos <= to ? at.pos : to;
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)));
    },
    /** Position des Bausteins, zu dem `el` (NodeView) gehört. */
    posOfDom: (el) => editor.view.posAtDOM(el, 0),
    /**
     * Spalten gleich breit über die Breite der Tabelle (sonst die Satzbreite) –
     * bzw. Zeilen ohne feste Höhe; `what: 'auto'` nimmt die festen Spaltenbreiten weg.
     */
    distribute(pos, what) {
      const node = editor.state.doc.nodeAt(pos);
      if (!node) return;
      const map = TableMap.get(node);
      let value = what === 'cols' ? equalWidths(map.width, Number(node.attrs.width) || host.fullWidthCm?.() || TEXT_WIDTH_CM) : null; // Zeilenbreite der Vorlage (quer: ~25 cm)
      // Mehrere Spalten markiert: nur diese – sie teilen sich ihre gemeinsame Breite gleichmäßig.
      const span = what === 'cols' ? this.selectedColumns(pos) : null;
      if (span) {
        const was = Array.isArray(node.attrs.widths) ? node.attrs.widths : [];
        const cmOf = (c) => {
          const fixed = parseFloat(lengthCss(was[c]));
          if (fixed) return /mm$/.test(String(was[c])) ? fixed / 10 : fixed;
          // Automatische Spalte: wie gezeichnet (eine Zelle, die nur diese Spalte belegt).
          for (let r = 0; r < map.height; r++) {
            const offset = map.map[r * map.width + c];
            const rect = map.findCell(offset);
            if (rect.right - rect.left !== 1) continue;
            const el = editor.view.nodeDOM(pos + 1 + offset);
            if (el?.getBoundingClientRect) return el.getBoundingClientRect().width / (96 / 2.54);
          }
          return 2;
        };
        const total = Array.from({ length: span.right - span.left }, (_, i) => cmOf(span.left + i)).reduce((a, b) => a + b, 0);
        const same = equalWidths(span.right - span.left, total);
        value = Array.from({ length: map.width }, (_, c) => (c >= span.left && c < span.right ? same[c - span.left] : was[c] ?? ''));
      }
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, what === 'rows' ? 'heights' : 'widths', value));
      editor.view.focus();
    },
    /**
     * Breite der Tabelle an `pos` in cm: Feste Spalten ändern sich im gleichen Verhältnis,
     * sonst bekommt die Tabelle die Breite und die Spalten richten sich nach dem Inhalt.
     */
    setTableWidth(pos, cm) {
      const node = editor.state.doc.nodeAt(pos);
      if (!node || !(cm > 0)) return;
      const map = TableMap.get(node);
      const fixed = tableColumnsCm(node, map.width);
      let tr = editor.state.tr;
      if (fixed) {
        const sum = fixed.reduce((a, b) => a + b, 0);
        tr = tr.setNodeAttribute(pos, 'widths', fixed.map((w) => `${Math.max(0.3, Math.round((w * cm) / sum * 100) / 100)}cm`)).setNodeAttribute(pos, 'width', null);
      } else tr = tr.setNodeAttribute(pos, 'width', Math.round(cm * 10) / 10);
      editor.view.dispatch(tr);
      editor.view.focus();
    },
    /** Wie breit die Tabelle an `pos` gezeichnet ist, in cm. */
    renderedTableCm(pos) {
      const el = editor.view.nodeDOM(pos);
      const table = el?.tagName === 'TABLE' ? el : el?.querySelector?.('table');
      if (!table) return null;
      const zoom = table.getBoundingClientRect().width / (table.offsetWidth || 1) || 1;
      return Math.round((table.getBoundingClientRect().width / zoom / (96 / 2.54)) * 10) / 10;
    },
    /** Jetzige Breite der Tabelle an `pos` in cm (feste Spalten zusammen, sonst die Breite oder null). */
    tableWidth(pos) {
      const node = editor.state.doc.nodeAt(pos);
      if (!node) return null;
      const fixed = tableColumnsCm(node, TableMap.get(node).width);
      if (fixed) return Math.round(fixed.reduce((a, b) => a + b, 0) * 10) / 10;
      return Number(node.attrs.width) || null;
    },
    /** Lage der Tabelle an `pos` auf der Zeile: '' (links), 'center', 'right'. */
    tablePosition(pos, position) {
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'position', position || null));
      editor.view.focus();
    },
    /** Markierte Spalten der Tabelle an `pos` ({ left, right }, rechts ausschließlich) – null bei weniger als zwei. */
    selectedColumns(pos) {
      const sel = editor.state.selection;
      if (!(sel instanceof CellSelection)) return null;
      const node = editor.state.doc.nodeAt(pos);
      if (!node || sel.$anchorCell.node(-1) !== node) return null; // Markierung in einer anderen Tabelle
      const map = TableMap.get(node);
      const rect = map.rectBetween(sel.$anchorCell.pos - pos - 1, sel.$headCell.pos - pos - 1);
      return rect.right - rect.left >= 2 ? { left: rect.left, right: rect.right } : null;
    },
    /** Erste Spalte als Kopf (wie die Kopfzeile) ein- oder ausschalten. */
    toggleHeaderColumn(pos) {
      const node = editor.state.doc.nodeAt(pos);
      if (!node) return;
      editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'headerColumn', node.attrs.headerColumn === true ? null : true));
      editor.view.focus();
    },
    /** Das gewählte Bild und die Bilder direkt dahinter: { from, to, images } oder null. */
    imageRun() {
      const { selection, doc } = editor.state;
      if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'image') return null;
      const $p = doc.resolve(selection.from);
      const images = [];
      let to = selection.from;
      for (let i = $p.index(); i < $p.parent.childCount && $p.parent.child(i).type.name === 'image'; i++) {
        images.push(blockOfNode($p.parent.child(i)));
        to += $p.parent.child(i).nodeSize;
      }
      return images.length > 1 ? { from: selection.from, to, images } : null;
    },
    /** Bilder (Bausteine) in der markierten Strecke – auch über Text hinweg. Liefert [{ pos, size, block }]. */
    imagesInSelection() {
      const { selection, doc } = editor.state;
      // Mit Umschalt/Strg+Klick markierte Bilder gehen vor.
      const marks = imageMarks(editor.state);
      if (marks.length) return marks.map((pos) => ({ pos, size: doc.nodeAt(pos).nodeSize, block: blockOfNode(doc.nodeAt(pos)) }));
      if (selection instanceof BlockSelection) {
        return selection.positions.filter((pos) => doc.nodeAt(pos).type.name === 'image')
          .map((pos) => ({ pos, size: doc.nodeAt(pos).nodeSize, block: blockOfNode(doc.nodeAt(pos)) }));
      }
      if (selection.empty || selection instanceof NodeSelection) return [];
      const out = [];
      doc.nodesBetween(selection.from, selection.to, (node, pos) => {
        if (node.type.name !== 'image') return true;
        out.push({ pos, size: node.nodeSize, block: blockOfNode(node) });
        return false;
      });
      return out;
    },
    /** Liegt `pos` in der markierten Strecke (nicht leer)? */
    inSelection(pos) {
      const { selection } = editor.state;
      if (imageMarks(editor.state).includes(pos)) return true;
      if (selection instanceof BlockSelection) return selection.ranges.some((r) => pos >= r.$from.pos && pos < r.$to.pos);
      return !selection.empty && !(selection instanceof NodeSelection) && pos >= selection.from && pos < selection.to;
    },
    /** Mehrere Bilder (aus imagesInSelection) durch einen Baustein an der Stelle des ersten ersetzen, die übrigen entfernen. */
    replaceImages(list, block) {
      if (!list.length) return false;
      const { state, view } = editor;
      // Inzwischen geändert (z. B. gespeichert und neu geladen)? Dann lieber nichts ersetzen.
      if (!list.every((it) => state.doc.nodeAt(it.pos)?.type.name === 'image' && state.doc.nodeAt(it.pos).nodeSize === it.size)) return false;
      const [node] = specToPm({ content: [block] }).content.map((j) => PmNode.fromJSON(state.schema, j));
      const tr = state.tr;
      // Von hinten nach vorn: die Stellen davor verschieben sich nicht.
      for (const it of [...list].slice(1).reverse()) tr.delete(it.pos, it.pos + it.size);
      tr.replaceWith(list[0].pos, list[0].pos + list[0].size, node);
      tr.setMeta(markKey, []);
      view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, list[0].pos)).scrollIntoView());
      view.focus();
      return true;
    },
    replaceRange(from, to, blocks) {
      const { state, view } = editor;
      const nodes = specToPm({ content: blocks }).content.map((j) => PmNode.fromJSON(state.schema, j));
      view.dispatch(state.tr.replaceWith(from, to, nodes));
      view.focus();
    },
    /** Bild im Text an der Schreibmarke einfügen (`attrs`: src, alt, width). */
    insertInlineImage(attrs) {
      const { state, view } = editor;
      if (!state.selection.$from.parent.isTextblock) return false;
      view.dispatch(state.tr.replaceSelectionWith(state.schema.nodes.inlineImage.create(attrs), true).scrollIntoView());
      view.focus();
      return true;
    },
    /** Gewähltes Bild im Text: { attrs, edit(), toBlock() } oder null. */
    selectedInlineImage() {
      const { selection } = editor.state;
      if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'inlineImage') return null;
      const pos = selection.from;
      return {
        attrs: { ...selection.node.attrs },
        edit: () => editInlineImage(editor, pos, host),
        apply: (next) => {
          const cur = editor.state.doc.nodeAt(pos);
          if (cur?.type.name !== 'inlineImage') return;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, null, { ...cur.attrs, ...next }));
          editor.view.focus();
        },
        remove: () => {
          const cur = editor.state.doc.nodeAt(pos);
          if (cur?.type.name !== 'inlineImage') return;
          editor.view.dispatch(editor.state.tr.delete(pos, pos + cur.nodeSize));
          editor.view.focus();
        },
        toBlock: () => inlineToBlock(editor, pos),
      };
    },
    /** Bild in einer Tabellenzelle (`cell.attrs.images`) über sein DOM-<img>: { cellPos, idx, img, focusCell, apply, remove } oder null. */
    cellImageAt(domEl) {
      const imgEl = domEl?.closest?.('.ds-pm-cell-imgs img[data-cell-img-idx]');
      const td = imgEl?.closest?.('td, th');
      if (!imgEl || !td) return null;
      const idx = Number(imgEl.dataset.cellImgIdx);
      if (!Number.isInteger(idx) || idx < 0) return null;
      let cellPos = null;
      let cellNode = null;
      try {
        const raw = editor.view.posAtDOM(td, 0);
        const direct = editor.state.doc.nodeAt(raw);
        if (direct && ['tableCell', 'tableHeader'].includes(direct.type.name)) {
          cellPos = raw;
          cellNode = direct;
        } else {
          const $p = editor.state.doc.resolve(Math.max(0, Math.min(raw, editor.state.doc.content.size)));
          for (let d = $p.depth; d >= 1; d--) {
            const n = $p.node(d);
            if (['tableCell', 'tableHeader'].includes(n.type.name)) { cellPos = $p.before(d); cellNode = n; break; }
          }
        }
      } catch (_) { return null; }
      const imgs = Array.isArray(cellNode?.attrs?.images) ? cellNode.attrs.images : null;
      if (cellPos === null || !imgs || !imgs[idx]) return null;
      const img = { ...imgs[idx] };
      const write = (nextImg) => {
        const cur = editor.state.doc.nodeAt(cellPos);
        if (!cur || !['tableCell', 'tableHeader'].includes(cur.type.name)) return false;
        const updated = updateCellImages(cur.attrs.images, idx, nextImg);
        editor.view.dispatch(editor.state.tr.setNodeAttribute(cellPos, 'images', updated));
        editor.view.focus();
        return true;
      };
      return {
        cellPos,
        idx,
        img,
        focusCell: () => {
          const cur = editor.state.doc.nodeAt(cellPos);
          if (!cur) return;
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(cellPos + 1))));
          editor.view.focus();
        },
        apply: (nextImg) => write(nextImg),
        remove: () => write(null),
      };
    },
    /** Gewählter Bild-Baustein → Bild im Text in einem eigenen Absatz (daneben lässt sich schreiben). */
    imageToInline() {
      const { state, view } = editor;
      const { selection } = state;
      if (!(selection instanceof NodeSelection) || selection.node.type.name !== 'image') return false;
      const b = blockOfNode(selection.node);
      const cm = /^(\d+(?:\.\d+)?)cm$/.exec(String(b.width ?? ''))?.[1];
      // Als Zeichen höchstens 8 cm breit; die Bildunterschrift wird zum Bildtext.
      const width = cm ? `${Math.min(Number(cm), 8)}cm` : '3cm';
      const img = state.schema.nodes.inlineImage.create({ src: b.src, alt: b.alt || b.caption || null, width });
      const para = state.schema.nodes.paragraph.create(null, img);
      const tr = state.tr.replaceWith(selection.from, selection.to, para);
      tr.setSelection(TextSelection.create(tr.doc, selection.from + 2));
      view.dispatch(tr);
      view.focus();
      return true;
    },
    /**
     * Zwischenablage als reinen Text einfügen (Menü; wie Strg+Umschalt+V). Liefert false, wenn der Browser
     * das Lesen der Zwischenablage nicht erlaubt.
     */
    async pastePlain() {
      let text;
      try { text = await navigator.clipboard.readText(); } catch (_) { return false; }
      if (!text) return true;
      editor.view.focus();
      plainUntil = Date.now() + 2000;
      editor.view.pasteText(text);
      return true;
    },
    /** Gerade gewählter Baustein am Stück mit seiner Ersetzungsfunktion. */
    selectedBlock() {
      const { selection } = editor.state;
      if (!(selection instanceof NodeSelection) || selection.node.isInline) return null;
      const pos = selection.from;
      return { block: blockOfNode(selection.node), apply: applyAt(editor, () => pos), pos, node: selection.node };
    },
    /**
     * Seitenwechsel aus der Seitenrechnung (page-map.js) einzeichnen: am Baustein `data-page-start="n"`, mitten
     * im Baustein zusätzlich `--lm-page-at`. Bei Text der Absatz `para` (jeder Absatz ist ein Knoten mit derselben ID).
     * Nur Anzeige – ohne Beobachtung durch ProseMirror gesetzt (sonst läse es den Text neu ein).
     */
    markPageStarts(map) {
      const { view } = editor;
      const want = new Map();
      for (const b of map?.breaks || []) {
        const key = `${b.id}#${b.para || 0}`;
        if (!want.has(key)) want.set(key, b);
      }
      view.domObserver?.stop?.();
      try {
        view.dom.querySelectorAll('[data-page-start]').forEach((el) => { el.removeAttribute('data-page-start'); el.style.removeProperty('--lm-page-at'); });
        view.dom.querySelectorAll('[data-page]').forEach((el) => el.removeAttribute('data-page'));
        const count = new Map();
        // Auch in einem Bereich hoch/quer: Seiten beginnen dort bei seinen Bausteinen.
        const visit = (parent, base) => {
          let prev = null;
          parent.forEach((node, off) => {
            const pos = base + off;
            const before = prev;
            prev = { node, pos };
            if (node.type.name === 'orientation') {
              // Seiten des Bereichs an seiner Beschriftung („· Seite 2–3“).
              const label = areaPagesLabel(map, node.attrs?.id);
              const dom = view.nodeDOM(pos);
              if (label && dom?.setAttribute) dom.setAttribute('data-pages', label);
              else dom?.removeAttribute?.('data-pages');
              visit(node, pos + 1);
            }
            mark(node, pos, before);
          });
        };
        const mark = (node, pos, before) => {
          const id = node.attrs?.id;
          if (!id) return;
          const k = count.get(id) || 0;
          count.set(id, k + 1);
          const b = want.get(`${id}#${k}`);
          if (!b) return;
          // Nach einem Seitenumbruch: die Seitenzahl gehört an den Umbruch („Seitenumbruch · Seite n“).
          if (before?.node.type.name === 'pagebreak' && !(b.at > 0)) {
            // an der Beschriftung (CSS attr() liest das Element des ::after)
            const pb = view.nodeDOM(before.pos);
            pb?.setAttribute?.('data-page', String(b.page));
            pb?.querySelector?.('.ds-widget-label')?.setAttribute('data-page', String(b.page));
            return;
          }
          const el = view.nodeDOM(pos);
          if (!el?.setAttribute) return;
          el.setAttribute('data-page-start', String(b.page));
          if (b.at > 0) el.style.setProperty('--lm-page-at', `${(b.at * 100).toFixed(2)}%`);
        };
        visit(view.state.doc, 0);
      } finally {
        view.domObserver?.start?.();
      }
    },
    /** Markierte Bausteine der obersten Ebene (Strg+Klick, ⠿): Stellen, aufsteigend – auch ein einzeln gewählter. */
    markedBlocks: () => markedBlocks(editor.state),
    /** Mehrere markiert (BlockSelection)? */
    multiMarked: () => editor.state.selection instanceof BlockSelection,
    /** Markierte Bausteine nebeneinander in Spalten (kind 'columns', cols), in einen Kasten ('box') oder in einen Bereich ('landscape'/'portrait'). */
    groupMarked(kind, cols = 2) {
      const tr = groupTr(editor.state, markedBlocks(editor.state), kind, cols);
      if (!tr) return false;
      editor.view.dispatch(tr.scrollIntoView());
      editor.view.focus();
      return true;
    },
    /** Kasten bzw. Spalten bei `pos` auflösen. */
    ungroup(pos) {
      const tr = ungroupTr(editor.state, pos);
      if (!tr) return false;
      editor.view.dispatch(tr.scrollIntoView());
      editor.view.focus();
      return true;
    },
    /** Markierte Bausteine löschen. */
    deleteMarked() {
      const { state, view } = editor;
      if (!markedBlocks(state).length) return false;
      view.dispatch(state.tr.deleteSelection().scrollIntoView());
      view.focus();
      return true;
    },
    move: (dir) => moveBlock(editor, dir),
    /** Baustein an `pos` (z. B. vom Rand ⠿) eins nach oben/unten. → neue Position oder null. */
    moveAt(pos, dir) {
      const { state, view } = editor;
      const node = state.doc.nodeAt(pos);
      if (!node) return null;
      const $pos = state.doc.resolve(pos);
      const other = $pos.index() + dir;
      if (other < 0 || other >= $pos.parent.childCount) return null;
      const tr = state.tr.delete(pos, pos + node.nodeSize);
      const target = dir < 0 ? pos - $pos.parent.child(other).nodeSize : pos + $pos.parent.child(other).nodeSize;
      tr.insert(target, node);
      if (NodeSelection.isSelectable(node)) tr.setSelection(NodeSelection.create(tr.doc, target));
      view.dispatch(tr.scrollIntoView());
      return target;
    },
    /** Baustein an `pos` als Ganzes wählen und kopieren bzw. ausschneiden (Zwischenablage des Browsers). */
    copyAt(pos, cut = false) {
      const { state, view } = editor;
      if (pos !== undefined && pos !== null && state.doc.nodeAt(pos) && NodeSelection.isSelectable(state.doc.nodeAt(pos))) {
        view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
      }
      view.focus();
      return document.execCommand(cut ? 'cut' : 'copy');
    },
    /** Was die Markierung hergibt: Text markiert, Baustein gewählt (… oder nichts). */
    hasSelection: () => !editor.state.selection.empty,
    /**
     * Einfügen aus dem Menü: Zwischenablage lesen (braucht die Erlaubnis des Browsers) und wie Strg+V einfügen –
     * Bausteine aus diesem Editor, HTML (LibreOffice, Web), Text oder ein Bild. false: nicht lesbar.
     */
    async pasteFromClipboard() {
      const { view } = editor;
      let items = null;
      try { items = await navigator.clipboard.read(); } catch (_) { items = null; }
      if (!items) {
        let text;
        try { text = await navigator.clipboard.readText(); } catch (_) { return false; }
        view.focus();
        plainUntil = Date.now() + 2000;
        if (text) view.pasteText(text);
        return true;
      }
      const get = async (type) => {
        for (const it of items) if (it.types.includes(type)) { try { return await (await it.getType(type)).text(); } catch (_) { /* weiter */ } }
        return '';
      };
      const html = await get('text/html');
      const text = await get('text/plain');
      view.focus();
      if (!html && !text) {
        for (const it of items) {
          const type = it.types.find((t) => t.startsWith('image/'));
          if (type && host.imageFromFile) {
            const blob = await it.getType(type);
            const block = await host.imageFromFile(new File([blob], `eingefuegt-${Date.now().toString(36)}.${type.includes('svg') ? 'svg' : 'png'}`, { type }));
            if (block) insertAtSelection([block]);
            return true;
          }
        }
        return true;
      }
      // Aus diesem Editor (Felder im HTML): ProseMirror liest das HTML selbst; sonst wie Strg+V.
      // pasteHTML/pasteText laufen durch handlePaste – ohne echte Zwischenablage dort: wie reiner Text durchlassen.
      const viaPm = (fn) => { plainUntil = Date.now() + 2000; fn(); plainUntil = 0; };
      if (html.includes('data-pm=')) { viaPm(() => view.pasteHTML(html)); return true; }
      if (view.state.selection.$from.parent.type.spec.code || (!html && text)) { viaPm(() => view.pasteText(text)); return true; }
      if (!pasteForeign(view, text, html)) viaPm(() => view.pasteHTML(html));
      return true;
    },
    duplicate: () => duplicate(editor),
    inTable: () => isInTable(editor.state),
    table: {
      addRowBefore: () => run(addRowBefore),
      addRowAfter: () => run(addRowAfter),
      addColumnBefore: () => run(addColumnBefore),
      addColumnAfter: () => run(addColumnAfter),
      deleteRow: () => run(deleteRow),
      deleteColumn: () => run(deleteColumn),
      deleteTable: () => run(deleteTable),
      mergeCells: () => run(mergeCells),
      splitCell: () => run(splitCell),
      /** Zelle an der Schreibmarke in `n` Zellen teilen, nebeneinander ('cols') oder untereinander ('rows'). */
      splitInto(n, dir) {
        const { state } = editor;
        const sel = state.selection;
        const $cell = sel instanceof CellSelection ? sel.$anchorCell : null;
        let cellPos = $cell ? $cell.pos : null;
        if (cellPos === null) {
          const { $from } = sel;
          for (let d = $from.depth; d > 0; d--) {
            if (['tableCell', 'tableHeader'].includes($from.node(d).type.name)) { cellPos = $from.before(d); break; }
          }
        }
        if (cellPos === null) return false;
        const $c = state.doc.resolve(cellPos);
        const tablePos = $c.before($c.depth - 1);
        const table = state.doc.nodeAt(tablePos);
        const res = table && splitTableCell(table, cellPos - tablePos - 1, n, dir);
        if (!res) return false;
        const tr = state.tr.replaceWith(tablePos, tablePos + table.nodeSize, res.table);
        tr.setSelection(TextSelection.near(tr.doc.resolve(tablePos + 1 + res.cellOffset + 1)));
        editor.view.dispatch(tr.scrollIntoView());
        editor.view.focus();
        return true;
      },
    },
    undo: () => run(undo),
    redo: () => run(redo),
  };
}
