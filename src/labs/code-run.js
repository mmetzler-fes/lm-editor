// ==================== CODE-LABOR: AUSFÜHREN ====================
//
// Python: eigener Worker mit py-worker.js (Pyodide, getrennt von den Python-Blöcken im Dokument).
// JavaScript: js-worker.js, je Lauf ein frischer Worker. Testläufe haben ein Zeitlimit je Test – eine
// Endlosschleife beendet den Worker, der Test zählt als nicht bestanden.

import { pyHarness, testResults, CODE_MARK } from './code-core.js';
import { pythonEnv, answerPythonInput } from '../python/python-run.js';

const TEST_LIMIT_MS = 5000;
const PY_WORKER = new URL('../python/py-worker.js', import.meta.url);
const JS_WORKER = new URL('./js-worker.js', import.meta.url);

let seq = 0;
let py = null; // { worker, busy }
const pyQueue = [];

async function pyWorker() {
  if (py) return py;
  const env = await pythonEnv();
  const worker = new Worker(PY_WORKER, { type: 'module' });
  worker.postMessage({ type: 'init', base: env.base, inputUrl: env.inputUrl });
  py = { worker, handler: null };
  worker.onmessage = (e) => py?.handler?.(e.data || {});
  worker.onerror = (e) => { py?.handler?.({ type: 'done', ok: false, boot: true, error: `Python ließ sich nicht starten: ${e.message || 'unbekannter Fehler'}` }); killPy(); };
  return py;
}
function killPy() {
  py?.worker.terminate();
  py = null;
}

/** Python-Aufträge nacheinander (ein Worker); `job(p)` liefert ein Promise, das endet, wenn der Lauf fertig ist. */
function pyExclusive(job) {
  return new Promise((resolve, reject) => {
    pyQueue.push(async () => {
      try { resolve(await job(await pyWorker())); } catch (e) { reject(e); }
      pyQueue.shift();
      pyQueue[0]?.();
    });
    if (pyQueue.length === 1) pyQueue[0]();
  });
}

/**
 * Programm ausführen. `view`: { write(text, err), ask(prompt, answer), status(text), done(ok, error) }.
 * → { stop() } – ⏹ beendet den Lauf (Python: Worker neu, beim nächsten Mal wieder laden).
 */
export function runProgram(lang, code, view) {
  const id = ++seq;
  let finished = false;
  const end = (ok, error) => { if (finished) return; finished = true; view.done(ok, error); };
  if (lang === 'javascript') {
    let worker = null;
    void pythonEnv().then((env) => {
      if (finished) return;
      worker = new Worker(JS_WORKER, { type: 'module' });
      worker.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'out') view.write(m.text, m.err);
        else if (m.type === 'input') view.ask(m.prompt, (v) => answerPythonInput(m.key, v));
        else if (m.type === 'done') { worker.terminate(); end(m.ok, m.error); }
      };
      worker.onerror = (e) => { worker.terminate(); end(false, `JavaScript: ${e.message || 'Fehler'}`); };
      worker.postMessage({ type: 'run', id, code, inputUrl: env.inputUrl });
    });
    return { stop() { worker?.terminate(); end(false, '⏹ Gestoppt.'); } };
  }
  let stopped = false;
  void pyExclusive((p) => new Promise((resolve) => {
    if (stopped) { resolve(); return; }
    view.status('Python wird geladen …');
    p.handler = (m) => {
      if (m.type === 'loading') { view.status('Python wird geladen … (beim ersten Mal etwa 12 MB)'); return; }
      if (m.id !== undefined && m.id !== id) return;
      if (m.type === 'ready') view.status('');
      else if (m.type === 'status') view.status(m.text);
      else if (m.type === 'out') { view.status(''); view.write(m.text, m.err); }
      else if (m.type === 'input') { view.status(''); view.ask(m.prompt, (v) => answerPythonInput(m.key, v)); }
      else if (m.type === 'done') {
        p.worker.postMessage({ type: 'reset', ns: `code:${id}` });
        p.handler = null;
        p.stopNow = null;
        view.status('');
        end(m.ok, m.error);
        resolve();
      }
    };
    p.stopNow = () => { p.handler = null; killPy(); end(false, '⏹ Gestoppt. Python startet beim nächsten Mal neu.'); resolve(); };
    p.worker.postMessage({ type: 'run', id, ns: `code:${id}`, code, widgets: {} });
  }));
  return { stop() { stopped = true; if (py?.stopNow && !finished) py.stopNow(); else end(false, '⏹ Gestoppt.'); } };
}

/**
 * Testfälle laufen lassen → Promise<[{ id, ok, msg, out? }]> (Reihenfolge wie `tests`).
 * `onStatus(text)`: Hinweise (Python lädt …). Zeitlimit je Test: TEST_LIMIT_MS.
 */
export async function runTests(lang, code, tests, opts = {}) {
  const list = Array.isArray(tests) ? tests : [];
  const all = [];
  // Hängt ein Test (Endlosschleife), zählt er nicht – die übrigen laufen in einem neuen Durchgang weiter.
  for (let start = 0; start < list.length;) {
    const part = list.slice(start);
    const { items, hung } = await runOnce(lang, code, part, opts);
    if (hung < 0) { all.push(...items); break; }
    all.push(...items.slice(0, hung + 1));
    start += hung + 1;
  }
  return all;
}

const HUNG = 'Zeitüberschreitung – läuft das Programm endlos (Schleife)?';

/** Ein Durchgang → { items, hung: Nummer des hängenden Tests oder -1 }. */
function runOnce(lang, code, list, { onStatus = () => {} } = {}) {
  const id = ++seq;
  const lines = [];
  let buf = '';
  const take = (text) => {
    buf += text;
    const parts = buf.split('\n');
    buf = parts.pop();
    lines.push(...parts);
  };
  const marks = () => lines.filter((l) => l.includes(CODE_MARK)).length;
  if (lang === 'javascript') {
    return new Promise((resolve) => {
      const worker = new Worker(JS_WORKER, { type: 'module' });
      let timer = null;
      let seen = 0;
      const finish = (why = '') => { clearTimeout(timer); worker.terminate(); if (buf) lines.push(buf); resolve({ items: testResults(lines, list, why), hung: why === HUNG ? marks() : -1 }); };
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(HUNG), TEST_LIMIT_MS); };
      worker.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'out') { take(m.text); if (marks() !== seen) { seen = marks(); arm(); } } else if (m.type === 'done') finish(m.ok ? '' : m.error || 'Fehler');
      };
      worker.onerror = (e) => finish(`JavaScript: ${e.message || 'Fehler'}`);
      arm();
      worker.postMessage({ type: 'test', id, code, tests: list, mark: CODE_MARK });
    });
  }
  return pyExclusive((p) => new Promise((resolve) => {
    let timer = null;
    let seen = 0;
    let done = false;
    const finish = (why = '', kill = false) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      p.handler = null;
      if (kill) killPy();
      else p.worker.postMessage({ type: 'reset', ns: `test:${id}` });
      if (buf) lines.push(buf);
      onStatus('');
      resolve({ items: testResults(lines, list, why), hung: why === HUNG ? marks() : -1 });
    };
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(HUNG, true), TEST_LIMIT_MS); };
    p.handler = (m) => {
      if (m.type === 'loading') { onStatus('Python wird geladen …'); return; }
      if (m.id !== undefined && m.id !== id) return;
      if (m.type === 'status') onStatus(m.text);
      else if (m.type === 'ready') { onStatus('Tests laufen …'); arm(); } else if (m.type === 'out') {
        if (m.err) return;
        take(m.text);
        if (marks() !== seen) { seen = marks(); arm(); }
      } else if (m.type === 'input') answerPythonInput(m.key, '\u0000');
      else if (m.type === 'done') finish(m.ok ? '' : m.boot ? m.error : `Testlauf: ${m.error || 'Fehler'}`);
    };
    onStatus('Python wird geladen …');
    p.worker.postMessage({ type: 'run', id, ns: `test:${id}`, code: pyHarness(code, list), widgets: {} });
  }));
}
