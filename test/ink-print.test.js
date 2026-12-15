import { describe, it, expect } from './expect.js';
import { applyInkToSpec } from '../src/ink/ink-print.js';

describe('Druck über den Renderer: applyInkToSpec', () => {
  const spec = { content: [
    { type: 'section', text: 'A', id: 'a' },
    { type: 'task', title: 'Aufgabe', blocks: ['Text', { type: 'karo', lines: 4, id: 'k1' }] },
    { type: 'karo', lines: 2 },
  ] };
  const ink = { svg: '<svg/>', x: 10, y: -2, w: 50, h: 20 };

  it('volle Breite eines Felds: im Querformat erst ab 25 cm', () => {
    const k = { content: [{ type: 'karo', lines: 2, id: 'a' }, { type: 'karo', lines: 2, id: 'b' }] };
    const hoch = applyInkToSpec(k, { karo: [{ path: '0', width: 20 }] });
    expect(hoch.content[0].width).toBe(undefined);
    const quer = applyInkToSpec({ ...k, orientation: 'landscape' }, { karo: [{ path: '0', width: 20 }, { path: '1', width: 25 }] });
    expect(quer.content[0].width).toBe('20cm');
    expect(quer.content[1].width).toBe(undefined);
  });

  it('Striche und Feldmaße an den Bausteinen, Original unverändert', () => {
    const out = applyInkToSpec(spec, {
      overlays: [{ path: '1.1', ...ink }, { path: '1.0', ...ink }],
      karo: [{ path: '1.1', lines: 8, width: 8, pattern: 'linien' }, { path: '2', width: 16.5 }],
    });
    expect(out.content[1].blocks[1]).toEqual({ type: 'karo', lines: 8, id: 'k1', width: '8cm', pattern: 'linien', ink });
    expect(out.content[1].blocks[0]).toEqual({ type: 'text', text: 'Text', ink });
    expect(out.content[2]).toEqual({ type: 'karo', lines: 2 });
    expect(spec.content[1].blocks[0]).toBe('Text');
  });

  it('eingefügte Felder an ihrer Stelle, in ihrer Reihenfolge, mit Beschriftung', () => {
    const out = applyInkToSpec(spec, {
      inserts: [{ id: 'i1', after: '0', lines: 3 }, { id: 'i2', after: '0' }, { id: 'i3', after: null }, { id: 'i4', after: 'end' }, { id: 'i5', after: '1.1' }],
      overlays: [{ insert: 'i2', ...ink }],
    });
    expect(out.content.map((b) => b.id || b.type)).toEqual(['karo', 'a', 'karo', 'karo', 'task', 'karo', 'karo']);
    expect(out.content[2].lines).toBe(3);
    expect(out.content[3].ink).toEqual(ink);
    expect(out.content[4].blocks.map((b) => b.id || b.type || b)).toEqual(['Text', 'k1', 'karo']);
  });

  it('unbekannte Pfade ändern nichts', () => {
    expect(applyInkToSpec(spec, { overlays: [{ path: '9.9', ...ink }], karo: [{ path: 'x', lines: 3 }] })).toEqual(spec);
  });
});

describe('Eigene Bausteine (layer.inserts mit content)', () => {
  it('werden hinter ihrem Baustein eingesetzt, Striche hängen am ersten', async () => {
    const { applyInkToSpec, safeInsertContent } = await import('../src/ink/ink-print.js');
    const spec = { content: [{ type: 'section', text: 'A' }, { type: 'karo', lines: 2 }] };
    const ink = { svg: '<svg/>', x: 1, y: 2, w: 3, h: 4 };
    const out = applyInkToSpec(spec, { inserts: [{ id: 'i1', after: '0', content: [{ type: 'text', text: 'X' }, { type: 'text', text: 'Y' }] }], overlays: [{ insert: 'i1', ...ink }] });
    expect(out.content.map((b) => b.text || b.type)).toEqual(['A', 'X', 'Y', 'karo']);
    expect(out.content[1].ink).toEqual(ink);
    expect(spec.content.length).toBe(2);
    expect(safeInsertContent([{ type: 'lab', lab: 'sps' }])).toBe(null);
    expect(safeInsertContent([{ type: 'text', text: 'a ![b](https://x.de/c.png) d' }])).toEqual([{ type: 'text', text: 'a b d' }]);
  });
});


describe('Bereich hoch/quer: volle Breite eines Felds', () => {
  it('im Querformat-Bereich die der Querseite', () => {
    const spec = { content: [{ type: 'karo', lines: 2 }, { type: 'orientation', orientation: 'landscape', blocks: [{ type: 'karo', lines: 2 }] }] };
    const out = applyInkToSpec(spec, { karo: [{ path: '0', width: 16.5 }, { path: '1.0', width: 16.5 }] }, { fullCm: 16.5, turnedCm: 25 });
    expect(out.content[0].width).toBe(undefined); // volle Breite hoch
    expect(out.content[1].blocks[0].width).toBe('16.5cm'); // quer schmaler als die Zeile
    const full = applyInkToSpec(spec, { karo: [{ path: '1.0', width: 25 }] }, { fullCm: 16.5, turnedCm: 25 });
    expect(full.content[1].blocks[0].width).toBe(undefined);
  });
});

describe('Zeichnung in der eigenen Ebene (Struktogramm, draw.io)', () => {
  it('bleibt als Bild mit Quelle erhalten, gedruckt wird nur das Bild', async () => {
    const { applyInkToSpec, safeInsertContent } = await import('../src/ink/ink-print.js');
    const { strukturSvg } = await import('../src/labs/struktur-core.js');
    const data = JSON.stringify({ view: 'nsd', tree: [{ id: 'a', type: 'cmd', text: 'x = 1' }] });
    const block = { type: 'image', src: 'data:image/png;base64,AAAA', width: '6.0cm', draw: { kind: 'struktogramm', data } };
    const clean = safeInsertContent([block]);
    expect(clean).toEqual([block]);
    expect(strukturSvg(JSON.parse(clean[0].draw.data))).toMatch(/x = 1/);
    const out = applyInkToSpec({ content: [{ type: 'text', text: 'A' }] }, { inserts: [{ id: 'ins1', after: '0', content: [block] }] });
    expect(out.content[1].src).toBe(block.src);
    expect(out.content[1].draw).toBe(undefined);
  });
});
