import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evalExpr, fmtNum, fmtCx, siFmt, zeigerResolve, zeigerSvg, bodeEval, bodeSvg, ortskurveEval, ortskurveSvg,
  logikEval, logikTruthTable, logikSvg, labMerge, labValidate, labSvg, LabError,
} from '../src/labs/lab-core.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const nearC = (a, b, eps = 1e-9) => { near(a[0], b[0], eps); near(a[1], b[1], eps); };

test('Formeln: komplex, polar, SI-Vorsätze, Komma, Malpunkt weglassen', () => {
  nearC(evalExpr('3 + j4'), [3, 4]);
  nearC(evalExpr('3+4j'), [3, 4]);
  nearC(evalExpr('j0,5'), [0, 0.5]);
  nearC(evalExpr('10∠90°'), [0, 10]);
  nearC(evalExpr('10/_-90'), [0, -10]);
  nearC(evalExpr('2∠30 * 3∠60'), [0, 6]);
  nearC(evalExpr('1k'), [1000, 0]);
  nearC(evalExpr('4,7µ'), [4.7e-6, 0]);
  nearC(evalExpr('2pi'), [2 * Math.PI, 0]);
  nearC(evalExpr('100 || 100'), [50, 0]);
  nearC(evalExpr('par(100; 100; 100)'), [100 / 3, 0], 1e-9);
  nearC(evalExpr('abs(3+j4)'), [5, 0]);
  nearC(evalExpr('arg(j)'), [90, 0]);
  nearC(evalExpr('conj(1+j)'), [1, -1]);
  nearC(evalExpr('2^3'), [8, 0]);
  nearC(evalExpr('-2^2'), [-4, 0]);
  nearC(evalExpr('u2 / z2', { u2: [10, 0], z2: [0, 5] }), [0, -2]);
  nearC(evalExpr('U*I', { U: [2, 0], i: [3, 0] }), [6, 0]); // Groß/klein egal, wenn eindeutig
  nearC(evalExpr('i1 + i', { i1: [1, 0] }), [1, 1]); // i ohne Variable = imaginäre Einheit
  nearC(evalExpr('1/(1+j*w*R*C)', { w: [1000, 0], R: [1000, 0], C: [1e-6, 0] }), [0.5, -0.5]);
  assert.throws(() => evalExpr('1/0'), LabError);
  assert.throws(() => evalExpr('x + 1'), /„x“ ist unbekannt/);
  assert.throws(() => evalExpr('(1+2'), /„\)“ fehlt/);
  nearC(evalExpr('polar(2, 90)'), [0, 2]);
  nearC(evalExpr('polar(2;0)'), [2, 0]);
});

test('Zahlen schreiben', () => {
  assert.equal(fmtNum(0.5), '0,5');
  assert.equal(fmtNum(-12.3456), '−12,35');
  assert.equal(siFmt(0.0123, 'A'), '12,3 mA');
  assert.equal(siFmt(4700, 'Ω'), '4,7 kΩ');
  assert.equal(fmtCx([3, -4], 'V'), '(3 − j4) V');
  assert.equal(fmtCx([0, 2]), 'j2');
  assert.equal(fmtCx([3, 4], 'V', 'polar'), '5 V ∠ 53,13°');
});

test('Zeiger: Formel, Anker an der Spitze, Kreis erkannt', () => {
  const st = {
    scales: { V: 2, A: 0.5 },
    items: [
      { id: 'u', name: 'U', unit: 'V', value: [10, 0], x0: 1, y0: 0 },
      { id: 'z', name: 'Z', unit: 'Ω', value: [0, 5], show: false },
      { id: 'i', name: 'I', unit: 'A', expr: 'U / Z' },
      { id: 'u2', name: 'U2', unit: 'V', value: [0, 4], anchor: 'u' },
      { id: 'x', name: 'X', expr: 'Y' }, { id: 'y', name: 'Y', expr: 'X' },
    ],
  };
  const r = Object.fromEntries(zeigerResolve(st).map((it) => [it.id, it]));
  nearC(r.i.val, [0, -2]);
  nearC(r.i.tip, [0, -4]);
  nearC(r.u2.start, [6, 0]);
  nearC(r.u2.tip, [6, 2]);
  assert.match(r.x.err, /selbst/);
  const svg = zeigerSvg(st);
  assert.match(svg, /^<svg[^>]+width="14cm"/);
  assert.match(svg, /1 cm ≙ 2 V/);
  assert.match(svg, /1 cm ≙ 0,5 A/);
});

test('Bode: RC-Tiefpass bei der Grenzfrequenz −3 dB / −45°', () => {
  const fg = 1 / (2 * Math.PI * 1000 * 100e-9);
  const d = bodeEval({ params: [{ name: 'R', value: '1k' }, { name: 'C', value: '100n' }], curves: [{ name: 'H', expr: '1/(1+s*R*C)' }], fmin: fg, fmax: fg * 10 }, 10);
  near(d.curves[0].pts[0].db, -3.0103, 1e-3);
  near(d.curves[0].pts[0].ph, -45, 1e-6);
  assert.match(bodeSvg({}), /f in Hz/);
  assert.equal(bodeEval({ curves: [{ expr: '1/(' }] }).curves[0].err, 'Formel endet zu früh');
});

test('Ortskurve: Reihenschwingkreis rein reell bei der Resonanz', () => {
  const d = ortskurveEval({ params: [{ name: 'R', value: '10' }, { name: 'L', value: '1' }, { name: 'C', value: '1' }], curves: [{ expr: 'R + s*L + 1/(s*C)' }], var: 'w', from: 0.5, to: 2, log: true }, 2);
  nearC(d.curves[0].pts[1].z, [10, 0], 1e-9);
  assert.match(ortskurveSvg({ cursor: 300 }), /Z = /);
});

test('Logik: Gatter, offene Eingänge, Rückkopplung, Wahrheitstabelle', () => {
  const st = {
    parts: [{ id: 'a', type: 'in', on: true, label: 'a' }, { id: 'b', type: 'in', label: 'b' }, { id: 'g', type: 'nand', n: 2 }, { id: 'q', type: 'out', label: 'Q' }, { id: 'g2', type: 'and' }],
    wires: [{ from: 'a', to: 'g', pin: 0 }, { from: 'b', to: 'g', pin: 1 }, { from: 'g', to: 'q' }, { from: 'a', to: 'g2', pin: 0 }],
  };
  const lv = logikEval(st);
  assert.equal(lv.g, 1);
  assert.equal(lv.q, 1);
  assert.equal(lv.g2, null);
  const tt = logikTruthTable(st);
  assert.deepEqual(tt.ins, ['a', 'b']);
  assert.deepEqual(tt.rows.map((r) => r[2]), [1, 1, 1, 0]);
  const loop = { parts: [{ id: 'n', type: 'not' }], wires: [{ from: 'n', to: 'n' }] };
  assert.equal(logikEval(loop).n, null);
  assert.match(logikSvg(st), /≥1|&amp;/);
});

test('Vorgabe + Schülerstand: Festes aus der Vorgabe gilt, Eigenes bleibt', () => {
  const preset = { items: [{ id: 'u', name: 'U', value: [1, 0], locked: true }, { id: 'i', name: 'I', value: [0, 1] }] };
  const state = { items: [{ id: 'u', name: 'U', value: [9, 9] }, { id: 'i', name: 'I', value: [2, 2] }, { id: 'n', name: 'N', value: [3, 3] }] };
  const m = labMerge('zeiger', preset, state);
  assert.deepEqual(m.items.map((x) => [x.id, x.value[0]]), [['u', 1], ['i', 2], ['n', 3]]);
  assert.deepEqual(labMerge('zeiger', preset, null).items.length, 2);
  assert.ok(labMerge('zeiger', {}, null).items.length > 0); // leere Vorgabe → Grundeinstellung
});

test('Vorgabe + Stand: 🔒 entfernt – der Eintrag bleibt an seiner Stelle, ohne 🔒', () => {
  const preset = { steps: [{ id: 's1', name: 'S_1', initial: true }, { id: 's2', name: 'S_2', locked: true }, { id: 's3', name: 'S_3', locked: true }] };
  // Stand aus der Zeit, als S_1 noch fest war
  const state = { steps: [{ id: 's1', name: 'S_1', initial: true, locked: true }, { id: 's2', name: 'S_2', locked: true }, { id: 's3', name: 'S_3', locked: true }, { id: 's4', name: 'S_4' }] };
  const m = labMerge('sps', preset, state);
  assert.deepEqual(m.steps.map((s) => s.id), ['s1', 's2', 's3', 's4']);
  assert.equal(m.steps[0].locked, undefined);
  assert.equal(m.steps[0].initial, true);
  // Fest, aber nicht mehr in der Vorgabe: fällt weg; fester Eintrag fehlt im Stand: hinter seinem Vorgänger
  const m2 = labMerge('sps', { steps: [{ id: 's1', name: 'S_1', locked: true }, { id: 's5', name: 'S_5', locked: true }] }, { steps: [{ id: 'x', name: 'X', locked: true }, { id: 's1' }, { id: 'e', name: 'E' }] });
  assert.deepEqual(m2.steps.map((s) => s.id), ['s1', 's5', 'e']);
});

test('Prüfen und Zeichnen aller Labore', () => {
  assert.deepEqual(labValidate({ lab: 'zeiger' }), []);
  assert.match(labValidate({ lab: 'xyz' })[0], /lab:/);
  assert.match(labValidate({ lab: 'bode', preset: { curves: [{ expr: '1/(' }] } })[0], /zu früh/);
  assert.match(labValidate({ lab: 'logik', preset: { parts: [{ type: 'flipflop' }] } })[0], /unbekannter Typ/);
  for (const lab of ['zeiger', 'bode', 'ortskurve', 'logik']) {
    const svg = labSvg({ lab });
    assert.match(svg, /^<svg /, lab);
    assert.doesNotMatch(svg, /NaN|undefined/, lab);
  }
  // Text wird maskiert.
  assert.doesNotMatch(labSvg({ lab: 'zeiger', preset: { items: [{ id: 'x', name: '<script>', value: [1, 1] }] } }), /<script>/);
});

test('Logik: SR/RS-Flipflops und Zeitglieder im Zeitdiagramm', async () => {
  const c = await import('../src/labs/lab-core.js');
  const row = (st, id) => c.logikTiming(st).levels.map((l) => l[id]).join('');
  // Beispiel aus dem Unterricht: Q1 = SR(S1, S2), Q2 = SR(S3 & Q1, S4)
  const st = { timing: true, steps: 18, parts: [
    { id: 's1', type: 'in', label: 'S1' }, { id: 's2', type: 'in', label: 'S2' }, { id: 's3', type: 'in', label: 'S3' }, { id: 's4', type: 'in', label: 'S4' },
    { id: 'f1', type: 'sr', label: 'Q1' }, { id: 'g', type: 'and', n: 2 }, { id: 'f2', type: 'sr', label: 'Q2' }],
  wires: [{ from: 's1', to: 'f1', pin: 0 }, { from: 's2', to: 'f1', pin: 1 }, { from: 's3', to: 'g', pin: 0 }, { from: 'f1', to: 'g', pin: 1 }, { from: 'g', to: 'f2', pin: 0 }, { from: 's4', to: 'f2', pin: 1 }],
  signals: { s1: '100111110000110000', s2: '001100111000000100', s3: '000110000111000110', s4: '001100000101110000' } };
  assert.equal(row(st, 'f1'), '110011000000111000');
  assert.equal(row(st, 'f2'), '000011111000000000');
  assert.deepEqual(c.logikTimingRows(st).outs.map((r) => r.name), ['Q1', 'Q2']);
  // Dominanz: S und R zugleich
  const both = (type) => ({ steps: 2, parts: [{ id: 'a', type: 'in' }, { id: 'f', type }], wires: [{ from: 'a', to: 'f', pin: 0 }, { from: 'a', to: 'f', pin: 1 }], signals: { a: '11' } });
  assert.equal(row(both('sr'), 'f'), '00');
  assert.equal(row(both('rs'), 'f'), '11');
  // TON, TOF, TP
  const t = { steps: 16, parts: [{ id: 'a', type: 'in' }, { id: 'n', type: 'ton', pt: 2 }, { id: 'f', type: 'tof', pt: 2 }, { id: 'p', type: 'tp', pt: 3 }],
    wires: [{ from: 'a', to: 'n' }, { from: 'a', to: 'f' }, { from: 'a', to: 'p' }], signals: { a: '0111100100011111' } };
  assert.equal(row(t, 'n'), '0001100000000111');
  assert.equal(row(t, 'f'), '0111111111011111');
  assert.equal(row(t, 'p'), '0111000111011100');
  // Raster 0,5 s: PT 1 s = 2 Schritte
  assert.equal(row({ ...t, dt: 0.5, parts: t.parts.map((p) => (p.id === 'n' ? { ...p, pt: 1 } : p)) }, 'n'), '0001100000000111');
  // Selbsthaltung über ODER zurück auf S
  const sh = { steps: 8, parts: [{ id: 'a', type: 'in' }, { id: 'b', type: 'in' }, { id: 'o', type: 'or', n: 2 }, { id: 'f', type: 'sr' }],
    wires: [{ from: 'a', to: 'o', pin: 0 }, { from: 'f', to: 'o', pin: 1 }, { from: 'o', to: 'f', pin: 0 }, { from: 'b', to: 'f', pin: 1 }], signals: { a: '01000000', b: '00001000' } };
  assert.equal(row(sh, 'f'), '01110000');
  assert.equal(row(sh, 'o'), '01110000');
  // Offener Eingang: Speicher bleibt offen
  assert.equal(c.logikEval({ parts: [{ id: 'f', type: 'sr' }] }).f, null);
  // Prüfen: gezeichnet gegen simuliert
  const chk = c.logikTimingCheck({ ...st, answers: { f1: '110-', f2: '1' } });
  assert.equal(chk.right, 3);
  assert.deepEqual(chk.marks.f1.slice(0, 1), [{ k: 3, kind: 'missing' }]);
  assert.deepEqual(chk.marks.f2[0], { k: 0, kind: 'wrong' });
  // Wahrheitstabelle mit Speicher: verständlicher Fehler
  assert.throws(() => c.logikTruthTable(st), /Zeitdiagramm/);
  // Druck: Schaltung + Diagramm, Prüfung
  const svg = c.labSvg({ lab: 'logik', preset: st });
  assert.match(svg, />SR</);
  assert.match(svg, />Q2</);
  assert.deepEqual(c.labValidate({ lab: 'logik', preset: st }), []);
  assert.match(c.labValidate({ lab: 'logik', preset: { ...st, signals: { s1: '01x' } } })[0], /signals/);
  assert.match(c.labValidate({ lab: 'logik', preset: { ...st, steps: 1 } })[0], /steps/);
});

test('Logik: Vorgabe mit Zeitdiagramm – Eingänge und Raster bestimmt die Lehrkraft', async () => {
  const c = await import('../src/labs/lab-core.js');
  const preset = { timing: true, steps: 8, parts: [{ id: 'a', type: 'in' }], signals: { a: '01010101' } };
  const m = c.labMerge('logik', preset, { steps: 4, signals: { a: '11111111' }, answers: { a: '1' } });
  assert.equal(m.steps, 8);
  assert.equal(m.signals.a, '01010101');
  assert.deepEqual(m.answers, { a: '1' });
  const free = c.labMerge('logik', { ...preset, freeInputs: true }, { signals: { a: '11111111' } });
  assert.equal(free.signals.a, '11111111');
});

test('Logik: Punkte im Zeitdiagramm – je Feld oder je ganz richtiger Zeile', async () => {
  const c = await import('../src/labs/lab-core.js');
  const st = { timing: true, steps: 4, parts: [{ id: 'a', type: 'in', label: 'S1' }, { id: 'b', type: 'in', label: 'S2' }, { id: 'q1', type: 'out', label: 'Q1' }, { id: 'q2', type: 'out', label: 'Q2' }, { id: 'n', type: 'not' }],
    wires: [{ from: 'a', to: 'q1' }, { from: 'b', to: 'n' }, { from: 'n', to: 'q2' }], signals: { a: '0110', b: '0011' } };
  // Q1 = 0110 (richtig), Q2 = 1100 soll – gezeichnet 1101 (ein Feld falsch)
  const ans = { ...st, answers: { q1: '0110', q2: '1101' } };
  const cells = c.logikScore(ans);
  assert.equal(cells.fraction, 7 / 8);
  assert.match(cells.label, /7 von 8 Feldern/);
  const rows = c.logikScore({ ...ans, score: 'rows' });
  assert.equal(rows.fraction, 1 / 2);
  assert.match(rows.label, /1 von 2 Zeilen/);
  assert.equal(c.logikScore({ ...st }).fraction, 0);
  assert.equal(c.logikAnswerText(ans), 'Q1: ▁▔▔▁\nQ2: ▔▔▁▔');
  assert.equal(c.logikAnswerText({ ...st, answers: { q1: '01' } }, 'answer').split('\n')[0], 'Q1: ▁▔··');
  assert.equal(c.logikAnswerText(st, 'sim').split('\n')[1], 'Q2: ▔▔▁▁');
  // Punkte-Art bestimmt die Vorgabe, nicht der Schüler
  assert.equal(c.labMerge('logik', { ...st, score: 'rows' }, { score: 'cells', answers: {} }).score, 'rows');
  assert.match(c.labValidate({ lab: 'logik', preset: { ...st, score: 'alles' } }).join(), /preset.score/);
});

test('Logik: Zeitdiagramm zählt wie ein Quiz der Aufgabe (Aufgabenpunkte, halbe Punkte abgerundet)', async () => {
  const { scoreRun } = await import('../src/doc/doc-quiz.js');
  const doc = { id: 'd1', type: 'document', content: { kind: 'klassenarbeit', spec: { content: [
    { type: 'task', title: 'Zeitdiagramm', points: 4, blocks: [{ type: 'lab', id: 'b1', lab: 'logik', preset: { timing: true } }] },
    { type: 'task', title: 'Ohne Diagramm', points: 2, blocks: [{ type: 'lab', id: 'b2', lab: 'logik', preset: {} }] }] } } };
  const r = scoreRun([{ moduleId: 'lab:b1', inDoc: 'd1', points: 5 / 6, isCorrect: false }], [doc]);
  assert.equal(r.total, 4);
  assert.equal(r.score, 3); // 4 · 5/6 = 3,33 → 3
});

test('Logik: Zähler CTU, CTD, CTUD – Flanken, Rücksetzen, Laden, zwei Ausgänge, Zählerstand', async () => {
  const c = await import('../src/labs/lab-core.js');
  const ins = [{ id: 'a', type: 'in', label: 'S1' }, { id: 'b', type: 'in', label: 'S2' }];
  const run = (part, wires, signals, steps = 10) => c.logikTiming({ timing: true, steps, parts: [...ins, part], wires, signals });
  // CTU: zählt jede steigende Flanke an CU, R setzt zurück, Q ab CV ≥ PV
  let r = run({ id: 'z', type: 'ctu', pv: 3, label: 'Z1' }, [{ from: 'a', to: 'z', pin: 0 }, { from: 'b', to: 'z', pin: 1 }], { a: '0101010101', b: '0000000110' });
  assert.equal(r.levels.map((l) => l.z).join(''), '0000011000');
  assert.deepEqual(r.levels.map((l) => l['z:cv']), [0, 1, 1, 2, 2, 3, 3, 0, 0, 1]);
  // Dauer-1 zählt nur einmal
  r = run({ id: 'z', type: 'ctu', pv: 1 }, [{ from: 'a', to: 'z', pin: 0 }], { a: '0111111111' });
  assert.equal(r.levels.at(-1)['z:cv'], 1);
  // CTD: LD lädt PV, zählt herunter, Q bei CV ≤ 0 (zu Beginn CV = 0 → Q = 1)
  r = run({ id: 'z', type: 'ctd', pv: 2 }, [{ from: 'a', to: 'z', pin: 0 }, { from: 'b', to: 'z', pin: 1 }], { a: '0001010100', b: '0110000000' });
  assert.equal(r.levels.map((l) => l.z).join(''), '1000011111');
  assert.deepEqual(r.levels.map((l) => l['z:cv']), [0, 2, 2, 1, 1, 0, 0, -1, -1, -1]);
  // CTUD: gleichzeitige Flanken heben sich auf, QD über out: 1
  const part = { id: 'u', type: 'ctud', pv: 2, label: 'P' };
  r = run(part, [{ from: 'a', to: 'u', pin: 0 }, { from: 'b', to: 'u', pin: 1 }], { a: '0101010101', b: '0000000110' });
  assert.deepEqual(r.levels.map((l) => l['u:cv']), [0, 1, 1, 2, 2, 3, 3, 3, 3, 4]);
  assert.equal(r.levels.map((l) => l.u).join(''), '0001111111');
  assert.equal(r.levels.map((l) => l['u:1']).join(''), '1000000000');
  assert.deepEqual(r.rows.outs.map((x) => [x.id, x.name]), [['u', 'P.QU'], ['u:1', 'P.QD']]);
  assert.deepEqual(r.rows.vals.map((x) => x.name), ['P.CV']);
  // QD verdrahtet auf einen Ausgang, gezeichnet und bewertet
  const st = { timing: true, steps: 4, parts: [...ins, part, { id: 'q', type: 'out', label: 'H1' }],
    wires: [{ from: 'b', to: 'u', pin: 1 }, { from: 'u', to: 'q', pin: 0, out: 1 }], signals: { b: '0000' }, answers: { q: '1111', u: '0000', 'u:1': '1111' } };
  assert.equal(c.logikScore(st).fraction, 1);
  // Zeichnung und Diagramm: Zählerstand nur in Simulation/Lösung
  assert.match(c.logikSvg(st), /CTUD/);
  assert.doesNotMatch(c.logikTimingSvg(st), /P\.CV/);
  assert.match(c.logikTimingSvg(st, { outs: 'sim' }), /P\.CV/);
  assert.match(c.labSvg({ lab: 'logik', preset: st }), /<svg/);
  // Vorgabe prüfen
  assert.deepEqual(c.labValidate({ lab: 'logik', preset: st }), []);
  assert.match(c.labValidate({ lab: 'logik', preset: { ...st, parts: [...st.parts.slice(0, 2), { ...part, pv: 1.5 }, st.parts[3]] } }).join(), /pv/);
  assert.match(c.labValidate({ lab: 'logik', preset: { ...st, wires: [{ from: 'a', to: 'q', pin: 0, out: 1 }] } }).join(), /out/);
  assert.throws(() => c.logikTruthTable(st));
});

test('Logik: selbst gebaute Schaltung mit der Soll-Schaltung vergleichen (logikGoalCheck, labMerge)', async () => {
  const c = await import('../src/labs/lab-core.js');
  const io = [{ id: 's1', type: 'in', label: 'S1', x: 2, y: 1, locked: true }, { id: 's2', type: 'in', label: 'S2', x: 2, y: 5, locked: true }, { id: 'q1', type: 'out', label: 'Q1', x: 16, y: 3, locked: true }];
  const build = (type) => ({ parts: [...io, { id: 'g', type, x: 9, y: 2 }], wires: [{ from: 's1', to: 'g', pin: 0 }, { from: 's2', to: 'g', pin: 1 }, { from: 'g', to: 'q1', pin: 0 }] });
  const goal = build('and');
  // richtig gebaut (andere ID des Gatters zählt nicht)
  assert.equal(c.logikGoalCheck({ ...build('and'), goal }).ok, true);
  // falsch: ODER statt UND – zwei der vier Fälle
  const r = c.logikGoalCheck({ ...build('or'), goal });
  assert.equal(r.ok, false);
  assert.equal(r.wrong, 2);
  assert.equal(r.cases, 4);
  assert.deepEqual(r.first.inputs, [['S1', 0], ['S2', 1]]);
  assert.equal(r.first.is, 1);
  assert.equal(r.first.should, 0);
  // nichts gebaut: Ausgang offen
  const open = c.logikGoalCheck({ parts: io, wires: [], goal });
  assert.equal(open.ok, false);
  assert.equal(open.first.is, null);
  assert.match(c.logikGoalCheck({ parts: io, wires: [] }).error, /Soll/);
  // mit Speicher: über einen Verlauf (SR gegen RS unterscheidet sich, wenn beide Eingänge 1 sind)
  const sr = build('sr');
  assert.equal(c.logikGoalCheck({ ...build('sr'), goal: sr }).ok, true);
  const rs = c.logikGoalCheck({ ...build('rs'), goal: sr });
  assert.equal(rs.ok, false);
  assert.ok(rs.steps > 0 && !rs.cases);
  // Soll und „nur bedienen“ bestimmt die Vorgabe, nicht der gemerkte Schülerstand
  const merged = c.labMerge('logik', { parts: io, wires: [], goal }, { parts: io, wires: [], goal: build('or'), lockAll: true });
  assert.deepEqual(merged.goal, goal);
  assert.equal(merged.lockAll, undefined);
});

test('Logik: Bewertung gebauter Schaltungen in Klassenarbeit und Übung (logikExamScore, Punkte der Aufgabe)', async () => {
  const { logikExamScore, logikExprText } = await import('../src/labs/lab-core.js');
  const { scoreRun } = await import('../src/doc/doc-quiz.js');
  const io = [{ id: 's1', type: 'in', label: 'S1' }, { id: 's2', type: 'in', label: 'S2' }, { id: 'h', type: 'out', label: 'H1' }];
  const goal = { parts: [...io, { id: 'g', type: 'nor' }], wires: [{ from: 's1', to: 'g', pin: 0 }, { from: 's2', to: 'g', pin: 1 }, { from: 'g', to: 'h', pin: 0 }] };
  assert.equal(logikExprText(goal, 'h'), 'H1 = ¬(S1 ∨ S2)');
  // Gleiche Funktion anders gebaut (NICHT + ODER) zählt voll
  const built = { goal, parts: [...io, { id: 'o', type: 'or' }, { id: 'n', type: 'not' }], wires: [{ from: 's1', to: 'o', pin: 0 }, { from: 's2', to: 'o', pin: 1 }, { from: 'o', to: 'n', pin: 0 }, { from: 'n', to: 'h', pin: 0 }] };
  const ok = logikExamScore(built);
  assert.equal(ok.fraction, 1);
  assert.equal(ok.builds, true);
  assert.match(ok.userAnswer, /H1 = ¬\(S1 ∨ S2\)/);
  // Punkte-Art „rows“: nur ganz richtig zählt
  const half = { ...built, wires: [{ from: 's1', to: 'n', pin: 0 }, { from: 'n', to: 'h', pin: 0 }] };
  assert.equal(logikExamScore(half).fraction, 3 / 4);
  assert.equal(logikExamScore({ ...half, score: 'rows' }).fraction, 0);
  // Nur bedienen (lockAll) ohne Zeitdiagramm: nichts zu bewerten
  assert.equal(logikExamScore({ ...built, lockAll: true }), null);
  // Selbst eingeschaltetes Zeitdiagramm zählt nicht mit
  assert.equal(logikExamScore({ ...built, timing: true, ownTiming: true, steps: 4 }).fraction, 1);
  // Bauaufgabe ohne Zeitdiagramm bekommt die Punkte der Aufgabe
  const doc = { id: 'd', content: { kind: 'klassenarbeit', spec: { content: [{ type: 'task', title: 'A', points: 4, blocks: [{ type: 'lab', id: 'b', lab: 'logik', preset: { parts: io, wires: [], goal } }] }] } } };
  const r = scoreRun([{ moduleId: 'lab:b', points: 0.75, isCorrect: false }], [doc]);
  assert.equal(r.total, 4);
  assert.equal(r.score, 3);
});

test('Logik: erzeugte Eingangsverläufe enthalten alle Kombinationen (logikFillSignals, logikCoverSignals)', async () => {
  const { logikFillSignals, logikCoverSignals, logikCoversAll, logikExamScore } = await import('../src/labs/lab-core.js');
  const st = (ids, n, extra = {}) => ({ timing: true, steps: n, parts: ids.map((id) => ({ id, type: 'in', label: id.toUpperCase() })), ...extra });
  for (const k of [1, 2, 3, 4]) {
    const ids = ['a', 'b', 'c', 'd'].slice(0, k);
    for (const n of [16, 2 ** k, 40]) {
      const f = logikFillSignals(st(ids, n));
      assert.ok(logikCoversAll(f, ids, n), `${k} Eingänge, ${n} Schritte`);
      assert.ok(ids.every((id) => f[id].length === n));
      // fest: gleiche Eingänge, gleicher Verlauf
      assert.deepEqual(logikFillSignals(st(ids, n)), f);
    }
    for (let i = 0; i < 20; i++) assert.ok(logikCoversAll(logikCoverSignals(ids, 16), ids, 16));
  }
  // Mehr Kombinationen als Schritte: trotzdem Wechsel in jedem Eingang
  const five = logikFillSignals(st(['a', 'b', 'c', 'd', 'e'], 16));
  assert.ok(Object.values(five).every((v) => /0/.test(v) && /1/.test(v)));
  // Vorhandene Verläufe bleiben, nur der fehlende kommt dazu
  const part = logikFillSignals(st(['a', 'b'], 8, { signals: { a: '00001111' } }));
  assert.equal(part.a, '00001111');
  assert.match(part.b, /^(?=.*0)(?=.*1)[01]{8}$/);
  assert.equal(logikFillSignals(st(['a'], 8, { signals: { a: '01010101' } })), null);
  // Bewertung rechnet mit denselben Verläufen wie das Labor (Vorgabe ohne signals)
  const io = [{ id: 's1', type: 'in', label: 'S1' }, { id: 's2', type: 'in', label: 'S2' }, { id: 'q', type: 'out', label: 'Q1' }];
  const goal = { parts: [...io, { id: 'g', type: 'and' }], wires: [{ from: 's1', to: 'g', pin: 0 }, { from: 's2', to: 'g', pin: 1 }, { from: 'g', to: 'q', pin: 0 }] };
  const base = { timing: true, steps: 8, parts: io, wires: [], goal };
  const sig = logikFillSignals(base);
  const want = Array.from({ length: 8 }, (_, k) => (sig.s1[k] === '1' && sig.s2[k] === '1' ? '1' : '0')).join('');
  assert.match(logikExamScore({ ...base, parts: goal.parts, wires: goal.wires, answers: { q: want } }).label, /Diagramm: 8 von 8/);
});

test('Logik: Eingänge als Öffner (Drahtbruchsicherheit) und Zuordnungstabelle', async () => {
  const { logikInLevel, logikIoRows, logikStep, logikExprText, labSvg } = await import('../src/labs/lab-core.js');
  assert.equal(logikInLevel({ type: 'in' }), 0);
  assert.equal(logikInLevel({ type: 'in', on: true }), 1);
  assert.equal(logikInLevel({ type: 'in', contact: 'NC' }), 1);
  assert.equal(logikInLevel({ type: 'in', contact: 'NC', on: true }), 0);
  // Motor: Start S1 (Schließer), Stopp S0 (Öffner) über NICHT an R1
  const parts = [{ id: 's1', type: 'in', label: 'S1' }, { id: 's0', type: 'in', label: 'S0', contact: 'NC', desc: 'Taster Stopp' }, { id: 'k', type: 'out', label: 'K1' }, { id: 'm', type: 'sr', label: 'M1' }, { id: 'n', type: 'not' }];
  const wires = [{ from: 's1', to: 'm', pin: 0 }, { from: 's0', to: 'n', pin: 0 }, { from: 'n', to: 'm', pin: 1 }, { from: 'm', to: 'k', pin: 0 }];
  const at = (on1, on0, mem) => logikStep({ parts: parts.map((p) => (p.id === 's1' ? { ...p, on: on1 } : p.id === 's0' ? { ...p, on: on0 } : p)), wires }, null, mem);
  let r = at(true, false, {});
  assert.equal(r.levels.k, 1, 'Start setzt');
  r = at(false, false, r.mem);
  assert.equal(r.levels.k, 1, 'bleibt an, Stopp unbetätigt (Signal 1)');
  r = at(false, true, r.mem);
  assert.equal(r.levels.k, 0, 'Stopp betätigt (Signal 0) setzt zurück');
  assert.equal(logikExprText({ parts, wires }, 'k'), 'K1 = M1: SR(S1, ¬S0)');
  const rows = logikIoRows({ parts, wires });
  assert.deepEqual(rows.map((x) => [x.name, x.contact, x.desc]), [['S0', 'NC', 'Taster Stopp'], ['S1', 'NO', ''], ['K1', '', '']]);
  assert.deepEqual(logikIoRows({ parts: [{ id: 'a', type: 'in' }], wires: [] }), []);
  assert.match(labSvg({ lab: 'logik', preset: { parts, wires } }), /Öffner – betätigt = 0/);
});

test('Logik: Negation als Kreis am Eingang (wire.neg) statt NICHT-Glied', async () => {
  const { logikStep, logikExprText, logikGoalCheck, logikSvg } = await import('../src/labs/lab-core.js');
  const io = [{ id: 'a', type: 'in', label: 'A' }, { id: 'b', type: 'in', label: 'B' }, { id: 'q', type: 'out', label: 'Q1' }];
  const withNeg = { parts: [...io, { id: 'g', type: 'and' }], wires: [{ from: 'a', to: 'g', pin: 0 }, { from: 'b', to: 'g', pin: 1, neg: true }, { from: 'g', to: 'q', pin: 0 }] };
  const withNot = { parts: [...io, { id: 'g', type: 'and' }, { id: 'n', type: 'not' }], wires: [{ from: 'a', to: 'g', pin: 0 }, { from: 'b', to: 'n', pin: 0 }, { from: 'n', to: 'g', pin: 1 }, { from: 'g', to: 'q', pin: 0 }] };
  const lv = (st, a, b) => logikStep({ ...st, parts: st.parts.map((p) => (p.id === 'a' ? { ...p, on: a } : p.id === 'b' ? { ...p, on: b } : p)) }).levels.q;
  assert.equal(lv(withNeg, true, false), 1);
  assert.equal(lv(withNeg, true, true), 0);
  assert.equal(logikExprText(withNeg, 'q'), 'Q1 = A ∧ ¬B');
  // Kreis und NICHT-Glied sind gleichwertig
  assert.equal(logikGoalCheck({ ...withNeg, goal: withNot }).ok, true);
  // Negation direkt vor dem Ausgang
  assert.equal(logikExprText({ parts: io, wires: [{ from: 'a', to: 'q', pin: 0, neg: true }] }, 'q'), 'Q1 = ¬A');
  assert.match(logikSvg(withNeg), /r="0.09"/);
});

test('Logik nur bedienen: alte gespeicherte Verdrahtung kommt nicht zur geänderten Vorgabe dazu', () => {
  const parts = [{ id: 's1', type: 'in' }, { id: 's4', type: 'in' }, { id: 'f1', type: 'sr' }, { id: 'o2', type: 'or', n: 2 }];
  const preset = { lockAll: true, parts, wires: [{ from: 'f1', to: 'o2', pin: 0 }, { from: 's4', to: 'o2', pin: 1 }] };
  const old = { parts, wires: [{ from: 's4', to: 'o2', pin: 0 }, { from: 'f1', to: 'o2', pin: 1 }, { from: 'x', to: 'o2', pin: 1 }] };
  const m = labMerge('logik', preset, old);
  assert.deepEqual(m.wires, preset.wires);
  // Eigenes Teil an einem freien Eingang bleibt
  const own = labMerge('logik', { ...preset, wires: [{ from: 'f1', to: 'o2', pin: 0 }] }, { parts: [...parts, { id: 'x', type: 'in' }], wires: [{ from: 'x', to: 'o2', pin: 1 }] });
  assert.equal(own.wires.length, 2);
});

test('Logik: Rückkopplung über ein Zeitglied (Steinmühle) – Speicher fällt ab, Mühle aus, wie in der SPS', async () => {
  const { logikStep, logikPlantIo, labSvg } = await import('../src/labs/lab-core.js');
  const P = (id, type, extra = {}) => ({ id, type, x: 0, y: 0, ...extra });
  const st = {
    parts: [P('s0', 'in', { label: 'S0', contact: 'NC' }), P('s1', 'in', { label: 'S1' }), P('s2', 'in', { label: 'S2' }), P('q1', 'out', { label: 'Q1' }),
      P('or1', 'or', { n: 2 }), P('xon', 'sr'), P('or2', 'or', { n: 3 }), P('xoff', 'sr'), P('t2', 'ton', { pt: 3 }), P('or3', 'or', { n: 2 }), P('m', 'sr')],
    wires: [{ from: 's1', to: 'xon', pin: 0 }, { from: 's2', to: 'or1', pin: 0 }, { from: 's0', to: 'or1', pin: 1, neg: true }, { from: 'or1', to: 'xon', pin: 1 },
      { from: 's2', to: 'xoff', pin: 0 }, { from: 't2', to: 'or2', pin: 0 }, { from: 's0', to: 'or2', pin: 1, neg: true }, { from: 's1', to: 'or2', pin: 2 },
      { from: 'or2', to: 'xoff', pin: 1 }, { from: 'xoff', to: 't2', pin: 0 }, { from: 'xon', to: 'm', pin: 0 }, { from: 't2', to: 'or3', pin: 0 },
      { from: 's0', to: 'or3', pin: 1, neg: true }, { from: 'or3', to: 'm', pin: 1 }, { from: 'm', to: 'q1', pin: 0 }],
  };
  for (const dt of [1, 0.05]) {
    let mem = {};
    const run = (s1, s2, t) => { let r; for (let i = 0; i < Math.round(t / dt); i++) { r = logikStep(st, { s0: 1, s1, s2 }, mem, dt); mem = r.mem; } return r.levels; };
    run(1, 0, dt); run(0, 0, 2);
    run(0, 1, dt);
    assert.equal(run(0, 0, 2.5 - dt).q1, 1, `dt ${dt}: Nachlauf`);
    const l = run(0, 0, 1);
    assert.equal(l.q1, 0, `dt ${dt}: nach 3 s aus`);
    assert.equal(l.xoff, 0);
    assert.equal(run(0, 0, 3).q1, 0, `dt ${dt}: bleibt aus`);
  }
  // Anlage im Digitallabor: Zuordnungstabelle aus den Ein-/Ausgängen, Bild mit Anlage
  assert.deepEqual(logikPlantIo(st).map((x) => `${x.kind}:${x.name}:${x.contact || ''}`), ['in:S0:NC', 'in:S1:NO', 'in:S2:NO', 'out:Q1:']);
  const plant = { w: 6, h: 4, items: [{ id: 'l', type: 'lamp', x: 1, y: 1, w: 1, h: 1, out: 'Q1', label: 'Mühle' }] };
  assert.match(labSvg({ type: 'lab', lab: 'logik', preset: { ...st, plant } }), /Mühle/);
});
