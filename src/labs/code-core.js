// ==================== CODE-LABOR: KERN ====================
//
// Programmieraufgaben in Python oder JavaScript mit Testfällen, die das Labor selbst prüft.
// Ohne DOM (lab-core.js lädt diese Datei auch auf dem Server für den Druck). Ausführen: code-run.js
// (Python im Worker über Pyodide, JavaScript in js-worker.js); Bedienung: code-ui.js.
// "export" nur vor function/const/class am Zeilenanfang.
//
// Vorgabe (preset): { lang: 'python'|'javascript', code: Startcode, tests: [...], rules: [...],
//   solution: Musterlösung (Schüler sehen sie nur mit 💡), examTests: Tests in der Klassenarbeit zeigen }
// Testfälle (tests[i]):
//   { kind: 'expr', expr: 'fahrenheit(100)', want: '212' }  – Ausdruck mit erwartetem Wert (ohne want: muss wahr sein)
//   { kind: 'io', input: '3\n4', want: '7', match: 'contains'|'exact' } – Programm mit Eingaben, erwartete Ausgabe
//   { kind: 'code', code: 'assert summe([]) == 0' } – eigener Prüfcode, besteht ohne Fehler
//   dazu je Test: id, label (Anzeige), points (Vorgabe 1), hidden (nur ✓/✗ sichtbar)
// Regeln (rules[i]): { kind: 'must'|'mustNot', word: 'for' | 'max(' | 'def summe', points, label }
//   – sucht im Code ohne Texte und Kommentare.
// Stand des Schülers: { code, result: { hash, items: [{ id, ok, msg }] }, out }

export const CODE_LANGS = [
  { name: 'python', label: 'Python', ext: 'py' },
  { name: 'javascript', label: 'JavaScript', ext: 'js' },
];
export const CODE_TEST_KINDS = ['expr', 'io', 'code'];
export const CODE_MAX_TESTS = 40;
export const CODE_MAX_RULES = 20;
/** Marke vor jeder Ergebniszeile der Testläufe (Ausgabe des Workers). */
export const CODE_MARK = '\u001eLMT';

export function codeDefault() {
  return { lang: 'python', code: '', tests: [], rules: [] };
}

export function codeLangLabel(lang) {
  return CODE_LANGS.find((l) => l.name === lang)?.label || 'Python';
}

/** Fehler der Vorgabe (für labValidate). */
export function codeValidate(p) {
  const errors = [];
  if (p.lang !== undefined && !CODE_LANGS.some((l) => l.name === p.lang)) errors.push(`preset.lang: ${CODE_LANGS.map((l) => l.name).join(' oder ')}.`);
  for (const k of ['code', 'solution']) if (p[k] !== undefined && typeof p[k] !== 'string') errors.push(`preset.${k}: Programmtext.`);
  if (p.examTests !== undefined && typeof p.examTests !== 'boolean') errors.push('preset.examTests: true oder false (Testergebnisse in der Klassenarbeit zeigen).');
  if (p.tests !== undefined) {
    if (!Array.isArray(p.tests) || p.tests.length > CODE_MAX_TESTS) errors.push(`preset.tests: Liste mit höchstens ${CODE_MAX_TESTS} Testfällen.`);
    else p.tests.forEach((t, i) => {
      const at = `preset.tests[${i}]`;
      if (!t || typeof t !== 'object') { errors.push(`${at}: Objekt.`); return; }
      if (!CODE_TEST_KINDS.includes(t.kind)) errors.push(`${at}.kind: expr (Ausdruck mit erwartetem Wert), io (Eingabe → Ausgabe) oder code (Prüfcode).`);
      if (t.kind === 'expr' && !(typeof t.expr === 'string' && t.expr.trim())) errors.push(`${at}.expr: Ausdruck, z. B. fahrenheit(100).`);
      if (t.kind === 'code' && !(typeof t.code === 'string' && t.code.trim())) errors.push(`${at}.code: Prüfcode, z. B. assert summe([1, 2]) == 3.`);
      for (const k of ['want', 'input', 'label']) if (t[k] !== undefined && typeof t[k] !== 'string') errors.push(`${at}.${k}: Text.`);
      if (t.match !== undefined && !['contains', 'exact'].includes(t.match)) errors.push(`${at}.match: contains (Zeilen kommen in der Ausgabe vor) oder exact.`);
      if (t.points !== undefined && !(typeof t.points === 'number' && t.points >= 0 && t.points <= 100)) errors.push(`${at}.points: Zahl von 0 bis 100.`);
    });
  }
  if (p.rules !== undefined) {
    if (!Array.isArray(p.rules) || p.rules.length > CODE_MAX_RULES) errors.push(`preset.rules: Liste mit höchstens ${CODE_MAX_RULES} Regeln.`);
    else p.rules.forEach((r, i) => {
      if (!r || typeof r !== 'object' || !['must', 'mustNot'].includes(r.kind) || !(typeof r.word === 'string' && r.word.trim())) errors.push(`preset.rules[${i}]: { kind: 'must'|'mustNot', word: 'for' }.`);
      else if (r.points !== undefined && !(typeof r.points === 'number' && r.points >= 0 && r.points <= 100)) errors.push(`preset.rules[${i}].points: Zahl von 0 bis 100.`);
    });
  }
  return errors;
}

// ==================== Farbige Darstellung ====================

const KW = {
  python: new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case'.split(' ')),
  javascript: new Set('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return super switch this throw try typeof var void while with yield async await of null undefined true false'.split(' ')),
};
const BUILTIN = {
  python: new Set('print input len range int float str list dict set tuple abs min max sum round sorted reversed enumerate zip map filter open type isinstance bool chr ord any all divmod pow format'.split(' ')),
  javascript: new Set('console Math parseInt parseFloat Number String Array Object JSON prompt alert isNaN Boolean Date Map Set'.split(' ')),
};

/**
 * Code in Stücke { text, cls } zerlegen: cls 'kw' Schlüsselwort, 'bi' eingebaute Funktion, 'fn' Name vor „(“,
 * 'str' Text, 'com' Kommentar, 'num' Zahl, null sonst. Zusammengesetzt ergeben die Stücke wieder den Code.
 */
export function highlightCode(src, lang = 'python') {
  const s = String(src ?? '');
  const js = lang === 'javascript';
  const out = [];
  const push = (text, cls = null) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.cls === cls && cls === null) last.text += text;
    else out.push({ text, cls });
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const rest = s.slice(i);
    let m;
    if (!js && c === '#') { const e = s.indexOf('\n', i); const j = e < 0 ? s.length : e; push(s.slice(i, j), 'com'); i = j; continue; }
    if (js && rest.startsWith('//')) { const e = s.indexOf('\n', i); const j = e < 0 ? s.length : e; push(s.slice(i, j), 'com'); i = j; continue; }
    if (js && rest.startsWith('/*')) { const e = s.indexOf('*/', i + 2); const j = e < 0 ? s.length : e + 2; push(s.slice(i, j), 'com'); i = j; continue; }
    // Python: Präfix r/b/f/u vor Texten
    if (!js && (m = /^[rRbBuUfF]{1,2}(?=['"])/.exec(rest)) && !/[\w]/.test(s[i - 1] || '')) { push(m[0], 'str'); i += m[0].length; continue; }
    if (!js && (rest.startsWith('"""') || rest.startsWith("'''"))) {
      const q = rest.slice(0, 3);
      const e = s.indexOf(q, i + 3);
      const j = e < 0 ? s.length : e + 3;
      push(s.slice(i, j), 'str');
      i = j;
      continue;
    }
    if (c === '"' || c === "'" || (js && c === '`')) {
      let j = i + 1;
      while (j < s.length && s[j] !== c && (c === '`' || s[j] !== '\n')) j += s[j] === '\\' ? 2 : 1;
      j = Math.min(s.length, j + 1);
      push(s.slice(i, j), 'str');
      i = j;
      continue;
    }
    if ((m = /^\d[\d_]*(\.\d+)?([eE][+-]?\d+)?|^\.\d+/.exec(rest)) && !/[\w]/.test(s[i - 1] || '')) { push(m[0], 'num'); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
      const w = m[0];
      const call = /^\s*\(/.test(s.slice(i + w.length));
      push(w, KW[js ? 'javascript' : 'python'].has(w) ? 'kw' : BUILTIN[js ? 'javascript' : 'python'].has(w) ? 'bi' : call ? 'fn' : null);
      i += w.length;
      continue;
    }
    push(c);
    i += 1;
  }
  return out;
}

/** Code ohne Texte und Kommentare (für die Regeln) – an ihrer Stelle ein Leerzeichen. */
export function codeWithoutText(src, lang) {
  return highlightCode(src, lang).map((t) => (t.cls === 'str' || t.cls === 'com' ? ' ' : t.text)).join('');
}

/** Muster einer Regel: „max(“ → Aufruf von max, „def summe“ → Definition, „for“ → Schlüsselwort. */
function rulePattern(word) {
  const w = String(word).trim();
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+').replace(/\\\($/, '\\s*\\(');
  const pre = /^[\w$]/.test(w) ? '(?<![\\w$.])' : '';
  const post = /[\w$]$/.test(w) ? '(?![\\w$])' : '';
  return new RegExp(pre + esc + post);
}

/** Regeln prüfen → [{ id, ok, msg }]. */
export function checkRules(code, rules, lang) {
  const plain = codeWithoutText(code, lang);
  return (Array.isArray(rules) ? rules : []).map((r, i) => {
    const found = rulePattern(r.word).test(plain);
    const ok = r.kind === 'mustNot' ? !found : found;
    return { id: r.id || `r${i}`, ok, msg: ok ? '' : r.kind === 'mustNot' ? `„${r.word.trim()}“ darf nicht vorkommen.` : `„${r.word.trim()}“ fehlt im Programm.` };
  });
}

/** Text einer Regel für die Liste. */
export function ruleLabel(r) {
  return r.label || (r.kind === 'mustNot' ? `ohne „${String(r.word).trim()}“` : `verwendet „${String(r.word).trim()}“`);
}

/** Text eines Testfalls für die Liste (verdeckte: nur die Nummer). */
export function testLabel(t, i, { reveal = false } = {}) {
  if (t.hidden && !reveal) return `Test ${i + 1} (verdeckt)`;
  if (t.label) return t.label;
  if (t.kind === 'expr') return t.want?.trim() ? `${t.expr.trim()} → ${t.want.trim()}` : t.expr.trim();
  if (t.kind === 'io') {
    const inp = String(t.input || '').trim().split('\n').filter((x) => x !== '').join(', ');
    const want = String(t.want || '').trim().split('\n').join(' ⏎ ');
    return `${inp ? `Eingabe ${inp}` : 'ohne Eingabe'} → Ausgabe ${want || '(beliebig)'}`;
  }
  return String(t.code || '').trim().split('\n')[0];
}

// ==================== Ausgabe vergleichen ====================

const outLines = (text) => String(text ?? '').replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, ''));

/**
 * Ausgabe eines Programms mit der erwarteten vergleichen. 'exact': gleiche Zeilen (Leerzeilen am Anfang/Ende
 * und Leerzeichen am Zeilenende zählen nicht). 'contains': jede erwartete Zeile kommt in dieser Reihenfolge in
 * einer Ausgabezeile vor, als eigenes Wort bzw. eigene Zahl („212“ in „Ergebnis: 212 °F“, nicht in „2120“).
 */
export function ioMatch(out, want, mode = 'contains') {
  const got = outLines(out);
  const exp = outLines(want);
  const trim = (a) => { let s = 0; let e = a.length; while (s < e && !a[s].trim()) s++; while (e > s && !a[e - 1].trim()) e--; return a.slice(s, e); };
  const g = trim(got);
  const w = trim(exp);
  if (!w.length) return { ok: true, msg: '' };
  if (mode === 'exact') {
    for (let i = 0; i < Math.max(g.length, w.length); i++) {
      if (g[i] !== w[i]) {
        return { ok: false, msg: g[i] === undefined ? `Zeile ${i + 1} fehlt: erwartet „${w[i]}“.` : w[i] === undefined ? `Zeile ${i + 1} ist zu viel: „${g[i]}“.` : `Zeile ${i + 1}: „${g[i]}“, erwartet „${w[i]}“.` };
      }
    }
    return { ok: true, msg: '' };
  }
  let at = 0;
  for (const line of w.map((x) => x.trim()).filter(Boolean)) {
    const re = new RegExp(`(^|[^\\w.,])${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w])`);
    let k = at;
    while (k < g.length && !re.test(g[k])) k++;
    if (k >= g.length) return { ok: false, msg: `In der Ausgabe fehlt „${line}“.` };
    at = k + 1;
  }
  return { ok: true, msg: '' };
}

// ==================== Testlauf: Python ====================

/** import-Zeilen des Programms (damit Pyodide die Pakete vorher lädt). */
function importLines(code) {
  return String(code).split('\n').map((l) => l.trim()).filter((l) => /^(import\s+[\w., ]+|from\s+[\w.]+\s+import\s+[\w., ()*]+)$/.test(l));
}

/**
 * Python-Code, der `code` gegen `tests` laufen lässt: jeder Test in frischem Namensraum, input() aus den
 * Eingaben des Tests, die Ausgabe eingefangen. Je Test eine Zeile CODE_MARK + JSON
 * { i, ok, msg, out } – bei io-Tests vergleicht code-run.js die Ausgabe (ioMatch).
 */
export function pyHarness(code, tests) {
  const imports = importLines(code);
  const list = (Array.isArray(tests) ? tests : []).map((t) => ({ kind: t.kind, expr: t.expr || '', want: t.want || '', input: t.input || '', code: t.code || '' }));
  return `import sys as _lm_sys, io as _lm_io, json as _lm_json, math as _lm_math, traceback as _lm_tb
${imports.length ? `if False:\n${imports.map((l) => `    ${l}`).join('\n')}\n` : ''}_lm_src = ${JSON.stringify(String(code))}
_lm_tests = _lm_json.loads(${JSON.stringify(JSON.stringify(list))})
_lm_real = _lm_sys.stdout

def _lm_eq(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return _lm_math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-9)
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)) and type(a) == type(b):
        return len(a) == len(b) and all(_lm_eq(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_lm_eq(a[k], b[k]) for k in a)
    return a == b

def _lm_err(e):
    line = None
    if isinstance(e, SyntaxError) and e.filename == '<code>':
        line = e.lineno
    for fr in _lm_tb.extract_tb(e.__traceback__):
        if fr.filename == '<code>':
            line = fr.lineno
    text = str(e)
    msg = text if type(e) is EOFError and text.startswith('Das Programm') else type(e).__name__ + (': ' + text if text else '')
    return msg + (' (Zeile %d)' % line if line else '')

class _LmNoInput(BaseException):
    pass

def _lm_load(name, feed):
    g = {'__name__': name}
    out = _lm_io.StringIO()
    feed = list(feed)
    def _input(prompt=''):
        if not feed:
            raise _LmNoInput()
        return feed.pop(0)
    g['input'] = _input
    _lm_sys.stdout = out
    try:
        exec(compile(_lm_src, '<code>', 'exec'), g)
        return g, out, None
    except SystemExit:
        return g, out, None
    except _LmNoInput as e:
        # Funktionstests: Was bis zum ersten input() definiert ist, gilt. Programmtests: Eingabe fehlt.
        if name == '__main__':
            line = ([fr.lineno for fr in _lm_tb.extract_tb(e.__traceback__) if fr.filename == '<code>'] or [None])[-1]
            return g, out, EOFError('Das Programm fragt mit input() mehr ab, als der Test eingibt' + (' (Zeile %d)' % line if line else ''))
        return g, out, None
    except BaseException as e:
        return g, out, e
    finally:
        _lm_sys.stdout = _lm_real

def _lm_report(i, ok, msg, out=''):
    _lm_real.write('${CODE_MARK}' + _lm_json.dumps({'i': i, 'ok': None if ok is None else bool(ok), 'msg': msg, 'out': out[:4000]}) + '\\n')
    _lm_real.flush()

for _lm_i, _lm_t in enumerate(_lm_tests):
    try:
        if _lm_t['kind'] == 'io':
            _lm_feed = _lm_t['input'].replace('\\r', '').split('\\n') if _lm_t['input'] != '' else []
            if _lm_feed and _lm_feed[-1] == '':
                _lm_feed.pop()
            _lm_g, _lm_out, _lm_e = _lm_load('__main__', _lm_feed)
            if _lm_e is not None:
                _lm_report(_lm_i, False, 'Programm bricht ab: ' + _lm_err(_lm_e), _lm_out.getvalue())
            else:
                _lm_report(_lm_i, None, '', _lm_out.getvalue())
            continue
        _lm_g, _lm_out, _lm_e = _lm_load('__lm_test__', [])
        if _lm_e is not None:
            _lm_report(_lm_i, False, 'Programm bricht ab: ' + _lm_err(_lm_e))
            continue
        _lm_sys.stdout = _lm_out
        try:
            if _lm_t['kind'] == 'expr':
                _lm_got = eval(compile(_lm_t['expr'], '<test>', 'eval'), _lm_g)
                if _lm_t['want'].strip():
                    _lm_want = eval(compile(_lm_t['want'], '<test>', 'eval'), _lm_g)
                    _lm_ok = _lm_eq(_lm_got, _lm_want)
                    _lm_msg = '' if _lm_ok else '%s ergibt %r, erwartet %r' % (_lm_t['expr'].strip(), _lm_got, _lm_want)
                else:
                    _lm_ok = bool(_lm_got)
                    _lm_msg = '' if _lm_ok else '%s ist nicht erfüllt (ergibt %r)' % (_lm_t['expr'].strip(), _lm_got)
            else:
                exec(compile(_lm_t['code'], '<test>', 'exec'), _lm_g)
                _lm_ok, _lm_msg = True, ''
        except AssertionError as _lm_x:
            _lm_ok, _lm_msg = False, (str(_lm_x) or 'Prüfung nicht erfüllt: ' + _lm_t['code'].strip().split('\\n')[0])
        except BaseException as _lm_x:
            _lm_ok, _lm_msg = False, _lm_err(_lm_x)
        finally:
            _lm_sys.stdout = _lm_real
        _lm_report(_lm_i, _lm_ok, _lm_msg)
    except BaseException as _lm_x:
        _lm_sys.stdout = _lm_real
        _lm_report(_lm_i, False, 'Test ließ sich nicht ausführen: ' + str(_lm_x))
`;
}

/**
 * Ergebniszeilen (CODE_MARK + JSON) eines Testlaufs auswerten. io-Tests (ok: null) vergleicht diese Funktion
 * mit der erwarteten Ausgabe. Fehlende Tests (Abbruch, Zeitüberschreitung) → nicht bestanden.
 * `stopped`: Grund des Abbruchs für den ersten fehlenden Test.
 */
export function testResults(lines, tests, stopped = '') {
  const got = new Map();
  for (const line of lines) {
    const at = line.indexOf(CODE_MARK);
    if (at < 0) continue;
    try { const r = JSON.parse(line.slice(at + CODE_MARK.length)); got.set(r.i, r); } catch (_) { /* unvollständig */ }
  }
  let first = true;
  return (Array.isArray(tests) ? tests : []).map((t, i) => {
    const id = t.id || `t${i}`;
    const r = got.get(i);
    if (!r) {
      const msg = first && stopped ? stopped : 'nicht ausgeführt';
      first = false;
      return { id, ok: false, msg };
    }
    if (r.ok === null) { const m = ioMatch(r.out, t.want, t.match || 'contains'); return { id, ok: m.ok, msg: m.msg, out: m.ok ? undefined : String(r.out || '').slice(0, 2000) }; }
    return { id, ok: !!r.ok, msg: r.msg || '', ...(r.ok || !r.out ? {} : { out: String(r.out).slice(0, 2000) }) };
  });
}

// ==================== Punkte ====================

const pts = (x) => (typeof x?.points === 'number' && x.points >= 0 ? x.points : 1);

/**
 * Punkte aus den Ergebnissen: { earned, total, fraction (0–1), passed, count }.
 * `items`: Ergebnisse der Tests und Regeln (id wie in preset.tests/rules).
 */
export function codeScore(preset, items) {
  const by = new Map((items || []).map((x) => [x.id, x]));
  let earned = 0;
  let total = 0;
  let passed = 0;
  let count = 0;
  const each = [...(preset?.tests || []).map((t, i) => [t, t.id || `t${i}`]), ...(preset?.rules || []).map((r, i) => [r, r.id || `r${i}`])];
  for (const [x, id] of each) {
    total += pts(x);
    count += 1;
    if (by.get(id)?.ok) { earned += pts(x); passed += 1; }
  }
  return { earned, total, fraction: total ? earned / total : 0, passed, count };
}

/** Kurzer Fingerabdruck eines Codes (gehört das gespeicherte Testergebnis noch zu diesem Code?). */
export function codeHash(src) {
  const s = String(src ?? '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${s.length}:${h}`;
}

/** Fehlende IDs ergänzen (Tests t…, Regeln r…), damit Ergebnisse zuordenbar bleiben. */
export function codeWithIds(p) {
  const out = { ...p };
  const used = new Set();
  const fix = (list, pre) => (Array.isArray(list) ? list.map((x) => {
    let id = x?.id;
    if (!id || used.has(id)) { let n = 1; while (used.has(`${pre}${n}`)) n++; id = `${pre}${n}`; }
    used.add(id);
    return { ...x, id };
  }) : list);
  if (out.tests) out.tests = fix(out.tests, 't');
  if (out.rules) out.rules = fix(out.rules, 'r');
  return out;
}
