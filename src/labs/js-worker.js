/* JavaScript im Code-Labor (code-run.js) – eigener Thread, damit eine Endlosschleife die Seite nicht einfriert.
 *
 * Herein: { type: 'run', id, code, inputUrl } – Programm ausführen; console.log → Ausgabe, prompt()/input()
 *           warten synchron auf die Seite (wie input() in py-worker.js, über den Service Worker).
 *         { type: 'test', id, code, tests, mark } – Testfälle (code-core.js): je Test eine Zeile mark + JSON
 *           { i, ok, msg, out } (io-Tests: ok null, die Seite vergleicht die Ausgabe).
 * Hinaus: { type: 'out', id, text, err } · { type: 'input', id, key, prompt } · { type: 'done', id, ok, error }
 */

let current = 0;
let inputCount = 0;

/** Wert lesbar wie in der Konsole: Texte in Anführungszeichen nur in Listen/Objekten. */
function show(v, inner = false, seen = new Set()) {
  if (typeof v === 'string') return inner ? JSON.stringify(v) : v;
  if (v === undefined) return 'undefined';
  if (v === null) return 'null';
  if (typeof v === 'number') return Object.is(v, -0) ? '0' : String(v);
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'function') return `[Funktion ${v.name || 'ohne Namen'}]`;
  if (typeof v !== 'object') return String(v);
  if (seen.has(v)) return '[zirkulär]';
  seen.add(v);
  try {
    if (Array.isArray(v)) return `[${v.map((x) => show(x, true, seen)).join(', ')}]`;
    if (v instanceof Error) return `${v.name}: ${v.message}`;
    if (v instanceof Map) return `Map(${v.size}) {${[...v].map(([k, x]) => `${show(k, true, seen)} => ${show(x, true, seen)}`).join(', ')}}`;
    if (v instanceof Set) return `Set(${v.size}) {${[...v].map((x) => show(x, true, seen)).join(', ')}}`;
    const keys = Object.keys(v);
    return `{${keys.map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${show(v[k], true, seen)}`).join(', ')}}`;
  } finally { seen.delete(v); }
}

/** Gleich (Kommazahlen mit kleiner Toleranz, Listen und Objekte Stück für Stück). */
function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) && Number.isNaN(b);
    return a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && same(a[k], b[k]));
  }
  return a === b;
}

/** Zeile im Programm aus dem Fehlerstapel (new Function setzt zwei Zeilen davor). */
function errText(e) {
  if (!(e instanceof Error)) return `Fehler: ${show(e)}`;
  const m = /code\.js:(\d+):\d+/.exec(String(e.stack || ''));
  const line = m ? Number(m[1]) - 2 : null;
  return `${e.name}: ${e.message}${line && line > 0 ? ` (Zeile ${line})` : ''}`;
}

class NoInput extends Error {}

function makeConsole(write) {
  const line = (args) => `${args.map((a) => show(a)).join(' ')}\n`;
  return {
    log: (...a) => write(line(a), false),
    info: (...a) => write(line(a), false),
    warn: (...a) => write(line(a), true),
    error: (...a) => write(line(a), true),
    table: (v) => write(`${show(v)}\n`, false),
  };
}

const PARAMS = ['console', 'prompt', 'input', 'alert', 'assert', '__lm_expr'];
function compile(code, tail = '') {
  // sourceURL: Zeilennummern im Fehlerstapel (code.js:Zeile).
  return new Function(...PARAMS, `${code}\n;${tail}\n//# sourceURL=code.js`);
}

function assert(cond, msg) {
  if (!cond) throw Object.assign(new Error(msg || 'Prüfung nicht erfüllt'), { name: 'Prüfung' });
}

/** Eingabe synchron von der Seite holen (Service Worker beantwortet die Anfrage). */
function readInput(inputUrl, prompt) {
  if (!inputUrl) throw new Error('prompt() geht hier nicht: Der Browser erlaubt die Eingabe nur über eine sichere Verbindung (https).');
  const key = `js${current}:${++inputCount}`;
  postMessage({ type: 'input', id: current, key, prompt });
  const xhr = new XMLHttpRequest();
  xhr.open('GET', `${inputUrl}?key=${encodeURIComponent(key)}`, false);
  xhr.send(null);
  if (xhr.status !== 200) throw new Error('Die Eingabe ist nicht angekommen.');
  return xhr.responseText === '\u0000' ? null : xhr.responseText;
}

function runProgram(m) {
  const write = (text, err) => postMessage({ type: 'out', id: m.id, text, err });
  const ask = (p = '') => {
    const v = readInput(m.inputUrl, String(p ?? ''));
    if (v !== null) write(`${p ?? ''}${v}\n`, false);
    return v;
  };
  try {
    const fn = compile(m.code);
    fn(makeConsole(write), ask, ask, (x) => write(`${show(x)}\n`, false), assert, '');
    postMessage({ type: 'done', id: m.id, ok: true });
  } catch (e) {
    postMessage({ type: 'done', id: m.id, ok: false, error: errText(e) });
  }
}

function runTests(m) {
  const report = (i, ok, msg, out = '') => postMessage({ type: 'out', id: m.id, text: `${m.mark}${JSON.stringify({ i, ok, msg, out: out.slice(0, 4000) })}\n` });
  // Programm übersetzbar? Sonst gleiche Meldung für alle Tests.
  try { compile(m.code); } catch (e) {
    m.tests.forEach((_, i) => report(i, false, `Programm lässt sich nicht übersetzen: ${errText(e)}`));
    postMessage({ type: 'done', id: m.id, ok: true });
    return;
  }
  m.tests.forEach((t, i) => {
    let out = '';
    const write = (text) => { out += text; };
    const cons = makeConsole(write);
    const alertFn = (x) => write(`${show(x)}\n`);
    try {
      if (t.kind === 'io') {
        const feed = String(t.input || '').replace(/\r/g, '').split('\n');
        if (feed.length && feed[feed.length - 1] === '') feed.pop();
        const ask = () => {
          if (!feed.length) throw new NoInput('Das Programm fragt mit prompt() mehr ab, als der Test eingibt');
          return feed.shift();
        };
        try {
          compile(m.code)(cons, ask, ask, alertFn, assert, '');
          report(i, null, '', out);
        } catch (e) {
          report(i, false, `Programm bricht ab: ${e instanceof NoInput ? e.message : errText(e)}`, out);
        }
        return;
      }
      // Funktionstests: prompt() liefert null (wie „Abbrechen“) – das Programm läuft bis zum Ende durch.
      const none = () => null;
      if (t.kind === 'expr') {
        let got;
        let want;
        try {
          got = compile(m.code, 'return eval(__lm_expr);')(cons, none, none, alertFn, assert, t.expr);
        } catch (e) { report(i, false, errText(e)); return; }
        if (String(t.want || '').trim()) {
          try { want = compile(m.code, 'return eval(__lm_expr);')(makeConsole(() => {}), none, none, () => {}, assert, t.want); } catch (e) { report(i, false, `Erwarteter Wert: ${errText(e)}`); return; }
          const ok = same(got, want);
          report(i, ok, ok ? '' : `${t.expr.trim()} ergibt ${show(got, true)}, erwartet ${show(want, true)}`);
        } else {
          report(i, !!got, got ? '' : `${t.expr.trim()} ist nicht erfüllt (ergibt ${show(got, true)})`);
        }
        return;
      }
      try {
        compile(m.code, `\n${t.code}`)(cons, none, none, alertFn, assert, '');
        report(i, true, '');
      } catch (e) {
        report(i, false, e?.name === 'Prüfung' ? e.message : errText(e));
      }
    } catch (e) {
      report(i, false, `Test ließ sich nicht ausführen: ${e?.message || e}`);
    }
  });
  postMessage({ type: 'done', id: m.id, ok: true });
}

onmessage = (e) => {
  const m = e.data || {};
  current = m.id;
  if (m.type === 'run') runProgram(m);
  else if (m.type === 'test') runTests(m);
};
