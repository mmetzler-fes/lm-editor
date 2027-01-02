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
const { splitGroupModel, svgShapes, svgTextLines, svgTextStyle, cssColorToHex, modelOf } = await import('../src/editor/drawio.js');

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

test('SVG-Text-Elemente (LibreOffice TextParagraph) werden als einzelne editierbare Textzeilen erkannt', { skip: !linkedom && 'linkedom fehlt' }, () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 6000 4300">
    <text class="SVGTextShape"><tspan class="TextParagraph"><tspan class="TextPosition" x="2521" y="990"><tspan font-family="'Liberation Sans', Arial, sans-serif" font-size="318px" font-weight="700" fill="rgb(0,0,0)">TOF</tspan></tspan></tspan></text>
    <text class="SVGTextShape"><tspan class="TextParagraph"><tspan class="TextPosition" x="972" y="1707"><tspan font-family="'Liberation Sans', Arial" font-size="318px" font-weight="400" fill="rgb(0,0,0)">...</tspan></tspan></tspan><tspan class="TextParagraph"><tspan class="TextPosition" x="425" y="2477"><tspan font-family="'Liberation Sans', Arial" font-size="318px" font-weight="400" fill="rgb(52,101,164)">%I0.2</tspan></tspan></tspan><tspan class="TextParagraph"><tspan class="TextPosition" x="531" y="3246"><tspan font-family="'Liberation Sans', Arial" font-size="318px" font-weight="400" fill="rgb(0,0,0)">T#4s</tspan></tspan></tspan></text>
    <text transform="rotate(90)"><tspan>Gedreht</tspan></text>
  </svg>`;
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const texts = [...doc.documentElement.getElementsByTagName('text')];

  const l0 = svgTextLines(texts[0]);
  assert.equal(l0.length, 1);
  assert.equal(l0[0].text, 'TOF');
  assert.equal(l0[0].bold, true);
  assert.equal(l0[0].fontSizeSvg, 318);
  assert.equal(l0[0].fontFamily, 'Liberation Sans');
  assert.equal(l0[0].color, '#000000');

  const l1 = svgTextLines(texts[1]);
  assert.deepEqual(l1.map((x) => x.text), ['...', '%I0.2', 'T#4s']);
  assert.equal(l1[1].bold, false);
  assert.equal(l1[1].color, '#3465a4');

  // Gedrehter Text bleibt Grafik-Teil (null)
  assert.equal(svgTextLines(texts[2]), null);
});

test('modelOf erzeugt echte draw.io-Textzellen neben Bildzellen', () => {
  assert.equal(cssColorToHex('rgb(52, 101, 164)'), '#3465a4');
  assert.equal(cssColorToHex('#abc'), '#aabbcc');
  const style = svgTextStyle({ fontFamily: 'Liberation Sans', fontSize: 12.5, bold: true, color: '#000000' });
  assert.match(style, /^text;html=0;/);
  assert.match(style, /fontStyle=1;/);
  assert.match(style, /fontSize=12\.5;/);

  const xml = modelOf([
    { src: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', x: 10, y: 10, w: 100, h: 80 },
    { text: '%I0.2', x: 20, y: 40, w: 45, h: 16, fontSize: 12.5, fontFamily: 'Liberation Sans', bold: false, color: '#000000' },
  ], { landscape: false, grid: 10 });
  assert.match(xml, /id="lm2" value="" style="shape=image;/);
  assert.match(xml, /id="lm3" value="%I0\.2" style="text;html=0;/);
});

test('SVG in einer einfachen Hülle: der Inhalt zählt, weißer Hintergrund nicht; LibreOffice-Gruppen bleiben ganz', { skip: !linkedom && 'linkedom fehlt' }, () => {
  const root = (inner, attrs = '') => new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-14 -14 448 248"${attrs}>${inner}</svg>`, 'image/svg+xml').documentElement;
  const back = '<rect x="-14" y="-14" width="100%" height="100%" fill="#fff"/>';
  const a = svgShapes(root(`${back}<g fill="none" stroke="#000"><line x1="0" y1="0" x2="9" y2="0"/><g transform="rotate(90)"><rect width="4" height="2"/></g><text>G</text></g>`, ' font-family="Arial"'));
  assert.deepEqual(a.kids.map((k) => k.localName), ['line', 'g', 'text']);
  assert.deepEqual(a.inherited, { 'font-family': 'Arial', fill: 'none', stroke: '#000' });
  assert.equal(svgShapes(root('<g class="SlideGroup"><g><rect/><rect/></g></g>')).kids.length, 1);
  assert.equal(svgShapes(root('<g transform="scale(2)"><rect/><rect/></g>')).kids.length, 1);
  assert.equal(svgShapes(root('<rect width="40" height="20" fill="#fff"/><line/>')).kids.length, 2);
});

test('SVG-Text mit Tiefstellung bleibt Grafik, damit R₁ nicht zu R1 wird', { skip: !linkedom && 'linkedom fehlt' }, () => {
  const doc = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg"><text font-size="16">R<tspan dy="4" font-size="11">1</tspan></text><text font-size="16">GND</text></svg>', 'image/svg+xml');
  const [sub, plain] = [...doc.documentElement.getElementsByTagName('text')];
  assert.equal(svgTextLines(sub), null);
  assert.equal(svgTextLines(plain)[0].text, 'GND');
});
