import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plantInit, plantStep, plantInputs, plantExample, plantInputNames } from '../src/labs/plant-core.js';

const run = (plant, world, out, seconds, dt = 0.05) => { for (let t = 0; t < seconds - 1e-9; t += dt) plantStep(plant, world, out, dt); };

test('Anlage: Objekt fällt auf den Tisch und bleibt liegen', () => {
  const plant = { w: 20, h: 10, items: [
    { id: 't', type: 'object', x: 0, y: 8, w: 10, h: 1, fixed: true },
    { id: 'o', type: 'object', x: 2, y: 2, w: 1, h: 1 },
  ] };
  const w = plantInit(plant);
  run(plant, w, {}, 2);
  assert.equal(w.bodies.length, 1);
  assert.ok(Math.abs(w.bodies[0].y - 7) < 0.02, `y=${w.bodies[0].y}`);
  assert.ok(Math.abs(w.bodies[0].x - 2) < 1e-9);
});

test('Anlage: Band nimmt mit (vorwärts, rückwärts), aus = steht; Gestapeltes fährt mit', () => {
  const plant = { w: 30, h: 10, items: [
    { id: 'b', type: 'conveyor', x: 0, y: 8, w: 20, out: 'M1', rev: 'M2', speed: 2 },
    { id: 'o', type: 'object', x: 5, y: 7, w: 1, h: 1 },
    { id: 'o2', type: 'object', x: 5, y: 6, w: 1, h: 1 },
  ] };
  const w = plantInit(plant);
  run(plant, w, {}, 0.5);
  const x0 = w.bodies.map((b) => b.x);
  run(plant, w, { M1: 1 }, 1);
  w.bodies.forEach((b, i) => assert.ok(Math.abs(b.x - x0[i] - 2) < 0.1, `vorwärts: ${b.x}`));
  run(plant, w, {}, 1);
  const x1 = w.bodies.map((b) => b.x);
  run(plant, w, {}, 1);
  w.bodies.forEach((b, i) => assert.ok(Math.abs(b.x - x1[i]) < 1e-6, 'steht'));
  run(plant, w, { M2: 1 }, 1);
  w.bodies.forEach((b, i) => assert.ok(Math.abs(b.x - x1[i] + 2) < 0.1, `rückwärts: ${b.x}`));
});

test('Anlage: Objekt fährt am Bandende herunter in den Vernichter', () => {
  const plant = { w: 30, h: 14, items: [
    { id: 'b', type: 'conveyor', x: 0, y: 8, w: 10, out: 'M1', speed: 4 },
    { id: 'o', type: 'object', x: 7, y: 7, w: 1, h: 1 },
    { id: 'd', type: 'destroyer', x: 9, y: 10, w: 4, h: 3 },
  ] };
  const w = plantInit(plant);
  run(plant, w, { M1: 1 }, 3);
  assert.equal(w.bodies.length, 0);
});

test('Anlage: Zylinder schiebt, Endlagen; einfachwirkend fährt ohne Signal zurück', () => {
  const plant = plantExample();
  const w = plantInit(plant);
  run(plant, w, {}, 0.3);
  assert.deepEqual(plantInputs(plant, w), { B0: 1, B1: 0, B2: 1 });
  run(plant, w, { Y1: 1 }, 0.5);
  assert.deepEqual(plantInputs(plant, w), { B0: 0, B1: 0, B2: 1 }); // unterwegs, Teil noch in der Lichtschranke
  run(plant, w, { Y1: 1 }, 2);
  assert.deepEqual(plantInputs(plant, w), { B0: 0, B1: 1, B2: 0 });
  assert.equal(w.bodies.length, 0, 'vom Tisch in den Behälter');
  run(plant, w, {}, 2);
  assert.deepEqual(plantInputs(plant, w), { B0: 1, B1: 0, B2: 0 });
  assert.deepEqual([...plantInputNames(plant)].sort(), ['B0', 'B1', 'B2']);
});

test('Anlage: doppeltwirkender Zylinder hält ohne Signal seine Lage', () => {
  const plant = { w: 20, h: 10, items: [{ id: 'c', type: 'cylinder', x: 0, y: 0, dir: 'down', stroke: 2, speed: 4, out: 'A', ret: 'R', ext: 'E', home: 'H' }] };
  const w = plantInit(plant);
  run(plant, w, { A: 1 }, 0.25);
  const mid = w.cyl.c;
  assert.ok(mid > 0.5 && mid < 2);
  run(plant, w, {}, 1);
  assert.equal(w.cyl.c, mid);
  run(plant, w, { R: 1 }, 1);
  assert.deepEqual(plantInputs(plant, w), { H: 1, E: 0 });
});

test('Anlage: Sensor nur für einen Werkstoff, als Öffner', () => {
  const plant = { w: 20, h: 10, items: [
    { id: 't', type: 'object', x: 0, y: 8, w: 20, h: 1, fixed: true },
    { id: 'm', type: 'object', x: 1, y: 7, w: 1, h: 1, material: 'metal' },
    { id: 'k', type: 'object', x: 5, y: 7, w: 1, h: 1, material: 'plastic' },
    { id: 's1', type: 'sensor', x: 0.5, y: 7.5, w: 2, h: 0.2, in: 'IND1', material: 'metal' },
    { id: 's2', type: 'sensor', x: 4.5, y: 7.5, w: 2, h: 0.2, in: 'IND2', material: 'metal' },
    { id: 's3', type: 'sensor', x: 4.5, y: 7.5, w: 2, h: 0.2, in: 'LS', nc: true },
    { id: 's4', type: 'sensor', x: 10, y: 7.5, w: 2, h: 0.2, in: 'FREI', nc: true },
  ] };
  const w = plantInit(plant);
  run(plant, w, {}, 0.2);
  assert.deepEqual(plantInputs(plant, w), { IND1: 1, IND2: 0, LS: 0, FREI: 1 });
});

test('Anlage: Erzeuger bei steigender Flanke und im Takt, nur wenn Platz ist', () => {
  const plant = { w: 20, h: 12, items: [
    { id: 't', type: 'object', x: 0, y: 10, w: 20, h: 1, fixed: true },
    { id: 'c', type: 'creator', x: 1, y: 0, out: 'NEU', object: { w: 1, h: 1, material: 'metal' } },
    { id: 'c2', type: 'creator', x: 10, y: 0, every: 1, object: { w: 1, h: 1 } },
  ] };
  const w = plantInit(plant);
  run(plant, w, { NEU: 1 }, 0.5); // gehalten: nur ein Teil
  assert.equal(w.bodies.filter((b) => b.x < 5).length, 1);
  assert.equal(w.bodies.find((b) => b.x < 5).material, 'metal');
  run(plant, w, {}, 0.1);
  run(plant, w, { NEU: 1 }, 0.1); // zweite Flanke: ein weiteres (das erste ist schon gefallen)
  run(plant, w, {}, 3.4);
  assert.equal(w.bodies.filter((b) => b.x < 5).length, 2);
  assert.ok(w.bodies.filter((b) => b.x > 5).length >= 3, 'im Takt');
});

test('Biegewerkzeug: MM1 spannt (BG12), MM2 biegt das Blech an der Kante (BG22), Biegung bleibt', async () => {
  const { plantBending } = await import('../src/labs/plant-core.js');
  const plant = plantBending();
  const w = plantInit(plant);
  run(plant, w, {}, 0.3);
  assert.deepEqual(plantInputs(plant, w), { BG11: 1, BG12: 0, BG21: 1, BG22: 0 });
  run(plant, w, { QM11: 1 }, 2);
  assert.deepEqual(plantInputs(plant, w), { BG11: 0, BG12: 1, BG21: 1, BG22: 0 });
  const blech = w.bodies[0];
  const y0 = blech.y;
  run(plant, w, { QM21: 1 }, 2.5);
  assert.deepEqual(plantInputs(plant, w), { BG11: 0, BG12: 1, BG21: 0, BG22: 1 });
  assert.ok(Math.abs(blech.bend - blech.bendLen) < 0.05, `ganz gebogen: ${blech.bend}`);
  assert.equal(blech.bendEdge, 4);
  assert.equal(blech.y, y0, 'gespannt: das Blech bewegt sich nicht');
  run(plant, w, { QM12: 1 }, 2.5); // MM2 Feder zurück, MM1 ein
  assert.deepEqual(plantInputs(plant, w), { BG11: 1, BG12: 0, BG21: 1, BG22: 0 });
  assert.ok(blech.bend > 1.5, 'Biegung bleibt');
  assert.equal(blech.y, y0, 'Einfahren hebt das Blech nicht an');
  assert.equal(blech.x, 2.4);
});

test('Zylinder bleibt stehen, wenn er ein Teil gegen eine feste Fläche drückt', () => {
  const plant = { w: 20, h: 12, items: [
    { id: 't', type: 'object', x: 0, y: 10, w: 20, h: 1, fixed: true },
    { id: 'o', type: 'object', x: 1, y: 9, w: 2, h: 1 },
    { id: 'c', type: 'cylinder', x: 1.5, y: 0, dir: 'down', stroke: 5, speed: 4, out: 'A', ext: 'E' },
  ] };
  const w = plantInit(plant);
  run(plant, w, { A: 1 }, 3);
  assert.ok(Math.abs(w.cyl.c - 2.8) < 0.05, `Hub ${w.cyl.c}`); // Gehäuse 5,8 + Platte 0,4 + 2,8 = 9 (Oberkante des Teils)
  assert.deepEqual(plantInputs(plant, w), { E: 0 });
});

test('Symbole: x-Namen erkennen (xSF1 für SF1), in der ganzen Anlage umbenennen', async () => {
  const { symbolAlias, plantRename, plantSymbols, plantBending } = await import('../src/labs/plant-core.js');
  assert.equal(symbolAlias('SF1', ['xSF1', 'xBG11']), 'xSF1');
  assert.equal(symbolAlias('SF1', ['sf1', 'xSF1']), 'sf1');
  assert.equal(symbolAlias('xQM11', ['QM11']), 'QM11');
  assert.equal(symbolAlias('BG99', ['xBG11']), null);
  const plant = plantBending();
  plantRename(plant, 'BG11', 'xBG11');
  assert.equal(plant.items.find((i) => i.id === 'mm1').home, 'xBG11');
  assert.ok(plantSymbols(plant).has('xBG11') && !plantSymbols(plant).has('BG11'));
  assert.equal(plantSymbols(plant).get('QM11').kind, 'out');
});

test('Zylinder: Gehäuse so lang wie Hub + Kolben; Hub ändern lässt die Platte stehen', async () => {
  const { cylinderLen, cylinderSetStroke, cylinderHead, plantSize } = await import('../src/labs/plant-core.js');
  for (const dir of ['right', 'left', 'up', 'down']) {
    const it = { type: 'cylinder', x: 5, y: 5, dir, stroke: 3 };
    assert.equal(cylinderLen(it), 3.8);
    const head = cylinderHead(it, 0);
    cylinderSetStroke(it, 6);
    assert.equal(Math.max(plantSize(it).w, plantSize(it).h), 6.8);
    assert.deepEqual(cylinderHead(it, 0), head, dir);
  }
});

test('Anlage der ersten Fassung: Gehäuse wächst nach hinten, Platte bleibt', async () => {
  const { plantUpgrade, cylinderHead } = await import('../src/labs/plant-core.js');
  const old = { w: 18, h: 14, items: [{ id: 'c', type: 'cylinder', x: 10, y: 2, dir: 'down', stroke: 4.4 }, { id: 'r', type: 'cylinder', x: 1, y: 6, dir: 'right', stroke: 5 }] };
  // Platte der alten Fassung (Gehäuse 3): bei y = 2 + 3 bzw. x = 1 + 3
  assert.equal(plantUpgrade(old), true);
  assert.equal(cylinderHead(old.items[0], 0).y, 5);
  assert.equal(cylinderHead(old.items[1], 0).x, 4);
  assert.equal(plantUpgrade(old), false, 'nur einmal');
});

test('Tor: Motor auf/zu, beide = steht, Endlagen', async () => {
  const { plantGate } = await import('../src/labs/plant-core.js');
  const plant = plantGate();
  const w = plantInit(plant);
  assert.deepEqual(plantInputs(plant, w), { BG1: 0, BG2: 1 }); // roh: zu (Öffner kehrt die Tabelle um)
  run(plant, w, { QM1: 1 }, 1);
  assert.ok(Math.abs(w.gate.tor - 2.5) < 0.1);
  run(plant, w, { QM1: 1, QM2: 1 }, 1);
  assert.ok(Math.abs(w.gate.tor - 2.5) < 0.1, 'beide: steht');
  run(plant, w, { QM1: 1 }, 5);
  assert.deepEqual(plantInputs(plant, w), { BG1: 1, BG2: 0 });
  assert.deepEqual([...plantInputNames(plant)].sort(), ['BG1', 'BG2']); // Druckleiste ist ein Taster
});

test('Zylinder: Grundstellung ausgefahren, Plattenmaß, Mitfahren auf einem anderen Zylinder', async () => {
  const { plantFlanging, plantPlaced, cylinderHead } = await import('../src/labs/plant-core.js');
  const plant = plantFlanging();
  const w = plantInit(plant);
  assert.equal(w.cyl.mm2, 3, 'MM2 startet ausgefahren');
  assert.deepEqual(plantInputs(plant, w).BG22, 1);
  const head2 = cylinderHead(plant.items.find((i) => i.id === 'mm2'), 3);
  assert.deepEqual([head2.w, head2.h], [1.5, 0.4]);
  assert.match(plant.items.find((i) => i.id === 'mm4').plateImg, /^data:image\/png;base64,/, 'Werkzeugbild an MM4');
  const y0 = plantPlaced(plant, w).find((i) => i.id === 'mm4').y;
  run(plant, w, { QM31: 1 }, 1);
  assert.equal(plantPlaced(plant, w).find((i) => i.id === 'mm4').y, y0 + 1.2, 'MM4 fährt mit MM3 herab');
  assert.equal(plantInputs(plant, w).BG32, 1);
});

test('Werkstück entnehmen und mit dem Erzeuger einlegen (nur wenn Platz)', async () => {
  const { plantFlanging, plantSpawn, plantRemoveBody } = await import('../src/labs/plant-core.js');
  const plant = plantFlanging();
  const w = plantInit(plant);
  run(plant, w, {}, 0.2);
  assert.equal(plantInputs(plant, w).BG1, 1);
  assert.equal(plantSpawn(plant, w, 'neu'), false, 'Rohr liegt noch drin');
  assert.equal(plantRemoveBody(w, w.bodies[0].id), true);
  assert.equal(plantInputs(plant, w).BG1, 0);
  assert.equal(plantSpawn(plant, w, 'neu'), true);
  run(plant, w, {}, 0.5);
  assert.equal(plantInputs(plant, w).BG1, 1);
  assert.equal(w.bodies[0].pick, true);
});

test('Draufsicht: Band trägt in Laufrichtung, daneben bleibt die Felge liegen; Prüfdruck nach Wartezeit', async () => {
  const { plantRimTest } = await import('../src/labs/plant-core.js');
  const plant = plantRimTest();
  const w = plantInit(plant);
  const f = w.bodies[0];
  run(plant, w, { QA1: 1 }, 1);
  assert.ok(Math.abs(f.y - 2.8) < 0.1 && f.x === 11.2, `Band nach unten: y=${f.y}`);
  run(plant, w, { QA1: 1 }, 2.5);
  assert.equal(plantInputs(plant, w).BG7, 1, 'Lichtschranke unterbrochen');
  run(plant, w, { MB1: 1 }, 2);
  assert.ok(Math.abs(f.x - 6.6) < 0.01, `auf der Prüfstation: x=${f.x}`);
  const y = f.y;
  run(plant, w, { QA1: 1 }, 1);
  assert.equal(f.y, y, 'neben dem Band bewegt sie sich nicht');
  assert.deepEqual([plantInputs(plant, w).BG8, plantInputs(plant, w).BG9], [1, 1]);
  run(plant, w, { MB3: 1 }, 1.4);
  assert.deepEqual([plantInputs(plant, w).BG4, plantInputs(plant, w).BG10], [1, 0]);
  run(plant, w, { MB3: 1 }, 2.1);
  assert.equal(plantInputs(plant, w).BG10, 1, 'Prüfdruck nach 2 s in der Endlage');
  assert.equal(f.x, 6.6, 'MM2 wirkt nicht auf die Felge (von oben)');
});

test('Anlage: Bilder an Objekt, Werkstück, Erzeuger und Kolbenplatte (nur data:image)', async () => {
  const { plantSvg, imgOk } = await import('../src/labs/plant-core.js');
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.ok(imgOk(png) && imgOk('data:image/svg+xml;base64,PHN2Zz4=') && !imgOk('https://x.de/a.png') && !imgOk('data:text/html;base64,PGI+'));
  const plant = { v: 2, w: 20, h: 10, items: [
    { id: 't', type: 'object', x: 0, y: 8, w: 10, h: 1, fixed: true, img: png },
    { id: 'o', type: 'object', x: 2, y: 2, w: 1, h: 1, img: png },
    { id: 'z', type: 'cylinder', x: 12, y: 1, dir: 'down', stroke: 2, out: 'Y1', plateImg: png },
    { id: 'w', type: 'object', x: 11, y: 4, w: 3, h: 0.7, fixed: true, deco: true, mount: 'z', img: png },
    { id: 'c', type: 'creator', x: 5, y: 0, out: 'Y2', object: { w: 1, h: 1, img: png } },
    { id: 'x', type: 'object', x: 8, y: 2, w: 1, h: 1, img: 'javascript:alert(1)' },
  ] };
  const w = plantInit(plant);
  assert.equal(w.bodies.find((b) => b.x === 2).img, png);
  assert.equal(w.bodies.find((b) => b.x === 8).img, undefined);
  run(plant, w, { Y1: 1, Y2: 1 }, 1);
  assert.equal(w.bodies.filter((b) => b.img === png).length, 2, 'Erzeuger gibt das Bild mit');
  const svg = plantSvg(plant, { world: w });
  assert.equal((svg.match(/<image /g) || []).length, 5);
  assert.ok(svg.includes('xmlns:xlink=') && svg.includes(`xlink:href="${png}"`));
  assert.ok(!svg.includes('javascript:'));
  assert.ok(svg.includes('<image x="11" y="6"'), 'Werkzeug fährt mit dem Zylinder (Hub 2)');
});

test('Behälter: Zuläufe, Ablass, Heizung, Füllstand als Analogwert; Mischbehälter läuft mit der Lösungskette durch', async () => {
  const { plantMixer, plantAnalogNames, plantSvg, PLANT_EXAMPLES } = await import('../src/labs/plant-core.js');
  const L = await import('../src/labs/lab-core.js');
  const plant = plantMixer();
  const w = plantInit(plant);
  assert.deepEqual([...plantAnalogNames(plant)], ['iFuellstand']);
  assert.deepEqual(plantInputs(plant, w), { B1: 1, B2: 0, B3: 0, xTemp: 0, iFuellstand: 0 });
  run(plant, w, { Q1: 1 }, 5);
  assert.equal(plantInputs(plant, w).iFuellstand, 6912, '5 s Zulauf = 25 %');
  run(plant, w, { Q1: 1, Q2: 1 }, 2.5);
  assert.equal(plantInputs(plant, w).B2, 1);
  run(plant, w, { Q4: 1 }, 8);
  assert.equal(plantInputs(plant, w).xTemp, 1, 'Heizung erreicht 60 °C');
  run(plant, w, { Q3: 1 }, 6);
  assert.equal(plantInputs(plant, w).B1, 1);
  assert.equal(plantInputs(plant, w).xTemp, 0, 'leer: wieder kalt');
  assert.match(plantSvg(plant, { world: w }), /iFuellstand = 0/);
  // Kette mit Vergleich auf dem Analogwert
  const ex = PLANT_EXAMPLES.find((e) => e.key === 'mixer');
  const io = ex.io.map(([kind, name, desc, contact, addr], i) => ({ id: `io${i}`, kind, name, desc, addr, contact }));
  const st = { io, init: 'RESET', plant: plantMixer(), steps: [
    { id: 's1', name: 'S_1', initial: true, trans: 'S1 AND B1', actions: [] },
    { id: 's2', name: 'S_2', trans: 'iFuellstand >= 6912', actions: [{ id: 'a', q: 'N', var: 'Q1' }] },
    { id: 's3', name: 'S_3', trans: 'FALSE', actions: [] }] };
  assert.deepEqual(L.spsCheck(st), []);
  const rt = L.spsInit(st);
  const w2 = plantInit(st.plant);
  for (let i = 0; i < 140; i++) {
    const p = plantInputs(st.plant, w2);
    L.spsCycle(st, rt, { ...p, B3: p.B3 ? 0 : 1, S1: i < 4 ? 1 : 0, RESET: 0 }, 50);
    plantStep(st.plant, w2, rt.vars, 0.05);
  }
  assert.deepEqual(rt.active, ['s3'], 'bei 25 % weiter');
});

test('Logik der Anlage: Rechenobjekte, interne Merker, Takt, Tempo aus Wert', async () => {
  const { plantLogic, plantInputs, plantInputNames, plantSymbols, plantSetInternal, logicEval } = await import('../src/labs/plant-core.js');
  const plant = {
    v: 2, w: 20, h: 8, internal: ['jog', 'c_right', 'c_speed', 'slow', 'enc'], clocks: [{ name: 'takt', hz: 2.5 }],
    logic: [
      { op: 'or', in: ['xQA1', 'jog', '0', '0'], out: 'c_right' },
      { op: 'sub', in: ['6', 'slow', 'slow', 'slow'], out: 'c_speed' },
      { op: 'and', in: ['c_right', 'takt', '1', '1'], out: 'enc' },
      { op: 'and', in: ['enc', '1'], out: 'xBG8' },
      { op: 'and', in: ['!enc'], out: 'xBG7' },
    ],
    items: [{ id: 'b', type: 'conveyor', x: 0, y: 5, w: 18, out: 'c_right', speedVar: 'c_speed', speedScale: 0.5 }],
  };
  const w = plantInit(plant);
  plantLogic(plant, w, {});
  assert.deepEqual([w.im.c_right, w.im.c_speed, w.im.xBG8, w.im.xBG7], [0, 6, 0, 1]);
  plantSetInternal(w, 'jog', 1); // Taster mit internem Merker
  plantLogic(plant, w, {});
  assert.equal(w.im.c_right, 1);
  assert.equal(w.im.enc, 1, 'Takt 2,5 Hz: bei t = 0 an');
  w.t = 0.25; plantLogic(plant, w, {});
  assert.equal(w.im.enc, 0, 'nach einer halben Periode aus');
  assert.equal(plantInputs(plant, w).xBG7, 1, 'Ausgang der Logik ist Eingang der SPS');
  assert.ok(plantInputNames(plant).has('xBG8'));
  assert.deepEqual([...plantSymbols(plant).keys()].sort(), ['xBG7', 'xBG8', 'xQA1'], 'interne Merker und Takte nicht in der Tabelle');
  // Band läuft mit c_speed · 0,5 = 3 E/s
  w.bodies.push({ id: 'x', x: 1, y: 4, w: 1, h: 1, vx: 0, vy: 0, material: 'plastic', shape: 'box', on: null });
  plantStep(plant, w, {}, 1);
  assert.ok(Math.abs(w.bodies[0].x - 4) < 0.3, `x = ${w.bodies[0].x}`);
  assert.equal(logicEval('inrange', [1, 2, 3, null]), 1);
  assert.equal(logicEval('eq', [2, 2, null, null]), 1);
});

test('Elektromagnet an der Kolbenplatte: hält bei 1, hebt mit an, lässt bei 0 los', async () => {
  const { plantInit, plantStep } = await import('../src/labs/plant-core.js');
  const plant = { v: 2, w: 12, h: 10, items: [
    { id: 't', type: 'object', fixed: true, x: 0, y: 9, w: 12, h: 0.5 },
    { id: 'c', type: 'cylinder', x: 4.5, y: 0.8, dir: 'down', stroke: 2.5, speed: 5, out: 'Y1', magnet: 'Q1' },
    { id: 'w', type: 'object', x: 4.2, y: 7, w: 1.6, h: 2 },
  ] };
  const w = plantInit(plant);
  const run = (o, s) => { for (let i = 0; i < s * 20; i++) plantStep(plant, w, o, 0.05); };
  run({ Y1: 1 }, 1); // Platte unten: 0,8 + 3,3 + 2,5 + 0,4 = 7 – liegt auf dem Teil
  run({ Y1: 1, Q1: 1 }, 0.2);
  assert.ok(w.bodies[0].mag, 'haftet');
  run({ Q1: 1 }, 1); // einfahren (Feder), Teil kommt mit
  assert.ok(w.bodies[0].y < 5, `angehoben: ${w.bodies[0].y}`);
  run({}, 1); // Magnet aus: fällt auf den Tisch
  assert.equal(w.bodies[0].mag, undefined);
  assert.ok(Math.abs(w.bodies[0].y - 7) < 0.05, `liegt wieder: ${w.bodies[0].y}`);
});

test('LC-Display: Platzhalter, Kürzen, Symbole, Umbenennen, Zeilen fürs Board', async () => {
  const { lcdText, lcdNames, plantLcd, plantSymbols, plantRename, plantSvg, plantSize } = await import('../src/labs/plant-core.js');
  const env = { iAnzahl: 12, rTemp: 23.456, xStoer: 1 };
  assert.equal(lcdText('Besucher: {iAnzahl}', env), 'Besucher: 12    ');
  assert.equal(lcdText('{iAnzahl:4} St.', env), '  12 St.        ');
  assert.equal(lcdText('T={rTemp:5.1}°C', env), 'T= 23,5°C       ');
  assert.equal(lcdText('{xStoer?Störung!:Betrieb}', env).trim(), 'Störung!');
  assert.equal(lcdText('{xFehlt?ja:nein} {IANZAHL}', env).trim(), 'nein 12'); // fehlt: 0; Groß-/Kleinschreibung egal
  assert.equal(lcdText('12345678901234567890', {}), '1234567890123456');
  assert.equal(lcdText('abc', {}, 8), 'abc     ');
  assert.deepEqual(lcdNames('A {iAnzahl:3} {xStoer?a:b} {iAnzahl}'), ['iAnzahl', 'xStoer']);
  const p = { items: [{ id: 'l', type: 'lcd', x: 1, y: 1, lines: ['A {iAnzahl:3}', '{xStoer?S:B}'] }, { id: 'm', type: 'lcd', noHw: true, lines: ['x'] }] };
  assert.deepEqual([...plantSymbols(p).keys()], ['iAnzahl', 'xStoer']);
  plantRename(p, 'iAnzahl', 'iZaehler');
  assert.equal(p.items[0].lines[0], 'A {iZaehler:3}');
  assert.deepEqual(plantLcd(p, null, { iZaehler: 5 }).map((s) => s.trimEnd()), ['A   5', 'B']);
  assert.equal(plantLcd({ items: [p.items[1]] }, null, {}), null); // nur am Bildschirm
  assert.deepEqual(plantSize(p.items[0]), { w: 8.92, h: 2.76 });
  assert.match(plantSvg(p, { vars: { iZaehler: 5 } }), />5</);
});

test('Poti liefert einen Analogwert, Lampe dimmbar, LCD in Prozent', async () => {
  const { plantInit, plantInputs, plantInputNames, plantAnalogNames, plantSetPoti, plantSvg, plantSymbols, lcdText } = await import('../src/labs/plant-core.js');
  const p = { w: 20, h: 6, items: [{ id: 'p', type: 'poti', x: 1, y: 1, in: 'iwPoti', value: 13824 }, { id: 'l', type: 'lamp', x: 8, y: 1, out: 'qwLampe', dim: true, color: 'yellow' }] };
  const w = plantInit(p);
  assert.equal(plantInputs(p, w).iwPoti, 13824);
  assert.ok(plantInputNames(p).has('iwPoti') && plantAnalogNames(p).has('iwPoti'));
  plantSetPoti(w, 'p', 99999);
  assert.equal(plantInputs(p, w).iwPoti, 27648);
  assert.equal(plantSymbols(p).get('iwPoti').kind, 'in');
  const off = plantSvg(p, { world: w, vars: { qwLampe: 0 } });
  const half = plantSvg(p, { world: w, vars: { qwLampe: 13824 } });
  const full = plantSvg(p, { world: w, vars: { qwLampe: 27648 } });
  const bulb = (svg) => /r="0\.55" fill="(#[0-9a-f]{6})"/.exec(svg)[1];
  assert.equal(bulb(off), '#cbd5e1');
  assert.equal(bulb(full), '#facc15');
  assert.ok(![bulb(off), bulb(full)].includes(bulb(half)));
  assert.match(plantSvg(p, { world: w, vars: { iwPoti: 6912 } }), /iwPoti: 25 %/); // Wert der Steuerung (z. B. echtes Poti)
  assert.equal(lcdText('{x:3%} %', { x: 13824 }).trimEnd(), ' 50 %');
  assert.equal(lcdText('{x:5.1%}', { x: 1000 }).trimEnd(), '  3,6');
});

test('Temperatursensor: Finger drauf wärmt, loslassen kühlt; LED-Leiste und 7-Segment aus Q0.0 … Q0.7; Poti zeigt das Board', async () => {
  const { plantInit, plantStep, plantInputs, plantHoldTemp, plantSvg, plantAnalogNames } = await import('../src/labs/plant-core.js');
  const p = { items: [{ id: 't', type: 'temp', x: 1, y: 1, in: 'rTemp', ambient: 22 }, { id: 'p', type: 'poti', x: 5, y: 1, in: 'iwPoti', value: 100 }] };
  const w = plantInit(p);
  assert.equal(plantInputs(p, w).rTemp, 22);
  assert.ok(plantAnalogNames(p).has('rTemp'));
  plantHoldTemp(w, 't', true);
  for (let i = 0; i < 60; i++) plantStep(p, w, {}, 0.1);
  const warm = plantInputs(p, w).rTemp;
  assert.ok(warm > 28 && warm < 34, String(warm));
  plantHoldTemp(w, 't', false);
  for (let i = 0; i < 100; i++) plantStep(p, w, {}, 0.1);
  assert.ok(plantInputs(p, w).rTemp < warm);
  // Mit Hardware: Poti und Sensor zeigen den Wert der Steuerung (vom Board)
  const svg = plantSvg(p, { world: w, vars: { iwPoti: 27648, rTemp: 30.5 }, hw: new Set(['iwPoti', 'rTemp']) });
  assert.match(svg, /iwPoti: 100 % · 🔌 Board/);
  assert.match(svg, /30,5 °C/);
  // LEDs: Q0.7 links … Q0.0 rechts; 7-Segment „1“ = b + c
  const io = [...Array(8)].map((_, k) => ({ id: `q${k}`, kind: 'out', name: `xQ${k}`, addr: `%Q0.${k}` }));
  const leds = { items: [{ id: 'l', type: 'leds', x: 0, y: 0 }] };
  const lit = (svg2) => (svg2.match(/fill="#ef4444"/g) || []).length;
  assert.equal(lit(plantSvg(leds, { vars: { xQ0: 1, xQ3: 1 }, io, print: true })), 2);
  leds.items[0].mode = 'seg7';
  assert.equal(lit(plantSvg(leds, { vars: { xQ1: 1, xQ2: 1 }, io, print: true })), 2);
});

test('Zylinder mit Klemmung: fährt nur, solange sie gelöst ist; Anzeige „Klemmung zu“', async () => {
  const { plantSymbols, plantSvg } = await import('../src/labs/plant-core.js');
  const plant = { w: 10, h: 10, items: [{ id: 'z', type: 'cylinder', x: 2, y: 1, dir: 'down', stroke: 2, speed: 2, out: 'MB6', ret: 'MB5', ext: 'BG6', home: 'BG5', clamp: 'MB7', look: 'hidden' }] };
  assert.equal(plantSymbols(plant).get('MB7').kind, 'out');
  const w = plantInit(plant);
  const run = (out, t) => { for (let k = 0; k < Math.round(t * 20); k++) plantStep(plant, w, out, 0.05); return w.cyl.z; };
  assert.equal(run({ MB6: true }, 2), 0); // Klemmung zu: bleibt oben
  assert.equal(!!plantInputs(plant, w).BG5, true);
  assert.match(plantSvg(plant, { world: w }), /Klemmung zu/);
  assert.ok(Math.abs(run({ MB6: true, MB7: true }, 0.5) - 1) < 0.1); // gelöst: fährt
  assert.doesNotMatch(plantSvg(plant, { world: w }), /Klemmung zu/);
  const mid = run({ MB6: true }, 1); // mitten im Hub geschlossen: hält
  assert.ok(mid > 0.9 && mid < 1.1);
  assert.equal(run({ MB6: true, MB7: true }, 2), 2);
  assert.equal(run({ MB5: true }, 2), 2); // auch aufwärts nur gelöst
  assert.equal(run({ MB5: true, MB7: true }, 2), 0);
  run({ MB5: true }, 0.1); // schon oben: kein Hinweis
  assert.equal(w.clamped.z, false);
});

test('Zahlensteller: Ziffern drehen ohne Übertrag, liefert INT, bleibt über einen Neustart stehen', async () => {
  const { plantInit, plantInputs, plantInputNames, plantAnalogNames, plantSvg, plantSymbols, dialTurn, dialValue } = await import('../src/labs/plant-core.js');
  const it = { id: 'z', type: 'dial', x: 1, y: 1, in: 'iWstNr', digits: 2, value: 19 };
  const p = { w: 10, h: 5, items: [it] };
  assert.equal(plantInputs(p, plantInit(p)).iWstNr, 19);
  assert.ok(plantInputNames(p).has('iWstNr') && plantAnalogNames(p).has('iWstNr'));
  assert.equal(plantSymbols(p).get('iWstNr').kind, 'in');
  const dial = {};
  assert.equal(dialTurn(it, dial, 0, 1), 10); // 9 → 0, Zehner bleibt
  assert.equal(dialTurn(it, dial, 1, 1), 29);
  assert.equal(dialTurn(it, { z: 5 }, 1, -1), 95);
  assert.equal(dialValue(it, { z: 12345 }), 99);
  dial.z = 42;
  for (let k = 0; k < 2; k++) { const w = plantInit(p); w.dial = dial; assert.equal(plantInputs(p, w).iWstNr, 42); }
  assert.match(plantSvg(p, { dial }), />4<[\s\S]*>2</);
  assert.equal((plantSvg(p, {}).match(/data-pdial/g) || []).length, 5); // 2 × ▲▼ und Tastenfeld
  assert.doesNotMatch(plantSvg(p, { print: true }), /data-pdial/);
});

test('Behälter: Zurücksetzen springt sofort auf den Startzustand und darf ein Eingang (HMI-Taster) sein', async () => {
  const { plantSymbols } = await import('../src/labs/plant-core.js');
  const plant = { v: 2, w: 17, h: 14, items: [{ id: 't', type: 'tank', x: 1, y: 1, w: 8, h: 8, in1: 'Q1', heat: 'Q4', reset: 'xLeeren', level: 'iF', startLevel: 0.1 }] };
  const w = plantInit(plant);
  run(plant, w, { Q1: 1, Q4: 1 }, 5);
  assert.ok(w.tank.t.level > 0.3 && w.tank.t.temp > 30);
  run(plant, w, { Q1: 1, xLeeren: 1 }, 0.1);
  assert.equal(w.tank.t.level, 0.1);
  assert.equal(w.tank.t.temp, 20);
  run(plant, w, { Q1: 1 }, 1);
  assert.ok(w.tank.t.level > 0.1, 'danach läuft er normal weiter');
  assert.equal(plantSymbols(plant).get('xLeeren').kind, 'any');
});
