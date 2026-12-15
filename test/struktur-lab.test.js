import test from 'node:test';
import assert from 'node:assert/strict';
import { ST_TYPES, stNormalize, stFind, stMove, stInsert, stNew, stClone, stTextW, stUntil, strukturLayout, strukturMermaid, strukturEditorJson, strukturFromEditorJson } from '../src/labs/struktur-core.js';
import { labMerge, labSvg, labValidate, labPasted } from '../src/labs/lab-core.js';
import { scoreRun } from '../src/doc/doc-quiz.js';

const tree = () => [
  { id: 'a', type: 'io', text: 'Eingabe: n' },
  { id: 'l', type: 'for', text: 'für i = 1 bis n', children: [
    { id: 'i', type: 'if', text: 'i > 3?', branches: [{ label: 'ja', children: [{ id: 'x', type: 'exit', text: 'raus' }] }, { label: 'nein', children: [{ id: 'g', type: 'cmd', text: '', gap: true }] }] },
  ] },
  { id: 's', type: 'slot' },
  { id: 'c', type: 'case', text: 'n', branches: [{ label: '1', children: [] }, { label: 'sonst', children: [{ id: 'w', type: 'while', text: 'solange x', children: [] }, { id: 'r', type: 'repeat', text: 'bis y', children: [] }, { id: 'u', type: 'sub', text: 'f()' }] }] },
];

test('Beide Bilder: jeder Baustein hat einen Platz im Bild, nichts ist undefiniert', () => {
  for (const view of ['nsd', 'pap']) {
    for (const opts of [{}, { edit: true, canInsert: () => true }]) {
      const l = strukturLayout({ title: 'T <1>', view, tree: tree() }, opts);
      assert.doesNotMatch(l.svg, /NaN|undefined|Infinity|<1>/);
      for (const id of ['a', 'l', 'i', 'x', 'g', 's', 'c', 'w', 'r', 'u', 'i:0', 'c:1']) {
        const b = l.boxes[id];
        assert.ok(b && b.x >= -0.01 && b.y >= 0 && b.x + b.w <= l.w + 0.01 && b.y + b.h <= l.h + 0.01, `${view} ${id}`);
      }
      // Einfügestellen: je Folge eine mehr als Bausteine (9 Folgen, 10 Bausteine)
      assert.equal(l.marks.length, opts.canInsert ? 19 : 0);
    }
    assert.match(labSvg({ lab: 'struktogramm', preset: { view } }), /^<svg /);
  }
});

test('Verschieben: nicht in sich selbst, Reihenfolge stimmt', () => {
  const t = stNormalize(tree());
  assert.equal(stMove(t, 'l', { c: 'i', b: 1, i: 0 }), false);
  assert.equal(stMove(t, 'a', { c: '', b: -1, i: 1 }), false);
  assert.equal(stMove(t, 'a', { c: '', b: -1, i: 3 }), true);
  assert.deepEqual(t.map((n) => n.id), ['l', 's', 'a', 'c']);
  assert.equal(stMove(t, 'a', { c: 'i', b: 1, i: 1 }), true);
  assert.deepEqual(stFind(t, 'i').node.branches[1].children.map((n) => n.id), ['g', 'a']);
  const k = stClone(t, stFind(t, 'l').node, 'u');
  stInsert(t, { c: '', b: -1, i: 0 }, k);
  const ids = []; const all = (l) => l.forEach((n) => { ids.push(n.id); all(n.children || []); (n.branches || []).forEach((b) => all(b.children)); });
  all(t);
  assert.equal(new Set(ids).size, ids.length);
  for (const type of Object.keys(ST_TYPES)) assert.equal(stNew(t, type).type, type);
});

test('Feste Vorgabe: Schüler füllen nur Text- und Baulücken', () => {
  const preset = { title: 'P', fest: true, tree: tree(), solution: { tree: [{ id: 'a', type: 'cmd', text: 'geheim' }] } };
  const mine = tree();
  mine[0].text = 'geändert';
  mine[1].children[0].branches[1].children[0].text = 'summe = summe + i';
  mine[2].children = [{ id: 'u1', type: 'cmd', text: 'eigenes' }];
  const out = labMerge('struktogramm', preset, { title: 'X', view: 'pap', tree: mine, solution: { tree: [] } });
  assert.equal(out.tree[0].text, 'Eingabe: n');
  assert.equal(stFind(out.tree, 'g').node.text, 'summe = summe + i');
  assert.equal(stFind(out.tree, 'u1').node.text, 'eigenes');
  assert.equal(out.title, 'P');
  assert.equal(out.view, 'pap');
  assert.equal(out.solution.tree[0].text, 'geheim');
  // Fehlende und fremde Bausteine ändern die Vorgabe nicht
  assert.equal(labMerge('struktogramm', preset, { tree: [] }).tree.length, 4);
  assert.equal(labPasted('struktogramm', preset, { tree: [{ id: 'z', type: 'cmd', text: 'fremd' }] }).tree.length, 4);
  // Ohne „fest“ gilt der Stand des Schülers
  assert.equal(labMerge('struktogramm', { tree: tree() }, { tree: [] }).tree.length, 0);
});

test('Prüfen der Vorgabe', () => {
  const v = (preset) => labValidate({ lab: 'struktogramm', preset });
  assert.deepEqual(v({ title: 'P', view: 'pap', fest: true, tree: tree(), solution: { tree: tree() } }), []);
  assert.match(v({ tree: [{ type: 'goto' }] })[0], /unbekannter Baustein „goto“/);
  assert.match(v({ tree: [{ type: 'constructor' }] })[0], /unbekannter/);
  assert.match(v({ tree: [{ id: 'a', type: 'cmd' }, { id: 'a', type: 'cmd' }] })[0], /doppelt/);
  assert.match(v({ solution: 'x = 1' })[0], /preset\.solution/);
  assert.match(v({ view: 'uml' })[0], /preset\.view/);
});

test('Fußgesteuert: „bis“ und „solange“', () => {
  assert.equal(stUntil('bis x > 3'), true);
  assert.equal(stUntil('solange x bis 3 läuft'), false);
  assert.equal(stUntil('wiederhole solange x < 3'), false);
});

test('Klassenarbeit: zählt als Teil der Aufgabe, im Arbeitsblatt nicht', () => {
  const doc = (kind) => ({ id: 'd', content: { kind, spec: { content: [{ type: 'task', points: 6, text: 'A' }, { type: 'lab', lab: 'struktogramm', id: 'L' }] } } });
  assert.equal(scoreRun([{ moduleId: 'lab:L', points: 0.5 }], [doc('klassenarbeit')]).total, 6);
  assert.equal(scoreRun([], [doc('arbeitsblatt')]).total, 0);
});

test('Mermaid-Code: Formen, Schleifen, Aussprung hinter die Schleife, Sonderzeichen', () => {
  const m = strukturMermaid({ title: 'P', tree: tree() });
  assert.match(m, /^flowchart TD\n  %% P\n/);
  assert.match(m, /n2\[\/"Eingabe: n"\/\]/);
  assert.match(m, /n3\{\{"für i = 1 bis n"\}\}/);
  assert.match(m, /n4\{"i #62; 3\?"\}/);
  assert.match(m, /n5 --> n3/); // zurück zum Schleifenkopf
  assert.match(m, /n3 -->\|"fertig"\| n6/);
  assert.match(m, /n4 -->\|"ja"\| n6/); // Aussprung
  const r = strukturMermaid({ tree: [{ type: 'repeat', text: 'bis x = "q"', children: [{ type: 'cmd', text: 'a[0] = 1' }] }] });
  assert.match(r, /n3 -->\|"nein"\| n2/);
  assert.match(r, /n3 -->\|"ja"\| n4/);
  assert.match(r, /bis x = #34;q#34;/);
  assert.equal(strukturMermaid({}), 'flowchart TD\n  n1(["Start"])\n  n2(["Ende"])\n  n1 --> n2\n');
});

test('Datei für den Struktogramm-Editor: Knoten, Kanten, Ja/Nein, Unterprogramme', () => {
  const d = strukturEditorJson({ title: 'P', tree: [
    { type: 'if', text: 'a?', branches: [{ label: 'nein', children: [{ type: 'cmd', text: 'N' }] }, { label: 'ja', children: [{ type: 'io', text: 'J' }] }] },
    { type: 'for', text: 'i', children: [] }, { type: 'sub', text: 'f()' }, { type: 'sub', text: 'f()' },
    { type: 'case', text: 'x', branches: [{ label: '1', children: [] }] }] });
  assert.equal(d.programName, 'P');
  const ids = new Set(d.nodes.map((n) => n.id));
  assert.equal(ids.size, d.nodes.length);
  assert.ok(d.edges.every((e) => ids.has(e.from) && ids.has(e.to)));
  const yes = d.edges.find((e) => e.label === 'Ja').to;
  assert.equal(d.nodes.find((n) => n.id === d.edges.find((e) => e.from === yes).to).text, 'J');
  assert.equal(d.edges.filter((e) => e.label === 'Exit').length, 1);
  assert.equal(new Set(d.nodes.filter((n) => n.type === 'subprogram').map((n) => n.subRef)).size, 1);
  assert.equal(Object.keys(d.subprograms).length, 1);
  assert.equal(d.nodes.filter((n) => /_case_/.test(n.id)).length, 2);
});

test('draw.io: gültige Bezüge, jede Verbindung hat Anfang und Ende, Text ist maskiert', async () => {
  const { strukturDrawio } = await import('../src/labs/struktur-drawio.js');
  for (const view of ['nsd', 'pap']) {
    const xml = strukturDrawio({ title: 'T & <1>', view, tree: [...tree(), { type: 'repeat', text: 'bis "q"', children: [] }, { type: 'if', text: 'z', branches: [{ children: [{ type: 'exit', text: 'fertig' }] }, { children: [{ type: 'exit', text: 'fertig' }] }] }] });
    assert.doesNotMatch(xml, /NaN|undefined|<1>/);
    const ids = [...xml.matchAll(/<mxCell id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length);
    for (const m of xml.matchAll(/ (?:parent|source|target)="([^"]+)"/g)) assert.ok(ids.includes(m[1]), `${view}: ${m[1]}`);
    assert.equal((xml.match(/<mxCell /g) || []).length, (xml.match(/<\/mxCell>/g) || []).length + 2);
    assert.match(strukturDrawio({ view }), /<\/mxfile>$/);
  }
  const pap = strukturDrawio({ view: 'pap', tree: tree() });
  for (const t of ['rhombus', 'hexagon', 'parallelogram', 'shape=process', 'ellipse']) assert.ok(pap.includes(t), t);
  assert.ok([...pap.matchAll(/edge="1"[^>]*>/g)].every((m) => /source=.*target=/.test(m[0])));
});

test('Datei des Struktogramm-Editors laden: gleiches Programm, Unterprogramme, Fehler', () => {
  const src = stNormalize([
    { type: 'io', text: 'Eingabe: n' }, { type: 'cmd', text: 'ausgabe_löschen()' },
    { type: 'for', text: 'i', children: [{ type: 'while', text: 'w', children: [] }, { type: 'if', text: 'a', branches: [{ label: 'ja', children: [{ type: 'exit', text: 'raus' }] }, { label: 'nein', children: [] }] }] },
    { type: 'case', text: 'x', branches: [{ label: '1', children: [] }, { label: 'sonst', children: [{ type: 'repeat', text: 'bis y', children: [{ type: 'sub', text: 'f()' }] }] }] },
  ]);
  const plain = (l) => l.map((n) => ({ type: n.type, text: n.text, ...(n.children ? { children: plain(n.children) } : {}), ...(n.branches ? { branches: n.branches.map((b) => ({ label: b.label, children: plain(b.children) })) } : {}) }));
  const file = JSON.parse(JSON.stringify(strukturEditorJson({ title: 'P', tree: src })));
  const got = strukturFromEditorJson(file);
  assert.deepEqual(plain(got.tree), plain(src));
  assert.equal(got.title, 'P');
  for (const bad of [null, {}, { nodes: [], edges: [] }, { nodes: [{ id: 'start_node_id', type: 'start' }, { id: 'a', type: 'goto' }], edges: [{ from: 'start_node_id', to: 'a' }] }]) assert.throws(() => strukturFromEditorJson(bad));
  // Kaputte Verweise und Kreise enden trotzdem
  assert.equal(strukturFromEditorJson({ nodes: [{ id: 'start_node_id', type: 'start' }, { id: 'a', type: 'command', text: 'A' }], edges: [{ from: 'start_node_id', to: 'a' }, { from: 'a', to: 'a' }, null] }).tree.length, 1);
});

test('Unterprogramme: Ablauf als eigener Abschnitt, gemeinsam für gleiche Namen', async () => {
  const { stSubs, stHandOver, stRemove } = await import('../src/labs/struktur-core.js');
  const { strukturDrawio } = await import('../src/labs/struktur-drawio.js');
  const t = stNormalize([
    { id: 'a', type: 'sub', text: 'zeige(1)', children: [{ id: 'k', type: 'cmd', text: 'INNEN' }, { id: 'n', type: 'sub', text: 'tief()', children: [{ id: 'z', type: 'cmd', text: 'TIEF' }] }] },
    { id: 'b', type: 'sub', text: 'zeige(2)' }, { id: 'c', type: 'sub', text: 'Unterprogramm()' }, { id: 'd', type: 'sub', text: 'Unterprogramm()' }]);
  assert.deepEqual(labValidate({ lab: 'struktogramm', preset: { tree: t } }), []);
  const { list, of } = stSubs(t);
  assert.deepEqual(list.map((n) => n.id), ['a', 'n', 'c', 'd']);
  assert.equal(of.get('b').id, 'a');
  for (const view of ['nsd', 'pap']) {
    const st = { view, tree: t };
    const zu = strukturLayout(st, { edit: true, emptySubs: true });
    assert.doesNotMatch(zu.svg, /INNEN/);
    assert.equal((zu.svg.match(/st-subhead/g) || []).length, 4);
    const auf = strukturLayout(st, { edit: true, open: new Set(['a']), canInsert: () => true });
    assert.match(auf.svg, /INNEN/);
    assert.doesNotMatch(auf.svg, /TIEF|NaN|undefined/);
    assert.ok(auf.marks.some((m) => m.c === 'a'));
    const bild = strukturLayout(st).svg; // Druck: alles mit Inhalt offen, ohne Schalter
    assert.match(bild, /INNEN[^]*TIEF/);
    assert.doesNotMatch(bild, /data-sub/);
    assert.match(strukturDrawio(st), /TIEF/);
  }
  assert.match(strukturMermaid({ tree: t }), /subgraph up2\["Unterprogramm: tief\(\)"\]/);
  // Hin und zurück über die Datei des Struktogramm-Editors
  const back = strukturFromEditorJson(JSON.parse(JSON.stringify(strukturEditorJson({ tree: t })))).tree;
  assert.equal(back[0].children[1].children[0].text, 'TIEF');
  assert.equal(back[1].children.length, 0);
  // Wer sich selbst aufruft, endet trotzdem
  const self = strukturEditorJson({ tree: [{ type: 'sub', text: 'f()', children: [{ type: 'sub', text: 'f()' }] }] });
  assert.equal(strukturFromEditorJson(self).tree[0].children[0].children.length, 0);
  // Kopie teilt den Ablauf; gelöscht wird nur der Aufruf
  assert.equal(stClone(t, t[0]).children.length, 0);
  stHandOver(t, t[0]);
  stRemove(t, 'a');
  assert.equal(t[0].children[0].text, 'INNEN');
  // Lücke im Unterprogramm einer festen Vorgabe
  const m = labMerge('struktogramm', { fest: true, tree: [{ id: 'f', type: 'sub', text: 'f()', children: [{ id: 'g', type: 'cmd', gap: true, text: '' }] }] }, { tree: [{ id: 'f', type: 'sub', text: 'x', children: [{ id: 'g', type: 'cmd', text: 'neu' }] }] });
  assert.equal(m.tree[0].text, 'f()');
  assert.equal(m.tree[0].children[0].text, 'neu');
});

test('Druck: je Unterprogramm ein eigenes Bild', async () => {
  const { labPartCount } = await import('../src/labs/lab-core.js');
  const block = { lab: 'struktogramm', preset: { view: 'pap', tree: [{ type: 'sub', text: 'f()', children: [{ type: 'cmd', text: 'INNEN' }] }, { type: 'sub', text: 'leer()' }] } };
  assert.equal(labPartCount(block), 2);
  assert.equal(labPartCount({ lab: 'logik' }), 1);
  assert.doesNotMatch(labSvg(block, null, { part: 0 }), /INNEN/);
  assert.match(labSvg(block, null, { part: 1 }), /Unterprogramm: f\(\)[^]*INNEN|INNEN[^]*Unterprogramm: f\(\)/);
});

test('PAP: „nein“ an der fußgesteuerten Schleife steht rechts der Rückführung', () => {
  const { svg } = strukturLayout({ view: 'pap', tree: [{ id: 'r', type: 'repeat', text: 'bis tipp = geheim', children: [{ type: 'cmd', text: 'x' }] }] });
  const x = Number(/<text x="([\d.]+)"[^>]*>(?:<tspan[^>]*>)?nein/.exec(svg)[1]);
  const back = Math.min(...[...svg.matchAll(/<line x1="([\d.]+)" y1="[\d.]+" x2="\1"/g)].map((m) => Number(m[1])));
  assert.ok(x - stTextW('nein') > back, `${x} ${back}`);
});
