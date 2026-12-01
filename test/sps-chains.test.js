import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spsInit, spsCycle, spsCheck, spsChains, labSvg } from '../src/labs/lab-core.js';
import { plantInit, plantStep, plantHoldBody, plantDropBody } from '../src/labs/plant-core.js';

test('Mehrere Ketten: Transport und Bohren laufen zusammen, koppeln über Merker, Schritt der anderen Kette', () => {
  const st = {
    io: [
      { id: 'i1', kind: 'in', name: 'START', contact: 'NO' }, { id: 'i2', kind: 'in', name: 'FERTIG', contact: 'NO' },
      { id: 'o1', kind: 'out', name: 'BAND' }, { id: 'o2', kind: 'out', name: 'BOHRER' },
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
  assert.deepEqual(spsChains(st).map((c) => c.name), ['Transport', 'Bohren']);
  assert.deepEqual(spsCheck(st), []);
  const rt = spsInit(st);
  const run = (inp, n = 1) => { for (let i = 0; i < n; i++) spsCycle(st, rt, inp, 50); };
  run({ START: 0, FERTIG: 0 }, 2);
  assert.deepEqual(rt.active.sort(), ['b1', 't1']);
  run({ START: 1, FERTIG: 0 }, 1);
  assert.ok(rt.active.includes('t2'));
  assert.equal(rt.vars.BAND, 1);
  run({ START: 0, FERTIG: 0 }, 3); // Bohren sieht xACT_APP (voriger Zyklus) → S_2, meldet busy → Transport S_3
  assert.ok(rt.active.includes('b2') && rt.active.includes('t3'), JSON.stringify(rt.active));
  assert.deepEqual([rt.vars.BOHRER, rt.vars.BAND, rt.vars.xACT_APP], [1, 0, 0]);
  run({ START: 0, FERTIG: 1 }, 3);
  assert.deepEqual(rt.active.sort(), ['b1', 't1']);
  assert.match(labSvg({ lab: 'sps', preset: st }), /Transport[\s\S]*Bohren/);
  assert.match(spsCheck({ ...st, chains: [{ ...st.chains[0], steps: [{ id: 'x', name: 'S_1', initial: true, trans: 'Lager.S_9.X', actions: [] }] }] }).join(' '), /Bohren: .*Lager\.S_9\.X/);
});

test('Werkstück im Lauf ziehen und loslassen: hängt, dann liegt es auf dem Band (nicht darin)', () => {
  const plant = { v: 2, w: 20, h: 10, items: [{ id: 'b', type: 'conveyor', x: 0, y: 6, w: 18, out: 'M1' }] };
  const w = plantInit(plant);
  w.bodies.push({ id: 'p', x: 2, y: 5, w: 2, h: 1, vx: 0, vy: 0, material: 'plastic', shape: 'box', on: null });
  plantHoldBody(w, 'p', 10, 2);
  plantStep(plant, w, {}, 0.5);
  assert.deepEqual([w.bodies[0].x, w.bodies[0].y], [10, 2], 'gehalten: fällt nicht');
  plantHoldBody(w, 'p', 10, 5.6); // halb im Band losgelassen
  plantDropBody(plant, w, 'p');
  assert.ok(w.bodies[0].y <= 5 + 1e-9 && !w.bodies[0].held);
  plantStep(plant, w, { M1: 1 }, 1);
  assert.ok(w.bodies[0].x > 11, 'liegt auf dem Band und fährt mit');
});

test('Werkstück ziehen: nicht durch das Band, hält am ausgefahrenen Stopper, gleitet an der Kante', () => {
  const plant = { v: 2, w: 30, h: 12, items: [
    { id: 'b', type: 'conveyor', x: 0, y: 8, w: 28, out: 'M1' },
    { id: 'st', type: 'cylinder', look: 'hidden', ghost: true, dir: 'down', stroke: 0.6, x: 15, y: 9, out: 'STOP_AB' },
    { id: 'stp', type: 'object', x: 15, y: 7.4, w: 0.4, h: 1.6, fixed: true, mount: 'st' }, // Stopper ragt 0,6 über das Band
  ] };
  const w = plantInit(plant);
  w.bodies.push({ id: 'p', x: 2, y: 7, w: 3, h: 1, vx: 0, vy: 0, material: 'plastic', shape: 'box', on: null });
  plantHoldBody(w, 'p', 2, 10, plant, {}); // nach unten durch das Band
  assert.equal(w.bodies[0].y, 7, 'bleibt auf dem Band liegen');
  plantHoldBody(w, 'p', 20, 6.9, plant, {}); // nach rechts, knapp über dem Band → am Stopper hängen
  assert.ok(Math.abs(w.bodies[0].x - 12) < 1e-9, `x = ${w.bodies[0].x}`);
  plantHoldBody(w, 'p', 20, 5, plant, {}); // höher ziehen: über den Stopper hinweg
  assert.equal(w.bodies[0].x, 20);
  plantHoldBody(w, 'p', 13, 6.9, plant, { STOP_AB: 0 }); // zurück nach links: wieder am Stopper (von rechts)
  assert.ok(Math.abs(w.bodies[0].x - 15.4) < 1e-9, `x = ${w.bodies[0].x}`);
  const w2 = plantInit(plant);
  for (let i = 0; i < 20; i++) plantStep(plant, w2, { STOP_AB: 1 }, 0.1); // Stopper unten
  w2.bodies.push({ id: 'p', x: 2, y: 7, w: 3, h: 1, vx: 0, vy: 0, material: 'plastic', shape: 'box', on: null });
  plantHoldBody(w2, 'p', 20, 7, plant, { STOP_AB: 1 });
  assert.equal(w2.bodies[0].x, 20, 'Stopper eingefahren: frei');
});

test('HMI-Merker: von Hand gesetzt, in Bedingungen lesbar, bleibt Merker', () => {
  const st = { io: [{ id: 'm', kind: 'mem', name: 'xACT_EN', hmi: true }, { id: 'q', kind: 'out', name: 'H1' }],
    steps: [{ id: 's1', name: 'S_1', initial: true, trans: 'xACT_EN', actions: [] }, { id: 's2', name: 'S_2', trans: 'NOT xACT_EN', actions: [{ id: 'a', q: 'N', var: 'H1' }] }] };
  const rt = spsInit(st);
  spsCycle(st, rt, { xACT_EN: 0 }, 50); spsCycle(st, rt, { xACT_EN: 0 }, 50);
  assert.deepEqual([rt.vars.xACT_EN, rt.active], [0, ['s1']]);
  spsCycle(st, rt, { xACT_EN: 1 }, 50);
  assert.deepEqual([rt.vars.xACT_EN, rt.vars.H1, rt.active], [1, 1, ['s2']]);
});

test('Namen mit Ziffer vorn (1B1, 2M1) in Bedingungen', async () => {
  const { spsParse } = await import('../src/labs/lab-core.js');
  assert.deepEqual(spsParse('1B1 AND NOT 2B2'), { op: 'AND', a: { id: '1B1' }, b: { op: 'NOT', a: { id: '2B2' } } });
  assert.deepEqual(spsParse('x >= 12'), { op: '>=', a: { id: 'x' }, b: { num: 12 } });
});

test('Kette als Bild: reine UND-Bedingung als Gatter mit Negationskreisen', async () => {
  const { spsSvg } = await import('../src/labs/lab-core.js');
  const st = { io: [], steps: [{ id: 'a', name: 'S_1', initial: true, trans: 'B1 AND NOT B2 AND B3' }, { id: 'b', name: 'S_2', trans: 'B1 OR B2' }] };
  const svg = spsSvg(st);
  assert.equal((svg.match(/>&amp;</g) || []).length, 1, 'ein Gatter (nur für die UND-Bedingung)');
  assert.equal((svg.match(/<circle/g) || []).length, 1, 'ein negierter Eingang');
  assert.match(svg, /B1 OR B2/);
});
