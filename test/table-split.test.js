import { describe, it, expect } from './expect.js';
import { pmSchema } from '../src/doc/pm-tiptap.js';
import { specToPm, pmToSpec } from '../src/doc/pm-convert.js';
import { splitTableCell } from '../src/editor/table-split.js';
import { TableMap } from '../src/vendor/tiptap/tiptap.mjs';

const schema = pmSchema();
const tableOf = (block) => schema.nodeFromJSON(specToPm({ content: [block] })).firstChild;
const specOf = (table) => pmToSpec({ type: 'doc', content: [table.toJSON()] }).content[0];
const cellAt = (table, r, c) => { const m = TableMap.get(table); return m.map[r * m.width + c]; };
const text = (cell) => (typeof cell === 'string' ? cell : cell.text || '');

describe('Zelle teilen', () => {
  it('eine Zelle in 4 nebeneinander: Spalten kommen dazu, die anderen Zeilen werden breiter', () => {
    const t = tableOf({ type: 'table', widths: ['8cm', '8cm'], rows: [['a', 'b'], ['c', 'd']] });
    const res = splitTableCell(t, cellAt(t, 0, 0), 4, 'cols');
    expect(TableMap.get(res.table).width).toBe(5);
    const spec = specOf(res.table);
    expect(spec.rows[0].map(text)).toEqual(['a', '', '', '', 'b']);
    expect(spec.rows[1][0]).toEqual({ text: 'c', colspan: 4 });
    expect(spec.widths).toEqual(['2cm', '2cm', '2cm', '2cm', '8cm']);
  });
  it('eine Zelle in 3 untereinander: Zeilen kommen dazu, die Nachbarzelle wird höher', () => {
    const t = tableOf({ type: 'table', rows: [['a', 'b'], ['c', 'd']] });
    const res = splitTableCell(t, cellAt(t, 0, 1), 3, 'rows');
    const m = TableMap.get(res.table);
    expect(m.height).toBe(4);
    const spec = specOf(res.table);
    expect(spec.rows[0][0]).toEqual({ text: 'a', rowspan: 3 });
    expect(spec.rows.map((r) => r.map(text))).toEqual([['a', 'b'], [''], [''], ['c', 'd']]);
  });
  it('verbundene Zelle (colspan 4) in 2: keine neue Spalte', () => {
    const t = tableOf({ type: 'table', rows: [[{ text: 'x', colspan: 4 }], ['1', '2', '3', '4']] });
    const res = splitTableCell(t, cellAt(t, 0, 0), 2, 'cols');
    expect(TableMap.get(res.table).width).toBe(4);
    expect(specOf(res.table).rows[0]).toEqual([{ text: 'x', colspan: 2 }, { colspan: 2 }]);
  });
  it('Zelle mit rowspan 2 in 4 untereinander: eine Zeile in der Spanne, zwei neue', () => {
    const t = tableOf({ type: 'table', rows: [[{ text: 'x', rowspan: 2 }, 'a'], ['b']] });
    const res = splitTableCell(t, cellAt(t, 0, 0), 4, 'rows');
    const spec = specOf(res.table);
    expect(spec.rows.map((r) => r.map(text))).toEqual([['x', 'a'], ['', 'b'], [''], ['']]);
    expect(spec.rows[1][1]).toEqual({ text: 'b', rowspan: 3 });
    expect(() => TableMap.get(res.table)).not.toThrow();
  });
});
