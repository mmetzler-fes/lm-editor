// ==================== ZELLE TEILEN (wie LibreOffice „Zellen teilen …“) ====================
//
// prosemirror-tables kann nur verbundene Zellen wieder auftrennen. Hier wird eine beliebige Zelle in
// n Zellen nebeneinander (Spalten) oder untereinander (Zeilen) geteilt. Reicht ihre Breite bzw. Höhe
// nicht, kommen Spalten bzw. Zeilen hinzu, und die übrigen Zellen dort werden entsprechend breiter
// bzw. höher (colspan/rowspan) – die anderen Zeilen sehen aus wie vorher.

import { TableMap } from '../vendor/tiptap/tiptap.mjs';

const cmOf = (w) => {
  const m = /^([\d.]+)\s*(cm|mm)?$/.exec(String(w ?? '').trim());
  if (!m || !Number(m[1])) return null;
  return m[2] === 'mm' ? Number(m[1]) / 10 : Number(m[1]);
};

/** `total` auf `n` Teile, möglichst gleich (die ersten bekommen den Rest). */
function parts(total, n) {
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => base + (i < total % n ? 1 : 0));
}

/**
 * Tabelle `table`, Zelle bei `cellOffset` (Position innerhalb der Tabelle, wie TableMap sie zählt)
 * in `n` Zellen teilen; `dir`: 'cols' (nebeneinander) oder 'rows' (untereinander).
 * → { table, cellOffset } (neue Tabelle, Lage der ersten neuen Zelle) oder null.
 */
export function splitTableCell(table, cellOffset, n, dir) {
  n = Math.round(Number(n));
  if (!(n >= 2 && n <= 20)) return null;
  const map = TableMap.get(table);
  const rect = map.findCell(cellOffset);
  const target = table.nodeAt(cellOffset);
  if (!target) return null;
  const { schema } = table.type;
  const empty = (type, attrs) => type.create(attrs, schema.nodes.paragraph.create());
  const cols = dir === 'cols';
  const span = cols ? rect.right - rect.left : rect.bottom - rect.top;
  const add = Math.max(0, n - span); // neue Spalten bzw. Zeilen
  const pieces = parts(Math.max(span, n), n);
  const pieceAttrs = (i) => (cols
    ? { ...target.attrs, colspan: pieces[i] }
    : { ...target.attrs, rowspan: pieces[i] });
  const first = target.type.create(pieceAttrs(0), target.content, target.marks);

  // Zellen aller Zeilen mit ihrer Lage im Raster.
  const rows = [];
  let offset = 0;
  table.forEach((row) => {
    const cells = [];
    let o = offset + 1;
    row.forEach((cell) => { cells.push({ cell, offset: o, rect: map.findCell(o) }); o += cell.nodeSize; });
    rows.push({ row, cells });
    offset += row.nodeSize;
  });

  // Untereinander: Teil i steht in Zeile rowOf[i] (ab der untersten Zeile der Zelle in neuen Zeilen).
  const rowOf = [];
  if (!cols) { let at = rect.top; for (let i = 0; i < n; i++) { rowOf.push(at); at += pieces[i]; } }
  const extra = new Map(); // Zeile → Teile, die dort an Spalte rect.left eingesetzt werden
  for (let i = 1; i < rowOf.length; i++) {
    if (!extra.has(rowOf[i])) extra.set(rowOf[i], []);
    extra.get(rowOf[i]).push(empty(target.type, pieceAttrs(i)));
  }

  const out = [];
  rows.forEach(({ row, cells }, r) => {
    const next = [];
    // Nur Zeilen innerhalb der Zelle bekommen hier einen Teil; neue Zeilen kommen danach.
    let placed = !(extra.has(r) && r > rect.top && r < rect.bottom);
    const place = () => { if (!placed) { next.push(...extra.get(r)); placed = true; } };
    for (const c of cells) {
      if (!placed && c.rect.left > rect.left) place();
      if (c.offset === cellOffset) {
        next.push(first);
        if (cols) for (let i = 1; i < n; i++) next.push(empty(target.type, pieceAttrs(i)));
        continue;
      }
      // Andere Zellen über der Spalte (bzw. Zeile) der geteilten: so viel breiter (höher), wie dazukommt.
      const across = cols
        ? c.rect.left <= rect.left && c.rect.right > rect.left
        : c.rect.top <= rect.bottom - 1 && c.rect.bottom > rect.bottom - 1;
      if (add && across) {
        next.push(c.cell.type.create(cols
          ? { ...c.cell.attrs, colspan: (c.cell.attrs.colspan || 1) + add }
          : { ...c.cell.attrs, rowspan: (c.cell.attrs.rowspan || 1) + add }, c.cell.content, c.cell.marks));
      } else next.push(c.cell);
    }
    place();
    out.push(row.type.create(row.attrs, next, row.marks));
    // Neue Zeilen direkt nach der untersten Zeile der Zelle.
    if (!cols && r === rect.bottom - 1) {
      for (let k = rect.bottom; k < rect.top + Math.max(span, n); k++) out.push(row.type.create({ ...row.attrs }, extra.get(k) || []));
    }
  });

  let attrs = table.attrs;
  if (add) {
    if (cols && Array.isArray(attrs.widths) && attrs.widths.length) {
      const was = attrs.widths;
      const fixed = Array.from({ length: span }, (_, i) => cmOf(was[rect.left + i]));
      const total = fixed.every((x) => x) ? fixed.reduce((a, b) => a + b, 0) : null;
      const each = total ? `${Math.round((total / n) * 100) / 100}cm` : '';
      attrs = { ...attrs, widths: [...was.slice(0, rect.left), ...Array(n).fill(each), ...was.slice(rect.right)] };
    }
    if (!cols && Array.isArray(attrs.heights) && attrs.heights.length) {
      const was = attrs.heights;
      attrs = { ...attrs, heights: [...was.slice(0, rect.bottom), ...Array(add).fill(''), ...was.slice(rect.bottom)] };
    }
  }
  const next = table.type.create(attrs, out, table.marks);
  return { table: next, cellOffset: firstCellOffset(next, rect.top, rect.left) };
}

function firstCellOffset(table, top, left) {
  const map = TableMap.get(table);
  return map.map[top * map.width + left];
}
