import test from 'node:test';
import assert from 'node:assert/strict';
import { hmiPlantPanels, hmiTakePanels, hmiVarsOf, hmiAddVars, hmiInternals, hmiFromIo } from '../src/labs/hmi-core.js';
import { hmiSvg, hmiPrintSvg, hmiPageItems, plcHmiDb, plcVars } from '../src/labs/plc-core.js';
import { labMerge, labSvg, labValidate } from '../src/labs/lab-core.js';
import { plantInit, plantStep } from '../src/labs/plant-core.js';

const ids = () => { let n = 0; return (p) => `${p}${n++}`; };
const plant = () => ({ v: 2, w: 40, h: 14, locked: true, internal: ['Jog_rechts', 'Jog_Stopper', 'c_right'],
  logic: [{ op: 'or', in: ['xQ1', 'Jog_rechts', '0', '0'], out: 'c_right' }],
  items: [
    { id: 'band', type: 'conveyor', x: 2, y: 10, w: 25, out: 'c_right' },
    { id: 'pult', type: 'object', deco: true, fixed: true, x: 20, y: 5, w: 10, h: 2.5 },
    { id: 'start', type: 'button', look: 'round', x: 21, y: 5.5, w: 1.3, h: 1.3, in: 'xSF1', label: 'Start', lamp: 'xPF1' },
    { id: 'panel', type: 'object', deco: true, fixed: true, look: 'panel', x: 34, y: 2, w: 5, h: 4 },
    { id: 't', type: 'object', deco: true, fixed: true, look: 'text', x: 34.5, y: 2.1, w: 4, h: 0.6, label: 'Testbetrieb' },
    { id: 'b2', type: 'button', look: 'win', x: 34.5, y: 4, w: 4, h: 0.7, in: 'Jog_Stopper', label: 'Jog_Stopper', contact: 'latch' },
    { id: 'b1', type: 'button', look: 'win', x: 34.5, y: 3, w: 4, h: 0.7, in: 'Jog_rechts', label: 'Jog_rechts', contact: 'NO' },
  ] });
const sps = () => ({ io: [{ id: 'm', kind: 'mem', name: 'xAPP_EN', desc: 'Applikation aktiv (HMI)', hmi: true }, { id: 'i', kind: 'in', name: 'xSF1' }], steps: [], plant: plant() });

test('HMI: Testbetrieb erkannt, Pult mit echten Eingängen nicht als Test', () => {
  assert.deepEqual(hmiPlantPanels(plant()).map((g) => [g.title, g.test, g.buttons.length]), [['Testbetrieb', true, 2], ['Bedienfeld', false, 1]]);
});

test('HMI: Bedienfeld auf den Reiter MAN verschieben, Anlage zuschneiden', () => {
  const st = sps();
  st.hmi = hmiFromIo(st.io, ids());
  assert.equal(st.hmi.items[0].label, 'Applikation aktiv');
  assert.equal(hmiTakePanels(st, ['panel'], { uid: ids() }), 2);
  assert.deepEqual(st.hmi.pages.map((p) => p.name), ['Main', 'MAN']);
  const man = hmiPageItems(st.hmi, st.hmi.pages[1].id);
  assert.deepEqual(man.filter((x) => x.type === 'button').map((x) => [x.var, x.label, !!x.latch]), [['Jog_rechts', 'rechts', false], ['Jog_Stopper', 'Stopper', true]]);
  assert.deepEqual(st.plant.items.map((x) => x.id), ['band', 'pult', 'start']);
  assert.ok(st.plant.w < 32);
  assert.ok(st.hmi.locked);
  assert.deepEqual(hmiPageItems(st.hmi, 'main').map((x) => x.var), ['xAPP_EN']);
  assert.ok(!hmiSvg(st.hmi).includes('Jog_rechts'));
  for (const landscape of [true, false]) assert.match(hmiPrintSvg(st.hmi, { landscape }), /xAPP_EN[\s\S]*Jog_rechts/);
  assert.match(labSvg({ lab: 'sps', preset: st }), /MAN/);
  assert.deepEqual(labValidate({ lab: 'sps', preset: st }), []);
});

test('HMI: Testtaster bewegt die Anlage über ihren Merker; vor dem Start gedrückt wirkt nach dem Start', () => {
  const st = sps();
  st.hmi = { w: 1, h: 1, items: [{ id: 'a', type: 'switch', var: 'Jog_rechts' }] };
  const im = hmiInternals(() => st);
  im.set('Jog_rechts', true, null);
  assert.ok(im.on('Jog_rechts', null));
  const world = im.apply(plantInit(st.plant));
  plantStep(st.plant, world, {}, 0.05);
  assert.equal(world.im.c_right, 1);
  im.set('Jog_rechts', false, world);
  plantStep(st.plant, world, {}, 0.05);
  assert.equal(world.im.c_right, 0);
});

test('HMI: Variablen gehen vom SPS-Labor ins Pro-Labor und zurück', () => {
  const st = sps();
  st.hmi = hmiFromIo(st.io, ids());
  const vars = hmiVarsOf(st);
  assert.deepEqual(vars.map((v) => v.name), ['xAPP_EN']);
  const pro = { io: [], blocks: [], hmi: st.hmi };
  hmiAddVars(pro, vars, { uid: ids() });
  assert.deepEqual(plcVars(plcHmiDb(pro), 'static').map((v) => [v.name, v.type]), [['xAPP_EN', 'BOOL']]);
  const back = { io: [], steps: [] };
  hmiAddVars(back, [...hmiVarsOf(pro), { name: 'iZahl', type: 'INT' }], { uid: ids(), insertMem: (x) => back.io.push(x) });
  assert.deepEqual(back.io.map((x) => [x.kind, x.name, x.hmi]), [['mem', 'xAPP_EN', true]]);
});

test('HMI im SPS-Labor: gilt aus der Vorgabe, auch bei gespeichertem Schülerstand', () => {
  const st = sps();
  const alt = JSON.parse(JSON.stringify(st));
  st.hmi = hmiFromIo(st.io, ids());
  assert.deepEqual(labMerge('sps', st, alt).hmi, st.hmi);
});
