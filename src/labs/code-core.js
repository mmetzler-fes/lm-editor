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
//   mode: 'parsons' – Zeilen ordnen (siehe unten): parsons, distractors, joins, indent
// Stand des Schülers: { code, result: { hash, items: [{ id, ok, msg }] }, out, arranged (Parsons) }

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
  if (p.mode !== undefined && !['code', 'parsons'].includes(p.mode)) errors.push('preset.mode: code (Programm schreiben) oder parsons (Zeilen ordnen).');
  if (p.mode === 'parsons' && !(typeof p.parsons === 'string' && p.parsons.trim())) errors.push('preset.parsons: das richtige Programm – die Schüler bekommen seine Zeilen gemischt.');
  if (p.parsons !== undefined && typeof p.parsons !== 'string') errors.push('preset.parsons: Programmtext.');
  if (p.distractors !== undefined && (!Array.isArray(p.distractors) || p.distractors.length > 20 || p.distractors.some((d) => typeof d !== 'string'))) errors.push('preset.distractors: Liste mit höchstens 20 Ablenkerzeilen (Text).');
  if (p.joins !== undefined && (!Array.isArray(p.joins) || p.joins.some((n) => !Number.isInteger(n) || n < 2))) errors.push('preset.joins: Zeilennummern (ab 2), die mit der Zeile davor einen Block bilden.');
  if (p.indent !== undefined && typeof p.indent !== 'boolean') errors.push('preset.indent: true oder false (Einrückung gehört zur Aufgabe).');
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
  // Arduino-C++ (ESP32-Labor): Schlüsselwörter und Typen
  cpp: new Set('break case char const continue default do double else enum float for if int long return short signed sizeof static switch unsigned void volatile while bool boolean byte word true false NULL nullptr String uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t size_t IRAM_ATTR static_cast hw_timer_t HIGH LOW INPUT OUTPUT INPUT_PULLUP RISING FALLING CHANGE'.split(' ')),
};
const BUILTIN = {
  python: new Set('print input len range int float str list dict set tuple abs min max sum round sorted reversed enumerate zip map filter open type isinstance bool chr ord any all divmod pow format'.split(' ')),
  javascript: new Set('console Math parseInt parseFloat Number String Array Object JSON prompt alert isNaN Boolean Date Map Set'.split(' ')),
  cpp: new Set('Serial Wire lcd pinMode digitalWrite digitalRead analogRead delay delayMicroseconds millis micros attachInterrupt ledcSetup ledcAttachPin ledcWrite ledcAttach dacWrite timerBegin timerAttachInterrupt timerAlarmWrite timerAlarmEnable timerAlarmDisable timerAlarm sprintf map constrain pinToggle lm75_read lm75_init LiquidCrystal_I2C'.split(' ')),
};

/**
 * Code in Stücke { text, cls } zerlegen: cls 'kw' Schlüsselwort, 'bi' eingebaute Funktion, 'fn' Name vor „(“,
 * 'str' Text, 'com' Kommentar, 'num' Zahl, null sonst. Zusammengesetzt ergeben die Stücke wieder den Code.
 */
export function highlightCode(src, lang = 'python') {
  const s = String(src ?? '');
  const cpp = lang === 'cpp';
  const js = lang === 'javascript' || cpp; // Kommentare und Texte wie in C
  const kwSet = KW[cpp ? 'cpp' : js ? 'javascript' : 'python'];
  const biSet = BUILTIN[cpp ? 'cpp' : js ? 'javascript' : 'python'];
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
    // C++: #include, #define … bis zum Zeilenende (<Bibliothek> als Text)
    if (cpp && c === '#' && /^[ \t]*$/.test(s.slice(s.lastIndexOf('\n', i - 1) + 1, i))) {
      const e = s.indexOf('\n', i);
      const j = e < 0 ? s.length : e;
      const lineText = s.slice(i, j);
      const m2 = /^(#\s*\w+)(\s*)(<[^>]*>)?(.*)$/.exec(lineText);
      if (m2) { push(m2[1], 'kw'); push(m2[2]); if (m2[3]) push(m2[3], 'str'); const rest2 = m2[4]; const ci = rest2.indexOf('//'); if (ci >= 0) { push(rest2.slice(0, ci)); push(rest2.slice(ci), 'com'); } else push(rest2); } else push(lineText, 'kw');
      i = j;
      continue;
    }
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
    if (c === '"' || c === "'" || (js && !cpp && c === '`')) {
      let j = i + 1;
      while (j < s.length && s[j] !== c && (c === '`' || s[j] !== '\n')) j += s[j] === '\\' ? 2 : 1;
      j = Math.min(s.length, j + 1);
      push(s.slice(i, j), 'str');
      i = j;
      continue;
    }
    if ((m = /^0[xX][0-9a-fA-F]+[uUlL]*|^0[bB][01]+|^\d[\d_]*(\.\d+)?([eE][+-]?\d+)?[uUlLfF]*|^\.\d+/.exec(rest)) && !/[\w]/.test(s[i - 1] || '')) { push(m[0], 'num'); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
      const w = m[0];
      const call = /^\s*\(/.test(s.slice(i + w.length));
      push(w, kwSet.has(w) ? 'kw' : biSet.has(w) ? 'bi' : call ? 'fn' : null);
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

// ==================== Parsons: Zeilen ordnen ====================
//
// preset.mode 'parsons': Die Schüler bekommen die Zeilen von preset.parsons (das richtige Programm) gemischt
// und ordnen sie – bei Python auch mit Einrückung (preset.indent, Vorgabe: Python ja, JavaScript nein).
// preset.distractors: Ablenkerzeilen, die nicht hineingehören. preset.joins: Zeilennummern (1-basiert, in
// preset.parsons), die mit der Zeile davor einen Block bilden. Stand: arranged [{ id, indent }].

export function parsonsIndentMode(p) {
  return typeof p?.indent === 'boolean' ? p.indent : p?.lang !== 'javascript';
}

/** Teile des Parsons-Programms → { pieces: [{ id, indent, lines: [{ text, rel }], distractor? }] } (richtige Reihenfolge, Ablenker am Ende). */
export function parsonsPieces(p) {
  const rows = String(p?.parsons ?? '').replace(/\t/g, '    ').replace(/\r/g, '').split('\n')
    .map((text, i) => ({ n: i + 1, text })).filter((r) => r.text.trim());
  const spaces = rows.map((r) => /^ */.exec(r.text)[0].length);
  const pos = spaces.filter((x) => x > 0);
  const unit = pos.length ? Math.min(...pos) : 4;
  const joins = new Set((Array.isArray(p?.joins) ? p.joins : []).map(Number));
  const pieces = [];
  rows.forEach((r, i) => {
    const level = Math.round(spaces[i] / unit);
    if (pieces.length && joins.has(r.n)) {
      const pc = pieces[pieces.length - 1];
      pc.lines.push({ text: r.text.trim(), rel: level - pc.indent });
    } else pieces.push({ id: `p${pieces.length + 1}`, indent: level, lines: [{ text: r.text.trim(), rel: 0 }] });
  });
  (Array.isArray(p?.distractors) ? p.distractors : []).map((d) => String(d ?? '')).filter((d) => d.trim()).forEach((d, k) => {
    pieces.push({ id: `d${k + 1}`, indent: 0, distractor: true, lines: d.replace(/\r/g, '').split('\n').filter((l) => l.trim()).map((l) => ({ text: l.trim(), rel: 0 })) });
  });
  return { pieces };
}

/** Gemischte Reihenfolge (immer gleich für dasselbe Programm, nie die richtige). */
export function parsonsShuffled(pieces, key = '') {
  const ids = pieces.map((x) => x.id);
  let seed = 0;
  const s = `${key}|${ids.length}|${pieces.map((x) => x.lines.map((l) => l.text).join('/')).join('|')}`;
  for (let i = 0; i < s.length; i++) seed = (seed * 31 + s.charCodeAt(i)) | 0;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  if (out.length > 1 && out.every((id, i) => id === ids[i])) out.push(out.shift());
  return out;
}

/** Programm aus der Anordnung der Schüler. */
export function parsonsCode(p, arranged) {
  const { pieces } = parsonsPieces(p);
  const by = new Map(pieces.map((x) => [x.id, x]));
  const unit = p?.lang === 'javascript' ? '  ' : '    ';
  const mode = parsonsIndentMode(p);
  const lines = (Array.isArray(arranged) ? arranged : []).flatMap((a) => {
    const pc = by.get(a?.id);
    if (!pc) return [];
    const base = mode ? Math.max(0, Number(a.indent) || 0) : pc.indent;
    return pc.lines.map((l) => unit.repeat(Math.max(0, base + l.rel)) + l.text);
  });
  return lines.length ? `${lines.join('\n')}\n` : '';
}

/**
 * Anordnung mit dem richtigen Programm vergleichen: längste gemeinsame Teilfolge (Teil + Einrückung).
 * → { ok, fraction, wrong: [ids nicht an ihrem Platz], msg }. Zu viele (Ablenker) und fehlende Teile kosten.
 */
export function parsonsCheck(p, arranged) {
  const { pieces } = parsonsPieces(p);
  const mode = parsonsIndentMode(p);
  const want = pieces.filter((x) => !x.distractor).map((x) => `${x.id}@${mode ? x.indent : '*'}`);
  const list = (Array.isArray(arranged) ? arranged : []).filter((a) => pieces.some((x) => x.id === a?.id));
  const got = list.map((a) => `${a.id}@${mode ? Math.max(0, Number(a.indent) || 0) : '*'}`);
  const n = got.length;
  const m = want.length;
  const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = got[i] === want[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const keep = new Set();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (got[i] === want[j]) { keep.add(i); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  const right = keep.size;
  const fraction = m ? right / Math.max(m, n) : 0;
  const wrong = list.filter((_, i) => !keep.has(i)).map((a) => a.id);
  const extra = list.filter((a) => a.id.startsWith('d')).length;
  const missing = want.length - list.filter((a) => a.id.startsWith('p')).length;
  const ok = right === m && n === m;
  const notes = [];
  if (!ok) {
    notes.push(`${right} von ${m} Teilen an der richtigen Stelle${mode ? ' (mit Einrückung)' : ''}.`);
    if (missing > 0) notes.push(`${missing} ${missing === 1 ? 'Teil fehlt' : 'Teile fehlen'} noch.`);
    if (extra > 0) notes.push(`${extra === 1 ? 'Ein Teil gehört' : `${extra} Teile gehören`} nicht ins Programm.`);
  }
  return { ok, fraction, wrong, msg: ok ? 'Richtig geordnet.' : notes.join(' ') };
}
