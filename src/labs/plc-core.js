// ==================== SPS-LABOR PRO: KERN ====================
//
// Bausteinstruktur wie in TIA: Main [OB1], FB, FC, DB (global, Instanz), Zeitglieder und Zähler als
// Multiinstanzen im FB (Static). Jeder Baustein hat seine Deklarationstabelle und Netzwerke – je Netzwerk
// SCL (Text) oder FUP (Grafik, wird für die Ausführung in SCL übersetzt: fupToScl). Ohne DOM, damit der
// Server dieselbe Datei für den Druck lädt (src/core/browser-module.ts): Importe nur einzeilig aus
// Geschwisterdateien, "export" nur vor function/const/class am Zeilenanfang.
//
// Stand des Labors (lab 'spspro'):
//   io      – Schnittstelle Anlage–SPS (PLC-Variablen): { id, kind: in|out|mem, name, type, addr, desc, contact }
//             Gleicher Aufbau wie im SPS-Labor – so hängt die Anlage (plant-core.js) unverändert daran.
//   blocks  – Bausteine { id, type: OB|FB|FC|DB, name, no, comment, vars: { input: [...], … }, nets, ret, of, hmi }
//             Variable: { id, name, type, init, comment }. Netzwerk: { id, lang: 'SCL', title, code } oder
//             { id, lang: 'FUP', title, rungs: [{ id, src: Pin, coils: [{ op: '='|'S'|'R', var }] }] }.
//             Der DB mit hmi: true ist die Schnittstelle SPS–HMI (Variable mit hmi: Taster|Schalter|Lampe|…).
//   consts  – Anwenderkonstanten (PLC-Variablentabelle): { id, name, type, value, comment }, im Programm "NAME".
//   plant   – Anlage wie im SPS-Labor.
//   mes     – Auftragstabelle des eingebauten MES (mes-core.js).
//
// Ablauf: plcCompile(st) → prog (Fehler je Netzwerk und Zeile), plcInit(st, prog) → rt,
// plcCycle(st, rt, prog, inputs, dt) → rt.tags (Ausgänge für die Anlage), rt.dbs (Datenbausteine).

export class PlcError extends Error {
  constructor(msg, line = 0) { super(msg); this.line = line; }
}

export const PLC_ELEM = ['BOOL', 'INT', 'DINT', 'UINT', 'UDINT', 'REAL', 'TIME'];
const B = 'BOOL';
const TIMER = { in: { IN: B, PT: 'TIME' }, out: { Q: B, ET: 'TIME' } };
/** Bibliotheksbausteine (IEC 61131-3) – nur als Multiinstanz im FB (Static) oder in einem Instanz-DB. */
export const PLC_STD_FB = {
  TON: TIMER, TP: TIMER, TOF: TIMER,
  CTU: { in: { CU: B, R: B, PV: 'INT' }, out: { Q: B, CV: 'INT' } },
  CTD: { in: { CD: B, LD: B, PV: 'INT' }, out: { Q: B, CV: 'INT' } },
  CTUD: { in: { CU: B, CD: B, R: B, LD: B, PV: 'INT' }, out: { QU: B, QD: B, CV: 'INT' } },
  R_TRIG: { in: { CLK: B }, out: { Q: B } },
  F_TRIG: { in: { CLK: B }, out: { Q: B } },
  RS: { in: { S: B, R1: B }, out: { Q1: B } },
  SR: { in: { S1: B, R: B }, out: { Q1: B } },
};
export const PLC_SECTIONS = {
  OB: ['temp', 'const'],
  FB: ['input', 'output', 'inout', 'static', 'temp', 'const'],
  FC: ['input', 'output', 'inout', 'temp', 'const'],
  DB: ['static'],
  UDT: ['fields'],
};
export const PLC_SECTION_LABEL = { input: 'Input', output: 'Output', inout: 'InOut', static: 'Static', temp: 'Temp', const: 'Constant', fields: 'Struktur' };
export const PLC_HMI_KINDS = [['button', 'Taster'], ['switch', 'Schalter'], ['lamp', 'Lampe'], ['input', 'Eingabe'], ['display', 'Anzeige']];
const MAX_LOOP = 100000;
const MAX_DEPTH = 16;

const lc = (s) => String(s ?? '').trim().toLowerCase();
const clone = (v) => JSON.parse(JSON.stringify(v));

// ==================== Werte und Typen ====================

const wrap16 = (v) => ((((Math.trunc(v) + 32768) % 65536) + 65536) % 65536) - 32768;
const wrap32 = (v) => Number(BigInt.asIntN(32, BigInt(Math.trunc(Number.isFinite(v) ? v : 0))));
const wrapU16 = (v) => ((Math.trunc(v) % 65536) + 65536) % 65536;
const wrapU32 = (v) => Number(BigInt.asUintN(32, BigInt(Math.trunc(Number.isFinite(v) ? v : 0))));
const isInt = (t) => t === 'INT' || t === 'DINT' || t === 'UINT' || t === 'UDINT' || t === 'ANYINT';
const isNum = (t) => isInt(t) || t === 'REAL';
/** Ganzzahl nach IEC runden: x,5 zur geraden Zahl. */
function roundEven(v) {
  const f = Math.floor(v);
  const d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}
/** Wert für eine Variable vom Typ t ablegen. */
export function plcCoerce(t, v) {
  switch (t) {
    case 'BOOL': return !!v;
    case 'INT': return wrap16(Number(v) || 0);
    case 'DINT': case 'TIME': return wrap32(Number(v) || 0);
    case 'UINT': return wrapU16(Number(v) || 0);
    case 'UDINT': return wrapU32(Number(v) || 0);
    case 'REAL': return Number(v) || 0;
    default: return v;
  }
}

/** Zeit „3s“, „1s500ms“, „2m30s“, „1.5s“, „100ms“ → ms (null, wenn ungültig). */
export function plcTime(src) {
  let s = String(src ?? '').trim().replace(/^(?:T|TIME|LT)#/i, '').replace(/_/g, '').toLowerCase();
  if (!s) return null;
  let sign = 1;
  if (s.startsWith('-')) { sign = -1; s = s.slice(1); }
  const unit = { d: 86400000, h: 3600000, m: 60000, s: 1000, ms: 1 };
  let ms = 0;
  let rest = s;
  while (rest) {
    const m = /^(\d+(?:\.\d+)?)(ms|d|h|m|s)/.exec(rest);
    if (!m) return null;
    ms += Number(m[1]) * unit[m[2]];
    rest = rest.slice(m[0].length);
  }
  return sign * Math.round(ms);
}
/** ms → T#1s500ms */
export function plcTimeText(ms) {
  let v = Math.round(Number(ms) || 0);
  if (v === 0) return 'T#0ms';
  const neg = v < 0;
  v = Math.abs(v);
  const parts = [];
  for (const [u, f] of [['d', 86400000], ['h', 3600000], ['m', 60000], ['s', 1000], ['ms', 1]]) {
    const n = Math.floor(v / f);
    if (n) { parts.push(`${n}${u}`); v -= n * f; }
  }
  return `T#${neg ? '-' : ''}${parts.join('')}`;
}
/** Anzeige eines Werts (Beobachten). */
export function plcShow(t, v) {
  if (v === undefined || v === null) return '–';
  if (Array.isArray(v)) {
    const a = parseArr(t);
    const items = v.slice(0, 8).map((x) => plcShow(a?.of, x));
    return `[${items.join(', ')}${v.length > 8 ? ', …' : ''}]`;
  }
  if (typeof v === 'object') return `{${Object.entries(v).filter(([k]) => !k.startsWith('__')).slice(0, 6).map(([k, x]) => `${k}=${plcShow(typeof x === 'boolean' ? 'BOOL' : '', x)}`).join(', ')}}`;
  if (t === 'BOOL') return v ? 'TRUE' : 'FALSE';
  if (t === 'TIME') return plcTimeText(v);
  if (t === 'REAL') return Number.isInteger(v) ? `${v}.0` : String(Math.round(v * 1e6) / 1e6);
  return String(v);
}
/** Startwert aus der Deklarationstabelle. */
export function plcInitValue(t, init) {
  const s = String(init ?? '').trim();
  if (t === 'BOOL') return /^(true|1)$/i.test(s);
  if (t === 'TIME') return plcTime(s) ?? 0;
  if (!s) return 0;
  const n = Number(s.replace(/^(U?D?INT|REAL)#/i, ''));
  return plcCoerce(t, Number.isFinite(n) ? n : 0);
}

// ==================== Bausteine ====================

export const plcBlocks = (st) => (Array.isArray(st?.blocks) ? st.blocks : []);
/** Anwenderkonstanten (nur benannte). */
export const plcConsts = (st) => (Array.isArray(st?.consts) ? st.consts : []).filter((c) => c && String(c.name ?? '').trim());
export const plcBlockByName = (st, name) => plcBlocks(st).find((b) => lc(b.name) === lc(name)) || null;
export const plcMain = (st) => plcBlocks(st).find((b) => b.type === 'OB' && Number(b.no) === 1) || plcBlocks(st).find((b) => b.type === 'OB') || null;
export const plcHmiDb = (st) => plcBlocks(st).find((b) => b.type === 'DB' && b.hmi) || null;
export function plcVars(b, sec) { return Array.isArray(b?.vars?.[sec]) ? b.vars[sec] : []; }
/** Alle Variablen eines Bausteins mit Bereich (Instanz-DB: die des FB). */
export function plcAllVars(st, b) {
  if (!b) return [];
  if (b.type === 'DB' && b.of) {
    const u = plcUdt(st, b.of);
    if (u) return plcVars(u, 'fields').map((v) => ({ ...v, sec: 'static' }));
    const fb = plcBlockByName(st, b.of);
    return fb ? ['input', 'output', 'inout', 'static'].flatMap((sec) => plcVars(fb, sec).map((v) => ({ ...v, sec }))) : [];
  }
  return (PLC_SECTIONS[b.type] || []).flatMap((sec) => plcVars(b, sec).map((v) => ({ ...v, sec })));
}
/** Kurzname „Main [OB1]“. */
export function plcBlockLabel(b) {
  return `${b?.name || '?'} [${b?.type || '?'}${b?.no ?? ''}]`;
}
/** Nächste freie Nummer eines Bausteintyps (DB: ab 1, OB: Main = 1). */
export function plcNextNo(st, type) {
  const used = new Set(plcBlocks(st).filter((b) => b.type === type).map((b) => Number(b.no)));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

/** Schnittstelle eines FB-Typs (eigener FB oder Bibliothek): Name → { sec, type }. */
function fbIface(st, type) {
  const std = PLC_STD_FB[String(type).toUpperCase()];
  if (std) {
    const m = new Map();
    for (const [n, t] of Object.entries(std.in)) m.set(lc(n), { name: n, sec: 'input', type: t });
    for (const [n, t] of Object.entries(std.out)) m.set(lc(n), { name: n, sec: 'output', type: t });
    return m;
  }
  const fb = plcBlockByName(st, type);
  if (!fb || fb.type !== 'FB') return null;
  const m = new Map();
  for (const sec of ['input', 'output', 'inout', 'static']) for (const v of plcVars(fb, sec)) if (v.name) m.set(lc(v.name), { name: String(v.name).trim(), sec, type: normType(st, v.type) });
  return m;
}
const ARR_RE = /^ARRAY\s*\[\s*(-?\d+)\s*\.\.\s*(-?\d+)\s*\]\s*OF\s+(.+)$/i;
/** ARRAY[lo..hi] OF T → { lo, hi, of } (sonst null). */
export function parseArr(t) {
  const m = ARR_RE.exec(String(t ?? '').trim());
  return m ? { lo: Number(m[1]), hi: Number(m[2]), of: m[3].trim() } : null;
}
/** PLC-Datentyp (UDT, Struktur) zu einem Typnamen. */
export const plcUdt = (st, t) => { const b = plcBlockByName(st, String(t ?? '').trim().replace(/^"|"$/g, '')); return b?.type === 'UDT' ? b : null; };
/** Feld oder Struktur (keine Instanz, kein Grundtyp). */
const isComposite = (st, t) => !!parseArr(t) || !!plcUdt(st, t);
/** Typname vereinheitlichen: Grundtypen und Bibliotheksbausteine groß, eigene FB/UDT mit ihrem Namen, ARRAY[lo..hi] OF T. */
function normType(st, t) {
  const s = String(t ?? '').trim();
  const up = s.toUpperCase();
  if (PLC_ELEM.includes(up) || PLC_STD_FB[up]) return up;
  const a = parseArr(s);
  if (a) return `ARRAY[${a.lo}..${a.hi}] OF ${normType(st, a.of)}`;
  const b = plcBlockByName(st, s.replace(/^"|"$/g, ''));
  return b?.type === 'FB' || b?.type === 'UDT' ? b.name : s;
}

/** Neue Instanz eines FB (Werte aller Ein-/Ausgänge und Statics, Multiinstanzen verschachtelt). */
function makeInstance(st, type, depth = 0) {
  const up = String(type).toUpperCase();
  if (PLC_STD_FB[up]) {
    const o = { __type: up };
    for (const [n, t] of Object.entries({ ...PLC_STD_FB[up].in, ...PLC_STD_FB[up].out })) o[n] = plcCoerce(t, 0);
    return o;
  }
  const fb = plcBlockByName(st, type);
  const o = { __type: fb?.name || type };
  if (!fb || depth > MAX_DEPTH) return o;
  for (const sec of ['input', 'output', 'inout', 'static']) {
    for (const v of plcVars(fb, sec)) {
      if (!v.name || sec === 'inout') continue;
      o[String(v.name).trim()] = makeValue(st, normType(st, v.type), v.init, depth + 1);
    }
  }
  return o;
}
function makeValue(st, t, init, depth = 0) {
  if (PLC_ELEM.includes(t)) return plcInitValue(t, init);
  const a = parseArr(t);
  if (a) {
    const n = Math.max(0, Math.min(10000, a.hi - a.lo + 1));
    // Startwert: eine Zahl für alle oder Liste „1, 2, 3“
    const list = String(init ?? '').replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
    const of = normType(st, a.of);
    return Array.from({ length: n }, (_, i) => makeValue(st, of, list.length > 1 ? list[i] : list[0], depth + 1));
  }
  const u = plcUdt(st, t);
  if (u) {
    const o = {};
    if (depth > MAX_DEPTH) return o;
    for (const v of plcVars(u, 'fields')) if (v.name) o[String(v.name).trim()] = makeValue(st, normType(st, v.type), v.init, depth + 1);
    return o;
  }
  return makeInstance(st, t, depth);
}

// ==================== SCL: Zerlegen ====================

const KW = new Set(['IF', 'THEN', 'ELSIF', 'ELSE', 'END_IF', 'CASE', 'OF', 'END_CASE', 'FOR', 'TO', 'BY', 'DO', 'END_FOR', 'WHILE', 'END_WHILE',
  'REPEAT', 'UNTIL', 'END_REPEAT', 'EXIT', 'CONTINUE', 'RETURN', 'AND', 'OR', 'XOR', 'NOT', 'MOD', 'TRUE', 'FALSE', 'REGION', 'END_REGION']);
const OPS = [':=', '=>', '<=', '>=', '<>', '**', '..', '=', '<', '>', '+', '-', '*', '/', '(', ')', ',', ';', ':', '.', '&', '[', ']'];
const ID_RE = /^[A-Za-z_ÄÖÜäöüß][A-Za-z0-9_ÄÖÜäöüß]*/;

export function plcLex(src) {
  const s = String(src ?? '');
  const toks = [];
  let i = 0;
  let line = 1;
  const push = (k, v, len) => { toks.push({ k, v, line }); i += len; };
  while (i < s.length) {
    const c = s[i];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (s.startsWith('//', i)) { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (s.startsWith('(*', i) || s.startsWith('/*', i)) {
      const j = s.indexOf(c === '(' ? '*)' : '*/', i + 2);
      const stop = j < 0 ? s.length : j + 2;
      for (let k = i; k < stop; k++) if (s[k] === '\n') line++;
      i = stop;
      continue;
    }
    const rest = s.slice(i, i + 64);
    let m = /^(?:T|TIME|LT)#-?[0-9][0-9a-zA-Z_.]*/i.exec(rest);
    if (m) {
      const ms = plcTime(m[0]);
      if (ms === null) throw new PlcError(`Zeit „${m[0]}“ verstehe ich nicht (z. B. T#3s, T#1s500ms, T#2m)`, line);
      push('time', ms, m[0].length);
      continue;
    }
    m = /^(INT|DINT|UINT|UDINT|REAL|BOOL)#([0-9.eE+-]+|TRUE|FALSE)/i.exec(rest);
    if (m) {
      const t = m[1].toUpperCase();
      const v = t === 'BOOL' ? /^(true|1)$/i.test(m[2]) : Number(m[2]);
      push(t === 'BOOL' ? 'bool' : t === 'REAL' ? 'real' : 'int', v, m[0].length);
      continue;
    }
    m = /^(2|8|16)#([0-9A-Fa-f_]+)/.exec(rest);
    if (m) { push('int', parseInt(m[2].replace(/_/g, ''), Number(m[1])), m[0].length); continue; }
    m = /^\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?/.exec(rest);
    if (m) {
      const real = /[.eE]/.test(m[0]);
      push(real ? 'real' : 'int', Number(m[0].replace(/_/g, '')), m[0].length);
      continue;
    }
    if (c === '"') {
      const j = s.indexOf('"', i + 1);
      if (j < 0 || s.slice(i, j).includes('\n')) throw new PlcError('Anführungszeichen " nicht geschlossen', line);
      push('gid', s.slice(i + 1, j), j - i + 1);
      continue;
    }
    if (c === '#') {
      m = ID_RE.exec(s.slice(i + 1, i + 80));
      if (!m) throw new PlcError('Nach # muss ein Name folgen (#Variable)', line);
      push('lid', m[0], m[0].length + 1);
      continue;
    }
    if (c === "'") throw new PlcError('Zeichenketten (\'…\') gibt es hier nicht', line);
    m = ID_RE.exec(rest);
    if (m) {
      const up = m[0].toUpperCase();
      if (up === 'REGION') { while (i < s.length && s[i] !== '\n') i++; continue; }
      if (up === 'END_REGION') { i += m[0].length; continue; }
      if (KW.has(up)) push('kw', up, m[0].length);
      else push('id', m[0], m[0].length);
      continue;
    }
    const op = OPS.find((o) => s.startsWith(o, i));
    if (!op) throw new PlcError(`Unbekanntes Zeichen „${c}“`, line);
    push('op', op, op.length);
  }
  toks.push({ k: 'eof', v: '', line });
  return toks;
}

/** SCL-Text → Liste von Anweisungen (noch ohne Typen). Fehler: PlcError mit Zeile. */
export function plcParse(src) {
  const t = plcLex(src);
  let p = 0;
  const peek = (o = 0) => t[Math.min(p + o, t.length - 1)];
  const next = () => t[p++];
  const is = (k, v, o = 0) => { const x = peek(o); return x.k === k && (v === undefined || x.v === v); };
  const isKw = (...vs) => peek().k === 'kw' && vs.includes(peek().v);
  const show = (x) => (x.k === 'eof' ? 'Ende' : x.k === 'gid' ? `"${x.v}"` : x.k === 'lid' ? `#${x.v}` : String(x.v));
  const fail = (what) => { throw new PlcError(`${what} erwartet, gefunden: ${show(peek())}`, peek().line); };
  const expect = (k, v, what) => { if (!is(k, v)) fail(what || `„${v}“`); return next(); };
  const semi = () => { if (is('op', ';')) next(); else fail('„;“'); };
  const endKw = (kw) => { expect('kw', kw, kw); if (is('op', ';')) next(); };

  function access() {
    const x = next();
    if (!['id', 'lid', 'gid'].includes(x.k)) { p--; fail('Variable'); }
    let node = { k: 'name', name: x.v, local: x.k === 'lid', quoted: x.k === 'gid', line: x.line };
    for (;;) {
      if (is('op', '.') && ['id', 'gid', 'lid'].includes(peek(1).k)) {
        next();
        const f = next();
        node = { k: 'field', obj: node, field: f.v, line: f.line };
      } else if (is('op', '[')) {
        const l = next().line;
        const idx = expr();
        if (is('op', ',')) throw new PlcError('Mehrdimensionale Felder gibt es hier nicht – ARRAY OF ARRAY verwenden: #a[i][j]', peek().line);
        expect('op', ']', '„]“');
        node = { k: 'index', obj: node, idx, line: l };
      } else break;
    }
    return node;
  }
  function args() {
    expect('op', '(', '„(“');
    const list = [];
    if (is('op', ')')) { next(); return list; }
    for (;;) {
      if ((is('id') || is('lid')) && (is('op', ':=', 1) || is('op', '=>', 1))) {
        const n = next();
        const op = next().v;
        const line = n.line;
        list.push(op === '=>' ? { name: n.v, out: true, target: access(), line } : { name: n.v, e: expr(), line });
      } else list.push({ e: expr(), line: peek().line });
      if (is('op', ',')) { next(); continue; }
      expect('op', ')', '„,“ oder „)“');
      return list;
    }
  }
  function primary() {
    const x = peek();
    if (x.k === 'int' || x.k === 'real') { next(); return { k: 'lit', v: x.v, lt: x.k === 'int' ? 'ANYINT' : 'REAL', line: x.line }; }
    if (x.k === 'time') { next(); return { k: 'lit', v: x.v, lt: 'TIME', line: x.line }; }
    if (x.k === 'bool') { next(); return { k: 'lit', v: x.v, lt: 'BOOL', line: x.line }; }
    if (x.k === 'kw' && (x.v === 'TRUE' || x.v === 'FALSE')) { next(); return { k: 'lit', v: x.v === 'TRUE', lt: 'BOOL', line: x.line }; }
    if (is('op', '(')) { next(); const e = expr(); expect('op', ')', '„)“'); return e; }
    if (['id', 'lid', 'gid'].includes(x.k)) {
      const a = access();
      if (is('op', '(')) return { k: 'call', callee: a, args: args(), line: a.line };
      return a;
    }
    fail('Wert oder Variable');
    return null;
  }
  function unary() {
    if (is('op', '-')) { const l = next().line; const a = unary(); return a.k === 'lit' && isNum(a.lt) ? { ...a, v: -a.v } : { k: 'un', op: '-', a, line: l }; }
    if (is('op', '+')) { next(); return unary(); }
    if (isKw('NOT')) { const l = next().line; return { k: 'un', op: 'NOT', a: unary(), line: l }; }
    return primary();
  }
  const binLevel = (sub, ops) => () => {
    let a = sub();
    for (;;) {
      const x = peek();
      const op = (x.k === 'op' || x.k === 'kw') && ops.includes(x.v) ? x.v : null;
      if (!op) return a;
      next();
      a = { k: 'bin', op: op === '&' ? 'AND' : op, a, b: sub(), line: x.line };
    }
  };
  const pow = binLevel(unary, ['**']);
  const mul = binLevel(pow, ['*', '/', 'MOD']);
  const add = binLevel(mul, ['+', '-']);
  const cmp = binLevel(add, ['<', '>', '<=', '>=']);
  const eq = binLevel(cmp, ['=', '<>']);
  const and = binLevel(eq, ['AND', '&']);
  const xor = binLevel(and, ['XOR']);
  const expr = binLevel(xor, ['OR']);

  function stmts(stop) {
    const out = [];
    while (!is('eof') && !stop()) {
      const s = stmt();
      if (s) out.push(s);
    }
    return out;
  }
  function caseLabelStart() {
    if (is('int') || (is('op', '-') && is('int', undefined, 1))) return true;
    return (is('id') || is('lid') || is('gid')) && (is('op', ':', 1) || is('op', ',', 1) || is('op', '..', 1));
  }
  function caseValue() {
    if (is('op', '-')) { next(); const x = expect('int', undefined, 'Zahl'); return { k: 'lit', v: -x.v, lt: 'ANYINT', line: x.line }; }
    if (is('int')) { const x = next(); return { k: 'lit', v: x.v, lt: 'ANYINT', line: x.line }; }
    return access();
  }
  function stmt() {
    const x = peek();
    if (is('op', ';')) { next(); return null; }
    if (x.k === 'kw') {
      switch (x.v) {
        case 'IF': {
          next();
          const arms = [];
          let c = expr();
          expect('kw', 'THEN', 'THEN');
          arms.push({ c, body: stmts(() => isKw('ELSIF', 'ELSE', 'END_IF')) });
          let els = null;
          while (isKw('ELSIF')) { next(); c = expr(); expect('kw', 'THEN', 'THEN'); arms.push({ c, body: stmts(() => isKw('ELSIF', 'ELSE', 'END_IF')) }); }
          if (isKw('ELSE')) { next(); els = stmts(() => isKw('END_IF')); }
          endKw('END_IF');
          return { k: 'if', arms, els, line: x.line };
        }
        case 'CASE': {
          next();
          const e = expr();
          expect('kw', 'OF', 'OF');
          const arms = [];
          let els = null;
          while (!is('eof') && !isKw('ELSE', 'END_CASE')) {
            if (!caseLabelStart()) fail('Fall (z. B. 1: oder 2..5:)');
            const labels = [];
            for (;;) {
              const lo = caseValue();
              let hi = lo;
              if (is('op', '..')) { next(); hi = caseValue(); }
              labels.push([lo, hi]);
              if (is('op', ',')) { next(); continue; }
              break;
            }
            expect('op', ':', '„:“');
            arms.push({ labels, body: stmts(() => isKw('ELSE', 'END_CASE') || caseLabelStart()) });
          }
          if (isKw('ELSE')) { next(); if (is('op', ':')) next(); els = stmts(() => isKw('END_CASE')); }
          endKw('END_CASE');
          return { k: 'case', e, arms, els, line: x.line };
        }
        case 'FOR': {
          next();
          const v = access();
          expect('op', ':=', '„:=“');
          const from = expr();
          expect('kw', 'TO', 'TO');
          const to = expr();
          let by = null;
          if (isKw('BY')) { next(); by = expr(); }
          expect('kw', 'DO', 'DO');
          const body = stmts(() => isKw('END_FOR'));
          endKw('END_FOR');
          return { k: 'for', v, from, to, by, body, line: x.line };
        }
        case 'WHILE': {
          next();
          const c = expr();
          expect('kw', 'DO', 'DO');
          const body = stmts(() => isKw('END_WHILE'));
          endKw('END_WHILE');
          return { k: 'while', c, body, line: x.line };
        }
        case 'REPEAT': {
          next();
          const body = stmts(() => isKw('UNTIL'));
          expect('kw', 'UNTIL', 'UNTIL');
          const c = expr();
          endKw('END_REPEAT');
          return { k: 'repeat', c, body, line: x.line };
        }
        case 'EXIT': next(); semi(); return { k: 'exit', line: x.line };
        case 'CONTINUE': next(); semi(); return { k: 'cont', line: x.line };
        case 'RETURN': next(); semi(); return { k: 'ret', line: x.line };
        default: fail('Anweisung');
      }
    }
    const a = access();
    if (is('op', ':=')) { next(); const e = expr(); semi(); return { k: 'set', target: a, e, line: x.line }; }
    if (is('op', '(')) { const list = args(); semi(); return { k: 'callst', callee: a, args: list, line: x.line }; }
    if (is('op', '=')) throw new PlcError('Zuweisung schreibt man mit „:=“', peek().line);
    fail('„:=“ oder „(“');
    return null;
  }
  return stmts(() => false);
}

// ==================== SCL: Prüfen (Typen, Namen) ====================

const FN1 = ['SQRT', 'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN', 'EXP', 'LN', 'LOG'];
const FN_PARAMS = { LIMIT: ['MN', 'IN', 'MX'], SEL: ['G', 'IN0', 'IN1'], NORM_X: ['MIN', 'VALUE', 'MAX'], SCALE_X: ['MIN', 'VALUE', 'MAX'] };
const CONV_RE = /^(BOOL|INT|DINT|UINT|UDINT|REAL|TIME)_TO_(BOOL|INT|DINT|UINT|UDINT|REAL|TIME)$/;

/** Gemeinsamer Zahlentyp: REAL vor DINT vor INT; ohne Vorzeichen UDINT vor UINT, gemischt DINT. */
function numJoin(a, b) {
  if (a === b || b === 'ANYINT') return a;
  if (a === 'ANYINT') return b;
  if (a === 'REAL' || b === 'REAL') return 'REAL';
  if (a.startsWith('U') && b.startsWith('U')) return 'UDINT';
  return 'DINT';
}
/** Typen, die ohne Umwandlung in den größeren passen. */
const WIDEN = { REAL: ['INT', 'DINT', 'UINT', 'UDINT'], DINT: ['INT', 'UINT'], UDINT: ['UINT'] };
/** Darf ein Wert vom Typ src in eine Variable vom Typ dst? Sonst die Meldung. */
function assignErr(dst, src) {
  if (dst === src) return null;
  if (src === 'ANYINT' && isNum(dst)) return null;
  if (WIDEN[dst]?.includes(src)) return null;
  if (dst === 'TIME' && src === 'ANYINT') return 'Zeit als T#… angeben (z. B. T#3s)';
  if (isNum(src) && isInt(dst)) return `${src} passt nicht in ${dst} – mit ${src}_TO_${dst}(…) umwandeln`;
  return `${src} passt nicht zu ${dst}`;
}

/**
 * Prüfen und mit Typen versehen. ctx: { st, block, scope: Map lc → { name, sec, type }, errors, net, implicit, calls }.
 * Ergebnis: die Anweisungen (gleiche Knoten, ergänzt um t, ref, …).
 */
function checkStmts(list, ctx, loop = 0) {
  for (const s of list) checkStmt(s, ctx, loop);
  return list;
}
function err(ctx, line, msg) {
  ctx.errors.push({ net: ctx.net, line, msg, rung: ctx.rungOf?.(line) });
}
function checkStmt(s, ctx, loop) {
  try {
    switch (s.k) {
      case 'set': {
        const e = checkExpr(s.e, ctx);
        if (ctx.implicit && s.target.k === 'name' && /^__/.test(s.target.name) && !ctx.scope.has(lc(s.target.name))) {
          ctx.scope.set(lc(s.target.name), { name: s.target.name, sec: 'temp', type: e, hidden: true });
        }
        const r = checkRef(s.target, ctx, true);
        if (r.std || r.fb) throw new PlcError(`${r.show} ist ein Baustein – aufrufen mit ${r.show}(…);`, s.line);
        const m = assignErr(r.type, e);
        if (m) throw new PlcError(`${r.show} := …: ${m}`, s.line);
        s.ref = r;
        break;
      }
      case 'if':
        for (const a of s.arms) { boolCond(a.c, ctx, 'IF'); checkStmts(a.body, ctx, loop); }
        if (s.els) checkStmts(s.els, ctx, loop);
        break;
      case 'case': {
        const t = checkExpr(s.e, ctx);
        if (!isInt(t)) throw new PlcError(`CASE braucht eine Ganzzahl (INT, DINT …), nicht ${t}`, s.line);
        for (const a of s.arms) {
          a.ranges = a.labels.map(([lo, hi]) => [constValue(lo, ctx), constValue(hi, ctx)]);
          checkStmts(a.body, ctx, loop);
        }
        if (s.els) checkStmts(s.els, ctx, loop);
        break;
      }
      case 'for': {
        const r = checkRef(s.v, ctx, true);
        if (!isInt(r.type)) throw new PlcError('Die Zählvariable von FOR muss INT oder DINT sein', s.line);
        for (const e of [s.from, s.to, s.by].filter(Boolean)) { const t = checkExpr(e, ctx); if (!isInt(t)) throw new PlcError('FOR … TO … BY: nur Ganzzahlen', s.line); }
        s.ref = r;
        checkStmts(s.body, ctx, loop + 1);
        break;
      }
      case 'while': boolCond(s.c, ctx, 'WHILE'); checkStmts(s.body, ctx, loop + 1); break;
      case 'repeat': checkStmts(s.body, ctx, loop + 1); boolCond(s.c, ctx, 'UNTIL'); break;
      case 'exit': case 'cont': if (!loop) throw new PlcError(`${s.k === 'exit' ? 'EXIT' : 'CONTINUE'} geht nur in einer Schleife`, s.line); break;
      case 'ret': break;
      case 'callst': checkCall(s, ctx, true); break;
      default: throw new PlcError('Unbekannte Anweisung', s.line);
    }
  } catch (e) {
    if (e instanceof PlcError) err(ctx, e.line || s.line, e.message); else throw e;
  }
}
function boolCond(e, ctx, what) {
  const t = checkExpr(e, ctx);
  if (t !== 'BOOL') throw new PlcError(`Die Bedingung nach ${what} muss BOOL sein, nicht ${t}`, e.line);
}
/** Anwenderkonstante der PLC-Variablentabelle ("NAME") – null, wenn der Name etwas anderes meint. */
function globalConst(node, ctx) {
  if (node.k !== 'name' || node.local || (!node.quoted && ctx.scope.has(lc(node.name)))) return null;
  return plcConsts(ctx.st).find((c) => lc(c.name) === lc(node.name)) || null;
}
const constType = (c) => { const t = String(c.type || 'INT').toUpperCase(); return PLC_ELEM.includes(t) ? t : 'INT'; };
function constValue(node, ctx) {
  if (node.k === 'lit') return node.v;
  const g = globalConst(node, ctx);
  if (g) return plcInitValue(constType(g), g.value);
  const r = checkRef(node, ctx, false);
  if (r.sec !== 'const') throw new PlcError('CASE: Fälle nur als Zahl oder Konstante', node.line);
  return plcInitValue(r.type, r.init);
}

/** Name bzw. Feldzugriff → Verweis { root: loc|tag|db, path, type, sec, show }. */
function checkRef(node, ctx, write) {
  const { st, scope } = ctx;
  const chain = [];
  let n = node;
  while (n.k === 'field' || n.k === 'index') { chain.unshift(n.k === 'field' ? n.field : { idx: n.idx }); n = n.obj; }
  if (n.k !== 'name') throw new PlcError('Variable erwartet', node.line);
  let ref;
  const loc = !n.quoted ? scope.get(lc(n.name)) : null;
  if (globalConst(n, ctx)) throw new PlcError(`"${n.name}" ist eine Konstante${chain.length ? ' und hat keine Felder' : ''}`, node.line);
  if (n.local && !loc) {
    // #FC-Name: Rückgabewert der Funktion
    if (ctx.block.type === 'FC' && (lc(n.name) === lc(ctx.block.name) || lc(n.name) === 'ret_val') && !chain.length) {
      if (!ctx.block.ret || ctx.block.ret === 'VOID') throw new PlcError(`${ctx.block.name} hat keinen Rückgabewert (Return)`, node.line);
      return { root: 'loc', path: ['__ret'], type: ctx.block.ret, sec: 'output', show: `#${ctx.block.name}` };
    }
    throw new PlcError(`#${n.name} ist in ${ctx.block.name} nicht deklariert`, node.line);
  }
  if (loc) {
    ref = { root: loc.sec === 'inout' ? 'io' : 'loc', path: [loc.name], type: loc.type, sec: loc.sec, init: loc.init, show: `#${loc.name}` };
  } else {
    const tag = (st.io || []).find((x) => x.name && lc(x.name) === lc(n.name));
    const db = plcBlocks(st).find((b) => b.type === 'DB' && lc(b.name) === lc(n.name));
    const fcOrFb = plcBlocks(st).find((b) => (b.type === 'FC' || b.type === 'FB') && lc(b.name) === lc(n.name));
    if (tag && !chain.length) {
      if (write && tag.kind === 'in') throw new PlcError(`"${tag.name}" ist ein Eingang – den liefert die Anlage, beschreiben geht nicht`, node.line);
      return { root: 'tag', path: [String(tag.name).trim()], type: tagType(tag), sec: 'tag', show: `"${String(tag.name).trim()}"` };
    }
    if (db) {
      if (!chain.length) {
        if (plcUdt(st, db.of)) return { root: 'db', db: db.name, path: [], type: normType(st, db.of), show: `"${db.name}"` };
        if (db.of) return { root: 'db', db: db.name, path: [], type: normType(st, db.of), fb: !PLC_STD_FB[normType(st, db.of)], std: !!PLC_STD_FB[normType(st, db.of)], show: `"${db.name}"` };
        throw new PlcError(`"${db.name}" ist ein Datenbaustein – Variable dahinter angeben: "${db.name}".Name`, node.line);
      }
      ref = { root: 'db', db: db.name, path: [], type: db.of ? normType(st, db.of) : null, show: `"${db.name}"` };
      if (!db.of) {
        const f = chain.shift();
        if (typeof f !== 'string') throw new PlcError(`"${db.name}" ist kein Feld – Variable angeben: "${db.name}".Name`, node.line);
        const v = plcVars(db, 'static').find((x) => lc(x.name) === lc(f));
        if (!v) throw new PlcError(`"${db.name}".${f} gibt es nicht`, node.line);
        ref.path = [String(v.name).trim()];
        ref.type = normType(st, v.type);
        ref.show += `.${v.name}`;
      }
    } else if (fcOrFb) {
      throw new PlcError(`${fcOrFb.name} ist ein ${fcOrFb.type} – ${fcOrFb.type === 'FB' ? 'über eine Instanz aufrufen' : 'mit (…) aufrufen'}`, node.line);
    } else {
      throw new PlcError(n.quoted ? `"${n.name}" gibt es nicht (weder PLC-Variable noch Datenbaustein)` : `${n.name} ist unbekannt – #${n.name} (lokal) oder "${n.name}" (PLC-Variable) deklarieren`, node.line);
    }
  }
  // Felder einer Instanz (Multiinstanz, Instanz-DB, Bibliotheksbaustein), Strukturen (UDT), Feldelemente
  for (const f of chain) {
    if (typeof f !== 'string') {
      const a = parseArr(ref.type);
      if (!a) throw new PlcError(`${ref.show} ist kein Feld (ARRAY) – [ ] geht hier nicht`, node.line);
      const it = checkExpr(f.idx, ctx);
      if (!isInt(it)) throw new PlcError(`${ref.show}[…]: Index muss eine Ganzzahl sein, nicht ${it}`, node.line);
      if (f.idx.k === 'lit' && (f.idx.v < a.lo || f.idx.v > a.hi)) throw new PlcError(`${ref.show}[${f.idx.v}]: Index außerhalb [${a.lo}..${a.hi}]`, node.line);
      ref = { ...ref, path: [...ref.path, { e: f.idx, lo: a.lo, hi: a.hi }], dyn: true, type: normType(st, a.of), show: `${ref.show}[${f.idx.k === 'lit' ? f.idx.v : '…'}]`, fb: false, std: false };
      continue;
    }
    const u = plcUdt(st, ref.type);
    if (u) {
      const v = plcVars(u, 'fields').find((x) => lc(x.name) === lc(f));
      if (!v) throw new PlcError(`${ref.show}.${f} gibt es nicht – ${u.name} hat ${plcVars(u, 'fields').map((x) => x.name).join(', ')}`, node.line);
      ref = { ...ref, path: [...ref.path, String(v.name).trim()], type: normType(st, v.type), show: `${ref.show}.${v.name}`, fb: false, std: false };
      continue;
    }
    const iface = fbIface(st, ref.type);
    if (!iface) throw new PlcError(`${ref.show} hat keine Felder (.${f})`, node.line);
    const v = iface.get(lc(f));
    if (!v) throw new PlcError(`${ref.show}.${f} gibt es nicht${PLC_STD_FB[ref.type] ? ` – ${ref.type} hat ${Object.keys({ ...PLC_STD_FB[ref.type].in, ...PLC_STD_FB[ref.type].out }).join(', ')}` : ''}`, node.line);
    if (v.sec === 'inout') throw new PlcError(`${ref.show}.${f}: InOut-Parameter sind von außen nicht lesbar`, node.line);
    ref = { ...ref, path: [...ref.path, v.name], type: v.type, sec: v.sec, show: `${ref.show}.${v.name}`, fb: false, std: false };
  }
  if (!chain.length && ref.root !== 'tag') {
    const up = String(ref.type).toUpperCase();
    if (PLC_STD_FB[up]) ref.std = true;
    else if (!PLC_ELEM.includes(up) && up !== 'ANYINT' && !isComposite(st, ref.type)) ref.fb = true;
  }
  if (write && ref.sec === 'const') throw new PlcError(`${ref.show} ist eine Konstante`, node.line);
  return ref;
}
export function tagType(tag) {
  const t = String(tag?.type || 'BOOL').toUpperCase();
  return PLC_ELEM.includes(t) ? t : 'BOOL';
}

function checkExpr(e, ctx) {
  switch (e.k) {
    case 'lit': e.t = e.lt; return e.t;
    case 'name': case 'field': case 'index': {
      const g = globalConst(e, ctx);
      if (g) { // Anwenderkonstante: fester Wert
        e.k = 'lit';
        e.lt = constType(g);
        e.v = plcInitValue(e.lt, g.value);
        e.t = e.lt;
        return e.t;
      }
      const r = checkRef(e, ctx, false);
      if (r.fb || r.std) throw new PlcError(`${r.show} ist eine Instanz – einen Ausgang lesen, z. B. ${r.show}.Q`, e.line);
      e.ref = r;
      e.t = r.type;
      return e.t;
    }
    case 'un': {
      const t = checkExpr(e.a, ctx);
      if (e.op === 'NOT') {
        if (t !== 'BOOL' && !isInt(t)) throw new PlcError(`NOT braucht BOOL, nicht ${t}`, e.line);
        e.t = t;
      } else {
        if (!isNum(t) && t !== 'TIME') throw new PlcError(`Minus braucht eine Zahl, nicht ${t}`, e.line);
        e.t = t;
      }
      return e.t;
    }
    case 'bin': {
      const a = checkExpr(e.a, ctx);
      const b = checkExpr(e.b, ctx);
      const op = e.op;
      if (op === 'AND' || op === 'OR' || op === 'XOR') {
        if (a === 'BOOL' && b === 'BOOL') e.t = 'BOOL';
        else if (isInt(a) && isInt(b)) e.t = numJoin(a, b);
        else throw new PlcError(`${op} verknüpft BOOL mit BOOL (hier ${a} und ${b})`, e.line);
        return e.t;
      }
      if (['=', '<>', '<', '>', '<=', '>='].includes(op)) {
        if (isComposite(ctx.st, a) || isComposite(ctx.st, b)) throw new PlcError('Felder und Strukturen lassen sich nicht als Ganzes vergleichen – einzelne Elemente vergleichen', e.line);
        const ok = (isNum(a) && isNum(b)) || (a === b && a !== null) || (a === 'TIME' && b === 'TIME');
        if (!ok) throw new PlcError(`Vergleich ${a} ${op} ${b} geht nicht – beide Seiten brauchen denselben Typ`, e.line);
        if (a === 'BOOL' && !['=', '<>'].includes(op)) throw new PlcError(`BOOL lässt sich nur mit = oder <> vergleichen`, e.line);
        e.ct = a === 'TIME' || a === 'BOOL' ? a : numJoin(a, b);
        e.t = 'BOOL';
        return e.t;
      }
      if (a === 'TIME' || b === 'TIME') {
        if ((op === '+' || op === '-') && a === 'TIME' && b === 'TIME') e.t = 'TIME';
        else if ((op === '*' || op === '/') && a === 'TIME' && isInt(b)) e.t = 'TIME';
        else if (op === '*' && isInt(a) && b === 'TIME') e.t = 'TIME';
        else throw new PlcError(`${a} ${op} ${b} geht nicht`, e.line);
        return e.t;
      }
      if (!isNum(a) || !isNum(b)) throw new PlcError(`Rechnen (${op}) geht nur mit Zahlen (hier ${a} und ${b})`, e.line);
      if (op === 'MOD' && (!isInt(a) || !isInt(b))) throw new PlcError('MOD nur mit Ganzzahlen', e.line);
      e.t = op === '**' ? 'REAL' : numJoin(a, b);
      return e.t;
    }
    case 'call': return checkCall(e, ctx, false);
    default: throw new PlcError('Ausdruck verstehe ich nicht', e.line);
  }
}

/** Parameter eines Aufrufs nach Namen ordnen (positionell nur bei Standardfunktionen). */
function namedArgs(e, params, what) {
  const out = {};
  e.args.forEach((a, i) => {
    const key = a.name !== undefined ? params.find((p) => lc(p) === lc(a.name)) : params[i];
    if (!key) throw new PlcError(a.name !== undefined ? `${what} hat keinen Parameter ${a.name}` : `${what}: zu viele Werte`, a.line);
    if (out[key]) throw new PlcError(`${what}: ${key} doppelt`, a.line);
    out[key] = a;
  });
  return out;
}
function checkCall(e, ctx, statement) {
  const { st } = ctx;
  const c = e.callee;
  const fname = c.k === 'name' && !c.local ? String(c.name) : null;
  const up = fname?.toUpperCase();
  // Standardfunktionen
  if (fname && !c.quoted && !ctx.scope.has(lc(fname)) && (up === 'ABS' || up === 'MIN' || up === 'MAX' || FN1.includes(up) || FN_PARAMS[up] || CONV_RE.test(up) || ['ROUND', 'TRUNC', 'CEIL', 'FLOOR'].includes(up))) {
    if (statement) throw new PlcError(`${up}(…) liefert einen Wert – Ergebnis zuweisen: x := ${up}(…);`, e.line);
    for (const a of e.args) if (a.out) throw new PlcError(`${up}: => geht hier nicht`, a.line);
    e.fn = up;
    if (FN_PARAMS[up]) {
      const m = namedArgs(e, FN_PARAMS[up], up);
      for (const p of FN_PARAMS[up]) if (!m[p]) throw new PlcError(`${up}: ${p} fehlt (${FN_PARAMS[up].join(', ')})`, e.line);
      e.list = FN_PARAMS[up].map((p) => m[p].e);
    } else {
      if (e.args.some((a) => a.name !== undefined)) throw new PlcError(`${up}: Werte ohne Namen angeben`, e.line);
      e.list = e.args.map((a) => a.e);
    }
    const ts = e.list.map((x) => checkExpr(x, ctx));
    const need = (n) => { if (ts.length !== n) throw new PlcError(`${up} braucht ${n} Wert${n > 1 ? 'e' : ''}`, e.line); };
    const nums = () => { for (const t of ts) if (!isNum(t)) throw new PlcError(`${up} braucht Zahlen, nicht ${t}`, e.line); };
    const conv = CONV_RE.exec(up);
    if (conv) {
      need(1);
      const [, from, to] = conv;
      if (ts[0] !== from && !(isInt(from) && assignErr(from, ts[0]) === null)) throw new PlcError(`${up} erwartet ${from}, nicht ${ts[0]}`, e.line);
      if ((from === 'TIME' || to === 'TIME') && ![from, to].includes('DINT')) throw new PlcError('TIME nur mit DINT umwandeln (TIME_TO_DINT, DINT_TO_TIME)', e.line);
      e.t = to;
    } else if (up === 'ABS') { need(1); nums(); e.t = ts[0]; } else if (FN1.includes(up)) { need(1); nums(); e.t = 'REAL'; } else if (up === 'MIN' || up === 'MAX') {
      if (ts.length < 2) throw new PlcError(`${up} braucht mindestens 2 Werte`, e.line);
      nums();
      e.t = ts.reduce(numJoin);
    } else if (up === 'LIMIT') { nums(); e.t = ts.reduce(numJoin); } else if (up === 'SEL') {
      if (ts[0] !== 'BOOL') throw new PlcError('SEL: G muss BOOL sein', e.line);
      if (ts[1] !== ts[2] && !(isNum(ts[1]) && isNum(ts[2]))) throw new PlcError('SEL: IN0 und IN1 brauchen denselben Typ', e.line);
      e.t = isNum(ts[1]) ? numJoin(ts[1], ts[2]) : ts[1];
    } else if (up === 'NORM_X' || up === 'SCALE_X') { nums(); e.t = 'REAL'; } else { need(1); nums(); e.t = 'DINT'; }
    return e.t;
  }
  // FC (Funktion)
  const fc = fname && !ctx.scope.has(lc(fname)) ? plcBlocks(st).find((b) => b.type === 'FC' && lc(b.name) === lc(fname)) : null;
  if (fc) {
    if (!statement && (!fc.ret || fc.ret === 'VOID')) throw new PlcError(`${fc.name} hat keinen Rückgabewert – als eigene Anweisung aufrufen`, e.line);
    e.fc = fc.name;
    ctx.calls.push({ kind: 'FC', block: fc.name });
    bindParams(e, ctx, fc, (n) => {
      for (const sec of ['input', 'inout', 'output']) { const v = plcVars(fc, sec).find((x) => lc(x.name) === lc(n)); if (v) return { name: String(v.name).trim(), sec, type: normType(st, v.type) }; }
      return null;
    }, fc.name);
    e.t = statement ? null : fc.ret;
    return e.t;
  }
  // FB-Instanz (Multiinstanz, Instanz-DB, Bibliothek)
  const r = checkRef(c, ctx, false);
  if (!r.fb && !r.std) throw new PlcError(`${r.show} lässt sich nicht aufrufen`, e.line);
  if (!statement) throw new PlcError(`${r.show}(…) ist ein Baustein-Aufruf – als eigene Anweisung schreiben, danach ${r.show}.Q lesen`, e.line);
  const iface = fbIface(st, r.type);
  if (!iface) throw new PlcError(`Baustein ${r.type} gibt es nicht`, e.line);
  e.inst = r;
  e.fbType = r.type;
  ctx.calls.push({ kind: r.std ? 'STD' : 'FB', block: r.type, inst: r.show });
  bindParams(e, ctx, null, (n) => { const v = iface.get(lc(n)); return v && v.sec !== 'static' ? v : null; }, r.type);
  return null;
}
function bindParams(e, ctx, _blk, find, what) {
  e.bind = [];
  for (const a of e.args) {
    if (a.name === undefined) throw new PlcError(`${what}: Parameter mit Namen angeben (Name := Wert)`, a.line);
    const p = find(a.name);
    if (!p) throw new PlcError(`${what} hat keinen Parameter ${a.name}`, a.line);
    if (a.out) {
      if (p.sec !== 'output') throw new PlcError(`${what}.${p.name} ist kein Ausgang – „=>“ nur für Output`, a.line);
      const r = checkRef(a.target, ctx, true);
      const m = assignErr(r.type, p.type);
      if (m) throw new PlcError(`${p.name} => ${r.show}: ${m}`, a.line);
      e.bind.push({ p: p.name, sec: p.sec, type: p.type, out: r });
    } else if (p.sec === 'output') {
      throw new PlcError(`${what}.${p.name} ist ein Ausgang – mit „=>“ abholen`, a.line);
    } else if (p.sec === 'inout') {
      if (a.e.k !== 'name' && a.e.k !== 'field') throw new PlcError(`${p.name} (InOut) braucht eine Variable`, a.line);
      const r = checkRef(a.e, ctx, true);
      if (r.type !== p.type) throw new PlcError(`${p.name} (InOut): ${r.type} passt nicht zu ${p.type}`, a.line);
      e.bind.push({ p: p.name, sec: p.sec, type: p.type, ref: r });
    } else {
      const t = checkExpr(a.e, ctx);
      const m = assignErr(p.type, t);
      if (m) throw new PlcError(`${p.name} := …: ${m}`, a.line);
      e.bind.push({ p: p.name, sec: p.sec, type: p.type, e: a.e });
    }
  }
}

// ==================== FUP ====================

/** Boxen in FUP: Eingänge (Namen), Hauptausgang, weitere Ausgänge, Art der Instanz. */
export const FUP_BOXES = {
  AND: { sym: '&', n: true, label: 'UND' },
  OR: { sym: '>=1', n: true, label: 'ODER' },
  XOR: { sym: 'X', n: true, label: 'XOR' },
  SR: { sym: 'SR', pins: ['S', 'R1'], out: 'Q', mem: true, label: 'SR-Flipflop (Rücksetzen dominant)' },
  RS: { sym: 'RS', pins: ['R', 'S1'], out: 'Q', mem: true, label: 'RS-Flipflop (Setzen dominant)' },
  TON: { sym: 'TON', pins: ['IN', 'PT'], out: 'Q', extra: ['ET'], inst: true, label: 'Einschaltverzögerung' },
  TOF: { sym: 'TOF', pins: ['IN', 'PT'], out: 'Q', extra: ['ET'], inst: true, label: 'Ausschaltverzögerung' },
  TP: { sym: 'TP', pins: ['IN', 'PT'], out: 'Q', extra: ['ET'], inst: true, label: 'Impuls' },
  CTU: { sym: 'CTU', pins: ['CU', 'R', 'PV'], out: 'Q', extra: ['CV'], inst: true, label: 'Vorwärtszähler' },
  CTD: { sym: 'CTD', pins: ['CD', 'LD', 'PV'], out: 'Q', extra: ['CV'], inst: true, label: 'Rückwärtszähler' },
  CTUD: { sym: 'CTUD', pins: ['CU', 'CD', 'R', 'LD', 'PV'], out: 'QU', extra: ['QD', 'CV'], inst: true, label: 'Vor-/Rückwärtszähler' },
  CMP: { sym: 'CMP', pins: ['IN1', 'IN2'], out: 'OUT', label: 'Vergleicher' },
  P_TRIG: { sym: 'P', pins: ['CLK'], out: 'Q', mem: true, label: 'Flanke steigend (Merker)' },
  N_TRIG: { sym: 'N', pins: ['CLK'], out: 'Q', mem: true, label: 'Flanke fallend (Merker)' },
  R_TRIG: { sym: 'R_TRIG', pins: ['CLK'], out: 'Q', inst: true, label: 'Flanke steigend (Instanz)' },
  F_TRIG: { sym: 'F_TRIG', pins: ['CLK'], out: 'Q', inst: true, label: 'Flanke fallend (Instanz)' },
  CALL: { sym: 'CALL', label: 'Baustein aufrufen (FB, FC)' },
};
export const FUP_CMP = ['==', '<>', '>', '>=', '<', '<='];

/** Eingänge einer Box (Namen; bei UND/ODER/XOR leer). CALL: aus der Schnittstelle des Bausteins. */
export function fupPins(st, box) {
  const d = FUP_BOXES[box?.op];
  if (!d) return [];
  if (d.n) return (box.ins || []).map(() => '');
  if (box.op === 'CALL') {
    const b = plcBlockByName(st, box.block);
    return b ? [...plcVars(b, 'input'), ...plcVars(b, 'inout')].filter((v) => v.name).map((v) => String(v.name).trim()) : [];
  }
  return d.pins;
}
/** Weitere Ausgänge (ET, CV, … bzw. Outputs des aufgerufenen Bausteins). */
export function fupOuts(st, box) {
  const d = FUP_BOXES[box?.op];
  if (!d) return [];
  if (box.op === 'CALL') {
    const b = plcBlockByName(st, box.block);
    return b ? plcVars(b, 'output').filter((v) => v.name).map((v) => String(v.name).trim()) : [];
  }
  return d.extra || [];
}
/** Hat die Box einen BOOL-Ausgang, der weiterführt (zu Zuweisungen oder in eine andere Box)? */
export function fupHasOut(st, box) {
  if (box?.op !== 'CALL') return !!FUP_BOXES[box?.op];
  const b = plcBlockByName(st, box.block);
  return b?.type === 'FC' && b.ret === 'BOOL';
}
/** Eingang einer Box (Pin) nach Index (UND/ODER: ins[i], sonst ins[i] bzw. args[Name]). */
export function fupGetIn(box, i, name) {
  if (box.op === 'CALL') return box.args?.[name] ?? null;
  return box.ins?.[i] ?? null;
}
export function fupSetIn(box, i, name, pin) {
  if (box.op === 'CALL') { (box.args ||= {})[name] = pin; return; }
  box.ins ||= [];
  box.ins[i] = pin;
}

/** Pin an einem Pfad („“ = Quelle der Zuweisung, „0.1“ = Eingang 1 der Box an Eingang 0 …). */
export function fupPinAt(st, rung, path) {
  let pin = rung.src;
  const parts = String(path ?? '').split('.').filter((x) => x !== '');
  for (const k of parts) {
    const box = pin?.box;
    if (!box) return null;
    const i = Number(k);
    pin = fupGetIn(box, i, fupPins(st, box)[i]);
  }
  return pin;
}
export function fupSetPinAt(st, rung, path, pin) {
  const parts = String(path ?? '').split('.').filter((x) => x !== '');
  if (!parts.length) { rung.src = pin; return; }
  const last = Number(parts.pop());
  const parent = fupPinAt(st, rung, parts.join('.'));
  if (!parent?.box) return;
  fupSetIn(parent.box, last, fupPins(st, parent.box)[last], pin);
}

/**
 * FUP-Netzwerk → SCL (für die Ausführung und zum Zeigen). Liefert { code, rungOf(line), map }.
 * Hilfsvariablen heißen #__n…; sie gelten nur im Netzwerk. opts.trace: jeden Eingang und jeden
 * Boxausgang zusätzlich in eine Hilfsvariable – map: „Zuweisung:Pfad“ → Name (Einfärben im Lauf).
 */
export function fupToScl(st, net, tag = 'n', opts = {}) {
  const lines = [];
  const rungAt = [];
  const map = {};
  let k = 0;
  const tmp = () => `#__${tag}${++k}`;
  const keyOf = (path, x) => `${rid}:${path}${x ? `${path ? '.' : ''}${x}` : ''}`;
  /** Wert merken (opts.trace): Ausdruck in eine Hilfsvariable, die liest man im Lauf aus. */
  const traced = (key, x) => {
    if (!opts.trace) return x;
    const t = tmp();
    emit(`${t} := ${x};`);
    map[key] = t.slice(1);
    return t;
  };
  let rid = null;
  const emit = (s) => { lines.push(s); rungAt.push(rid); };
  const opnd = (pin) => {
    const v = String(pin?.var ?? '').trim();
    if (!v) throw new PlcError('Ein Eingang ist noch leer (??)');
    return v;
  };
  const neg = (pin, x) => (pin?.neg ? `NOT ${/^[\w#".]+$/.test(x) ? x : `(${x})`}` : x);
  const sub = (path, i) => `${path ? `${path}.` : ''}${i}`;
  const expr = (pin, path = '', raw = false) => {
    if (!pin) throw new PlcError('Ein Eingang ist noch leer (??)');
    if (!pin.box) return neg(pin, raw ? opnd(pin) : traced(keyOf(path), opnd(pin)));
    const box = pin.box;
    const d = FUP_BOXES[box.op];
    if (!d) throw new PlcError(`Unbekannte Box ${box.op}`);
    const pins = fupPins(st, box);
    const ins = pins.map((p, i) => fupGetIn(box, i, p));
    let out;
    if (d.n) {
      if (ins.length < 2) throw new PlcError(`${d.sym}: mindestens zwei Eingänge`);
      const op = box.op;
      out = ins.map((p, i) => expr(p, sub(path, i))).join(` ${op} `);
      out = `(${out})`;
    } else if (box.op === 'CMP') {
      const cmp = FUP_CMP.includes(box.cmp) ? box.cmp : '==';
      out = `(${expr(ins[0], sub(path, 0))} ${cmp === '==' ? '=' : cmp} ${expr(ins[1], sub(path, 1))})`;
    } else if (box.op === 'SR' || box.op === 'RS') {
      const m = String(box.mem ?? '').trim();
      if (!m) throw new PlcError(`${box.op}: Operand (Merker) über der Box fehlt`);
      const a0 = expr(ins[0], sub(path, 0));
      const a1 = expr(ins[1], sub(path, 1));
      const set = box.op === 'SR' ? a0 : a1;
      const rst = box.op === 'SR' ? a1 : a0;
      if (box.op === 'SR') { emit(`IF ${set} THEN ${m} := TRUE; END_IF;`); emit(`IF ${rst} THEN ${m} := FALSE; END_IF;`); } else { emit(`IF ${rst} THEN ${m} := FALSE; END_IF;`); emit(`IF ${set} THEN ${m} := TRUE; END_IF;`); }
      out = m;
    } else if (box.op === 'P_TRIG' || box.op === 'N_TRIG') {
      const m = String(box.mem ?? '').trim();
      if (!m) throw new PlcError(`${d.sym}: Flankenmerker über der Box fehlt`);
      const a = tmp();
      const q = tmp();
      emit(`${a} := ${expr(ins[0], sub(path, 0))};`);
      emit(`${q} := ${box.op === 'P_TRIG' ? `${a} AND NOT ${m}` : `NOT ${a} AND ${m}`};`);
      emit(`${m} := ${a};`);
      out = q;
    } else if (d.inst) {
      const inst = String(box.inst ?? '').trim();
      if (!inst) throw new PlcError(`${d.sym}: Instanz über der Box fehlt (z. B. #ton${box.op === 'TON' ? 'Warte' : '1'})`);
      const parts = d.pins.map((p, i) => (ins[i] ? `${p} := ${expr(ins[i], sub(path, i))}` : null)).filter(Boolean);
      emit(`${inst}(${parts.join(', ')});`);
      for (const x of d.extra || []) {
        if (String(box.outs?.[x] ?? '').trim()) emit(`${String(box.outs[x]).trim()} := ${inst}.${x};`);
        traced(keyOf(path, x), `${inst}.${x}`);
      }
      out = `${inst}.${d.out}`;
    } else if (box.op === 'CALL') {
      const b = plcBlockByName(st, box.block);
      if (!b) throw new PlcError(`Baustein „${box.block || '?'}“ gibt es nicht`);
      // InOut braucht die Variable selbst (Verweis) – nicht über eine Hilfsvariable
      const inouts = new Set(plcVars(b, 'inout').map((v) => lc(v.name)));
      const parts = pins.map((p, i) => (ins[i] ? `${p} := ${expr(ins[i], sub(path, i), inouts.has(lc(p)))}` : null)).filter(Boolean);
      for (const x of fupOuts(st, box)) if (String(box.outs?.[x] ?? '').trim()) parts.push(`${x} => ${String(box.outs[x]).trim()}`);
      // Ausgänge im Lauf zeigen: zugewiesen → das Ziel, beim FB sonst die Instanz.
      const traceOuts = (inst) => {
        for (const x of fupOuts(st, box)) {
          const tgt = String(box.outs?.[x] ?? '').trim();
          if (tgt) traced(keyOf(path, x), tgt);
          else if (inst) traced(keyOf(path, x), `${inst}.${x}`);
        }
      };
      if (b.type === 'FB') {
        const inst = String(box.inst ?? '').trim();
        if (!inst) throw new PlcError(`${b.name}: Instanz-DB über der Box fehlt (z. B. "${b.name}_DB")`);
        emit(`${inst}(${parts.join(', ')});`);
        traceOuts(inst);
        out = null;
      } else if (b.ret && b.ret !== 'VOID') {
        const r = tmp();
        emit(`${r} := "${b.name}"(${parts.join(', ')});`);
        traceOuts(null);
        out = r;
      } else {
        emit(`"${b.name}"(${parts.join(', ')});`);
        traceOuts(null);
        out = null;
      }
    }
    if (out === null) return null;
    out = traced(keyOf(path), out);
    return pin.neg ? `NOT ${out}` : out;
  };
  for (const r of net?.rungs || []) {
    rid = r.id;
    const coils = (r.coils || []).filter((c) => c);
    const src = r.src;
    let x;
    try {
      x = expr(src);
    } catch (e) {
      if (e instanceof PlcError) { emit(`// !! ${e.message}`); continue; }
      throw e;
    }
    if (x === null) {
      if (coils.length) emit('// !! Diese Box hat keinen Ausgang für Zuweisungen');
      continue;
    }
    if (!coils.length) {
      if (!src?.box) emit('// !! Zuweisung fehlt (= , S oder R)');
      continue;
    }
    const v = coils.length > 1 && !/^[\w#".]+$/.test(x) ? (emit(`${tmp()} := ${x};`), `#__${tag}${k}`) : x;
    for (const c of coils) {
      const t = String(c.var ?? '').trim();
      if (!t) { emit('// !! Zuweisung ohne Operand'); continue; }
      if (c.op === 'S') emit(`IF ${v} THEN ${t} := TRUE; END_IF;`);
      else if (c.op === 'R') emit(`IF ${v} THEN ${t} := FALSE; END_IF;`);
      else emit(`${t} := ${v};`);
    }
  }
  return { code: lines.join('\n'), rungOf: (line) => rungAt[line - 1] ?? null, map };
}

// ==================== Übersetzen (alle Bausteine) ====================

/** Deklarationen eines Bausteins als Bereich der Namen. */
function blockScope(st, b, errors) {
  const scope = new Map();
  for (const sec of PLC_SECTIONS[b.type] || []) {
    for (const v of plcVars(b, sec)) {
      const name = String(v.name ?? '').trim();
      if (!name) continue;
      if (!ID_RE.test(name) || ID_RE.exec(name)[0] !== name) { errors.push({ decl: true, msg: `${b.name}: Name „${name}“ – nur Buchstaben, Ziffern, _` }); continue; }
      if (scope.has(lc(name))) { errors.push({ decl: true, msg: `${b.name}: #${name} doppelt deklariert` }); continue; }
      const type = normType(st, v.type);
      const arr = parseArr(type);
      if (arr) {
        const base = parseArr(type) && (() => { let t = type; while (parseArr(t)) t = normType(st, parseArr(t).of); return t; })();
        if (arr.hi < arr.lo) errors.push({ decl: true, msg: `${b.name}: #${name} – ARRAY[${arr.lo}..${arr.hi}]: Obergrenze kleiner als Untergrenze` });
        else if (arr.hi - arr.lo >= 10000) errors.push({ decl: true, msg: `${b.name}: #${name} – höchstens 10000 Elemente` });
        if (!PLC_ELEM.includes(base) && !plcUdt(st, base)) errors.push({ decl: true, msg: `${b.name}: #${name} – ARRAY OF ${base}: nur Grundtypen und PLC-Datentypen (UDT)` });
      } else if (plcUdt(st, type)) {
        if (lc(type) === lc(b.name)) errors.push({ decl: true, msg: `${b.name}: #${name} – ein PLC-Datentyp kann sich nicht selbst enthalten` });
      } else if (!PLC_ELEM.includes(type)) {
        if (b.type === 'UDT') { errors.push({ decl: true, msg: `${b.name}: ${name} – im PLC-Datentyp nur Grundtypen, ARRAY und PLC-Datentypen` }); scope.set(lc(name), { name, sec, type, init: v.init }); continue; }
        const multi = PLC_STD_FB[type] || plcBlockByName(st, type)?.type === 'FB';
        if (!multi) errors.push({ decl: true, msg: `${b.name}: Datentyp „${v.type || '–'}“ von #${name} gibt es nicht` });
        else if (b.type !== 'FB' || sec !== 'static') errors.push({ decl: true, msg: `${b.name}: #${name} (${type}) – Zeitglieder, Zähler und FB-Instanzen nur im FB unter Static (Multiinstanz)` });
        else if (lc(type) === lc(b.name)) errors.push({ decl: true, msg: `${b.name}: #${name} – ein FB kann sich nicht selbst enthalten` });
      }
      scope.set(lc(name), { name, sec, type, init: v.init });
    }
  }
  return scope;
}

/**
 * Alle Bausteine prüfen und übersetzen. Ergebnis: { ok, errors: [{ block, net, line, rung, msg }], blocks: Map name → { block, nets: [{ id, stmts }], calls } }.
 */
export function plcCompile(st) {
  const errors = [];
  const blocks = new Map();
  const names = new Map();
  for (const b of plcBlocks(st)) {
    const n = lc(b.name);
    if (!n) { errors.push({ block: b.id, msg: `${b.type} ohne Namen` }); continue; }
    if (names.has(n)) errors.push({ block: b.id, msg: `Bausteinname „${b.name}“ doppelt` });
    names.set(n, b);
    if (!ID_RE.test(b.name) || ID_RE.exec(b.name)[0] !== String(b.name)) errors.push({ block: b.id, msg: `Bausteinname „${b.name}“ – nur Buchstaben, Ziffern, _` });
  }
  const tagNames = new Set();
  for (const x of st?.io || []) {
    const n = lc(x.name);
    if (!n) continue;
    if (tagNames.has(n)) errors.push({ block: 'io', msg: `PLC-Variable „${x.name}“ doppelt` });
    if (names.has(n)) errors.push({ block: 'io', msg: `„${x.name}“ ist PLC-Variable und Baustein zugleich` });
    tagNames.add(n);
  }
  const constNames = new Set();
  for (const c of plcConsts(st)) {
    const n = lc(c.name);
    const bad = (msg) => errors.push({ block: 'io', msg });
    if (constNames.has(n)) bad(`Konstante „${c.name}“ doppelt`);
    if (tagNames.has(n)) bad(`„${c.name}“ ist PLC-Variable und Konstante zugleich`);
    if (names.has(n)) bad(`„${c.name}“ ist Baustein und Konstante zugleich`);
    if (!PLC_ELEM.includes(String(c.type || 'INT').toUpperCase())) bad(`Konstante „${c.name}“: Datentyp „${c.type}“ gibt es nicht`);
    constNames.add(n);
  }
  if (!plcMain(st)) errors.push({ block: null, msg: 'Main [OB1] fehlt' });
  for (const b of plcBlocks(st)) {
    if (b.type === 'UDT') {
      const declErrors = [];
      blockScope(st, b, declErrors);
      for (const e of declErrors) errors.push({ block: b.id, msg: e.msg });
      if (!plcVars(b, 'fields').length) errors.push({ block: b.id, msg: `${b.name}: PLC-Datentyp ohne Elemente` });
      continue;
    }
    if (b.type === 'DB') {
      if (b.of) {
        const fb = plcBlockByName(st, b.of);
        if (!fb || (fb.type !== 'FB' && fb.type !== 'UDT')) errors.push({ block: b.id, msg: `${b.name}: Instanz-DB zu „${b.of}“ – diesen FB bzw. PLC-Datentyp gibt es nicht` });
      } else {
        const declErrors = [];
        blockScope(st, b, declErrors);
        for (const e of declErrors) errors.push({ block: b.id, msg: e.msg });
      }
      continue;
    }
    const declErrors = [];
    const scope = blockScope(st, b, declErrors);
    for (const e of declErrors) errors.push({ block: b.id, msg: e.msg });
    const calls = [];
    const maps = {};
    const nets = (b.nets || []).map((net, i) => {
      const ctx = { st, block: b, scope, errors: [], net: net.id, calls, implicit: false };
      let src = net.code;
      if (net.lang === 'FUP') {
        const g = fupToScl(st, net, `${i + 1}_`, { trace: true });
        maps[net.id] = g.map;
        src = g.code;
        ctx.implicit = true;
        ctx.rungOf = g.rungOf;
        g.code.split('\n').forEach((l, k) => { const m = /^\/\/ !! (.*)$/.exec(l); if (m) ctx.errors.push({ net: net.id, line: k + 1, rung: g.rungOf(k + 1), msg: m[1] }); });
      }
      let stmts = [];
      try {
        stmts = checkStmts(plcParse(src), ctx);
      } catch (e) {
        if (!(e instanceof PlcError)) throw e;
        ctx.errors.push({ net: net.id, line: e.line, rung: ctx.rungOf?.(e.line), msg: e.message });
      }
      for (const e of ctx.errors) errors.push({ block: b.id, ...e, msg: String(e.msg).replace(/\bANYINT\b/g, 'Ganzzahl') });
      return { id: net.id, lang: net.lang === 'FUP' ? 'FUP' : 'SCL', stmts };
    });
    blocks.set(lc(b.name), { block: b, nets, calls, scope, maps });
  }
  // Instanz-DBs, die nicht zum aufgerufenen FB passen
  for (const { block: b, calls } of blocks.values()) {
    for (const c of calls) if (c.kind === 'FC' && lc(c.block) === lc(b.name)) errors.push({ block: b.id, msg: `${b.name} ruft sich selbst auf` });
  }
  return { ok: errors.length === 0, errors, blocks };
}

/** Meldungen als Text (für die Statuszeile). */
export function plcErrorText(st, e) {
  const b = plcBlocks(st).find((x) => x.id === e.block);
  const ni = b ? (b.nets || []).findIndex((n) => n.id === e.net) : -1;
  const net = ni >= 0 ? b.nets[ni] : null;
  const ri = net?.lang === 'FUP' && e.rung ? (net.rungs || []).findIndex((r) => r.id === e.rung) : -1;
  const where = [b ? b.name : e.block === 'io' ? 'PLC-Variablen' : '', ni >= 0 ? `NW ${ni + 1}` : '', ri >= 0 ? `Zuweisung ${ri + 1}` : '', e.line && net && net.lang !== 'FUP' ? `Zeile ${e.line}` : ''].filter(Boolean).join(', ');
  return where ? `${where}: ${e.msg}` : e.msg;
}

// ==================== Laufzeit ====================

/** Speicher anlegen: PLC-Variablen, globale DBs, Instanz-DBs (mit Multiinstanzen). */
export function plcInit(st) {
  const tags = {};
  for (const x of st?.io || []) if (x.name) tags[String(x.name).trim()] = plcInitValue(tagType(x), x.init);
  const dbs = {};
  for (const b of plcBlocks(st)) {
    if (b.type !== 'DB') continue;
    if (b.of) dbs[b.name] = makeValue(st, normType(st, b.of));
    else {
      const o = {};
      for (const v of plcVars(b, 'static')) if (v.name) o[String(v.name).trim()] = makeValue(st, normType(st, v.type), v.init);
      dbs[b.name] = o;
    }
  }
  return { t: 0, cycle: 0, tags, dbs, error: null };
}

class Jump { constructor(kind) { this.kind = kind; } }

/**
 * Ein Zyklus: Eingänge übernehmen, Main [OB1] bearbeiten. `inputs`: Name → Wert der Eingänge (Anlage, Taster).
 * Debug: Hält der Zyklus an einem Haltepunkt (rt.breaks) oder im Einzelschritt (rt.stepMode = 'into'), steht
 * er mitten im Zyklus: rt.paused = { key, block, net, line, fup } – weiter mit plcResume. Die Ausgänge sind dann
 * so, wie das Programm sie bis zu dieser Anweisung geschrieben hat; die Anlage soll bis zum Ende warten.
 */
export function plcCycle(st, rt, prog, inputs, dt) {
  if (rt.error || rt.gen) return rt;
  if (!prog?.ok) { rt.error = prog?.errors?.length ? plcErrorText(st, prog.errors[0]) : 'Programm fehlerhaft'; return rt; }
  rt.t += dt;
  rt.cycle++;
  for (const x of st.io || []) {
    if (x.kind !== 'in' || !x.name) continue;
    const n = String(x.name).trim();
    if (n in inputs) rt.tags[n] = plcCoerce(tagType(x), inputs[n]);
  }
  rt.traces = {};
  rt.dbg = !!(rt.breaks?.size || rt.stepMode);
  rt.gen = cycleGen(st, rt, prog);
  drive(rt);
  return rt;
}

/** Angehaltenen Zyklus fortsetzen: mode 'step' = bis zur nächsten Anweisung, sonst bis zum nächsten Haltepunkt bzw. Ende. Liefert true, wenn der Zyklus fertig ist. */
export function plcResume(st, rt, mode = 'cont') {
  if (!rt?.gen) return true;
  rt.stepMode = mode === 'step' ? 'into' : null;
  rt.dbg = !!(rt.breaks?.size || rt.stepMode);
  return drive(rt);
}

function drive(rt) {
  try {
    const r = rt.gen.next();
    if (!r.done) { rt.paused = r.value; return false; }
  } catch (e) {
    if (e instanceof PlcError) rt.error = e.message;
    else if (!(e instanceof Jump)) { rt.gen = null; rt.paused = null; throw e; }
  }
  rt.gen = null;
  rt.paused = null;
  rt.stepMode = null;
  return true;
}

function* cycleGen(st, rt, prog) {
  const main = plcMain(st);
  const cb = prog.blocks.get(lc(main.name));
  const frame = { mem: {}, io: {}, block: main, depth: 0 };
  initTemps(st, main, frame.mem);
  yield* runBlock(st, rt, prog, cb, frame);
}

function initTemps(st, b, mem) {
  for (const sec of ['temp', 'const']) for (const v of plcVars(b, sec)) if (v.name) mem[String(v.name).trim()] = makeValue(st, normType(st, v.type), v.init);
}

/**
 * Beobachten (Debug): rt.snap[Baustein] = Speicher seines letzten Aufrufs (FUP-Farben); der Baustein rt.watch
 * (klein geschrieben) – im Debug alle – schreibt je Netzwerk und Zeile die gelesenen und geschriebenen Werte mit:
 * rt.traces[Baustein][Netz][Zeile] = { Name: [Wert, Typ] } (Zeile ohne Werte = ausgeführt).
 */
function* runBlock(st, rt, prog, cb, frame) {
  const key = lc(cb.block.name);
  (rt.snap ||= {})[key] = frame.mem;
  frame.key = key;
  frame.tr = rt.watch === key || rt.dbg ? {} : null;
  if (frame.tr) {
    (rt.traces ||= {})[key] = frame.tr;
    if (rt.watch === key) rt.trace = frame.tr;
  }
  for (const net of cb.nets) {
    frame.net = net.id;
    frame.fup = net.lang === 'FUP';
    frame.netStop = false;
    frame.bp = `${key}|${net.id}|`;
    try {
      yield* execList(st, rt, prog, net.stmts, frame);
    } catch (e) {
      if (e instanceof Jump && e.kind === 'ret') return;
      throw e;
    }
  }
}

/** Pfad eines Verweises mit ausgerechneten Feldindizes (ARRAY). */
function* pathOf(st, rt, prog, ref, frame) {
  if (!ref.dyn) return ref.path;
  const out = [];
  for (const p of ref.path) {
    if (typeof p === 'string') { out.push(p); continue; }
    const i = yield* evalE(st, rt, prog, p.e, frame);
    if (i < p.lo || i > p.hi) throw new PlcError(`${ref.show}: Index ${i} liegt außerhalb [${p.lo}..${p.hi}]`, p.e.line);
    out.push(i - p.lo);
  }
  return out;
}
/** Verweis zur Laufzeit → [Objekt, Schlüssel]. */
function locate(rt, ref, frame, path0 = ref.path) {
  let o;
  let path = path0;
  if (ref.root === 'tag') return [rt.tags, path[0]];
  if (ref.root === 'db') o = rt.dbs[ref.db];
  else if (ref.root === 'io') {
    const base = frame.io[path[0]];
    if (!base) throw new PlcError(`InOut ${path[0]} ist nicht beschaltet`);
    if (path.length === 1) return base;
    o = base[0][base[1]];
    path = path.slice(1);
  } else o = frame.mem;
  if (!path.length) return ref.root === 'db' ? [rt.dbs, ref.db] : [{ v: o }, 'v'];
  for (let i = 0; i < path.length - 1; i++) {
    o = o?.[path[i]];
    if (o === undefined || o === null) throw new PlcError(`${ref.show}: Instanz fehlt`);
  }
  return [o, path[path.length - 1]];
}
/** Wert ablegen: Felder und Strukturen als Kopie. */
const store = (t, v) => (v && typeof v === 'object' ? clone(v) : plcCoerce(t, v));
function* getR(st, rt, prog, ref, frame) { const [o, k] = locate(rt, ref, frame, yield* pathOf(st, rt, prog, ref, frame)); return o[k]; }
function* setR(st, rt, prog, ref, frame, v) { const [o, k] = locate(rt, ref, frame, yield* pathOf(st, rt, prog, ref, frame)); o[k] = store(ref.type, v); }

function* execList(st, rt, prog, list, frame) {
  for (const s of list) yield* execStmt(st, rt, prog, s, frame);
}
function trace(frame, line, show, v, t) {
  const n = (frame.tr[frame.net] ||= {});
  const l = (n[line] ||= {});
  if (show !== undefined) l[show] = [v && typeof v === 'object' ? clone(v) : v, t];
}
function* execStmt(st, rt, prog, s, frame) {
  if (rt.dbg) {
    const bp = !frame.fup && frame.bp && rt.breaks?.has(frame.bp + s.line);
    const step = rt.stepMode && !(frame.fup && frame.netStop);
    if (bp || step) {
      if (frame.fup) frame.netStop = true;
      rt.stepMode = null;
      yield { key: frame.key, block: frame.block?.name, net: frame.net, line: s.line, fup: !!frame.fup, bp: !!bp };
    }
  }
  if (frame.tr) trace(frame, s.line);
  switch (s.k) {
    case 'set': {
      const v = yield* evalE(st, rt, prog, s.e, frame);
      yield* setR(st, rt, prog, s.ref, frame, convertTo(s.ref.type, v, s.e.t));
      if (frame.tr) trace(frame, s.line, s.ref.show, yield* getR(st, rt, prog, s.ref, frame), s.ref.type);
      return;
    }
    case 'if':
      for (const a of s.arms) if (yield* evalE(st, rt, prog, a.c, frame)) { yield* execList(st, rt, prog, a.body, frame); return; }
      if (s.els) yield* execList(st, rt, prog, s.els, frame);
      return;
    case 'case': {
      const v = yield* evalE(st, rt, prog, s.e, frame);
      for (const a of s.arms) if (a.ranges.some(([lo, hi]) => v >= lo && v <= hi)) { yield* execList(st, rt, prog, a.body, frame); return; }
      if (s.els) yield* execList(st, rt, prog, s.els, frame);
      return;
    }
    case 'for': {
      const from = yield* evalE(st, rt, prog, s.from, frame);
      const to = yield* evalE(st, rt, prog, s.to, frame);
      const by = s.by ? yield* evalE(st, rt, prog, s.by, frame) : 1;
      if (!by) throw new PlcError('FOR mit BY 0 läuft endlos');
      yield* setR(st, rt, prog, s.ref, frame, from);
      let n = 0;
      for (;;) {
        const cur = yield* getR(st, rt, prog, s.ref, frame);
        if (by > 0 ? cur > to : cur < to) break;
        if (++n > MAX_LOOP) throw new PlcError('Schleife läuft zu lange (Zykluszeit überschritten)');
        try { yield* execList(st, rt, prog, s.body, frame); } catch (e) {
          if (e instanceof Jump && e.kind === 'exit') break;
          if (!(e instanceof Jump && e.kind === 'cont')) throw e;
        }
        const nv = (yield* getR(st, rt, prog, s.ref, frame)) + by;
        if (nv !== plcCoerce(s.ref.type, nv)) break; // Überlauf am Ende des Bereichs
        yield* setR(st, rt, prog, s.ref, frame, nv);
      }
      return;
    }
    case 'while': case 'repeat': {
      let n = 0;
      for (;;) {
        if (s.k === 'while' && !(yield* evalE(st, rt, prog, s.c, frame))) break;
        if (++n > MAX_LOOP) throw new PlcError('Schleife läuft zu lange (Zykluszeit überschritten)');
        try { yield* execList(st, rt, prog, s.body, frame); } catch (e) {
          if (e instanceof Jump && e.kind === 'exit') break;
          if (!(e instanceof Jump && e.kind === 'cont')) throw e;
        }
        if (s.k === 'repeat' && (yield* evalE(st, rt, prog, s.c, frame))) break;
      }
      return;
    }
    case 'exit': throw new Jump('exit');
    case 'cont': throw new Jump('cont');
    case 'ret': throw new Jump('ret');
    case 'callst': yield* doCall(st, rt, prog, s, frame); return;
    default: throw new PlcError('Unbekannte Anweisung');
  }
}

/** Wert eines Ausdrucks vom Typ `from` für eine Variable vom Typ `to` (Erweiterung INT → DINT → REAL). */
function convertTo(to, v, from) {
  if (to === from || (v && typeof v === 'object')) return v;
  return plcCoerce(to, v);
}
function arith(t, v, line) {
  if (t === 'INT') return wrap16(v);
  if (t === 'DINT' || t === 'TIME') return wrap32(v);
  if (t === 'UINT' || t === 'UDINT') return plcCoerce(t, v);
  if (t === 'ANYINT') return Math.trunc(v);
  if (!Number.isFinite(v)) throw new PlcError('Rechenfehler (Division durch 0 oder Überlauf)', line);
  return v;
}

function* evalE(st, rt, prog, e, frame) {
  switch (e.k) {
    case 'lit': return e.v;
    case 'name': case 'field': case 'index': {
      const v = yield* getR(st, rt, prog, e.ref, frame);
      if (frame.tr && !/^#__/.test(e.ref.show)) trace(frame, e.line, e.ref.show, v, e.ref.type);
      return v;
    }
    case 'un': {
      const a = yield* evalE(st, rt, prog, e.a, frame);
      if (e.op === 'NOT') return e.t === 'BOOL' ? !a : arith(e.t, ~a);
      return arith(e.t, -a, e.line);
    }
    case 'bin': {
      const op = e.op;
      if (e.t === 'BOOL' && (op === 'AND' || op === 'OR')) {
        const a = yield* evalE(st, rt, prog, e.a, frame);
        if (op === 'AND' && !a) return false;
        if (op === 'OR' && a) return true;
        return !!(yield* evalE(st, rt, prog, e.b, frame));
      }
      const a = yield* evalE(st, rt, prog, e.a, frame);
      const b = yield* evalE(st, rt, prog, e.b, frame);
      switch (op) {
        case 'AND': return e.t === 'BOOL' ? !!(a && b) : arith(e.t, a & b);
        case 'OR': return e.t === 'BOOL' ? !!(a || b) : arith(e.t, a | b);
        case 'XOR': return e.t === 'BOOL' ? !!a !== !!b : arith(e.t, a ^ b);
        case '=': return a === b || (e.ct !== 'BOOL' && Number(a) === Number(b));
        case '<>': return !(a === b || (e.ct !== 'BOOL' && Number(a) === Number(b)));
        case '<': return a < b;
        case '>': return a > b;
        case '<=': return a <= b;
        case '>=': return a >= b;
        case '+': return arith(e.t, a + b, e.line);
        case '-': return arith(e.t, a - b, e.line);
        case '*': return arith(e.t, a * b, e.line);
        case '/':
          if (e.t !== 'REAL' && b === 0) throw new PlcError('Division durch 0', e.line);
          return e.t === 'REAL' ? arith('REAL', a / b, e.line) : arith(e.t, Math.trunc(a / b));
        case 'MOD':
          if (b === 0) throw new PlcError('MOD durch 0', e.line);
          return arith(e.t, a % b);
        case '**': return arith('REAL', a ** b, e.line);
        default: throw new PlcError(`Operator ${op}`, e.line);
      }
    }
    case 'call': {
      if (e.fn) {
        const vals = [];
        for (const x of e.list) vals.push(yield* evalE(st, rt, prog, x, frame));
        return callFn(e, vals, e.list.map((x) => x.t));
      }
      return yield* doCall(st, rt, prog, e, frame);
    }
    default: throw new PlcError('Ausdruck');
  }
}

function callFn(e, v, ts) {
  const up = e.fn;
  const conv = CONV_RE.exec(up);
  if (conv) {
    const [, from, to] = conv;
    let x = v[0];
    if (from === 'BOOL') x = x ? 1 : 0;
    if (to === 'BOOL') return x !== 0;
    if (from === 'REAL' && to !== 'REAL') x = roundEven(x);
    return plcCoerce(to, x);
  }
  switch (up) {
    case 'ABS': return arith(e.t, Math.abs(v[0]));
    case 'SQRT': if (v[0] < 0) throw new PlcError('SQRT einer negativen Zahl', e.line); return Math.sqrt(v[0]);
    case 'SIN': return Math.sin(v[0]);
    case 'COS': return Math.cos(v[0]);
    case 'TAN': return Math.tan(v[0]);
    case 'ASIN': return Math.asin(v[0]);
    case 'ACOS': return Math.acos(v[0]);
    case 'ATAN': return Math.atan(v[0]);
    case 'EXP': return Math.exp(v[0]);
    case 'LN': if (v[0] <= 0) throw new PlcError('LN braucht eine positive Zahl', e.line); return Math.log(v[0]);
    case 'LOG': if (v[0] <= 0) throw new PlcError('LOG braucht eine positive Zahl', e.line); return Math.log10(v[0]);
    case 'MIN': return Math.min(...v);
    case 'MAX': return Math.max(...v);
    case 'LIMIT': return Math.min(Math.max(v[1], v[0]), v[2]);
    case 'SEL': return v[0] ? v[2] : v[1];
    case 'NORM_X': if (v[2] === v[0]) throw new PlcError('NORM_X: MIN und MAX gleich', e.line); return (v[1] - v[0]) / (v[2] - v[0]);
    case 'SCALE_X': return v[1] * (v[2] - v[0]) + v[0];
    case 'ROUND': return wrap32(roundEven(v[0]));
    case 'TRUNC': return wrap32(Math.trunc(v[0]));
    case 'CEIL': return wrap32(Math.ceil(v[0]));
    case 'FLOOR': return wrap32(Math.floor(v[0]));
    default: void ts; throw new PlcError(`Funktion ${up}`, e.line);
  }
}

/** Aufruf von FB-Instanz, Bibliotheksbaustein oder FC. Liefert den Rückgabewert (FC) oder undefined. */
function* doCall(st, rt, prog, e, frame) {
  if ((frame.depth || 0) > MAX_DEPTH) throw new PlcError('Zu tiefe Aufrufe (ruft sich ein Baustein selbst auf?)', e.line);
  const ins = [];
  for (const b of e.bind) if (b.e) ins.push([b, yield* evalE(st, rt, prog, b.e, frame)]);
  const io = {};
  for (const b of e.bind) if (b.ref) io[b.p] = locate(rt, b.ref, frame, yield* pathOf(st, rt, prog, b.ref, frame));
  let result;
  let src;
  if (e.fc) {
    const cb = prog.blocks.get(lc(e.fc));
    const fc = cb.block;
    const mem = {};
    for (const sec of ['input', 'output']) for (const v of plcVars(fc, sec)) if (v.name) mem[String(v.name).trim()] = makeValue(st, normType(st, v.type), v.init);
    initTemps(st, fc, mem);
    if (fc.ret && fc.ret !== 'VOID') mem.__ret = plcInitValue(fc.ret, 0);
    for (const [b, v] of ins) mem[b.p] = store(b.type, convertTo(b.type, v, b.e.t));
    yield* runBlock(st, rt, prog, cb, { mem, io, block: fc, depth: (frame.depth || 0) + 1 });
    src = mem;
    result = mem.__ret;
  } else {
    const [o, k] = locate(rt, e.inst, frame, yield* pathOf(st, rt, prog, e.inst, frame));
    const inst = o[k];
    if (!inst || typeof inst !== 'object') throw new PlcError(`${e.inst.show}: Instanz fehlt`, e.line);
    for (const [b, v] of ins) inst[b.p] = store(b.type, convertTo(b.type, v, b.e.t));
    const std = PLC_STD_FB[String(e.fbType).toUpperCase()];
    if (std) stdStep(String(e.fbType).toUpperCase(), inst, rt);
    else {
      const cb = prog.blocks.get(lc(e.fbType));
      if (!cb) throw new PlcError(`FB ${e.fbType} fehlt`, e.line);
      initTemps(st, cb.block, inst);
      // InOut: über Verweis; nach dem Aufruf unverändert lassen
      yield* runBlock(st, rt, prog, cb, { mem: inst, io, block: cb.block, depth: (frame.depth || 0) + 1 });
    }
    src = inst;
  }
  for (const b of e.bind) if (b.out) yield* setR(st, rt, prog, b.out, frame, convertTo(b.out.type, src[b.p], b.type));
  return result;
}

/** Bibliotheksbausteine (IEC 61131-3); Zeit aus rt.t (ms). */
function stdStep(type, o, rt) {
  const t = rt.t;
  switch (type) {
    case 'TON':
      if (o.IN) {
        if (!o.__on) { o.__on = true; o.__t0 = t; }
        o.ET = Math.min(t - o.__t0, Math.max(0, o.PT));
        o.Q = o.ET >= o.PT;
      } else { o.__on = false; o.ET = 0; o.Q = false; }
      break;
    case 'TOF':
      if (o.IN) { o.Q = true; o.ET = 0; o.__run = false; o.__on = true; } else {
        if (o.__on) { o.__on = false; o.__run = true; o.__t0 = t; }
        if (o.__run) {
          o.ET = Math.min(t - o.__t0, Math.max(0, o.PT));
          if (o.ET >= o.PT) { o.Q = false; o.__run = false; }
        }
      }
      break;
    case 'TP':
      if (!o.__run && o.IN && !o.__on) { o.__run = true; o.__t0 = t; }
      if (o.__run) {
        o.ET = Math.min(t - o.__t0, Math.max(0, o.PT));
        if (o.ET >= o.PT) { o.__run = false; o.Q = false; } else o.Q = true;
      } else if (!o.IN) o.ET = 0;
      o.__on = !!o.IN;
      break;
    case 'CTU':
      if (o.R) o.CV = 0;
      else if (o.CU && !o.__cu && o.CV < 32767) o.CV++;
      o.__cu = !!o.CU;
      o.Q = o.CV >= o.PV;
      break;
    case 'CTD':
      if (o.LD) o.CV = o.PV;
      else if (o.CD && !o.__cd && o.CV > -32768) o.CV--;
      o.__cd = !!o.CD;
      o.Q = o.CV <= 0;
      break;
    case 'CTUD':
      if (o.R) o.CV = 0;
      else if (o.LD) o.CV = o.PV;
      else {
        if (o.CU && !o.__cu && o.CV < 32767) o.CV++;
        if (o.CD && !o.__cd && o.CV > -32768) o.CV--;
      }
      o.__cu = !!o.CU;
      o.__cd = !!o.CD;
      o.QU = o.CV >= o.PV;
      o.QD = o.CV <= 0;
      break;
    case 'R_TRIG': o.Q = !!o.CLK && !o.__m; o.__m = !!o.CLK; break;
    case 'F_TRIG': o.Q = !o.CLK && !!o.__m; o.__m = !!o.CLK; break;
    case 'RS': o.Q1 = !o.R1 && (!!o.S || !!o.Q1); break;
    case 'SR': o.Q1 = !!o.S1 || (!o.R && !!o.Q1); break;
    default: break;
  }
}

// ==================== Aufrufstruktur ====================

/**
 * Bausteinstruktur ab Main: [{ label, block, kind, inst, children }]. Multiinstanzen (Static) eines FB
 * erscheinen unter ihm, auch wenn sie (noch) nicht aufgerufen werden. Nicht aufgerufene Bausteine: rest.
 */
export function plcCallTree(st, prog = plcCompile(st)) {
  const seen = new Set();
  const node = (name, kind, inst, depth) => {
    const cb = prog.blocks.get(lc(name));
    const b = cb?.block || plcBlockByName(st, name);
    seen.add(lc(name));
    const n = { label: name, block: b?.id || null, kind, inst: inst || '', type: b?.type || kind, children: [] };
    if (!cb || depth > MAX_DEPTH) return n;
    const done = new Set();
    for (const c of cb.calls) {
      const key = `${c.kind}|${lc(c.block)}|${lc(c.inst)}`;
      if (done.has(key)) continue;
      done.add(key);
      if (c.kind === 'STD') n.children.push({ label: c.block, kind: 'STD', inst: c.inst, type: c.block, children: [] });
      else n.children.push(node(c.block, c.kind, c.inst, depth + 1));
    }
    if (b?.type === 'FB') {
      for (const v of plcVars(b, 'static')) {
        const t = normType(st, v.type);
        if (PLC_ELEM.includes(t) || !v.name) continue;
        if (n.children.some((x) => lc(x.inst) === lc(`#${v.name}`))) continue;
        n.children.push(PLC_STD_FB[t] ? { label: t, kind: 'STD', inst: `#${v.name}`, type: t, children: [], idle: true } : { ...node(t, 'FB', `#${v.name}`, depth + 1), idle: true });
      }
    }
    return n;
  };
  const main = plcMain(st);
  const roots = main ? [node(main.name, 'OB', '', 0)] : [];
  const rest = plcBlocks(st).filter((b) => b.type !== 'DB' && b.type !== 'UDT' && !seen.has(lc(b.name))).map((b) => ({ label: b.name, block: b.id, kind: b.type, type: b.type, inst: '', children: [] }));
  return { roots, rest };
}

// ==================== Grundeinstellung ====================

const fup = (op, extra = {}) => ({ box: { id: `x${Math.random().toString(36).slice(2, 7)}`, op, ...extra } });
const v = (name, neg) => ({ var: name, ...(neg ? { neg: true } : {}) });

/**
 * Beispiel: Anlage „Zylinder schiebt Teile“ (S1, B0, B1, B2, Y1, H1). Main ruft FB_Zylinder (Instanz-DB)
 * in FUP auf; der FB mischt FUP (SR, CTU) und SCL (TON, IF); das HMI startet, zählt und zeigt.
 */
export function plcDefault() {
  return {
    v: 1,
    io: [
      { id: 'i1', kind: 'in', name: 'S1', type: 'BOOL', addr: '%I0.0', desc: 'Start-Taster', contact: 'NO' },
      { id: 'i2', kind: 'in', name: 'B1', type: 'BOOL', addr: '%I0.1', desc: 'Zylinder ausgefahren', contact: 'NO' },
      { id: 'i3', kind: 'in', name: 'B0', type: 'BOOL', addr: '%I0.2', desc: 'Zylinder eingefahren', contact: 'NO' },
      { id: 'i4', kind: 'in', name: 'B2', type: 'BOOL', addr: '%I0.3', desc: 'Teil vor dem Zylinder', contact: 'NO' },
      { id: 'o1', kind: 'out', name: 'Y1', type: 'BOOL', addr: '%Q0.0', desc: 'Zylinder ausfahren' },
      { id: 'o2', kind: 'out', name: 'H1', type: 'BOOL', addr: '%Q0.1', desc: 'Meldeleuchte Betrieb' },
    ],
    hmi: { w: 10, h: 7, items: [
      { id: 'hf', type: 'frame', x: 0.3, y: 0.3, w: 9.4, h: 6.4, label: 'Zylinderstation' },
      { id: 'hb', type: 'button', x: 0.8, y: 1.2, w: 3, h: 1.2, var: 'xStart', label: 'Start' },
      { id: 'hl', type: 'lamp', x: 5, y: 1.3, w: 1, h: 1, var: 'xBetrieb', label: 'Betrieb', color: 'green' },
      { id: 'hi', type: 'input', x: 0.8, y: 3.6, w: 3, h: 1, var: 'iSoll', label: 'Anzahl Teile' },
      { id: 'hd', type: 'display', x: 5, y: 3.6, w: 3, h: 1, var: 'iAnzahl', label: 'geschoben' },
    ] },
    blocks: [
      {
        id: 'ob1', type: 'OB', name: 'Main', no: 1, comment: 'Zyklisches Programm', lang: 'FUP', vars: { temp: [], const: [] },
        nets: [
          { id: 'n1', lang: 'FUP', title: 'Station aufrufen', rungs: [{ id: 'r1', coils: [], src: fup('CALL', {
            block: 'FB_Zylinder', inst: '"FB_Zylinder_DB"',
            args: { xStart: fup('OR', { ins: [v('"S1"'), v('"HMI".xStart')] }), xEingefahren: v('"B0"'), xAusgefahren: v('"B1"'), iSoll: v('"HMI".iSoll') },
            outs: { xAusfahren: '"Y1"', xBetrieb: '"H1"', iAnzahl: '"HMI".iAnzahl' },
          }) }] },
          { id: 'n2', lang: 'SCL', title: 'Anzeige am HMI', code: '"HMI".xBetrieb := "H1";' },
        ],
      },
      {
        id: 'fb1', type: 'FB', name: 'FB_Zylinder', no: 1, comment: 'Zylinder schiebt eine einstellbare Anzahl Teile', lang: 'FUP',
        vars: {
          input: [
            { id: 'v1', name: 'xStart', type: 'BOOL', init: 'FALSE', comment: 'Start (Flanke genügt)' },
            { id: 'v2', name: 'xEingefahren', type: 'BOOL', init: 'FALSE', comment: 'Endlage eingefahren' },
            { id: 'v3', name: 'xAusgefahren', type: 'BOOL', init: 'FALSE', comment: 'Endlage ausgefahren' },
            { id: 'v4', name: 'iSoll', type: 'INT', init: '3', comment: 'Anzahl Teile' },
          ],
          output: [
            { id: 'v5', name: 'xAusfahren', type: 'BOOL', init: 'FALSE', comment: 'Ventil Zylinder' },
            { id: 'v6', name: 'xBetrieb', type: 'BOOL', init: 'FALSE', comment: 'Anlage läuft' },
            { id: 'v7', name: 'iAnzahl', type: 'INT', init: '0', comment: 'geschobene Teile' },
          ],
          inout: [],
          static: [
            { id: 'v8', name: 'xLauf', type: 'BOOL', init: 'FALSE', comment: 'Betrieb (gespeichert)' },
            { id: 'v9', name: 'tonWarte', type: 'TON', init: '', comment: 'Wartezeit in der Endlage' },
            { id: 'v10', name: 'ctuTeile', type: 'CTU', init: '', comment: 'zählt die Teile' },
          ],
          temp: [],
          const: [],
        },
        nets: [
          { id: 'f1', lang: 'FUP', title: 'Betrieb setzen und rücksetzen', rungs: [{ id: 'r1', src: fup('SR', { mem: '#xLauf', ins: [v('#xStart'), v('#ctuTeile.Q')] }), coils: [{ op: '=', var: '#xBetrieb' }] }] },
          { id: 'f2', lang: 'FUP', title: 'Teile zählen', rungs: [{ id: 'r1', src: fup('CTU', { inst: '#ctuTeile', ins: [v('#xAusgefahren'), v('#xStart'), v('#iSoll')], outs: { CV: '#iAnzahl' } }), coils: [] }] },
          { id: 'f3', lang: 'SCL', title: 'Zylinder', code: [
            '// In der Endlage 1 s warten, dann ausfahren; ausgefahren (B1) → zurück',
            '#tonWarte(IN := #xLauf AND #xEingefahren AND NOT #xAusfahren,',
            '          PT := T#1s);',
            'IF #tonWarte.Q THEN',
            '    #xAusfahren := TRUE;',
            'ELSIF #xAusgefahren OR NOT #xLauf THEN',
            '    #xAusfahren := FALSE;',
            'END_IF;',
          ].join('\n') },
        ],
      },
      { id: 'db1', type: 'DB', name: 'FB_Zylinder_DB', no: 1, of: 'FB_Zylinder', vars: {} },
      {
        id: 'db2', type: 'DB', name: 'HMI', no: 2, hmi: true, comment: 'Schnittstelle SPS–HMI',
        vars: { static: [
          { id: 'h1', name: 'xStart', type: 'BOOL', init: 'FALSE', comment: 'Start' },
          { id: 'h2', name: 'xBetrieb', type: 'BOOL', init: 'FALSE', comment: 'Betrieb' },
          { id: 'h3', name: 'iSoll', type: 'INT', init: '3', comment: 'Anzahl Teile' },
          { id: 'h4', name: 'iAnzahl', type: 'INT', init: '0', comment: 'geschoben' },
        ] },
      },
    ],
  };
}

/** Neuer Baustein mit leerer Deklaration und einem Netzwerk. */
export function plcNewBlock(st, type, extra = {}) {
  const id = `b${Math.random().toString(36).slice(2, 8)}`;
  const vars = Object.fromEntries((PLC_SECTIONS[type] || []).map((s) => [s, []]));
  const lang = extra.lang || 'SCL';
  const base = { id, type, name: extra.name || `${type === 'DB' ? 'DB' : type}_${plcNextNo(st, type)}`, no: plcNextNo(st, type), comment: '', lang, vars };
  if (type !== 'DB' && type !== 'UDT') base.nets = [lang === 'FUP' ? { id: `n${id}`, lang, title: '', rungs: [{ id: 'r1', src: null, coils: [{ op: '=', var: '' }] }] } : { id: `n${id}`, lang, title: '', code: '' }];
  if (type === 'FC') base.ret = 'VOID';
  if (type === 'DB' && extra.of) { base.of = extra.of; base.vars = {}; }
  return { ...base, ...extra, id };
}

// ==================== Bild (Druck, Vorschau) ====================

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const r3 = (x) => Math.round(x * 1000) / 1000;
const textW = (s, size = 0.32) => String(s ?? '').length * size * 0.56 + 0.05;
const T = (x, y, s, { size = 0.32, anchor = 'start', fill = '#1e293b', bold = false, mono = false } = {}) => `<text x="${r3(x)}" y="${r3(y)}" font-size="${size}" text-anchor="${anchor}" fill="${fill}"${bold ? ' font-weight="bold"' : ''} font-family="${mono ? 'Liberation Mono, monospace' : 'Liberation Sans, Arial, sans-serif'}">${esc(s)}</text>`;
const L = (x1, y1, x2, y2, c = '#334155', w = 0.03) => `<line x1="${r3(x1)}" y1="${r3(y1)}" x2="${r3(x2)}" y2="${r3(y2)}" stroke="${c}" stroke-width="${w}"/>`;
const R = (x, y, w, h, { fill = '#fff', stroke = '#334155', sw = 0.035, extra = '' } = {}) => `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${extra}/>`;

/**
 * FUP-Netzwerk als SVG (Einheiten wie die übrigen Labore: cm). opts.edit: Klickflächen data-pin / data-box /
 * data-coil / data-add-in / data-add-coil („Zuweisung:Pfad“); opts.values: Ausdruck → Wert (Beobachten).
 */
export function fupSvg(st, net, opts = {}) {
  /** Leitung mit Schlüssel (Wert im Lauf: plcpro-ui.js färbt nach data-wire, schreibt Zahlen in data-val). */
  const W_ = (x1, y1, x2, y2, key) => L(x1, y1, x2, y2).replace('<line ', `<line data-wire="${esc(key)}" `);
  const V_ = (x, y, key, anchor = 'end') => `<text data-val="${esc(key)}" x="${r3(x)}" y="${r3(y)}" font-size="0.24" text-anchor="${anchor}" fill="#2563eb" font-family="Liberation Mono, monospace"></text>`;
  /** Wert eines Ausgangs (Q, ET, CV, Ausgänge eigener Bausteine) im Lauf: in der Box unter seinem Namen – TRUE/FALSE oder Zahl. */
  const VO_ = (x, y, key) => `<text data-val="${esc(key)}" data-val-out="1" x="${r3(x)}" y="${r3(y)}" font-size="0.24" text-anchor="end" fill="#2563eb" font-weight="bold" font-family="Liberation Mono, monospace"></text>`;
  const ROW = 0.62;
  const HEAD = 0.5;
  const edit = !!opts.edit;
  /** Klickfläche auf der Leitung hinter einer Box: dort lässt sich eine weitere Box einsetzen. */
  const after = (x1, x2, y, key) => (edit ? `<g data-after="${esc(key)}" style="cursor:pointer"><title>Box hier einsetzen</title>${R(x1, y - 0.25, x2 - x1, 0.5, { fill: 'none', stroke: 'none', sw: 0, extra: ' pointer-events="all"' })}</g>` : '');

  function lay(pin, rid, path) {
    if (!pin || !pin.box) {
      const name = String(pin?.var ?? '').trim();
      const txt = name || '??';
      const w = Math.max(1.3, textW(txt) + 0.45);
      const h = 0.62;
      const oy = 0.45;
      return {
        w, h, oy, draw: (x, y) => {
          return `<g${edit ? ` data-pin="${esc(rid)}:${path}" style="cursor:pointer"` : ''}>${R(x, y, w, h, { fill: 'none', stroke: 'none', sw: 0, extra: ' pointer-events="all"' })}`
            + T(x + w - 0.08, y + oy - 0.09, txt, { anchor: 'end', fill: name ? '#1e293b' : '#dc2626', mono: true })
            + W_(x, y + oy, x + w, y + oy, `${rid}:${path}`)
            + V_(x + w - 0.08, y + oy + 0.27, `${rid}:${path}`)
            + '</g>';
        },
      };
    }
    const box = pin.box;
    const d = FUP_BOXES[box.op] || { sym: box.op };
    const pins = fupPins(st, box);
    const outs = fupOuts(st, box);
    const hasOut = fupHasOut(st, box);
    const kids = pins.map((p, i) => lay(fupGetIn(box, i, p), rid, `${path ? `${path}.` : ''}${i}`));
    const top = d.inst || d.mem || box.op === 'CALL' ? 0.5 : 0; // Instanz bzw. Merker über der Box
    const named = !d.n;
    const pinW = named ? Math.max(0, ...pins.map((p) => textW(p, 0.26))) + 0.15 : 0;
    const outW = Math.max(0, ...outs.map((p) => textW(p, 0.26)), hasOut && named ? textW(d.out || 'Q', 0.26) : 0) + 0.1;
    const symbol = box.op === 'CMP' ? (box.cmp || '==') : box.op === 'CALL' ? (box.block || '?') : d.sym;
    const bw = Math.max(1.5, pinW + outW + 0.3, textW(symbol, 0.3) + 0.4);
    // Zeilen der Box (absolut, ab Oberkante des Strangs): jeder Eingang liegt in einer Linie mit seinem
    // Vorgänger – die Box wächst mit, die Leitungen laufen gerade hinein.
    const first = top + HEAD + ROW * 0.55;
    const rowAt = [];
    const kidY = [];
    let y = 0;
    kids.forEach((k, i) => {
      const want = Math.max(i ? rowAt[i - 1] + ROW : first, y + k.oy);
      rowAt[i] = want;
      kidY[i] = want - k.oy;
      y = kidY[i] + k.h + 0.12;
    });
    if (!rowAt.length) rowAt.push(first);
    const nRows = Math.max(pins.length, (hasOut ? 1 : 0) + outs.length, 1);
    while (rowAt.length < nRows) rowAt.push(rowAt[rowAt.length - 1] + ROW);
    const boxTop = rowAt[0] - HEAD - ROW * 0.55;
    const bh = rowAt[nRows - 1] - boxTop + ROW * 0.45 + 0.08 + (d.n && edit ? 0.4 : 0);
    const pinY = (i) => rowAt[i] - boxTop;
    const colW = Math.max(0, ...kids.map((k) => k.w));
    const bx = colW + 0.45;
    const extraW = Math.max(0, ...outs.map((o) => (String(box.outs?.[o] ?? '').trim() ? textW(String(box.outs[o]).trim()) + 0.5 : 0)));
    const w = bx + bw + Math.max(0.3, extraW);
    const h = Math.max(y - 0.12, boxTop + bh);
    const oy = rowAt[0];
    return {
      w: bx + bw + 0.3, h, oy, full: w, pad: 0.3,
      draw: (x, y0) => {
        let s = '';
        kids.forEach((k, i) => {
          const ky = y0 + kidY[i];
          s += k.draw(x + colW - k.w, ky);
          const toY = y0 + rowAt[i];
          s += W_(x + colW - (k.pad || 0), toY, x + bx, toY, `${rid}:${path ? `${path}.` : ''}${i}`);
          const p = fupGetIn(box, i, pins[i]);
          if (p?.box && fupHasOut(st, p.box)) s += after(x + colW - (k.pad || 0), x + bx, toY, `${rid}:${path ? `${path}.` : ''}${i}`);
          if (p?.neg) s += `<circle cx="${r3(x + bx - 0.08)}" cy="${r3(toY)}" r="0.08" fill="#fff" stroke="#334155" stroke-width="0.03"/>`;
        });
        const by = y0 + boxTop;
        s += `<g${edit ? ` data-box="${esc(rid)}:${path}" style="cursor:pointer"` : ''}>${R(x + bx, by, bw, bh, { fill: '#f8fafc' })}${T(x + bx + bw / 2, by + 0.36, symbol, { size: 0.3, anchor: 'middle', bold: true })}`;
        if (named) pins.forEach((p, i) => { s += T(x + bx + 0.08, by + pinY(i) + 0.09, p, { size: 0.26, fill: '#475569' }); });
        if (top) s += T(x + bx + bw / 2, by - 0.12, String((d.inst || box.op === 'CALL' ? box.inst : box.mem) ?? '').trim() || (box.op === 'CALL' && plcBlockByName(st, box.block)?.type === 'FC' ? '' : '??'), { size: 0.28, anchor: 'middle', fill: String((d.inst || box.op === 'CALL' ? box.inst : box.mem) ?? '').trim() || (box.op === 'CALL' && plcBlockByName(st, box.block)?.type === 'FC') ? '#1e293b' : '#dc2626', mono: true });
        s += '</g>';
        if (d.n && edit) s += `<g data-add-in="${esc(rid)}:${path}" style="cursor:pointer">${T(x + bx + 0.12, by + bh - 0.12, '+', { size: 0.36, fill: '#2563eb', bold: true })}</g>`;
        let row = 0;
        if (hasOut) {
          if (named) s += T(x + bx + bw - 0.08, by + pinY(0) + 0.09, d.out || 'Q', { size: 0.26, anchor: 'end', fill: '#475569' });
          s += VO_(x + bx + bw - 0.08, by + pinY(0) + (named ? 0.33 : 0.28), `${rid}:${path}`);
          row = 1;
        }
        outs.forEach((o, i) => {
          const oy2 = by + pinY(row + i);
          s += T(x + bx + bw - 0.08, oy2 + 0.09, o, { size: 0.26, anchor: 'end', fill: '#475569' });
          const tgt = String(box.outs?.[o] ?? '').trim();
          const k2 = `${rid}:${path ? `${path}.` : ''}${o}`;
          s += VO_(x + bx + bw - 0.08, oy2 + 0.33, k2);
          if (tgt) s += W_(x + bx + bw, oy2, x + bx + bw + 0.3, oy2, k2) + T(x + bx + bw + 0.36, oy2 + 0.1, tgt, { mono: true });
        });
        return s;
      },
    };
  }

  const parts = [];
  let y = 0.3;
  let W = 4;
  for (const r of net?.rungs || []) {
    const src = lay(r.src, r.id, '');
    const hasOut = !r.src?.box || fupHasOut(st, r.src.box);
    const coils = hasOut ? (r.coils || []) : [];
    const cw = coils.map((c) => Math.max(1.1, textW(String(c.var ?? '').trim() || '??') + 0.2));
    const topPad = coils.length ? Math.max(0, 0.55 - src.oy) : 0;
    let s = src.draw(0.2, y + topPad);
    const lineY = y + topPad + src.oy;
    let x = 0.2 + src.w - (src.pad || 0);
    if (r.src?.neg && r.src.box) s += `<circle cx="${r3(x + 0.08)}" cy="${r3(lineY)}" r="0.08" fill="#fff" stroke="#334155" stroke-width="0.03"/>`;
    coils.forEach((c, k) => {
      const w = cw[k];
      s += W_(x, lineY, x + 0.35, lineY, `${r.id}:`);
      if (r.src?.box) s += after(x, x + 0.35, lineY, `${r.id}:`);
      const cx = x + 0.35;
      const t = String(c.var ?? '').trim();
      s += `<g${edit ? ` data-coil="${esc(r.id)}:${k}" style="cursor:pointer"` : ''}>${R(cx, lineY - 0.3, w, 0.6, { fill: '#f8fafc' })}${T(cx + w / 2, lineY + 0.11, c.op === 'S' ? 'S' : c.op === 'R' ? 'R' : '=', { size: 0.32, anchor: 'middle', bold: true })}${T(cx + w / 2, lineY - 0.4, t || '??', { anchor: 'middle', mono: true, fill: t ? '#1e293b' : '#dc2626' })}</g>`;
      x = cx + w;
    });
    if (edit && hasOut) {
      s += `<g data-add-coil="${esc(r.id)}" style="cursor:pointer">${L(x, lineY, x + 0.3, lineY, '#93c5fd')}${T(x + 0.36, lineY + 0.12, '+', { size: 0.36, fill: '#2563eb', bold: true })}</g>`;
      x += 0.7;
    }
    W = Math.max(W, x + 0.3, 0.2 + (src.full || src.w) + 0.3);
    const h = Math.max(src.h + topPad, coils.length ? 0.95 : 0);
    parts.push(`<g data-rung="${esc(r.id)}">${s}</g>`);
    y += h + 0.45;
  }
  if (!parts.length) parts.push(T(0.2, 0.6, 'leer – „+ Zuweisung“', { fill: '#64748b' }));
  const H = Math.max(1, y);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r3(W)}cm" height="${r3(H)}cm" viewBox="0 0 ${r3(W)} ${r3(H)}">${parts.join('')}</svg>`;
}

/** Übersicht (Druck): Aufrufstruktur als Kästen. */
export function plcOverviewSvg(st) {
  const tree = plcCallTree(st);
  const rows = [];
  const walk = (n, depth) => {
    rows.push({ depth, text: `${n.inst ? `${n.inst} ` : ''}${n.kind === 'STD' ? `[${n.label}]` : (() => { const b = plcBlockByName(st, n.label); return b ? plcBlockLabel(b) : n.label; })()}` });
    for (const c of n.children) walk(c, depth + 1);
  };
  tree.roots.forEach((n) => walk(n, 0));
  for (const b of plcBlocks(st).filter((x) => x.type === 'DB')) rows.push({ depth: 0, text: `${plcBlockLabel(b)}${b.of ? ` – Instanz von ${b.of}` : b.hmi ? ' – HMI' : ''}` });
  const W = Math.max(8, ...rows.map((r) => r.depth * 0.7 + textW(r.text) + 0.8));
  const H = rows.length * 0.6 + 0.9;
  let s = T(0.2, 0.45, 'Bausteinstruktur', { bold: true, size: 0.36 });
  rows.forEach((r, i) => {
    const y = 0.95 + i * 0.6;
    if (r.depth) s += L(0.35 + (r.depth - 1) * 0.7, y - 0.4, 0.35 + (r.depth - 1) * 0.7, y - 0.05, '#94a3b8') + L(0.35 + (r.depth - 1) * 0.7, y - 0.05, 0.2 + r.depth * 0.7, y - 0.05, '#94a3b8');
    s += R(0.2 + r.depth * 0.7, y - 0.32, textW(r.text) + 0.3, 0.5, { fill: '#f1f5f9', stroke: '#94a3b8', sw: 0.02 }) + T(0.35 + r.depth * 0.7, y + 0.03, r.text, { size: 0.3 });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r3(W)}cm" height="${r3(H)}cm" viewBox="0 0 ${r3(W)} ${r3(H)}">${s}</svg>`;
}

// ==================== HMI-Bild ====================
//
// st.hmi = { w, h, locked?, pages?: [{ id, name }], items: [{ id, type, page?, x, y, w, h, var, label, color, unit, digits,
// min, max, latch?, nc?, lamp? }] } – pages: Seiten (Reiter, z. B. Main | MAN); ohne page gehört ein Element zur ersten.
// Taster: latch = rastend, nc = Öffner, lamp = Variable der Leuchte im Taster. Dasselbe Bild im SPS-Labor (hmi-core.js) – wie die
// Anlage aufgebaut; jedes Element hängt an einer Variable des HMI-Datenbausteins (Schnittstelle SPS–HMI,
// im Programm "HMI".Name). Taster und Schalter schreiben (HMI → SPS), Eingabefelder setzen eine Zahl,
// Lampen, Anzeigen und Balken lesen (SPS → HMI).

export const HMI_TYPES = {
  button: { label: '🔘 Taster', w: 3, h: 1.2, bool: true, write: true, what: 'Taster: gedrückt = TRUE' },
  switch: { label: '⏻ Schalter', w: 1.8, h: 1, bool: true, write: true, what: 'Schalter: antippen = ein/aus' },
  lamp: { label: '💡 Lampe', w: 1, h: 1, bool: true, what: 'Anzeige-Lampe (BOOL)' },
  display: { label: '🔢 Anzeige', w: 3.4, h: 1, what: 'Ausgabefeld für eine Zahl' },
  input: { label: '⌨ Eingabe', w: 3, h: 1, write: true, what: 'Eingabefeld: Zahl an die SPS' },
  bar: { label: '▮ Balken', w: 1, h: 4, what: 'Balkenanzeige (Füllstand) zwischen min und max' },
  text: { label: 'T Text', w: 4, h: 0.8, none: true, what: 'Beschriftung' },
  frame: { label: '▭ Rahmen', w: 8, h: 5, none: true, what: 'Rahmen bzw. Fläche zum Gliedern' },
};
const HMI_COLORS = { green: '#22c55e', red: '#ef4444', yellow: '#facc15', blue: '#3b82f6', white: '#f8fafc' };

/** HMI-Bild für die Variablen mit altem hmi-Feld (Stufe 1) bzw. leer. */
export function hmiFromDb(db) {
  const items = [];
  let y = 0.6;
  for (const v of plcVars(db, 'static')) {
    const type = { button: 'button', switch: 'switch', lamp: 'lamp', input: 'input', display: 'display' }[v.hmi];
    if (!type || !v.name) continue;
    const d = HMI_TYPES[type];
    items.push({ id: `h${items.length + 1}`, type, x: type === 'button' ? 0.6 : 3.6, y, w: d.w, h: d.h, var: String(v.name).trim(), label: v.comment || v.name, ...(type === 'lamp' ? { color: 'green' } : {}) });
    y += Math.max(d.h, 1) + (type === 'display' || type === 'input' ? 1 : 0.8);
  }
  return { w: 12, h: Math.max(8, Math.ceil(y + 0.5)), items };
}

/** Seiten des HMI (mindestens eine, ohne pages: eine ohne Namen). */
export function hmiPages(hmi) {
  return Array.isArray(hmi?.pages) && hmi.pages.length ? hmi.pages : [{ id: '', name: '' }];
}
/** Elemente einer Seite; Elemente ohne (gültige) Seite liegen auf der ersten. */
export function hmiPageItems(hmi, page) {
  const pages = hmiPages(hmi);
  const id = pages.some((p) => p.id === page) ? page : pages[0].id;
  return (hmi?.items || []).filter((it) => (pages.some((p) => p.id === it.page) ? it.page : pages[0].id) === id);
}

/** Alle Seiten in einem Bild (Druck): jede mit ihrem Reiter, untereinander (opts.landscape) bzw. nebeneinander. */
export function hmiPrintSvg(hmi, opts = {}) {
  const pages = hmiPages(hmi);
  if (pages.length < 2) return hmiSvg(hmi, opts);
  const W = Number(hmi.w) || 12;
  const H = (Number(hmi.h) || 8) + 0.8;
  const GAP = 0.5;
  const parts = pages.map((p, i) => {
    const inner = hmiSvg(hmi, { ...opts, page: p.id }).replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    const [x, y] = opts.landscape ? [0, i * (H + GAP)] : [i * (W + GAP), 0];
    return `<g transform="translate(${r3(x)} ${r3(y)})"><rect x="0" y="0" width="${r3(textW(p.name, 0.42) + 0.8)}" height="0.8" fill="#cbd5e1"/>${T(0.3, 0.55, p.name, { size: 0.42, bold: true })}<g transform="translate(0 0.8)">${inner}</g></g>`;
  });
  const n = pages.length;
  const [w, h] = opts.landscape ? [W, n * H + (n - 1) * GAP] : [n * W + (n - 1) * GAP, H];
  return `<svg xmlns="http://www.w3.org/2000/svg" class="hmi-svg" width="${r3(w)}cm" height="${r3(h)}cm" viewBox="0 0 ${r3(w)} ${r3(h)}">${parts.join('')}</svg>`;
}

/** Bild einer Seite des HMI (opts.page, ohne: die erste). opts: { vals: Variable → Wert, types: Variable → Typ, edit, sel, pressed: Variable → bool, running }. */
export function hmiSvg(hmi, opts = {}) {
  const W = Number(hmi?.w) || 12;
  const H = Number(hmi?.h) || 8;
  const vals = opts.vals || {};
  const types = opts.types || {};
  const has = (n) => opts.running && n in vals;
  let s = `<rect x="0" y="0" width="${W}" height="${H}" fill="#cbd5e1"/>`;
  if (opts.edit) {
    for (let x = 1; x < W; x++) s += L(x, 0, x, H, '#b6c2d1', 0.01);
    for (let y = 1; y < H; y++) s += L(0, y, W, y, '#b6c2d1', 0.01);
  }
  const order = [...hmiPageItems(hmi, opts.page)].sort((a, b) => (a.type === 'frame' ? 0 : 1) - (b.type === 'frame' ? 0 : 1));
  for (const it of order) {
    const d = HMI_TYPES[it.type];
    if (!d) continue;
    const x = Number(it.x) || 0;
    const y = Number(it.y) || 0;
    const w = Number(it.w) || d.w;
    const h = Number(it.h) || d.h;
    const n = String(it.var ?? '').trim();
    const v = vals[n];
    const label = String(it.label ?? '').trim();
    let g = '';
    const lbl = (tx, ty, anchor = 'start') => (label ? T(tx, ty, label, { size: 0.36, anchor }) : '');
    switch (it.type) {
      case 'button': {
        const on = !!opts.pressed?.[n];
        const lit = has(String(it.lamp ?? '').trim()) && !!vals[String(it.lamp).trim()];
        g = `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="0.15" fill="${on ? '#fde68a' : lit ? '#86efac' : '#f1f5f9'}" stroke="${on ? '#d97706' : '#475569'}" stroke-width="0.05"/>${T(x + w / 2, y + h / 2 + 0.13, label || n || '??', { size: 0.38, anchor: 'middle', bold: true })}`;
        break;
      }
      case 'switch': {
        const on = !!opts.pressed?.[n];
        g = `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="${r3(h / 2)}" fill="${on ? '#22c55e' : '#94a3b8'}" stroke="#475569" stroke-width="0.04"/><circle cx="${r3(on ? x + w - h / 2 : x + h / 2)}" cy="${r3(y + h / 2)}" r="${r3(h / 2 - 0.1)}" fill="#fff"/>${lbl(x + w + 0.2, y + h / 2 + 0.13)}`;
        break;
      }
      case 'lamp': {
        const r = Math.min(w, h) / 2;
        const on = has(n) && !!v;
        g = `<circle cx="${r3(x + r)}" cy="${r3(y + r)}" r="${r3(r)}" fill="${on ? HMI_COLORS[it.color] || HMI_COLORS.green : '#e2e8f0'}" stroke="#334155" stroke-width="0.05"/>${lbl(x + 2 * r + 0.2, y + r + 0.13)}`;
        break;
      }
      case 'display': case 'input': {
        const t = types[n] || 'INT';
        const shown = has(n) ? (typeof v === 'string' ? v : it.digits !== undefined && t === 'REAL' ? Number(v).toFixed(Number(it.digits) || 0) : plcShow(t, v)) : (opts.inputs?.[n] !== undefined ? String(opts.inputs[n]) : '–');
        const unit = String(it.unit ?? '').trim();
        const box = it.type === 'display' ? `fill="#0f172a" stroke="#334155"` : `fill="#fff" stroke="#2563eb"`;
        g = `${lbl(x, y - 0.12)}<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="0.08" ${box} stroke-width="0.05"/>${T(x + w - 0.15, y + h / 2 + 0.14, `${shown}${unit ? ` ${unit}` : ''}`, { size: 0.4, anchor: 'end', mono: true, fill: it.type === 'display' ? '#4ade80' : '#0f172a' })}`;
        break;
      }
      case 'bar': {
        const lo = Number(it.min) || 0;
        const hi = Number(it.max ?? 100) || 100;
        const f = has(n) ? Math.max(0, Math.min(1, (Number(v) - lo) / ((hi - lo) || 1))) : 0;
        g = `${lbl(x, y - 0.12)}<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="#fff" stroke="#334155" stroke-width="0.05"/><rect x="${r3(x + 0.05)}" y="${r3(y + h - 0.05 - (h - 0.1) * f)}" width="${r3(w - 0.1)}" height="${r3((h - 0.1) * f)}" fill="${HMI_COLORS[it.color] || HMI_COLORS.blue}"/>`;
        if (has(n)) g += T(x + w + 0.15, y + h - 0.1, plcShow(types[n] || 'INT', v), { size: 0.3, mono: true });
        break;
      }
      case 'text':
        g = T(x, y + h * 0.7, label || 'Text', { size: Math.max(0.25, Math.min(1.2, h * 0.6)), bold: !!it.bold });
        break;
      case 'frame':
        g = `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="0.15" fill="${it.color === 'white' ? '#f8fafc' : '#e2e8f0'}" stroke="#64748b" stroke-width="0.04"/>${label ? T(x + 0.2, y + 0.45, label, { size: 0.34, bold: true, fill: '#475569' }) : ''}`;
        break;
      default: break;
    }
    const selected = opts.sel === it.id;
    const pad = it.type === 'display' || it.type === 'input' || it.type === 'bar' ? 0.5 : 0;
    const hitW = it.type === 'lamp' || it.type === 'switch' ? w + 0.3 + textW(label, 0.36) : w;
    g += `<rect x="${r3(x - 0.1)}" y="${r3(y - 0.1 - pad)}" width="${r3(hitW + 0.2)}" height="${r3(h + 0.2 + pad)}" fill="none" pointer-events="all" stroke="${selected ? '#2563eb' : 'none'}" stroke-width="0.05" stroke-dasharray="0.15 0.1"/>`;
    s += `<g data-hid="${esc(it.id)}" data-htype="${esc(it.type)}"${n ? ` data-hvar="${esc(n)}"` : ''}>${g}</g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" class="hmi-svg${opts.edit ? ' hmi-edit' : ''}" width="${r3(W)}cm" height="${r3(H)}cm" viewBox="0 0 ${r3(W)} ${r3(H)}">${s}</svg>`;
}
