// ==================== Zeitdiagramm ↔ .ods (LibreOffice Calc) ====================
//
// Eine Tabelle: erste Zeile die Namen (t in s, S1, S2 … Q1 …), darunter je Rasterschritt eine Zeile mit 0/1.
// Beim Einlesen zählen die Spalten, deren Überschrift ein Eingang ist; die übrigen bleiben unbeachtet.

import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate/fflate.js';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cell = (v) => (typeof v === 'number' && Number.isFinite(v)
  ? `<table:table-cell office:value-type="float" office:value="${v}"><text:p>${String(v).replace('.', ',')}</text:p></table:table-cell>`
  : v === null || v === undefined || v === '' ? '<table:table-cell/>'
    : `<table:table-cell office:value-type="string"><text:p>${esc(v)}</text:p></table:table-cell>`);

/**
 * Zeilen (Arrays aus Zahl/Text) → .ods als Uint8Array.
 * `image` ({ png: Uint8Array, wCm, hCm, sheet }): Bild auf einem eigenen Tabellenblatt dahinter (zum Herauskopieren).
 * Die Werte bleiben auf dem ersten Blatt – das liest rowsFromOds wieder ein.
 */
export function odsFromRows(rows, sheet = 'Zeitdiagramm', { image = null } = {}) {
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"'
    + ' xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"';
  const pic = 'Pictures/diagramm.png';
  const imageTable = image ? `<table:table table:name="${esc(image.sheet || 'Bild')}"><table:shapes><draw:frame draw:name="${esc(image.sheet || 'Bild')}" draw:z-index="0"`
    + ` svg:x="0.5cm" svg:y="0.5cm" svg:width="${image.wCm.toFixed(2)}cm" svg:height="${image.hCm.toFixed(2)}cm">`
    + `<draw:image xlink:href="${pic}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></table:shapes>`
    + '<table:table-row><table:table-cell/></table:table-row></table:table>' : '';
  const content = `<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ${NS} office:version="1.2"><office:body><office:spreadsheet><table:table table:name="${esc(sheet)}">${
    rows.map((r) => `<table:table-row>${r.map(cell).join('')}</table:table-row>`).join('')}</table:table>${imageTable}</office:spreadsheet></office:body></office:document-content>`;
  const manifest = '<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">'
    + '<manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>'
    + '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>'
    + (image ? `<manifest:file-entry manifest:full-path="${pic}" manifest:media-type="image/png"/>` : '')
    + '</manifest:manifest>';
  // mimetype zuerst und ungepackt – so erkennt LibreOffice die Datei.
  return zipSync({
    mimetype: [strToU8('application/vnd.oasis.opendocument.spreadsheet'), { level: 0 }],
    'content.xml': strToU8(content),
    'META-INF/manifest.xml': strToU8(manifest),
    ...(image ? { [pic]: [image.png, { level: 0 }] } : {}),
  }, { level: 6 });
}

/** .ods (ArrayBuffer/Uint8Array) → Zeilen der ersten Tabelle als Texte. Wiederholte Zeilen/Zellen höchstens 500. */
export function rowsFromOds(data) {
  const files = unzipSync(data instanceof Uint8Array ? data : new Uint8Array(data));
  if (!files['content.xml']) throw new Error('Keine .ods-Datei (content.xml fehlt).');
  const doc = new DOMParser().parseFromString(strFromU8(files['content.xml']), 'application/xml');
  const TNS = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
  const ONS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
  const table = doc.getElementsByTagNameNS(TNS, 'table')[0];
  if (!table) throw new Error('Die Datei enthält keine Tabelle.');
  const rows = [];
  for (const tr of table.getElementsByTagNameNS(TNS, 'table-row')) {
    const r = [];
    for (const tc of tr.children) {
      if (tc.namespaceURI !== TNS || !/^(covered-)?table-cell$/.test(tc.localName)) continue;
      const rep = Math.min(Number(tc.getAttributeNS(TNS, 'number-columns-repeated')) || 1, 500);
      const val = tc.getAttributeNS(ONS, 'value') ?? tc.getAttributeNS(ONS, 'boolean-value') ?? '';
      const txt = val !== '' ? val : [...tc.childNodes].map((n) => n.textContent).join('\n');
      for (let i = 0; i < rep && r.length < 500; i++) r.push(String(txt).trim());
    }
    while (r.length && r[r.length - 1] === '') r.pop();
    const rep = Math.min(Number(tr.getAttributeNS(TNS, 'number-rows-repeated')) || 1, 500);
    for (let i = 0; i < rep && rows.length < 1000; i++) rows.push(r);
  }
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return rows;
}
