// ==================== SPS-Labor → TIA Portal (Export) ====================
//
// Die Ablaufkette des SPS-Labors als externe SCL-Quelle für TIA Portal (S7-1500/S7-1200, Format wie
// „Quelle aus Bausteinen generieren“ in TIA V20) und die Zuordnungstabelle als PLC-Variablentabelle (.xlsx
// wie „Exportieren“ in TIA). In TIA: Externe Quellen → Datei hinzufügen → „Bausteine aus Quelle generieren“;
// PLC-Variablen → Importieren.
//
// Die Kette wird wie in GRAPH als Schrittmerker übersetzt (ein Bool je Schritt, also auch Parallelzweige),
// in derselben Reihenfolge wie die Simulation (lab-core.js, cycleOne): zuerst alle Transitionen mit dem Stand
// vom Anfang des Zyklus (Alternativen: linker Zweig hat Vorrang), dann weiterschalten, dann die Aktionen
// nach Bestimmungszeichen, zuletzt die Variablen schreiben. Mehrere Ketten: ein FB, Schrittmerker mit
// Kettennamen davor.
//
// Ohne DOM (Tests in Node): sclLines() liefert die Teile auch für den SCL-Interpreter von SPS-Labor Pro.

import { spsChains, spsGraph, spsParse, spsTime, SPS_TIMED } from './lab-core.js';
import { zipSync, strToU8 } from '../vendor/fflate/fflate.js';

const NL = '\r\n';
const KEYWORDS = new Set(['AND', 'OR', 'XOR', 'NOT', 'MOD', 'IF', 'THEN', 'ELSE', 'ELSIF', 'END_IF', 'CASE', 'OF', 'FOR', 'TO', 'BY', 'DO', 'WHILE', 'REPEAT', 'UNTIL', 'RETURN', 'EXIT', 'CONTINUE', 'TRUE', 'FALSE', 'VAR', 'BEGIN', 'END', 'AT', 'ON', 'TIME', 'BOOL', 'INT']);
const plainId = (s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !KEYWORDS.has(s.toUpperCase()) && !/__/.test(s);
/** Lokaler Name (Static/Temp) im FB: #S_1 bzw. #"S 1". */
const loc = (s) => (plainId(s) ? `#${s}` : `#"${s}"`);
const declName = (s) => (plainId(s) ? s : `"${s}"`);
/** Name aus Text: nur Buchstaben, Ziffern, _ (für Schrittmerker und Hilfsvariablen). */
const ident = (s) => String(s ?? '').trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/^(\d)/, '_$1') || 'x';
const timeLit = (ms) => `T#${Math.max(0, Math.round(ms))}MS`;
const cleanComment = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/\*\)/g, '* )').trim();
const MAX_TIME = 'T#24D';

const isWordAddr = (addr) => /^%?\s*[IQM]\s*[WD]\s*\d+/i.test(String(addr ?? '').trim());
const normAddr = (addr) => {
  const a = String(addr ?? '').trim().replace(/\s+/g, '').toUpperCase().replace(/^%/, '');
  if (!a) return '';
  // Deutsche Schreibweise E/A → I/Q (TIA mit englischer Mnemonik, wie im Export)
  const m = /^([EAIQM])([BWD]?)(\d+(?:\.\d)?)$/.exec(a);
  if (!m) return null;
  return `%${{ E: 'I', A: 'Q' }[m[1]] || m[1]}${m[2]}${m[3]}`;
};

/**
 * Wie eine Zeile der Zuordnungstabelle in TIA heißt:
 *   tag   – PLC-Variable (Eingang/Ausgang/Merker mit Adresse) → "Name" (mit Präfix)
 *   db    – Variable in einem Datenbaustein (Name mit Punkt, z. B. dbVar.xAppEn) → "dbVar".xAppEn
 *   local – ohne Adresse (Merker, Zeitglied) → Static im FB
 */
function ioPlan(io, prefix, problems) {
  const out = new Map();
  for (const x of io || []) {
    const name = String(x?.name ?? '').trim();
    if (!name || out.has(name)) continue;
    const addr = normAddr(x.addr);
    const type = isWordAddr(x.addr) ? 'Int' : 'Bool';
    if (name.includes('.') && x.kind !== 'in' && x.kind !== 'out') {
      const [db, ...rest] = name.split('.');
      out.set(name, { x, name, kind: 'db', ref: `"${db}".${rest.map((r) => declName(r)).join('.')}`, type });
    } else if (addr && x.kind !== 'tim') {
      out.set(name, { x, name, kind: 'tag', tag: `${prefix}${name}`, ref: `"${prefix}${name}"`, addr, type });
    } else {
      // Ohne Adresse: Eingang/Ausgang als Parameter des FB (beim Aufruf verschalten), Merker/Zeitglied als Static
      const sec = x.kind === 'in' || (x.kind === 'mem' && x.hmi) ? 'input' : x.kind === 'out' ? 'output' : 'static';
      if (addr === null) problems.push(`Adresse „${x.addr}“ von ${name} verstehe ich nicht – ${sec === 'static' ? 'als Variable im FB' : `als ${sec === 'input' ? 'Eingang' : 'Ausgang'} des FB`} angelegt.`);
      else if (sec !== 'static' && x.kind !== 'mem') problems.push(`${name} hat keine Adresse – ${sec === 'input' ? 'Eingang' : 'Ausgang'} des FB, beim Aufruf in „LM_Main“ verschalten.`);
      out.set(name, { x, name, kind: 'local', sec, ref: loc(ident(name)), decl: ident(name), type });
    }
  }
  return out;
}

/**
 * Die Ablaufkette(n) als SCL: { statics: [{ name, type, init, comment, ton }], temps: [name], code: [Zeile],
 * tags: [{ name, addr, type, comment }], problems: [Text] }. `prefix`: vor den PLC-Variablen.
 */
export function sclLines(st, { prefix = '' } = {}) {
  const problems = [];
  const plan = ioPlan(st?.io, prefix, problems);
  const chains = spsChains(st);
  const multi = chains.length > 1;
  const statics = [];
  const temps = [];
  const used = new Set();
  const uniq = (base) => { let n = base; let i = 2; while (used.has(n.toUpperCase())) n = `${base}_${i++}`; used.add(n.toUpperCase()); return n; };
  for (const p of plan.values()) if (p.kind === 'local') used.add(p.decl.toUpperCase());
  const addStatic = (name, type, init, comment, sec = 'static') => { statics.push({ name, type, init, comment, sec }); return name; };
  const addTemp = (name) => { temps.push(name); return name; };

  // Ketten vorbereiten: Graph, Schrittmerker, Schrittzeiten (nur wo gebraucht)
  const cs = chains.map((c, ci) => {
    const sub = { ...st, steps: c.steps, back: c.back, init: c.init, chains: undefined };
    const g = spsGraph(sub);
    for (const pr of g.problems) problems.push(multi ? `${c.name}: ${pr}` : pr);
    const pre = multi ? `${ident(c.name)}_` : '';
    const init = g.flat.filter((s) => s.initial);
    const initIds = new Set((init.length ? init : g.flat.slice(0, 1)).map((s) => s.id));
    const steps = new Map(g.flat.map((s) => [s.id, { s, x: uniq(`${pre}${ident(s.name)}`), initial: initIds.has(s.id), ton: null, e: null }]));
    const byName = new Map(g.flat.map((s) => [String(s.name ?? '').trim(), steps.get(s.id)]));
    return { c, ci, sub, g, steps, byName, pre };
  });
  const chainByName = new Map(cs.map((k) => [String(k.c.name ?? '').trim(), k]));
  const stepTon = (info) => (info.ton ||= uniq(`ton${info.x}`));
  const stepEntered = (info) => (info.e ||= uniq(`e${info.x}`));

  // Bedingung → SCL (Typen: B Bool, T Zeit, N Zahl)
  function expr(src, k, where) {
    let tree;
    try { tree = spsParse(src); } catch (e) { problems.push(`${where}: ${e.message}`); return 'FALSE'; }
    const ref = (name) => {
      const dot = name.lastIndexOf('.');
      if (dot > 0) {
        const info = k.byName.get(name.slice(0, dot));
        const what = name.slice(dot + 1).toUpperCase();
        if (info && what === 'X') return { s: loc(info.x), t: 'B' };
        if (info && what === 'T') return { s: `${loc(stepTon(info))}.ET`, t: 'T' };
      }
      if (k.byName.has(name)) return { s: loc(k.byName.get(name).x), t: 'B' };
      if (/\.Q$/i.test(name) && plan.has(name.slice(0, -2))) { const p = plan.get(name.slice(0, -2)); return { s: p.ref, t: 'B' }; }
      if (plan.has(name)) { const p = plan.get(name); return { s: p.ref, t: p.type === 'Int' ? 'N' : 'B' }; }
      // Schritt einer anderen Kette: Transport.S_1.X / .T / Transport.S_1
      const parts = name.split('.');
      for (const [chainName, other] of chainByName) {
        if (!name.startsWith(`${chainName}.`)) continue;
        const rest = name.slice(chainName.length + 1);
        const d = rest.lastIndexOf('.');
        const what = d > 0 ? rest.slice(d + 1).toUpperCase() : 'X';
        const info = other.byName.get(d > 0 && ['X', 'T'].includes(what) ? rest.slice(0, d) : rest);
        if (info) return what === 'T' ? { s: `${loc(stepTon(info))}.ET`, t: 'T' } : { s: loc(info.x), t: 'B' };
      }
      problems.push(`${where}: „${name}“ steht nicht in der Zuordnungstabelle`);
      return { s: 'FALSE', t: 'B', bad: parts };
    };
    const typeOf = (n) => ('num' in n ? 'num' : 'id' in n ? ref(n.id).t : ['=', '<>', '<', '<=', '>', '>='].includes(n.op) ? 'B' : 'B');
    const go = (n, want) => {
      if ('num' in n) {
        if (want === 'T') return timeLit(n.num);
        if (want === 'B') return n.num ? 'TRUE' : 'FALSE';
        return String(n.num);
      }
      if ('id' in n) return ref(n.id).s;
      if (n.op === 'NOT') return `NOT ${go(n.a, 'B')}`;
      if (['AND', 'OR', 'XOR'].includes(n.op)) {
        // Gleiche Verknüpfung hintereinander ohne Klammern: a AND b AND c
        const side = (m) => { const t = go(m, 'B'); return m.op === n.op && t.startsWith('(') && t.endsWith(')') && balanced(t.slice(1, -1)) ? t.slice(1, -1) : t; };
        return `(${side(n.a)} ${n.op} ${side(n.b)})`;
      }
      const ta = typeOf(n.a);
      const tb = typeOf(n.b);
      const side = ta !== 'num' ? ta : tb !== 'num' ? tb : 'N';
      return `(${go(n.a, ta === 'num' ? side : ta)} ${n.op} ${go(n.b, tb === 'num' ? side : tb)})`;
    };
    const s = go(tree, 'B');
    return s.startsWith('(') && s.endsWith(')') && balanced(s.slice(1, -1)) ? s.slice(1, -1) : s;
  }

  const code = [];
  const C = (line = '') => code.push(line);
  const run = addStatic(uniq('xRun'), 'Bool', 'false', 'Erster Zyklus ist durch');
  const first = addTemp(uniq('xFirst'));
  C('//-----------------------------------------------------------------------------------------');
  C('// Ablaufkette aus dem SPS-Labor (LearningModules) – Schrittmerker wie in GRAPH');
  C('//-----------------------------------------------------------------------------------------');
  C(`${loc(first)} := NOT ${loc(run)};`);
  C(`${loc(run)} := TRUE;`);
  const tonAt = code.length; // hier kommen die Schrittzeiten hin (erst am Ende bekannt)
  const head = (k) => (multi ? ` – Kette ${k.c.name}` : '');

  // 1. Je Kette (nacheinander wie in der Simulation und wie nacheinander aufgerufene FBs: eine spätere
  //    Kette sieht den neuen Schritt einer früheren): Transitionen mit dem Stand vor dieser Kette, dann weiterschalten.
  const restartAt = []; // je Kette: Stelle für den Neustart ihrer Schrittzeiten
  for (const k of cs) {
    const { g, steps } = k;
    const all = [...steps.values()];
    const initRef = String(k.sub.init ?? '').trim();
    k.initExpr = initRef ? expr(initRef, k, `INIT ${initRef}`) : '';
    k.initRef = initRef;
    k.tnames = [];
    C('');
    C(`// ---- Transitionen${head(k)} ----`);
    g.trans.forEach((t, i) => {
      const name = addTemp(uniq(`${k.pre}T${i + 1}`));
      k.tnames.push(name);
      const from = t.from.map((id) => loc(steps.get(id).x));
      const cond = String(t.cond ?? '').trim() ? expr(t.cond, k, t.where) : 'TRUE';
      // Ein Schritt gibt nur einmal ab: eine frühere Transition mit gemeinsamem Vorgänger hat Vorrang
      const before = g.trans.slice(0, i).map((o, j) => (o.from.some((id) => t.from.includes(id)) ? loc(k.tnames[j]) : null)).filter(Boolean);
      const parts = [...from, cond === 'TRUE' ? null : `(${cond})`, ...before.map((x) => `NOT ${x}`), `NOT ${loc(first)}`, k.initExpr ? `NOT (${k.initExpr})` : null].filter(Boolean);
      C(`${loc(name)} := ${parts.join(' AND ')};   // ${cleanComment(t.where)}`);
    });
    C(`// ---- Weiterschalten${head(k)} ----`);
    for (const info of all) { addTemp(stepEntered(info)); C(`${loc(info.e)} := ${info.initial ? loc(first) : 'FALSE'};`); }
    g.trans.forEach((t, i) => C(`IF ${loc(k.tnames[i])} THEN ${t.from.map((id) => `${loc(steps.get(id).x)} := FALSE;`).join(' ')} END_IF;`));
    g.trans.forEach((t, i) => C(`IF ${loc(k.tnames[i])} THEN ${t.to.map((id) => `${loc(steps.get(id).x)} := TRUE; ${loc(steps.get(id).e)} := TRUE;`).join(' ')} END_IF;`));
    if (k.initExpr) {
      C(`// INIT: ${cleanComment(k.initRef)} = 1 → Initialschritt (gespeicherte Aktionen bleiben)`);
      C(`IF ${k.initExpr} THEN`);
      for (const info of all) C(`\t${loc(info.x)} := ${info.initial ? 'TRUE' : 'FALSE'};`);
      C('END_IF;');
    }
    restartAt.push([k, code.length]);
  }

  // 3. Aktionen sammeln (Variablen gelten wie in der Simulation für alle Ketten gemeinsam)
  const on = new Map();      // Variable → [Term]
  const stored = new Set();  // Variablen mit S/DS/SD
  const resets = new Set();  // Variablen mit R/DR
  const timed = [];          // SD/SL: { kind, run, ton, v, T, k }
  const actCode = [];
  for (const k of cs) {
    for (const info of k.steps.values()) {
      const X = loc(info.x);
      for (const a of info.s.actions || []) {
        const v = String(a.var ?? '').trim();
        if (!v) continue;
        const where = `${info.s.name}, ${a.q} ${v}`;
        const p = plan.get(v) || plan.get(v.replace(/\.Q$/i, ''));
        if (!p) { problems.push(`${where}: „${v}“ steht nicht in der Zuordnungstabelle`); continue; }
        const vn = p.name;
        const condSrc = String(a.cond ?? '').trim();
        const cond = condSrc ? `(${expr(condSrc, k, `${info.s.name}, Bedingung zu ${v}`)})` : '';
        const T = SPS_TIMED.includes(a.q) ? spsTime(a.time) : 0;
        if (SPS_TIMED.includes(a.q) && !Number.isFinite(T)) { problems.push(`${info.s.name}: Zeit fehlt bei ${a.q} ${v} (z. B. T#2s)`); continue; }
        const and = (...xs) => xs.filter(Boolean).join(' AND ');
        const term = (t) => { if (!on.has(vn)) on.set(vn, []); on.get(vn).push(t); };
        const et = () => `${loc(stepTon(info))}.ET`;
        const stv = loc(`st_${ident(vn)}`);
        switch (a.q) {
          case 'N': term(and(X, cond)); break;
          case 'L': term(and(X, `${et()} < ${timeLit(T)}`, cond)); break;
          case 'D': term(and(X, `${et()} >= ${timeLit(T)}`, cond)); break;
          case 'P': term(and(X, loc(info.e), cond)); break;
          case 'S': stored.add(vn); actCode.push(`IF ${and(X, cond)} THEN ${stv} := TRUE; END_IF;   // ${info.s.name}: S ${vn}`); break;
          case 'DS': stored.add(vn); actCode.push(`IF ${and(X, `${et()} >= ${timeLit(T)}`, cond)} THEN ${stv} := TRUE; END_IF;   // ${info.s.name}: DS ${vn}`); break;
          case 'R': resets.add(vn); stored.add(vn); actCode.push(`IF ${and(X, cond)} THEN ${loc(`rs_${ident(vn)}`)} := TRUE; ${stv} := FALSE; END_IF;   // ${info.s.name}: R ${vn}`); break;
          case 'DR': resets.add(vn); stored.add(vn); actCode.push(`IF ${and(X, `${et()} >= ${timeLit(T)}`, cond)} THEN ${loc(`rs_${ident(vn)}`)} := TRUE; ${stv} := FALSE; END_IF;   // ${info.s.name}: DR ${vn}`); break;
          case 'SD': case 'SL': {
            if (a.q === 'SD') stored.add(vn);
            const tr = { kind: a.q, run: uniq(`x${a.q}_${info.x}_${ident(vn)}`), ton: uniq(`ton${a.q}_${info.x}_${ident(vn)}`), v: vn, T, k };
            timed.push(tr);
            actCode.push(`IF ${and(loc(info.e), cond)} THEN ${loc(tr.run)} := TRUE; ${loc(tr.ton)}(IN := FALSE, PT := ${timeLit(T)}); END_IF;   // ${info.s.name}: ${a.q} ${vn}`);
            break;
          }
          default: problems.push(`${where}: Bestimmungszeichen ${a.q} gibt es in TIA so nicht`);
        }
      }
    }
  }

  // Schrittmerker und Schrittzeiten deklarieren (nach dem Sammeln: erst jetzt ist klar, welche Zeiten gebraucht werden)
  for (const k of cs) for (const info of k.steps.values()) {
    addStatic(info.x, 'Bool', info.initial ? 'true' : 'false', `Schritt ${info.s.name}${info.initial ? ' (Initialschritt)' : ''}${multi ? ` – ${k.c.name}` : ''}`);
  }
  const tonSteps = cs.flatMap((k) => [...k.steps.values()].filter((i) => i.ton));
  for (const info of tonSteps) statics.push({ name: info.ton, type: 'TON', comment: `Schrittzeit ${info.s.name}`, sec: 'static' });
  for (const v of stored) addStatic(`st_${ident(v)}`, 'Bool', 'false', `${v} gespeichert (S)`);
  for (const v of resets) addTemp(`rs_${ident(v)}`);
  for (const tr of timed) { addStatic(tr.run, 'Bool', 'false', `${tr.kind} ${tr.v} läuft`); statics.push({ name: tr.ton, type: 'TON', comment: `${tr.kind} ${tr.v}`, sec: 'static' }); }
  // Variablen im FB (Merker/Zeitglieder ohne Adresse)
  for (const p of plan.values()) if (p.kind === 'local') addStatic(p.decl, p.type, p.type === 'Int' ? '0' : 'false', cleanComment(p.x.desc || p.name), p.sec);

  // Schrittzeiten: vor den Transitionen weiterlaufen lassen (S_2.T mit der Zeit dieses Zyklus, wie die
  // Simulation), nach dem Weiterschalten für neu eingetretene Schritte (und bei INIT) bei 0 neu beginnen.
  if (tonSteps.length) {
    const upd = ['', '// ---- Schrittzeiten (laufen, solange der Schritt aktiv ist) ----'];
    for (const info of tonSteps) upd.push(`${loc(info.ton)}(IN := ${loc(info.x)}, PT := ${MAX_TIME});`);
    code.splice(tonAt, 0, ...upd);
    for (const [k, at] of [...restartAt].reverse()) {
      const lines = [];
      for (const info of k.steps.values()) {
        if (!info.ton) continue;
        const restart = k.initExpr && info.initial ? `${loc(info.e)} OR (${k.initExpr})` : loc(info.e);
        lines.push(`IF ${restart} THEN ${loc(info.ton)}(IN := FALSE, PT := ${MAX_TIME}); ${loc(info.ton)}(IN := ${loc(info.x)}, PT := ${MAX_TIME}); END_IF;   // Schrittzeit neu`);
      }
      code.splice(at + (at >= tonAt ? upd.length : 0), 0, ...lines);
    }
  }
  C('');
  C('// ---- Aktionen (Bestimmungszeichen) ----');
  for (const v of resets) C(`${loc(`rs_${ident(v)}`)} := FALSE;`);
  for (const l of actCode) C(l);
  if (timed.length) {
    C('');
    C('// ---- SD / SL ----');
    for (const tr of timed) {
      const st0 = loc(`st_${ident(tr.v)}`);
      if (resets.has(tr.v)) C(`IF ${loc(`rs_${ident(tr.v)}`)} THEN ${loc(tr.run)} := FALSE; END_IF;`);
      if (tr.k.initExpr) C(`IF ${tr.k.initExpr} THEN ${loc(tr.run)} := FALSE; END_IF;`);
      C(`${loc(tr.ton)}(IN := ${loc(tr.run)}, PT := ${timeLit(tr.T)});`);
      if (tr.kind === 'SD') C(`IF ${loc(tr.run)} AND ${loc(tr.ton)}.Q THEN ${st0} := TRUE; ${loc(tr.run)} := FALSE; END_IF;`);
      else {
        if (!on.has(tr.v)) on.set(tr.v, []);
        on.get(tr.v).push(`${loc(tr.run)} AND NOT ${loc(tr.ton)}.Q`);
        C(`IF ${loc(tr.ton)}.Q THEN ${loc(tr.run)} := FALSE; END_IF;`);
      }
    }
  }
  C('');
  C('// ---- Variablen schreiben ----');
  for (const p of plan.values()) {
    if (p.x.kind === 'in' || p.type !== 'Bool') continue;
    // Nur, was die Kette setzt (sonst überschriebe der FB Ausgänge, die das übrige Programm in TIA setzt)
    if (!on.has(p.name) && !stored.has(p.name) && !resets.has(p.name)) continue;
    const terms = [...(on.get(p.name) || []).map((t) => (t.includes(' ') ? `(${t})` : t)), ...(stored.has(p.name) ? [loc(`st_${ident(p.name)}`)] : [])];
    const rs = resets.has(p.name) ? loc(`rs_${ident(p.name)}`) : '';
    const any = terms.length ? terms.join(' OR ') : 'FALSE';
    if (p.x.hmi) {
      // HMI-Merker: das HMI setzt ihn, die Kette darf ihn zusätzlich setzen bzw. rücksetzen
      if (terms.length) C(`IF ${any} THEN ${p.ref} := TRUE; END_IF;`);
      if (rs) C(`IF ${rs} THEN ${p.ref} := FALSE; END_IF;`);
      continue;
    }
    C(`${p.ref} := ${rs ? `NOT ${rs} AND (${any})` : any};${p.x.desc ? `   // ${cleanComment(p.x.desc)}` : ''}`);
  }

  const tags = [...plan.values()].filter((p) => p.kind === 'tag').map((p) => ({ name: p.tag, addr: p.addr, type: p.type, comment: cleanComment(p.x.desc) }));
  return { statics, temps: [...new Set(temps)], code, tags, problems: [...new Set(problems)] };
}

function balanced(s) {
  let d = 0;
  for (const c of s) { if (c === '(') d++; else if (c === ')' && --d < 0) return false; }
  return d === 0;
}

/** Quelle mit FB, Instanz-DB und Programmzyklus-OB (Texte für TIA: UTF-8 mit BOM, CRLF). */
export function tiaScl(st, { prefix = '', fb = 'LM_Ablauf', db = 'LM_Ablauf_DB', ob = 'LM_Main', title = '', withOb = true } = {}) {
  const { statics, temps, code, tags, problems } = sclLines(st, { prefix });
  const params = statics.filter((x) => x.sec === 'input');
  const decl = (s) => {
    if (s.type === 'TON') return `      ${declName(s.name)} {InstructionName := 'TON_TIME'; LibVersion := '1.0'} : TON_TIME;   // ${cleanComment(s.comment)}`;
    return `      ${declName(s.name)} : ${s.type}${s.init != null ? ` := ${s.init}` : ''};${s.comment ? `   // ${cleanComment(s.comment)}` : ''}`;
  };
  const out = [
    `FUNCTION_BLOCK "${fb}"`,
    `{ S7_Optimized_Access := 'TRUE' }`,
    `AUTHOR : LM`,
    `VERSION : 0.1`,
    `//Ablaufkette aus dem SPS-Labor (LearningModules)${title ? `: ${cleanComment(title)}` : ''}`,
    ...[['input', 'VAR_INPUT'], ['output', 'VAR_OUTPUT'], ['static', 'VAR']].flatMap(([sec, kw]) => {
      const list = statics.filter((x) => (x.sec || 'static') === sec);
      return list.length ? [`   ${kw} `, ...list.map(decl), '   END_VAR', ''] : [];
    }),
    '',
    '   VAR_TEMP ',
    ...temps.map((t) => `      ${declName(t)} : Bool;`),
    '   END_VAR',
    '',
    '',
    'BEGIN',
    ...code.map((l) => `\t${l}`),
    'END_FUNCTION_BLOCK',
    '',
    `DATA_BLOCK "${db}"`,
    `{ S7_Optimized_Access := 'TRUE' }`,
    `VERSION : 0.1`,
    `NON_RETAIN`,
    `"${fb}"`,
    '',
    'BEGIN',
    '',
    'END_DATA_BLOCK',
    '',
  ];
  if (withOb) {
    out.push(
      `ORGANIZATION_BLOCK "${ob}"`,
      `TITLE = "Main Program Sweep (Cycle)"`,
      `{ S7_Optimized_Access := 'TRUE' }`,
      `VERSION : 0.1`,
      '',
      'BEGIN',
      `\t// Ablaufkette aus dem SPS-Labor aufrufen`,
      ...(params.length
        ? [`\t// Eingänge ohne Adresse hier verschalten (PLC-Variable, DB-Variable oder TRUE/FALSE)`, `\t"${db}"(${params.map((p) => `${declName(p.name)} := FALSE`).join(`,${NL}\t${' '.repeat(db.length + 3)}`)});`]
        : [`\t"${db}"();`]),
      'END_ORGANIZATION_BLOCK',
      '',
    );
  }
  return { text: `﻿${out.join(NL)}`, tags, problems };
}

// ---------- Variablentabelle (.xlsx wie der Export von TIA V20) ----------

const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const XML = '<?xml version="1.0" encoding="utf-8"?>';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Zeilen → .xlsx (Uint8Array) mit den drei Blättern von TIA: PLC Tags, Constants, TagTable Properties. */
export function tiaTagXlsx(tags, { table = 'LM_Variablen' } = {}) {
  const strings = [];
  const idx = new Map();
  const si = (s) => { s = String(s ?? ''); if (!idx.has(s)) { idx.set(s, strings.length); strings.push(s); } return idx.get(s); };
  const col = (i) => String.fromCharCode(65 + i);
  const sheet = (rows) => `${XML}<worksheet xmlns="${NS}"><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => `<c r="${col(ci)}${ri + 1}" t="s"><v>${si(v)}</v></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const tagRows = [
    ['Name', 'Path', 'Data Type', 'Logical Address', 'Comment', 'Hmi Visible', 'Hmi Accessible', 'Hmi Writeable', 'Typeobject ID', 'Version ID'],
    ...tags.map((t) => [t.name, table, t.type, t.addr, t.comment || '', 'True', 'True', 'True', '', '']),
  ];
  const s1 = sheet(tagRows);
  const s2 = sheet([['Name', 'Path', 'Data Type', 'Value', 'Comment']]);
  const s3 = sheet([['Path', 'BelongsToUnit', 'Accessibility'], [table, '', '']]);
  const sst = `${XML}<sst xmlns="${NS}" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t xml:space="preserve">${xmlEsc(s)}</t></si>`).join('')}</sst>`;
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" /><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" /><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml" /><Override PartName="/xl/worksheets/sheet.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" /><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" /><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" /><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml" /></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/xl/workbook.xml" Id="R1" /></Relationships>`,
    'xl/workbook.xml': `${XML}<workbook xmlns="${NS}" xmlns:r="${RNS}"><sheets><sheet name="PLC Tags" sheetId="1" r:id="R2" /><sheet name="Constants" sheetId="2" r:id="R3" /><sheet name="TagTable Properties" sheetId="3" r:id="R4" /></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="/xl/styles.xml" Id="R1" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet.xml" Id="R2" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml" Id="R3" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet3.xml" Id="R4" /><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="/xl/sharedStrings.xml" Id="R5" /></Relationships>`,
    'xl/styles.xml': `${XML}<styleSheet xmlns="${NS}"><fonts count="1"><font><sz val="11" /><name val="Calibri" /></font></fonts><fills count="2"><fill><patternFill patternType="none" /></fill><fill><patternFill patternType="gray125" /></fill></fills><borders count="1"><border><left /><right /><top /><bottom /><diagonal /></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" /></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" /></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0" /></cellStyles></styleSheet>`,
    'xl/worksheets/sheet.xml': s1,
    'xl/worksheets/sheet2.xml': s2,
    'xl/worksheets/sheet3.xml': s3,
    'xl/sharedStrings.xml': sst,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])), { level: 6 });
}
