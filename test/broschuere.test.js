import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readZlm } from '../src/zlm/zlm.js';
import { labValidate } from '../src/labs/lab-core.js';

test('Broschüre: Schülerfassung ohne Serveradresse, Eingaben und Lösungen; alle Labore gültig', () => {
  const doc = readZlm(readFileSync(new URL('../examples/broschuere.zlm', import.meta.url)));
  assert.equal(doc.manifest.variant, 'student');
  assert.equal(doc.manifest.source, undefined);
  assert.deepEqual(Object.keys(doc.layers), []);
  assert.ok(!JSON.stringify(doc.spec).includes('"type":"solution"'));
  const labs = doc.spec.content.filter((b) => b.type === 'lab');
  assert.ok(labs.length >= 10);
  for (const b of labs) assert.deepEqual(labValidate(b), [], b.lab);
});
