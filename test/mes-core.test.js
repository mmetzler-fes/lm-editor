import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plcCompile, plcInit, plcCycle, plcErrorText } from '../src/labs/plc-core.js';
import { mesInit, mesStep, mesAnswer, mesProblem, mesEnsureBlocks, mesValidate, mesDefault } from '../src/labs/mes-core.js';

const V = (name, type, init = '') => ({ id: name, name, type, init });
const row = (id, carrier, step, res, ...par) => ({ id, carrier, step, res, par });
const errs = (st) => plcCompile(st).errors.map((e) => plcErrorText(st, e));
function one(code, vars, extra = {}) {
  return { io: [], consts: [], ...extra, blocks: [
    { id: 'ob', type: 'OB', name: 'Main', no: 1, vars: {}, nets: [{ id: 'n', lang: 'SCL', code }] },
    { id: 'd', type: 'DB', name: 'D', no: 1, vars: { static: vars } }, ...(extra.blocks || [])] };
}
function run(st, n = 1) {
  assert.deepEqual(errs(st), []);
  const prog = plcCompile(st);
  const rt = plcInit(st);
  for (let i = 0; i < n; i++) plcCycle(st, rt, prog, {}, 50);
  assert.equal(rt.error, null);
  return rt;
}

test('UINT und UDINT: Wertebereich, Überlauf, Umwandlung', () => {
  const rt = run(one('"D".u := 65535; "D".u := "D".u + 1; "D".v := INT_TO_UINT(-1); "D".w := UDINT#4000000000; "D".w := "D".w + "D".v; "D".i := UINT_TO_INT("D".v); "D".x := "D".w > 0; "D".di := "D".v;',
    [V('u', 'UINT'), V('v', 'UINT'), V('w', 'UDINT'), V('i', 'INT'), V('x', 'BOOL'), V('di', 'DINT')]));
  assert.deepEqual({ ...rt.dbs.D }, { u: 0, v: 65535, w: 4000065535, i: -1, x: true, di: 65535 });
  assert.match(errs(one('"D".u := "D".i;', [V('u', 'UINT'), V('i', 'INT')]))[0], /INT passt nicht in UINT – mit INT_TO_UINT/);
});

test('Anwenderkonstanten: im Ausdruck, im CASE, als Schreibziel verboten, Namen eindeutig', () => {
  const consts = [{ id: 'c1', name: 'CMD_GET_OP', type: 'INT', value: '10' }, { id: 'c2', name: 'tWarte', type: 'TIME', value: 'T#2s' }];
  const rt = run(one('"D".i := "CMD_GET_OP" + 1; CASE "D".k OF "CMD_GET_OP": "D".x := TRUE; END_CASE; "D".t := "tWarte";',
    [V('i', 'INT'), V('k', 'INT', '10'), V('x', 'BOOL'), V('t', 'TIME')], { consts }));
  assert.deepEqual({ ...rt.dbs.D }, { i: 11, k: 10, x: true, t: 2000 });
  assert.match(errs(one('"CMD_GET_OP" := 1;', [V('i', 'INT')], { consts }))[0], /ist eine Konstante/);
  assert.match(errs(one(';', [V('i', 'INT')], { consts: [...consts, { name: 'cmd_get_op', type: 'INT', value: '1' }] }))[0], /doppelt/);
  assert.match(errs(one(';', [V('i', 'INT')], { consts: [{ name: 'D', type: 'INT', value: '1' }] }))[0], /Baustein und Konstante/);
});

test('Datenbaustein vom PLC-Datentyp: ganz als InOut übergeben, ganz zuweisen', () => {
  const st = one('"fc"(p := "T1"); "T2" := "T1";', [V('x', 'BOOL')], { blocks: [
    { id: 'u', type: 'UDT', name: 'TDaten', no: 1, vars: { fields: [V('a', 'INT', '4'), V('b', 'BOOL')] } },
    { id: 't1', type: 'DB', name: 'T1', no: 2, of: 'TDaten', vars: {} }, { id: 't2', type: 'DB', name: 'T2', no: 3, of: 'TDaten', vars: {} },
    { id: 'f', type: 'FC', name: 'fc', no: 1, ret: 'VOID', vars: { inout: [V('p', 'TDaten')] }, nets: [{ id: 'n', lang: 'SCL', code: '#p.a := #p.a + 1; #p.b := TRUE;' }] }] });
  const rt = run(st, 2);
  assert.deepEqual(rt.dbs.T1, { a: 6, b: true });
  assert.deepEqual(rt.dbs.T2, { a: 6, b: true });
});

test('MES: nächster Schritt je Träger, Station, Reihenfolge, Protokoll', () => {
  const mes = { rows: [row('b', 7, 2, 2, 5), row('a', 7, 1, 1, 3, 2), row('c', 8, 1, 2)] };
  const m = mesInit();
  const ask = (service, carrier, res) => mesAnswer(mes, m, { service, carrier, res });
  assert.deepEqual(ask('GET_OP', 7, 1), { oNo: 2, oPos: 1, opNo: 1, par: [3, 2, 0, 0] });
  assert.equal(ask('GET_OP', 7, 2).opNo, 0, 'Schritt 2 erst nach Schritt 1');
  ask('OP_START', 7, 1);
  assert.equal(m.status.a, 'active');
  ask('OP_END', 7, 1);
  assert.equal(m.status.a, 'done');
  assert.equal(ask('GET_OP', 7, 1).oNo, 0);
  assert.deepEqual(ask('GET_OP', 7, 2).par, [5, 0, 0, 0]);
  assert.equal(ask('GET_OP', 99, 1).oNo, 0);
  ask('OP_END', 99, 1);
  assert.equal(m.log.at(-1).level, 'warn');
});

test('MES: Handshake über "dbMesUA".Query', () => {
  const st = { io: [], blocks: [], mes: { ...mesDefault(), rows: [row('a', 7, 1, 1, 3, 2)] } };
  mesEnsureBlocks(st);
  mesEnsureBlocks(st);
  assert.equal(st.blocks.length, 3, 'nur einmal anlegen');
  st.blocks.unshift({ id: 'ob', type: 'OB', name: 'Main', no: 1, vars: {}, nets: [{ id: 'n', lang: 'SCL', code: ';' }] });
  const rt = run(st);
  assert.equal(mesProblem(st, rt), '');
  const q = rt.dbs.dbMesUA.Query;
  const m = mesInit();
  Object.assign(q, { uiMClass: 100, uiMNo: 3, uiResourceId: 1, uiCarrierId: 7, xStart: true });
  mesStep(st, m, rt, 50);
  assert.equal(q.xQryBusy, true);
  for (let i = 0; i < 40; i++) mesStep(st, m, rt, 50);
  assert.equal(q.xQryBusy, true, 'wartet, bis die SPS xStart zurücknimmt');
  q.xStart = false;
  mesStep(st, m, rt, 50);
  assert.deepEqual([q.xQryBusy, q.udiONo, q.uiOPos, q.uiOpNo, ...q.adiPar.slice(0, 3)], [false, 1, 1, 1, 3, 2, 0]);
  assert.match(mesProblem({ mes: {}, blocks: [] }, null), /dbMesUA/);
});

test('MES: Vorgabe prüfen', () => {
  assert.deepEqual(mesValidate({ ...mesDefault(), rows: [row('a', 1, 1, 1)] }), []);
  assert.equal(mesValidate([]).length, 1);
  assert.equal(mesValidate({ rows: [row('a', 1, 1, 1), row('a', 2, 1, 1)] }).length, 1);
});

// ---------- Beispiel: CPM-Bohrstation mit MES ----------
import { cpmDrillingMes } from '../src/labs/pro-example-cpm.js';
import { labValidate, labMerge, spsInputSignal } from '../src/labs/lab-core.js';
import { plantInit, plantStep, plantInputs, plantInputNames, plantAnalogNames, plantSetInternal, plantSpawn } from '../src/labs/plant-core.js';

/** Station im Lauf: SPS, MES und Anlage wie im Labor. */
function station() {
  const st = cpmDrillingMes();
  assert.deepEqual(errs(st), []);
  const prog = plcCompile(st);
  const rt = plcInit(st);
  const w = Object.assign(plantInit(st.plant), { dial: {} }); // Zahlensteller bedient sonst plant-ui.js
  const m = mesInit();
  const press = Object.fromEntries(st.io.filter((x) => x.start).map((x) => [x.name, true]));
  const hmi = {};
  const byPlant = plantInputNames(st.plant);
  const analog = plantAnalogNames(st.plant);
  const s = {
    st, rt, m, press, hmi, w,
    sec(t, until = () => false) {
      for (let i = 0; i < t * 20 && !until(); i++) {
        const from = plantInputs(st.plant, w);
        const inp = Object.fromEntries(st.io.filter((x) => x.kind === 'in').map(({ name: n, ...x }) => [n, analog.has(n) ? Number(from[n]) || 0 : spsInputSignal(x, byPlant.has(n) ? !!from[n] : !!press[n])]));
        Object.assign(rt.dbs.dbHMI, hmi);
        plcCycle(st, rt, prog, inp, 50);
        assert.equal(rt.error, null);
        mesStep(st, m, rt, 50);
        plantStep(st.plant, w, rt.tags, 0.05);
      }
    },
    tap(n) { press[n] = true; s.sec(0.2); press[n] = false; s.sec(0.2); },
    auto(v) { plantSetInternal(w, 'man_auto', v); s.sec(0.3); },
    carrier(n) {
      w.dial[st.plant.items.find((i) => i.type === 'dial').id] = n;
      plantSpawn(st.plant, w, st.plant.items.find((i) => i.type === 'creator').id, rt.tags);
      const from = m.log.length;
      s.sec(60, () => m.log.length > from && rt.dbs.dbProcessControl.iStep === 11);
      return m.log.slice(from).map((l) => l.service);
    },
  };
  return s;
}

test('Bohrstation mit MES: bohrt nach Auftrag, lässt fertige und fremde Träger durch', () => {
  const s = station();
  s.sec(0.3);
  s.auto(true);
  assert.equal(s.rt.dbs.dbOpMode.iState, 40, 'Automatik vorgewählt');
  s.tap('xSF1');
  assert.equal(s.rt.dbs.dbVar.xAuto, true);
  const all = ['GET_OP', 'OP_START', 'OP_END'];
  for (const n of [1, 2, 3]) assert.deepEqual(s.carrier(n), all, `Träger ${n}`);
  assert.deepEqual(s.m.status, { m1: 'done', m2: 'done', m3: 'done' });
  assert.deepEqual(s.carrier(4), ['GET_OP'], 'erst ist die andere Station dran');
  assert.deepEqual(s.carrier(1), ['GET_OP'], 'schon fertig');
  assert.deepEqual(s.carrier(9), ['GET_OP'], 'kein Auftrag');
});

test('Bohrstation: Einrichten, Grundstellungsfahrt, Not-Halt', () => {
  const s = station();
  const pos = () => [s.w.cyl.achse1, s.w.cyl.achse2].map((v) => Math.round(v * 100) / 100);
  s.sec(0.3);
  s.auto(true);
  s.auto(false);
  s.tap('xSF1');
  assert.equal(s.rt.dbs.dbVar.xMan, true);
  Object.assign(s.hmi, { iAppPV_Actuator: 2, xAppActuatorToWorkPos: true });
  s.sec(3);
  assert.deepEqual(pos(), [0, 0], 'X-Achse links');
  s.hmi.iAppPV_Actuator = 1;
  s.sec(1);
  assert.ok(pos()[1] > 1, 'Z-Achse fährt ab');
  s.hmi.xAppActuatorToWorkPos = false;
  s.auto(true);
  assert.equal(s.rt.dbs.dbOpMode.iState, 50, 'Grundstellungsfahrt nötig');
  s.tap('xSF4');
  s.sec(8);
  assert.deepEqual(pos(), [4.7, 0]);
  assert.equal(s.rt.dbs.dbOpMode.iState, 40);
  s.tap('xSF1');
  s.w.dial[s.st.plant.items.find((i) => i.type === 'dial').id] = 3;
  plantSpawn(s.st.plant, s.w, s.st.plant.items.find((i) => i.type === 'creator').id, s.rt.tags);
  s.sec(60, () => pos()[1] > 1);
  s.press.xSF5 = false;
  s.sec(0.5);
  const at = pos();
  s.sec(5);
  assert.deepEqual(pos(), at, 'Not-Halt: Achse steht');
  s.press.xSF5 = true;
  s.sec(1);
  assert.deepEqual(pos(), at, 'erst Start gibt frei');
  s.tap('xSF1');
  s.sec(60, () => s.m.status.m3 === 'done');
  assert.equal(s.m.status.m3, 'done');
});

test('Vorgabe: Beispiel gültig, feste Auftragstabelle und feste Konstanten gelten', () => {
  const st = cpmDrillingMes();
  assert.deepEqual(labValidate({ type: 'lab', lab: 'spspro', preset: st }), []);
  st.mes.locked = true;
  st.consts[0].locked = true;
  const mine = JSON.parse(JSON.stringify(st));
  mine.mes.rows = [];
  mine.consts = [];
  const out = labMerge('spspro', st, mine);
  assert.equal(out.mes.rows.length, 5);
  assert.deepEqual(out.consts.map((c) => c.name), ['CMD_IDLE']);
});
