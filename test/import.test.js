import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sniff } from '../src/import/import.js';
import { odtToHtml } from '../src/import/odt.js';
import { createZlm, writeZlm } from '../src/zlm/zlm.js';

// Vom worksheet-renderer aus seiner Test-Spec (tests/erweitert.yaml) erzeugt.
const odt = new Uint8Array(readFileSync(new URL('./fixtures/erweitert.odt', import.meta.url)));

test('Art der Datei am Inhalt', () => {
  assert.equal(sniff(odt), 'odt');
  assert.equal(sniff(writeZlm(createZlm())), 'zlm');
  assert.equal(sniff(new TextEncoder().encode('%PDF-1.7\n…')), 'pdf');
  assert.equal(sniff(new TextEncoder().encode('Hallo')), null);
});

test('.odt → HTML: Überschriften, Tabellen, Bild; Titel aus dem Dateinamen, ohne ihn aus den Metadaten', () => {
  const { title, html, stats, warnings } = odtToHtml(odt, 'erweitert.odt');
  assert.equal(title, 'erweitert');
  assert.equal(odtToHtml(odt, '').title, 'Erweiterte Blöcke');
  // Eine der vier Tabellen ist randlos mit Text neben dem Bild – die wird zu Spalten (wie auf dem Server).
  assert.deepEqual(stats, { headings: 2, paragraphs: 23, tables: 3, images: 1, drawings: 0, exported: 0 });
  assert.match(html, /<table class="ws-columns">/);
  // Nummerierte Gliederung (Druckvorlage von LearningModules): Abschnitt statt Überschrift –
  // der Listenkopf (text:is-list-header) bleibt eine Überschrift ohne Nummer.
  assert.match(html, /<h2 data-ds="section">Erster nummerierter Abschnitt/);
  assert.match(html, /<h2>Einleitung ohne Nummer/);
  assert.match(html, /<h2/);
  assert.match(html, /<img src="data:image\/png;base64,/);
  assert.deepEqual(warnings, []);
});

test('kaputte Datei: lesbare Meldung', () => {
  assert.throws(() => odtToHtml(new TextEncoder().encode('kein zip')), /kein gültiges OpenDocument/);
});

test('.odt: ausgeblendeter Text (Lösung im Arbeitsblatt) bleibt verborgen', () => {
  const { html } = odtToHtml(odt, 'erweitert.odt');
  // Die Lösung steht in einer eigenen Hülle – htmlToDocSpec macht daraus einen Lösungs-Baustein.
  assert.match(html, /<div data-solution="1"><p><strong>Lösung:<\/strong><\/p><p><strong>Lösung im Kasten<\/strong><\/p><\/div>/);
  assert.equal((html.match(/Lösung im Kasten/g) || []).length, 1);
});

test('Folien (.odp/.odg) erkennt und liest derselbe Leser', async () => {
  const { zipSync, strToU8 } = await import('../src/vendor/fflate/fflate.js');
  const ns = 'xmlns:office="o" xmlns:draw="d" xmlns:text="t" xmlns:presentation="p" xmlns:svg="s"';
  const bytes = zipSync({
    mimetype: strToU8('application/vnd.oasis.opendocument.graphics'),
    'content.xml': strToU8(`<office:document-content ${ns}><office:body><office:drawing><draw:page>`
      + '<draw:frame presentation:class="title" svg:x="1cm" svg:y="1cm" svg:width="10cm" svg:height="1cm"><draw:text-box><text:p>Skizze</text:p></draw:text-box></draw:frame>'
      + '</draw:page></office:drawing></office:body></office:document-content>'),
  }, { level: 0 });
  assert.equal(sniff(bytes), 'odt');
  const { html } = odtToHtml(bytes, 'Skizze.odg');
  assert.equal(html, '<h2>Skizze</h2>');
});

test('.odt: zugeschnittenes Bild (fo:clip) – nur der Ausschnitt, als SVG um das Bild', async () => {
  const { zipSync, strToU8 } = await import('../src/vendor/fflate/fflate.js');
  // PNG 200×100 px mit 96 dpi (ohne pHYs): 5,29 × 2,65 cm. Links 1,3229 cm = 50 px weg.
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 200, 0, 0, 0, 100, 8, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const ns = 'xmlns:office="o" xmlns:draw="d" xmlns:text="t" xmlns:style="st" xmlns:svg="s" xmlns:fo="f" xmlns:xlink="x"';
  const bytes = zipSync({
    mimetype: strToU8('application/vnd.oasis.opendocument.text'),
    'Pictures/a.png': png,
    'content.xml': strToU8(`<office:document-content ${ns}><office:automatic-styles>`
      + '<style:style style:name="gr1" style:family="graphic"><style:graphic-properties fo:clip="rect(0cm, 0cm, 0cm, 1.3229cm)"/></style:style>'
      + '</office:automatic-styles><office:body><office:text><text:p>'
      + '<draw:frame draw:style-name="gr1" draw:name="Bild" text:anchor-type="as-char" svg:width="4cm" svg:height="2cm"><draw:image xlink:href="Pictures/a.png"/></draw:frame>'
      + '</text:p></office:text></office:body></office:document-content>'),
  }, { level: 0 });
  const { html } = odtToHtml(bytes, 'z.odt');
  const b64 = /src="data:image\/svg\+xml;base64,([^"]+)"/.exec(html)?.[1];
  assert.ok(b64, html.slice(0, 200));
  const svg = Buffer.from(b64, 'base64').toString('utf8');
  assert.match(svg, /viewBox="50 0 150 100"/);
  assert.match(svg, /<image width="200" height="100"/);
});

test('.odt: Zeichenebene (opts.layouts) – Bild, Zeichnung und Textrahmen als ein Zeichenrahmen', async () => {
  const { zipSync, strToU8 } = await import('../src/vendor/fflate/fflate.js');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 200, 0, 0, 0, 100, 8, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const ns = 'xmlns:office="o" xmlns:draw="d" xmlns:text="t" xmlns:style="st" xmlns:svg="s" xmlns:fo="f" xmlns:xlink="x"';
  const bytes = zipSync({
    mimetype: strToU8('application/vnd.oasis.opendocument.text'),
    'Pictures/a.png': png,
    'content.xml': strToU8(`<office:document-content ${ns}><office:automatic-styles>`
      + '<style:style style:name="T1" style:family="text"><style:text-properties fo:font-size="9pt"/></style:style>'
      + '</office:automatic-styles><office:body><office:text><text:p>Vorher</text:p><text:p>'
      + '<draw:frame draw:name="lmpart-1" text:anchor-type="char" svg:width="10cm" svg:height="5cm"><draw:image xlink:href="Pictures/a.png"/></draw:frame>'
      + '<draw:custom-shape draw:name="lmdraw-1" text:anchor-type="char" svg:width="8cm" svg:height="4cm"/>'
      + '<draw:frame draw:name="lmpart-2" text:anchor-type="char" svg:width="2cm" svg:height="1cm"><draw:text-box><text:p><text:span text:style-name="T1">U in V</text:span></text:p></draw:text-box></draw:frame>'
      + '</text:p><text:p>Nachher</text:p></office:text></office:body></office:document-content>'),
  }, { level: 0 });
  const svg = btoa('<svg xmlns="http://www.w3.org/2000/svg" width="80mm" height="40mm"/>');
  const layouts = [{ members: [
    { name: 'lmpart-1', kind: 'image', x: 0, y: 0, w: 100, h: 50 },
    { name: 'lmdraw-1', kind: 'drawing', x: 10, y: 5, w: 80, h: 40 },
    { name: 'lmpart-2', kind: 'text', x: 0, y: 0, w: 20, h: 10 },
  ] }];
  const { html } = odtToHtml(bytes, 'e.odt', { drawings: new Map([['lmdraw-1', { svgBase64: svg, widthMm: 80 }]]), layouts });
  // Der Rahmen steht als fertiger Baustein im HTML (htmlToDocSpec übernimmt div[data-block]).
  assert.match(html, /^<p>Vorher<\/p><div data-block="[^"]+"><\/div><p>Nachher<\/p>$/);
  const g = JSON.parse(decodeURIComponent(/data-block="([^"]+)"/.exec(html)[1]));
  assert.equal(g.type, 'group');
  assert.equal(g.width, '10cm');
  assert.equal(g.ratio, 0.5);
  assert.deepEqual(g.items.map(({ src, ...it }) => ({ ...it, src: src?.slice(0, 22) })), [
    { x: 0, y: 0, w: 100, h: 100, src: 'data:image/png;base64,' },
    { alt: 'Zeichnung', x: 10, y: 10, w: 80, h: 80, src: 'data:image/svg+xml;bas' },
    { text: 'U in V', size: 9, x: 0, y: 0, w: 20, h: 20, src: undefined },
  ]);
  // Ohne Ebenen bleibt alles wie bisher: Bild, Zeichnung und Text einzeln.
  assert.doesNotMatch(odtToHtml(bytes, 'e.odt', { drawings: new Map([['lmdraw-1', { svgBase64: svg, widthMm: 80 }]]) }).html, /data-block/);
});

test('.odt: Inhaltsverzeichnis wird der Baustein toc (Ebenen und Überschrift aus Writer)', async () => {
  const { zipSync, strToU8 } = await import('../src/vendor/fflate/fflate.js');
  const ns = 'xmlns:office="o" xmlns:text="t"';
  const make = (level, title) => zipSync({
    mimetype: strToU8('application/vnd.oasis.opendocument.text'),
    'content.xml': strToU8(`<office:document-content ${ns}><office:body><office:text>`
      + `<text:table-of-content text:name="IV"><text:table-of-content-source text:outline-level="${level}"><text:index-title-template>${title}</text:index-title-template></text:table-of-content-source>`
      + '<text:index-body><text:p>Alter Eintrag 1</text:p></text:index-body></text:table-of-content>'
      + '<text:h text:outline-level="1">Übersicht</text:h></office:text></office:body></office:document-content>'),
  }, { level: 0 });
  const block = (html) => JSON.parse(decodeURIComponent(/data-block="([^"]+)"/.exec(html)[1]));
  const a = odtToHtml(make(10, 'Inhaltsverzeichnis'), 'a.odt').html;
  assert.deepEqual(block(a), { type: 'toc' });
  assert.doesNotMatch(a, /Alter Eintrag/);
  assert.deepEqual(block(odtToHtml(make(3, 'Inhalt'), 'b.odt').html), { type: 'toc', levels: 3, title: 'Inhalt' });
});

test('.odt: lange nummerierte Teilaufgabe bleibt Teilaufgabe; Tabelle in 8 pt behält die Größe', async () => {
  const { zipSync, strToU8 } = await import('../src/vendor/fflate/fflate.js');
  const ns = 'xmlns:office="o" xmlns:text="t" xmlns:style="s" xmlns:fo="f" xmlns:table="tb"';
  const long = 'Gruppierung mit Bedingung: ' + 'Geben Sie für jede Lehrkraft den Nachnamen aus. '.repeat(5);
  const bytes = zipSync({
    mimetype: strToU8('application/vnd.oasis.opendocument.text'),
    'styles.xml': strToU8(`<office:document-styles ${ns}><office:styles><text:outline-style>`
      + [1, 2, 3].map((l) => `<text:outline-level-style text:level="${l}" style:num-format="1"/>`).join('')
      + '</text:outline-style></office:styles></office:document-styles>'),
    'content.xml': strToU8(`<office:document-content ${ns}><office:automatic-styles>`
      + '<style:style style:name="P17" style:family="paragraph"><style:text-properties fo:font-size="8pt"/></style:style></office:automatic-styles>'
      + '<office:body><office:text>'
      + `<text:h text:outline-level="3">${long}</text:h>`
      + '<table:table><table:table-row><table:table-cell><text:p text:style-name="P17">lehrer_id</text:p></table:table-cell><table:table-cell><text:p>normal</text:p></table:table-cell></table:table-row></table:table>'
      + '</office:text></office:body></office:document-content>'),
  }, { level: 0 });
  const { html } = odtToHtml(bytes, 'k.odt');
  assert.match(html, /<h4 data-ds="subtask">Gruppierung mit Bedingung/);
  assert.match(html, /<td><p><span style="font-size:8pt">lehrer_id<\/span><\/p><\/td>/);
  assert.match(html, /<td><p>normal<\/p><\/td>/);
});

test('.odt: ausgeblendete Zeichen, Bereiche, Listen und Felder werden Lösungen – kein sichtbarer Text', async () => {
  const { zipSync, strToU8 } = await import('../src/vendor/fflate/fflate.js');
  const ns = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.3"';
  const content = `<office:document-content ${ns}><office:automatic-styles>`
    + '<style:style style:name="T1" style:family="text"><style:text-properties text:display="none"/></style:style>'
    + '<style:style style:name="P9" style:family="paragraph"><style:text-properties text:display="none"/></style:style>'
    + '</office:automatic-styles><office:body><office:text>'
    + '<text:p>Antwort: <text:span text:style-name="T1">geheim1</text:span> Ende</text:p>'
    + '<text:section text:name="L" text:display="none"><text:p>geheim2</text:p></text:section>'
    + '<text:list><text:list-item><text:p text:style-name="P9">geheim3</text:p></text:list-item></text:list>'
    + '<text:p>Feld <text:hidden-text text:condition="ooow:1" text:string-value="geheim4" text:is-hidden="true"/></text:p>'
    + '<text:p><text:hidden-paragraph text:condition="ooow:1" text:is-hidden="true"/>geheim5</text:p>'
    + '<text:p>sichtbar</text:p>'
    + '</office:text></office:body></office:document-content>';
  const bytes = zipSync({ mimetype: strToU8('application/vnd.oasis.opendocument.text'), 'content.xml': strToU8(content) }, { level: 0 });
  const { html } = odtToHtml(bytes, 'x.odt');
  const outside = html.replace(/<div data-solution="1">[\s\S]*?<\/div>/g, '');
  for (const k of [1, 2, 3, 4, 5]) {
    assert.match(html, new RegExp(`<div data-solution="1">(?:(?!</div>).)*geheim${k}`), `geheim${k} als Lösung: ${html}`);
    assert.doesNotMatch(outside, new RegExp(`geheim${k}`), `geheim${k} sichtbar: ${html}`);
  }
  assert.match(outside, /Antwort:/);
  assert.match(outside, /Ende/);
  assert.match(outside, /sichtbar/);
});
