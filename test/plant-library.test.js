import { test } from 'node:test';
import assert from 'node:assert/strict';
import { folderOptions, folderPath, folderSubtree, findFolder, folderCount, localLibrary } from '../src/labs/plant-library.js';

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
let n = 0;
const uid = (p) => `${p}${++n}`;

test('Ordnerbaum: Pfad, Reihenfolge, Unterbaum, Suche nach Namen, Anzahl', () => {
  const f = [{ id: 'b', name: 'Bördel', parentId: 'p' }, { id: 'p', name: 'PLC-Lab', parentId: '' }, { id: 'a', name: 'Abitur', parentId: '' }];
  assert.equal(folderPath(f, 'b'), 'PLC-Lab / Bördel');
  assert.deepEqual(folderOptions(f).map((x) => `${x.depth}${x.name}`), ['0Abitur', '0PLC-Lab', '1Bördel']);
  assert.deepEqual([...folderSubtree(f, 'p')].sort(), ['b', 'p']);
  assert.equal(findFolder(f, 'plc-lab')?.id, 'p');
  assert.equal(folderCount(f, [{ folderId: 'b' }, { folderId: 'p' }, { folderId: '' }], 'p'), 2);
});

test('Bibliothek im Browser: Ordner anlegen, verschieben (ohne Schleife), Eintrag verschieben, Ordner löschen rückt nach oben', async () => {
  const lib = localLibrary(mem(), uid);
  const { id: p } = await lib.createFolder('PLC-Lab');
  const { id: b } = await lib.createFolder('Bördel', p);
  const { id } = await lib.save({ title: 'Bördel 27', data: { plant: { items: [] } }, folderId: b });
  await assert.rejects(lib.updateFolder(p, { parentId: b }), /sich selbst/);
  await lib.update(id, { folderId: p });
  assert.equal((await lib.list())[0].folderId, p);
  await lib.save({ id, title: 'Bördel 27 neu', data: { plant: { items: [] } } });
  assert.equal((await lib.list())[0].folderId, p, 'Überschreiben behält den Ordner');
  await lib.update(id, { folderId: b });
  await lib.removeFolder(b);
  assert.equal((await lib.list())[0].folderId, p);
  assert.deepEqual((await lib.folders()).map((x) => x.name), ['PLC-Lab']);
});
