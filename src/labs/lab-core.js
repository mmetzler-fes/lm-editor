// ==================== LABORE: KERN ====================
//
// Labore sind Bausteine im Dokument ({ type: 'lab', lab: 'zeiger', preset: {…} }), in denen Schüler
// selbst etwas aufbauen: Zeigerdiagramme, Bode-Diagramme, Ortskurven, Logikschaltungen.
// Diese Datei rechnet und zeichnet (SVG) – ohne DOM, damit der Server sie für den Druck genauso lädt wie
// der Browser (src/core/browser-module.ts in LearningModules). Importe nur als „import { … } from './…';“
// aus ebenso schlichten Geschwisterdateien (plant-core.js). Bedienung: labs.js und die *-ui.js je Labor.
// "export" nur vor function/const/class am Zeilenanfang.
//
// Stand eines Labors: `preset` (Vorgabe der Lehrkraft) und – je Schüler – `state` mit demselben Aufbau.
// labMerge() setzt beides zusammen: Was die Lehrkraft mit locked: true festlegt, gilt immer.

import { mesValidate } from './mes-core.js';
import { plantSvgParts, plantUpgrade, plantExample } from './plant-core.js';
import { plcDefault, plcOverviewSvg, hmiPrintSvg, plcHmiDb, plcVars } from './plc-core.js';
import { codeDefault, codeValidate, codeLangLabel, codeScore, checkRules, parsonsPieces, parsonsShuffled, parsonsCode } from './code-core.js';
import { rkDefault, rkMerge, rkSvg, rkValidate } from './regel-core.js';
import { strukturDefault, strukturMerge, strukturPartCount, strukturSvg, strukturValidate } from './struktur-core.js';

export const LABS = [
  { name: 'zeiger', label: 'Zeigerlabor', icon: '↗', what: 'Zeiger als komplexe Zahlen zeichnen, verschieben und berechnen' },
  { name: 'bode', label: 'Bode-Diagramm', icon: '〽', what: 'Amplituden- und Phasengang einer Übertragungsfunktion H(jω)' },
  { name: 'ortskurve', label: 'Ortskurve', icon: '⤿', what: 'Ortskurve Z(f) oder H(ω) in der komplexen Ebene' },
  { name: 'logik', label: 'Logikschaltung', icon: '&', what: 'Gatter, Flipflops und Zeitglieder verbinden, Eingänge schalten, Wahrheitstabelle, Zeitdiagramm' },
  { name: 'regelkreis', label: 'Regelungstechnik-Labor', icon: '🎛', what: 'Regelkreis aus Regler und hintereinandergeschalteten Streckengliedern mit Anlage: Sprungantworten, Reglereinstellung, Zwei- und Dreipunktregler' },
  { name: 'sps', label: 'SPS-Labor', icon: '⏭', what: 'Ablaufkette (IEC 61131-3) mit Zuordnungstabelle erstellen und simulieren' },
  { name: 'spspro', label: 'SPS-Labor Pro', icon: '🧩', what: 'Bausteine OB1, FB, FC, DB in SCL und FUP mit Anlage und HMI simulieren' },
  { name: 'struktogramm', label: 'Struktogramm / PAP', icon: '◇', what: 'Programmabläufe bauen: Struktogramm (Nassi-Shneiderman) und Programmablaufplan aus denselben Bausteinen, auch mit Lücken', group: 'it' },
  { name: 'sql', label: 'SQL-Labor', icon: '🗄', what: 'SQL-Abfragen an einer vorgegebenen Datenbank üben (MySQL-nah)', group: 'it' },
  { name: 'code', label: 'Code-Labor', icon: '⌨', what: 'Programmieren in Python oder JavaScript mit Testfällen, die das Labor selbst prüft', group: 'it' },
  { name: 'esp32', label: 'ESP32-Labor', icon: '📟', what: 'Arduino-C++ für den ESP32 auf dem Carrier-Board: Programm links, Platine rechts (LEDs, Taster, LCD, Poti, Timer, Interrupts)', group: 'it' },
  // Antworten, die die Lehrkraft bewertet (Klassenarbeit): ohne Werkzeugleiste (bare).
  { name: 'antwort', label: 'Antwortfeld', icon: '✍', what: 'Freie Antwort der Schüler (Text, Relationenmodell mit PK/FK, Code) – bewertet die Lehrkraft', group: 'answer', bare: true },
  { name: 'zeichnung', label: 'Zeichnung', icon: '📐', what: 'Zeichnung mit draw.io aus einer Vorlage (z. B. ERM) – bewertet die Lehrkraft', group: 'answer', bare: true },
];
/** Antwort-Labore: bewertet die Lehrkraft, zählen als Teil ihrer Aufgabe (doc-quiz.js taskPointsOf). */
export const ANSWER_LABS = ['antwort', 'zeichnung'];
export const ANSWER_FORMATS = ['text', 'relation', 'code'];
export const LAB_NAMES = LABS.map((l) => l.name);
export const LAB_MAX_JSON = 200000;

export class LabError extends Error {}

// ==================== Komplexe Zahlen [re, im] ====================

export const C0 = [0, 0];
export function cAdd(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
export function cSub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
export function cMul(a, b) { return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]; }
export function cDiv(a, b) {
  const d = b[0] * b[0] + b[1] * b[1];
  if (d === 0) throw new LabError('Division durch 0');
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
}
export function cAbs(a) { return Math.hypot(a[0], a[1]); }
/** Winkel in Grad (−180 … 180]. */
export function cArg(a) { return (Math.atan2(a[1], a[0]) * 180) / Math.PI; }
export function cPolar(r, deg) { const p = (deg * Math.PI) / 180; return [r * Math.cos(p), r * Math.sin(p)]; }
export function cExp(a) { const m = Math.exp(a[0]); return [m * Math.cos(a[1]), m * Math.sin(a[1])]; }
export function cLog(a) {
  if (a[0] === 0 && a[1] === 0) throw new LabError('Logarithmus von 0');
  return [Math.log(cAbs(a)), Math.atan2(a[1], a[0])];
}
export function cPow(a, b) {
  if (a[0] === 0 && a[1] === 0) return b[0] === 0 && b[1] === 0 ? [1, 0] : [0, 0];
  if (b[1] === 0 && Number.isInteger(b[0]) && Math.abs(b[0]) <= 64) {
    let r = [1, 0];
    for (let i = 0; i < Math.abs(b[0]); i++) r = cMul(r, a);
    return b[0] < 0 ? cDiv([1, 0], r) : r;
  }
  return cExp(cMul(b, cLog(a)));
}
export function cSqrt(a) { const r = Math.sqrt(cAbs(a)); const p = Math.atan2(a[1], a[0]) / 2; return [r * Math.cos(p), r * Math.sin(p)]; }
const isReal = (a) => Math.abs(a[1]) <= 1e-12 * Math.max(1, Math.abs(a[0]));
const realOf = (a, what) => {
  if (!isReal(a)) throw new LabError(`${what} braucht eine reelle Zahl`);
  return a[0];
};

// ==================== Formeln ====================
//
// 3 + j4 · 5∠30° · 10k (SI-Vorsätze p n u µ m k M G) · 0,5 oder 0.5 · u2 / z2 · R || (j*w*L) (parallel) ·
// 2^3 · abs, arg (Grad), conj, re, im, sqrt, exp, ln, lg, sin/cos/tan (Grad), polar(r; φ), par(a; b), db(x).
// Mehrere Argumente mit „;“ (das Komma ist Dezimalzeichen). Malpunkt darf fehlen: 2pi, 3(R+X), j4.

const SI = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9 };
const IDENT_START = /[A-Za-z_Ͱ-Ͽ]/;
const IDENT_CHAR = /[A-Za-z0-9_'Ͱ-Ͽ]/;

function tokenize(src) {
  const s = String(src ?? '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    const num = /^(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i));
    if (num) {
      let v = Number(num[0].replace(',', '.'));
      i += num[0].length;
      const next = s[i];
      if (next && SI[next] !== undefined && !(s[i + 1] && IDENT_CHAR.test(s[i + 1]))) { v *= SI[next]; i++; }
      out.push({ t: 'num', v, at: i });
      continue;
    }
    if (IDENT_START.test(ch)) {
      // j4, j0,5 – imaginäre Einheit mit Zahl dahinter (ein Name „j2“ ist damit nicht möglich).
      const jm = /^j(\d+(?:[.,]\d+)?)(?![A-Za-z0-9_'Ͱ-Ͽ])/.exec(s.slice(i));
      if (jm) {
        out.push({ t: 'id', v: 'j', at: i }, { t: 'num', v: Number(jm[1].replace(',', '.')), at: i + 1 });
        i += jm[0].length;
        continue;
      }
      let j = i + 1;
      while (j < s.length && IDENT_CHAR.test(s[j])) j++;
      out.push({ t: 'id', v: s.slice(i, j), at: i });
      i = j;
      continue;
    }
    const two = s.slice(i, i + 2);
    if (two === '||' || two === '/_') { out.push({ t: 'op', v: two === '||' ? '||' : '∠', at: i }); i += 2; continue; }
    // „<“ statt ∠ (steht auf jeder Tastatur): 10<120 = 10∠120°.
    if (s[i] === '<') { out.push({ t: 'op', v: '∠', at: i }); i++; continue; }
    if ('+-−*/^()∠°;,·×∥'.includes(ch)) {
      // Ein Komma ohne Ziffer dahinter trennt Werte wie „;“ (polar(10, 30)).
      const v = ch === '−' ? '-' : ch === '·' || ch === '×' ? '*' : ch === '∥' ? '||' : ch === ',' ? ';' : ch;
      out.push({ t: 'op', v, at: i });
      i++;
      continue;
    }
    throw new LabError(`Unbekanntes Zeichen „${ch}“`);
  }
  return out;
}

const FUNCS = {
  abs: [1, (a) => [cAbs(a), 0]], betrag: [1, (a) => [cAbs(a), 0]],
  arg: [1, (a) => [cArg(a), 0]], winkel: [1, (a) => [cArg(a), 0]],
  conj: [1, (a) => [a[0], -a[1]]], re: [1, (a) => [a[0], 0]], im: [1, (a) => [a[1], 0]],
  sqrt: [1, cSqrt], wurzel: [1, cSqrt], exp: [1, cExp], ln: [1, cLog],
  lg: [1, (a) => { const l = cLog(a); return [l[0] / Math.LN10, l[1] / Math.LN10]; }],
  log: [1, (a) => { const l = cLog(a); return [l[0] / Math.LN10, l[1] / Math.LN10]; }],
  sin: [1, (a) => [Math.sin((realOf(a, 'sin') * Math.PI) / 180), 0]],
  cos: [1, (a) => [Math.cos((realOf(a, 'cos') * Math.PI) / 180), 0]],
  tan: [1, (a) => [Math.tan((realOf(a, 'tan') * Math.PI) / 180), 0]],
  atan: [1, (a) => [(Math.atan(realOf(a, 'atan')) * 180) / Math.PI, 0]],
  // Umkehrfunktionen in Grad (wie sin/cos): asin(0,5) = 30.
  asin: [1, (a) => [(Math.asin(Math.max(-1, Math.min(1, realOf(a, 'asin')))) * 180) / Math.PI, 0]],
  acos: [1, (a) => [(Math.acos(Math.max(-1, Math.min(1, realOf(a, 'acos')))) * 180) / Math.PI, 0]],
  arcsin: [1, (a) => [(Math.asin(Math.max(-1, Math.min(1, realOf(a, 'arcsin')))) * 180) / Math.PI, 0]],
  arccos: [1, (a) => [(Math.acos(Math.max(-1, Math.min(1, realOf(a, 'arccos')))) * 180) / Math.PI, 0]],
  arctan: [1, (a) => [(Math.atan(realOf(a, 'arctan')) * 180) / Math.PI, 0]],
  polar: [2, (r, p) => cPolar(realOf(r, 'polar'), realOf(p, 'polar'))],
  par: [-1, (...xs) => cDiv([1, 0], xs.reduce((s, x) => cAdd(s, cDiv([1, 0], x)), [0, 0]))],
  db: [1, (a) => [20 * Math.log10(cAbs(a)), 0]],
};
const CONSTS = { pi: [Math.PI, 0], π: [Math.PI, 0], j: [0, 1], i: [0, 1], e: [Math.E, 0] };

/** Formel → Baum. Wirft LabError mit verständlicher Meldung. */
export function parseExpr(src) {
  const toks = tokenize(src);
  let k = 0;
  const peek = () => toks[k];
  const isOp = (v) => peek()?.t === 'op' && peek().v === v;
  const take = (v) => { if (isOp(v)) { k++; return true; } return false; };
  const fail = (msg) => { throw new LabError(msg); };
  const startsOperand = () => { const t = peek(); return t && (t.t === 'num' || t.t === 'id' || (t.t === 'op' && t.v === '(')); };

  function primary() {
    const t = peek();
    if (!t) fail('Formel endet zu früh');
    if (t.t === 'num') { k++; return { n: [t.v, 0] }; }
    if (t.t === 'id') {
      k++;
      if (isOp('(')) {
        k++;
        const args = [];
        if (!isOp(')')) {
          do args.push(par()); while (take(';'));
        }
        if (!take(')')) fail(`„)“ fehlt nach ${t.v}(…`);
        const f = FUNCS[t.v.toLowerCase()];
        if (!f) fail(`Unbekannte Funktion „${t.v}“`);
        if (f[0] >= 0 && args.length !== f[0]) fail(`${t.v} braucht ${f[0]} Wert${f[0] === 1 ? '' : 'e'} (getrennt mit „;“)`);
        if (f[0] < 0 && args.length < 2) fail(`${t.v} braucht mindestens 2 Werte (getrennt mit „;“)`);
        return { f: t.v.toLowerCase(), args };
      }
      return { v: t.v };
    }
    if (take('(')) {
      const e = par();
      if (!take(')')) fail('„)“ fehlt');
      return e;
    }
    fail(`„${t.v}“ steht hier falsch`);
  }
  function postfix() {
    const e = primary();
    take('°');
    return e;
  }
  function angle() {
    const e = postfix();
    if (take('∠')) return { op: '∠', a: e, b: unary() };
    return e;
  }
  function power() {
    const e = angle();
    if (take('^')) return { op: '^', a: e, b: unary() };
    return e;
  }
  function unary() {
    if (take('-')) return { op: 'neg', a: unary() };
    if (take('+')) return unary();
    return power();
  }
  function mul() {
    let e = unary();
    for (;;) {
      if (take('*')) e = { op: '*', a: e, b: unary() };
      else if (take('/')) e = { op: '/', a: e, b: unary() };
      else if (startsOperand()) e = { op: '*', a: e, b: unary() };
      else return e;
    }
  }
  function add() {
    let e = mul();
    for (;;) {
      if (take('+')) e = { op: '+', a: e, b: mul() };
      else if (take('-')) e = { op: '-', a: e, b: mul() };
      else return e;
    }
  }
  function par() {
    let e = add();
    while (take('||')) e = { op: '||', a: e, b: add() };
    return e;
  }
  if (!toks.length) fail('Formel ist leer');
  const tree = par();
  if (k < toks.length) fail(`„${toks[k].v}“ steht hier falsch`);
  return tree;
}

/** Namen, die eine Formel braucht (ohne Funktionen und Konstanten j, pi …). */
export function exprNames(tree, out = new Set()) {
  if (!tree) return out;
  if (tree.v !== undefined) out.add(tree.v);
  if (tree.a) exprNames(tree.a, out);
  if (tree.b) exprNames(tree.b, out);
  (tree.args || []).forEach((x) => exprNames(x, out));
  return out;
}

function lookup(env, name) {
  if (Object.prototype.hasOwnProperty.call(env, name)) return env[name];
  const lower = name.toLowerCase();
  const hits = Object.keys(env).filter((n) => n.toLowerCase() === lower);
  if (hits.length === 1) return env[hits[0]];
  if (name === 'ω' || name === 'omega') return lookup(env, 'w');
  if (CONSTS[name]) return CONSTS[name];
  throw new LabError(`„${name}“ ist unbekannt`);
}

export function evalTree(tree, env = {}) {
  if (tree.n) return tree.n;
  if (tree.v !== undefined) return lookup(env, tree.v);
  if (tree.f) {
    const args = tree.args.map((a) => evalTree(a, env));
    return FUNCS[tree.f][1](...args);
  }
  const a = evalTree(tree.a, env);
  if (tree.op === 'neg') return [-a[0], -a[1]];
  const b = evalTree(tree.b, env);
  switch (tree.op) {
    case '+': return cAdd(a, b);
    case '-': return cSub(a, b);
    case '*': return cMul(a, b);
    case '/': return cDiv(a, b);
    case '^': return cPow(a, b);
    case '∠': return cMul(a, cPolar(1, realOf(b, '∠')));
    case '||': return cDiv(cMul(a, b), cAdd(a, b));
    default: throw new LabError('Unbekannte Rechenart');
  }
}

/** Formel ausrechnen; `env`: { name: [re, im] }. */
export function evalExpr(src, env = {}) {
  const v = evalTree(parseExpr(src), env);
  if (!Number.isFinite(v[0]) || !Number.isFinite(v[1])) throw new LabError('Ergebnis ist unendlich groß');
  return v;
}

// ==================== Zahlen schreiben ====================

/** Deutsche Schreibweise mit `digits` gültigen Stellen, ohne überflüssige Nullen. */
export function fmtNum(x, digits = 4) {
  if (!Number.isFinite(x)) return x > 0 ? '∞' : x < 0 ? '−∞' : '–';
  if (Math.abs(x) < 1e-12) return '0';
  let s;
  const ax = Math.abs(x);
  if (ax >= 1e6 || ax < 1e-3) {
    const [m, e] = x.toExponential(digits - 1).split('e');
    s = `${m.replace(/\.?0+$/, '')}·10^${Number(e)}`;
  } else {
    s = Number(x.toPrecision(digits)).toString();
    if (/e/.test(s)) s = x.toFixed(6);
    if (s.includes('.')) s = s.replace(/\.?0+$/, '');
  }
  return s.replace('.', ',').replace(/^-/, '−');
}

const PREFIXES = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']];
/** 0,0123 A → „12,3 mA“; ohne Einheit „12,3m“. */
export function siFmt(x, unit = '', digits = 4) {
  if (!Number.isFinite(x) || x === 0) return `${fmtNum(x, digits)}${unit ? ` ${unit}` : ''}`;
  const ax = Math.abs(x);
  const [f, p] = PREFIXES.find(([v]) => ax >= v * 0.9995) || PREFIXES[PREFIXES.length - 1];
  const num = fmtNum(x / f, digits);
  return unit ? `${num} ${p}${unit}` : `${num}${p}`;
}

/** Komplexe Zahl: „3 + j4 V“ (kart) oder „5 V ∠ 53,13°“ (polar). */
export function fmtCx(c, unit = '', mode = 'kart', digits = 4) {
  if (!c) return '–';
  const u = unit ? ` ${unit}` : '';
  if (mode === 'polar') return `${fmtNum(cAbs(c), digits)}${u} ∠ ${fmtNum(cAbs(c) ? cArg(c) : 0, digits)}°`;
  const re = Math.abs(c[0]) < 1e-12 * Math.max(1, Math.abs(c[1])) ? 0 : c[0];
  const im = Math.abs(c[1]) < 1e-12 * Math.max(1, Math.abs(c[0])) ? 0 : c[1];
  if (!im) return `${fmtNum(re, digits)}${u}`;
  const ims = `j${fmtNum(Math.abs(im), digits)}`;
  if (!re) return `${im < 0 ? '−' : ''}${ims}${u}`;
  return `${unit ? '(' : ''}${fmtNum(re, digits)} ${im < 0 ? '−' : '+'} ${ims}${unit ? ')' : ''}${u}`;
}

// ==================== Gemeinsames fürs Zeichnen ====================

export const LAB_COLORS = ['#d62728', '#1f77b4', '#2ca02c', '#9467bd', '#ff7f0e', '#17becf', '#8c564b', '#e377c2', '#000000'];
const colorOk = (c) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);
const color = (c, i = 0) => (colorOk(c) ? c : LAB_COLORS[i % LAB_COLORS.length]);
const escX = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r3 = (v) => Math.round(v * 1000) / 1000;
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const FONT = 'font-family="Liberation Sans, Arial, sans-serif"';

function svgOpen(w, h) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${r3(w)}cm" height="${r3(h)}cm" viewBox="0 0 ${r3(w)} ${r3(h)}">`
    + `<rect x="0" y="0" width="${r3(w)}" height="${r3(h)}" fill="#ffffff"/>`;
}
function text(x, y, s, { size = 0.38, fill = '#222', anchor = 'start', bold = false } = {}) {
  return `<text x="${r3(x)}" y="${r3(y)}" font-size="${size}" ${FONT} fill="${fill}" text-anchor="${anchor}"${bold ? ' font-weight="bold"' : ''}>${escX(s)}</text>`;
}
function line(x1, y1, x2, y2, stroke, w, extra = '') {
  return `<line x1="${r3(x1)}" y1="${r3(y1)}" x2="${r3(x2)}" y2="${r3(y2)}" stroke="${stroke}" stroke-width="${r3(w)}"${extra}/>`;
}
/** Pfeil von (x1,y1) nach (x2,y2): Linie bis vor die Spitze, Spitze als Dreieck (LibreOffice kennt keine Marker). */
function arrow(x1, y1, x2, y2, stroke, w, head = null) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return '';
  const hl = Math.min(head ?? 0.22 + 2.2 * w, len * 0.6);
  const hw = hl * 0.42;
  const ux = dx / len;
  const uy = dy / len;
  const bx = x2 - ux * hl;
  const by = y2 - uy * hl;
  return line(x1, y1, bx + ux * 0.01, by + uy * 0.01, stroke, w, ' stroke-linecap="round"')
    + `<polygon points="${r3(x2)},${r3(y2)} ${r3(bx - uy * hw)},${r3(by + ux * hw)} ${r3(bx + uy * hw)},${r3(by - ux * hw)}" fill="${stroke}"/>`;
}
/** „Schöne“ Schrittweite für etwa `n` Teilungen. */
export function niceStep(range, n = 8) {
  const raw = Math.abs(range) / n || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/** Parameter (R = 1k …) der Reihe nach ausrechnen; Fehler je Name. */
function paramEnv(params, base = {}) {
  const env = { ...base };
  const errors = {};
  for (const p of Array.isArray(params) ? params : []) {
    const name = String(p?.name ?? '').trim();
    if (!name) continue;
    try { env[name] = evalExpr(String(p.value ?? ''), env); } catch (e) { errors[name] = e.message; }
  }
  return { env, errors };
}

// ==================== Zeigerlabor ====================

export const ZEIGER_UNITS = ['V', 'A', 'Ω', 'VA', 'W', 'var', 'S', ''];
export const ZEIGER_WIDTHS = { f: 0.025, m: 0.045, d: 0.075 };
/** Einheit nach dem Anfangsbuchstaben: u → V, i → A, z/r/x → Ω, s → VA, p → W, q → var, y/g/b → S. */
export function guessUnit(name) {
  const c = String(name || '').trim()[0]?.toLowerCase();
  return { u: 'V', i: 'A', z: 'Ω', r: 'Ω', x: 'Ω', s: 'VA', p: 'W', q: 'var', y: 'S', g: 'S', b: 'S' }[c] ?? '';
}

export function zeigerDefault() {
  return {
    xmin: -1, xmax: 13, ymin: -4.5, ymax: 4.5, grid: 0.5,
    scales: { V: 2, A: 0.5 },
    items: [
      { id: 'u', name: 'U', unit: 'V', value: [16, 0], x0: 0, y0: 0, color: '#d62728', width: 'm', locked: true },
      { id: 'i', name: 'I', unit: 'A', value: [1.5, -1.2], x0: 0, y0: 0, color: '#1f77b4', width: 'm' },
    ],
  };
}

/** Werte und Lage aller Zeiger: Formeln ausrechnen, Anfang an der Spitze eines anderen („anchor“). */
export function zeigerResolve(state) {
  const items = Array.isArray(state?.items) ? state.items : [];
  const scales = state?.scales || {};
  const byName = new Map(items.map((it) => [String(it.name ?? '').trim(), it]));
  const vals = new Map();
  const errs = new Map();
  const busy = new Set();
  const valueOf = (it) => {
    if (vals.has(it.id)) return vals.get(it.id);
    if (errs.has(it.id)) throw new LabError(errs.get(it.id));
    let v = null;
    if (typeof it.expr === 'string' && it.expr.trim()) {
      if (busy.has(it.id)) throw new LabError(`„${it.name}“ hängt von sich selbst ab`);
      busy.add(it.id);
      try {
        const tree = parseExpr(it.expr);
        const env = {};
        for (const n of exprNames(tree)) {
          const dep = byName.get(n) || [...byName.entries()].find(([k]) => k.toLowerCase() === n.toLowerCase())?.[1];
          if (dep && dep !== it) env[n] = valueOf(dep);
        }
        v = evalTree(tree, env);
        if (!Number.isFinite(v[0]) || !Number.isFinite(v[1])) throw new LabError('Ergebnis ist unendlich groß');
      } catch (e) {
        errs.set(it.id, e.message);
        throw e;
      } finally {
        busy.delete(it.id);
      }
    } else {
      v = Array.isArray(it.value) ? [num(it.value[0], 0), num(it.value[1], 0)] : [0, 0];
    }
    vals.set(it.id, v);
    return v;
  };
  for (const it of items) { try { valueOf(it); } catch (e) { if (!errs.has(it.id)) errs.set(it.id, e.message); } }
  const scaleOf = (unit) => {
    const s = Number(scales[unit ?? '']);
    return s > 0 ? s : 1;
  };
  const byId = new Map(items.map((it) => [it.id, it]));
  const starts = new Map();
  const startOf = (it, depth = 0) => {
    if (starts.has(it.id)) return starts.get(it.id);
    let s = [num(it.x0, 0), num(it.y0, 0)];
    const a = it.anchor ? byId.get(it.anchor) : null;
    if (a && a !== it && depth < 50 && vals.has(a.id)) {
      const as = startOf(a, depth + 1);
      const v = vals.get(a.id);
      const k = scaleOf(a.unit);
      s = [as[0] + v[0] / k, as[1] + v[1] / k];
    }
    starts.set(it.id, s);
    return s;
  };
  return items.map((it) => {
    const val = vals.get(it.id) || null;
    const start = startOf(it);
    const k = scaleOf(it.unit);
    const tip = val ? [start[0] + val[0] / k, start[1] + val[1] / k] : start;
    return { ...it, val, err: errs.get(it.id) || null, start, tip, scale: k };
  });
}

/**
 * Griffe eines gewählten Zeigers (in cm wie start/tip): ✥ in der Mitte verschiebt, ⟳ hinter der
 * Spitze dreht um den Anfang (der Betrag bleibt).
 */
export function zeigerHandles(r) {
  const dx = r.tip[0] - r.start[0];
  const dy = r.tip[1] - r.start[1];
  const len = Math.hypot(dx, dy) || 1;
  return { move: [r.start[0] + dx / 2, r.start[1] + dy / 2], rotate: [r.tip[0] + (dx / len) * 0.55, r.tip[1] + (dy / len) * 0.55] };
}

export function zeigerSvg(state, { selected = null, handles = false } = {}) {
  const st = { ...zeigerDefault(), ...(state || {}) };
  const xmin = num(st.xmin, -1);
  const xmax = Math.max(num(st.xmax, 13), xmin + 2);
  const ymin = num(st.ymin, -4.5);
  const ymax = Math.max(num(st.ymax, 4.5), ymin + 2);
  const grid = Math.min(Math.max(num(st.grid, 0.5), 0.2), 2);
  const W = xmax - xmin;
  const H = ymax - ymin;
  const X = (x) => x - xmin;
  const Y = (y) => ymax - y;
  let s = svgOpen(W, H);
  for (let x = Math.ceil(xmin / grid) * grid; x <= xmax + 1e-9; x += grid) s += line(X(x), 0, X(x), H, '#8fbbe0', Math.abs(x % 1) < 1e-9 ? 0.016 : 0.01);
  for (let y = Math.ceil(ymin / grid) * grid; y <= ymax + 1e-9; y += grid) s += line(0, Y(y), W, Y(y), '#8fbbe0', Math.abs(y % 1) < 1e-9 ? 0.016 : 0.01);
  if (ymin < 0 && ymax > 0) s += arrow(0, Y(0), W - 0.05, Y(0), '#555', 0.02, 0.22) + text(W - 0.15, Y(0) + 0.45, 'Re', { size: 0.32, fill: '#555', anchor: 'end' });
  if (xmin < 0 && xmax > 0) s += arrow(X(0), H, X(0), 0.05, '#555', 0.02, 0.22) + text(X(0) + 0.15, 0.4, 'Im', { size: 0.32, fill: '#555' });
  const res = zeigerResolve(st);
  res.forEach((it, i) => {
    if (it.show === false || !it.val) return;
    const c = color(it.color, i);
    const w = ZEIGER_WIDTHS[it.width] ?? ZEIGER_WIDTHS.m;
    const [x1, y1] = [X(it.start[0]), Y(it.start[1])];
    const [x2, y2] = [X(it.tip[0]), Y(it.tip[1])];
    if (selected === it.id) s += line(x1, y1, x2, y2, '#ffd54f', w + 0.16, ' stroke-linecap="round" opacity="0.7"');
    s += arrow(x1, y1, x2, y2, c, w);
    if (selected === it.id && handles) {
      const hd = zeigerHandles(it);
      const knob = ([hx, hy], sym, title) => `<g class="lab-handle"><title>${title}</title><circle cx="${r3(X(hx))}" cy="${r3(Y(hy))}" r="0.2" fill="#ffffff" stroke="#1d4ed8" stroke-width="0.03"/>`
        + `<text x="${r3(X(hx))}" y="${r3(Y(hy) + 0.1)}" font-size="0.28" text-anchor="middle" fill="#1d4ed8">${sym}</text></g>`;
      s += knob(hd.move, '✥', 'Verschieben') + knob(hd.rotate, '⟳', 'Drehen um den Anfang');
    }
    // Name an der Spitze, etwas seitlich (unterstrichen wie komplexe Größen in der E-Technik).
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const lx = x1 + dx * 0.78 + nx * 0.32;
    const ly = y1 + dy * 0.78 + ny * 0.32 + 0.13;
    const name = String(it.name ?? '');
    // U_R oder U_{R1}: Index tiefgestellt wie in der Formelsammlung, unterstrichen nur das Formelzeichen.
    const sub = /^([^_\s]+)_\{?([^{}\s]+)\}?$/.exec(name);
    if (sub) {
      const bw = sub[1].length * 0.22;
      const tw = bw + sub[2].length * 0.16;
      const x0 = lx - tw / 2;
      s += `<text x="${r3(x0)}" y="${r3(ly)}" font-size="0.4" ${FONT} fill="${c}" font-weight="bold">${escX(sub[1])}<tspan dy="0.12" font-size="0.28">${escX(sub[2])}</tspan></text>`
        + line(x0, ly + 0.07, x0 + bw, ly + 0.07, c, 0.022);
    } else if (name) {
      const tw = name.length * 0.22;
      s += text(lx, ly, name, { size: 0.4, fill: c, anchor: 'middle', bold: true })
        + line(lx - tw / 2, ly + 0.07, lx + tw / 2, ly + 0.07, c, 0.022);
    }
  });
  // Maßstab je Einheit der gezeigten Zeiger.
  const units = [...new Set(res.filter((it) => it.show !== false && it.val).map((it) => it.unit ?? ''))];
  if (units.length) {
    const lines = units.map((u) => `1 cm ≙ ${fmtNum(res.find((it) => (it.unit ?? '') === u).scale)}${u ? ` ${u}` : ''}`);
    const bw = Math.max(...lines.map((l) => l.length)) * 0.17 + 0.3;
    const bh = lines.length * 0.42 + 0.2;
    s += `<rect x="0.1" y="${r3(H - bh - 0.1)}" width="${r3(bw)}" height="${r3(bh)}" fill="#ffffff" fill-opacity="0.85" stroke="#999" stroke-width="0.012"/>`;
    lines.forEach((l, i) => { s += text(0.25, H - bh + 0.25 + i * 0.42, l, { size: 0.3, fill: '#333' }); });
  }
  return `${s}</svg>`;
}

// ==================== Bode-Diagramm ====================

export function bodeDefault() {
  return {
    params: [{ name: 'R', value: '1k' }, { name: 'C', value: '100n' }],
    curves: [{ id: 'h1', name: 'H', expr: '1/(1 + j*w*R*C)', color: '#1f77b4' }],
    fmin: 10, fmax: 100000, dbmin: -60, dbmax: 10, phase: true, mark3db: true,
  };
}

/** Frequenzgang je Kurve: Punkte { f, db, ph } (Phase stetig fortgesetzt). */
export function bodeEval(state, n = 240) {
  const st = { ...bodeDefault(), ...(state || {}) };
  const fmin = Math.max(num(st.fmin, 10), 1e-6);
  const fmax = Math.max(num(st.fmax, 1e5), fmin * 1.01);
  const { env, errors } = paramEnv(st.params);
  const curves = (Array.isArray(st.curves) ? st.curves : []).map((c, i) => {
    const out = { ...c, color: color(c.color, i), pts: [], err: null };
    try {
      const tree = parseExpr(c.expr);
      let last = null;
      for (let k = 0; k <= n; k++) {
        const f = fmin * (fmax / fmin) ** (k / n);
        const w = 2 * Math.PI * f;
        const h = evalTree(tree, { ...env, f: [f, 0], w: [w, 0], s: [0, w] });
        let ph = cArg(h);
        if (last !== null) while (ph - last > 180) ph -= 360;
        if (last !== null) while (ph - last < -180) ph += 360;
        last = ph;
        out.pts.push({ f, db: 20 * Math.log10(cAbs(h)), ph, h });
      }
    } catch (e) {
      out.err = e.message;
      out.pts = [];
    }
    return out;
  });
  return { fmin, fmax, curves, paramErrors: errors };
}

/** Polylinie in einem Rechteck – Stücke außerhalb (oben/unten) werden am Rand abgeschnitten. */
function clippedPolylines(pts, top, bottom, stroke, w) {
  let s = '';
  let seg = [];
  const flush = () => {
    if (seg.length > 1) s += `<polyline points="${seg.map(([x, y]) => `${r3(x)},${r3(y)}`).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linejoin="round"/>`;
    seg = [];
  };
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    const inside = Number.isFinite(y) && y >= top && y <= bottom;
    const prev = pts[i - 1];
    if (prev && Number.isFinite(prev[1]) && Number.isFinite(y)) {
      const pIn = prev[1] >= top && prev[1] <= bottom;
      if (pIn !== inside) {
        const edge = (inside ? prev[1] : y) < top ? top : bottom;
        const t = (edge - prev[1]) / (y - prev[1]);
        seg.push([prev[0] + (x - prev[0]) * t, edge]);
        if (!inside) flush();
      }
    }
    if (inside) seg.push([x, y]);
  }
  flush();
  return s;
}

function logTicks(fmin, fmax) {
  const major = [];
  const minor = [];
  for (let e = Math.floor(Math.log10(fmin)); e <= Math.ceil(Math.log10(fmax)); e++) {
    for (let m = 1; m <= 9; m++) {
      const f = m * 10 ** e;
      if (f < fmin * 0.9999 || f > fmax * 1.0001) continue;
      (m === 1 ? major : minor).push(f);
    }
  }
  return { major, minor };
}

/** Lage des Diagramms (cm) – die Bedienung rechnet damit die Frequenz unter dem Zeiger aus. */
export const BODE_GEOM = { L: 1.7, R: 0.4, W: 16 };

/** Werte aller Kurven bei der Frequenz f: [{ name, color, h, db, ph }] (Phase −180 … 180). */
export function bodeAt(state, f) {
  const st = { ...bodeDefault(), ...(state || {}) };
  const { env } = paramEnv(st.params);
  const w = 2 * Math.PI * f;
  return (Array.isArray(st.curves) ? st.curves : []).map((c, i) => {
    try {
      const hv = evalExpr(c.expr, { ...env, f: [f, 0], w: [w, 0], s: [0, w] });
      return { name: c.name, color: color(c.color, i), h: hv, db: 20 * Math.log10(cAbs(hv)), ph: cArg(hv), show: c.show };
    } catch (e) {
      return { name: c.name, color: color(c.color, i), err: e.message, show: c.show };
    }
  });
}

export function bodeSvg(state, { cursor = null } = {}) {
  const st = { ...bodeDefault(), ...(state || {}) };
  const data = bodeEval(st);
  const { L, R, W } = BODE_GEOM;
  const pw = W - L - R;
  const magH = 5.6;
  const phH = st.phase === false ? 0 : 4;
  const gap = phH ? 0.9 : 0;
  const top = 0.6;
  const H = top + magH + gap + phH + 1.0;
  const lx = (f) => L + (Math.log10(f / data.fmin) / Math.log10(data.fmax / data.fmin)) * pw;
  let dbmin = num(st.dbmin, -60);
  let dbmax = num(st.dbmax, 10);
  if (dbmax <= dbmin) dbmax = dbmin + 10;
  const dy = (db) => top + ((dbmax - db) / (dbmax - dbmin)) * magH;
  const phs = data.curves.flatMap((c) => c.pts.map((p) => p.ph));
  let phmin = Number.isFinite(st.phmin) ? st.phmin : phs.length ? Math.floor(Math.min(...phs, 0) / 45) * 45 : -90;
  let phmax = Number.isFinite(st.phmax) ? st.phmax : phs.length ? Math.ceil(Math.max(...phs, 0) / 45) * 45 : 0;
  if (phmax - phmin < 90) { phmin = Math.min(phmin, phmax - 90); }
  const p0 = top + magH + gap;
  const py = (ph) => p0 + ((phmax - ph) / (phmax - phmin)) * phH;
  let s = svgOpen(W, H);
  const { major, minor } = logTicks(data.fmin, data.fmax);
  const panel = (y0, h) => {
    let g = '';
    for (const f of minor) g += line(lx(f), y0, lx(f), y0 + h, '#d6e4f0', 0.012);
    for (const f of major) g += line(lx(f), y0, lx(f), y0 + h, '#9ab', 0.018);
    g += `<rect x="${L}" y="${r3(y0)}" width="${r3(pw)}" height="${r3(h)}" fill="none" stroke="#555" stroke-width="0.022"/>`;
    return g;
  };
  // Betrag
  s += panel(top, magH);
  const dbStep = niceStep(dbmax - dbmin, 7) < 10 ? niceStep(dbmax - dbmin, 7) : Math.round(niceStep(dbmax - dbmin, 7) / 10) * 10;
  for (let db = Math.ceil(dbmin / dbStep) * dbStep; db <= dbmax + 1e-9; db += dbStep) {
    s += line(L, dy(db), L + pw, dy(db), db === 0 ? '#777' : '#c8d6e3', db === 0 ? 0.02 : 0.012);
    s += text(L - 0.12, dy(db) + 0.11, fmtNum(db), { size: 0.3, anchor: 'end', fill: '#444' });
  }
  s += text(0.15, top - 0.18, '|H| in dB', { size: 0.32, fill: '#333' });
  if (st.mark3db !== false && -3 > dbmin && -3 < dbmax) {
    s += line(L, dy(-3), L + pw, dy(-3), '#e15759', 0.016, ' stroke-dasharray="0.15,0.1"');
    s += text(L + pw - 0.08, dy(-3) - 0.08, '−3 dB', { size: 0.26, fill: '#e15759', anchor: 'end' });
  }
  data.curves.forEach((c) => {
    if (c.show === false || !c.pts.length) return;
    s += clippedPolylines(c.pts.map((p) => [lx(p.f), dy(p.db)]), top, top + magH, c.color, 0.045);
  });
  // Phase
  if (phH) {
    s += panel(p0, phH);
    const phStep = phmax - phmin > 270 ? 90 : 45;
    for (let ph = Math.ceil(phmin / phStep) * phStep; ph <= phmax + 1e-9; ph += phStep) {
      s += line(L, py(ph), L + pw, py(ph), ph === 0 ? '#777' : '#c8d6e3', ph === 0 ? 0.02 : 0.012);
      s += text(L - 0.12, py(ph) + 0.11, `${fmtNum(ph)}°`, { size: 0.3, anchor: 'end', fill: '#444' });
    }
    s += text(0.15, p0 - 0.18, 'φ in °', { size: 0.32, fill: '#333' });
    data.curves.forEach((c) => {
      if (c.show === false || !c.pts.length) return;
      s += clippedPolylines(c.pts.map((p) => [lx(p.f), py(p.ph)]), p0, p0 + phH, c.color, 0.045);
    });
  }
  const bottom = phH ? p0 + phH : top + magH;
  for (const f of major) s += text(lx(f), bottom + 0.42, siFmt(f, '', 3), { size: 0.3, anchor: 'middle', fill: '#444' });
  s += text(L + pw, bottom + 0.85, 'f in Hz', { size: 0.32, anchor: 'end', fill: '#333' });
  // Legende
  const shown = data.curves.filter((c) => c.show !== false && c.pts.length);
  shown.forEach((c, i) => {
    const x = L + 0.25 + i * 2.6;
    s += line(x, 0.32, x + 0.5, 0.32, c.color, 0.06) + text(x + 0.62, 0.43, c.name || `H${i + 1}`, { size: 0.32, fill: c.color, bold: true });
  });
  if (cursor && cursor > data.fmin && cursor < data.fmax) {
    s += line(lx(cursor), top, lx(cursor), bottom, '#333', 0.016, ' stroke-dasharray="0.1,0.08"');
  }
  return `${s}</svg>`;
}

// ==================== Ortskurve ====================

export function ortskurveDefault() {
  return {
    params: [{ name: 'R', value: '1k' }, { name: 'C', value: '1µ' }],
    curves: [{ id: 'z1', name: 'Z', expr: 'R || 1/(j*w*C)', color: '#1f77b4' }],
    var: 'f', from: 10, to: 10000, log: true, unit: 'Ω', cursor: null, marks: true,
  };
}

/** Werte des Laufparameters: logarithmisch oder linear. */
function sweep(from, to, log, n) {
  const out = [];
  for (let k = 0; k <= n; k++) out.push(log && from > 0 && to > 0 ? from * (to / from) ** (k / n) : from + ((to - from) * k) / n);
  return out;
}

/** Umgebung für den Laufparameter: f ↔ w (ω) ↔ s = jω. */
function sweepEnv(env, name, t) {
  const e = { ...env, [name]: [t, 0] };
  if (name === 'f') { e.w = [2 * Math.PI * t, 0]; e.s = [0, 2 * Math.PI * t]; }
  if (name === 'w' || name === 'ω') { e.w = [t, 0]; e.f = [t / (2 * Math.PI), 0]; e.s = [0, t]; }
  return e;
}

export function ortskurveEval(state, n = 300) {
  const st = { ...ortskurveDefault(), ...(state || {}) };
  const name = String(st.var || 'f').trim() || 'f';
  const from = num(st.from, 1);
  const to = num(st.to, 1000);
  const log = st.log !== false && from > 0 && to > 0;
  const { env, errors } = paramEnv(st.params);
  const ts = sweep(from, to, log, n);
  const curves = (Array.isArray(st.curves) ? st.curves : []).map((c, i) => {
    const out = { ...c, color: color(c.color, i), pts: [], err: null };
    try {
      const tree = parseExpr(c.expr);
      for (const t of ts) {
        const z = evalTree(tree, sweepEnv(env, name, t));
        if (Number.isFinite(z[0]) && Number.isFinite(z[1])) out.pts.push({ t, z });
      }
    } catch (e) {
      out.err = e.message;
      out.pts = [];
    }
    return out;
  });
  const valueAt = (c, t) => {
    try { return evalTree(parseExpr(c.expr), sweepEnv(env, name, t)); } catch (_) { return null; }
  };
  return { name, from, to, log, curves, paramErrors: errors, valueAt };
}

/** Beschriftete Punkte: Dekaden (1, 2, 5 …) bzw. glatte Schritte. */
function markValues(from, to, log) {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  if (log && lo > 0) {
    const out = [];
    for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) {
      for (const m of [1, 2, 5]) { const v = m * 10 ** e; if (v >= lo * 0.9999 && v <= hi * 1.0001) out.push(v); }
    }
    return out.length > 10 ? out.filter((v) => /^1/.test(v.toExponential())) : out;
  }
  const step = niceStep(hi - lo, 6);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9 * step; v += step) out.push(v);
  return out;
}

export function ortskurveSvg(state) {
  const st = { ...ortskurveDefault(), ...(state || {}) };
  const data = ortskurveEval(st);
  const all = data.curves.flatMap((c) => (c.show === false ? [] : c.pts.map((p) => p.z)));
  // Sichtbereich: fest (xmin …) oder aus den Punkten samt Ursprung, gleicher Maßstab in beide Richtungen.
  let xmin; let xmax; let ymin; let ymax;
  if ([st.xmin, st.xmax, st.ymin, st.ymax].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    ({ xmin, xmax, ymin, ymax } = st);
  } else {
    const clampAbs = (vals) => {
      const sorted = vals.map(Math.abs).sort((a, b) => a - b);
      return sorted.length ? sorted[Math.floor(sorted.length * 0.97)] * 1.05 : 1;
    };
    const lim = Math.max(clampAbs(all.map((z) => z[0])), clampAbs(all.map((z) => z[1]))) || 1;
    xmin = Math.min(0, ...all.map((z) => z[0]).filter((v) => Math.abs(v) <= lim));
    xmax = Math.max(0, ...all.map((z) => z[0]).filter((v) => Math.abs(v) <= lim));
    ymin = Math.min(0, ...all.map((z) => z[1]).filter((v) => Math.abs(v) <= lim));
    ymax = Math.max(0, ...all.map((z) => z[1]).filter((v) => Math.abs(v) <= lim));
    const span = Math.max(xmax - xmin, ymax - ymin) || 1;
    const pad = span * 0.08;
    xmin -= pad; xmax += pad; ymin -= pad; ymax += pad;
  }
  const W = 15;
  const L = 0.4;
  const plotW = W - 2 * L;
  // Gleicher Maßstab in beide Richtungen; zu hohe Bilder (über 13 cm) werden kleiner, nicht abgeschnitten.
  const k = Math.min(plotW / (xmax - xmin), 13 / (ymax - ymin));
  const plotH = Math.max((ymax - ymin) * k, 5);
  const xc = (xmin + xmax) / 2;
  const yc = (ymin + ymax) / 2;
  const xhalf = plotW / k / 2;
  const yhalf = plotH / k / 2;
  xmin = xc - xhalf;
  xmax = xc + xhalf;
  const T = 0.7;
  const H = T + plotH + 0.6;
  const X = (x) => L + (x - xmin) * k;
  const Y = (y) => T + plotH / 2 - (y - yc) * k;
  let s = svgOpen(W, H);
  const step = niceStep(Math.max(xmax - xmin, 2 * yhalf), 10);
  for (let x = Math.ceil(xmin / step) * step; x <= xmax; x += step) s += line(X(x), T, X(x), T + plotH, '#d6e4f0', 0.012);
  for (let y = Math.ceil((yc - yhalf) / step) * step; y <= yc + yhalf; y += step) s += line(L, Y(y), L + plotW, Y(y), '#d6e4f0', 0.012);
  const unit = st.unit ? ` in ${st.unit}` : '';
  if (yc - yhalf < 0 && yc + yhalf > 0) s += arrow(L, Y(0), L + plotW, Y(0), '#555', 0.02, 0.22);
  if (xmin < 0 && xmax > 0) s += arrow(X(0), T + plotH, X(0), T - 0.15, '#555', 0.02, 0.22);
  // Achsenteilung: Werte an den Achsen.
  for (let x = Math.ceil(xmin / step) * step; x <= xmax; x += step * 2) {
    if (Math.abs(x) > step / 2) s += text(X(x), Math.min(Math.max(Y(0), T), T + plotH) + 0.38, siFmt(x, '', 3), { size: 0.26, anchor: 'middle', fill: '#555' });
  }
  for (let y = Math.ceil((yc - yhalf) / step) * step; y <= yc + yhalf; y += step * 2) {
    if (Math.abs(y) > step / 2) s += text(Math.min(Math.max(X(0), L), L + plotW) - 0.1, Y(y) + 0.09, siFmt(y, '', 3), { size: 0.26, anchor: 'end', fill: '#555' });
  }
  const cname = data.curves[0]?.name || 'Z';
  s += text(L + plotW, Math.min(Math.max(Y(0), T), T + plotH) - 0.15, `Re{${cname}}${unit}`, { size: 0.3, anchor: 'end', fill: '#333' });
  s += text(Math.min(Math.max(X(0), L), L + plotW) + 0.15, T - 0.15, `Im{${cname}}${unit}`, { size: 0.3, fill: '#333' });
  const inside = (z) => z[0] >= xmin && z[0] <= xmax && z[1] >= yc - yhalf && z[1] <= yc + yhalf;
  data.curves.forEach((c) => {
    if (c.show === false || !c.pts.length) return;
    let seg = [];
    const flush = () => {
      if (seg.length > 1) s += `<polyline points="${seg.map((p) => `${r3(X(p[0]))},${r3(Y(p[1]))}`).join(' ')}" fill="none" stroke="${c.color}" stroke-width="0.045" stroke-linejoin="round"/>`;
      seg = [];
    };
    for (const p of c.pts) { if (inside(p.z)) seg.push(p.z); else flush(); }
    flush();
    // Richtungspfeil in der Mitte (wachsender Parameter).
    const mid = c.pts.filter((p) => inside(p.z));
    if (mid.length > 4) {
      const a = mid[Math.floor(mid.length / 2) - 1].z;
      const b = mid[Math.floor(mid.length / 2) + 1].z;
      s += arrow(X(a[0]), Y(a[1]), X(b[0]), Y(b[1]), c.color, 0.03, 0.32);
    }
    if (st.marks !== false) {
      const placed = [];
      for (const t of markValues(data.from, data.to, data.log)) {
        const z = data.valueAt(c, t);
        if (!z || !inside(z)) continue;
        // Dicht beieinander (z. B. nahe am Ursprung): nur der erste Punkt bekommt Punkt und Wert.
        if (placed.some(([x, y]) => Math.hypot(x - X(z[0]), y - Y(z[1])) < 0.55)) continue;
        placed.push([X(z[0]), Y(z[1])]);
        s += `<circle cx="${r3(X(z[0]))}" cy="${r3(Y(z[1]))}" r="0.06" fill="${c.color}"/>`;
        s += text(X(z[0]) + 0.12, Y(z[1]) - 0.1, `${data.name}=${siFmt(t, data.name === 'f' ? 'Hz' : '', 3)}`, { size: 0.24, fill: '#333' });
      }
    }
  });
  // Zeiger zum gewählten Wert (cursor) auf der ersten Kurve.
  const cur = typeof st.cursor === 'number' ? st.cursor : null;
  const first = data.curves.find((c) => c.show !== false && c.pts.length);
  if (cur !== null && first) {
    const z = data.valueAt(first, cur);
    if (z && inside(z) && inside([0, 0])) {
      s += arrow(X(0), Y(0), X(z[0]), Y(z[1]), '#222', 0.035);
      s += text(X(z[0]) + 0.15, Y(z[1]) + 0.35, `${first.name || 'Z'} = ${fmtCx(z, st.unit || '', 'polar', 3)}`, { size: 0.28, fill: '#222', bold: true });
    }
  }
  return `${s}</svg>`;
}

// ==================== Logikschaltungen ====================
//
// Teile in Rastereinheiten (0,5 cm): Eingang (Schalter), Ausgang (Lampe), Gatter nach DIN EN 60617
// (Rechteck mit &, ≥1, =1, 1; Negation als Kreis). Drähte von einem Ausgang zu einem Eingang.

export const LOGIK_TYPES = {
  in: { label: 'Eingang', sym: '' },
  out: { label: 'Ausgang', sym: '' },
  not: { label: 'NICHT', sym: '1', neg: true, fixed: 1 },
  and: { label: 'UND', sym: '&' },
  or: { label: 'ODER', sym: '≥1' },
  nand: { label: 'NAND', sym: '&', neg: true },
  nor: { label: 'NOR', sym: '≥1', neg: true },
  xor: { label: 'XOR', sym: '=1' },
  xnor: { label: 'XNOR', sym: '=1', neg: true },
  // Speicher (wie im FUP von TIA): Der Eingang mit der 1 ist dominant.
  sr: { label: 'SR-Flipflop (rücksetzdominant)', sym: 'SR', pins: ['S', 'R1'], mem: true },
  rs: { label: 'RS-Flipflop (setzdominant)', sym: 'RS', pins: ['R', 'S1'], mem: true },
  // Zeitglieder nach IEC 61131-3; PT in Sekunden (part.pt).
  ton: { label: 'Einschaltverzögerung', sym: 'TON', pins: ['IN'], timer: true },
  tof: { label: 'Ausschaltverzögerung', sym: 'TOF', pins: ['IN'], timer: true },
  tp: { label: 'Impuls', sym: 'TP', pins: ['IN'], timer: true },
  // Zähler nach IEC 61131-3: zählen bei steigender Flanke, PV = Vorgabewert (part.pv), CV = Zählerstand.
  ctu: { label: 'Vorwärtszähler', sym: 'CTU', pins: ['CU', 'R'], outs: ['Q'], counter: true },
  ctd: { label: 'Rückwärtszähler', sym: 'CTD', pins: ['CD', 'LD'], outs: ['Q'], counter: true },
  ctud: { label: 'Vor-/Rückwärtszähler', sym: 'CTUD', pins: ['CU', 'CD', 'R', 'LD'], outs: ['QU', 'QD'], counter: true },
};
export const LOGIK_UNIT = 0.5;
/** Teil mit eigenem Zustand (Flipflop, Zeitglied). */
export const logikHasMemory = (part) => !!(LOGIK_TYPES[part?.type]?.mem || LOGIK_TYPES[part?.type]?.timer || LOGIK_TYPES[part?.type]?.counter);
/** Vorgabewert PV eines Zählers (ganze Zahl, Vorgabe 3). */
export const logikPv = (part) => Math.min(Math.max(Math.round(num(Number(part?.pv), 3)), 0), 9999);
/** Schlüssel eines Ausgangs in den Pegeln: erster Ausgang = Teil-ID, weitere „ID:1“ (QD am CTUD); Zählerstand „ID:cv“. */
export const logikOutKey = (id, j = 0) => (j ? `${id}:${j}` : id);
/** Namen der Ausgänge eines Teils (Gatter, Speicher: ['Q']). */
export const logikOuts = (part) => LOGIK_TYPES[part?.type]?.outs || ['Q'];
/** PT eines Zeitglieds in Sekunden (Vorgabe 2). */
export const logikPt = (part) => Math.max(0, num(Number(part?.pt), 2));

/** Anzahl Eingänge, Breite und Höhe (Raster) eines Teils. */
export function logikShape(part) {
  const info = LOGIK_TYPES[part?.type];
  if (!info) return { ins: 0, outs: 0, w: 2, h: 2 };
  if (part.type === 'in') return { ins: 0, outs: 1, w: 2, h: 2 };
  if (part.type === 'out') return { ins: 1, outs: 0, w: 2, h: 2 };
  if (info.counter) return { ins: info.pins.length, outs: info.outs.length, w: 3, h: info.pins.length + 2 };
  if (info.pins) return { ins: info.pins.length, outs: 1, w: 3, h: 3 };
  const ins = info.fixed || Math.min(Math.max(Math.round(num(part.n, 2)), 2), 4);
  return { ins, outs: 1, w: 3, h: ins === 1 ? 2 : ins + 1 };
}
/** Lage der Anschlüsse in Rastereinheiten. */
export function logikPin(part, kind, k = 0) {
  const sh = logikShape(part);
  const x = num(part.x, 0);
  const y = num(part.y, 0);
  if (kind === 'out' && LOGIK_TYPES[part.type]?.counter) return [x + sh.w + 0.5, y + 1 + k];
  if (kind === 'out') return [x + sh.w + (part.type === 'in' ? 0 : 0.5), y + sh.h / 2];
  if (LOGIK_TYPES[part.type]?.pins) return [x - 0.5, y + 1 + k];
  return [x - (part.type === 'out' ? 0 : 0.5), sh.ins === 1 ? y + sh.h / 2 : y + 1 + k];
}

export function logikDefault() {
  return {
    w: 30, h: 14,
    parts: [
      { id: 'a', type: 'in', x: 1, y: 2, label: 'a' },
      { id: 'b', type: 'in', x: 1, y: 8, label: 'b' },
      { id: 'g1', type: 'and', x: 12, y: 4, n: 2 },
      { id: 'q', type: 'out', x: 23, y: 4.5, label: 'Q' },
    ],
    wires: [{ from: 'a', to: 'g1', pin: 0 }, { from: 'b', to: 'g1', pin: 1 }, { from: 'g1', to: 'q', pin: 0 }],
  };
}

const GATE = {
  and: (v) => (v.every((x) => x === 1) ? 1 : 0),
  or: (v) => (v.some((x) => x === 1) ? 1 : 0),
  xor: (v) => v.reduce((a, b) => a ^ b, 0),
  not: (v) => v[0],
};

/** Ein Schritt eines Speichers/Zeitglieds: Eingänge (0/1/null), voriger Zustand m, vergangene Zeit dt (s). */
function logikMemStep(p, ins, m, dt) {
  // Zähler: offene Eingänge R/LD zählen als 0, offene Zähleingänge zählen nicht – sonst bliebe Q offen.
  if (LOGIK_TYPES[p.type]?.counter) ins = ins.map((v) => v ?? 0);
  if (ins.includes(null)) return { q: null, m };
  const q0 = m.q === 1 ? 1 : 0;
  const PT = logikPt(p);
  const eps = 1e-9;
  switch (p.type) {
    case 'sr': { const q = ins[1] ? 0 : ins[0] ? 1 : q0; return { q, m: { q } }; }
    case 'rs': { const q = ins[1] ? 1 : ins[0] ? 0 : q0; return { q, m: { q } }; }
    case 'ton': {
      const on = ins[0] === 1;
      const et = on ? (m.in ? (m.et || 0) + dt : 0) : 0;
      const q = on && et >= PT - eps ? 1 : 0;
      return { q, m: { q, in: on, et } };
    }
    case 'tof': {
      const on = ins[0] === 1;
      // et: Zeit seit dem Abschalten (vor dem ersten Einschalten: unendlich – Q bleibt 0)
      const et = on ? 0 : m.in ? 0 : (m.et ?? Infinity) + dt;
      const q = on || et < PT - eps ? 1 : 0;
      return { q, m: { q, in: on, et } };
    }
    case 'tp': {
      const on = ins[0] === 1;
      let run = !!m.run;
      let et = m.et || 0;
      if (run) { et += dt; if (et >= PT - eps) run = false; }
      if (!run && on && !m.in && PT > eps) { run = true; et = 0; }
      const q = run ? 1 : 0;
      return { q, m: { q, in: on, et, run } };
    }
    case 'ctu': case 'ctd': case 'ctud': {
      // Flanke: Eingang jetzt 1, im Schritt davor 0. R vor LD vor Zählen.
      const PV = logikPv(p);
      const up = p.type === 'ctu' ? ins[0] : p.type === 'ctud' ? ins[0] : 0;
      const dn = p.type === 'ctd' ? ins[0] : p.type === 'ctud' ? ins[1] : 0;
      const r = p.type === 'ctu' ? ins[1] : p.type === 'ctud' ? ins[2] : 0;
      const ld = p.type === 'ctd' ? ins[1] : p.type === 'ctud' ? ins[3] : 0;
      const upE = up === 1 && !m.up;
      const dnE = dn === 1 && !m.dn;
      let cv = Number.isFinite(m.cv) ? m.cv : 0;
      if (r) cv = 0;
      else if (ld) cv = PV;
      else if (upE && !dnE) cv = Math.min(cv + 1, 32767);
      else if (dnE && !upE) cv = Math.max(cv - 1, -32768);
      const qu = cv >= PV ? 1 : 0;
      const qd = cv <= 0 ? 1 : 0;
      const qs = p.type === 'ctu' ? [qu] : p.type === 'ctd' ? [qd] : [qu, qd];
      return { q: qs[0], qs, cv, m: { q: qs[0], qs, cv, up: up === 1, dn: dn === 1 } };
    }
    default: return { q: null, m };
  }
}

/**
 * Ein Auswerteschritt: Pegel aller Teile und der neue Zustand der Speicher/Zeitglieder.
 * inputs: { [id]: 0|1 } (sonst part.on), mem: Zustand aus dem Schritt davor, dt: vergangene Zeit in s.
 * Rückführungen über Speicher sind erlaubt (gerechnet wird, bis sich nichts mehr ändert);
 * eine Rückführung ohne Speicher bleibt offen (null).
 */
/**
 * Signal eines Eingangs aus dem Taster (p.on = betätigt): Schließer betätigt = 1, Öffner (contact 'NC') unbetätigt = 1 –
 * wie in den SPS-Laboren (spsInputSignal). Stopp und Not-Halt liegen aus Drahtbruchsicherheit als Öffner an.
 */
export const logikInLevel = (p) => (p?.contact === 'NC' ? (p.on ? 0 : 1) : p?.on ? 1 : 0);

/**
 * Zuordnungstabelle (wie im SPS-Labor): Eingänge mit Kontaktart, Ausgänge, je mit Beschreibung (desc). Nur wenn es
 * etwas zu sagen gibt – ein Öffner oder eine Beschreibung –, sonst leer. → [{ id, name, kind: 'in'|'out', desc, contact }]
 */
export function logikIoRows(state) {
  const parts = Array.isArray(state?.parts) ? state.parts : [];
  const io = ['in', 'out'].flatMap((kind) => parts.filter((p) => p.type === kind).map((p, i) => ({
    id: p.id, name: labelOf(p, i), kind, desc: String(p.desc ?? '').trim(), contact: kind === 'in' ? (p.contact === 'NC' ? 'NC' : 'NO') : '',
  })).sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })));
  return io.some((r) => r.desc || r.contact === 'NC') ? io : [];
}

/**
 * Anlage im Digitallabor (state.plant, wie in den SPS-Laboren): Die Eingänge und Ausgänge der Schaltung sind ihre
 * Zuordnungstabelle – Name = Beschriftung, id = Teil. → [{ id, kind: 'in'|'out', name, contact, desc }]
 */
export function logikPlantIo(state) {
  const parts = Array.isArray(state?.parts) ? state.parts : [];
  return parts.filter((p) => (p.type === 'in' || p.type === 'out') && String(p.label ?? '').trim()).map((p) => ({
    id: p.id, kind: p.type, name: String(p.label).trim(), type: 'BOOL', desc: String(p.desc ?? '').trim(),
    ...(p.type === 'in' ? { contact: p.contact === 'NC' ? 'NC' : 'NO' } : {}),
  }));
}

/** Zuordnungstabelle als SVG (Druck, Bild), Breite 12 cm. */
export function logikIoSvg(state) {
  const rows = logikIoRows(state);
  if (!rows.length) return '';
  const cols = [[0, 'Betriebsmittel'], [2.6, 'Beschreibung'], [8.4, 'Kontakt']];
  const W = 12;
  const RH = 0.55;
  let s = svgOpen(W, RH * (rows.length + 1) + 0.1);
  s += `<rect x="0" y="0" width="${W}" height="${RH}" fill="#eef2f7"/>`;
  cols.forEach(([x, t]) => { s += text(x + 0.12, RH - 0.17, t, { size: 0.3, bold: true, fill: '#222' }); });
  rows.forEach((r, i) => {
    const y = RH * (i + 2) - 0.17;
    s += line(0, RH * (i + 1), W, RH * (i + 1), '#999', 0.015);
    s += text(0.12, y, r.name, { size: 0.3, bold: true, fill: '#222' });
    s += text(2.72, y, r.desc || '', { size: 0.28, fill: '#222' });
    s += text(8.52, y, r.kind === 'out' ? 'Ausgang' : r.contact === 'NC' ? 'Öffner – betätigt = 0' : 'Schließer – betätigt = 1', { size: 0.28, fill: r.contact === 'NC' ? '#b00' : '#222' });
  });
  s += line(0, RH * (rows.length + 1), W, RH * (rows.length + 1), '#999', 0.015);
  return `${s}</svg>`;
}

/** Zwei SVGs untereinander (Druck: Schaltung bzw. Schaltung + Diagramm, darunter die Zuordnungstabelle). */
function logikStackSvg(top, bottom) {
  if (!bottom) return top;
  const dims = (svg) => { const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg); return m ? [Number(m[1]), Number(m[2])] : [10, 10]; };
  const inner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const [w1, h1] = dims(top);
  const [w2, h2] = dims(bottom);
  const W = Math.max(w1, w2);
  const GAP = 0.4;
  return `${svgOpen(W, h1 + GAP + h2)}<g transform="translate(${r3((W - w1) / 2)} 0)">${inner(top)}</g><g transform="translate(0 ${r3(h1 + GAP)})">${inner(bottom)}</g></svg>`;
}

export function logikStep(state, inputs = null, mem = {}, dt = 0, inner = false) {
  const parts = Array.isArray(state?.parts) ? state.parts : [];
  const wires = Array.isArray(state?.wires) ? state.wires : [];
  const byId = new Map(parts.map((p) => [p.id, p]));
  const driver = (id, pin) => wires.find((w) => w.to === id && (w.pin ?? 0) === pin);
  const memory = parts.filter(logikHasMemory);
  // Speicher sind Schnittstellen: Wer ihren Ausgang liest, bekommt die Annahme (guess); danach rechnen die
  // Speicher mit den Pegeln an ihren Eingängen neu – so lange, bis Annahme und Ergebnis übereinstimmen.
  const outKeys = (p) => logikOuts(p).map((_, j) => logikOutKey(p.id, j));
  const prevQ = (p, j) => (j ? mem?.[p.id]?.qs?.[j] : mem?.[p.id]?.q) ?? (LOGIK_TYPES[p.type]?.counter && (p.type === 'ctd' || j === 1) ? 1 : 0);
  let guess = Object.fromEntries(memory.flatMap((p) => outKeys(p).map((key, j) => [key, prevQ(p, j)])));
  let cvs = {};
  let memo;
  let next;
  let first = null;
  let stable = false;
  for (let round = 0; round < 12; round++) {
    memo = new Map();
    next = {};
    const busy = new Set();
    const insOf = (p) => {
      const ins = [];
      for (let k = 0; k < logikShape(p).ins; k++) {
        const w = driver(p.id, k);
        // Negation am Eingang (Kreis, w.neg): Pegel umkehren – offen bleibt offen.
        const v = w ? level(w.from, w.out ?? 0) : null;
        ins.push(w?.neg && v !== null ? 1 - v : v);
      }
      return ins;
    };
    const level = (id, j = 0) => {
      const p = byId.get(id);
      if (!p) return null;
      if (logikHasMemory(p)) return guess[logikOutKey(id, j)] ?? null;
      if (j) return null;
      if (memo.has(id)) return memo.get(id);
      if (busy.has(id)) return null;
      busy.add(id);
      let v = null;
      if (p.type === 'in') v = inputs ? (inputs[id] ? 1 : 0) : logikInLevel(p);
      else {
        const ins = insOf(p);
        if (p.type === 'out') v = ins[0];
        else if (!ins.includes(null) && LOGIK_TYPES[p.type]) {
          const base = p.type.replace(/^n(?=and|or)/, '').replace(/^xnor$/, 'xor');
          v = GATE[base](ins);
          if (LOGIK_TYPES[p.type].neg) v = v ? 0 : 1;
        }
      }
      busy.delete(id);
      memo.set(id, v);
      return v;
    };
    for (const p of parts) if (!logikHasMemory(p)) level(p.id);
    const now = {};
    cvs = {};
    for (const p of memory) {
      const r = logikMemStep(p, insOf(p), mem?.[p.id] || {}, dt);
      (r.qs || [r.q]).forEach((q, j) => { now[logikOutKey(p.id, j)] = q; });
      if (r.cv !== undefined) cvs[logikOutKey(p.id, 'cv')] = r.cv;
      next[p.id] = r.m;
    }
    stable = Object.keys(now).every((key) => now[key] === guess[key]);
    if (!round) first = { now, memo, next, cvs };
    guess = now;
    if (stable) break;
  }
  // Kein fester Zustand (Rückkopplung über einen Speicher, z. B. TIMER2.Q setzt xOff zurück, xOff startet TIMER2):
  // Die Suche endete sonst zufällig im Zustand „Zeit zurückgesetzt“, und der Ausgang käme nie (Steinmühle
  // 2026-12-19). Stattdessen nacheinander wie in einer Ereignis-Simulation: Die erste Runde gilt, ihre Folgen
  // rechnen weitere Schritte ohne Zeit (dt = 0) im selben Augenblick – bis sich die Speicher nicht mehr ändern.
  // Schaltungen mit festem Zustand rechnen wie bisher.
  if (!stable && first) {
    ({ now: guess, memo, next, cvs } = first);
    if (!inner) {
      let m = { ...(mem || {}), ...next };
      for (let k = 0; k < 16; k++) {
        const r = logikStep(state, inputs, m, 0, true);
        const same = JSON.stringify(r.mem) === JSON.stringify(m);
        m = r.mem;
        if (same || k === 15) return r;
      }
    }
  }
  const levels = {};
  for (const p of parts) levels[p.id] = logikHasMemory(p) ? guess[p.id] ?? null : memo.get(p.id) ?? null;
  // weitere Ausgänge (QD) und Zählerstände (CV, eine Zahl)
  for (const [key, v] of Object.entries(guess)) if (key.includes(':')) levels[key] = v ?? null;
  Object.assign(levels, cvs);
  return { levels, mem: { ...(mem || {}), ...next } };
}

/** Pegel aller Teile: { [id]: 0 | 1 | null } (null = offen oder Rückkopplung). Speicher aus mem, sonst 0. */
export function logikEval(state, inputs = null, mem = {}) {
  return logikStep(state, inputs, mem, 0).levels;
}

const labelOf = (p, i) => String(p.label ?? '').trim() || (p.type === 'in' ? String.fromCharCode(97 + i) : `Q${i + 1}`);
const byName = (a, b) => a.name.localeCompare(b.name, 'de', { numeric: true });
/** Wahrheitstabelle (höchstens 6 Eingänge): { ins: [Namen], outs: [Namen], rows: [[…ins, …outs]] }. */
export function logikTruthTable(state) {
  const parts = Array.isArray(state?.parts) ? state.parts : [];
  const ins = parts.filter((p) => p.type === 'in').map((p, i) => ({ p, name: labelOf(p, i) })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const outs = parts.filter((p) => p.type === 'out').map((p, i) => ({ p, name: labelOf(p, i) })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  if (ins.length > 6) throw new LabError('Wahrheitstabelle nur bis 6 Eingänge');
  if (parts.some(logikHasMemory)) throw new LabError('Mit Flipflops und Zeitgliedern hängt der Ausgang vom Verlauf ab – dafür gibt es das Zeitdiagramm (⏱).');
  const rows = [];
  for (let m = 0; m < 2 ** ins.length; m++) {
    const inputs = {};
    ins.forEach((x, i) => { inputs[x.p.id] = (m >> (ins.length - 1 - i)) & 1; });
    const lv = logikEval(state, inputs);
    rows.push([...ins.map((x) => inputs[x.p.id]), ...outs.map((x) => lv[x.p.id])]);
  }
  return { ins: ins.map((x) => x.name), outs: outs.map((x) => x.name), rows };
}

/** Drahtverlauf (Raster): rechtwinklig über die Mitte. */
export function logikWirePath(a, b) {
  const [x1, y1] = a;
  const [x2, y2] = b;
  if (Math.abs(y1 - y2) < 1e-9) return [a, b];
  if (x2 > x1 + 0.4) {
    const xm = Math.round(((x1 + x2) / 2) * 2) / 2;
    return [a, [xm, y1], [xm, y2], b];
  }
  const ym = (y1 + y2) / 2;
  return [a, [x1 + 0.5, y1], [x1 + 0.5, ym], [x2 - 0.5, ym], [x2 - 0.5, y2], b];
}

/**
 * Schaltung als SVG. levels: Pegel (sonst gerechnet, Speicher auf 0); neutral: ohne Pegelfarben
 * (Zeitdiagramm ohne Simulation – die Schaltung soll die Lösung nicht verraten).
 */
export function logikSvg(state, { selected = null, pending = null, levels = null, neutral = false, tight = false, live = !levels } = {}) {
  const st = { ...logikDefault(), ...(state || {}) };
  const parts = Array.isArray(st.parts) ? st.parts : [];
  const wires = Array.isArray(st.wires) ? st.wires : [];
  const u = LOGIK_UNIT;
  // tight (Zeitdiagramm): Fläche nur so groß wie die Schaltung plus Rand – das Diagramm steht dann gleich darunter.
  const gw = Math.max(tight ? 12 : num(st.w, 30), ...parts.map((p) => num(p.x, 0) + logikShape(p).w + (tight ? 3 : 2)));
  const gh = Math.max(tight ? 6 : num(st.h, 14), ...parts.map((p) => num(p.y, 0) + logikShape(p).h + (tight ? 2 : 1.5)));
  const W = gw * u;
  const H = gh * u;
  const lv = neutral ? {} : levels || logikEval(st);
  const byId = new Map(parts.map((p) => [p.id, p]));
  let s = svgOpen(W, H);
  for (let x = 1; x < gw; x++) for (let y = 1; y < gh; y++) s += `<circle cx="${r3(x * u)}" cy="${r3(y * u)}" r="0.012" fill="#9ab"/>`;
  const levelColor = (v) => (neutral ? '#1f3b73' : v === 1 ? '#d62728' : v === 0 ? '#1f3b73' : '#9a9a9a');
  wires.forEach((w, i) => {
    const a = byId.get(w.from);
    const b = byId.get(w.to);
    if (!a || !b) return;
    const pts = logikWirePath(logikPin(a, 'out', w.out ?? 0), logikPin(b, 'in', w.pin ?? 0));
    const v = lv[logikOutKey(w.from, w.out ?? 0)];
    if (selected === `w${i}`) s += `<polyline points="${pts.map((p) => `${r3(p[0] * u)},${r3(p[1] * u)}`).join(' ')}" fill="none" stroke="#ffd54f" stroke-width="0.18" opacity="0.8"/>`;
    s += `<polyline points="${pts.map((p) => `${r3(p[0] * u)},${r3(p[1] * u)}`).join(' ')}" fill="none" stroke="${levelColor(v)}" stroke-width="${v === 1 ? 0.05 : 0.035}" stroke-linejoin="round"/>`;
  });
  parts.forEach((p, i) => {
    const sh = logikShape(p);
    const x = num(p.x, 0) * u;
    const y = num(p.y, 0) * u;
    const w = sh.w * u;
    const h = sh.h * u;
    const sel = selected === p.id;
    if (sel) s += `<rect x="${r3(x - 0.12)}" y="${r3(y - 0.12)}" width="${r3(w + 0.24)}" height="${r3(h + 0.24)}" fill="#ffd54f" fill-opacity="0.45" rx="0.08"/>`;
    // Öffner: kleines „Ö“ unten rechts im Taster (Kontaktart steht in der Zuordnungstabelle).
    const ncMark = p.type === 'in' && p.contact === 'NC' ? text(x + w - 0.1, y + h - 0.1, 'Ö', { size: 0.26, anchor: 'end', bold: true, fill: '#b00' }) : '';
    if (p.type === 'in' && neutral) {
      s += `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="0.12" fill="#eef2f7" stroke="#333" stroke-width="0.035"/>`;
      s += ncMark;
      s += text(x - 0.1, y + h / 2 + 0.13, labelOf(p, parts.filter((q) => q.type === 'in').indexOf(p)), { size: 0.38, anchor: 'end', fill: '#222', bold: true });
      return;
    }
    if (p.type === 'in') {
      const on = lv[p.id] === 1;
      // Betätigt (gedrückt): dicker Rand – beim Öffner ist das Signal dann 0.
      s += `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="0.12" fill="${on ? '#ffe0e0' : '#eef2f7'}" stroke="${p.on && live ? '#000' : '#333'}" stroke-width="${p.on && live ? 0.1 : 0.035}"/>`;
      s += ncMark;
      s += text(x + w / 2, y + h / 2 + 0.17, on ? '1' : '0', { size: 0.5, anchor: 'middle', bold: true, fill: on ? '#d62728' : '#1f3b73' });
      s += text(x - 0.1, y + h / 2 + 0.13, labelOf(p, parts.filter((q) => q.type === 'in').indexOf(p)), { size: 0.38, anchor: 'end', fill: '#222', bold: true });
      return;
    }
    if (p.type === 'out') {
      const v = lv[p.id];
      const cx = x + w / 2;
      const cy = y + h / 2;
      s += line(x, cy, cx - 0.35, cy, levelColor(v), 0.035);
      s += `<circle cx="${r3(cx)}" cy="${r3(cy)}" r="0.35" fill="${v === 1 ? '#ffd700' : v === 0 ? '#ffffff' : '#eeeeee'}" stroke="#333" stroke-width="0.035"/>`;
      s += line(cx - 0.25, cy - 0.25, cx + 0.25, cy + 0.25, '#333', 0.025) + line(cx - 0.25, cy + 0.25, cx + 0.25, cy - 0.25, '#333', 0.025);
      s += text(cx + 0.5, cy + 0.13, labelOf(p, parts.filter((q) => q.type === 'out').indexOf(p)), { size: 0.38, fill: '#222', bold: true });
      return;
    }
    const info = LOGIK_TYPES[p.type];
    if (!info) return;
    // Anschlussstriche
    for (let k = 0; k < sh.ins; k++) {
      const [px, py] = logikPin(p, 'in', k);
      s += line(px * u, py * u, x, py * u, '#333', 0.03);
    }
    if (info.counter) {
      // Zähler wie im FUP: Zähleingänge mit Flankendreieck, PV links mit Wert, Ausgänge rechts, CV mit Zählerstand.
      const q = lv[p.id];
      s += `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="#ffffff" stroke="#222" stroke-width="0.04"/>`;
      s += `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="0.36" fill="${!neutral && q === 1 ? '#ffe0e0' : '#e6e9ee'}" stroke="#222" stroke-width="0.03"/>`;
      s += text(x + w / 2, y + 0.29, info.sym, { size: 0.28, anchor: 'middle', fill: '#222', bold: true });
      info.pins.forEach((name, k) => {
        const py = (y / u + 1 + k) * u;
        const edge = name === 'CU' || name === 'CD';
        if (edge) s += `<polyline points="${r3(x)},${r3(py - 0.08)} ${r3(x + 0.1)},${r3(py)} ${r3(x)},${r3(py + 0.08)}" fill="none" stroke="#444" stroke-width="0.02"/>`;
        s += text(x + (edge ? 0.14 : 0.07), py + 0.1, name, { size: 0.24, fill: '#444' });
      });
      const pvY = (y / u + 1 + sh.ins) * u;
      s += line(x - 0.25, pvY, x, pvY, '#333', 0.03);
      s += text(x + 0.07, pvY + 0.1, 'PV', { size: 0.24, fill: '#444' });
      s += text(x - 0.3, pvY + 0.1, String(logikPv(p)), { size: 0.26, anchor: 'end', fill: '#1f3b73' });
      info.outs.forEach((name, j) => {
        const [ox, oy] = logikPin(p, 'out', j);
        s += line(x + w, oy * u, ox * u, oy * u, '#333', 0.03);
        s += text(x + w - 0.07, oy * u + 0.1, name, { size: 0.24, anchor: 'end', fill: '#444' });
      });
      const cvY = pvY;
      const cv = lv[logikOutKey(p.id, 'cv')];
      s += line(x + w, cvY, x + w + 0.25, cvY, '#333', 0.03);
      s += text(x + w - 0.07, cvY + 0.1, 'CV', { size: 0.24, anchor: 'end', fill: '#444' });
      if (!neutral && Number.isFinite(cv)) s += text(x + w + 0.3, cvY + 0.1, String(cv), { size: 0.26, fill: '#1f3b73', bold: true });
      if (p.label) s += text(x + w / 2, y - 0.12, p.label, { size: 0.32, anchor: 'middle', fill: '#222', bold: true });
      return;
    }
    const [ox, oy] = logikPin(p, 'out');
    s += line(x + w + (info.neg ? 0.16 : 0), oy * u, ox * u, oy * u, '#333', 0.03);
    if (info.pins) {
      // Flipflop/Zeitglied wie im FUP: Kopf mit Namen, Anschlüsse innen beschriftet, Bezeichner darüber.
      const q = lv[p.id];
      s += `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="#ffffff" stroke="#222" stroke-width="0.04"/>`;
      s += `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="0.36" fill="${!neutral && q === 1 ? '#ffe0e0' : '#e6e9ee'}" stroke="#222" stroke-width="0.03"/>`;
      s += text(x + w / 2, y + 0.29, info.sym, { size: 0.28, anchor: 'middle', fill: '#222', bold: true });
      info.pins.forEach((name, k) => { s += text(x + 0.07, (y / u + 1 + k) * u + 0.1, name, { size: 0.24, fill: '#444' }); });
      s += text(x + w - 0.07, oy * u + 0.1, 'Q', { size: 0.24, anchor: 'end', fill: '#444' });
      if (info.timer) {
        const py = (y / u + 2) * u;
        s += line(x - 0.25, py, x, py, '#333', 0.03);
        s += text(x + 0.07, py + 0.1, 'PT', { size: 0.24, fill: '#444' });
        s += text(x - 0.3, py + 0.1, `${fmtNum(logikPt(p), 3).replace('.', ',')} s`, { size: 0.26, anchor: 'end', fill: '#1f3b73' });
      }
      if (p.label) s += text(x + w / 2, y - 0.12, p.label, { size: 0.32, anchor: 'middle', fill: '#222', bold: true });
      return;
    }
    s += `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="#ffffff" stroke="#222" stroke-width="0.04"/>`;
    s += text(x + w / 2, y + 0.48, info.sym, { size: 0.42, anchor: 'middle', fill: '#222', bold: true });
    if (info.neg) s += `<circle cx="${r3(x + w + 0.08)}" cy="${r3(oy * u)}" r="0.08" fill="#ffffff" stroke="#222" stroke-width="0.03"/>`;
    if (p.label) s += text(x + w / 2, y + h + 0.32, p.label, { size: 0.28, anchor: 'middle', fill: '#555' });
    void i;
  });
  // Negation am Eingang (DIN EN 60617): kleiner Kreis direkt am Bauteil, über dem Draht.
  wires.forEach((w) => {
    const b = byId.get(w.to);
    if (!w.neg || !b) return;
    const [px, py] = logikPin(b, 'in', w.pin ?? 0);
    const cx = b.type === 'out' ? px * u + 0.09 : num(b.x, 0) * u - 0.09;
    s += `<circle cx="${r3(cx)}" cy="${r3(py * u)}" r="0.09" fill="#ffffff" stroke="#222" stroke-width="0.03"/>`;
  });
  if (pending) s += `<circle cx="${r3(pending[0] * u)}" cy="${r3(pending[1] * u)}" r="0.14" fill="#ffd54f" stroke="#c90" stroke-width="0.03"/>`;
  return `${s}</svg>`;
}

// ---------- Zeitdiagramm (Impulsdiagramm) ----------
//
// Stand: timing: true, steps (Rasterschritte, Vorgabe 16), dt (Sekunden je Schritt, Vorgabe 1),
//   signals: { [Eingang-ID]: '0011…' } (je Schritt eine Ziffer), answers: { [ID]: '01-…' } (gezeichnete
//   Ausgänge, '-' = noch leer), freeInputs (Schüler zeichnen Eingänge selbst), showSim (Schüler dürfen die
//   Simulation einblenden), check (✓ Prüfen, Vorgabe an), randMin/randMax (Wechsel je Eingang beim 🎲).
// Zeilen: alle Eingänge, darunter alle Ausgänge und jedes benannte Gatter/Flipflop/Zeitglied (z. B. Q1 am SR).
// Eingänge wechseln nur auf den Rasterlinien; gerechnet wird am Anfang jedes Schritts.

export const LOGIK_STEPS_MAX = 200;
export const logikSteps = (st) => Math.min(Math.max(Math.round(num(Number(st?.steps), 16)), 2), LOGIK_STEPS_MAX);
export const logikDt = (st) => (Number(st?.dt) > 0 ? Number(st.dt) : 1);

/** Zeilen des Zeitdiagramms: { ins: [{ id, name }], outs: [{ id, name }] } – je Gruppe nach Namen sortiert. */
export function logikTimingRows(state) {
  const parts = Array.isArray(state?.parts) ? state.parts : [];
  const ins = parts.filter((p) => p.type === 'in').map((p, i) => ({ id: p.id, name: labelOf(p, i) })).sort(byName);
  const outs = parts.filter((p) => p.type === 'out').map((p, i) => ({ id: p.id, name: labelOf(p, i) }));
  const vals = [];
  for (const p of parts) {
    const name = String(p.label ?? '').trim();
    if (p.type === 'in' || p.type === 'out' || !name) continue;
    const info = LOGIK_TYPES[p.type];
    if (info?.counter) {
      // CTUD: je Ausgang eine Zeile (Z1.QU, Z1.QD); Zählerstand CV nur zur Anzeige (Simulation, Lösung).
      info.outs.forEach((o, j) => outs.push({ id: logikOutKey(p.id, j), name: info.outs.length > 1 ? `${name}.${o}` : name }));
      vals.push({ id: logikOutKey(p.id, 'cv'), name: `${name}.CV` });
    } else outs.push({ id: p.id, name });
  }
  // QU vor QD (wie am Baustein)
  const key = (r) => ({ name: r.name.replace(/\.QU$/, '.Q1').replace(/\.QD$/, '.Q2') });
  return { ins, outs: outs.sort((a, b) => byName(key(a), key(b))), vals: vals.sort(byName) };
}

/** Pegel eines Eingangs im Schritt k (aus signals, '1' = 1). */
const sigAt = (st, id, k) => (String(st?.signals?.[id] ?? '')[k] === '1' ? 1 : 0);

/** Simulation über alle Schritte: { steps, dt, levels: [ { [id]: 0|1|null } je Schritt ], rows }. */
export function logikTiming(state) {
  const st = state || {};
  const steps = logikSteps(st);
  const dt = logikDt(st);
  const rows = logikTimingRows(st);
  const parts = Array.isArray(st.parts) ? st.parts : [];
  const levels = [];
  let mem = {};
  for (let k = 0; k < steps; k++) {
    const inputs = Object.fromEntries(parts.filter((p) => p.type === 'in').map((p) => [p.id, sigAt(st, p.id, k)]));
    const r = logikStep(st, inputs, mem, k ? dt : 0);
    mem = r.mem;
    levels.push(r.levels);
  }
  return { steps, dt, levels, rows };
}

/**
 * Selbst gebaute Schaltung mit der Soll-Schaltung vergleichen (`goal`: { parts, wires }, gemerkt von der Lehrkraft).
 * Verglichen werden die Ausgänge (Lampen) mit gleicher ID. Ohne Speicher: alle Eingangskombinationen (bis 8 Eingänge).
 * Mit Speicher/Zeitgliedern/Zählern: über einen Verlauf – die Eingänge des Zeitdiagramms und eine feste Prüffolge.
 * Liefert { ok, total, wrong, first: { inputs: [[Name, 0|1]], out, is, should, step? } } oder { error }.
 */
export function logikGoalCheck(st, goal = st?.goal) {
  if (!goal || !Array.isArray(goal.parts)) return { error: 'Für dieses Labor ist keine Soll-Schaltung hinterlegt.' };
  const want = { ...st, parts: goal.parts, wires: Array.isArray(goal.wires) ? goal.wires : [] };
  const parts = Array.isArray(st?.parts) ? st.parts : [];
  const ins = goal.parts.filter((p) => p.type === 'in').map((p, i) => ({ id: p.id, name: labelOf(p, i) })).sort(byName);
  const outs = goal.parts.filter((p) => p.type === 'out').map((p, i) => ({ id: p.id, name: labelOf(p, i) }));
  if (!outs.length) return { error: 'Die Soll-Schaltung hat keinen Ausgang.' };
  const missing = outs.filter((o) => !parts.some((p) => p.id === o.id && p.type === 'out'));
  if (missing.length) return { error: `Ausgang ${missing.map((o) => o.name).join(', ')} fehlt.` };
  const memory = [...parts, ...goal.parts].some(logikHasMemory);
  let total = 0;
  let wrong = 0;
  let first = null;
  const compare = (inputs, lvIs, lvWant, step) => {
    for (const o of outs) {
      total++;
      const is = lvIs[o.id] ?? null;
      const should = lvWant[o.id] ?? null;
      if (is === should) continue;
      wrong++;
      if (!first) first = { inputs: ins.map((x) => [x.name, inputs[x.id] ? 1 : 0]), out: o.name, is, should, ...(step !== undefined ? { step: step + 1 } : {}) };
    }
  };
  if (!memory && ins.length <= 8) {
    for (let m = 0; m < 2 ** ins.length; m++) {
      const inputs = {};
      ins.forEach((x, i) => { inputs[x.id] = (m >> (ins.length - 1 - i)) & 1; });
      compare(inputs, logikEval(st, inputs), logikEval(want, inputs));
    }
    return { ok: !wrong, total, wrong, first, cases: 2 ** ins.length };
  }
  // Verlauf: erst die Eingänge des Zeitdiagramms (falls vorhanden), dann eine feste Prüffolge (gleich für alle).
  const runs = [];
  if (st.timing && st.signals) runs.push({ steps: logikSteps(st), dt: logikDt(st), at: (id, k) => sigAt(st, id, k) });
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const seq = Object.fromEntries(ins.map((x) => {
    let v = 0;
    let out = '';
    for (let k = 0; k < 96; k++) { if (rnd() < 0.3) v ^= 1; out += v; }
    return [x.id, out];
  }));
  runs.push({ steps: 96, dt: logikDt(st), at: (id, k) => (seq[id]?.[k] === '1' ? 1 : 0) });
  let offset = 0;
  for (const run of runs) {
    let memIs = {};
    let memWant = {};
    for (let k = 0; k < run.steps; k++) {
      const inputs = Object.fromEntries(ins.map((x) => [x.id, run.at(x.id, k)]));
      const a = logikStep(st, inputs, memIs, k ? run.dt : 0);
      const b = logikStep(want, inputs, memWant, k ? run.dt : 0);
      memIs = a.mem;
      memWant = b.mem;
      compare(inputs, a.levels, b.levels, offset + k);
    }
    offset += run.steps;
  }
  return { ok: !wrong, total, wrong, first, steps: offset };
}

/** Zufallszahlen 0…1 aus einem Text (fest: gleicher Text = gleiche Folge). */
export function logikRng(text) {
  let seed = 0;
  for (const ch of String(text)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
}

/** Kommen in den Eingangsverläufen alle Kombinationen der Eingänge vor? (ids: Eingänge, n: Schritte) */
export function logikCoversAll(signals, ids, n) {
  if (!ids.length || 2 ** ids.length > n) return false;
  const seen = new Set();
  for (let k = 0; k < n; k++) seen.add(ids.map((id) => (String(signals?.[id] ?? '')[k] === '1' ? 1 : 0)).join(''));
  return seen.size === 2 ** ids.length;
}

/** Ein Eingang allein: lo…hi Wechsel an zufälligen Stellen. */
function logikOneSignal(n, rnd, lo, hi) {
  const count = lo + Math.floor(rnd() * (hi - lo + 1));
  const spots = Array.from({ length: n - 1 }, (_, i) => i + 1);
  for (let i = spots.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [spots[i], spots[j]] = [spots[j], spots[i]]; }
  const at = new Set(spots.slice(0, count));
  let v = rnd() < 0.5 ? 1 : 0;
  let out = '';
  for (let k = 0; k < n; k++) { if (at.has(k)) v ^= 1; out += v; }
  return out;
}

/**
 * Eingangsverläufe, in denen jede Kombination der Eingänge vorkommt (wenn 2^Eingänge ≤ Schritte): Gray-Folge – je
 * Wechsel ändert sich nur ein Eingang, bei vielen Schritten mehrmals –, mit zufälligem Start und zufälliger Reihenfolge der Eingänge, jede
 * Kombination 1 oder mehr Schritte lang. Sonst je Eingang zufällig (randMin…randMax Wechsel). rnd: Zufall 0…1.
 */
export function logikCoverSignals(ids, n, rnd = Math.random, { randMin = 2, randMax = 6 } = {}) {
  const k = ids.length;
  const m = 2 ** k;
  const lo = Math.max(1, Math.min(n - 1, Math.round(Number(randMin ?? 2))));
  const hi = Math.max(lo, Math.min(n - 1, Math.round(Number(randMax ?? 6))));
  if (!k) return {};
  if (m > n || k === 1) return Object.fromEntries(ids.map((id) => [id, logikOneSignal(n, rnd, lo, hi)]));
  const order = ids.map((id, i) => [id, i]);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const mask = Math.floor(rnd() * m);
  const back = rnd() < 0.5;
  // Bei vielen Schritten die Folge mehrmals durchlaufen (Gray-Folge ist zyklisch), damit es genug Wechsel gibt.
  const reps = Math.max(1, Math.floor(n / (2 * m)));
  const combos = Array.from({ length: m * reps }, (_, i) => { const g = (back ? m * reps - 1 - i : i) % m; return (g ^ (g >> 1)) ^ mask; });
  const len = combos.map(() => 1);
  for (let extra = n - combos.length; extra > 0; extra--) len[Math.floor(rnd() * combos.length)]++;
  const out = Object.fromEntries(ids.map((id) => [id, '']));
  combos.forEach((c, i) => order.forEach(([id], bit) => { out[id] += String((c >> bit) & 1).repeat(len[i]); }));
  return out;
}

/**
 * Eingänge des Zeitdiagramms ohne Verlauf auffüllen (Browser und Server gleich, fest aus den Namen der Eingänge):
 * Fehlen alle – oder regenerate –, bekommen alle zusammen einen Verlauf mit allen Kombinationen; sonst nur die
 * fehlenden je für sich. Gibt die neuen signals zurück (st bleibt unverändert) oder null, wenn nichts fehlte.
 */
export function logikFillSignals(st, { regenerate = false } = {}) {
  if (!st?.timing) return null;
  const n = logikSteps(st);
  const ins = logikTimingRows(st).ins.map((r) => r.id);
  const has = (id) => typeof st.signals?.[id] === 'string' && st.signals[id].length > 0;
  const missing = ins.filter((id) => !has(id));
  if (!missing.length && !regenerate) return null;
  const opts = { randMin: st.randMin, randMax: st.randMax };
  if (regenerate || missing.length === ins.length) return { ...(st.signals || {}), ...logikCoverSignals(ins, n, logikRng(`${ins.join(',')}:${n}`), opts) };
  const out = { ...(st.signals || {}) };
  for (const id of missing) out[id] = logikCoverSignals([id], n, logikRng(`${id}:${n}`), opts)[id];
  return out;
}

/** Schüler bauen die Schaltung selbst und es gibt ein Soll (Bewertung der Schaltung möglich). */
export const logikBuilds = (st) => !!(st?.goal && Array.isArray(st.goal.parts) && !st.lockAll);

/**
 * Schaltung eines Ausgangs als Formel (für die Ergebnisansicht der Lehrkraft): „Q1 = (S1 ∨ S2) ∧ S3“.
 * Speicher, Zeitglieder und Zähler erscheinen als Baustein mit Eingängen, z. B. „SR(S1, S2)“. Offen = „?“.
 */
export function logikExprText(st, outId) {
  const parts = Array.isArray(st?.parts) ? st.parts : [];
  const wires = Array.isArray(st?.wires) ? st.wires : [];
  const byId = new Map(parts.map((p) => [p.id, p]));
  const OP = { and: ' ∧ ', or: ' ∨ ', xor: ' ⊕ ', nand: ' ∧ ', nor: ' ∨ ', xnor: ' ⊕ ' };
  const name = (p) => String(p.label ?? '').trim();
  const negOf = (t) => `¬${/^[\w¬]+$/u.test(t) || /^\(.*\)$/u.test(t) ? t : `(${t})`}`;
  const viaWire = (w, depth, top = false) => (w.neg ? negOf(expr(w.from, w.out ?? 0, depth)) : expr(w.from, w.out ?? 0, depth, top));
  const expr = (id, out = 0, depth = 0, top = false) => {
    const p = byId.get(id);
    if (!p || depth > 30) return '?';
    if (p.type === 'in') return name(p) || 'E';
    const ins = Array.from({ length: logikShape(p).ins }, (_, k) => {
      const w = wires.find((x) => x.to === id && (x.pin ?? 0) === k);
      return w ? viaWire(w, depth + 1) : '?';
    });
    if (p.type === 'out') return ins[0];
    if (logikHasMemory(p)) {
      const label = name(p) ? `${name(p)}: ` : '';
      return `${label}${p.type.toUpperCase()}(${ins.join(', ')})${out ? '.QD' : ''}`;
    }
    if (p.type === 'not') return negOf(ins[0]);
    const inner = ins.join(OP[p.type] || ' ? ');
    if (/^n(and|or)$|^xnor$/.test(p.type)) return `¬(${inner})`;
    return top ? inner : `(${inner})`;
  };
  const o = byId.get(outId);
  if (!o) return '';
  const w = wires.find((x) => x.to === outId && (x.pin ?? 0) === 0);
  return `${name(o) || 'Q'} = ${w ? viaWire(w, 0, true) : '? (nicht angeschlossen)'}`;
}

/**
 * Bewertung für Klassenarbeit und Übung (Browser und Server rechnen gleich, src/results/logik-check.ts):
 * - Schaltung nur bedienen, mit Zeitdiagramm: gezeichnete Ausgänge gegen die Schaltung (logikScore).
 * - Schaltung selbst bauen mit Soll (goal): die gebaute Schaltung gegen das Soll (logikGoalCheck); mit Zeitdiagramm der
 *   Vorgabe zusätzlich die gezeichneten Ausgänge gegen die Ausgänge des Solls – beides zählt je zur Hälfte.
 * st.score 'rows': nur ganz richtige Teile zählen. Liefert { fraction, label, userAnswer, correctAnswer, builds } oder null.
 */
export function logikExamScore(st) {
  const timing = !!st?.timing && !st?.ownTiming;
  if (!logikBuilds(st)) {
    if (!timing) return null;
    const sim = logikTiming(st);
    const sc = logikScore(st, sim);
    if (!sc.total) return null;
    return { fraction: sc.fraction, label: sc.label, userAnswer: logikAnswerText(st, 'answer', sim), correctAnswer: logikAnswerText(st, 'sim', sim), builds: false };
  }
  const byRows = st.score === 'rows';
  // Eingänge ohne Verlauf wie im Labor auffüllen (logikFillSignals), sonst stünden sie hier auf 0.
  if (timing) { const filled = logikFillSignals(st); if (filled) st = { ...st, signals: filled }; }
  const goalSt = { ...st, parts: st.goal.parts, wires: Array.isArray(st.goal.wires) ? st.goal.wires : [] };
  const outs = goalSt.parts.filter((p) => p.type === 'out');
  const gc = logikGoalCheck(st);
  const circ = gc.error || !gc.total ? 0 : byRows ? (gc.ok ? 1 : 0) : (gc.total - gc.wrong) / gc.total;
  const unit = gc.cases ? 'Fällen' : 'Prüfschritten';
  const circLabel = gc.error ? `Schaltung: ${gc.error}` : gc.ok ? 'Schaltung richtig' : `Schaltung: ${gc.total - gc.wrong} von ${gc.total} ${unit} richtig`;
  const formulas = (x) => outs.map((o) => logikExprText(x, o.id)).filter(Boolean).join('\n');
  let userAnswer = `Schaltung:\n${formulas(st)}`;
  let correctAnswer = `Schaltung:\n${formulas(goalSt)}`;
  if (!timing) return { fraction: circ, label: circLabel, userAnswer, correctAnswer, builds: true };
  // Zeitdiagramm: gezeichnete Ausgänge gegen das Soll (nicht gegen die eigene, evtl. falsche Schaltung).
  const sim = logikTiming(goalSt);
  const sign = (v) => (v === 1 ? '▔' : v === 0 ? '▁' : '·');
  let total = 0;
  let right = 0;
  let rowsOk = 0;
  let rows = 0;
  const drawn = [];
  const want = [];
  for (const o of outs) {
    const should = sim.levels.map((lv) => lv[o.id] ?? null);
    const got = logikRowValues(st, o.id, 'out');
    let ok = true;
    let any = false;
    should.forEach((v, k) => { if (v === null) return; any = true; total++; if (got[k] === v) right++; else ok = false; });
    if (any) { rows++; if (ok) rowsOk++; }
    const label = String(o.label ?? '').trim() || o.id;
    drawn.push(`${label}: ${got.map(sign).join('')}`);
    want.push(`${label}: ${should.map(sign).join('')}`);
  }
  const diag = byRows ? (rows ? rowsOk / rows : 0) : total ? right / total : 0;
  const diagLabel = byRows ? `Diagramm: ${rowsOk} von ${rows} Zeilen richtig` : `Diagramm: ${right} von ${total} Feldern richtig`;
  userAnswer += `\n\nZeitdiagramm:\n${drawn.join('\n')}`;
  correctAnswer += `\n\nZeitdiagramm:\n${want.join('\n')}`;
  return { fraction: (circ + diag) / 2, label: `${circLabel} · ${diagLabel}`, userAnswer, correctAnswer, builds: true };
}

/** Verlauf einer Zeile: Eingang aus signals, Ausgang gezeichnet (answers) oder simuliert. 0|1|null je Schritt. */
export function logikRowValues(st, id, kind, { sim = null, answer = true } = {}) {
  const steps = logikSteps(st);
  if (kind === 'in') return Array.from({ length: steps }, (_, k) => sigAt(st, id, k));
  if (answer) {
    const a = String(st?.answers?.[id] ?? '');
    return Array.from({ length: steps }, (_, k) => (a[k] === '1' ? 1 : a[k] === '0' ? 0 : null));
  }
  return (sim || logikTiming(st)).levels.map((lv) => lv[id] ?? null);
}

/** Vergleich der gezeichneten Ausgänge mit der Simulation: { [id]: [{ k, kind: 'wrong'|'missing' }] }, Zahlen. */
export function logikTimingCheck(st, sim = logikTiming(st)) {
  const marks = {};
  let total = 0;
  let right = 0;
  for (const r of sim.rows.outs) {
    const want = sim.levels.map((lv) => lv[r.id]);
    const got = logikRowValues(st, r.id, 'out');
    marks[r.id] = [];
    want.forEach((v, k) => {
      if (v === null || v === undefined) return;
      total++;
      if (got[k] === v) right++;
      else marks[r.id].push({ k, kind: got[k] === null ? 'missing' : 'wrong' });
    });
  }
  return { marks, total, right };
}

/**
 * Punkte des Zeitdiagramms (Klassenarbeit, Übung): Anteil 0–1. st.score: 'cells' (Vorgabe, jedes Feld der
 * Ausgänge zählt) oder 'rows' (nur ganz richtige Zeilen). Dieselbe Rechnung prüft der Server bei der Abgabe nach.
 */
export function logikScore(st, sim = logikTiming(st)) {
  const c = logikTimingCheck(st, sim);
  const rows = sim.rows.outs.filter((r) => sim.levels.some((lv) => lv[r.id] === 0 || lv[r.id] === 1));
  const rowsOk = rows.filter((r) => !(c.marks[r.id] || []).length).length;
  const byRows = st?.score === 'rows';
  const fraction = byRows ? (rows.length ? rowsOk / rows.length : 0) : c.total ? c.right / c.total : 0;
  const label = byRows ? `${rowsOk} von ${rows.length} ${rows.length === 1 ? 'Zeile' : 'Zeilen'} richtig` : `${c.right} von ${c.total} Feldern richtig`;
  return { fraction, right: c.right, total: c.total, rowsOk, rows: rows.length, byRows, label };
}

/** Verläufe als Text (Ergebnisansicht): „Q1: ▁▔▔▁…“, nicht gezeichnet = ·; which: 'answer' oder 'sim'. */
export function logikAnswerText(st, which = 'answer', sim = logikTiming(st)) {
  const sign = (v) => (v === 1 ? '▔' : v === 0 ? '▁' : '·');
  return sim.rows.outs.map((r) => `${r.name}: ${(which === 'sim' ? sim.levels.map((lv) => lv[r.id] ?? null) : logikRowValues(st, r.id, 'out')).map(sign).join('')}`).join('\n');
}

/** Maße des Zeitdiagramms (cm): Zeilenhöhe, Schrittbreite, Lage der Zeilen – auch für die Bedienung. */
export function logikTimingGeom(state, width = 16, { vals = false } = {}) {
  const st = state || {};
  const steps = logikSteps(st);
  const { ins, outs, vals: valRows } = logikTimingRows(st);
  const x0 = 2.4;
  const cw = Math.min(1, Math.max(0.25, (width - x0 - 1) / steps));
  const rowH = 1.15;
  // Zählerstände (vals) stehen unten – mit und ohne sie liegen Ein- und Ausgänge gleich.
  const rows = [...ins.map((r) => ({ ...r, kind: 'in' })), ...outs.map((r) => ({ ...r, kind: 'out' })), ...(vals ? valRows.map((r) => ({ ...r, kind: 'val' })) : [])].map((r, i) => ({ ...r, y: 0.25 + i * rowH }));
  const hasTimer = (Array.isArray(st.parts) ? st.parts : []).some((p) => LOGIK_TYPES[p.type]?.timer);
  const H = 0.25 + rows.length * rowH + (hasTimer ? 0.7 : 0.25);
  return { steps, x0, cw, rowH, rows, W: x0 + steps * cw + 0.9, H, hasTimer, hi: 0.3, lo: 0.85 };
}

/**
 * Zeitdiagramm als SVG. sim: Ergebnis von logikTiming (sonst gerechnet); outs: 'answer' (gezeichnet),
 * 'sim' (Simulation) oder 'both' (gezeichnet, Simulation blass dahinter); marks: aus logikTimingCheck;
 * cursor: Schritt, an dem die Schaltung gerade gezeigt wird; edit: { [id]: true } Zeilen, in denen man zeichnet.
 */
export function logikTimingSvg(state, { sim = null, outs = 'answer', marks = null, cursor = null, edit = null, width = 16 } = {}) {
  const st = state || {};
  const g = logikTimingGeom(st, width, { vals: outs !== 'answer' });
  const res = sim || logikTiming(st);
  const { x0, cw, rowH, rows, steps } = g;
  const X = (k) => x0 + k * cw;
  const blue = '#2f5fae';
  let s = svgOpen(g.W, g.H);
  rows.forEach((r) => {
    if (edit?.[r.id]) s += `<rect x="${r3(x0)}" y="${r3(r.y + 0.05)}" width="${r3(steps * cw)}" height="${r3(rowH - 0.2)}" fill="#f3f7ff"/>`;
    for (const m of marks?.[r.id] || []) s += `<rect x="${r3(X(m.k))}" y="${r3(r.y + 0.05)}" width="${r3(cw)}" height="${r3(rowH - 0.2)}" fill="${m.kind === 'wrong' ? '#fbc4c4' : '#fde9b0'}"/>`;
  });
  if (cursor !== null && cursor >= 0 && cursor < steps) s += `<rect x="${r3(X(cursor))}" y="0.1" width="${r3(cw)}" height="${r3(0.25 + rows.length * rowH - 0.1)}" fill="#ffd54f" opacity="0.35"/>`;
  // Rasterlinien über alle Zeilen
  const yTop = 0.15;
  const yBot = 0.25 + rows.length * rowH;
  for (let k = 1; k <= steps; k++) s += line(X(k), yTop, X(k), yBot, '#333', 0.018, ' stroke-dasharray="0.12,0.08"');
  const path = (vals, y, stroke, w, extra = '') => {
    let d = '';
    let prev = null;
    vals.forEach((v, k) => {
      if (v !== 0 && v !== 1) { prev = null; return; }
      const yy = y + (v ? g.hi : g.lo);
      if (prev === null) d += `M${r3(X(k))},${r3(yy)}`;
      else if (prev !== v) d += `L${r3(X(k))},${r3(yy)}`;
      d += `L${r3(X(k + 1))},${r3(yy)}`;
      prev = v;
    });
    return d ? `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linejoin="miter"${extra}/>` : '';
  };
  rows.forEach((r) => {
    const y = r.y;
    if (r.kind === 'val') {
      // Zählerstand wie eine Busleitung: zwei Linien, an jedem Wechsel ein Kreuz, die Zahl in der Mitte.
      s += text(0.2, y + (g.hi + g.lo) / 2 + 0.13, r.name, { size: 0.34 });
      const vs = res.levels.map((lv) => lv[r.id]);
      let k0 = 0;
      for (let k = 1; k <= steps; k++) {
        if (k < steps && vs[k] === vs[k0]) continue;
        const a = X(k0);
        const b = X(k);
        const d = Math.min(0.12, (b - a) / 3);
        s += `<path d="M${r3(a)},${r3((y + g.hi + y + g.lo) / 2)} L${r3(a + d)},${r3(y + g.hi)} L${r3(b - d)},${r3(y + g.hi)} L${r3(b)},${r3((y + g.hi + y + g.lo) / 2)} L${r3(b - d)},${r3(y + g.lo)} L${r3(a + d)},${r3(y + g.lo)} Z" fill="#f6f8fc" stroke="${blue}" stroke-width="0.035"/>`;
        if (Number.isFinite(vs[k0])) s += text((a + b) / 2, y + (g.hi + g.lo) / 2 + 0.11, String(vs[k0]), { size: Math.min(0.32, (b - a) * 0.8), anchor: 'middle', fill: '#1f3b73', bold: true });
        k0 = k;
      }
      return;
    }
    // Achsen: senkrecht mit Pfeil, waagerecht mit Pfeil und t
    s += arrow(x0, y + g.lo + 0.05, x0, y + 0.02, '#222', 0.025, 0.12);
    s += arrow(x0 - 0.05, y + g.lo, X(steps) + 0.6, y + g.lo, '#222', 0.025, 0.12);
    s += line(x0 - 0.08, y + g.hi, x0 + 0.08, y + g.hi, '#222', 0.025);
    s += text(x0 - 0.15, y + g.hi + 0.12, '1', { size: 0.32, anchor: 'end' });
    s += text(x0 - 0.15, y + g.lo + 0.12, '0', { size: 0.32, anchor: 'end' });
    s += text(X(steps) + 0.6, y + g.lo + 0.42, 't', { size: 0.32, anchor: 'end' });
    s += text(0.2, y + (g.hi + g.lo) / 2 + 0.15, r.name, { size: 0.42, bold: r.kind === 'out' });
    if (r.kind === 'in') s += path(logikRowValues(st, r.id, 'in'), y, blue, 0.05);
    else {
      const simVals = res.levels.map((lv) => lv[r.id] ?? null);
      if (outs === 'sim') s += path(simVals, y, blue, 0.05);
      else {
        if (outs === 'both') s += path(simVals, y, '#2ca02c', 0.14, ' opacity="0.4"');
        s += path(logikRowValues(st, r.id, 'out'), y, blue, 0.05);
      }
    }
  });
  if (g.hasTimer) s += text(x0, yBot + 0.5, `Raster: ${fmtNum(res.dt, 3).replace('.', ',')} s je Kästchen`, { size: 0.3, fill: '#444' });
  return `${s}</svg>`;
}

/** Druck/Bild: Schaltung oben, Zeitdiagramm darunter (gleiche Breite höchstens 16 cm). */
function logikTimingPrintSvg(st, opts = {}) {
  const circ = logikSvg(st, { ...opts, neutral: !opts.solution, tight: true });
  const diag = logikTimingSvg(st, { outs: opts.solution ? 'sim' : 'answer' });
  const dims = (svg) => { const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg); return m ? [Number(m[1]), Number(m[2])] : [10, 10]; };
  const inner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const [w1, h1] = dims(circ);
  const [w2, h2] = dims(diag);
  const sc = Math.min(1, 12 / w1, 7 / h1);
  const W = Math.max(w1 * sc, w2);
  const GAP = 0.4;
  return `${svgOpen(W, h1 * sc + GAP + h2)}<g transform="translate(${r3((W - w1 * sc) / 2)} 0) scale(${r3(sc)})">${inner(circ)}</g><g transform="translate(0 ${r3(h1 * sc + GAP)})">${inner(diag)}</g></svg>`;
}

// ==================== SPS-Labor: Ablaufkette nach IEC 61131-3 ====================
//
// Stand: { io: [{ id, kind: 'in'|'out'|'mem'|'tim', name, addr, desc, contact: 'NO'|'NC'|'latch' }],
//          steps: [Element], back, init? }  – init: Eingang, der die Kette in den Initialschritt setzt
//   io.hmi (nur Merker): von Hand umschaltbar wie über ein HMI (z. B. dbVar.xAppEn) – in der Tabelle ⇅.
//   Element: Schritt { id, name, initial, trans, actions: [{ id, q, time, text, var, cond }] }
//              trans: Transition nach dem Schritt (zum nächsten Element)
//          | Alternativverzweigung { id, type: 'alt', branches: [{ id, trans, steps: [Element], jump? }] }
//              Jeder Zweig beginnt mit seiner Transition (trans) – die des Schritts davor entfällt.
//              Der letzte Schritt eines Zweigs hat seine Transition vor der Zusammenführung;
//              jump: Name des Schritts, zu dem der Zweig springt (statt Zusammenführung).
//          | Parallelverzweigung { id, type: 'par', branches: [{ id, steps: [Element] }], trans }
//              Davor gilt die Transition des Schritts davor, alle Zweige starten zugleich; die letzten
//              Schritte der Zweige haben keine eigene Transition – nach der Synchronisation gilt trans.
// Nach dem Ende der Kette geht es (back) zum Initialschritt zurück. Alte Ketten (nur Schritte) bleiben gültig.
// Mehrere Ketten (wie mehrere Schrittketten-Instanzen im Programm, z. B. Transport und Bohren):
//   st.chain (Name der ersten Kette), st.chainId, st.chains: [{ id, name, steps, back, init? }] – alle laufen
//   im selben Zyklus, teilen Zuordnungstabelle und Variablen (Ausgänge: ODER über die Ketten; jede Kette
//   liest die Variablen des vorigen Zyklus). Schritte einer anderen Kette: „Transport.S_1.X“.
// Bestimmungszeichen: N, S, R, L, D, P, DS, DR, SD, SL.

export const SPS_QUALIFIERS = ['N', 'S', 'R', 'L', 'D', 'P', 'DS', 'DR', 'SD', 'SL'];
export const SPS_TIMED = ['L', 'D', 'DS', 'DR', 'SD', 'SL'];

export function spsDefault() {
  return {
    io: [
      { id: 'i1', kind: 'in', name: 'S1', addr: '%I0.0', desc: 'Start-Taster', contact: 'NO' },
      { id: 'i2', kind: 'in', name: 'B1', addr: '%I0.1', desc: 'Zylinder ausgefahren', contact: 'NO' },
      { id: 'i3', kind: 'in', name: 'B0', addr: '%I0.2', desc: 'Zylinder eingefahren', contact: 'NO' },
      { id: 'o1', kind: 'out', name: 'Y1', addr: '%Q0.0', desc: 'Zylinder ausfahren' },
      { id: 'o2', kind: 'out', name: 'H1', addr: '%Q0.1', desc: 'Meldeleuchte' },
      { id: 't1', kind: 'tim', name: 'tonT1', desc: 'Wartezeit 3s' },
    ],
    steps: [
      { id: 's1', name: 'S_1', initial: true, trans: 'S1', actions: [] },
      { id: 's2', name: 'S_2', trans: 'B1', actions: [{ id: 'a1', q: 'N', time: '', text: 'Zylinder ausfahren', var: 'Y1', cond: '' }] },
      { id: 's3', name: 'S_3', trans: 'tonT1.Q', actions: [
        { id: 'a2', q: 'L', time: 'T#2s', text: 'Leuchte an', var: 'H1', cond: '' },
        { id: 'a3', q: 'D', time: 'T#3s', text: 'Wartezeit 3s', var: 'tonT1', cond: '' },
      ] },
    ],
    back: true,
  };
}

// ---------- Zuordnungstabelle: Reihenfolge und Adressen ----------

const IO_ORDER = { in: 0, out: 1, mem: 2, tim: 3 };
const IO_AREA = { in: 'I', out: 'Q', mem: 'M' };

/** Adresse %I0.3 / %Q1.7 / %M2.0 → [Byte, Bit] (sonst null). */
export function spsAddrKey(addr) {
  const m = /^%?\s*[IQM]\s*(\d+)\.(\d+)/i.exec(String(addr ?? '').trim());
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Sortierschlüssel einer Zeile: Art (IN, OUT, Merker, Zeitglied), dann Adresse, dann Name. */
function ioKey(x) {
  const a = spsAddrKey(x?.addr);
  return [IO_ORDER[x?.kind] ?? 9, a ? a[0] : 1e9, a ? a[1] : 1e9, String(x?.name ?? '')];
}
function cmpKey(a, b) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a[3].localeCompare(b[3], 'de', { numeric: true });
}

/** Ganze Tabelle sortieren: IN, OUT, Merker, Zeitglieder – je nach Adresse (ändert `io`). */
export function spsSortIo(io) {
  return io.sort((a, b) => cmpKey(ioKey(a), ioKey(b)));
}

/** Nächste freie Adresse einer Art (Bit 0–7, dann nächstes Byte); Zeitglieder: ''. */
export function spsNextAddr(io, kind) {
  const area = IO_AREA[kind];
  if (!area) return '';
  const used = (io || []).filter((x) => x.kind === kind).map((x) => spsAddrKey(x.addr)).filter(Boolean);
  if (!used.length) return `%${area}0.0`;
  const [b, bit] = used.reduce((m, k) => (k[0] > m[0] || (k[0] === m[0] && k[1] > m[1]) ? k : m));
  return bit >= 7 ? `%${area}${b + 1}.0` : `%${area}${b}.${bit + 1}`;
}

/**
 * Neue Zeile an ihren Platz: hinter die letzte Zeile gleicher Art mit kleinerer Adresse – auch wenn die
 * Lehrkraft von Hand umsortiert hat, bleibt der Rest, wie er ist. Liefert den Index.
 */
export function spsInsertIo(io, row) {
  const k = ioKey(row);
  let at = -1;
  io.forEach((x, i) => { if (x.kind === row.kind && cmpKey(ioKey(x), k) <= 0) at = i; });
  if (at < 0) {
    const first = io.findIndex((x) => x.kind === row.kind);
    if (first >= 0) at = first - 1;
    else io.forEach((x, i) => { if ((IO_ORDER[x.kind] ?? 9) < (IO_ORDER[row.kind] ?? 9)) at = i; });
  }
  io.splice(at + 1, 0, row);
  return at + 1;
}

/** T#2s, T#500ms, T#1m30s, T#1,5s → Millisekunden (oder NaN). */
export function spsTime(src) {
  const m = /^\s*(?:T|TIME)#(.+)$/i.exec(String(src ?? ''));
  if (!m) return NaN;
  const re = /(\d+(?:[.,]\d+)?)\s*(ms|h|m|s)/gi;
  let total = 0;
  let any = false;
  let rest = m[1].replace(/_/g, '');
  for (const p of rest.matchAll(re)) {
    any = true;
    const v = Number(p[1].replace(',', '.'));
    total += v * { ms: 1, s: 1000, m: 60000, h: 3600000 }[p[2].toLowerCase()];
  }
  rest = rest.replace(re, '').trim();
  return any && !rest ? total : NaN;
}

/**
 * Bedingung → Baum. Erlaubt: AND/&/*, OR/+/|, XOR, NOT/!/ / (Strich vor dem Namen), Klammern, TRUE/FALSE, 1/0,
 * Vergleiche (=, <>, <, <=, >, >=), Zeiten (T#2s), Schrittmerker S_2.X und Schrittzeit S_2.T.
 */
export function spsParse(src) {
  const s = String(src ?? '');
  const toks = [];
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const time = /^(?:T|TIME)#[0-9a-z_.,]+/i.exec(s.slice(i));
    if (time) { const v = spsTime(time[0]); if (!Number.isFinite(v)) throw new LabError(`Zeit „${time[0]}“ unklar (z. B. T#2s, T#500ms)`); toks.push({ t: 'num', v }); i += time[0].length; continue; }
    // Name, auch S_2.X, tonT1.Q und Kette.Schritt.X (Schritt einer anderen Kette)
    // Betriebsmittel wie 1B1, 2M1 (Ziffer vorn, dann ein Buchstabe) sind auch Namen.
    const id = /^(?:\d+(?=[A-Za-zÄÖÜäöü])(?![eE]\d*(?![A-Za-z0-9_]))|[A-Za-z_ÄÖÜäöüß])[A-Za-z0-9_ÄÖÜäöüß]*(?:\.[A-Za-z_][A-Za-z0-9_]*(?=\.[A-Za-z]))?(?:\.[A-Za-z]+)?/.exec(s.slice(i));
    if (id) {
      const w = id[0];
      const up = w.toUpperCase();
      if (['AND', 'OR', 'XOR', 'NOT'].includes(up)) toks.push({ t: 'op', v: up });
      else if (up === 'TRUE' || up === 'FALSE') toks.push({ t: 'num', v: up === 'TRUE' ? 1 : 0 });
      else toks.push({ t: 'id', v: w });
      i += w.length;
      continue;
    }
    const n = /^\d+(?:[.,]\d+)?/.exec(s.slice(i));
    if (n) { toks.push({ t: 'num', v: Number(n[0].replace(',', '.')) }); i += n[0].length; continue; }
    const two = s.slice(i, i + 2);
    if (['<=', '>=', '<>'].includes(two)) { toks.push({ t: 'op', v: two }); i += 2; continue; }
    const one = { '&': 'AND', '*': 'AND', '·': 'AND', '∧': 'AND', '+': 'OR', '|': 'OR', '∨': 'OR', '!': 'NOT', '/': 'NOT', '¬': 'NOT', '(': '(', ')': ')', '<': '<', '>': '>', '=': '=' }[c];
    if (!one) throw new LabError(`Unbekanntes Zeichen „${c}“`);
    toks.push({ t: 'op', v: one });
    i++;
  }
  let k = 0;
  const peek = () => toks[k];
  const take = (v) => { if (peek()?.t === 'op' && peek().v === v) { k++; return true; } return false; };
  const bin = (next, ops) => () => {
    let a = next();
    for (;;) {
      const op = ops.find((o) => peek()?.t === 'op' && peek().v === o);
      if (!op) return a;
      k++;
      a = { op, a, b: next() };
    }
  };
  const atom = () => {
    if (take('NOT')) return { op: 'NOT', a: atom() };
    if (take('(')) { const e = orE(); if (!take(')')) throw new LabError('Klammer „)“ fehlt'); return e; }
    const tk = toks[k++];
    if (!tk) throw new LabError('Bedingung endet zu früh');
    if (tk.t === 'num') return { num: tk.v };
    if (tk.t === 'id') return { id: tk.v };
    throw new LabError(`„${tk.v}“ an dieser Stelle unerwartet`);
  };
  const cmp = () => {
    const a = atom();
    const op = ['<=', '>=', '<>', '<', '>', '='].find((o) => peek()?.t === 'op' && peek().v === o);
    if (!op) return a;
    k++;
    return { op, a, b: atom() };
  };
  const andE = bin(cmp, ['AND']);
  const xorE = bin(andE, ['XOR']);
  const orE = bin(xorE, ['OR']);
  if (!toks.length) return { num: 1 };
  const tree = orE();
  if (k < toks.length) throw new LabError(`„${toks[k].v}“ an dieser Stelle unerwartet`);
  return tree;
}

/** Baum auswerten; `get(name)` liefert Zahl/Wahrheitswert (unbekannt: Fehler). */
export function spsEval(tree, get) {
  if ('num' in tree) return tree.num;
  if ('id' in tree) return get(tree.id);
  const a = spsEval(tree.a, get);
  if (tree.op === 'NOT') return a ? 0 : 1;
  const b = spsEval(tree.b, get);
  switch (tree.op) {
    case 'AND': return a && b ? 1 : 0;
    case 'OR': return a || b ? 1 : 0;
    case 'XOR': return !a !== !b ? 1 : 0;
    case '=': return a === b ? 1 : 0;
    case '<>': return a !== b ? 1 : 0;
    case '<': return a < b ? 1 : 0;
    case '<=': return a <= b ? 1 : 0;
    case '>': return a > b ? 1 : 0;
    case '>=': return a >= b ? 1 : 0;
    default: return 0;
  }
}

/** Signal eines Eingangs aus dem Zustand des Bedienelements: Öffner liefert unbetätigt 1. */
export function spsInputSignal(io, pressed) {
  return io?.contact === 'NC' ? (pressed ? 0 : 1) : pressed ? 1 : 0;
}

export const spsIsStep = (e) => !!e && typeof e === 'object' && e.type !== 'alt' && e.type !== 'par';

/** Jedes Element der Kette (auch in Zweigen) mit seiner Liste, Stelle und den umgebenden Elementen. */
export function spsWalk(list, fn, parents = []) {
  (Array.isArray(list) ? list : []).forEach((el, index) => {
    if (!el || typeof el !== 'object') return;
    fn(el, list, index, parents);
    if (!spsIsStep(el)) for (const b of el.branches || []) spsWalk(b.steps, fn, [...parents, el, b]);
  });
}

/** Alle Schritte der Kette in Lesereihenfolge (Zweige von links nach rechts). */
export function spsFlat(st) {
  const out = [];
  spsWalk(st?.steps, (el) => { if (spsIsStep(el)) out.push(el); });
  return out;
}

/** Element (Schritt, Verzweigung) oder Zweig zu einer ID: { el, list, index, parents } bzw. { branch, fork }. */
export function spsLocate(st, id) {
  let found = null;
  spsWalk(st?.steps, (el, list, index, parents) => {
    if (found) return;
    if (el.id === id) found = { el, list, index, parents };
    else if (!spsIsStep(el)) {
      const b = (el.branches || []).find((x) => x.id === id);
      if (b) found = { branch: b, fork: el, parents: [...parents, el] };
    }
  });
  return found;
}

const spsAnd = (a, b) => {
  const x = String(a ?? '').trim();
  const y = String(b ?? '').trim();
  return x && y ? `(${x}) AND (${y})` : x || y;
};

/**
 * Die Kette als Graph: Transitionen { from: [Schritt-IDs], to: [Schritt-IDs], cond, where } in der Reihenfolge,
 * in der sie Vorrang haben (Alternativzweige von links nach rechts). `uses`: Schritte, deren trans gilt.
 */
export function spsGraph(st) {
  const flat = spsFlat(st);
  const byName = new Map(flat.map((s) => [String(s.name ?? '').trim(), s]));
  const trans = [];
  const uses = new Set();
  const problems = [];
  const link = (pending, to) => {
    for (const p of pending) if (p.from.length && to.length) trans.push({ from: p.from, to, cond: p.cond, where: p.where });
  };
  // pending: Ausgänge, die noch ein Ziel brauchen ({ from, cond, where }); null = nichts kommt herein.
  function seq(list, pending, ctx) {
    const items = (Array.isArray(list) ? list : []).filter((el) => el && typeof el === 'object');
    items.forEach((el, i) => {
      const next = items[i + 1];
      if (el.type === 'alt') {
        if (!pending) problems.push('Eine Alternativverzweigung braucht einen Schritt davor');
        const out = [];
        (el.branches || []).forEach((b, k) => {
          const where = `Zweig ${k + 1} der Verzweigung`;
          let p = (pending || []).map((q) => ({ from: q.from, cond: spsAnd(q.cond, b.trans), where }));
          p = seq(b.steps, p, 'alt');
          const jump = String(b.jump ?? '').trim();
          if (jump) {
            const target = byName.get(jump);
            if (target) link(p, [target.id]);
            else problems.push(`Sprung zu „${jump}“: diesen Schritt gibt es nicht`);
          } else out.push(...p);
        });
        pending = out;
      } else if (el.type === 'par') {
        const branches = (el.branches || []).filter((b) => (b.steps || []).length);
        if (branches.length < (el.branches || []).length) problems.push('Ein Parallelzweig ist leer');
        if (branches.some((b) => !spsIsStep(b.steps[0]))) problems.push('Ein Parallelzweig muss mit einem Schritt beginnen');
        if (pending) link(pending, branches.map((b) => b.steps[0]).filter(spsIsStep).map((x) => x.id));
        const tails = branches.flatMap((b) => seq(b.steps, null, 'par'));
        if (tails.some((t) => String(t.cond ?? '').trim())) problems.push('Ein Parallelzweig muss mit einem Schritt enden');
        pending = [{ from: [...new Set(tails.flatMap((t) => t.from))], cond: el.trans, where: 'Transition nach der Synchronisation' }];
      } else {
        if (pending) link(pending, [el.id]);
        // Keine eigene Transition: vor einer Alternativverzweigung, als letzter Schritt eines Parallelzweigs.
        const own = next ? next.type !== 'alt' : ctx !== 'par';
        if (own) uses.add(el.id);
        pending = [{ from: [el.id], cond: own ? el.trans : '', where: `Transition nach ${el.name}` }];
      }
    });
    return pending || [];
  }
  const top = Array.isArray(st?.steps) ? st.steps : [];
  if (top.length && !spsIsStep(top[0])) problems.push('Die Kette muss mit einem Schritt beginnen');
  const end = seq(top, null, 'top');
  if (st?.back !== false) {
    const init = flat.find((s) => s.initial) || flat[0];
    if (init) link(end, [init.id]);
  }
  return { flat, trans, uses, problems };
}

/**
 * Schritte linear nummerieren (S_1, S_2, … in Lesereihenfolge), wenn alle Schritte so heißen – nach
 * Einfügen, Löschen, Verschieben. Verweise in Transitionen, Bedingungen (S_4.X, S_4.T) und Sprünge
 * werden mit umbenannt. Ändert `st`; liefert true, wenn sich etwas geändert hat.
 */
export function spsRenumber(st) {
  const flat = spsFlat(st);
  if (!flat.length || !flat.every((s) => /^S_\d+$/.test(String(s.name ?? '').trim()))) return false;
  const map = {};
  flat.forEach((s, i) => { const to = `S_${i + 1}`; if (s.name !== to) map[s.name] = to; });
  if (!Object.keys(map).length) return false;
  // Zweistufig, damit S_4 → S_5 und S_5 → S_6 sich nicht in die Quere kommen
  const swap = (src) => String(src ?? '').replace(/\bS_\d+\b/g, (w) => map[w] ?? w);
  spsWalk(st.steps, (el) => {
    el.trans = swap(el.trans);
    if (spsIsStep(el)) { el.name = map[el.name] ?? el.name; for (const a of el.actions || []) a.cond = swap(a.cond); }
    else for (const b of el.branches || []) { b.trans = swap(b.trans); if (b.jump) b.jump = map[b.jump] ?? b.jump; }
  });
  return true;
}

/** Laufzeit neu: Initialschritt(e) aktiv. */
/** Alle Ketten: die erste (st.steps) und st.chains – je { id, name, steps, back, init }. */
export function spsChains(st) {
  return [
    { id: st?.chainId || 'K1', name: st?.chain || 'Kette 1', steps: st?.steps || [], back: st?.back, init: st?.init },
    ...(st?.chains || []).map((c, i) => ({ ...c, id: c.id || `K${i + 2}`, name: c.name || `Kette ${i + 2}`, steps: c.steps || [], init: c.init ?? st?.init })),
  ];
}
const chainState = (st, c) => ({ ...st, steps: c.steps, back: c.back, init: c.init, chains: undefined });

export function spsInit(st) {
  if (st?.chains?.length) {
    const sub = Object.fromEntries(spsChains(st).map((c) => [c.id, spsInit(chainState(st, c))]));
    const all = Object.values(sub);
    return { t: 0, cycle: 0, active: all.flatMap((r) => r.active), since: Object.assign({}, ...all.map((r) => r.since)), entered: new Set(), stored: {}, timers: {}, vars: {}, error: null, sub };
  }
  const steps = spsFlat(st);
  const init = steps.filter((s) => s.initial);
  const active = (init.length ? init : steps.slice(0, 1)).map((s) => s.id);
  return { t: 0, cycle: 0, active, since: Object.fromEntries(active.map((id) => [id, 0])), entered: new Set(active), stored: {}, timers: {}, vars: {}, error: null };
}

/**
 * Ein Programmzyklus (dt ms): Transitionen schalten, dann Aktionen nach Bestimmungszeichen.
 * `inputs`: Name → Signal (0/1). Ergebnis: rt (verändert) mit vars (alle Variablen), active, error.
 */
export function spsCycle(st, rt, inputs, dt) {
  if (st?.chains?.length) return spsCycleChains(st, rt, inputs, dt);
  return cycleOne(st, rt, inputs, dt);
}

/** Mehrere Ketten in einem Zyklus: jede mit eigenem Stand, Variablen zusammen (ODER), Schritte über Kettennamen. */
function spsCycleChains(st, rt, inputs, dt) {
  const chains = spsChains(st);
  rt.sub ||= {};
  for (const c of chains) rt.sub[c.id] ||= spsInit(chainState(st, c));
  // „Kette.Schritt“ → { Kette, Schritt-id } (Stand vom Anfang des Zyklus)
  const qual = new Map();
  for (const c of chains) for (const s0 of spsFlat(chainState(st, c))) qual.set(`${String(c.name).trim()}.${String(s0.name ?? '').trim()}`, { r: rt.sub[c.id], id: s0.id });
  const before = rt.vars || {};
  const vars = { ...inputs };
  rt.error = null;
  for (const c of chains) {
    const r = rt.sub[c.id];
    r.vars = { ...before };
    cycleOne(chainState(st, c), r, inputs, dt, qual);
    if (r.error && !rt.error) rt.error = `${c.name}: ${r.error}`;
    for (const io of st.io || []) {
      const n = String(io.name ?? '').trim();
      if (n && io.kind !== 'in' && r.vars[n]) vars[n] = 1;
    }
  }
  for (const io of st.io || []) { const n = String(io.name ?? '').trim(); if (n && io.kind !== 'in' && !(n in vars)) vars[n] = 0; }
  rt.t += dt;
  rt.cycle++;
  rt.vars = vars;
  const subs = chains.map((c) => rt.sub[c.id]);
  rt.active = subs.flatMap((r) => r.active);
  rt.since = Object.assign({}, ...subs.map((r) => r.since));
  return rt;
}

function cycleOne(st, rt, inputs, dt, qual = null) {
  const graph = spsGraph(st);
  const steps = graph.flat;
  const byName = new Map(steps.map((s) => [String(s.name ?? '').trim(), s]));
  rt.t += dt;
  rt.cycle++;
  rt.error = null;
  const known = new Set((st.io || []).map((io) => String(io.name ?? '').trim()).filter(Boolean));
  const get = (name) => {
    const dot = name.lastIndexOf('.');
    if (dot > 0) {
      const step = byName.get(name.slice(0, dot));
      const what = name.slice(dot + 1).toUpperCase();
      if (step && what === 'X') return rt.active.includes(step.id) ? 1 : 0;
      if (step && what === 'T') return rt.active.includes(step.id) ? rt.t - (rt.since[step.id] ?? rt.t) : 0;
    }
    if (byName.has(name)) return rt.active.includes(byName.get(name).id) ? 1 : 0;
    // Zeitglied (oder jede Variable) mit .Q: ihr Ausgang – z. B. tonT1.Q nach „D T#3s tonT1“.
    if (/\.Q$/i.test(name) && known.has(name.slice(0, -2))) return rt.vars[name.slice(0, -2)] ? 1 : 0;
    if (name in inputs) { const v = inputs[name]; return typeof v === 'number' ? v : v ? 1 : 0; } // Zahl: Analogwert
    if (known.has(name)) return rt.vars[name] ? 1 : 0;
    // Schritt einer anderen Kette: Transport.S_1.X (bzw. .T)
    if (qual && dot > 0) {
      const q = qual.get(name.slice(0, dot)) || qual.get(name);
      const what = dot > 0 ? name.slice(dot + 1).toUpperCase() : 'X';
      if (q && what === 'T') return q.r.active.includes(q.id) ? q.r.t - (q.r.since[q.id] ?? q.r.t) : 0;
      if (q) return q.r.active.includes(q.id) ? 1 : 0;
    }
    throw new LabError(`„${name}“ steht nicht in der Zuordnungstabelle`);
  };
  const cond = (src, where) => {
    try { return spsEval(spsParse(src), get); } catch (e) {
      if (!rt.error) rt.error = `${where}: ${e.message}`;
      return 0;
    }
  };
  // INIT (st.init: Eingang oder Merker): Kette in den Initialschritt, solange er 1 ist – wie xINIT beim
  // Standard-Ablaufkettenbaustein. Gespeicherte (S) Aktionen bleiben; Zeiten der Schritte beginnen neu.
  const initName = String(st.init ?? '').trim();
  if (initName && (inputs[initName] ?? rt.vars[initName])) {
    const init = steps.filter((s) => s.initial);
    rt.active = (init.length ? init : steps.slice(0, 1)).map((s) => s.id);
    for (const id of rt.active) rt.since[id] = rt.t;
    rt.timers = {};
  }
  // 1. Transitionen, deren Schritte davor alle aktiv sind (mit dem Stand vom Anfang des Zyklus).
  // Ein Schritt gibt nur einmal ab: Bei Alternativen hat der linke Zweig Vorrang.
  const fire = [];
  if (rt.cycle > 1 && !(initName && (inputs[initName] ?? rt.vars[initName]))) {
    const used = new Set();
    for (const t of graph.trans) {
      if (!t.from.every((id) => rt.active.includes(id)) || t.from.some((id) => used.has(id))) continue;
      if (cond(t.cond, t.where)) { fire.push(t); t.from.forEach((id) => used.add(id)); }
    }
  }
  rt.entered = rt.cycle === 1 ? new Set(rt.active) : new Set();
  // Die Schrittzeit beginnt im Zyklus, in dem der Schritt aktiv wird (beim Start der Initialschritt).
  if (rt.cycle === 1) for (const id of rt.active) rt.since[id] = rt.t;
  if (fire.length) {
    const off = new Set(fire.flatMap((t) => t.from));
    const on = fire.flatMap((t) => t.to);
    rt.active = [...rt.active.filter((id) => !off.has(id)), ...on.filter((b, i, l) => l.indexOf(b) === i)];
    for (const b of on) { rt.since[b] = rt.t; rt.entered.add(b); }
  }
  // 2. Aktionen
  const on = {};
  const reset = {};
  // Vorrangig rücksetzen: löscht den Speicher und laufende SD/SL der Variablen.
  const doReset = (v) => {
    reset[v] = 1;
    rt.stored[v] = 0;
    for (const [tk, tm] of Object.entries(rt.timers)) if (tm.var === v) delete rt.timers[tk];
  };
  for (const step of steps) {
    const act = rt.active.includes(step.id);
    const el = act ? rt.t - (rt.since[step.id] ?? rt.t) : 0;
    const entered = rt.entered.has(step.id);
    for (const a of step.actions || []) {
      const v = String(a.var ?? '').trim();
      if (!v) continue;
      const key = `${step.id}:${a.id}`;
      const T = SPS_TIMED.includes(a.q) ? spsTime(a.time) : 0;
      if (SPS_TIMED.includes(a.q) && !Number.isFinite(T)) { if (act && !rt.error) rt.error = `${step.name}: Zeit fehlt bei ${a.q} (z. B. T#2s)`; continue; }
      const ok = () => !String(a.cond ?? '').trim() || cond(a.cond, `${step.name}, Bedingung zu ${v}`);
      switch (a.q) {
        case 'N': if (act && ok()) on[v] = 1; break;
        case 'S': if (act && ok()) rt.stored[v] = 1; break;
        case 'R': if (act && ok()) doReset(v); break;
        case 'L': if (act && el < T && ok()) on[v] = 1; break;
        case 'D': if (act && el >= T && ok()) on[v] = 1; break;
        case 'P': if (act && entered && ok()) on[v] = 1; break;
        case 'DS': if (act && el >= T && ok()) rt.stored[v] = 1; break;
        case 'DR': if (act && el >= T && ok()) doReset(v); break;
        case 'SD': if (entered && ok()) rt.timers[key] = { var: v, start: rt.t, kind: 'SD', T }; break;
        case 'SL': if (entered && ok()) rt.timers[key] = { var: v, start: rt.t, kind: 'SL', T }; break;
        default: break;
      }
    }
  }
  for (const [tk, tm] of Object.entries(rt.timers)) {
    if (reset[tm.var]) { delete rt.timers[tk]; continue; }
    if (tm.kind === 'SD' && rt.t - tm.start >= tm.T) { rt.stored[tm.var] = 1; delete rt.timers[tk]; }
    else if (tm.kind === 'SL') { if (rt.t - tm.start < tm.T) on[tm.var] = 1; else delete rt.timers[tk]; }
  }
  const vars = { ...inputs };
  for (const io of st.io || []) {
    const n = String(io.name ?? '').trim();
    if (!n || io.kind === 'in') continue;
    // HMI-Merker (io.hmi, z. B. dbVar.xAppEn): von Hand gesetzt (inputs), die Kette kann ihn zusätzlich setzen
    vars[n] = !reset[n] && (on[n] || rt.stored[n] || (io.hmi && inputs[n])) ? 1 : 0;
  }
  rt.vars = vars;
  return rt;
}

/** Prüfen ohne Ausführen: Fehler in Bedingungen, unbekannte Namen, doppelte Symbole. */
export function spsCheck(st) {
  if (st?.chains?.length) {
    const chains = spsChains(st);
    const other = chains.flatMap((c) => spsFlat(chainState(st, c)).map((s0) => `${String(c.name).trim()}.${String(s0.name ?? '').trim()}`));
    return [...new Set(chains.flatMap((c) => checkOne(chainState(st, c), other).map((m) => (m.startsWith('Symbol doppelt') ? m : `${c.name}: ${m}`))))];
  }
  return checkOne(st, []);
}

function checkOne(st, otherSteps) {
  const out = [];
  const names = (st.io || []).map((io) => String(io.name ?? '').trim()).filter(Boolean);
  const dup = names.filter((n, i) => names.indexOf(n) !== i);
  if (dup.length) out.push(`Symbol doppelt: ${[...new Set(dup)].join(', ')}`);
  const graph = spsGraph(st);
  const stepList = graph.flat.map((s) => String(s.name ?? '').trim());
  const dupSteps = stepList.filter((n, i) => n && stepList.indexOf(n) !== i);
  if (dupSteps.length) out.push(`Schrittname doppelt: ${[...new Set(dupSteps)].join(', ')}`);
  out.push(...graph.problems);
  const known = new Set([...names, ...stepList, ...otherSteps]);
  const check = (src, where) => {
    try {
      const walk = (t) => {
        if ('id' in t) {
          const base = t.id.includes('.') ? t.id.slice(0, t.id.lastIndexOf('.')) : t.id; // S_2.T, tonT1.Q
          if (!known.has(base)) out.push(`${where}: „${t.id}“ steht nicht in der Zuordnungstabelle`);
        } else if (t.a) { walk(t.a); if (t.b) walk(t.b); }
      };
      walk(spsParse(src));
    } catch (e) { out.push(`${where}: ${e.message}`); }
  };
  for (const t of graph.trans) check(t.cond, t.where);
  for (const s of graph.flat) {
    for (const a of s.actions || []) {
      if (String(a.cond ?? '').trim()) check(a.cond, `${s.name}, Bedingung`);
      if (SPS_TIMED.includes(a.q) && !Number.isFinite(spsTime(a.time))) out.push(`${s.name}: ${a.q} braucht eine Zeit (T#2s)`);
      if (a.var && !names.includes(String(a.var).trim())) out.push(`${s.name}: „${a.var}“ steht nicht in der Zuordnungstabelle`);
    }
  }
  return [...new Set(out)];
}

/**
 * Bild der Kette wie im Arbeitsblatt (Schritt, Transition, Aktionsblock A1–A4); aktive Schritte grün.
 * Verzweigungen: Alternativ mit einfacher Linie (jeder Zweig mit eigener Transition), parallel mit
 * Doppellinie; ein Sprung endet als Pfeil mit dem Namen des Ziels.
 * Mit edit: (+) und anklickbare Bereiche (data-step, data-trans, data-act, data-add-step, data-add-act,
 * data-fork, data-btrans, data-ptrans, data-add-branch, data-add-first).
 */
export function spsSvg(state, { active = [], vars = {}, edit = false } = {}) {
  const st = { ...spsDefault(), ...(state || {}) };
  const graph = spsGraph(st);
  const flat = graph.flat;
  const CH = 0.19; // Breite eines Zeichens bei 0,36
  const SW = 1.3;
  const SH = 0.95;
  const TR = 1.1; // Verbindung mit Transition
  const RH = 0.55; // Zeile im Aktionsblock
  const GAP = 0.5; // zwischen Zweigen
  const w1 = 0.95;
  const w2 = Math.max(2.4, ...flat.flatMap((s) => (s.actions || []).map((a) => String(a.text ?? '').length * CH + 0.4)));
  const w3 = Math.max(1.2, ...flat.flatMap((s) => (s.actions || []).map((a) => String(a.var ?? '').length * CH + 0.4)));
  const AW = w1 + w2 + w3;
  const ink = '#111';
  const tw = (c) => String(c ?? '').length * CH + 0.5; // Platz für eine Bedingung links der Linie
  const condText = (c) => String(c ?? '') || (edit ? '(Bedingung)' : '');
  const blockH = (s) => (s.actions || []).reduce((h, a) => h + RH * (String(a.cond ?? '').trim() ? 2 : 1), 0);
  const plus = (x, y, attr, title) => (edit ? `<g ${attr} style="cursor:pointer"><title>${escX(title)}</title><circle cx="${r3(x)}" cy="${r3(y)}" r="0.22" fill="#ffffff" stroke="#2563eb" stroke-width="0.03"/>`
    + `<text x="${r3(x)}" y="${r3(y + 0.11)}" font-size="0.32" text-anchor="middle" fill="#2563eb" ${FONT}>+</text></g>` : '');
  const initName = () => String((flat.find((x) => x.initial) || flat[0])?.name ?? '');
  /** Transition an (x, y): Strich, Bedingung links, klickbar über `attr`. */
  const transMark = (x, y, c, attr) => {
    let o = line(x - 0.2, y, x + 0.2, y, ink, 0.05);
    o += `<g ${attr}${edit ? ' style="cursor:pointer"' : ''}>`;
    if (edit) o += `<rect x="${r3(x - tw(condText(c)) - 0.2)}" y="${r3(y - 0.3)}" width="${r3(tw(condText(c)) + 0.4)}" height="0.6" fill="transparent"/>`;
    o += text(x - 0.3, y + 0.12, condText(c), { size: 0.34, anchor: 'end', fill: c ? '#222' : '#94a3b8' });
    return `${o}</g>`;
  };
  /** Reine UND-Verknüpfung (mind. zwei Signale, auch negiert)? → [{ name, neg }] für ein Gatter, sonst null. */
  const gateOf = (c) => {
    if (!String(c ?? '').trim()) return null;
    let tree;
    try { tree = spsParse(c); } catch { return null; }
    const out = [];
    const walk = (t) => {
      if (t.op === 'AND') return walk(t.a) && walk(t.b);
      if (t.id !== undefined) { out.push({ name: t.id, neg: false }); return true; }
      if (t.op === 'NOT' && t.a?.id !== undefined) { out.push({ name: t.a.id, neg: true }); return true; }
      return false;
    };
    return walk(tree) && out.length >= 2 ? out : null;
  };
  const GP = 0.42; // Abstand der Gatter-Eingänge
  const gateH = (g) => g.length * GP + 0.2;
  const gateW = (g) => Math.max(...g.map((x) => String(x.name).length)) * CH + 0.42 + 0.9 + 0.5 + 0.15;
  /** Transition mit UND-Gatter links: Eingänge mit Namen (Negation als Kreis), Ausgang zum Strich. */
  const gateMark = (x, y, c, g, attr) => {
    const bw = 0.9;
    const bx2 = x - 0.5;
    const bx = bx2 - bw;
    const h = gateH(g);
    const by = y - h / 2;
    let o = line(x - 0.2, y, x + 0.2, y, ink, 0.05);
    o += `<g ${attr}${edit ? ' style="cursor:pointer"' : ''}><title>${escX(c)}</title>`;
    if (edit) o += `<rect x="${r3(bx - gateW(g) + bw + 0.5)}" y="${r3(by - 0.1)}" width="${r3(gateW(g) + 0.2)}" height="${r3(h + 0.2)}" fill="transparent"/>`;
    o += `<rect x="${r3(bx)}" y="${r3(by)}" width="${bw}" height="${r3(h)}" fill="#ffffff" stroke="${ink}" stroke-width="0.04"/>`;
    o += text(bx + bw / 2, y + 0.12, '&', { size: 0.36, anchor: 'middle' });
    o += line(bx2, y, x - 0.2, y, ink, 0.03);
    g.forEach((inp, i) => {
      const iy = by + 0.1 + GP / 2 + i * GP;
      const end = inp.neg ? bx - 0.16 : bx;
      o += line(bx - 0.35, iy, end, iy, ink, 0.03);
      if (inp.neg) o += `<circle cx="${r3(bx - 0.08)}" cy="${r3(iy)}" r="0.08" fill="#ffffff" stroke="${ink}" stroke-width="0.03"/>`;
      o += text(bx - 0.42, iy + 0.11, String(inp.name), { size: 0.32, anchor: 'end', fill: '#222' });
    });
    return `${o}</g>`;
  };
  const jumpMark = (x, y, name) => arrow(x, y, x, y + 0.5, ink, 0.03, 0.15) + text(x + 0.15, y + 0.5, String(name ?? ''), { size: 0.3, fill: '#444' });

  // Jedes Teil: { w, h, cx, draw(ox, oy) } – die Linie kommt bei (ox+cx, oy) an und geht bei (ox+cx, oy+h) weiter.
  function stepBox(s) {
    const own = graph.uses.has(s.id);
    const hh = Math.max(SH, blockH(s));
    const gate = own ? gateOf(s.trans) : null;
    const TRs = gate ? Math.max(TR, gateH(gate) + 0.4) : TR;
    const L = SW / 2 + (own ? Math.max(1.2, gate ? gateW(gate) : tw(condText(s.trans))) : 0.3);
    const R = SW / 2 + ((s.actions || []).length ? 0.45 + AW + (edit ? 0.7 : 0.1) : (edit ? 0.8 : 0.2));
    const H = hh + (own ? TRs : 0.45);
    return {
      w: L + R, h: H, cx: L,
      draw(ox, oy) {
        const cx = ox + L;
        const SX = cx - SW / 2;
        const sy = oy + (hh - SH) / 2;
        const isOn = active.includes(s.id);
        let o = '';
        if (sy > oy) o += line(cx, oy, cx, sy, ink, 0.03);
        o += `<g data-step="${escX(s.id)}">`;
        o += `<rect x="${r3(SX)}" y="${r3(sy)}" width="${SW}" height="${SH}" fill="${isOn ? '#bbf7d0' : '#ffffff'}" stroke="${ink}" stroke-width="0.04"/>`;
        if (s.initial) o += `<rect x="${r3(SX + 0.1)}" y="${r3(sy + 0.1)}" width="${r3(SW - 0.2)}" height="${r3(SH - 0.2)}" fill="none" stroke="${ink}" stroke-width="0.03"/>`;
        o += text(cx, sy + SH / 2 + 0.13, String(s.name ?? ''), { size: 0.36, anchor: 'middle' });
        o += '</g>';
        o += line(cx, sy + SH, cx, oy + H, ink, 0.03);
        if (own) {
          const ty = oy + hh + TRs / 2;
          o += gate ? gateMark(cx, ty, s.trans, gate, `data-trans="${escX(s.id)}"`) : transMark(cx, ty, s.trans, `data-trans="${escX(s.id)}"`);
          o += plus(cx + 0.55, ty, `data-add-step="${escX(s.id)}"`, 'Einfügen: Schritt danach oder Verzweigung');
        } else o += plus(cx + 0.55, oy + hh + 0.22, `data-add-step="${escX(s.id)}"`, 'Einfügen: Schritt danach oder Verzweigung');
        // Aktionsblock
        const AX = SX + SW + 0.45;
        if (!(s.actions || []).length) o += plus(AX, sy + SH / 2, `data-add-act="${escX(s.id)}"`, 'Aktion hinzufügen');
        else {
          o += line(SX + SW, sy + SH / 2, AX, sy + SH / 2, ink, 0.03);
          let ay = oy + (hh - blockH(s)) / 2;
          for (const a of s.actions) {
            // Nur im aktiven Schritt grün: Dieselbe Variable steht oft in mehreren Schritten.
            const val = isOn && vars[String(a.var ?? '').trim()];
            const q = `${a.q || ''}${SPS_TIMED.includes(a.q) && a.time ? ` ${a.time}` : ''}`;
            o += `<g data-act="${escX(s.id)}|${escX(a.id)}"${edit ? ' style="cursor:pointer"' : ''}>`;
            o += `<rect x="${r3(AX)}" y="${r3(ay)}" width="${r3(AW)}" height="${RH}" fill="${val ? '#bbf7d0' : '#ffffff'}" stroke="${ink}" stroke-width="0.03"/>`;
            o += line(AX + w1, ay, AX + w1, ay + RH, ink, 0.03) + line(AX + w1 + w2, ay, AX + w1 + w2, ay + RH, ink, 0.03);
            o += text(AX + 0.08, ay + RH / 2 + 0.11, q, { size: q.length > 4 ? 0.24 : 0.32 });
            o += text(AX + w1 + w2 / 2, ay + RH / 2 + 0.12, String(a.text ?? ''), { size: 0.32, anchor: 'middle' });
            o += text(AX + w1 + w2 + w3 / 2, ay + RH / 2 + 0.12, String(a.var ?? ''), { size: 0.32, anchor: 'middle', bold: !!val });
            o += '</g>';
            ay += RH;
            if (String(a.cond ?? '').trim()) {
              o += `<rect x="${r3(AX)}" y="${r3(ay)}" width="${r3(AW)}" height="${RH}" fill="#ffffff" stroke="${ink}" stroke-width="0.03"/>`;
              o += text(AX + AW / 2, ay + RH / 2 + 0.12, String(a.cond), { size: 0.3, anchor: 'middle' });
              ay += RH;
            }
          }
          o += plus(AX + AW + 0.4, ay - RH / 2, `data-add-act="${escX(s.id)}"`, 'Aktion hinzufügen');
        }
        return o;
      },
    };
  }

  function seqBox(list) {
    const boxes = (Array.isArray(list) ? list : []).filter((el) => el && typeof el === 'object')
      .map((el) => (el.type === 'alt' ? altBox(el) : el.type === 'par' ? parBox(el) : stepBox(el)));
    if (!boxes.length) return { w: 0.8, h: 0, cx: 0.4, draw: () => '' };
    const L = Math.max(...boxes.map((b) => b.cx));
    const R = Math.max(...boxes.map((b) => b.w - b.cx));
    return {
      w: L + R, h: boxes.reduce((sum, b) => sum + b.h, 0), cx: L,
      draw(ox, oy) {
        let y = oy;
        let o = '';
        for (const b of boxes) { o += b.draw(ox + L - b.cx, y); y += b.h; }
        return o;
      },
    };
  }

  /** Zweige nebeneinander: Spalten mit Linie bei cols[i].x (relativ), Breite gesamt. */
  function columns(branches, head) {
    let x = 0;
    const cols = branches.map((b, i) => {
      const inner = seqBox(b.steps);
      const L = Math.max(inner.cx, head(b, i), 0.5);
      const R = Math.max(inner.w - inner.cx, edit ? 0.9 : 0.4);
      const col = { b, inner, x: x + L };
      x += L + R + GAP;
      return col;
    });
    return { cols, w: Math.max(0.8, x - GAP) };
  }

  function altBox(el) {
    const branches = el.branches || [];
    const { cols, w } = columns(branches, (b) => tw(condText(b.trans)) + 0.2);
    const inH = Math.max(0, ...cols.map((c) => c.inner.h));
    const anyJoin = cols.some((c) => !String(c.b.jump ?? '').trim());
    const H = 0.15 + TR + inH + (anyJoin ? 0.35 + 0.35 : 0.6);
    const cx0 = cols[0]?.x ?? 0.4;
    return {
      w: w + (edit ? 0.5 : 0), h: H, cx: cx0,
      draw(ox, oy) {
        const yd = oy + 0.15;
        let o = line(ox + cx0, oy, ox + cx0, yd, ink, 0.03);
        const xs = cols.map((c) => ox + c.x);
        // Auseinander: einfache Linie (anklickbar: Verzweigung bearbeiten)
        o += `<g data-fork="${escX(el.id)}"${edit ? ' style="cursor:pointer"' : ''}>`;
        if (edit) o += `<rect x="${r3(Math.min(...xs, ox + cx0) - 0.1)}" y="${r3(yd - 0.15)}" width="${r3(Math.max(...xs, ox + cx0) - Math.min(...xs, ox + cx0) + 0.2)}" height="0.3" fill="transparent"/>`;
        o += line(Math.min(...xs, ox + cx0), yd, Math.max(...xs, ox + cx0), yd, ink, 0.04);
        o += '</g>';
        o += plus(Math.max(...xs) + 0.45, yd, `data-add-branch="${escX(el.id)}"`, 'Zweig hinzufügen');
        const yc = yd + TR + inH + 0.35;
        const joins = [];
        for (const c of cols) {
          const x = ox + c.x;
          o += line(x, yd, x, yd + TR, ink, 0.03);
          o += transMark(x, yd + TR / 2, c.b.trans, `data-btrans="${escX(el.id)}|${escX(c.b.id)}"`);
          o += c.inner.draw(x - c.inner.cx, yd + TR);
          const end = yd + TR + c.inner.h;
          if (!(c.b.steps || []).length) o += plus(x + 0.45, end - 0.1 > yd + TR / 2 + 0.3 ? end - 0.1 : yd + TR - 0.15, `data-add-first="${escX(el.id)}|${escX(c.b.id)}"`, 'Schritt in den Zweig');
          const jump = String(c.b.jump ?? '').trim();
          if (jump) o += jumpMark(x, end, jump);
          else { o += line(x, end, x, yc, ink, 0.03); joins.push(x); }
        }
        // Zusammen: einfache Linie, weiter auf der Linie des ersten Zweigs
        if (anyJoin) {
          o += line(Math.min(...joins, ox + cx0), yc, Math.max(...joins, ox + cx0), yc, ink, 0.04);
          o += line(ox + cx0, yc, ox + cx0, oy + H, ink, 0.03);
        }
        return o;
      },
    };
  }

  function parBox(el) {
    const branches = el.branches || [];
    const { cols, w } = columns(branches, (b, i) => (i === 0 ? tw(condText(el.trans)) + 0.2 : 0.5));
    const inH = Math.max(0, ...cols.map((c) => c.inner.h));
    const H = 0.2 + 0.08 + 0.3 + inH + 0.3 + 0.08 + TR;
    const cx0 = cols[0]?.x ?? 0.4;
    return {
      w: w + (edit ? 0.5 : 0), h: H, cx: cx0,
      draw(ox, oy) {
        const xs = cols.map((c) => ox + c.x);
        const x1 = Math.min(...xs, ox + cx0) - 0.15;
        const x2 = Math.max(...xs, ox + cx0) + 0.15;
        const dbl = (y) => line(x1, y, x2, y, ink, 0.035) + line(x1, y + 0.08, x2, y + 0.08, ink, 0.035);
        const yt = oy + 0.2;
        let o = line(ox + cx0, oy, ox + cx0, yt, ink, 0.03);
        o += `<g data-fork="${escX(el.id)}"${edit ? ' style="cursor:pointer"' : ''}>`;
        if (edit) o += `<rect x="${r3(x1)}" y="${r3(yt - 0.12)}" width="${r3(x2 - x1)}" height="0.32" fill="transparent"/>`;
        o += `${dbl(yt)}</g>`;
        o += plus(x2 + 0.35, yt + 0.04, `data-add-branch="${escX(el.id)}"`, 'Zweig hinzufügen');
        const yb = yt + 0.08 + 0.3 + inH + 0.3;
        for (const c of cols) {
          const x = ox + c.x;
          const top = yt + 0.08;
          o += line(x, top, x, top + 0.3, ink, 0.03);
          o += c.inner.draw(x - c.inner.cx, top + 0.3);
          if (!(c.b.steps || []).length) o += plus(x + 0.45, top + 0.3, `data-add-first="${escX(el.id)}|${escX(c.b.id)}"`, 'Schritt in den Zweig');
          o += line(x, top + 0.3 + c.inner.h, x, yb, ink, 0.03);
        }
        o += dbl(yb);
        const ty = yb + 0.08 + TR / 2;
        o += line(ox + cx0, yb + 0.08, ox + cx0, oy + H, ink, 0.03);
        o += transMark(ox + cx0, ty, el.trans, `data-ptrans="${escX(el.id)}"`);
        return o;
      },
    };
  }

  const root = seqBox(st.steps);
  const last = (st.steps || [])[st.steps.length - 1];
  const open = !(last?.type === 'alt' && (last.branches || []).every((b) => String(b.jump ?? '').trim()));
  const back = st.back !== false && open && flat.length > 0;
  const W = root.w + 0.5;
  const H = 0.4 + root.h + (back ? 0.8 : 0.3);
  let out = svgOpen(W, H);
  out += root.draw(0.2, 0.4);
  if (back) out += jumpMark(0.2 + root.cx, 0.4 + root.h, initName());
  return `${out}</svg>`;
}

// ==================== Vorgabe + Schülerstand, Prüfen, Zeichnen ====================

const DEFAULTS = { zeiger: zeigerDefault, bode: bodeDefault, ortskurve: ortskurveDefault, logik: logikDefault, regelkreis: rkDefault, struktogramm: strukturDefault, sps: spsDefault, spspro: () => ({ ...plcDefault(), plant: plantExample() }), sql: sqlDefault, code: codeDefault,
  esp32: () => ({ code: ESP32_START, board: { display: 'led', analog: 'poti', backlight: 'on', speaker: 'on', bounce: false } }),
  antwort: () => ({ format: 'text', lines: 4, text: '' }), zeichnung: () => ({ template: null }) };
/** Startcode des ESP32-Labors (ohne Vorgabe). */
const ESP32_START = '// ESP32 auf dem Carrier-Board: die unterste LED blinkt.\n// LEDs der Leiste sind nullaktiv: LOW = an.\n\nconst int LED = 9;\n\nvoid setup()\n{\n  pinMode(LED, OUTPUT);\n}\n\nvoid loop()\n{\n  digitalWrite(LED, LOW);\n  delay(500);\n  digitalWrite(LED, HIGH);\n  delay(500);\n}\n';
/** Listen, deren Einträge die Lehrkraft einzeln mit locked: true festlegen kann. */
const LOCKABLE = { zeiger: ['items'], bode: ['params', 'curves'], ortskurve: ['params', 'curves'], logik: ['parts', 'wires'], sps: ['io', 'steps'], spspro: ['io', 'blocks', 'consts'] };

export function labDefault(name) {
  return DEFAULTS[name] ? DEFAULTS[name]() : {};
}

/** Wirksamer Stand: Vorgabe (oder Grundeinstellung) mit dem Stand des Schülers; Festes aus der Vorgabe gilt. */
export function labMerge(name, preset, state) {
  const base = preset && typeof preset === 'object' && Object.keys(preset).length ? preset : labDefault(name);
  if (!state || typeof state !== 'object') return JSON.parse(JSON.stringify(base));
  const out = { ...JSON.parse(JSON.stringify(base)), ...JSON.parse(JSON.stringify(state)) };
  // SQL-Labor: Datenbank und Rechte bestimmt immer die Vorgabe.
  // Antwortfeld: Art und Größe bestimmt die Vorgabe; Zeichnung: die Vorlage ebenso (der Schüler hat `drawing`).
  if (name === 'antwort') for (const k of ['format', 'lines', 'solution']) { if (base[k] === undefined) delete out[k]; else out[k] = base[k]; }
  if (name === 'zeichnung') for (const k of ['template', 'solution']) { if (base[k] === undefined) delete out[k]; else out[k] = JSON.parse(JSON.stringify(base[k])); }
  if (name === 'sql') for (const k of ['db', 'script', 'dbLabel', 'schema', 'allowWrite', 'solution', 'check']) { if (base[k] === undefined) delete out[k]; else out[k] = JSON.parse(JSON.stringify(base[k])); }
  // Code-Labor: Sprache, Tests, Regeln und Musterlösung bestimmt die Vorgabe; `start` = Startcode (↺).
  if (name === 'code') {
    for (const k of ['lang', 'tests', 'rules', 'solution', 'examTests', 'mode', 'parsons', 'distractors', 'joins', 'indent']) { if (base[k] === undefined) delete out[k]; else out[k] = JSON.parse(JSON.stringify(base[k])); }
    out.start = typeof base.code === 'string' ? base.code : '';
  }
  // ESP32-Labor: Startcode (↺) und ob Schüler Beispiele sehen, bestimmt die Vorgabe; Jumper/Regler dürfen sie ändern.
  if (name === 'esp32') {
    out.start = typeof base.code === 'string' ? base.code : '';
    if (base.examples === undefined) delete out.examples; else out.examples = base.examples;
    // Prüfungen, Musterlösung und ob die Klassenarbeit Ergebnisse zeigt: immer aus der Vorgabe.
    for (const k of ['tests', 'solution', 'examTests']) { if (base[k] === undefined) delete out[k]; else out[k] = JSON.parse(JSON.stringify(base[k])); }
    out.board = { ...(base.board || {}), ...(state.board || {}) };
  }
  // Logik: Soll-Schaltung und ob Schüler bauen dürfen, bestimmt immer die Vorgabe.
  if (name === 'logik') for (const k of ['goal', 'lockAll']) { if (base[k] === undefined) delete out[k]; else out[k] = JSON.parse(JSON.stringify(base[k])); }
  if (name === 'regelkreis') rkMerge(base, out);
  if (name === 'struktogramm') strukturMerge(base, out);
  for (const key of LOCKABLE[name] || []) {
    const fixed = (Array.isArray(base[key]) ? base[key] : []).filter((x) => x && x.locked);
    if (name === 'logik' && key === 'wires' && base.lockAll) {
      // Nur bedienen: Die Schaltung ist die der Vorgabe. Gespeicherte Drähte zählen nur an eigenen Teilen und nur an
      // Eingängen, die die Vorgabe nicht belegt – sonst blieb nach einer geänderten Vorgabe die alte Verdrahtung
      // zusätzlich stehen (doppelte Verbindungen im Stift-Editor, 2026-12-19).
      const baseIds = new Set((base.parts || []).map((p) => p?.id));
      const driven = new Set((base.wires || []).map((b) => `${b.to}:${b.pin ?? 0}`));
      out.wires = [...(base.wires || []), ...(Array.isArray(state.wires) ? state.wires : [])
        .filter((w) => w && (!baseIds.has(w.from) || !baseIds.has(w.to)) && !driven.has(`${w.to}:${w.pin ?? 0}`))];
      continue;
    }
    const baseList = Array.isArray(base[key]) ? base[key] : [];
    const inBase = (x) => x.id !== undefined && baseList.some((b) => b && b.id === x.id);
    const fixedOf = (x) => fixed.find((f) => f.id !== undefined && f.id === x.id);
    // Reihenfolge des Schülerstands; Feste kommen aus der Vorgabe. Im Stand als fest gespeichert, in der Vorgabe
    // aber nicht mehr fest (🔒 entfernt): bleibt – ohne 🔒. Feste, die die Vorgabe gar nicht mehr hat, fallen weg.
    const list = [];
    for (const x of Array.isArray(state[key]) ? state[key] : []) {
      if (!x) continue;
      const f = fixedOf(x);
      if (f) { if (!list.includes(f)) list.push(f); continue; }
      if (x.locked && !inBase(x)) continue;
      if (x.locked) { const { locked: _l, ...rest } = x; list.push(rest); } else list.push(x);
    }
    // Feste, die im Stand fehlen: hinter ihren Vorgänger aus der Vorgabe (sonst an den Anfang).
    fixed.forEach((f) => {
      if (list.includes(f)) return;
      let at = 0;
      for (let i = baseList.indexOf(f) - 1; i >= 0; i--) {
        const k = list.findIndex((y) => y === baseList[i] || (y.id !== undefined && y.id === baseList[i]?.id));
        if (k >= 0) { at = k + 1; break; }
      }
      list.splice(at, 0, f);
    });
    out[key] = list.map((x) => (fixed.includes(x) ? JSON.parse(JSON.stringify(x)) : x));
  }
  // Feste Eingänge der Logik: Der Schüler darf sie trotzdem schalten.
  if (name === 'logik') {
    const on = new Map((Array.isArray(state.parts) ? state.parts : []).map((p) => [p?.id, p?.on]));
    out.parts = (out.parts || []).map((p) => (p.type === 'in' && on.has(p.id) ? { ...p, on: on.get(p.id) } : p));
  }
  // SPS: vorgegebene Anlage (🔒) gilt, wie die Lehrkraft sie gebaut hat – Schüler bedienen sie nur.
  if ((name === 'sps' || name === 'spspro' || name === 'logik') && base.plant?.locked) out.plant = JSON.parse(JSON.stringify(base.plant));
  // SPS-Labor: Das HMI-Bild baut nur die Lehrkraft (Vorgabe) – Schüler bedienen es.
  if (name === 'sps') { if (base.hmi) out.hmi = JSON.parse(JSON.stringify(base.hmi)); else delete out.hmi; }
  if (name === 'spspro' && base.hmi?.locked) out.hmi = JSON.parse(JSON.stringify(base.hmi));
  if (name === 'spspro' && base.mes?.locked) out.mes = JSON.parse(JSON.stringify(base.mes));
  // Zeitdiagramm der Vorgabe: Raster und Rechte bestimmt die Lehrkraft, die Eingänge auch (außer freeInputs).
  if (name === 'logik' && base.timing) {
    for (const k of ['timing', 'steps', 'dt', 'showSim', 'check', 'freeInputs', 'randMin', 'randMax', 'score']) { if (base[k] === undefined) delete out[k]; else out[k] = base[k]; }
    delete out.ownTiming; // Zeitdiagramm aus der Vorgabe, nicht vom Schüler eingeschaltet
    if (!base.freeInputs) { if (base.signals) out.signals = JSON.parse(JSON.stringify(base.signals)); else delete out.signals; }
  }
  if (name === 'logik' && base.lockAll) {
    const ids = new Set((base.parts || []).map((p) => p.id));
    out.parts = [...(base.parts || []).map((p) => ({ ...p, locked: true, on: (state.parts || []).find((q) => q.id === p.id)?.on ?? p.on })),
      ...(Array.isArray(state.parts) ? state.parts : []).filter((p) => !ids.has(p.id))];
  }
  return out;
}

/**
 * Kopierten Laborstand einsetzen (📥 Einfügen). Lehrkraft (Vorgabe): der Stand, wie er ist – auch mit seinen
 * 🔒. Sonst (Schüler, Lehrerlösung): Was die Vorgabe festlegt, bleibt; der eingefügte Stand kommt als eigener
 * dazu – mitgebrachte 🔒 zählen dort nicht (sonst fiele z. B. eine festgelegte Zuordnungstabelle weg).
 */
export function labPasted(name, preset, state, teacher = false) {
  const st = JSON.parse(JSON.stringify(state || {}));
  if (teacher) {
    const base = preset && typeof preset === 'object' && Object.keys(preset).length ? preset : labDefault(name);
    return { ...JSON.parse(JSON.stringify(base)), ...st };
  }
  for (const key of LOCKABLE[name] || []) {
    if (Array.isArray(st[key])) st[key] = st[key].map((x) => { if (x && typeof x === 'object') { const { locked: _l, ...rest } = x; return rest; } return x; });
  }
  if (st.plant && typeof st.plant === 'object') delete st.plant.locked;
  if (st.mes && typeof st.mes === 'object') delete st.mes.locked;
  return labMerge(name, preset, st);
}

/** Fehler eines Labor-Bausteins (für validateDocSpec). */
export function labValidate(block) {
  const errors = [];
  if (!LAB_NAMES.includes(block?.lab)) errors.push(`lab: eines von ${LAB_NAMES.join(', ')}.`);
  if (block?.preset !== undefined) {
    if (!block.preset || typeof block.preset !== 'object' || Array.isArray(block.preset)) errors.push('preset: Objekt mit der Vorgabe des Labors.');
    else if (JSON.stringify(block.preset).length > LAB_MAX_JSON) errors.push('preset: zu groß.');
    else {
      const p = block.preset;
      const listMax = { items: 80, params: 30, curves: 10, parts: 200, wires: 400, io: 120, steps: 80, blocks: 60, consts: 100 };
      for (const [k, max] of Object.entries(listMax)) {
        if (block.lab === 'logik' && k === 'steps') continue;
        if (p[k] !== undefined && (!Array.isArray(p[k]) || p[k].length > max)) errors.push(`preset.${k}: Liste mit höchstens ${max} Einträgen.`);
      }
      if (block.lab === 'antwort') {
        if (p.format !== undefined && !ANSWER_FORMATS.includes(p.format)) errors.push(`preset.format: ${ANSWER_FORMATS.join(', ')} (Text, Relationenmodell mit PK/FK-Markierung, Code).`);
        if (p.lines !== undefined && !(Number.isInteger(p.lines) && p.lines >= 1 && p.lines <= 40)) errors.push('preset.lines: Höhe in Zeilen, 1 bis 40.');
        if (p.text !== undefined && typeof p.text !== 'string') errors.push('preset.text: Anfangstext.');
        if (p.solution !== undefined && typeof p.solution !== 'string') errors.push('preset.solution: Musterlösung als Text (Schüler sehen sie nur mit 💡).');
      }
      if (block.lab === 'zeichnung') {
        const okPic = (v) => v === null || (v && typeof v === 'object' && typeof v.src === 'string' && /^(data:image\/svg\+xml;base64,|https:\/\/|\/api\/)/.test(v.src));
        if (p.template !== undefined && !okPic(p.template)) errors.push('preset.template: { src: data:image/svg+xml;base64,… (draw.io-SVG), w, h } oder null.');
        if (p.solution !== undefined && !okPic(p.solution)) errors.push('preset.solution: Musterlösung als draw.io-SVG { src, w, h }.');
      }
      if ((block.lab === 'sps' || block.lab === 'spspro' || block.lab === 'logik') && p.plant !== undefined && (!p.plant || typeof p.plant !== 'object' || !Array.isArray(p.plant.items) || p.plant.items.length > 200)) {
        errors.push('preset.plant: { w, h, items: [...] } mit höchstens 200 Elementen.');
      }
      if ((block.lab === 'sps' || block.lab === 'spspro') && p.hmi !== undefined && (!p.hmi || typeof p.hmi !== 'object' || !Array.isArray(p.hmi.items) || p.hmi.items.length > 200
        || (p.hmi.pages !== undefined && (!Array.isArray(p.hmi.pages) || p.hmi.pages.length > 12)))) {
        errors.push('preset.hmi: { w, h, pages?: [{ id, name }], items: [...] } mit höchstens 200 Elementen und 12 Seiten.');
      }
      if (block.lab === 'spspro' && p.mes !== undefined) errors.push(...mesValidate(p.mes));
      if (block.lab === 'sql') {
        if (p.db !== undefined && !SQL_DB_NAMES.includes(p.db)) errors.push(`preset.db: eine von ${SQL_DB_NAMES.join(', ')} – oder eigenes Skript in preset.script.`);
        if (p.script !== undefined && typeof p.script !== 'string') errors.push('preset.script: MySQL-Skript (CREATE TABLE … ; INSERT INTO …) als Text.');
        if (p.allowWrite !== undefined && typeof p.allowWrite !== 'boolean') errors.push('preset.allowWrite: true oder false.');
        if (p.query !== undefined && typeof p.query !== 'string') errors.push('preset.query: SQL-Befehl als Text.');
        if (p.solution !== undefined && typeof p.solution !== 'string') errors.push('preset.solution: Musterlösung als SQL-Text (Schüler sehen sie nur, wenn Lösungen freigegeben sind).');
        if (p.check !== undefined && (!p.check || typeof p.check !== 'object' || !Number.isInteger(p.check.cols) || !Number.isInteger(p.check.rows))) errors.push('preset.check: Fingerabdruck der Musterlösung – trägt das Labor selbst ein (Musterlösung im Labor festlegen).');
      }
      if (block.lab === 'code') errors.push(...codeValidate(p));
      if (block.lab === 'regelkreis') errors.push(...rkValidate(p));
      if (block.lab === 'struktogramm') errors.push(...strukturValidate(p));
      if (block.lab === 'esp32') {
        if (p.code !== undefined && typeof p.code !== 'string') errors.push('preset.code: Arduino-Programm (C++) als Text – Startcode für die Schüler.');
        if (p.board !== undefined) {
          const b = p.board;
          if (!b || typeof b !== 'object') errors.push('preset.board: { display: "led"|"7seg", analog: "poti"|"ldr", backlight: "prg"|"pwm"|"on", speaker: "on"|"off", bounce: true|false }.');
          else {
            if (b.display !== undefined && !['led', '7seg'].includes(b.display)) errors.push('preset.board.display: "led" (LED-Leiste) oder "7seg" (7-Segment-Anzeige).');
            if (b.analog !== undefined && !['poti', 'ldr'].includes(b.analog)) errors.push('preset.board.analog: "poti" oder "ldr".');
            if (b.backlight !== undefined && !['prg', 'pwm', 'on'].includes(b.backlight)) errors.push('preset.board.backlight: "prg", "pwm" oder "on".');
            if (b.speaker !== undefined && !['on', 'off'].includes(b.speaker)) errors.push('preset.board.speaker: "on" oder "off".');
          }
        }
        if (p.examples !== undefined && typeof p.examples !== 'boolean') errors.push('preset.examples: true oder false (Beispiele für Schüler zeigen).');
        if (p.solution !== undefined && typeof p.solution !== 'string') errors.push('preset.solution: Musterlösung (Arduino-Programm) als Text – Schüler sehen sie nur mit 💡.');
        if (p.examTests !== undefined && typeof p.examTests !== 'boolean') errors.push('preset.examTests: true = Schüler sehen in der Klassenarbeit, welche Prüfungen bestanden sind.');
        if (p.tests !== undefined) {
          const ok = Array.isArray(p.tests) && p.tests.length <= 30 && p.tests.every((t) => t && typeof t === 'object' && typeof t.id === 'string' && t.id
            && Array.isArray(t.steps) && t.steps.length <= 200 && t.steps.every((s) => s && typeof s === 'object' && Number.isFinite(Number(s.t)) && (s.set || s.expect)));
          if (!ok) errors.push('preset.tests: [{ id: "t1", label, points, hidden, steps: [{ t: ms, set: { S1: true, poti: 0.5, serial: "…" } } | { t: ms, within: ms, expect: { bar: "10100000", led12: 1, lcd: ["Zeile 1", null], serial: "Text", tone: 440 } }] }] – höchstens 30 Prüfungen.');
          else if (new Set(p.tests.map((t) => t.id)).size !== p.tests.length) errors.push('preset.tests: jede Prüfung braucht eine eigene id.');
        }
      }
      if (block.lab === 'logik' && Array.isArray(p.parts)) {
        for (const part of p.parts) if (!LOGIK_TYPES[part?.type]) { errors.push(`preset.parts: unbekannter Typ „${part?.type}“ (${Object.keys(LOGIK_TYPES).join(', ')}).`); break; }
        for (const part of p.parts) if (part?.pt !== undefined && !(Number(part.pt) >= 0 && Number(part.pt) <= 3600)) { errors.push(`preset.parts: pt (Zeit in s) von „${part.id}“ zwischen 0 und 3600.`); break; }
        for (const part of p.parts) if (part?.pv !== undefined && !(Number.isInteger(Number(part.pv)) && Number(part.pv) >= 0 && Number(part.pv) <= 9999)) { errors.push(`preset.parts: pv (Vorgabewert des Zählers) von „${part.id}“ ganzzahlig 0 bis 9999.`); break; }
        if (Array.isArray(p.wires)) {
          const byId = new Map(p.parts.map((x) => [x?.id, x]));
          for (const w of p.wires) {
            const src = byId.get(w?.from);
            if (w?.out !== undefined && !(Number.isInteger(w.out) && src && w.out >= 0 && w.out < logikOuts(src).length)) { errors.push(`preset.wires: out (Nummer des Ausgangs, 0 = erster) von ${w.from} → ${w.to} passt nicht – nur CTUD hat zwei (0 = QU, 1 = QD).`); break; }
          }
        }
      }
      if (block.lab === 'logik') {
        if (p.steps !== undefined && !(Number.isInteger(p.steps) && p.steps >= 2 && p.steps <= LOGIK_STEPS_MAX)) errors.push(`preset.steps: Rasterschritte im Zeitdiagramm, 2 bis ${LOGIK_STEPS_MAX}.`);
        if (p.dt !== undefined && !(Number(p.dt) > 0)) errors.push('preset.dt: Sekunden je Rasterschritt (größer 0).');
        if (p.score !== undefined && !['cells', 'rows'].includes(p.score)) errors.push('preset.score: "cells" (jedes Feld zählt) oder "rows" (nur ganz richtige Zeilen).');
        for (const k of ['signals', 'answers']) {
          if (p[k] === undefined) continue;
          if (!p[k] || typeof p[k] !== 'object' || Array.isArray(p[k]) || !Object.values(p[k]).every((v) => typeof v === 'string' && /^[01-]*$/.test(v) && v.length <= LOGIK_STEPS_MAX)) errors.push(`preset.${k}: { ID: "0011…" } – je Rasterschritt 0 oder 1${k === 'answers' ? ' (- = leer)' : ''}.`);
        }
      }
      if ((block.lab === 'bode' || block.lab === 'ortskurve') && Array.isArray(p.curves)) {
        for (const c of p.curves) {
          try { parseExpr(String(c?.expr ?? '')); } catch (e) { errors.push(`preset.curves: „${c?.expr}“ – ${e.message}.`); break; }
        }
      }
    }
  }
  return errors;
}

/**
 * Texte für LibreOffice (Druck über die Vorlage): Bei Schriftgrößen unter 1 Einheit (hier cm) lässt es
 * zentrierten und rechtsbündigen Text weg. Deshalb jeder Text 100-fach groß und mit scale(0.01) zurück –
 * im Browser sieht das gleich aus.
 */
export function svgPrintTexts(svg) {
  const scale = (attrs, keys) => keys.reduce((a, k) => a.replace(new RegExp(`(\\s${k}=")(-?[\\d.]+)(")`), (_q, pre, v, post) => `${pre}${r3(Number(v) * 100)}${post}`), attrs);
  return String(svg).replace(/<text\b([^>]*)>([\s\S]*?)<\/text>/g, (m, attrs, inner) => {
    if (/\btransform=/.test(attrs)) return m;
    // Tiefgestellte Indizes (<tspan dy font-size>, z. B. I_1) mit umrechnen – sonst bleiben sie winzig und fehlen im Druck.
    const body = inner.replace(/<tspan\b([^>]*)>/g, (_t, ta) => `<tspan${scale(ta, ['x', 'y', 'dx', 'dy', 'font-size'])}>`);
    return `<text transform="scale(0.01)"${scale(attrs, ['x', 'y', 'font-size'])}>${body}</text>`;
  });
}

/** SVG des Labors (Vorgabe bzw. Stand) – für Anzeige ohne Bedienung, Druck und „Aufs Blatt“. */
export function labSvg(block, state = null, opts = {}) {
  return svgPrintTexts(labSvgRaw(block, state, opts));
}

function labSvgRaw(block, state = null, opts = {}) {
  const st = labMerge(block?.lab, block?.preset, state);
  try {
    switch (block?.lab) {
      case 'zeiger': return zeigerSvg(st, opts);
      case 'bode': return bodeSvg(st, opts);
      case 'ortskurve': return ortskurveSvg(st, opts);
      case 'logik': return logikStackSvg(st.timing ? logikTimingPrintSvg(st, opts) : st.plant && Array.isArray(st.plant.items) ? withPlant(logikSvg(st, opts), { ...st, io: logikPlantIo(st) }, opts) : logikSvg(st, opts), logikIoSvg(st));
      case 'regelkreis': return rkSvg(st);
      case 'struktogramm': return strukturSvg(st, opts);
      case 'sps': return withHmi(st.plant && Array.isArray(st.plant.items) ? spsWithPlant(st, opts) : spsAllSvg(st, opts), st, opts);
      case 'spspro': return proSvg(st, opts);
      case 'sql': return sqlSvg(st, opts);
      case 'code': return codeSvg(st, opts);
      case 'esp32': return codeSvg({ code: st.code, lang: 'cpp' }, { ...opts, title: 'ESP32-Programm (Arduino-C++)' });
      case 'antwort': return answerSvg(st, opts);
      case 'zeichnung': return drawingSvg(st, opts);
      default: return '';
    }
  } catch (e) {
    return `${svgOpen(10, 1)}${text(0.2, 0.65, `Labor: ${e.message}`, { size: 0.35, fill: '#b00' })}</svg>`;
  }
}

/**
 * SPS-Labor mit Anlage als ein Bild (Druck, „Bild“, Aufs Blatt): Blatt hoch – Anlage unter der Kette,
 * Blatt quer (opts.landscape) – daneben; wie auf dem Bildschirm. Die Anlage ohne Raster und Endlagen.
 */
/** Alle Ketten nebeneinander, jede mit ihrem Namen darüber (eine Kette: wie spsSvg). */
function spsAllSvg(st, opts = {}) {
  const chains = spsChains(st);
  if (chains.length < 2) return spsSvg(st, opts);
  let x = 0;
  let H = 0;
  const parts = chains.map((c) => {
    const svg = spsSvg(chainState(st, c), opts);
    const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    const w = vb ? Number(vb[1]) : 10;
    const h = vb ? Number(vb[2]) : 10;
    const g = `<g transform="translate(${r3(x)} 0.8)">${text(0.2, -0.25, c.name, { size: 0.45, bold: true })}${svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')}</g>`;
    x += w + 0.8;
    H = Math.max(H, h + 0.8);
    return g;
  });
  return `${svgOpen(Math.max(1, x - 0.8), H)}${parts.join('')}</svg>`;
}

function spsWithPlant(st, opts = {}) {
  return withPlant(spsAllSvg(st, opts), st, opts);
}

/** Bild links/oben (Kette, Bausteinstruktur) mit der Anlage daneben bzw. darunter. */
function withPlant(chain, st, opts = {}) {
  const vb = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(chain);
  const W1 = vb ? Number(vb[1]) : 10;
  const H1 = vb ? Number(vb[2]) : 10;
  const inner = chain.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const plant = JSON.parse(JSON.stringify(st.plant));
  plantUpgrade(plant);
  const p = plantSvgParts(plant, { io: st.io || [], print: true });
  const GAP = 0.6;
  let sc;
  let px;
  let py;
  let W;
  let H;
  if (opts.landscape) {
    const th = Math.max(H1, 7);
    sc = th / p.h;
    px = W1 + GAP;
    py = 0;
    W = px + p.w * sc;
    H = Math.max(H1, th);
  } else {
    const tw = Math.max(W1, 12);
    sc = tw / p.w;
    px = 0;
    py = H1 + GAP;
    W = Math.max(W1, tw);
    H = py + p.h * sc;
  }
  return `${svgOpen(W, H)}<g>${inner}</g><g transform="translate(${r3(px)} ${r3(py)}) scale(${r3(sc)})">${p.defs ? `<defs>${p.defs}</defs>` : ''}${p.body}</g></svg>`;
}

/** SPS-Labor Pro: Bausteinstruktur, Anlage und HMI-Bild. */
function proSvg(st, opts = {}) {
  let main = plcOverviewSvg(st);
  if (st.plant && Array.isArray(st.plant.items)) main = withPlant(main, st, opts);
  return withHmi(main, st, opts);
}

/** Bild mit dem HMI (alle Seiten) – quer daneben, hoch darunter, je Seite etwa 8 cm breit. */
function withHmi(main, st, opts = {}) {
  if (!Array.isArray(st.hmi?.items) || !st.hmi.items.length) return main;
  const dims = (svg) => { const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg); return m ? [Number(m[1]), Number(m[2])] : [10, 10]; };
  const inner = (svg) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  // Eingabefelder mit ihrem Startwert aus dem HMI-Datenbaustein
  const inputs = Object.fromEntries(plcVars(plcHmiDb(st), 'static').filter((v) => v.name && String(v.init ?? '').trim()).map((v) => [String(v.name).trim(), String(v.init).trim()]));
  const hmi = hmiPrintSvg(st.hmi, { inputs, landscape: opts.landscape });
  const [W1, H1] = dims(main);
  const [w2, h2] = dims(hmi);
  const sc = 8 / (Number(st.hmi.w) || 12);
  const GAP = 0.6;
  const [px, py] = opts.landscape ? [W1 + GAP, 0] : [0, H1 + GAP];
  const W = opts.landscape ? px + w2 * sc : Math.max(W1, w2 * sc);
  const H = opts.landscape ? Math.max(H1, h2 * sc) : py + h2 * sc;
  return `${svgOpen(W, H)}<g>${inner(main)}</g><g transform="translate(${r3(px)} ${r3(py)}) scale(${r3(sc)})">${inner(hmi)}</g></svg>`;
}

/** Bilder eines Labors im Druck (labSvg mit opts.part = 0, 1 …): Struktogramm/PAP je Unterprogramm eins, sonst 1. */
export function labPartCount(block) {
  return block?.lab === 'struktogramm' ? strukturPartCount(labMerge(block.lab, block.preset, null)) : 1;
}

/** Breite des Bildes in cm (aus dem SVG). */
export function labSvgWidthCm(svg) {
  const m = /width="([\d.]+)cm"/.exec(String(svg || ''));
  return m ? Number(m[1]) : 16;
}

// ==================== SQL-Labor: Druckbild ====================
//
// Rechnen geht nur im Browser (sql.js, sql-core.js); gedruckt wird, was das Labor im Stand mitführt:
// den Aufbau der Datenbank (schema), den Befehl (query) und das letzte Ergebnis (result).

/** Mitgelieferte Datenbanken (src/labs/sql-db/<name>.sql). */
export const SQL_DATABASES = [
  { name: 'fahrschule_1', label: 'Fahrschule (1 Tabelle)' },
  { name: 'fahrschule_3', label: 'Fahrschule (3 Tabellen)' },
  { name: 'fahrschule_5', label: 'Fahrschule (5 Tabellen)' },
  { name: 'fahrradvermietung_1', label: 'Fahrradvermietung (1 Tabelle)' },
  { name: 'fahrradvermietung_4', label: 'Fahrradvermietung (4 Tabellen)' },
  { name: 'fahrradvermietung_7', label: 'Fahrradvermietung (7 Tabellen, mit allen Orten)' },
  { name: 'kino_1', label: 'Kino (1 Tabelle)' },
  { name: 'musikschule_4', label: 'Musikschule (4 Tabellen)' },
];
export const SQL_DB_NAMES = SQL_DATABASES.map((d) => d.name);

function sqlDefault() {
  return { db: 'fahrschule_5', allowWrite: false, query: '' };
}

const MONO = 'font-family="DejaVu Sans Mono, Liberation Mono, monospace"';
/** Textbreite (cm) grob: Ziffern/Kleinbuchstaben schmaler als Großbuchstaben. */
const sqlW = (s, size, mono = false) => [...String(s)].reduce((w, c) => w + size * (mono ? 0.6 : /[A-ZÄÖÜMWmw]/.test(c) ? 0.68 : /[ilj.,:;'|!() ]/.test(c) ? 0.26 : /[tfr]/.test(c) ? 0.36 : 0.56), 0);

function sqlSvg(st, { width = 16 } = {}) {
  const W = width;
  const parts = [];
  let y = 0.55;
  const dbLabel = st.dbLabel || SQL_DATABASES.find((d) => d.name === st.db)?.label || (st.script ? 'eigene Datenbank' : st.db || '');
  parts.push(text(0.1, y, `SQL-Labor – Datenbank ${dbLabel}`, { size: 0.36, bold: true }));
  y += 0.25;
  // Aufbau: tabelle (schlüssel, spalte, ↑fremdschlüssel)
  for (const t of Array.isArray(st.schema) ? st.schema.slice(0, 12) : []) {
    y += 0.5;
    let x = 0.1;
    const size = 0.3;
    const put = (s, { under = false, bold = false } = {}) => {
      const w = sqlW(s, size) * (bold ? 1.12 : 1);
      if (x + w > W - 0.1) { y += 0.42; x = 0.6; }
      parts.push(text(x, y, s, { size, bold }));
      if (under) parts.push(line(x, y + 0.06, x + w, y + 0.06, '#222', 0.02));
      x += w;
    };
    put(t.name, { bold: true });
    x += 0.1;
    put('(');
    (t.columns || []).forEach((c, i) => {
      if (i) { put(','); x += 0.1; }
      put(`${c.fk ? '↑' : ''}${c.name}`, { under: !!c.pk });
    });
    put(')');
  }
  const query = String(st.query || '').trim();
  if (query) {
    y += 0.45;
    const lines = query.split('\n').slice(0, 14);
    const h = lines.length * 0.42 + 0.3;
    parts.push(`<rect x="0.1" y="${r3(y)}" width="${r3(W - 0.2)}" height="${r3(h)}" fill="#f4f6fa" stroke="#9aa5b8" stroke-width="0.02"/>`);
    lines.forEach((l, i) => parts.push(`<text x="0.3" y="${r3(y + 0.45 + i * 0.42)}" font-size="0.32" ${MONO} fill="#1b2a4a">${escX(l)}</text>`));
    y += h;
  }
  const res = st.result;
  if (res && (res.error || res.message)) {
    y += 0.55;
    parts.push(text(0.1, y, res.error ? `Fehler: ${res.error}` : res.message, { size: 0.3, fill: res.error ? '#b00' : '#226622' }));
  } else if (res && Array.isArray(res.columns) && res.columns.length) {
    y += 0.3;
    const cols = res.columns.slice(0, 10);
    const rows = (res.rows || []).slice(0, 25);
    const size = 0.28;
    const need = cols.map((c, i) => Math.max(sqlW(c, size), ...rows.map((r) => sqlW(r[i] === null ? 'NULL' : r[i], size))) + 0.3);
    const total = need.reduce((a, b) => a + b, 0);
    const k = total > W - 0.2 ? (W - 0.2) / total : 1;
    const ws = need.map((n) => n * k);
    const rh = 0.42;
    const tableH = (rows.length + 1) * rh;
    parts.push(`<rect x="0.1" y="${r3(y)}" width="${r3(ws.reduce((a, b) => a + b, 0))}" height="${r3(rh)}" fill="#e8ecf3"/>`);
    let x = 0.1;
    cols.forEach((c, i) => {
      parts.push(text(x + 0.12, y + 0.3, c, { size: size * Math.min(1, k + 0.15), bold: true }));
      rows.forEach((r, j) => parts.push(text(x + 0.12, y + 0.3 + (j + 1) * rh, r[i] === null || r[i] === undefined ? 'NULL' : String(r[i]), { size: size * Math.min(1, k + 0.15) })));
      parts.push(line(x, y, x, y + tableH, '#9aa5b8', 0.015));
      x += ws[i];
    });
    parts.push(line(x, y, x, y + tableH, '#9aa5b8', 0.015));
    for (let j = 0; j <= rows.length + 1; j++) parts.push(line(0.1, y + j * rh, x, y + j * rh, '#9aa5b8', 0.015));
    y += tableH;
    const more = (res.total ?? rows.length) - rows.length;
    y += 0.4;
    parts.push(text(0.1, y, `${res.total ?? rows.length} ${(res.total ?? rows.length) === 1 ? 'Zeile' : 'Zeilen'}${more > 0 ? ` (${more} nicht gezeigt)` : ''}`, { size: 0.26, fill: '#555' }));
  }
  y += 0.35;
  return `${svgOpen(W, y)}${parts.join('')}</svg>`;
}


// ==================== Code-Labor ====================

/** Programm (mit Zeilennummern, lange Zeilen umbrochen), Ausgabe und Stand der Tests; ohne Code: Schreiblinien. */
function codeSvg(st, { width = 16, title = null } = {}) {
  const W = width;
  const size = 0.3;
  const lh = 0.44;
  const cw = size * 0.6; // Breite eines Zeichens (Festbreitenschrift)
  const parts = [];
  let y = 0.5;
  const parsons = st.mode === 'parsons';
  const arranged = parsons && Array.isArray(st.arranged) && st.arranged.length;
  parts.push(text(0.1, y, title || (parsons ? `${codeLangLabel(st.lang)}: Zeilen ordnen` : `${codeLangLabel(st.lang)}-Programm`), { size: 0.34, bold: true }));
  if (parsons && !arranged) {
    // Arbeitsblatt: die Teile gemischt in Kästen, davor ein Feld für die Nummer
    const { pieces } = parsonsPieces(st);
    const by = new Map(pieces.map((x) => [x.id, x]));
    y += 0.35;
    for (const id of parsonsShuffled(pieces, st.lang)) {
      const pc = by.get(id);
      const h = pc.lines.length * lh + 0.2;
      parts.push(`<rect x="0.1" y="${r3(y)}" width="0.7" height="${r3(Math.min(h, 0.7))}" fill="#fff" stroke="#9aa5b8" stroke-width="0.02"/>`);
      parts.push(`<rect x="1.0" y="${r3(y)}" width="${r3(W - 1.1)}" height="${r3(h)}" fill="#f6f8fb" stroke="#9aa5b8" stroke-width="0.02" rx="0.08"/>`);
      pc.lines.forEach((l, i) => parts.push(`<text x="${r3(1.2 + Math.max(0, l.rel) * 4 * cw)}" y="${r3(y + 0.42 + i * lh)}" font-size="${size}" ${MONO} fill="#1b2a4a" xml:space="preserve">${escX(l.text)}</text>`));
      y += h + 0.15;
    }
    y += 0.2;
    return `${svgOpen(W, y)}${parts.join('')}</svg>`;
  }
  const code = String(arranged ? parsonsCode(st, st.arranged) : st.code ?? '').replace(/\s+$/, '');
  const rows = [];
  const fit = Math.max(20, Math.floor((W - 1.3) / cw));
  code.split('\n').slice(0, 60).forEach((l, i) => {
    const s = l.replace(/\t/g, '    ');
    for (let k = 0; k === 0 || k < s.length; k += fit) rows.push({ n: k === 0 ? i + 1 : '', t: s.slice(k, k + fit) });
  });
  y += 0.25;
  if (!code) {
    const n = 10;
    const h = n * 0.75 + 0.2;
    parts.push(`<rect x="0.1" y="${r3(y)}" width="${r3(W - 0.2)}" height="${r3(h)}" fill="#fff" stroke="#9aa5b8" stroke-width="0.02"/>`);
    for (let i = 1; i <= n; i++) parts.push(line(0.35, y + i * 0.75, W - 0.35, y + i * 0.75, '#d1d5db', 0.015));
    y += h;
  } else {
    const h = rows.length * lh + 0.25;
    parts.push(`<rect x="0.1" y="${r3(y)}" width="${r3(W - 0.2)}" height="${r3(h)}" fill="#f6f8fb" stroke="#9aa5b8" stroke-width="0.02"/>`);
    parts.push(line(0.85, y, 0.85, y + h, '#d1d5db', 0.015));
    rows.forEach((r, i) => {
      const ty = y + 0.43 + i * lh;
      if (r.n !== '') parts.push(`<text x="0.72" y="${r3(ty)}" font-size="${size * 0.85}" ${MONO} fill="#9aa5b8" text-anchor="end">${r.n}</text>`);
      parts.push(`<text x="1.0" y="${r3(ty)}" font-size="${size}" ${MONO} fill="#1b2a4a" xml:space="preserve">${escX(r.t)}</text>`);
    });
    y += h;
  }
  const outText = String(st.out ?? '').replace(/\s+$/, '');
  if (outText) {
    y += 0.5;
    parts.push(text(0.1, y, 'Ausgabe', { size: 0.28, bold: true, fill: '#555' }));
    const lines = outText.split('\n').slice(0, 15).map((l) => (l.length > fit ? `${l.slice(0, fit - 1)}…` : l));
    y += 0.15;
    const h = lines.length * lh + 0.2;
    parts.push(`<rect x="0.1" y="${r3(y)}" width="${r3(W - 0.2)}" height="${r3(h)}" fill="#fff" stroke="#c7ced9" stroke-width="0.02"/>`);
    lines.forEach((l, i) => parts.push(`<text x="0.3" y="${r3(y + 0.42 + i * lh)}" font-size="${size}" ${MONO} fill="#333" xml:space="preserve">${escX(l)}</text>`));
    y += h;
  }
  if (st.result && Array.isArray(st.result.items) && (st.tests || []).length) {
    const sc = codeScore(st, [...st.result.items, ...checkRules(code, st.rules || [], st.lang)]);
    y += 0.5;
    parts.push(text(0.1, y, `Tests: ${sc.passed} von ${sc.count} Prüfungen bestanden`, { size: 0.28, fill: sc.passed === sc.count ? '#226622' : '#8a5a00' }));
  }
  y += 0.3;
  return `${svgOpen(W, y)}${parts.join('')}</svg>`;
}


// ==================== Antwortfeld und Zeichnung (bewertet die Lehrkraft) ====================

/**
 * Antworttext: `++…++` unterstrichen (Primärschlüssel), `+~…~+` gestrichelt unterstrichen (Fremdschlüssel).
 * → Zeilen aus Stücken { text, mark: null | 'pk' | 'fk' }.
 */
export function answerRuns(text) {
  return String(text ?? '').split('\n').map((lineText) => {
    const out = [];
    const re = /\+\+([^\n]+?)\+\+|\+~([^\n]+?)~\+/g;
    let at = 0;
    for (const m of lineText.matchAll(re)) {
      if (m.index > at) out.push({ text: lineText.slice(at, m.index), mark: null });
      out.push({ text: m[1] ?? m[2], mark: m[1] !== undefined ? 'pk' : 'fk' });
      at = m.index + m[0].length;
    }
    if (at < lineText.length) out.push({ text: lineText.slice(at), mark: null });
    return out;
  });
}

/** Antwort als sicheres HTML (Ergebnisansicht der Lehrkraft, Rückmeldung). */
export function answerHtml(text, format = 'text') {
  const rows = answerRuns(text).map((runs) => runs.map((r) => {
    const t = escX(r.text);
    return r.mark === 'pk' ? `<u class="ans-pk">${t}</u>` : r.mark === 'fk' ? `<u class="ans-fk" style="text-decoration-style:dashed">${t}</u>` : t;
  }).join(''));
  return format === 'code' ? `<pre class="ans-code">${rows.join('\n')}</pre>` : rows.join('<br>');
}

function answerSvg(st, { width = 16 } = {}) {
  const W = width;
  const lines = Number.isInteger(st.lines) ? st.lines : 4;
  const lh = 0.8;
  const H = lines * lh + 0.3;
  const mono = st.format === 'code';
  const size = mono ? 0.32 : 0.36;
  const parts = [`<rect x="0.02" y="0.02" width="${r3(W - 0.04)}" height="${r3(H - 0.04)}" fill="#ffffff" stroke="#9ca3af" stroke-width="0.02"/>`];
  for (let i = 1; i <= lines; i++) parts.push(line(0.25, i * lh + 0.05, W - 0.25, i * lh + 0.05, '#d1d5db', 0.015));
  answerRuns(st.text).slice(0, lines).forEach((runs, i) => {
    let x = 0.3;
    const y = (i + 1) * lh - 0.12;
    for (const r of runs) {
      const w = sqlW(r.text, size, mono);
      parts.push(`<text x="${r3(x)}" y="${r3(y)}" font-size="${size}" ${mono ? MONO : FONT} fill="#1d4ed8" xml:space="preserve">${escX(r.text)}</text>`);
      if (r.mark) parts.push(line(x, y + 0.07, x + w, y + 0.07, '#1d4ed8', 0.025, r.mark === 'fk' ? ' stroke-dasharray="0.12 0.08"' : ''));
      x += w;
    }
  });
  return `${svgOpen(W, H)}${parts.join('')}</svg>`;
}

/** Zeichnung: das Bild (Schüler oder Vorlage) als <image> – im Druck setzt worksheets.service es als Bild. */
function drawingSvg(st, { width = 16 } = {}) {
  const pic = st.drawing || st.template;
  const W = width;
  if (!pic?.src) {
    const H = 6;
    return `${svgOpen(W, H)}<rect x="0.02" y="0.02" width="${r3(W - 0.04)}" height="${r3(H - 0.04)}" fill="#fff" stroke="#9ca3af" stroke-width="0.02" stroke-dasharray="0.2 0.12"/>${text(W / 2, H / 2, 'Zeichnung (draw.io)', { size: 0.4, fill: '#6b7280', anchor: 'middle' })}</svg>`;
  }
  const w = Number(pic.w) || 600;
  const h = Number(pic.h) || 400;
  const dw = Math.min(W, (w / 96) * 2.54);
  const dh = (dw * h) / w;
  return `${svgOpen(dw, dh)}<image x="0" y="0" width="${r3(dw)}" height="${r3(dh)}" href="${escX(pic.src)}" xlink:href="${escX(pic.src)}"/></svg>`;
}
