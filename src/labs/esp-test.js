/* ESP32-Labor: Prüfungen (Abläufe) – ein Programm mit festen Eingaben laufen lassen und die Ausgaben vergleichen.
 * Läuft im Worker (esp-worker.js), in den Tests (node) und auf dem Server (Klassenarbeit, src/results/esp-check.ts).
 *
 * Prüfung (preset.tests[]):
 *   { id, label, points (Vorgabe 1), hidden (Schüler sehen nur ✓/✗), board?: {…Jumper}, inputs?: { poti, ldr, temp } (Anfang),
 *     steps: [ { t: ms, set: { S1: true|false, …S4, poti: 0…1, ldr: 0…1, temp: °C, serial: "Text\n" } }
 *            | { t: ms, within: ms (Vorgabe 300), expect: { bar: "10100000" (LED-Leiste a…h, 1 = leuchtet, - = egal),
 *                led12: 0|1 (oder Helligkeit 0…1, ±8 %), led2: dito, lcd: ["Zeile 1", null = egal], serial: "Text" (kommt seit der letzten
 *                Erwartung in der seriellen Ausgabe vor), tone: Hz (0 = still, ±3 %) } } ] }
 * Eine Erwartung gilt, wenn sie zu irgendeinem Zeitpunkt in [t, t + within] stimmt – Programme mit etwas
 * anderem Zeitverhalten (Entprellen, delay) bestehen so trotzdem.
 */
import { compileSketch } from './esp-lang.js';
import { EspSim, BOARD } from './esp-sim.js';
import { codeScore } from './code-core.js';

const WITHIN = 300;
const MAX_MS = 120000; // höchstens 2 Minuten Simulationszeit je Prüfung
const wall = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Zeichen des LCD (HD44780, Zeichensatz A00) als Text – eigene Zeichen (0–7) als „?“. */
function lcdChar(b) {
  if (b >= 32 && b < 127) return b === 92 ? '¥' : b === 126 ? '→' : String.fromCharCode(b);
  if (b === 127) return '←';
  return { 0xdf: '°', 0xe1: 'ä', 0xef: 'ö', 0xf5: 'ü', 0xe2: 'ß', 0xe4: 'µ', 0xf4: 'Ω' }[b] || '?';
}

/** Ausgaben des Boards im Augenblick: LED-Leiste, LEDs 12/2, LCD-Text, Ton. */
export function observe(sim) {
  // Helligkeit 0…1 (PWM-Anteil bzw. Pegel); „an“ ab 50 %
  const level = (pin, activeLow) => {
    const p = sim.pins[pin];
    const pwm = sim.pwmOf(pin);
    const isOut = p.mode === 3 || p.mode === 0x13 || !!pwm;
    if (!isOut) return 0;
    const high = Math.max(0, Math.min(1, pwm ? pwm.frac : p.out));
    return activeLow ? 1 - high : high;
  };
  const lit = (pin, activeLow) => (level(pin, activeLow) >= 0.5 ? 1 : 0);
  const bar = BOARD.ledPins.map((pin) => String(lit(pin, true))).join('');
  const l = sim.lcd;
  const lcd = [0, 1].map((r) => {
    if (!l.ready) return '';
    let s = '';
    for (let c = 0; c < 16; c++) s += lcdChar(l.dd[(r ? 0x40 : 0) + ((c + l.shift + 40) % 40)]);
    return s.replace(/\s+$/, '');
  });
  return { bar, led12: lit(12, false), led2: lit(2, false), dim12: level(12, false), dim2: level(2, false), lcd, tone: sim.toneFreq() };
}

function decode(bytes) {
  try { return new TextDecoder('utf-8').decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0) & 255)).replace(/\r\n?/g, '\n'); } catch (_) { return bytes; }
}

const fmtS = (ms) => `${(ms / 1000).toLocaleString('de-DE', { maximumFractionDigits: 2 })} s`;
const show = (s) => `„${s}“`;

/** Abweichungen einer Erwartung vom beobachteten Stand (leer = stimmt). */
function mismatches(exp, obs, serial) {
  const out = [];
  if (typeof exp.bar === 'string') {
    const want = exp.bar.padEnd(8, '-');
    for (let i = 0; i < 8; i++) {
      if (want[i] !== '-' && want[i] !== obs.bar[i]) { out.push(`LED-Leiste ${want.replace(/-/g, '·')} erwartet, war ${obs.bar}`); break; }
    }
  }
  // LED 12/2: 0 bzw. 1 = aus/an; ein Wert dazwischen = Helligkeit (PWM-Anteil) mit ±8 %
  for (const pin of [12, 2]) {
    const want = exp[`led${pin}`];
    if (want == null) continue;
    const w = Number(want);
    if (w > 0 && w < 1) {
      const got = obs[`dim${pin}`];
      if (Math.abs(got - w) > 0.08) out.push(`LED ${pin} Helligkeit ${Math.round(w * 100)} % erwartet, war ${Math.round(got * 100)} %`);
    } else if (w !== obs[`led${pin}`]) out.push(`LED ${pin} ${w ? 'an' : 'aus'} erwartet`);
  }
  if (Array.isArray(exp.lcd)) {
    exp.lcd.forEach((want, r) => {
      if (want == null) return;
      const w = String(want).replace(/\s+$/, '');
      if (w !== obs.lcd[r]) out.push(`LCD Zeile ${r + 1}: ${show(w)} erwartet, war ${show(obs.lcd[r])}`);
    });
  }
  if (typeof exp.serial === 'string' && exp.serial && !serial.includes(exp.serial)) out.push(`serielle Ausgabe ${show(exp.serial.replace(/\n/g, '↵'))} fehlt`);
  if (exp.tone != null) {
    const f = Number(exp.tone) || 0;
    const ok = f === 0 ? obs.tone === 0 : Math.abs(obs.tone - f) <= f * 0.03;
    if (!ok) out.push(f === 0 ? `Lautsprecher still erwartet, war ${Math.round(obs.tone)} Hz` : `Ton ${f} Hz erwartet, war ${obs.tone ? `${Math.round(obs.tone)} Hz` : 'still'}`);
  }
  return out;
}

function applySet(sim, set) {
  for (const [k, v] of Object.entries(set || {})) {
    if (/^S[1-4]$/.test(k)) sim.input({ what: 'button', id: k, down: !!v });
    else if (k === 'poti' || k === 'ldr' || k === 'temp') sim.input({ what: k, v: Number(v) });
    else if (k === 'serial') sim.input({ what: 'serial', text: String(v) });
  }
}

class Stop extends Error {}

/** Eine Prüfung mit dem übersetzten Programm → { id, ok, msg }. */
function runOne(compiled, test, preset, make, budgetMs) {
  const id = test.id;
  let sim;
  try {
    sim = new EspSim(compiled, { board: { ...(preset.board || {}), ...(test.board || {}) }, make, inputs: { ...(preset.inputs || {}), ...(test.inputs || {}) } });
  } catch (err) {
    return { id, ok: false, msg: `Das Programm ließ sich nicht starten: ${err?.message || err}` };
  }
  const t0 = wall();
  let serialAll = '';
  let serialFrom = 0;
  const grab = () => { if (sim.serial.out) { serialAll += sim.serial.out; sim.serial.out = ''; } };
  const advance = (ms) => {
    const target = Math.min(ms, MAX_MS) * 1000;
    while (sim.now < target) {
      const r = sim.run(target, 40);
      if (r === 'error') throw new Stop(`Laufzeitfehler in Zeile ${sim.error.line}: ${sim.error.msg}`);
      if (r === 'idle' || r === 'halt') { sim.now = target; break; }
      if (r === 'pause') sim.paused = false;
      if (wall() - t0 > budgetMs) throw new Stop('Das Programm braucht zu lange (hängt es in einer Schleife?).');
    }
    grab();
  };
  const steps = (Array.isArray(test.steps) ? test.steps : []).map((s, i) => ({ ...s, i, t: Math.max(0, Number(s.t) || 0) }))
    .sort((a, b) => a.t - b.t || (a.expect ? 1 : 0) - (b.expect ? 1 : 0) || a.i - b.i);
  try {
    for (const s of steps) {
      advance(s.t);
      if (s.set) applySet(sim, s.set);
      if (!s.expect) continue;
      const within = Math.max(0, Number(s.within ?? WITHIN));
      let miss = null;
      for (let dt = 0; ; dt++) {
        if (dt) advance(s.t + dt);
        const serial = decode(serialAll.slice(serialFrom));
        miss = mismatches(s.expect, observe(sim), serial);
        if (!miss.length) { serialFrom = serialAll.length; break; }
        if (dt >= within) break;
      }
      if (miss.length) return { id, ok: false, msg: `Nach ${fmtS(s.t)}: ${miss.join('; ')}` };
    }
  } catch (err) {
    if (err instanceof Stop) return { id, ok: false, msg: err.message };
    return { id, ok: false, msg: `Interner Fehler beim Prüfen: ${err?.message || err}` };
  }
  return { id, ok: true, msg: '' };
}

/**
 * Alle Prüfungen der Vorgabe mit `code` → { ok (übersetzt), errors, items: [{ id, ok, msg }], score }.
 * make: (js) => Funktion(RT) – im Worker/Test new Function, auf dem Server in der Sandbox.
 */
export function runEspTests(code, preset = {}, { make = null, budgetMs = 4000 } = {}) {
  const tests = Array.isArray(preset.tests) ? preset.tests : [];
  const c = compileSketch(String(code || ''));
  if (!c.ok) {
    const e = c.errors[0] || { line: 0, msg: 'Fehler' };
    const msg = `Das Programm lässt sich nicht übersetzen (Zeile ${e.line}: ${e.msg}).`;
    const items = tests.map((t) => ({ id: t.id, ok: false, msg }));
    return { ok: false, errors: c.errors, items, score: espScore(preset, items) };
  }
  const items = tests.map((t) => runOne(c, t, preset, make, budgetMs));
  return { ok: true, errors: [], items, score: espScore(preset, items) };
}

/** Punkte wie im Code-Labor: { earned, total, fraction, passed, count }. */
export function espScore(preset, items) {
  return codeScore({ tests: preset?.tests || [] }, items);
}

/** Kurzbeschreibung einer Prüfung (Eingaben und Erwartungen) für Lehrkraft und Ergebnisansicht. */
export function espTestSummary(test) {
  const parts = [];
  for (const s of test?.steps || []) {
    const at = fmtS(Number(s.t) || 0);
    if (s.set) {
      for (const [k, v] of Object.entries(s.set)) {
        if (/^S[1-4]$/.test(k)) parts.push(`${at}: ${k} ${v ? 'drücken' : 'loslassen'}`);
        else if (k === 'poti' || k === 'ldr') parts.push(`${at}: ${k === 'poti' ? 'Poti' : 'Licht'} ${Math.round(Number(v) * 100)} %`);
        else if (k === 'temp') parts.push(`${at}: Temperatur ${String(v).replace('.', ',')} °C`);
        else if (k === 'serial') parts.push(`${at}: senden ${show(String(v).replace(/\n/g, '↵'))}`);
      }
    }
    if (s.expect) {
      const e = s.expect;
      const w = [];
      if (typeof e.bar === 'string') w.push(`LEDs ${e.bar.replace(/-/g, '·')}`);
      for (const pin of [12, 2]) {
        const v = e[`led${pin}`];
        if (v == null) continue;
        w.push(Number(v) > 0 && Number(v) < 1 ? `LED ${pin} ${Math.round(v * 100)} %` : `LED ${pin} ${Number(v) ? 'an' : 'aus'}`);
      }
      if (Array.isArray(e.lcd)) e.lcd.forEach((x, r) => { if (x != null) w.push(`LCD ${r + 1} ${show(x)}`); });
      if (e.serial) w.push(`Serial ${show(String(e.serial).replace(/\n/g, '↵'))}`);
      if (e.tone != null) w.push(Number(e.tone) ? `Ton ${e.tone} Hz` : 'still');
      parts.push(`${at}: erwartet ${w.join(', ') || '–'}`);
    }
  }
  return parts.join(' · ');
}
