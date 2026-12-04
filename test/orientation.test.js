// Bereich hoch/quer (`orientation`): eigene Seiten im anderen Format – nur in der obersten Ebene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDocSpec, renderDocSpecHtml, docPointsTotal } from '../src/doc/docspec.js';
import { specToPm, pmToSpec } from '../src/doc/pm-convert.js';
import { pmToMarkdown, markdownToPm } from '../src/doc/pm-markdown.js';
import { pmSchema } from '../src/doc/pm-tiptap.js';
import { PmNode } from '../src/vendor/tiptap/tiptap.mjs';

const quer = (...blocks) => ({ type: 'orientation', orientation: 'landscape', blocks });
const SPEC = { content: [{ type: 'text', text: 'A' }, quer({ type: 'task', title: 'T', points: 4 }, { type: 'karo', lines: 2 }), { type: 'text', text: 'B' }] };

test('Prüfung: Format, Bausteine, nur oberste Ebene', () => {
  assert.deepEqual(validateDocSpec(SPEC), []);
  assert.match(validateDocSpec({ content: [{ type: 'orientation', blocks: [] }] }).join(), /landscape/);
  assert.match(validateDocSpec({ content: [{ type: 'box', blocks: [quer()] }] }).join(), /obersten Ebene/);
  assert.match(validateDocSpec({ content: [{ type: 'solution', blocks: [quer()] }] }).join(), /obersten Ebene/);
  assert.match(validateDocSpec({ content: [quer(quer())] }).join(), /obersten Ebene|ineinander/);
});

test('Punkte und Nummern zählen im Bereich weiter', () => {
  assert.equal(docPointsTotal(SPEC), 4);
  const html = renderDocSpecHtml(SPEC);
  assert.match(html, /<div class="ds-orientation ds-orientation-landscape" data-orientation="landscape">/);
  assert.match(html, /ds-num">1\.1</);
});

test('ProseMirror und Markdown hin und zurück; im Schema nur oben', () => {
  const pm = specToPm(SPEC);
  PmNode.fromJSON(pmSchema(), pm).check();
  assert.deepEqual(pmToSpec(pm), SPEC);
  const md = pmToMarkdown(pm);
  assert.match(md, /::: \{\.bereich orientation=landscape\}/);
  assert.deepEqual(pmToSpec(markdownToPm(md).doc || markdownToPm(md)), SPEC);
  const nested = { type: 'doc', content: [{ type: 'box', content: [{ type: 'orientation', attrs: { orientation: 'landscape' }, content: [{ type: 'paragraph' }] }] }] };
  assert.throws(() => PmNode.fromJSON(pmSchema(), nested).check());
});
