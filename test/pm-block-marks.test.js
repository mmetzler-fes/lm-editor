// Mehrere Bausteine markieren: Auswahl, Kopieren/Löschen über die Auswahl, Gruppieren und Auflösen.
import { parseHTML } from 'linkedom';
import { describe, it, expect } from './expect.js';

const { window, document } = parseHTML('<!doctype html><html><body></body></html>');
globalThis.window ??= window;
globalThis.document ??= document;
const { Editor, PmNode, TextSelection, NodeSelection } = await import('../src/vendor/tiptap/tiptap.mjs');
const { pmExtensions } = await import('../src/doc/pm-tiptap.js');
const { specToPm, pmToSpec } = await import('../src/doc/pm-convert.js');
const { BlockSelection, blocksSelection, toggleBlock, extendBlocks, groupTr, ungroupTr, markedBlocks, topBlockAt } = await import('../src/editor/pm-block-marks.js');

const editor = new Editor({ element: null, extensions: pmExtensions() });
const EditorState = editor.state.constructor;
const table = (name) => ({ type: 'table', header: [name], rows: [['1']] });
const stateOf = (content) => {
  const doc = PmNode.fromJSON(editor.schema, specToPm({ content }));
  return EditorState.create({ doc, schema: editor.schema });
};
const tops = (state) => { const ps = []; state.doc.forEach((_n, p) => ps.push(p)); return ps; };
const specOf = (state) => pmToSpec(state.doc.toJSON()).content.map(({ id, ...b }) => b);
const strip = (b) => JSON.parse(JSON.stringify(b, (k, v) => (k === 'id' ? undefined : v)));

describe('Bausteine markieren', () => {
  const state = stateOf([table('A'), { type: 'text', text: 'Zwischen' }, table('B'), table('C')]);
  const [a, t, b, c] = tops(state);

  it('Strg+Klick: schon die erste Tabelle ist markiert, die zweite kommt dazu, nochmals → wieder heraus', () => {
    const first = toggleBlock(state, a);
    expect(first instanceof BlockSelection).toBe(true);
    expect(first.positions).toEqual([a]);
    const s1 = state.apply(state.tr.setSelection(first));
    const sel = toggleBlock(s1, b);
    expect(sel.positions).toEqual([a, b]);
    const s2 = s1.apply(s1.tr.setSelection(sel));
    expect(markedBlocks(s2)).toEqual([a, b]);
    expect(toggleBlock(s2, b).positions).toEqual([a]);
    const s3 = s2.apply(s2.tr.setSelection(toggleBlock(s2, b)));
    expect(toggleBlock(s3, a) instanceof BlockSelection).toBe(false);
  });

  it('Schreibmarke im Text zählt nicht mit, ein gewählter Baustein (⠿) schon', () => {
    const s1 = state.apply(state.tr.setSelection(TextSelection.create(state.doc, t + 3)));
    expect(topBlockAt(s1.doc, s1.selection.head)).toBe(t);
    expect(toggleBlock(s1, c).positions).toEqual([c]);
    const s2 = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, a)));
    expect(toggleBlock(s2, c).positions).toEqual([a, c]);
  });

  it('Umschalt an ⠿: alles dazwischen', () => {
    const s1 = state.apply(state.tr.setSelection(blocksSelection(state.doc, [a])));
    expect(extendBlocks(s1, c).positions).toEqual([a, t, b, c]);
  });

  it('Kopieren: alle markierten in Reihenfolge, nicht das dazwischen', () => {
    const sel = new BlockSelection(state.doc, [c, a]);
    const slice = sel.content();
    expect(slice.openStart).toBe(0);
    expect(slice.content.childCount).toBe(2);
    expect(slice.content.child(0).textContent).toBe('A1');
    expect(slice.content.child(1).textContent).toBe('C1');
  });

  it('Löschen: nur die markierten, der Text dazwischen bleibt', () => {
    const s1 = state.apply(state.tr.setSelection(new BlockSelection(state.doc, [a, c])));
    const s2 = s1.apply(s1.tr.deleteSelection());
    expect(specOf(s2).map((x) => x.type)).toEqual(['text', 'table']);
    expect(specOf(s2)[1].header[0]).toBe('B');
  });

  it('Auswahl wandert bei Änderungen davor mit', () => {
    const s1 = state.apply(state.tr.setSelection(new BlockSelection(state.doc, [b, c])));
    const s2 = s1.apply(s1.tr.insert(0, editor.schema.nodes.paragraph.create(null, editor.schema.text('neu'))));
    expect(s2.selection instanceof BlockSelection).toBe(true);
    expect(s2.selection.positions.map((p) => s2.doc.nodeAt(p).textContent)).toEqual(['B1', 'C1']);
  });
});

describe('Gruppieren', () => {
  const four = [table('A'), table('B'), table('C'), table('D')];

  it('vier Tabellen nebeneinander in 2 Spalten: je zwei, der Reihe nach', () => {
    const state = stateOf(four);
    const s2 = state.apply(groupTr(state, tops(state), 'columns', 2));
    const [cols] = strip(specOf(s2));
    expect(specOf(s2).length).toBe(1);
    expect(cols.type).toBe('columns');
    expect(cols.blocks.map((col) => col.blocks.map((x) => x.header[0]))).toEqual([['A', 'B'], ['C', 'D']]);
  });

  it('drei Spalten bei vier Bausteinen: 2 + 1 + 1; weniger Bausteine als Spalten: je einer', () => {
    const state = stateOf(four);
    const cols = specOf(state.apply(groupTr(state, tops(state), 'columns', 3)))[0];
    expect(cols.blocks.map((col) => col.blocks.length)).toEqual([2, 1, 1]);
    const two = stateOf([table('A'), table('B')]);
    expect(specOf(two.apply(groupTr(two, tops(two), 'columns', 3)))[0].blocks.length).toBe(2);
  });

  it('nicht zusammenhängend: die Gruppe steht am ersten, der Rest bleibt', () => {
    const state = stateOf([table('A'), { type: 'text', text: 'Mitte' }, table('B')]);
    const [a, , b] = tops(state);
    const out = specOf(state.apply(groupTr(state, [a, b], 'box')));
    expect(out.map((x) => x.type)).toEqual(['box', 'text']);
    expect(out[0].blocks.map((x) => x.header[0])).toEqual(['A', 'B']);
  });

  it('Spalten auflösen: Inhalt an ihre Stelle, danach markiert', () => {
    const state = stateOf([{ type: 'columns', blocks: [{ type: 'column', blocks: [table('A')] }, { type: 'column', blocks: [table('B'), table('C')] }] }]);
    const s2 = state.apply(ungroupTr(state, 0));
    expect(specOf(s2).map((x) => x.header[0])).toEqual(['A', 'B', 'C']);
    expect(s2.selection instanceof BlockSelection).toBe(true);
    expect(s2.selection.positions.length).toBe(3);
  });

  it('Kasten mit Titel auflösen: Titel als fetter Absatz', () => {
    const state = stateOf([{ type: 'box', title: 'Daten', blocks: [table('A')] }]);
    const out = specOf(state.apply(ungroupTr(state, 0)));
    expect(out[0]).toEqual({ type: 'text', text: '**Daten**' });
    expect(out[1].type).toBe('table');
  });

  it('kein Behälter: nichts', () => {
    const state = stateOf([{ type: 'text', text: 'x' }, ...four]);
    expect(ungroupTr(state, 0)).toBe(null);
  });

  it('Tabelle als Rahmen auflösen: der Inhalt der Zellen steht untereinander', () => {
    const state = stateOf([{ type: 'table', rows: [[{ blocks: [table('A')] }], [{ blocks: [table('B')] }], ['']] }]);
    const tr = ungroupTr(state, 0);
    const kids = [];
    tr.doc.forEach((n) => kids.push(n.type.name));
    expect(kids.join()).toBe('table,table');
  });

  it('im Bereich markieren wie im Dokument, aber nicht über seinen Rand', () => {
    const state = stateOf([table('A'), { type: 'orientation', orientation: 'landscape', blocks: [table('B'), table('C'), table('D')] }]);
    const [a, q] = tops(state);
    const [b, c, d] = [q + 1, q + 1 + state.doc.nodeAt(q + 1).nodeSize, 0];
    const dPos = c + state.doc.nodeAt(c).nodeSize;
    expect(topBlockAt(state.doc, c + 3)).toBe(c);
    const s1 = state.apply(state.tr.setSelection(toggleBlock(state, b)));
    expect(extendBlocks(s1, dPos).positions).toEqual([b, c, dPos]);
    // Klick außerhalb: neue Markierung dort, nicht gemischt
    expect(toggleBlock(s1, a).positions).toEqual([a]);
    const s2 = s1.apply(s1.tr.setSelection(extendBlocks(s1, dPos)));
    const out = specOf(s2.apply(groupTr(s2, s2.selection.positions, 'box')));
    expect(out[1].blocks.map((x) => x.type)).toEqual(['box']);
    expect(groupTr(s2, s2.selection.positions, 'landscape')).toBe(null);
    void d;
  });

  it('Im Querformat setzen und wieder auflösen; kein Bereich im Bereich', () => {
    const state = stateOf([{ type: 'text', text: 'Vor' }, table('A'), table('B')]);
    const [, a, b] = tops(state);
    const s2 = state.apply(groupTr(state, [a, b], 'landscape'));
    const out = specOf(s2);
    expect(out.map((x) => x.type)).toEqual(['text', 'orientation']);
    expect(out[1].orientation).toBe('landscape');
    expect(out[1].blocks.map((x) => x.header[0])).toEqual(['A', 'B']);
    expect(groupTr(s2, tops(s2), 'portrait')).toBe(null);
    const back = s2.apply(ungroupTr(s2, tops(s2)[1]));
    expect(specOf(back).map((x) => x.type)).toEqual(['text', 'table', 'table']);
  });
});
