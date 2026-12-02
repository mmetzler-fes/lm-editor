import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plcResume, hmiSvg, hmiFromDb, plcDefault, plcCompile, plcInit, plcCycle, plcErrorText, plcCallTree, fupToScl, fupSvg, plcParse, plcTime, plcOverviewSvg, plcNewBlock } from '../src/labs/plc-core.js';
import { labDefault, labSvg, labValidate, LAB_NAMES } from '../src/labs/lab-core.js';
import { plantInit, plantStep, plantInputs, plantExample } from '../src/labs/plant-core.js';

/** Kleines Programm: Main ruft SCL in einem FB mit Instanz-DB. */
function prog1(fbCode, { input = [], output = [], stat = [], temp = [], io = [], fcs = [], mainCode = '"DB1"();' } = {}) {
  return {
    io,
    blocks: [
      { id: 'ob', type: 'OB', name: 'Main', no: 1, vars: { temp: [] }, nets: [{ id: 'm1', lang: 'SCL', code: mainCode }] },
      { id: 'fb', type: 'FB', name: 'FB1', no: 1, vars: { input, output, inout: [], static: stat, temp, const: [] }, nets: [{ id: 'f1', lang: 'SCL', code: fbCode }] },
      { id: 'db', type: 'DB', name: 'DB1', no: 1, of: 'FB1', vars: {} },
      ...fcs,
    ],
  };
}
const V = (name, type, init = '') => ({ id: name, name, type, init });
function run(st, n = 1, inputs = {}, dt = 50) {
  const prog = plcCompile(st);
  assert.deepEqual(prog.errors.map((e) => plcErrorText(st, e)), []);
  const rt = plcInit(st);
  for (let i = 0; i < n; i++) plcCycle(st, rt, prog, inputs, dt);
  assert.equal(rt.error, null);
  return rt;
}
const errs = (st) => plcCompile(st).errors.map((e) => plcErrorText(st, e));

test('Zeiten T#…', () => {
  assert.equal(plcTime('T#3s'), 3000);
  assert.equal(plcTime('T#1s500ms'), 1500);
  assert.equal(plcTime('t#2m30s'), 150000);
  assert.equal(plcTime('T#1.5s'), 1500);
  assert.equal(plcTime('T#x'), null);
});

test('SCL: Rechnen mit INT, DINT, REAL (Ganzzahldivision, Überlauf, Umwandlung)', () => {
  const st = prog1([
    '#a := 7 / 2;', '#r := 7.0 / 2;', '#m := -7 MOD 3;', '#big := 32767;', '#big := #big + 1;',
    '#d := 100000;', '#r2 := INT_TO_REAL(#a) * 1.5;', '#back := REAL_TO_INT(2.5);', '#back2 := REAL_TO_INT(3.5);',
    '#lim := LIMIT(MN := 0, IN := 15, MX := 10);', '#n := NORM_X(MIN := 0, VALUE := 6912, MAX := 27648);',
  ].join('\n'), { stat: [V('a', 'INT'), V('r', 'REAL'), V('m', 'INT'), V('big', 'INT'), V('d', 'DINT'), V('r2', 'REAL'), V('back', 'INT'), V('back2', 'INT'), V('lim', 'INT'), V('n', 'REAL')] });
  const db = run(st).dbs.DB1;
  assert.equal(db.a, 3);
  assert.equal(db.r, 3.5);
  assert.equal(db.m, -1);
  assert.equal(db.big, -32768); // Überlauf wie in der SPS
  assert.equal(db.d, 100000);
  assert.equal(db.r2, 4.5);
  assert.equal(db.back, 2); // zur geraden Zahl
  assert.equal(db.back2, 4);
  assert.equal(db.lim, 10);
  assert.equal(db.n, 0.25);
});

test('SCL: Typfehler mit Zeile und Hinweis', () => {
  const st = prog1('#x := TRUE;\n#i := 1.5;\n#y := #i AND TRUE;', { stat: [V('x', 'BOOL'), V('i', 'INT'), V('y', 'BOOL')] });
  const e = errs(st);
  assert.equal(e.length, 2);
  assert.match(e[0], /Zeile 2: .*REAL_TO_INT/);
  assert.match(e[1], /Zeile 3: AND/);
  assert.match(errs(prog1('#q := "S9";', { stat: [V('q', 'BOOL')] }))[0], /"S9" gibt es nicht/);
  assert.match(errs(prog1('#q = 1;', { stat: [V('q', 'BOOL')] }))[0], /mit „:=“/);
  assert.match(errs(prog1('IF #q THEN #q := FALSE;', { stat: [V('q', 'BOOL')] }))[0], /END_IF erwartet/);
  // Eingang beschreiben
  assert.match(errs(prog1('"S1" := TRUE;', { io: [{ id: 'i', kind: 'in', name: 'S1', type: 'BOOL' }] }))[0], /Eingang/);
});

test('SCL: IF/ELSIF/ELSE, CASE mit Bereichen, FOR, WHILE, REPEAT, EXIT', () => {
  const st = prog1([
    'CASE #sel OF', '  1: #r := 10;', '  2..4, 7: #r := 20;', 'ELSE', '  #r := 99;', 'END_CASE;',
    '#sum := 0;', 'FOR #i := 1 TO 10 BY 1 DO', '  IF #i = 5 THEN CONTINUE; END_IF;', '  #sum := #sum + #i;', 'END_FOR;',
    '#w := 0;', 'WHILE #w < 100 DO #w := #w + 30; IF #w > 50 THEN EXIT; END_IF; END_WHILE;',
    '#k := 0;', 'REPEAT #k := #k + 1; UNTIL #k >= 3 END_REPEAT;',
    'IF #sum > 100 THEN #t := 1; ELSIF #sum > 40 THEN #t := 2; ELSE #t := 3; END_IF;',
  ].join('\n'), { input: [V('sel', 'INT', '3')], stat: [V('r', 'INT'), V('sum', 'INT'), V('i', 'INT'), V('w', 'INT'), V('k', 'INT'), V('t', 'INT')] });
  const db = run(st).dbs.DB1;
  assert.equal(db.r, 20);
  assert.equal(db.sum, 50);
  assert.equal(db.w, 60);
  assert.equal(db.k, 3);
  assert.equal(db.t, 2);
});

test('Endlosschleife wird abgefangen', () => {
  const st = prog1('WHILE TRUE DO #i := #i + 1; END_WHILE;', { stat: [V('i', 'DINT')] });
  const prog = plcCompile(st);
  const rt = plcInit(st);
  plcCycle(st, rt, prog, {}, 50);
  assert.match(rt.error, /zu lange/);
});

test('Multiinstanzen: TON, TOF, TP, CTU, CTD, CTUD, R_TRIG, RS, SR', () => {
  const st = prog1([
    '#ton(IN := #x, PT := T#200ms);', '#tof(IN := #x, PT := T#200ms);', '#tp(IN := #x, PT := T#100ms);',
    '#ctu(CU := #x, R := FALSE, PV := 2);', '#ctd(CD := #x, LD := #ld, PV := 2);', '#ctud(CU := #x, CD := FALSE, R := FALSE, LD := FALSE, PV := 1);',
    '#rt(CLK := #x);', 'IF #rt.Q THEN #edges := #edges + 1; END_IF;',
    '#rs(S := #x, R1 := #x);', '#sr(S1 := #x, R := #x);',
  ].join('\n'), {
    input: [V('x', 'BOOL'), V('ld', 'BOOL')],
    stat: [V('ton', 'TON'), V('tof', 'TOF'), V('tp', 'TP'), V('ctu', 'CTU'), V('ctd', 'CTD'), V('ctud', 'CTUD'), V('rt', 'R_TRIG'), V('rs', 'RS'), V('sr', 'SR'), V('edges', 'INT')],
  });
  const prog = plcCompile(st);
  assert.deepEqual(prog.errors, []);
  const rt = plcInit(st);
  const db = rt.dbs.DB1;
  const cyc = (n = 1) => { for (let i = 0; i < n; i++) plcCycle(st, rt, prog, {}, 50); };
  db.ld = true; cyc(); db.ld = false;
  assert.equal(db.ctd.CV, 2);
  db.x = true; cyc(2);
  assert.equal(db.ton.Q, false);
  assert.equal(db.tof.Q, true);
  assert.equal(db.tp.Q, true);
  assert.equal(db.rs.Q1, false); // Rücksetzen dominant (R1)
  assert.equal(db.sr.Q1, true); // Setzen dominant (S1)
  cyc(3); // 250 ms an
  assert.equal(db.ton.Q, true);
  assert.equal(db.tp.Q, false);
  db.x = false; cyc(2);
  assert.equal(db.ton.Q, false);
  assert.equal(db.tof.Q, true);
  cyc(4);
  assert.equal(db.tof.Q, false);
  db.x = true; cyc(); db.x = false; cyc();
  assert.equal(db.ctu.CV, 2);
  assert.equal(db.ctu.Q, true);
  assert.equal(db.ctd.CV, 0);
  assert.equal(db.ctd.Q, true);
  assert.equal(db.ctud.QU, true);
  assert.equal(db.edges, 2);
});

test('Zeitglieder nur als Multiinstanz im FB (Static)', () => {
  const st = prog1('', { temp: [V('t1', 'TON')] });
  assert.match(errs(st)[0], /nur im FB unter Static/);
});

test('FC mit Rückgabewert, Output und InOut', () => {
  const fc = { id: 'fc', type: 'FC', name: 'FC_Rechnen', no: 1, ret: 'REAL', vars: { input: [V('a', 'INT'), V('b', 'INT')], output: [V('summe', 'INT')], inout: [V('zaehler', 'INT')], temp: [], const: [] },
    nets: [{ id: 'c1', lang: 'SCL', code: '#summe := #a + #b;\n#zaehler := #zaehler + 1;\n#FC_Rechnen := INT_TO_REAL(#a) / INT_TO_REAL(#b);' }] };
  const st = prog1('#q := "FC_Rechnen"(a := 3, b := 4, summe => #s, zaehler := #z);', { stat: [V('q', 'REAL'), V('s', 'INT'), V('z', 'INT')], fcs: [fc] });
  const rt = run(st, 3);
  assert.equal(rt.dbs.DB1.s, 7);
  assert.equal(rt.dbs.DB1.z, 3);
  assert.equal(rt.dbs.DB1.q, 0.75);
});

test('FUP → SCL: UND/ODER/Negation, Zuweisung S/R, Vergleicher, Flanke P_TRIG, Zeitglied mit ET', () => {
  const st = prog1('', { input: [V('a', 'BOOL'), V('b', 'BOOL'), V('n', 'INT')], output: [V('q', 'BOOL'), V('s', 'BOOL'), V('c', 'BOOL'), V('p', 'BOOL')], stat: [V('m', 'BOOL'), V('ton', 'TON'), V('et', 'TIME'), V('cnt', 'INT')] });
  const fb = st.blocks[1];
  fb.nets = [{ id: 'f', lang: 'FUP', rungs: [
    { id: 'r1', src: { box: { op: 'AND', ins: [{ var: '#a' }, { box: { op: 'OR', ins: [{ var: '#b', neg: true }, { var: '#a' }] } }] } }, coils: [{ op: '=', var: '#q' }, { op: 'S', var: '#s' }] },
    { id: 'r2', src: { box: { op: 'CMP', cmp: '>=', ins: [{ var: '#n' }, { var: '5' }] } }, coils: [{ op: '=', var: '#c' }] },
    { id: 'r3', src: { box: { op: 'P_TRIG', mem: '#m', ins: [{ var: '#a' }] } }, coils: [{ op: '=', var: '#p' }] },
    { id: 'r4', src: { box: { op: 'TON', inst: '#ton', ins: [{ var: '#a' }, { var: 'T#1s' }], outs: { ET: '#et' } } }, coils: [] },
    { id: 'r5', src: { var: '#p' }, coils: [{ op: '=', var: '' }] },
  ] }];
  assert.match(fupToScl(st, fb.nets[0]).code, /#__n1 := \(#a AND \(NOT #b OR #a\)\);\n#q := #__n1;/);
  assert.deepEqual(errs(st), ['FB1, NW 1, Zuweisung 5: Zuweisung ohne Operand']);
  fb.nets[0].rungs.pop();
  const prog = plcCompile(st);
  const rt = plcInit(st);
  const db = rt.dbs.DB1;
  db.a = true; db.n = 7;
  plcCycle(st, rt, prog, {}, 100);
  assert.equal(db.q, true);
  assert.equal(db.s, true);
  assert.equal(db.c, true);
  assert.equal(db.p, true);
  plcCycle(st, rt, prog, {}, 100);
  assert.equal(db.p, false); // nur ein Zyklus
  assert.equal(db.et, 100);
  // Leerer Eingang
  fb.nets[0].rungs[0].src.box.ins[0] = null;
  assert.match(errs(st)[0], /Zuweisung 1: .*leer/);
  // SVG
  assert.match(fupSvg(st, fb.nets[0], { edit: true }), /data-box="r2:"/);
});

test('Grundeinstellung mit Anlage: Teile werden geschoben, nach 3 Teilen Stopp', () => {
  const st = labDefault('spspro');
  assert.ok(st.plant?.items?.length);
  const prog = plcCompile(st);
  assert.deepEqual(prog.errors, []);
  const rt = plcInit(st);
  const world = plantInit(st.plant);
  let pressed = 0;
  for (let i = 0; i < 1200; i++) {
    const inp = { ...plantInputs(st.plant, world), S1: i > 5 && i < 9 ? 1 : 0 };
    plcCycle(st, rt, prog, inp, 50);
    plantStep(st.plant, world, rt.tags, 0.05);
    if (rt.tags.Y1) pressed++;
  }
  assert.equal(rt.error, null);
  assert.ok(pressed > 0);
  assert.equal(rt.dbs.HMI.iAnzahl, 3);
  assert.equal(rt.dbs.FB_Zylinder_DB.xLauf, false);
  assert.equal(rt.tags.H1, false);
  const tree = plcCallTree(st, prog);
  assert.equal(tree.roots[0].children[0].label, 'FB_Zylinder');
  assert.deepEqual(tree.roots[0].children[0].children.map((c) => c.inst).sort(), ['#ctuTeile', '#tonWarte']);
});

test('Labor-Anbindung: Name, Grundeinstellung, Bild, Prüfung', () => {
  assert.ok(LAB_NAMES.includes('spspro'));
  const svg = labSvg({ lab: 'spspro' });
  assert.match(svg, /Bausteinstruktur/);
  assert.deepEqual(labValidate({ type: 'lab', lab: 'spspro', preset: labDefault('spspro') }), []);
  assert.match(plcOverviewSvg(plcDefault()), /FB_Zylinder_DB/);
  const st = plcDefault();
  const b = plcNewBlock(st, 'FC');
  assert.equal(b.name, 'FC_1');
  assert.equal(b.ret, 'VOID');
  void plantExample;
  void plcParse;
});

test('Beobachten: Werte je SCL-Zeile, Haltepunkt, FUP-Werte über Hilfsvariablen', () => {
  const st = prog1('#a := #a + 1;\nIF #a > 2 THEN\n  #q := TRUE;\nELSE\n  #q := FALSE;\nEND_IF;', { stat: [V('a', 'INT'), V('q', 'BOOL')] });
  const prog = plcCompile(st);
  const rt = plcInit(st);
  rt.watch = 'fb1';
  plcCycle(st, rt, prog, {}, 50);
  const tr = rt.trace.f1;
  assert.deepEqual(tr[1]['#a'], [1, 'INT']);
  assert.ok(!tr[3] && tr[5]); // ELSE-Zweig lief
  assert.deepEqual(tr[5]['#q'], [false, 'BOOL']);
  // Haltepunkt in Zeile 3: echtes Anhalten mitten im Zyklus
  rt.breaks = new Set(['fb1|f1|3']);
  plcCycle(st, rt, prog, {}, 50); // a = 2 → ELSE, kein Halt
  assert.ok(!rt.paused);
  plcCycle(st, rt, prog, {}, 50); // a = 3 → hält vor Zeile 3
  assert.equal(rt.paused.line, 3);
  assert.equal(rt.dbs.DB1.q, false); // Zeile 3 noch nicht ausgeführt
  assert.deepEqual(rt.traces.fb1.f1[1]['#a'], [3, 'INT']);
  plcCycle(st, rt, prog, {}, 50); // läuft nicht weiter, solange angehalten
  assert.equal(rt.cycle, 3);
  assert.equal(plcResume(st, rt, 'step'), true); // Einzelschritt: Zeile 3 ist die letzte Anweisung → Zyklus fertig
  assert.equal(rt.dbs.DB1.q, true);
  rt.breaks = new Set();
  while (rt.gen) plcResume(st, rt, 'cont');
  assert.ok(!rt.paused);
  // Einzelschritt von Anfang an: hält vor jeder Anweisung (Main, dann FB1)
  rt.stepMode = 'into';
  plcCycle(st, rt, prog, {}, 50);
  assert.equal(rt.paused.key, 'main');
  plcResume(st, rt, 'step');
  assert.deepEqual([rt.paused.key, rt.paused.line], ['fb1', 1]);
  plcResume(st, rt, 'step');
  assert.deepEqual([rt.paused.key, rt.paused.line], ['fb1', 2]);
  plcResume(st, rt, 'cont');
  assert.ok(!rt.gen && rt.dbs.DB1.a === 4);
  // FUP: Pfad → Hilfsvariable, Wert im Speicher des letzten Aufrufs
  const fb = st.blocks[1];
  fb.nets = [{ id: 'g', lang: 'FUP', rungs: [{ id: 'r', src: { box: { op: 'AND', ins: [{ var: '#x' }, { var: '#y', neg: true }] } }, coils: [{ op: '=', var: '#q' }] }] }];
  fb.vars.input = [V('x', 'BOOL'), V('y', 'BOOL')];
  const p2 = plcCompile(st);
  assert.deepEqual(p2.errors, []);
  const map = p2.blocks.get('fb1').maps.g;
  assert.deepEqual(Object.keys(map).sort(), ['r:', 'r:0', 'r:1']);
  const rt2 = plcInit(st);
  rt2.dbs.DB1.x = true;
  plcCycle(st, rt2, p2, {}, 50);
  const mem = rt2.snap.fb1;
  assert.equal(mem[map['r:0']], true);
  assert.equal(mem[map['r:1']], false); // Wert vor der Negation
  assert.equal(mem[map['r:']], true);
  assert.match(fupSvg(st, fb.nets[0]), /data-wire="r:1"/);
  // Konstante am Zähler (PV := 3) bleibt Ganzzahl
  fb.nets = [{ id: 'h', lang: 'FUP', rungs: [{ id: 'r', src: { box: { op: 'CTU', inst: '#c', ins: [{ var: '#x' }, { var: '#y' }, { var: '3' }] } }, coils: [] }] }];
  fb.vars.static.push(V('c', 'CTU'));
  assert.deepEqual(errs(st), []);
});

test('HMI-Bild: Zeichnen, Übernahme der ersten Fassung', () => {
  const st = plcDefault();
  assert.ok(st.hmi.items.length >= 4);
  const svg = hmiSvg(st.hmi, { vals: { xBetrieb: true, iAnzahl: 2 }, types: { iAnzahl: 'INT' }, running: true });
  assert.match(svg, /data-hvar="xStart"/);
  assert.match(svg, />2<\/text>/);
  const old = { vars: { static: [{ name: 'xS', type: 'BOOL', hmi: 'button', comment: 'Start' }, { name: 'iN', type: 'INT', hmi: 'display' }] } };
  assert.deepEqual(hmiFromDb(old).items.map((i) => [i.type, i.var]), [['button', 'xS'], ['display', 'iN']]);
});

test('ARRAY und PLC-Datentyp (STRUCT): deklarieren, Index, Schleife, Grenzen, Kopie', () => {
  const st = prog1([
    'FOR #i := 1 TO 5 DO', '  #werte[#i] := #i * #i;', 'END_FOR;',
    '#summe := 0;', 'FOR #i := 1 TO 5 DO #summe := #summe + #werte[#i]; END_FOR;',
    '#motor.xEin := #summe > 50;', '#motor.rSoll := INT_TO_REAL(#summe) / 2.0;',
    '#liste[2].iNr := 7;', '#kopie := #motor;', '#kopie.iNr := 1;',
  ].join('\n'), { stat: [V('werte', 'ARRAY[1..5] OF INT'), V('i', 'INT'), V('summe', 'INT'), V('motor', 'UDT_Motor'), V('kopie', 'UDT_Motor'), V('liste', 'ARRAY[0..3] OF UDT_Motor')],
  fcs: [{ id: 'u1', type: 'UDT', name: 'UDT_Motor', no: 1, vars: { fields: [V('xEin', 'BOOL'), V('rSoll', 'REAL'), V('iNr', 'INT', '0')] } }] });
  const db = run(st).dbs.DB1;
  assert.deepEqual(db.werte, [1, 4, 9, 16, 25]);
  assert.equal(db.summe, 55);
  assert.deepEqual(db.motor, { xEin: true, rSoll: 27.5, iNr: 0 });
  assert.equal(db.kopie.iNr, 1);
  assert.equal(db.liste[2].iNr, 7);
  assert.match(errs(prog1('#werte[6] := 1;', { stat: [V('werte', 'ARRAY[1..5] OF INT')] }))[0], /außerhalb \[1\.\.5\]/);
  assert.match(errs(prog1('#x := #werte;', { stat: [V('werte', 'ARRAY[1..5] OF INT'), V('x', 'INT')] }))[0], /passt nicht/);
  // Laufzeit: Index außerhalb
  const st2 = prog1('#i := #i + 3;\n#werte[#i] := 1;', { stat: [V('werte', 'ARRAY[1..5] OF INT'), V('i', 'INT')] });
  const p2 = plcCompile(st2);
  const rt2 = plcInit(st2);
  plcCycle(st2, rt2, p2, {}, 50);
  plcCycle(st2, rt2, p2, {}, 50);
  assert.match(rt2.error, /Index 6 liegt außerhalb/);
});
