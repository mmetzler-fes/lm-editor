// Seitenrechnung: Umbrüche nach den Regeln aus docs/plan-seitenansicht.md (LearningModules).
import { describe, it, expect } from './expect.js';
import { layoutPages, layoutSegments } from '../src/doc/page-layout.js';

// Bausteine untereinander; Höhe je Teil 10 px.
function flow(defs) {
  let y = 0;
  return defs.map(([id, kind, parts = 1, extra = {}]) => {
    const top = y;
    const list = Array.from({ length: parts }, (_, k) => ({ top: top + k * 10, bottom: top + (k + 1) * 10 }));
    y += parts * 10;
    return { id, kind, top, bottom: y, ...(parts > 1 || ['text', 'table', 'list'].includes(kind) ? { parts: list } : {}), ...extra };
  });
}
const at = (r) => r.breaks.map((b) => `${b.id}:${b.part}`);

describe('Seitenrechnung', () => {
  it('passt alles: eine Seite', () => {
    expect(layoutPages(flow([['a', 'text', 3], ['b', 'atom', 2]]), 100)).toEqual({ pages: 1, breaks: [] });
  });

  it('Bild passt nicht mehr: ganz auf die neue Seite', () => {
    const r = layoutPages(flow([['a', 'text', 8], ['bild', 'atom', 5]]), 100);
    expect(at(r)).toEqual(['bild:0']);
    expect(r.pages).toBe(2);
    expect(r.breaks[0].y).toBe(80);
  });

  it('langer Absatz: zwischen den Zeilen geteilt statt verschoben', () => {
    const r = layoutPages(flow([['a', 'atom', 5], ['p', 'text', 12]]), 100);
    expect(at(r)).toEqual(['p:5']); // 5 Zeilen passen noch auf Seite 1
  });

  it('Absatz: nicht nur eine Zeile am Seitenende, nicht nur eine am Anfang', () => {
    // eine Zeile hätte noch Platz → ganzer Absatz auf die neue Seite
    expect(at(layoutPages(flow([['a', 'atom', 9], ['p', 'text', 4]]), 100))).toEqual(['p:0']);
    // nur die letzte Zeile ginge über → eine Zeile mehr mit
    expect(at(layoutPages(flow([['a', 'atom', 7], ['p', 'text', 4]]), 100))).toEqual(['p:2']);
  });

  it('Überschrift bleibt beim folgenden Baustein', () => {
    const r = layoutPages(flow([['a', 'atom', 8], ['h', 'heading'], ['bild', 'atom', 3]]), 100);
    expect(at(r)).toEqual(['h:0']);
    // auch, wenn vom Text danach keine zwei Zeilen mehr passen
    expect(at(layoutPages(flow([['a', 'atom', 8], ['h', 'heading'], ['p', 'text', 6]]), 100))).toEqual(['h:0']);
  });

  it('Tabelle: zwischen Zeilen, die Kopfzeile zählt auf der Folgeseite mit', () => {
    const blocks = flow([['a', 'atom', 6], ['t', 'table', 12]]);
    blocks[1].headerBottom = blocks[1].top + 10;
    const r = layoutPages(blocks, 100);
    expect(at(r)).toEqual(['t:4']);
    // Seite 2: 90 px Platz (Kopf 10 px) → Zeilen 4–12 = 80 px passen
    expect(r.pages).toBe(2);
    // nur der Kopf passte noch: ganze Tabelle auf die neue Seite
    const b2 = flow([['a', 'atom', 9], ['t', 'table', 5]]);
    b2[1].headerBottom = b2[1].top + 10;
    expect(at(layoutPages(b2, 100))).toEqual(['t:0']);
  });

  it('Tabelle über mehrere Seiten', () => {
    const r = layoutPages(flow([['t', 'table', 25]]), 100);
    expect(at(r)).toEqual(['t:10', 't:20']);
    expect(r.pages).toBe(3);
  });

  it('manueller Seitenumbruch', () => {
    const r = layoutPages(flow([['a', 'text', 2], ['pb', 'pagebreak', 0], ['b', 'text', 2]]), 100);
    expect(at(r)).toEqual(['b:0']);
  });

  it('Baustein größer als eine Seite: bleibt oben auf seiner Seite, danach geht es weiter', () => {
    const r = layoutPages(flow([['a', 'text', 2], ['gross', 'atom', 15], ['b', 'text', 2]]), 100);
    expect(at(r)).toEqual(['gross:0', 'b:0']);
  });

  it('Abstand über einer Überschrift zählt am Seitenanfang mit', () => {
    const blocks = flow([['a', 'atom', 9], ['h', 'heading'], ['bild', 'atom', 2]]);
    blocks[1].spaceAbove = 4;
    const r = layoutPages(blocks, 100);
    expect(r.breaks[0]).toEqual({ page: 2, id: 'h', part: 0, y: 86 });
  });
});

describe('Seitenrechnung: Vortext bleibt beim großen Baustein (wie der Druck)', () => {
  // Text mit 4 Absätzen zu je 2 Zeilen, dann ein Schreibfeld
  const withParas = (before, fieldParts) => {
    const blocks = flow([['a', 'atom', before], ['t', 'text', 8], ['feld', 'atom', fieldParts, { big: true }]]);
    blocks[1].parts.forEach((p, k) => { p.para = Math.floor(k / 2); });
    return blocks;
  };

  it('bis zu 3 Absätze bzw. Überschriften davor gehen mit auf die neue Seite', () => {
    // a 20 + Text 80 = 100 → Feld passt nicht; mit ihm gehen die Absätze 1–3 (ab Zeile 2), Absatz 0 bleibt
    expect(at(layoutPages(withParas(2, 3), 100))).toEqual(['t:2']);
    // nur 3 Absätze vor dem Feld: alle gehen mit (der ganze Textbaustein)
    const three = flow([['a', 'atom', 4], ['t', 'text', 6], ['feld', 'atom', 3, { big: true }]]);
    three[1].parts.forEach((p, k) => { p.para = Math.floor(k / 2); });
    expect(at(layoutPages(three, 100))).toEqual(['t:0']);
  });

  it('Überschrift + Feld größer als eine Seite: das Feld rückt allein weiter', () => {
    const r = layoutPages(flow([['a', 'atom', 5], ['h', 'heading'], ['feld', 'atom', 10, { big: true }]]), 100);
    expect(at(r)).toEqual(['feld:0']);
  });

  it('Überschrift oben auf der Seite, Feld passt nicht mehr darunter: Feld allein auf die nächste Seite', () => {
    const r = layoutPages(flow([['a', 'text', 1], ['pb', 'pagebreak', 0], ['h', 'heading', 2], ['feld', 'atom', 9, { big: true }]]), 100);
    expect(at(r)).toEqual(['h:0', 'feld:0']);
  });
});

describe('Bereiche im anderen Format (layoutSegments)', () => {
  const seg = (defs, bodyPx, orientation, area) => ({ blocks: flow(defs), bodyPx, orientation, ...(area ? { area } : {}) });
  it('Bereich auf eigenen Seiten mit eigener Satzhöhe, danach weiter im Blattformat', () => {
    const r = layoutSegments([
      seg([['a', 'text', 3]], 100, 'portrait'),
      seg([['q1', 'atom', 5], ['q2', 'atom', 5]], 60, 'landscape', 'Q'), // quer passt nur 60 px
      seg([['b', 'text', 2]], 100, 'portrait'),
    ]);
    expect(r.pages).toBe(4);
    expect(r.breaks.map((x) => `${x.page}:${x.id}`)).toEqual(['2:q1', '3:q2', '4:b']);
    expect(r.segments).toEqual([
      { orientation: 'portrait', area: null, firstPage: 1, pages: 1 },
      { orientation: 'landscape', area: 'Q', firstPage: 2, pages: 2 },
      { orientation: 'portrait', area: null, firstPage: 4, pages: 1 },
    ]);
  });
  it('am Anfang keine leere Seite, eigener Umbruch am Wechsel zählt nicht, leere Abschnitte fallen weg', () => {
    const r = layoutSegments([
      seg([['q', 'text', 2], ['pb1', 'pagebreak', 0]], 60, 'landscape', 'Q'),
      seg([['pb2', 'pagebreak', 0]], 100, 'portrait'),
      seg([['pb3', 'pagebreak', 0], ['r', 'text', 2]], 60, 'landscape', 'R'),
      seg([['pb4', 'pagebreak', 0], ['c', 'text', 1]], 100, 'portrait'),
    ]);
    expect(r.pages).toBe(3);
    expect(r.breaks.map((x) => `${x.page}:${x.id}`)).toEqual(['2:r', '3:c']);
  });
});

describe('Druck übernimmt die Seitenkarte', async () => {
  const { withPageBreaks, pdfPageCount } = await import('../src/doc/page-map.js');
  const spec = { content: [{ id: 'a', type: 'text' }, { id: 'b', type: 'karo' }, { type: 'pagebreak' }, { id: 'c', type: 'text' }, { id: 'd', type: 'table' }] };
  it('Umbruch nur vor ganz verschobenen Bausteinen, nicht doppelt nach einem eigenen', () => {
    const out = withPageBreaks(spec, { pages: 4, breaks: [{ id: 'b', part: 0 }, { id: 'c', part: 0 }, { id: 'd', part: 3 }, { id: 'a', part: 2, para: 1 }] });
    expect(out.content.map((x) => x.id || x.type)).toEqual(['a', 'pagebreak', 'b', 'pagebreak', 'c', 'd']);
    expect(spec.content.length).toBe(5); // Original unverändert
    // ohne feste ID: nach der Stelle
    expect(withPageBreaks({ content: [{ type: 'text' }, { type: 'karo' }] }, { pages: 2, breaks: [{ id: 'p:1', part: 0 }] }).content.map((x) => x.type)).toEqual(['text', 'pagebreak', 'karo']);
  });
  it('im Bereich: Umbrüche zwischen seinen Bausteinen, keiner am Wechsel', () => {
    const sp = { content: [{ id: 'a', type: 'text' }, { id: 'Q', type: 'orientation', orientation: 'landscape', blocks: [{ id: 'q1', type: 'karo' }, { type: 'karo' }] }, { id: 'b', type: 'text' }] };
    const out = withPageBreaks(sp, { pages: 4, breaks: [{ id: 'q1', part: 0 }, { id: 'p:1.1', part: 0 }, { id: 'b', part: 0 }] });
    expect(out.content.map((x) => x.id || x.type)).toEqual(['a', 'Q', 'b']);
    expect(out.content[1].blocks.map((x) => x.id || x.type)).toEqual(['q1', 'pagebreak', 'karo']);
  });
  it('Seiten im PDF zählen', () => {
    const pdf = new TextEncoder().encode('1 0 obj <</Type /Pages /Kids [3 0 R 4 0 R] /Count 2>> endobj 3 0 obj <</Type /Page>>');
    expect(pdfPageCount(pdf)).toBe(2);
    expect(pdfPageCount(new TextEncoder().encode('<</Type/Page>> <</Type /Page /X 1>>'))).toBe(2);
  });
});

describe('Schreibfeld größer als eine Seite', () => {
  it('wird an der Seitengrenze geteilt, die Überschrift bleibt davor', () => {
    // a 30, Überschrift 10, Feld 12 Zeilen à 10 = 120 > 100: Seite 1 bis 100 → 6 Zeilen, Rest auf Seite 2
    const r = layoutPages(flow([['a', 'atom', 3], ['h', 'heading'], ['feld', 'karo', 12, { big: true }]]), 100);
    expect(at(r)).toEqual(['feld:6']);
    expect(r.pages).toBe(2);
  });
  it('passt es auf eine Seite, rückt es ganz weiter (mit Überschrift)', () => {
    const r = layoutPages(flow([['a', 'atom', 5], ['h', 'heading'], ['feld', 'karo', 8, { big: true }]]), 100);
    expect(at(r)).toEqual(['h:0']);
  });
});
