import { describe, it, expect } from './expect.js';
import * as ds from '../src/doc/docspec.js';

// Alle Formeln aus den Kursen des Generators (Stand 2026-10).
const KURS_FORMELN = [
  '"1." ~~ X_C = 1 over {2 cdot %pi cdot f cdot C}',
  '"2." ~~ Z = sqrt{R^2 + X_C^2}',
  '"3." ~~ {U_A} over {U_E} = {X_C} over Z ~~~~~ "(Abgriff am Kondensator)"',
  '"4." ~~ U_A = left( {X_C} over Z right) cdot U_E',
  'R = 1 over {2 cdot %pi cdot f_g cdot C} ~~~~~ "und damit" ~~~~~ f_g = 1 over {2 cdot %pi cdot R cdot C}',
  'U_E = sqrt{U_R^2 + U_C^2} ~~~~~ "und ebenso" ~~~~~ Z = sqrt{R^2 + X_C^2}',
  'Z = sqrt{R^2 + X_L^2}',
  'a = 20 cdot log left( {U_A} over {U_E} right) ~~~~~ "Einheit: Dezibel (dB)"',
  't = {Alarm} over {f_Tick} ~~~~~ "mit" ~~~~~ f_Tick = {f_Takt} over {Divider}',
  '{U_A} over {U_E} = R over Z = R over sqrt{R^2 + X_C^2}',
  '{U_A} over {U_E} = R over sqrt{R^2 + R^2} = R over {R cdot sqrt 2} = 1 over sqrt 2 = "0,707"',
  '{U_A} over {U_E} = {X_C} over Z = {X_C} over sqrt{R^2 + X_C^2}',
];

describe('starmathToMathml', () => {
  it.each(KURS_FORMELN)('übersetzt %s', (f) => {
    expect(ds.starmathToMathml(f)).toMatch(/^<math display="block">.*<\/math>$/);
  });

  it('Bruch, Wurzel, Index und Exponent', () => {
    expect(ds.starmathToMathml('1 over 2')).toContain('<mfrac><mrow><mn>1</mn></mrow><mrow><mn>2</mn></mrow></mfrac>');
    expect(ds.starmathToMathml('sqrt 2')).toContain('<msqrt><mn>2</mn></msqrt>');
    expect(ds.starmathToMathml('X_C^2')).toContain('<msubsup><mrow><mi>X</mi></mrow><mrow><mi>C</mi></mrow><mrow><mn>2</mn></mrow></msubsup>');
  });

  it('over bindet den Ausdruck davor, nicht die ganze Gleichung', () => {
    const m = ds.starmathToMathml('R over Z = 1');
    expect(m).toContain('<mfrac><mrow><mi>R</mi></mrow><mrow><mi>Z</mi></mrow></mfrac><mo>=</mo><mn>1</mn>');
  });

  it('griechisch steil, mit i kursiv; %iota bleibt Jota', () => {
    expect(ds.starmathToMathml('%pi')).toContain('<mi mathvariant="normal">π</mi>');
    expect(ds.starmathToMathml('%ipi')).toContain('<mi>π</mi>');
    expect(ds.starmathToMathml('%PI')).toContain('Π');
    expect(ds.starmathToMathml('%iota')).toContain('<mi mathvariant="normal">ι</mi>');
  });

  it('left/right mit dehnbaren Klammern, Text in Anführungszeichen', () => {
    const m = ds.starmathToMathml('left( a right) "Text <b>"');
    expect(m).toContain('<mo stretchy="true">(</mo>');
    expect(m).toContain('<mtext>Text &lt;b&gt;</mtext>');
  });

  it.each([
    ['{a over b', '„}“ erwartet'],
    ['a over', 'endet unerwartet'],
    ['left( a', '„right“ erwartet'],
    ['a }', 'ohne passende öffnende Klammer'],
    ['%foo', 'unbekanntes Symbol'],
    ['a § b', 'unbekanntes Zeichen'],
  ])('Fehler bei %s', (f, msg) => {
    expect(() => ds.starmathToMathml(f)).toThrow(msg);
  });
});

describe('textLines (Zeilenumbrüche wie im Generator)', () => {
  const lang = 'x'.repeat(80);
  it('lange Zeilen laufen als Absatz weiter', () => {
    expect(ds.textLines(`${lang}\nweiter`)).toEqual([`${lang} weiter`]);
  });
  it('kurze Zeilen, Aufzählungen, Zuweisungen und Lücken bleiben', () => {
    expect(ds.textLines('kurz\nnächste')).toEqual(['kurz', 'nächste']);
    expect(ds.textLines(`${lang}\nb) zweitens`)).toEqual([lang, 'b) zweitens']);
    expect(ds.textLines(`U = R · I ${lang}\nI = U / R`)).toEqual([`U = R · I ${lang}`, 'I = U / R']);
    expect(ds.textLines(`${lang}   Einheit\nweiter`)).toEqual([`${lang}   Einheit`, 'weiter']);
  });
});

describe('richText', () => {
  it('setzt Indizes tief, lässt Bezeichner stehen und escapt', () => {
    expect(ds.richText('n_S und P_{Schlupf}')).toBe('n<sub>S</sub> und P<sub>Schlupf</sub>');
    expect(ds.richText('to_line und AB_Vorlage')).toBe('to_line und AB_Vorlage');
    expect(ds.richText('c\\_str() <x>')).toBe('c_str() &lt;x&gt;');
  });
});

describe('validateDocSpec', () => {
  it('nimmt ein vollständiges Blatt an', () => {
    const spec = {
      titel: 'Test',
      content: [
        { type: 'section', text: 'Worum es geht' },
        'Ein einfacher Text',
        { type: 'task', title: 'Rechnen', blocks: [
          { type: 'formula', math: 'I = U over R' },
          { type: 'karo', lines: 4 },
          { type: 'solution', blocks: [{ type: 'text', text: 'I = 2 A' }] },
        ] },
        { type: 'table', header: ['a', 'b'], rows: [['1', '2']] },
        { type: 'image', src: 'https://example.org/a.png', width: '9cm' },
        { type: 'pagebreak' },
      ],
    };
    expect(ds.validateDocSpec(spec)).toEqual([]);
  });

  it('nennt Fehler mit Fundstelle', () => {
    const errors = ds.validateDocSpec({ content: [
      { type: 'task' },
      { type: 'tabelle' },
      { type: 'task', title: 'x', blocks: [{ type: 'karo', lines: 0 }] },
      { type: 'solution', blocks: [{ type: 'solution', text: 'x' }] },
      { type: 'formula', math: '{a' },
      { type: 'image', src: 'javascript:alert(1)' },
      { type: 'text', text: 'x', blocks: [] },
    ] });
    expect(errors).toEqual([
      'content[0] (task): title fehlt.',
      expect.stringContaining('content[1]: Unbekannter Blocktyp „tabelle“'),
      'content[2].blocks[0] (karo): lines: ganze Zahl von 1 bis 60.',
      'content[3].blocks[0] (solution): Lösung in einer Lösung ist nicht möglich.',
      expect.stringContaining('content[4] (formula): Formel –'),
      'content[5] (image): src: nur Bilder als data:image/… oder https://.',
      'content[6] (text): blocks gibt es nur bei section, task, subtask, solution, box, columns, column, orientation, include.',
    ]);
  });

  it('verlangt ein Objekt mit content', () => {
    expect(ds.validateDocSpec(null)).toHaveLength(1);
    expect(ds.validateDocSpec({ titel: 'x' })).toEqual(['content: Die Liste der Blöcke fehlt.']);
  });

  it('Tabelle nur mit Kopfzeile (Text neben Bild) ist gültig, ganz leer nicht', () => {
    expect(ds.validateDocSpec({ content: [{ type: 'table', header: [{ text: 'Text', blocks: [{ type: 'text', text: 'mehr' }] }, { blocks: [] }], rows: [] }] })).toEqual([]);
    expect(ds.validateDocSpec({ content: [{ type: 'table', rows: [] }] })[0]).toMatch(/rows: Liste der Zeilen fehlt/);
  });
});

describe('renderDocSpecHtml', () => {
  const spec = { content: [
    { type: 'section', text: 'A' },
    { type: 'task', title: 'B', text: 'Einleitung' },
    { type: 'subtask', title: 'C' },
    { type: 'section', text: 'D' },
    { type: 'task', title: 'E', blocks: [{ type: 'solution', blocks: ['Lösungstext'] }] },
    { type: 'pagebreak' },
  ] };

  it('nummeriert wie die Gliederung im Druck', () => {
    const html = ds.renderDocSpecHtml(spec);
    expect(html.match(/<span class="ds-num">([^<]+)<\/span>/g).map((s) => s.replace(/<[^>]+>/g, '')))
      .toEqual(['1.', '1.1', '1.1.1', '2.', '2.1']);
    expect(html).toContain('<p class="ds-text">Einleitung</p>');
  });

  it('blendet Lösungen über die Klasse aus, auf Wunsch nicht', () => {
    expect(ds.renderDocSpecHtml(spec)).toContain('class="docspec ds-hide-solutions"');
    expect(ds.renderDocSpecHtml(spec, { showSolutions: true })).toContain('class="docspec"');
    expect(ds.renderDocSpecHtml(spec)).toContain('<div class="ds-solution"><p class="ds-solution-label">Lösung:</p>');
  });

  it('Seitenumbrüche nur in der Editor-Vorschau', () => {
    expect(ds.renderDocSpecHtml(spec)).not.toContain('ds-pagebreak');
    expect(ds.renderDocSpecHtml(spec, { showPageBreaks: true })).toContain('ds-pagebreak');
  });

  it('escapt Inhalte und lässt unsichere Bildquellen weg', () => {
    const html = ds.renderDocSpecHtml({ content: [
      { type: 'code', code: '<script>x</script>' },
      { type: 'image', src: 'javascript:alert(1)', width: '1px;background:red' },
      { type: 'table', rows: [['<b>']] },
    ] });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('background:red');
    expect(html).toContain('&lt;b&gt;');
  });

  it('kaputte Formel erscheint als Quelltext statt den Rest zu verhindern', () => {
    expect(ds.renderDocSpecHtml({ content: [{ type: 'formula', math: '{a' }, 'danach'] }))
      .toContain('<code class="ds-missing">{a</code></div><p class="ds-text">danach</p>');
  });
});

describe('Verweise', () => {
  const refs = { '06_verzweigungen': { pfad: '1.6', titel: 'Verzweigungen' }, '13_ad': { pfad: '2.1', titel: 'AD-Wandler' },
    '18_us': { pfad: '2.6', titel: 'Ultraschall' }, ka: { pfad: '', titel: 'Klassenarbeit' } };

  it('löst Nummer, Bereich und Titel auf', () => {
    expect(ds.resolveRefText('siehe Blatt {{blatt:06_verzweigungen}} ({{titel:06_verzweigungen}})', refs))
      .toBe('siehe Blatt 1.6 (Verzweigungen)');
    expect(ds.resolveRefText('Blätter {{ blatt:13_ad..18_us }}', refs)).toBe('Blätter 2.1–2.6');
    expect(ds.resolveRefText('{{blatt:ka}}', refs)).toBe('Klassenarbeit');
  });

  it('meldet fehlende Blätter sichtbar, ohne Nummern bleibt ein Platzhalter', () => {
    expect(ds.resolveRefText('{{blatt:weg}}', refs)).toBe('⚠ Blatt fehlt: weg');
    expect(ds.resolveRefText('{{blatt:13_ad..weg}}', refs)).toBe('⚠ Blatt fehlt: weg');
    expect(ds.resolveRefText('{{blatt:13_ad..18_us}} {{titel:x}}', null)).toBe('[13_ad–18_us] x');
  });

  it('Code, Formeln und Bildquellen bleiben unberührt; Slugs werden gefunden', () => {
    const spec = { content: [
      { type: 'text', text: 'Siehe {{blatt:13_ad}}' },
      { type: 'code', code: '{{blatt:13_ad}}' },
      { type: 'table', rows: [['{{titel:18_us}}']] },
    ] };
    const out = ds.resolveDocRefs(spec, refs);
    expect(out.content[0].text).toBe('Siehe 2.1');
    expect(out.content[1].code).toBe('{{blatt:13_ad}}');
    expect(out.content[2].rows[0][0]).toBe('Ultraschall');
    expect(spec.content[0].text).toBe('Siehe {{blatt:13_ad}}'); // Original unverändert
    expect(ds.docRefSlugs(spec)).toEqual(['13_ad', '18_us']);
  });

  it('die Web-Ansicht löst mit refs auf', () => {
    expect(ds.renderDocSpecHtml({ content: ['Blatt {{blatt:13_ad}}'] }, { refs })).toContain('Blatt 2.1');
    expect(ds.renderDocSpecHtml({ content: ['Blatt {{blatt:13_ad}}'] })).toContain('Blatt [13_ad]');
  });
});

describe('Phase 3: Auszeichnung und neue Blöcke', () => {
  it('Auszeichnung wie im Generator, nur am Wortrand', () => {
    expect(ds.richText('**fett**, *kursiv*, ***beides***, ++u++, ~~s~~, `c`, x^{2}, CO_{2}, [L](https://a.b)'))
      .toBe('<strong>fett</strong>, <em>kursiv</em>, <strong><em>beides</em></strong>, <u>u</u>, <s>s</s>, <code>c</code>, '
        + 'x<sup>2</sup>, CO<sub>2</sub>, <a href="https://a.b" target="_blank" rel="noopener noreferrer">L</a>');
    expect(ds.richText('"8*7 = 56" und a**b**c, 10^9, C++')).toBe('&quot;8*7 = 56&quot; und a**b**c, 10^9, C++');
    expect(ds.richText('\\*kein\\* **<b>**')).toBe('*kein* <strong>&lt;b&gt;</strong>');
    expect(ds.richText('[x](javascript:alert(1))')).toBe('[x](javascript:alert(1))');
  });

  it('Backslash am Zeilenende erzwingt den Umbruch', () => {
    expect(ds.textLines(`${'x'.repeat(80)}\\\nweiter`)).toEqual(['x'.repeat(80), 'weiter']);
  });

  it('Überschrift ohne Nummer zählt nicht mit', () => {
    const html = ds.renderDocSpecHtml({ content: [{ type: 'heading', text: 'Vorwort' }, { type: 'section', text: 'A' }] });
    expect(html).toContain('<h2 class="ds-heading ds-plain">Vorwort</h2>');
    expect(html).toContain('<span class="ds-num">1.</span> A');
  });

  it('Ausrichtung, verschachtelte und nummerierte Listen', () => {
    const html = ds.renderDocSpecHtml({ content: [
      { type: 'text', align: 'center', text: 'Mitte' },
      { type: 'list', ordered: true, items: ['a', { text: 'b', items: ['b1'] }] },
    ] });
    expect(html).toContain('<p class="ds-text" style="text-align:center">Mitte</p>');
    expect(html).toContain('<ol class="ds-list"><li>a</li><li>b<ol class="ds-list"><li>b1</li></ol></li></ol>');
  });

  it('verbundene Zellen, Kasten, Bild neben Text', () => {
    const html = ds.renderDocSpecHtml({ content: [
      { type: 'table', header: [{ text: 'G', colspan: 2 }], rows: [[{ text: 'A', rowspan: 2 }, 'a1'], ['a2']] },
      { type: 'box', title: 'Merke', shaded: true, blocks: ['Inhalt'] },
      { type: 'image', src: 'https://x/a.png', float: 'right', border: true },
      'Daneben',
      { type: 'karo' },
    ] });
    expect(html).toContain('<th colspan="2">G</th>');
    expect(html).toContain('<td rowspan="2">A</td><td>a1</td></tr><tr><td>a2</td>');
    expect(html).toContain('<div class="ds-box ds-box-shaded"><p class="ds-box-title"><strong>Merke</strong></p><p class="ds-text">Inhalt</p></div>');
    expect(html).toMatch(/<div class="ds-float ds-float-right"><figure class="ds-image ds-image-border">.*<div class="ds-float-text"><p class="ds-text">Daneben<\/p><\/div><\/div><div class="ds-karo"/);
  });

  it('Prüfung der neuen Felder', () => {
    expect(ds.validateDocSpec({ content: [
      { type: 'heading', text: 'x', level: 4 },
      { type: 'text', text: 'x', align: 'mitte' },
      { type: 'list', items: [{ items: [] }] },
      { type: 'table', rows: [[{ text: 'x', colspan: 0 }]] },
      { type: 'image', src: 'https://a/b.png', float: 'oben' },
      { type: 'box' },
      { type: 'box', blocks: [{ type: 'solution', blocks: [{ type: 'karo' }] }] },
    ] })).toEqual([
      'content[0] (heading): level: 1, 2 oder 3.',
      'content[1] (text): align: left, center, right, justify.',
      'content[2] (list): items: Jeder Punkt ist ein Text oder { text, items } (höchstens 3 Ebenen).',
      'content[3] (table): Zelle ist ein Text oder { text, colspan, rowspan } mit Zahlen von 1 bis 20.',
      'content[4] (image): float: left, right, center.',
      'content[5] (box): blocks oder text fehlt.',
    ]);
  });
});

describe('Block quiz', () => {
  it('braucht ein Modul und steht nicht in einer Lösung', () => {
    expect(ds.validateDocSpec({ content: [{ type: 'quiz', module: 'm1', title: 'Kurzquiz' }] })).toEqual([]);
    expect(ds.validateDocSpec({ content: [{ type: 'quiz' }] }).join()).toMatch(/module/);
    expect(ds.validateDocSpec({ content: [{ type: 'solution', blocks: [{ type: 'quiz', module: 'm1' }] }] }).join()).toMatch(/Lösung/);
  });

  it('zeigt einen Platzhalter mit dem Modul', () => {
    const html = ds.renderDocSpecHtml({ content: [{ type: 'quiz', module: 'm1', title: 'Kurzquiz' }] });
    expect(html).toContain('data-module="m1"');
    expect(html).toContain('Kurzquiz');
  });
});

describe('Tabelle ohne Linien (Abbildungen nebeneinander)', () => {
  const block = { type: 'table', border: false, rows: [[{ text: '', images: [{ src: 'data:image/png;base64,AA==', width: '5cm' }] }], ['**Abbildung 1**']] };
  it('ist gültig und bekommt die Klasse ds-table-plain', () => {
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    expect(ds.renderDocSpecHtml({ content: [block] })).toContain('class="ds-table ds-table-plain"');
  });
  it('border nur als true/false', () => {
    expect(ds.validateDocSpec({ content: [{ ...block, border: 'nein' }] }).join(' ')).toContain('border: true oder false');
    expect(ds.renderDocSpecHtml({ content: [{ ...block, border: undefined }] })).not.toContain('ds-table-plain');
  });
});

describe('Quiz im Dokument: Größe', () => {
  it('scale 0.2–1.5 als Vorgabe (data-scale)', () => {
    const block = { type: 'quiz', module: 'm1', scale: 0.8 };
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    expect(ds.renderDocSpecHtml({ content: [block] })).toContain('data-scale="0.8"');
    expect(ds.validateDocSpec({ content: [{ ...block, scale: 3 }] }).join(' ')).toContain('scale: Größe von 0.2 bis 1.5');
    expect(ds.validateDocSpec({ content: [{ ...block, scale: 0.2 }] })).toEqual([]);
    expect(ds.validateDocSpec({ content: [{ ...block, scale: 0.1 }] }).join(' ')).toContain('scale: Größe von 0.2 bis 1.5');
  });
});

describe('Tabelle: Spaltenbreiten und Zeilenhöhen', () => {
  const block = { type: 'table', header: ['A', 'B'], rows: [['a', 'b']], widths: ['4cm', ''], heights: ['', '2cm'] };
  it('widths/heights in cm oder mm, leer = automatisch', () => {
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    expect(ds.validateDocSpec({ content: [{ ...block, widths: ['4 Zoll'] }] }).join(' ')).toContain('widths:');
    expect(ds.validateDocSpec({ content: [{ ...block, heights: 'hoch' }] }).join(' ')).toContain('heights:');
  });
  it('Web-Ansicht mit <col> und Zeilenhöhe (Kopfzeile zählt mit)', () => {
    const html = ds.renderDocSpecHtml({ content: [block] });
    expect(html).toContain('<colgroup><col style="width:4cm"><col></colgroup>');
    expect(html).toContain('<thead><tr>');
    expect(html).toContain('<tr style="height:2cm"><td>a</td>');
  });
  it('ohne Angaben kein <colgroup>', () => {
    expect(ds.renderDocSpecHtml({ content: [{ type: 'table', rows: [['x']] }] })).not.toContain('colgroup');
  });
});

describe('Spalten (columns)', () => {
  const block = { type: 'columns', blocks: [
    { type: 'column', width: '9cm', blocks: [{ type: 'text', text: 'links' }] },
    { type: 'column', blocks: [{ type: 'table', rows: [['C', 'X']] }] },
  ] };
  it('2–4 Spalten, Spalte nur in columns', () => {
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    expect(ds.validateDocSpec({ content: [{ type: 'columns', blocks: [block.blocks[0]] }] }).join(' ')).toContain('2 bis 4 Spalten');
    expect(ds.validateDocSpec({ content: [block.blocks[0]] }).join(' ')).toContain('nur in „columns“');
  });
  it('nebeneinander, Pfade wie die Block-IDs', () => {
    const html = ds.renderDocSpecHtml({ content: [block] }, { blockIds: true });
    expect(html).toContain('<div class="ds-columns"><div class="ds-column" style="flex:0 0 9cm">');
    expect(html).toContain('data-bpath="0.0.0"');
    expect(html).toContain('data-bpath="0.1.0"');
  });
});

describe('Tabelle: Bild neben Text (beside)', () => {
  const img = 'data:image/png;base64,iVBORw0KGgo=';
  const block = { type: 'table', rows: [[{ text: 'Schließer', beside: true, images: [{ src: img, width: '1cm' }] }, 'x']] };
  it('gültig, nebeneinander gezeigt', () => {
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    expect(ds.renderDocSpecHtml({ content: [block] })).toContain('<td><div class="ds-cell-beside"><div>Schließer</div><img class="ds-cell-image"');
    expect(ds.validateDocSpec({ content: [{ ...block, rows: [[{ text: 'a', beside: 'ja' }]] }] }).join(' ')).toContain('Zelle');
  });
});

describe('Tabelle in der Tabelle (blocks in Zellen)', () => {
  const inner = { type: 'table', header: ['C', 'X'], rows: [['', '']] };
  const block = { type: 'table', rows: [['Links', { text: 'Rechts', blocks: [inner] }]] };
  it('gültig, innen geprüft, in der Zelle gezeigt', () => {
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    const bad = { type: 'table', rows: [[{ text: 'x', blocks: [{ type: 'karo', lines: 0 }] }]] };
    expect(ds.validateDocSpec({ content: [bad] }).join(' ')).toContain('content[0].rows[0][0].blocks[0] (karo)');
    expect(ds.renderDocSpecHtml({ content: [block] }, { blockIds: true })).toContain('<td>Rechts<div class="ds-table-wrap"><table class="ds-table"><thead>');
  });
});

describe('Tabelle: Ausrichtung', () => {
  it('align an Tabelle und Zelle', () => {
    const block = { type: 'table', border: false, align: 'left', rows: [['a', { text: 'b', align: 'right' }]] };
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    const html = ds.renderDocSpecHtml({ content: [block] });
    expect(html).toContain('ds-table-plain ds-align-left');
    expect(html).toContain('<td style="text-align:right">b</td>');
    expect(ds.validateDocSpec({ content: [{ ...block, align: 'mitte' }] }).join(' ')).toContain('align:');
  });
});

describe('Tabelle: Linien (lineWidth, lineStyle)', () => {
  it('gültig und als CSS-Variablen an der Tabelle', () => {
    const block = { type: 'table', lineWidth: 1.5, lineStyle: 'dashed', rows: [['a']] };
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    expect(ds.renderDocSpecHtml({ content: [block] })).toContain('style="--ds-line-w:1.5pt;--ds-line-s:dashed;--ds-line-c:#1f2937"');
    expect(ds.validateDocSpec({ content: [{ ...block, lineWidth: 9 }] }).join(' ')).toContain('lineWidth');
    expect(ds.validateDocSpec({ content: [{ ...block, lineStyle: 'wavy' }] }).join(' ')).toContain('lineStyle');
  });
});

describe('Formatleiste: Farben, Absätze, Listen, Tabellenfarben', () => {
  it('Textfarbe und Hervorhebung', () => {
    expect(ds.inlineHtml('[a]{blau,hl-gelb}')).toBe('<span class="ds-color" data-color="blau" data-hl="gelb" style="color:#1d4ed8;background:#fef08a">a</span>');
    expect(ds.inlineHtml('[a]{rot}')).toBe('[a]{rot}');
  });
  it('Einzug, Zeilenabstand, Listenarten', () => {
    const content = [
      { type: 'text', text: 'x', indent: 2, lineHeight: 1.5, align: 'justify' },
      { type: 'list', marker: 'check', items: ['a'] },
      { type: 'list', ordered: true, numbering: 'i', items: ['a'] },
    ];
    expect(ds.validateDocSpec({ content })).toEqual([]);
    const html = ds.renderDocSpecHtml({ content });
    expect(html).toContain('style="text-align:justify;margin-left:2cm;line-height:2.1"');
    expect(html).toContain('class="ds-list ds-list-check"');
    expect(html).toContain('class="ds-list ds-list-num-i"');
    expect(ds.validateDocSpec({ content: [{ type: 'text', text: 'x', indent: 9 }] }).join(' ')).toContain('indent');
    expect(ds.validateDocSpec({ content: [{ type: 'list', marker: 'stern', items: ['a'] }] }).join(' ')).toContain('marker');
  });
  it('Rahmenfarbe und Zellenhintergrund', () => {
    const block = { type: 'table', lineColor: 'blau', rows: [[{ text: 'a', background: 'gelb' }]] };
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    const html = ds.renderDocSpecHtml({ content: [block] });
    expect(html).toContain('--ds-line-c:#1d4ed8');
    expect(html).toContain('<td style="background:#fef08a">a</td>');
    expect(ds.validateDocSpec({ content: [{ ...block, lineColor: 'rot' }] }).join(' ')).toContain('lineColor');
  });
});

describe('Tabelle: senkrechte Ausrichtung (valign)', () => {
  it('an Tabelle und Zelle', () => {
    const block = { type: 'table', valign: 'middle', rows: [['a', { text: 'b', valign: 'bottom' }]] };
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    const html = ds.renderDocSpecHtml({ content: [block] });
    expect(html).toContain('ds-valign-middle');
    expect(html).toContain('<td style="vertical-align:bottom">b</td>');
    expect(ds.validateDocSpec({ content: [{ ...block, valign: 'mitte' }] }).join(' ')).toContain('valign');
  });
});

describe('Absatz und Tabelle als Ganzes', () => {
  it('Abstand vor/nach, erste Zeile', () => {
    const block = { type: 'text', text: 'x', spaceBefore: 0.6, spaceAfter: 1, firstLine: -0.5, indent: 1.5 };
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    expect(ds.renderDocSpecHtml({ content: [block] })).toContain('margin-left:1.5cm;text-indent:-0.5cm;margin-top:0.6cm;margin-bottom:1cm');
    expect(ds.validateDocSpec({ content: [{ ...block, spaceBefore: 5 }] }).join(' ')).toContain('spaceBefore');
  });
  it('Breite, Lage, Abstand, Innenabstand der Tabelle', () => {
    const block = { type: 'table', width: 9, position: 'center', spaceBefore: 0.5, padding: 0.3, rows: [['a']] };
    expect(ds.validateDocSpec({ content: [block] })).toEqual([]);
    expect(ds.renderDocSpecHtml({ content: [block] })).toContain('style="width:9cm;max-width:100%;margin-left:auto;margin-right:auto;margin-top:0.5cm;--ds-cell-pad:0.3cm"');
    expect(ds.validateDocSpec({ content: [{ ...block, width: 30 }] }).join(' ')).toContain('width:');
  });
});

describe('Tabellen: Breite wie im Druck', () => {
  const t = (extra) => ({ type: 'table', rows: [['', '', ''], [{ text: '', colspan: 2 }, '']], ...extra });
  it('zählt Spalten mit verbundenen Zellen', () => {
    expect(ds.tableColumnCount(t())).toBe(3);
    expect(ds.tableColumnCount({ type: 'table', header: ['A', 'B', 'C', 'D'], rows: [['a']] })).toBe(4);
  });
  it('alle Spalten fest → so breit wie ihre Summe (ds-table-fixed), sonst füllt sie die Zeile', () => {
    expect(ds.tableAllFixed(t())).toBe(false);
    expect(ds.tableAllFixed(t({ widths: ['3cm', '', '2cm'] }))).toBe(false);
    expect(ds.tableAllFixed(t({ widths: ['3cm', '4cm'] }))).toBe(false);
    expect(ds.tableAllFixed(t({ widths: ['3cm', '4cm', '20mm'] }))).toBe(true);
    expect(ds.renderDocSpecHtml({ content: [t({ widths: ['3cm', '4cm', '2cm'] })] })).toContain('ds-table-fixed');
    expect(ds.renderDocSpecHtml({ content: [t({ widths: ['3cm'] })] }).includes('ds-table-fixed')).toBe(false);
  });
  it('gleichmäßig verteilen: gleich breit über die Satzbreite bzw. die Breite der Tabelle', () => {
    expect(ds.equalWidths(3)).toEqual(['5.5cm', '5.5cm', '5.5cm']);
    expect(ds.equalWidths(4, 10)).toEqual(['2.5cm', '2.5cm', '2.5cm', '2.5cm']);
    expect(ds.equalWidths(7)).toEqual(Array(7).fill('2.3cm')); // abgerundet: nie breiter als die Zeile
  });
});

describe('Zählung', () => {
  it('Blatt beginnt ohne Abschnitt – obere Ebene zählt ab 1, nicht 0', () => {
    const c = [0, 0, 0];
    expect(['subtask', 'task', 'subtask', 'section', 'task'].map((t) => ds.headingNumber(t, c))).toEqual(['1.1.1', '1.2', '1.2.1', '2.', '2.1']);
  });
});

describe('Inhaltsverzeichnis (toc)', () => {
  const spec = { content: [
    { type: 'toc' },
    { type: 'section', id: 'a1', title: 'Übersicht', blocks: [
      { type: 'task', id: 'b1', title: 'Mindmap' },
      { type: 'subtask', id: 'c1', title: 'Teil' },
      { type: 'solution', blocks: [{ type: 'section', title: 'Versteckt' }] },
    ] },
    { type: 'heading', level: 1, text: 'Anhang' },
  ] };
  it('Einträge aus den Überschriften, mit Nummern, bis zur gewählten Ebene, ohne Lösungen', () => {
    expect(ds.tocEntries(spec, 2).map((e) => `${e.num}|${e.text}`)).toEqual(['1.|Übersicht', '1.1|Mindmap', '|Anhang']);
    expect(ds.tocEntries(spec, 3).length).toBe(4);
  });
  it('Darstellung mit Überschrift und Sprungzielen', () => {
    const html = ds.renderDocSpecHtml(spec);
    expect(html.includes('<nav class="ds-toc"><p class="ds-toc-title">Inhaltsverzeichnis</p>')).toBe(true);
    expect(html.includes('data-toc="b1"><span class="ds-toc-num">1.1</span> Mindmap')).toBe(true);
    expect(html.includes('ds-toc-l3')).toBe(false);
  });
  it('Prüfung: Ebenen 1–3, Titel Text', () => {
    expect(ds.validateDocSpec({ content: [{ type: 'toc', levels: 4 }] }).length > 0).toBe(true);
    expect(ds.validateDocSpec({ content: [{ type: 'toc', levels: 3, title: '' }] })).toEqual([]);
  });
});

describe('Wie im Druck: Schriftgröße am Absatz, Höhe der Schreibfelder', async () => {
  const { uniformSize, karoHeightCm, renderDocSpecHtml } = await import('../src/doc/docspec.js');
  it('ganzer Absatz in einer Größe → Größe am Absatz, sonst nicht', () => {
    expect(uniformSize('[a b]{8pt} [c]{8pt}')).toEqual({ size: 8, text: 'a b c' });
    expect(uniformSize('[x]{blau,12pt}')).toEqual({ size: 12, text: '[x]{blau}' });
    expect(uniformSize('[a]{8pt} b')).toBe(null);
    expect(uniformSize('[a]{8pt} [b]{9pt}')).toBe(null);
    expect(renderDocSpecHtml({ content: [{ type: 'text', text: '[klein]{8pt}' }] })).toContain('<p class="ds-text" style="font-size:8pt">klein</p>');
  });
  it('Linien in Zeilen zu 1 cm, gerundet wie Python (2,5 → 2, 3,5 → 4); Karo je Zeile 0,5 cm', () => {
    expect([3, 4, 5, 7, 8, 1].map((n) => karoHeightCm(n, 'linien'))).toEqual([2, 2, 2, 4, 4, 1]);
    expect(karoHeightCm(3, 'karo')).toBe(1.5);
    expect(karoHeightCm(3)).toBe(1.5);
  });
});

describe('Auszeichnung einzelner Zeichen', () => {
  it('endet am nächsten Zeichenpaar', () => {
    expect(ds.inlineHtml('Mit **▶** läuft es **in Zeitlupe** ab')).toBe('Mit <strong>▶</strong> läuft es <strong>in Zeitlupe</strong> ab');
    expect(ds.inlineHtml('*a* und *b c*')).toBe('<em>a</em> und <em>b c</em>');
    expect(ds.inlineHtml('++x++ und ++y z++')).toBe('<u>x</u> und <u>y z</u>');
  });
});
