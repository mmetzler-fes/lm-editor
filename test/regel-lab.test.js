import test from 'node:test';
import assert from 'node:assert/strict';
import { rkSim, rkFull, rkSig, rkAufbau, rkStreckenwerte, rkChr, rkKreiswerte, rkZiele, rkPruefeKennwerte, rkExample, rkValidate, rkSwitch, rkPlanSvg, rkDiagram, rkAnlageSvg, RK_ANLAGEN, RK_SCHALTUNGEN, RK_N } from '../src/labs/regel-core.js';
import { labSvg, labMerge, labValidate, labDefault } from '../src/labs/lab-core.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} statt ${b} (±${tol})`);
/** Sprungfunktion auf eine Kette. */
const kette = (blocks, hoehe = 1, tEnd = 10) => ({
  tEnd, glieder: [{ id: 'y', type: 'sprung', sig: 'y', hoehe, t0: 0 }, ...blocks.map((b, i) => ({ id: `s${i}`, ...b, ...(i === blocks.length - 1 ? { sig: 'x' } : {}) }))],
  leitungen: blocks.map((_b, i) => ({ from: i ? `s${i - 1}` : 'y', to: `s${i}`, pin: 0 })),
});
/** Regelkreis w → Summe → Regler → (+z) → Kette. */
const kreis = (blocks, regler, w, tEnd, z = null) => ({
  tEnd, glieder: [{ id: 'w', type: 'soll', sig: 'w', wert: w }, { id: 'sum', type: 'summe', sig: 'e', vz: ['+', '-', ''] }, { id: 'r', sig: 'y', ymin: -1e6, ymax: 1e6, ...regler },
    { id: 'sz', type: 'summe', vz: ['+', '', '+'] }, ...(z ? [{ id: 'z', type: 'sprung', sig: 'z', hoehe: z[0], t0: z[1] }] : []),
    ...blocks.map((b, i) => ({ id: `s${i}`, ...b, ...(i === blocks.length - 1 ? { sig: 'x' } : {}) }))],
  leitungen: [{ from: 'w', to: 'sum', pin: 0 }, { from: 'sum', to: 'r' }, { from: 'r', to: 'sz', pin: 0 }, ...(z ? [{ from: 'z', to: 'sz', pin: 2 }] : []),
    ...blocks.map((_b, i) => ({ from: i ? `s${i - 1}` : 'sz', to: `s${i}` })), { from: `s${blocks.length - 1}`, to: 'sum', pin: 1 }],
});
const werte = (st) => rkKreiswerte(st, rkSim(st));
const xOf = (st) => { const d = rkSim(st); assert.equal(d.err, null); const x = d.o[rkSig(rkFull(st), 'x').id]; return (t) => x[Math.round(t / d.h)]; };

test('Sprungantworten der Strecken gegen die Formel', () => {
  near(xOf(kette([{ type: 'P', K: 3 }], 2))(0), 6, 1e-9, 'P');
  near(xOf(kette([{ type: 'PT1', K: 3, T: 2 }], 2))(2), 6 * (1 - Math.exp(-1)), 0.005, 'PT1');
  near(xOf(kette([{ type: 'I', K: 0.5 }], 2))(4), 4, 0.005, 'I');
  near(xOf(kette([{ type: 'PT1', K: 3, T: 2, x0: 20 }], 2))(0), 20, 1e-9, 'Anfangswert');
  const drei = xOf(kette([1, 2, 3].map(() => ({ type: 'PT1', K: 1, T: 1 })), 2));
  near(drei(3), 2 * (1 - Math.exp(-3) * (1 + 3 + 4.5)), 0.003, '3 × PT1');
  near(drei(3), xOf(kette([{ type: 'PTn', K: 1, T: 1, n: 3 }], 2))(3), 1e-9, 'PTn = Kette');
  const w = Math.sqrt(1 - 0.04);
  near(xOf(kette([{ type: 'PT2', K: 1, T: 1, D: 0.2 }], 2))(3), 2 * (1 - Math.exp(-0.6) * (Math.cos(3 * w) + (0.2 / w) * Math.sin(3 * w))), 0.01, 'PT2');
  const tt = xOf(kette([{ type: 'Tt', T: 2 }, { type: 'PT1', K: 1, T: 1 }], 2));
  near(tt(1.99), 0, 1e-9); near(tt(3), 2 * (1 - Math.exp(-1)), 0.005, 'Tt');
  // Behälter voll: Begrenzung hält, und beim Leeren geht es sofort wieder abwärts
  const st = kette([{ type: 'I', K: 1, lo: 0, hi: 3 }], 1);
  near(xOf(st)(9), 3, 1e-9, 'voll');
  st.glieder.push({ id: 'z', type: 'sprung', hoehe: -2, t0: 6 }, { id: 'q', type: 'summe', vz: ['+', '', '+'] });
  st.leitungen = [{ from: 'y', to: 'q', pin: 0 }, { from: 'z', to: 'q', pin: 2 }, { from: 'q', to: 's0' }];
  near(xOf(st)(8), 1, 0.01, 'läuft leer');
});

test('Quellen: Anstiegsfunktion, Sprung ab t', () => {
  const st = kette([{ type: 'P', K: 1 }]);
  st.glieder[0] = { id: 'y', type: 'rampe', sig: 'y', steig: 2, t0: 1 };
  const x = xOf(st); near(x(1), 0, 1e-9); near(x(3), 4, 0.001);
  st.glieder[0] = { id: 'y', type: 'sprung', sig: 'y', hoehe: 5, t0: 2 };
  const s = xOf(st); near(s(1.99), 0, 1e-9); near(s(2.01), 5, 1e-9);
});

test('Kennwerte Te, Tb: bekannte Verhältnisse für gleiche Zeitkonstanten', () => {
  const pt2 = kette([{ type: 'PTn', K: 4, T: 1, n: 2 }]);
  const k2 = rkStreckenwerte(pt2);
  near(k2.Tb / k2.Te, 9.65, 0.1); near(k2.Te, 0.282, 0.003); assert.equal(k2.K, 4); assert.equal(k2.art, 'PT2');
  const k3 = rkStreckenwerte(kette([{ type: 'PTn', K: 1, T: 5, n: 3 }, { type: 'Tt', T: 1 }]));
  near(k3.Tb / k3.Te, 4.59, 0.05); assert.equal(k3.Tt, 1); assert.equal(k3.art, 'PT3-Tt'); near(k3.ratio, k3.Tb / (k3.Te + 1), 1e-9);
  const i = rkStreckenwerte(kette([{ type: 'I', K: 0.1 }]));
  assert.equal(i.Tb, undefined); assert.equal(i.art, 'I');
  assert.deepEqual(rkPruefeKennwerte(pt2, { K: 4.2, Te: 0.28, Tb: 5 }), { K: true, Te: true, Tb: false });
  assert.equal(rkStreckenwerte({ glieder: [], leitungen: [] }), null);
  // im Regelkreis: nur die Glieder zwischen Regler und x, nicht die Störgröße
  near(rkStreckenwerte(rkExample('ofen')).K, 2, 1e-9);
});

test('CHR wie im Arbeitsblatt', () => {
  const v = { K: 2, Te: 1, Tb: 10 };
  near(rkChr('P', { ziel: 'fuehrung', os: 'os20', ...v }).KPR, 3.5, 1e-9);
  const pid = rkChr('PID', { ziel: 'fuehrung', os: 'os20', ...v });
  near(pid.KPR, 4.75, 1e-9); near(pid.Ti, 13.5, 1e-9); near(pid.Td, 0.47, 1e-9);
  const st = rkChr('PID', { ziel: 'stoerung', os: 'aper', ...v });
  near(st.Ti, 2.4, 1e-9); near(st.Td, 0.42, 1e-9);
  assert.equal(rkChr('I', v), null);
});

test('Geschlossener Kreis: bleibende Regeldifferenz, Störung, Stabilitätsgrenze', () => {
  const pt1 = [{ type: 'PT1', K: 2, T: 1 }];
  const st = kreis(pt1, { type: 'RP', KPR: 2 }, 10, 20);
  assert.equal(rkAufbau(rkFull(st)), 'kreis');
  const p = werte(st); near(p.einf, 2, 0.01, 'P'); assert.equal(p.os, 0);
  // P-Strecke ohne Verzögerung: sofort im Endwert, kein Schwingen der Rechnung
  const x = xOf(kreis([{ type: 'P', K: 2 }], { type: 'RP', KPR: 2 }, 10, 20)); near(x(0), 8, 1e-9); near(x(20), 8, 1e-9);
  const pi = kreis(pt1, { type: 'RPI', KPR: 2, Ti: 1 }, 10, 20, [-3, 10]);
  const w = werte(pi); near(w.einf, 0, 0.01, 'PI'); near(w.z.einf, 0, 0.01, 'PI nach z'); assert.ok(w.z.dx < 0);
  // PT3: Stabilitätsgrenze bei K = 8
  const g = (K) => werte(kreis([{ type: 'PTn', K: 1, T: 1, n: 3 }], { type: 'RP', KPR: K }, 1, 80)).zustand;
  assert.equal(g(4), 'ruhig'); assert.equal(g(9), 'schwingt');
  assert.deepEqual(rkZiele({ ...pi, ziele: { einf: 0, os: 50 } }, w).map((q) => q.ok), [true, true]);
  assert.deepEqual(rkZiele({ ...st, ziele: { einf: 0 } }, p).map((q) => q.ok), [false]);
  // Mitkopplung statt Gegenkopplung: Meldung statt Absturz
  const mit = kreis(pt1, { type: 'RP', KPR: 50 }, 10, 20); mit.glieder[1].vz = ['+', '+', '']; mit.glieder[2].ymax = 1e15;
  assert.match(rkSim(mit).err, /instabil/);
  const alg = kreis([{ type: 'P', K: 2 }], { type: 'RP', KPR: 2 }, 10, 20); alg.glieder[1].vz = ['+', '+', ''];
  assert.match(rkSim(alg).err, /Mitkopplung/);
});

test('Stellgröße am Anschlag: kein Weglaufen des I-Anteils', () => {
  const st = kreis([{ type: 'PT1', K: 1, T: 5 }], { type: 'RPI', KPR: 5, Ti: 5, ymin: 0, ymax: 12 }, 10, 40);
  assert.ok(Math.max(...rkSim(st).o.r) <= 12);
  const k = werte(st); near(k.einf, 0, 0.02); assert.ok(k.os < 5, `os ${k.os}`);
});

test('Regler allein (Übung 4.2): PI K = 2, Ti = 2 s; I T_I = 1 s; PID mit Nadel', () => {
  const r = (regler) => { const d = rkSim({ tEnd: 4, glieder: [{ id: 'e', type: 'sprung', hoehe: 1, t0: 0 }, { id: 'r', sig: 'y', ymin: -1e3, ymax: 1e3, ...regler }], leitungen: [{ from: 'e', to: 'r' }] }); return d.o.r; };
  const pi = r({ type: 'RPI', KPR: 2, Ti: 2 }); near(pi[0], 2, 1e-9); near(pi[RK_N / 2], 4, 0.01);
  near(r({ type: 'RI', TI: 1 })[RK_N / 2], 2, 0.01);
  const pid = r({ type: 'RPID', KPR: 2, Ti: 2, Td: 0.05 }); assert.ok(pid[0] > 10); near(pid[RK_N / 2], 4, 0.02);
});

test('Zwei- und Dreipunktregler', () => {
  const pt1 = [{ type: 'PT1', K: 1, T: 1 }];
  const r = { type: 'R2P', xsd: 0.4, ymin: 0, ymax: 3 };
  const k = werte(kreis(pt1, r, 2, 10)); // Arbeitsblatt 3.1: w = 2, y ∈ {0; 3}, x_SD = 0,4
  near(k.tan, Math.log(3 / 0.8), 0.01); near(k.tein, Math.log(1.2 / 0.8), 0.01); near(k.taus, Math.log(2.2 / 1.8), 0.01); near(k.xmax, 2.2, 0.01);
  assert.ok(werte(kreis([...pt1, { type: 'PT1', K: 1, T: 0.2 }], r, 2, 10)).xmax > 2.21, 'PT2 schwingt über xo hinaus');
  const d = { type: 'R3P', xein: 4, xaus: 2 };
  assert.deepEqual([rkSwitch(d, 0, 3), rkSwitch(d, 0, 4), rkSwitch(d, 1, 3), rkSwitch(d, 1, 2), rkSwitch(d, 0, -5), rkSwitch(d, -1, -3)], [0, 1, 1, 0, -1, -1]);
  const kk = werte(rkExample('kuehlschrank')); assert.ok(kk.taus > 5 && kk.tein > 1 && kk.xmin < 3.1, JSON.stringify(kk));
  // Füllstand: 24 V → 0,6 l/s → 0,06 V/s; x_o = 5,5 V
  const f = werte(rkExample('tank')); near(f.tan, 5.5 / 0.06, 0.5); near(f.tein, 33.3, 0.5); near(f.taus, 33.3, 0.5);
  // große Schaltdifferenz: der Zyklus zählt nicht über die Störung hinweg
  const g = rkExample('tank'); g.tEnd = 500; g.glieder.find((q) => q.id === 'r').xsd = 2;
  const gk = werte(g); near(gk.tein, 66.7, 0.6); near(gk.taus, 66.7, 0.6);
});

test('Alle Beispiele: gültig, rechenbar, Bilder ohne NaN', () => {
  for (const anlage of Object.keys(RK_ANLAGEN)) for (const art of Object.keys(RK_SCHALTUNGEN)) {
    const preset = rkExample(anlage, art);
    assert.deepEqual(rkValidate(preset), [], `${anlage} ${art}`);
    const d = rkSim(preset);
    assert.equal(d.err, null, `${anlage} ${art}`);
    if (art !== 'leer') assert.equal(rkAufbau(rkFull(preset)), art, `${anlage} ${art}`);
    for (const svg of [labSvg({ lab: 'regelkreis', preset }), rkPlanSvg(preset, { edit: true, sel: 'l0' }), rkDiagram(preset, { data: d, cursor: 1 }).svg, rkAnlageSvg(preset, { x: 5, y: 1, z: 1, w: 3 })]) assert.doesNotMatch(svg, /NaN|undefined|Infinity/, `${anlage} ${art}`);
  }
});

test('Vorgabe + Schülerstand, Prüfen', () => {
  assert.ok(labDefault('regelkreis').glieder.length > 4);
  assert.match(labValidate({ lab: 'regelkreis', preset: { glieder: [{ id: 'a', type: 'PT9' }] } })[0], /unbekannter Typ/);
  assert.match(labValidate({ lab: 'regelkreis', preset: { glieder: [{ id: 'a', type: 'P', K: '3' }] } })[0], /K ist eine Zahl/);
  assert.equal(labValidate({ lab: 'regelkreis', preset: { tEnd: 0, ziele: 3 } }).length, 2);
  const preset = rkExample('motor');
  preset.ziele = { os: 5 };
  const motor = preset.glieder.find((g) => g.name === 'Motor');
  motor.verdeckt = true;
  const mine = { glieder: [{ ...motor, K: 1, x: 9 }, { id: 'neu', type: 'RPI', KPR: 1, Ti: 1 }], leitungen: [], ziele: {} };
  const m = labMerge('regelkreis', preset, mine);
  assert.deepEqual(m.glieder.map((g) => g.id), [motor.id, 'neu']); assert.equal(m.glieder[0].K, 125); assert.equal(m.glieder[0].x, 9); assert.equal(m.ziele.os, 5);
  const f = labMerge('regelkreis', { ...preset, fest: true }, { glieder: [{ id: 'r', type: 'RPI', KPR: 7, Ti: 1, x: 0, y: 0 }], leitungen: [] });
  assert.equal(f.glieder.length, preset.glieder.length); assert.equal(f.leitungen.length, preset.leitungen.length);
  assert.equal(f.glieder.find((g) => g.id === 'r').KPR, 7); assert.notEqual(f.glieder.find((g) => g.id === 'r').x, 0);
  // Leitungen zwischen festen Gliedern bleiben, auch wenn der Schüler sie umgehängt hat
  const p2 = rkExample('tank');
  for (const g of p2.glieder) if (['z', 'sz', 's1', 's2'].includes(g.id)) g.locked = true;
  const l2 = labMerge('regelkreis', p2, { glieder: p2.glieder, leitungen: [{ from: 'w', to: 's2', pin: 0 }, { from: 'w', to: 'sum', pin: 0 }] }).leitungen;
  assert.deepEqual(l2.filter((q) => q.to === 's2'), [{ from: 'sz', to: 's2', pin: 0 }]); assert.equal(l2.length, 4);
  // Leeres Diagramm verrät die Schaltpunkte nicht
  assert.doesNotMatch(rkDiagram(p2, { leer: true }).svg, />xo</); assert.match(rkDiagram(p2).svg, />xo</);
  // Störgröße: eigenes Feld mit Einheit, auch im leeren Diagramm (gegeben); abwählbar
  assert.match(rkDiagram(p2).svg, />l\/s</); assert.match(rkDiagram(p2, { leer: true }).svg, />l\/s</);
  const oz = rkExample('tank'); oz.glieder.find((g) => g.id === 'z').zeig = false;
  assert.doesNotMatch(rkDiagram(oz).svg, />l\/s</);
  // Ein Signalname gehört dem festen Glied: gespeicherter Stand mit umbenanntem Summierglied
  const m3 = labMerge('regelkreis', p2, { glieder: p2.glieder.map((g) => (g.id === 's2' ? { ...g, sig: undefined } : g.id === 'sum' ? { ...g, sig: 'x' } : g)), leitungen: p2.leitungen });
  assert.equal(rkSig(m3, 'x').id, 's2'); assert.equal(m3.glieder.filter((g) => g.sig === 'x').length, 1);
  // Verdeckt: im Bild stehen keine Beiwerte; Text wird maskiert
  assert.doesNotMatch(labSvg({ lab: 'regelkreis', preset }), /K=125/);
  motor.name = '<script>';
  assert.doesNotMatch(labSvg({ lab: 'regelkreis', preset }), /<script>/);
});
