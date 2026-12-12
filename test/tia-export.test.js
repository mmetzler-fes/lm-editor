import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from '../src/vendor/fflate/fflate.js';
import { spsDefault, spsInit, spsCycle, spsFlat, spsChains } from '../src/labs/lab-core.js';
import { plcCompile, plcInit, plcCycle } from '../src/labs/plc-core.js';
import { sclLines, tiaScl, tiaTagXlsx } from '../src/labs/tia-export.js';

// Die erzeugte SCL im Interpreter von SPS-Labor Pro ausführen (FB mit Static/Temp, ein SCL-Netzwerk, OB1 ruft ihn).
function asPro(st, prefix = '') {
  const { statics, temps, code } = sclLines(st, { prefix });
  const T = { Bool: 'BOOL', Int: 'INT', TON: 'TON' };
  const io = (st.io || []).filter((x) => x.addr && x.kind !== 'tim' && !String(x.name).includes('.'))
    .map((x) => ({ ...x, name: `${prefix}${x.name}`, type: 'BOOL' }));
  const dbVars = (st.io || []).filter((x) => String(x.name).includes('.'));
  const dbs = [...new Set(dbVars.map((x) => x.name.split('.')[0]))].map((db, i) => ({
    id: `d${i}`, type: 'DB', name: db, no: 10 + i, vars: { static: dbVars.filter((x) => x.name.startsWith(`${db}.`)).map((x, j) => ({ id: `v${j}`, name: x.name.split('.')[1], type: 'BOOL', init: 'FALSE' })) },
  }));
  return {
    v: 1, io,
    blocks: [
      { id: 'ob', type: 'OB', name: 'Main', no: 1, vars: { temp: [], const: [] }, nets: [{ id: 'n', lang: 'SCL', code: '"LM_Ablauf_DB"();' }] },
      { id: 'fb', type: 'FB', name: 'LM_Ablauf', no: 1, vars: {
        input: [], output: [], inout: [], const: [],
        static: statics.filter((s) => (s.sec || 'static') === 'static').map((s, i) => ({ id: `s${i}`, name: s.name, type: T[s.type], init: s.init ?? '' })),
        input: statics.filter((s) => s.sec === 'input').map((s, i) => ({ id: `p${i}`, name: s.name, type: T[s.type], init: s.init ?? '' })),
        output: statics.filter((s) => s.sec === 'output').map((s, i) => ({ id: `q${i}`, name: s.name, type: T[s.type], init: s.init ?? '' })),
        temp: temps.map((t, i) => ({ id: `t${i}`, name: t, type: 'BOOL', init: '' })),
      }, nets: [{ id: 'n', lang: 'SCL', code: code.join('\n') }] },
      { id: 'db', type: 'DB', name: 'LM_Ablauf_DB', no: 1, of: 'LM_Ablauf', vars: {} },
      ...dbs,
    ],
  };
}

/** Beide laufen lassen und je Zyklus Ausgänge/Merker und aktive Schritte vergleichen. */
function compare(st, script, { prefix = '' } = {}) {
  const pro = asPro(st, prefix);
  const prog = plcCompile(pro);
  assert.ok(prog.ok, JSON.stringify(prog.errors?.slice(0, 3)));
  const prt = plcInit(pro);
  const srt = spsInit(st);
  const outs = (st.io || []).filter((x) => x.kind === 'out' || (x.kind === 'mem' && x.addr));
  const chains = spsChains(st);
  const stepVars = sclLines(st).statics.filter((s) => /^Schritt /.test(s.comment));
  const flat = chains.flatMap((c) => spsFlat({ ...st, steps: c.steps, chains: undefined }));
  let cyc = 0;
  for (const [inputs, n] of script) {
    for (let i = 0; i < n; i++) {
      cyc++;
      spsCycle(st, srt, inputs, 50);
      plcCycle(pro, prt, prog, Object.fromEntries(Object.entries(inputs).map(([k, v]) => [`${prefix}${k}`, v])), 50);
      assert.equal(prt.error, null, `Zyklus ${cyc}: ${prt.error}`);
      for (const x of outs) assert.equal(prt.tags[`${prefix}${x.name}`] ? 1 : 0, srt.vars[x.name] ? 1 : 0, `Zyklus ${cyc}: ${x.name}`);
      const inst = prt.dbs.LM_Ablauf_DB;
      const activePro = flat.filter((s, k) => inst[stepVars[k].name]).map((s) => s.id).sort();
      assert.deepEqual(activePro, [...srt.active].sort(), `Zyklus ${cyc}: aktive Schritte`);
    }
  }
}

test('TIA-Export: Standardkette läuft im SCL-Interpreter wie in der Simulation (N, L, D, Zeitglied)', () => {
  const st = spsDefault();
  compare(st, [[{ S1: 0, B1: 0, B0: 1 }, 3], [{ S1: 1, B1: 0, B0: 1 }, 2], [{ S1: 0, B1: 0, B0: 1 }, 3], [{ S1: 0, B1: 1, B0: 0 }, 90], [{ S1: 1, B1: 0, B0: 1 }, 5]]);
});

test('TIA-Export: Alternativ- und Parallelzweige, Sprung, S/R/P/DS/DR/SD/SL, INIT', () => {
  const st = {
    io: [
      { id: 'i1', kind: 'in', name: 'START', addr: '%I0.0' }, { id: 'i2', kind: 'in', name: 'LINKS', addr: '%I0.1' },
      { id: 'i3', kind: 'in', name: 'B1', addr: '%I0.2' }, { id: 'i4', kind: 'in', name: 'B2', addr: '%I0.3' },
      { id: 'i5', kind: 'in', name: 'xINIT', addr: '%I0.4' },
      { id: 'o1', kind: 'out', name: 'M_L', addr: '%Q0.0' }, { id: 'o2', kind: 'out', name: 'M_R', addr: '%Q0.1' },
      { id: 'o3', kind: 'out', name: 'H1', addr: '%Q0.2' }, { id: 'o4', kind: 'out', name: 'H2', addr: '%Q0.3' },
      { id: 'o5', kind: 'out', name: 'Y1', addr: '%Q0.4' }, { id: 'o6', kind: 'out', name: 'PULS', addr: '%Q0.5' },
      { id: 'o7', kind: 'out', name: 'SPEICHER', addr: '%Q0.6' }, { id: 'o8', kind: 'out', name: 'BLINK', addr: '%Q0.7' },
      { id: 'm1', kind: 'mem', name: 'xFertig', addr: '%M10.0' }, { id: 'm2', kind: 'mem', name: 'xIntern' },
    ],
    init: 'xINIT',
    back: true,
    steps: [
      { id: 's1', name: 'S_1', initial: true, trans: '', actions: [{ id: 'a0', q: 'R', var: 'SPEICHER' }] },
      { id: 'f1', type: 'alt', branches: [
        { id: 'b1', trans: 'START AND LINKS', steps: [{ id: 's2', name: 'S_2', trans: 'B1', actions: [{ id: 'a1', q: 'N', var: 'M_L' }, { id: 'a2', q: 'P', var: 'PULS' }, { id: 'a3', q: 'S', var: 'xIntern' }] }] },
        { id: 'b2', trans: 'START AND NOT LINKS', steps: [{ id: 's3', name: 'S_3', trans: 'B2 OR S_3.T >= T#1s', actions: [{ id: 'a4', q: 'N', var: 'M_R', cond: 'NOT B1' }, { id: 'a5', q: 'SD', time: 'T#300ms', var: 'SPEICHER' }] }] },
        { id: 'b3', trans: 'B2 AND B1', steps: [{ id: 's4', name: 'S_4', trans: 'START', actions: [] }], jump: 'S_1' },
      ] },
      { id: 'p1', type: 'par', trans: 'S_6.T > T#400ms', branches: [
        { id: 'c1', steps: [{ id: 's5', name: 'S_5', trans: '', actions: [{ id: 'a6', q: 'L', time: 'T#200ms', var: 'H1' }, { id: 'a7', q: 'SL', time: 'T#150ms', var: 'BLINK' }] }] },
        { id: 'c2', steps: [{ id: 's6', name: 'S_6', trans: '', actions: [{ id: 'a8', q: 'D', time: 'T#100ms', var: 'H2' }, { id: 'a9', q: 'DS', time: 'T#250ms', var: 'SPEICHER' }] }] },
      ] },
      { id: 's7', name: 'S_7', trans: 'NOT START', actions: [{ id: 'b0', q: 'N', var: 'Y1', cond: 'xIntern' }, { id: 'b1x', q: 'N', var: 'xFertig' }, { id: 'b2x', q: 'R', var: 'xIntern' }, { id: 'b3x', q: 'DR', time: 'T#200ms', var: 'SPEICHER' }] },
    ],
  };
  const z = { START: 0, LINKS: 0, B1: 0, B2: 0, xINIT: 0 };
  compare(st, [
    [z, 2], [{ ...z, START: 1, LINKS: 1 }, 2], [{ ...z, START: 1, LINKS: 1, B1: 1 }, 3], [{ ...z, START: 1 }, 20], [z, 4],
    [{ ...z, START: 1 }, 3], [{ ...z, START: 1, B1: 1 }, 30], [{ ...z, START: 1, B2: 1 }, 2], [z, 15],
    [{ ...z, B1: 1, B2: 1 }, 2], [{ ...z, START: 1 }, 2], [{ ...z, START: 1, LINKS: 1 }, 2], [{ ...z, xINIT: 1 }, 3], [z, 3],
  ]);
});

test('TIA-Export: mehrere Ketten mit Verweis auf Schritte der anderen Kette, Präfix', () => {
  const st = {
    io: [
      { id: 'i1', kind: 'in', name: 'START', addr: '%I1.0' }, { id: 'i2', kind: 'in', name: 'FERTIG', addr: '%I1.1' },
      { id: 'o1', kind: 'out', name: 'BAND', addr: '%Q1.0' }, { id: 'o2', kind: 'out', name: 'BOHRER', addr: '%Q1.1' },
      { id: 'm1', kind: 'mem', name: 'xACT_APP' }, { id: 'm2', kind: 'mem', name: 'xAPP_BUSY' },
    ],
    chain: 'Transport', chainId: 'KT', back: true,
    steps: [
      { id: 't1', name: 'S_1', initial: true, trans: 'START', actions: [] },
      { id: 't2', name: 'S_2', trans: 'xAPP_BUSY', actions: [{ id: 'a1', q: 'N', var: 'xACT_APP' }, { id: 'a2', q: 'N', var: 'BAND' }] },
      { id: 't3', name: 'S_3', trans: 'NOT xAPP_BUSY', actions: [] },
    ],
    chains: [{ id: 'KB', name: 'Bohren', back: true, steps: [
      { id: 'b1', name: 'S_1', initial: true, trans: 'xACT_APP AND Transport.S_2.X', actions: [] },
      { id: 'b2', name: 'S_2', trans: 'FERTIG', actions: [{ id: 'a3', q: 'N', var: 'BOHRER' }, { id: 'a4', q: 'N', var: 'xAPP_BUSY' }] },
    ] }],
  };
  compare(st, [[{ START: 0, FERTIG: 0 }, 2], [{ START: 1, FERTIG: 0 }, 1], [{ START: 0, FERTIG: 0 }, 3], [{ START: 0, FERTIG: 1 }, 3], [{ START: 1, FERTIG: 0 }, 4]], { prefix: 'LM_' });
  const { text, tags } = tiaScl(st, { prefix: 'LM_' });
  assert.match(text, /^﻿FUNCTION_BLOCK "LM_Ablauf"\r\n/);
  assert.match(text, /Transport_S_1 : Bool := true;/);
  assert.match(text, /"LM_BAND" :=/);
  assert.match(text, /ORGANIZATION_BLOCK "LM_Main"[\s\S]*"LM_Ablauf_DB"\(\);/);
  assert.deepEqual(tags.map((t) => [t.name, t.addr]), [['LM_START', '%I1.0'], ['LM_FERTIG', '%I1.1'], ['LM_BAND', '%Q1.0'], ['LM_BOHRER', '%Q1.1']]);
});

test('TIA-Export: deutsche Adressen, DB-Variable, Variablentabelle wie der Export von TIA V20', () => {
  const st = {
    io: [
      { id: 'i1', kind: 'in', name: 'xVN_BG1', addr: 'E 0.0', desc: 'X-Achse ist in linker Endlage' },
      { id: 'o1', kind: 'out', name: 'xVN_MB1', addr: '%A0.0', desc: 'X-Achse nach links' },
      { id: 'm1', kind: 'mem', name: 'dbVar.xAppEn', hmi: true },
    ],
    steps: [
      { id: 's1', name: 'S_1', initial: true, trans: 'dbVar.xAppEn AND xVN_BG1', actions: [] },
      { id: 's2', name: 'S_2', trans: 'NOT xVN_BG1', actions: [{ id: 'a', q: 'N', var: 'xVN_MB1' }, { id: 'b', q: 'R', var: 'dbVar.xAppEn' }] },
    ],
  };
  const { text, tags, problems } = tiaScl(st);
  assert.deepEqual(problems, []);
  assert.match(text, /"dbVar"\.xAppEn AND "xVN_BG1"/);
  assert.match(text, /IF #rs_dbVar_xAppEn THEN "dbVar"\.xAppEn := FALSE; END_IF;/);
  assert.deepEqual(tags.map((t) => [t.name, t.addr, t.type]), [['xVN_BG1', '%I0.0', 'Bool'], ['xVN_MB1', '%Q0.0', 'Bool']]);
  const z = unzipSync(tiaTagXlsx(tags, { table: 'LM_Variablen' }));
  const wb = strFromU8(z['xl/workbook.xml']);
  assert.match(wb, /name="PLC Tags"[\s\S]*name="Constants"[\s\S]*name="TagTable Properties"/);
  const sst = strFromU8(z['xl/sharedStrings.xml']);
  for (const s of ['Name', 'Path', 'Data Type', 'Logical Address', 'Comment', 'Hmi Visible', 'Hmi Accessible', 'Hmi Writeable', 'Typeobject ID', 'Version ID', 'xVN_BG1', 'LM_Variablen', '%I0.0', 'X-Achse ist in linker Endlage', 'True']) assert.ok(sst.includes(`>${s}<`), s);
  compare(st, [[{ xVN_BG1: 1 }, 3], [{ xVN_BG1: 0 }, 3]]);
});
