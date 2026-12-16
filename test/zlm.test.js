import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from '../src/vendor/fflate/fflate.js';
import { createZlm, createModuleZlm, mainModuleOf, writeZlm, readZlm, studentVersionOf, specForView, specFromView, ZlmError, ZLM_MIME, FORMAT_VERSION } from '../src/zlm/zlm.js';

const now = new Date('2026-10-23T10:00:00Z');

function sample() {
  const doc = createZlm({ title: 'Ohm', now });
  doc.spec.content.push({ id: 'b7k2m9qa', type: 'karo', lines: 6 }, { id: 'q2w3e4r5', type: 'quiz', module: 'k3f9a2x1' });
  doc.modules.k3f9a2x1 = { id: 'k3f9a2x1', type: 'trueFalse', title: 'Kurzquiz', content: { question: 'R = U/I?', correct: true } };
  doc.media['schaltung.png'] = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  doc.layers.teacher = { id: 'teacher', role: 'teacher', blocks: { b7k2m9qa: { items: [], karoLines: 10 } } };
  return doc;
}

test('schreiben und wieder lesen ergibt dasselbe Dokument', () => {
  const doc = sample();
  const back = readZlm(writeZlm(doc, { now }));
  assert.deepEqual(back.spec, doc.spec);
  assert.deepEqual(back.modules, doc.modules);
  assert.deepEqual(back.layers, doc.layers);
  assert.deepEqual([...back.media['schaltung.png']], [...doc.media['schaltung.png']]);
  assert.equal(back.manifest.title, 'Ohm');
  assert.equal(back.manifest.version, FORMAT_VERSION);
});

test('mimetype steht vorne und unkomprimiert', () => {
  const bytes = writeZlm(sample(), { now });
  // Lokaler Kopf: Signatur, Methode an Byte 8 (0 = gespeichert), Name ab Byte 30.
  assert.equal(bytes[8], 0);
  const nameLen = bytes[26];
  assert.equal(new TextDecoder().decode(bytes.subarray(30, 30 + nameLen)), 'mimetype');
  assert.equal(new TextDecoder().decode(bytes.subarray(30 + nameLen, 30 + nameLen + ZLM_MIME.length)), ZLM_MIME);
});

test('kein ZIP und falscher mimetype werden abgelehnt', () => {
  assert.throws(() => readZlm(strToU8('Hallo')), ZlmError);
  const other = zipSync({ mimetype: strToU8('application/zip'), 'manifest.json': strToU8('{}') });
  assert.throws(() => readZlm(other), /mimetype/);
});

test('neuere Formatversion wird mit Hinweis abgelehnt', () => {
  const bytes = zipSync({
    mimetype: strToU8(ZLM_MIME),
    'manifest.json': strToU8(JSON.stringify({ format: 'zlm', version: FORMAT_VERSION + 1, kind: 'worksheet' })),
    'document.json': strToU8('{"spec":{"content":[]}}'),
  });
  assert.throws(() => readZlm(bytes), /aktualisieren/);
});

test('Pfade mit .. werden abgelehnt', () => {
  const bytes = zipSync({
    mimetype: strToU8(ZLM_MIME),
    'manifest.json': strToU8(JSON.stringify({ format: 'zlm', version: 1, kind: 'worksheet' })),
    'document.json': strToU8('{"spec":{"content":[]}}'),
    'media/../../boese.sh': strToU8('rm -rf /'),
  });
  assert.throws(() => readZlm(bytes), /Unzulässiger Pfad/);
});

test('zu große Einträge werden vor dem Auspacken abgelehnt', () => {
  const bytes = zipSync({
    mimetype: strToU8(ZLM_MIME),
    'manifest.json': strToU8(JSON.stringify({ format: 'zlm', version: 1, kind: 'worksheet' })),
    'document.json': strToU8('{"spec":{"content":[]}}'),
    'media/gross.bin': new Uint8Array(51e6),
  });
  assert.throws(() => readZlm(bytes), /zu groß/);
});

test('unzulässige Namen beim Schreiben', () => {
  const doc = sample();
  doc.modules['../x'] = {};
  assert.throws(() => writeZlm(doc), ZlmError);
});

test('Stand des Stift-Editors ↔ Ebene der Datei', async () => {
  const { editorStateOf, layerOf } = await import('../src/zlm/zlm.js');
  assert.equal(editorStateOf(undefined), null);
  const state = { v: 1, bg: 'paper', ruler: { visible: false }, pages: [{ items: [] }], layer: { blocks: { b7k2m9qa: { items: [], karoLines: 10, at: 120 } } } };
  const layer = layerOf(state);
  assert.equal(layer.role, 'teacher');
  assert.deepEqual(layer.blocks, state.layer.blocks);
  assert.deepEqual(editorStateOf(layer), state);
  const doc = sample();
  doc.layers.teacher = layer;
  assert.deepEqual(readZlm(writeZlm(doc, { now })).layers.teacher, layer);

  // Selbst eingefügte Schreibfelder (⊕) gehen hin und zurück mit.
  const withInserts = { ...state, layer: { ...state.layer, inserts: [{ id: 'ins1', after: null, pattern: 'karo' }] } };
  const layer2 = layerOf(withInserts);
  assert.deepEqual(layer2.inserts, [{ id: 'ins1', after: null, pattern: 'karo' }]);
  assert.deepEqual(editorStateOf(layer2), withInserts);
});

test('Dokument-ID: neu vergeben, fehlende beim Lesen ergänzt', () => {
  const doc = createZlm({ now });
  assert.match(doc.manifest.id, /^[a-z0-9]{16}$/);
  delete doc.manifest.id;
  assert.match(readZlm(writeZlm(doc, { now })).manifest.id, /^[a-z0-9]{16}$/);
});

test('Schülerfassung: ohne Lösungen, Beschriftung und was nur dort vorkam', () => {
  const doc = createZlm({ title: 'Ohm', now });
  doc.spec.content.push(
    { id: 'a', type: 'text', text: 'Aufgabe' },
    { id: 'b', type: 'image', src: 'media/bleibt.png' },
    { id: 'c', type: 'quiz', module: 'q1' },
    { id: 'd', type: 'solution', blocks: [{ type: 'text', text: 'GEHEIM' }, { type: 'image', src: 'media/loesung.png' }, { type: 'quiz', module: 'q2' }] },
    { id: 'e', type: 'task', blocks: [{ type: 'box', blocks: [{ type: 'solution', blocks: [{ type: 'text', text: 'GEHEIM' }] }, { type: 'text', text: 'Hinweis' }] }] },
  );
  doc.modules.q1 = { id: 'q1', type: 'trueFalse', title: 'Bleibt', content: {} };
  doc.modules.q2 = { id: 'q2', type: 'trueFalse', title: 'Nur in der Lösung', content: {} };
  doc.media['bleibt.png'] = new Uint8Array([1]);
  doc.media['loesung.png'] = new Uint8Array([2]);
  doc.media['nicht-bleibt.png'] = new Uint8Array([3]);
  doc.layers.teacher = { id: 'teacher', role: 'teacher', blocks: { a: { items: [{ id: 's', type: 'text', text: 'GEHEIM' }] } } };
  doc.preview = new Uint8Array([9]);

  const out = readZlm(writeZlm(studentVersionOf(doc), { now }));
  assert.ok(!JSON.stringify([out.spec, out.modules, out.layers]).includes('GEHEIM'));
  assert.ok(JSON.stringify(out.spec).includes('Hinweis'));
  assert.deepEqual(Object.keys(out.modules), ['q1']);
  assert.deepEqual(Object.keys(out.media), ['bleibt.png']);
  assert.deepEqual(out.layers, {});
  assert.equal(out.preview, null);
  assert.equal(out.manifest.variant, 'student');
  assert.notEqual(out.manifest.id, doc.manifest.id);
  // Das Original bleibt unberührt.
  assert.ok(JSON.stringify(doc.spec).includes('GEHEIM'));
  assert.ok(doc.layers.teacher);
  assert.ok(doc.media['loesung.png']);
});

test('specFromView: vorhandene Bilder behalten ihren Namen, neue kommen nach media/', () => {
  const doc = sample();
  doc.spec.content.push({ type: 'image', src: 'media/schaltung.png' }, { type: 'box', blocks: [{ type: 'image', src: 'media/schaltung.png' }] });
  const view = specForView(doc);
  assert.match(view.content.at(-2).src, /^data:image\/png/);
  const png = 'data:image/png;base64,AQIDBA==';
  view.content.push({ type: 'image', src: png }, { type: 'group', items: [{ src: png }, { text: 'x' }] }, { type: 'image', src: 'https://example.invalid/a.png' });
  const back = specFromView(doc, view);
  assert.equal(back.content[back.content.length - 5].src, 'media/schaltung.png');
  assert.equal(back.content[back.content.length - 4].blocks[0].src, 'media/schaltung.png');
  const added = back.content[back.content.length - 3].src;
  assert.match(added, /^media\/bild-[a-z0-9]+\.png$/);
  assert.equal(back.content[back.content.length - 2].items[0].src, added, 'gleiches Bild liegt nur einmal da');
  assert.equal(back.content[back.content.length - 1].src, 'https://example.invalid/a.png');
  assert.deepEqual([...doc.media[added.slice(6)]], [1, 2, 3, 4]);
  assert.equal(Object.keys(doc.media).length, 2);
  // Danach lässt sich die Datei schreiben und wieder lesen.
  assert.deepEqual([...readZlm(writeZlm(doc, { now })).media[added.slice(6)]], [1, 2, 3, 4]);
});

test('Art module: Quiz ohne Dokument, mit Untermodul und App-Datei', () => {
  const quiz = { id: 'k3f9a2x1', type: 'multipleChoice', title: 'Ohm-Quiz', content: { question: 'R?' } };
  const kid = { id: 'k3f9a2x2', parentId: 'k3f9a2x1', type: 'trueFalse', title: 'Teil', content: {} };
  const doc = createModuleZlm({ module: quiz, children: [kid], media: { 'app-1.html': strToU8('<p>x</p>') }, now });
  assert.equal(doc.manifest.kind, 'module');
  assert.deepEqual(doc.spec.content.map((b) => [b.type, b.module]), [['quiz', 'k3f9a2x1']]);
  const back = readZlm(writeZlm(doc, { now }));
  assert.equal(back.manifest.module, 'k3f9a2x1');
  assert.deepEqual(mainModuleOf(back), quiz);
  assert.deepEqual(back.modules.k3f9a2x2, kid);
  assert.equal(new TextDecoder().decode(back.media['app-1.html']), '<p>x</p>');
  assert.equal(mainModuleOf(readZlm(writeZlm(sample(), { now }))), null);
});

test('Art module ohne genanntes Modul wird abgelehnt', () => {
  const doc = createModuleZlm({ module: { id: 'k3f9a2x1', type: 'trueFalse', title: 'Q', content: {} }, now });
  doc.manifest.module = 'fehlt12345';
  assert.throws(() => writeZlm(doc, { now }), /manifest.module/);
});

test('Bilder in Laboren (Vorlage, Musterlösung) und Tabellenzellen: aus media/ in die Ansicht und zurück, auch im Druck', async () => {
  const { renderJob } = await import('../src/print/render-job.js');
  const doc = createZlm({ title: 'ERM', now });
  doc.media['v.svg'] = strToU8('<svg xmlns="http://www.w3.org/2000/svg"/>');
  doc.media['z.png'] = new Uint8Array([1, 2]);
  doc.spec.content = [
    { id: 'l', type: 'lab', lab: 'zeichnung', preset: { template: { src: 'media/v.svg', w: 300, h: 200 }, solution: { src: 'media/v.svg', w: 300, h: 200 } } },
    { id: 't', type: 'table', rows: [[{ text: 'a', images: [{ src: 'media/z.png' }] }, { blocks: [{ type: 'image', src: 'media/z.png' }] }]] },
  ];
  const view = specForView(doc);
  assert.match(view.content[0].preset.template.src, /^data:image\/svg\+xml;base64,/);
  assert.match(view.content[0].preset.solution.src, /^data:image\/svg\+xml;base64,/);
  assert.match(view.content[1].rows[0][0].images[0].src, /^data:image\/png/);
  assert.match(view.content[1].rows[0][1].blocks[0].src, /^data:image\/png/);
  assert.deepEqual(specFromView(doc, view), doc.spec);
  assert.equal(Object.keys(doc.media).length, 2);
  const { job, warnings } = renderJob(doc.spec, { media: doc.media });
  assert.deepEqual(warnings, []);
  assert.equal(job.spec.content[0].type, 'image');
  assert.ok(job.files[job.spec.content[0].file]);
  assert.equal(job.spec.content[1].type, 'solution');
});

test('Kopfzeile der Vorlage: in die Datei, zurück und auch in der Schülerfassung', async () => {
  const { setTemplateHead, templateHeadOf } = await import('../src/zlm/zlm.js');
  const src = 'data:image/png;base64,AQIDBA==';
  const doc = createZlm({ title: 'KA', now });
  assert.equal(templateHeadOf(doc), null);
  setTemplateHead(doc, { src, cm: 3.12345 });
  assert.deepEqual(templateHeadOf(readZlm(writeZlm(doc, { now }))), { src, cm: 3.123 });
  assert.deepEqual(templateHeadOf(readZlm(writeZlm(studentVersionOf(doc), { now }))), { src, cm: 3.123 });
  doc.manifest.templateHead.cm = 'x';
  assert.equal(templateHeadOf(doc), null);
});
