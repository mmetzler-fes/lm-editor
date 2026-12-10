// Code-Labor: Farben, Regeln, Ausgabevergleich, Python-Testlauf (mit echtem python3, falls vorhanden),
// JavaScript-Worker (in einer vm), Punkte, Vorgabe/Stand und Druckbild.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { highlightCode, checkRules, ioMatch, pyHarness, testResults, codeScore, codeWithIds, codeValidate, CODE_MARK } from '../src/labs/code-core.js';
import { labMerge, labValidate, labSvg, LAB_NAMES } from '../src/labs/lab-core.js';

const hasPython = (() => { try { execFileSync('python3', ['-c', 'pass']); return true; } catch (_) { return false; } })();
const runPy = (code, tests) => testResults(execFileSync('python3', ['-I', '-c', pyHarness(code, tests)], { encoding: 'utf8' }).split('\n'), codeWithIds({ tests }).tests);

/** js-worker.js in einer vm: Nachrichten hinein, gesammelte Ausgabe heraus. */
function runJs(code, tests) {
  const sent = [];
  const ctx = vm.createContext({ postMessage: (m) => sent.push(m), console, JSON, Math, Object, Array, Number, String, Error, Set, Map, Function });
  vm.runInContext(readFileSync(new URL('../src/labs/js-worker.js', import.meta.url), 'utf8'), ctx);
  ctx.onmessage({ data: { type: 'test', id: 1, code, tests, mark: CODE_MARK } });
  const lines = sent.filter((m) => m.type === 'out').map((m) => m.text).join('').split('\n');
  return testResults(lines, codeWithIds({ tests }).tests);
}

test('Code-Labor: farbige Stücke ergeben wieder den Code', () => {
  const py = 'def f(x):  # Kommentar\n    return "a#b" + str(x) * 2.5\nprint(f(3))\ns = """mehr\nzeilig"""\n';
  const js = 'function f(x) { // Kommentar\n  return `a${x}` + "b" * 2.5; /* c */\n}\nconsole.log(f(3));\n';
  assert.equal(highlightCode(py, 'python').map((t) => t.text).join(''), py);
  assert.equal(highlightCode(js, 'javascript').map((t) => t.text).join(''), js);
  const cls = (src, lang, word) => highlightCode(src, lang).find((t) => t.text.startsWith(word))?.cls;
  assert.equal(cls(py, 'python', 'def'), 'kw');
  assert.equal(cls(py, 'python', 'print'), 'bi');
  assert.equal(cls(py, 'python', '# Kommentar'), 'com');
  assert.equal(cls(py, 'python', '"a#b"'), 'str');
  assert.equal(cls(js, 'javascript', 'console'), 'bi');
  assert.equal(cls(js, 'javascript', '/* c */'), 'com');
});

test('Code-Labor: Regeln suchen ohne Texte und Kommentare', () => {
  const code = 'def summe(liste):\n    # for i in …\n    s = 0\n    while s < 3: s += 1\n    print("max(1)")\n    return sum(liste)\n';
  const r = checkRules(code, [
    { kind: 'must', word: 'for' }, { kind: 'must', word: 'while' }, { kind: 'mustNot', word: 'max(' },
    { kind: 'mustNot', word: 'sum(' }, { kind: 'must', word: 'def summe' }, { kind: 'must', word: 'def sum' },
  ], 'python');
  assert.deepEqual(r.map((x) => x.ok), [false, true, true, false, true, false]);
  assert.match(r[0].msg, /„for“ fehlt/);
  assert.match(r[3].msg, /darf nicht vorkommen/);
  // Methodenaufruf .max( ist kein Aufruf von max(
  assert.equal(checkRules('x = Math.max(1, 2)', [{ kind: 'mustNot', word: 'max(' }], 'javascript')[0].ok, true);
});

test('Code-Labor: Ausgabe vergleichen (kommt vor / genau)', () => {
  assert.equal(ioMatch('Zahl: Doppelt: 42\n', '42').ok, true);
  assert.equal(ioMatch('4200\n', '42').ok, false);
  assert.equal(ioMatch('Ergebnis: 3,5\n', '3,5').ok, true);
  assert.equal(ioMatch('a\nb\nc\n', 'a\nc').ok, true);
  assert.equal(ioMatch('a\nb\nc\n', 'c\na').ok, false, 'Reihenfolge zählt');
  assert.equal(ioMatch('Fizz  \n\n', 'Fizz', 'exact').ok, true);
  const bad = ioMatch('Fizz\nBuzz\n', 'Fizz', 'exact');
  assert.equal(bad.ok, false);
  assert.match(bad.msg, /Zeile 2 ist zu viel/);
});

test('Code-Labor: Python-Tests (Ausdruck, Ein-/Ausgabe, Prüfcode, Fehler, Abbruch)', { skip: !hasPython && 'python3 fehlt' }, () => {
  const code = 'import math\n\ndef fahrenheit(c):\n    return c * 9 / 5 + 32\n\ndef teile(a, b):\n    return a / b\n\nzahl = int(input("Zahl: "))\nprint("Doppelt:", zahl * 2)\n';
  const tests = [
    { kind: 'expr', expr: 'fahrenheit(100)', want: '212' },
    { kind: 'expr', expr: 'fahrenheit(37.5)', want: '99.5' },
    { kind: 'expr', expr: 'fahrenheit(0)', want: '33' },
    { kind: 'io', input: '21', want: '42' },
    { kind: 'io', input: '', want: '0' },
    { kind: 'code', code: 'assert fahrenheit(-40) == -40' },
    { kind: 'code', code: 'assert teile(1, 4) == 0.5, "1/4 ist 0,25"' },
    { kind: 'expr', expr: 'teile(1, 0)', want: '0' },
    { kind: 'expr', expr: 'fahrenheit(0) > 0' },
  ];
  const r = runPy(code, tests);
  assert.deepEqual(r.map((x) => x.ok), [true, true, false, true, false, true, false, false, true]);
  assert.equal(r[2].msg, 'fahrenheit(0) ergibt 32.0, erwartet 33');
  assert.match(r[4].msg, /fragt mit input\(\) mehr ab.*Zeile 9/);
  assert.equal(r[6].msg, '1/4 ist 0,25');
  assert.match(r[7].msg, /ZeroDivisionError.*Zeile 7/);
  // Syntaxfehler: jeder Test meldet ihn mit Zeile
  const bad = runPy('def f(:\n    pass\n', [{ kind: 'expr', expr: 'f()', want: '1' }]);
  assert.match(bad[0].msg, /SyntaxError.*Zeile 1/);
  // Ausgabe mit falschem Inhalt: Ausgabe wird mitgeliefert
  const io = runPy('print("Hallo Welt")', [{ kind: 'io', want: 'Hallo Anna' }]);
  assert.equal(io[0].ok, false);
  assert.equal(io[0].out, 'Hallo Welt\n');
  // Abgebrochener Lauf (fehlende Zeilen) zählt als nicht bestanden, mit Grund beim ersten fehlenden Test
  const cut = testResults([`${CODE_MARK}{"i":0,"ok":true,"msg":"","out":""}`], [{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'Zeitüberschreitung');
  assert.deepEqual(cut.map((x) => [x.ok, x.msg]), [[true, ''], [false, 'Zeitüberschreitung'], [false, 'nicht ausgeführt']]);
});

test('Code-Labor: JavaScript-Tests im Worker', () => {
  const code = 'function fahrenheit(c) { return c * 9 / 5 + 32; }\nconst teile = (a, b) => { if (b === 0) throw new Error("durch 0"); return a / b; };\nconst zahl = Number(prompt("Zahl:"));\nconsole.log("Doppelt:", zahl * 2);\n';
  const tests = [
    { kind: 'expr', expr: 'fahrenheit(100)', want: '212' },
    { kind: 'expr', expr: 'fahrenheit(0)', want: '33' },
    { kind: 'io', input: '21', want: '42' },
    { kind: 'io', input: '', want: '0' },
    { kind: 'code', code: 'assert(teile(1, 4) === 0.25)' },
    { kind: 'code', code: 'assert(teile(1, 3) === 0.3, "1/3 ist nicht 0,3")' },
    { kind: 'expr', expr: 'teile(1, 0)', want: '0' },
    { kind: 'expr', expr: '[1, 2].map((x) => x * 0.1)', want: '[0.1, 0.2]' },
  ];
  const r = runJs(code, tests);
  assert.deepEqual(r.map((x) => x.ok), [true, false, true, false, true, false, false, true]);
  assert.equal(r[1].msg, 'fahrenheit(0) ergibt 32, erwartet 33');
  assert.match(r[3].msg, /fragt mit prompt\(\) mehr ab/);
  assert.equal(r[5].msg, '1/3 ist nicht 0,3');
  assert.match(r[6].msg, /Error: durch 0 \(Zeile 2\)/);
  const bad = runJs('function f( {', [{ kind: 'expr', expr: 'f()', want: '1' }]);
  assert.match(bad[0].msg, /übersetzen: SyntaxError/);
});

test('Code-Labor: Punkte, IDs, Vorgabe und Stand', () => {
  const preset = codeWithIds({ lang: 'python', code: '# Start', tests: [{ kind: 'expr', expr: 'f(1)', want: '2', points: 2 }, { kind: 'io', want: 'x' }], rules: [{ kind: 'must', word: 'for' }], solution: 'def f(x): return 2*x', examTests: true });
  assert.deepEqual(preset.tests.map((t) => t.id), ['t1', 't2']);
  assert.deepEqual(preset.rules.map((t) => t.id), ['r1']);
  const sc = codeScore(preset, [{ id: 't1', ok: true }, { id: 't2', ok: false }, { id: 'r1', ok: true }]);
  assert.deepEqual(sc, { earned: 3, total: 4, fraction: 0.75, passed: 2, count: 3 });
  // Schüler kann Tests, Sprache und Lösung nicht überschreiben; start = Startcode
  const st = labMerge('code', preset, { code: 'print(1)', lang: 'javascript', tests: [], solution: 'x', result: { hash: '1', items: [] } });
  assert.equal(st.lang, 'python');
  assert.equal(st.tests.length, 2);
  assert.equal(st.solution, 'def f(x): return 2*x');
  assert.equal(st.code, 'print(1)');
  assert.equal(st.start, '# Start');
  assert.ok(LAB_NAMES.includes('code'));
  assert.deepEqual(labValidate({ type: 'lab', lab: 'code', preset }), []);
  assert.ok(codeValidate({ lang: 'cobol', tests: [{ kind: 'expr' }], rules: [{ kind: 'must' }] }).length >= 3);
  // Druck: Code mit Zeilennummern, ohne Code Schreiblinien
  const svg = labSvg({ type: 'lab', lab: 'code', preset }, { code: 'for i in range(3):\n    print(i)', out: '0\n1\n2' });
  assert.match(svg, /Python-Programm/);
  assert.match(svg, /range\(3\)/);
  assert.match(svg, /Ausgabe/);
  const empty = labSvg({ type: 'lab', lab: 'code', preset: { lang: 'javascript' } });
  assert.match(empty, /JavaScript-Programm/);
  assert.ok((empty.match(/<line/g) || []).length >= 10);
});
