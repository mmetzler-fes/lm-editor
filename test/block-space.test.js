import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSize, pickHeight } from '../src/doc/block-space.js';

const e = (w, h, s = 'a', v = 900) => ({ w, v, h, s });

test('Höhe: nächstgelegene Breite, gleicher Inhalt geht vor, weit Entferntes zählt nicht', () => {
  const list = [e(640, 500), e(700, 560), e(660, 900, 'alt')];
  assert.equal(pickHeight(list, { w: 642, v: 900, s: 'a' }), 500);
  assert.equal(pickHeight(list, { w: 690, v: 900, s: 'a' }), 560);
  assert.equal(pickHeight([e(660, 900, 'alt')], { w: 642, v: 900, s: 'a' }), 900);
  assert.equal(pickHeight(list, { w: 320, v: 900, s: 'a' }), null);
  assert.equal(pickHeight(undefined, { w: 320, v: 900, s: 'a' }), null);
});

test('Messung ersetzt die zur selben Breite, höchstens acht bleiben', () => {
  assert.deepEqual(addSize([e(640, 500)], e(645, 520)), [e(645, 520)]);
  let list = [];
  for (let i = 0; i < 12; i++) list = addSize(list, e(300 + i * 50, 400));
  assert.equal(list.length, 8);
  assert.equal(list[0].w, 850);
});
