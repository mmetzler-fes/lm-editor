import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshInclude, expandIncludes, unlinkInclude, includedTopicIds } from '../src/doc/include.js';
import { renderDocSpecHtml, validateDocSpec } from '../src/doc/docspec.js';
import { specToPm, pmToSpec } from '../src/doc/pm-convert.js';

const SRC = { content: [{ type: 'task', id: 'aufg1234', title: 'A', blocks: [{ type: 'text', id: 'txt12345', text: 'x' }] }] };

test('include: Abschrift, Darstellung, Umwandlung hin und zurück', () => {
  const inc = refreshInclude({ type: 'include', id: 'inc12345', topicId: 't1', blocks: [] }, SRC, { title: 'Ohm', sourceOrientation: 'portrait', at: 'T' });
  const spec = { content: [{ type: 'text', id: 'kopf1234', text: 'Kopf' }, inc] };
  assert.deepEqual(validateDocSpec(spec), []);
  assert.deepEqual(includedTopicIds(spec), ['t1']);
  const html = renderDocSpecHtml(spec, { blockIds: true });
  assert.match(html, /class="ds-include" data-topic="t1"/);
  assert.match(html, /data-bid="inc12345aufg1234"/);
  // Modul-Editor: am Stück, kommt unverändert zurück
  assert.deepEqual(pmToSpec(specToPm(spec)).content[1], inc);
  assert.deepEqual(expandIncludes(spec.content), [spec.content[0], ...inc.blocks]);
  assert.deepEqual(unlinkInclude(inc), inc.blocks);
  // Quelle quer, Blatt hoch: auf dem Bildschirm ein Querformat-Bereich; Blatt quer: nahtlos
  const quer = { ...inc, sourceOrientation: 'landscape' };
  assert.match(renderDocSpecHtml({ content: [quer] }), /class="ds-include ds-orientation ds-orientation-landscape" data-orientation="landscape"/);
  assert.match(renderDocSpecHtml({ orientation: 'landscape', content: [quer] }), /class="ds-include" data-topic/);
});
