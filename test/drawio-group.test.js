// Zeichenrahmen aus draw.io speichern: Was auf der Ebene „Text (Dokument)“ gezeichnet wurde, darf nicht
// verloren gehen – nur schlichte Textfelder werden Dokumenttext, alles andere bleibt Grafik.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let linkedom = null;
try { linkedom = await import('linkedom'); } catch (_) { /* ohne linkedom: übersprungen */ }
if (linkedom) {
  globalThis.DOMParser = linkedom.DOMParser;
  globalThis.XMLSerializer = class { serializeToString(n) { return n.toString(); } };
}
const { splitGroupModel } = await import('../src/editor/drawio.js');

const model = (cells) => `<mxfile host="LearningModules"><diagram id="lm" name="Grafik"><mxGraphModel><root>`
  + `<mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="lmtext" value="Text (Dokument)" style="" parent="0"/>${cells}</root></mxGraphModel></diagram></mxfile>`;
const geo = (x, y, w, h) => `<mxGeometry x="${x}" y="${y}" width="${w}" height="${h}" as="geometry"/>`;

test('ERM auf der Textebene gezeichnet: Entitäten, Zeilen und Linien bleiben Grafik', { skip: !linkedom && 'linkedom fehlt' }, async () => {
  const xml = model(
    `<mxCell id="e1" value="Kategorie" style="swimlane;fontStyle=0;childLayout=stackLayout;" vertex="1" parent="lmtext">${geo(100, 100, 140, 60)}</mxCell>`
    + `<mxCell id="e1r" value="KatNr" style="text;strokeColor=none;" vertex="1" parent="e1">${geo(0, 30, 140, 30)}</mxCell>`
    + `<mxCell id="e2" value="Aktivität" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="lmtext">${geo(400, 100, 120, 60)}</mxCell>`
    + `<mxCell id="r" value="" style="edgeStyle=entityRelationEdgeStyle;endArrow=ERmany;" edge="1" parent="lmtext" source="e1" target="e2"><mxGeometry relative="1" as="geometry"/></mxCell>`
    + `<mxCell id="t" value="Hinweis" style="text;align=center;" vertex="1" parent="lmtext">${geo(100, 300, 80, 20)}</mxCell>`,
  );
  const { xml: out, keep } = await splitGroupModel(xml, []);
  for (const id of ['e1', 'e1r', 'e2', 'r']) assert.match(out, new RegExp(`id="${id}"`), `${id} fehlt in der Grafik`);
  assert.doesNotMatch(out, /id="t"/);
  assert.deepEqual(keep.texts.map((t) => t.text), ['Hinweis']);
  assert.deepEqual(keep.bounds, { x: 100, y: 100, w: 420, h: 60 });
});

test('bisherige Textfelder (lmt…) bleiben Dokumenttext, leere Formen werden Grafik', { skip: !linkedom && 'linkedom fehlt' }, async () => {
  const xml = model(
    `<mxCell id="lmt0" value="Aufgabe" style="text;html=0;" vertex="1" parent="lmtext">${geo(10, 10, 100, 20)}</mxCell>`
    + `<mxCell id="box" value="" style="rounded=1;" vertex="1" parent="lmtext">${geo(50, 50, 30, 30)}</mxCell>`,
  );
  const { xml: out, keep } = await splitGroupModel(xml, [{ text: 'alt', size: 11 }]);
  assert.deepEqual(keep.texts.map((t) => t.text), ['Aufgabe']);
  assert.match(out, /id="box"/);
});
