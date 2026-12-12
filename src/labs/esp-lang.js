// ==================== ESP32-LABOR: SPRACHE (Arduino-C++) ====================
//
// Liest ein Arduino-Programm (Ausschnitt aus C++, wie ihn die Sketche im Unterricht brauchen) und übersetzt es
// in JavaScript-Generatoren: Jede Anweisung meldet vorher ihre Zeile (yield n) – so laufen Einzelschritt,
// Haltepunkte, Interrupts zwischen zwei Anweisungen und die simulierte Zeit (esp-sim.js). Ohne DOM, ohne eval:
// das Übersetzte startet erst der Worker (esp-worker.js) bzw. der Test mit new Function.
//
// Unterstützt: Ganzzahltypen mit Überlauf wie auf dem ESP32 (int/long 32 Bit, uint8_t …), float/double, bool,
// char, Felder (mehrdimensional, Initialisierer), Zeiger (&x, *p, p[i], Zeiger auf Felder), Referenzparameter,
// enum, const, static (auch lokal), Funktionen (auch vor der Definition aufrufbar wie in der Arduino-IDE,
// Vorgabewerte), if/else, while, do, for, switch, break/continue/return, ?:, Komma in for, Casts, sizeof,
// String (Arduino), #define (auch mit Parametern), #include der bekannten Bibliotheken.
// Nicht: struct/class/typedef, Templates, new/delete, goto, std::.

export class CError extends Error {
  constructor(msg, line = 0, col = 0) { super(msg); this.line = line; this.col = col; }
}

// ---------- Typen ----------
const ty = (k, o = {}) => Object.freeze({ k, ...o });
export const T = {
  void: ty('void', { name: 'void' }),
  bool: ty('int', { bits: 1, s: false, bool: true, name: 'bool' }),
  char: ty('int', { bits: 8, s: true, ch: true, name: 'char' }),
  i8: ty('int', { bits: 8, s: true, name: 'int8_t' }),
  u8: ty('int', { bits: 8, s: false, name: 'uint8_t' }),
  i16: ty('int', { bits: 16, s: true, name: 'int16_t' }),
  u16: ty('int', { bits: 16, s: false, name: 'uint16_t' }),
  i32: ty('int', { bits: 32, s: true, name: 'int' }),
  u32: ty('int', { bits: 32, s: false, name: 'unsigned int' }),
  i64: ty('int', { bits: 64, s: true, name: 'long long' }),
  u64: ty('int', { bits: 64, s: false, name: 'unsigned long long' }),
  f32: ty('float', { bits: 32, name: 'float' }),
  f64: ty('float', { bits: 64, name: 'double' }),
  lit: ty('lit', { name: 'const char*' }), // Textkonstante (im Programm: Byte-Text)
  str: ty('obj', { cls: 'String', name: 'String' }),
  fn: ty('fn', { name: 'Funktion' }),
  nul: ty('null', { name: 'NULL' }),
};
const ptrTo = (to) => ty('ptr', { to, name: `${to.name}*` });
const arrOf = (of, n) => ty('arr', { of, n, name: `${of.name}[${n ?? ''}]` });
const refTo = (to) => ty('ref', { to, name: `${to.name}&` });
const objT = (cls) => ty('obj', { cls, name: cls });
const isInt = (t) => t.k === 'int';
const isNum = (t) => t.k === 'int' || t.k === 'float';
const isFloat = (t) => t.k === 'float';
const isCharSeq = (t) => t.k === 'lit' || ((t.k === 'ptr' || t.k === 'arr') && (t.to || t.of)?.k === 'int' && (t.to || t.of).bits === 8);

const TYPE_WORDS = {
  void: T.void, bool: T.bool, boolean: T.bool, byte: T.u8, word: T.u16, float: T.f32, double: T.f64,
  int8_t: T.i8, uint8_t: T.u8, int16_t: T.i16, uint16_t: T.u16, int32_t: T.i32, uint32_t: T.u32, int64_t: T.i64, uint64_t: T.u64,
  size_t: T.u32, String: T.str,
};
const SPEC_WORDS = new Set(['const', 'volatile', 'static', 'unsigned', 'signed', 'short', 'long', 'int', 'char', 'inline', 'extern', 'IRAM_ATTR', 'ARDUINO_ISR_ATTR', 'register', 'constexpr']);
/** Klassen der Bibliotheken: Name → #include, das sie bringt. */
const CLASSES = { LiquidCrystal_I2C: 'LiquidCrystal_I2C.h', hw_timer_t: null, portMUX_TYPE: null };
const UNSUPPORTED_WORDS = { struct: 'struct', class: 'class', typedef: 'typedef', union: 'union', template: 'Templates', new: 'new', delete: 'delete', goto: 'goto', namespace: 'namespace', using: 'using', try: 'try/catch', throw: 'throw' };

/** Größe in Byte (sizeof) wie auf dem ESP32. */
function sizeOf(t) {
  if (t.k === 'int') return t.bool ? 1 : t.bits / 8;
  if (t.k === 'float') return t.bits / 8;
  if (t.k === 'ptr' || t.k === 'lit' || t.k === 'null') return 4;
  if (t.k === 'arr') return (t.n ?? 0) * sizeOf(t.of);
  if (t.k === 'obj') return t.cls === 'String' ? 12 : 4;
  return 1;
}

// ---------- Text → Bytes ----------
/** Quelltext ist UTF-8: „ä“ wird wie beim echten Compiler zu zwei Bytes (Byte-Text: je Zeichen ein Byte). */
function utf8Bytes(s) {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out += ch;
    else for (const b of new TextEncoder().encode(ch)) out += String.fromCharCode(b);
  }
  return out;
}

// ---------- Datei für die Arduino IDE ----------
const INO_HEAD = '// Aus dem ESP32-Labor (LearningModules)';
const INO_END = '// ---------- ab hier dein Programm ----------';
/** Bibliotheken, die in der Arduino IDE eigens installiert sein müssen. */
const INO_LIBS = { 'LiquidCrystal_I2C.h': 'LiquidCrystal_I2C (Bibliotheksverwalter)', 'esp32CarrierBoard.h': 'ESP32_Carrier_Board (github.com/feslehrer/ESP32_Carrier_Board als .ZIP hinzufügen)' };
// Das Labor versteht die Befehle des ESP32-Cores 2 und 3; in der IDE gibt es ab Core 3 nur noch die neuen. Für Sketche
// mit den alten Befehlen kommt die Umsetzung mit in die Datei (Core 2: #if lässt sie weg).
const INO_PWM = `// PWM-Befehle mit Kanal (ledcSetup, ledcAttachPin ...) auch für ESP32-Core 3
#if ESP_ARDUINO_VERSION_MAJOR >= 3
struct LmPwm { uint32_t freq = 1000; uint8_t bits = 8; int pin = -1; uint32_t duty = 0; };
LmPwm lmPwm[16];
uint32_t ledcSetup(uint8_t ch, uint32_t freq, uint8_t bits) {
  LmPwm &p = lmPwm[ch & 15];
  p.freq = freq;
  p.bits = bits;
  if (p.pin >= 0) ledcChangeFrequency(p.pin, freq, bits);
  return freq;
}
void ledcAttachPin(uint8_t pin, uint8_t ch) {
  LmPwm &p = lmPwm[ch & 15];
  p.pin = pin;
  ledcAttachChannel(pin, p.freq, p.bits, ch);
  ledcWriteChannel(ch, p.duty);
}
void ledcDetachPin(uint8_t pin) {
  for (LmPwm &p : lmPwm) if (p.pin == pin) p.pin = -1;
  ledcDetach(pin);
}
void lmWrite(uint8_t ch, uint32_t duty) {
  lmPwm[ch & 15].duty = duty;
  if (lmPwm[ch & 15].pin >= 0) ledcWriteChannel(ch, duty);
}
uint32_t lmTone(uint8_t ch, uint32_t freq) { return lmPwm[ch & 15].pin < 0 ? 0 : ledcWriteTone(lmPwm[ch & 15].pin, freq); }
uint32_t lmRead(uint8_t ch) { return lmPwm[ch & 15].pin < 0 ? 0 : ledcRead(lmPwm[ch & 15].pin); }
uint32_t lmReadFreq(uint8_t ch) { return lmPwm[ch & 15].pin < 0 ? 0 : ledcReadFreq(lmPwm[ch & 15].pin); }
#define ledcWrite lmWrite
#define ledcWriteTone lmTone
#define ledcRead lmRead
#define ledcReadFreq lmReadFreq
#endif`;
const INO_TIMER = `// Timer-Befehle mit Nummer und Teiler (timerBegin(0, 80, true), timerAlarmWrite ...) auch für ESP32-Core 3
#if ESP_ARDUINO_VERSION_MAJOR >= 3
struct LmTimer { hw_timer_t *t = NULL; uint64_t wert = 0; bool neu = false; };
LmTimer lmTimer[4];
hw_timer_t *timerBegin(uint8_t nr, uint16_t teiler, bool) {
  lmTimer[nr & 3].t = timerBegin((uint32_t)(80000000UL / teiler));
  return lmTimer[nr & 3].t;
}
void timerAttachInterrupt(hw_timer_t *t, void (*isr)(), bool) { timerAttachInterrupt(t, isr); }
void timerAlarmWrite(hw_timer_t *t, uint64_t wert, bool neu) {
  for (LmTimer &q : lmTimer) if (q.t == t) { q.wert = wert; q.neu = neu; }
}
void timerAlarmEnable(hw_timer_t *t) {
  for (LmTimer &q : lmTimer) if (q.t == t) timerAlarm(t, q.wert, q.neu, 0);
}
void timerAlarmDisable(hw_timer_t *t) { timerAlarm(t, UINT64_MAX, false, 0); }
#endif`;
/** Programm ohne den Vorspann einer früher gespeicherten Datei. */
const inoBody = (src) => {
  const e = src.startsWith(INO_HEAD) ? src.indexOf(INO_END) : -1;
  return e < 0 ? src : src.slice(e + INO_END.length).replace(/^\n+/, '');
};
/**
 * Sketch als .ino: { name, text }. Davor steht, welches Board und welche Bibliotheken die IDE braucht, und bei alten
 * PWM-/Timer-Befehlen die Umsetzung für Core 3. Der Name enthält Datum und Uhrzeit: zwei Dateien heißen nie gleich –
 * „sketch (1).ino“ ist für die IDE kein gültiger Name.
 */
export function sketchFile(code, now = new Date()) {
  const p2 = (n) => String(n).padStart(2, '0');
  const name = `Sketch_${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}.ino`;
  let src = inoBody(String(code ?? '').replace(/\r\n?/g, '\n'));
  if (!src.endsWith('\n')) src += '\n';
  const bare = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, '');
  const libs = Object.entries(INO_LIBS).filter(([inc]) => new RegExp(`^\\s*#\\s*include\\s*[<"]${inc.replace('.', '\\.')}[>"]`, 'm').test(bare)).map(([, t]) => t);
  const head = [INO_HEAD, '// Arduino IDE: Werkzeuge > Board > esp32 > ESP32 PICO-D4 (Carrier-Board), Port wählen, hochladen', ...libs.map((t) => `// Bibliothek: ${t}`)];
  const pwm = /\bledc(Setup|AttachPin|DetachPin)\s*\(/.test(bare);
  const timer = /\btimerAlarm(Write|Enable|Disable)\s*\(|\btimerBegin\s*\([^;]*,/.test(bare);
  if (/\bledcAttach(Channel)?\s*\(|\btimerAlarm\s*\(/.test(bare)) head.push('// Braucht das Board-Paket esp32 ab Version 3');
  if (pwm) head.push('', INO_PWM);
  if (timer) head.push('', INO_TIMER);
  return { name, text: `${head.join('\n')}\n\n${INO_END}\n\n${src}` };
}

// ---------- Lexer mit Präprozessor ----------
const OPS = ['>>=', '<<=', '...', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '::',
  '+', '-', '*', '/', '%', '<', '>', '=', '!', '~', '&', '|', '^', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}'];

/** Bekannte Bibliotheken: #include → was sie mitbringen. */
export const LIBS = {
  'Arduino.h': {}, 'stdio.h': {}, 'stdlib.h': {}, 'string.h': {}, 'math.h': {}, 'stdint.h': {}, 'stdbool.h': {}, 'cstdint': {}, 'cmath': {}, 'cstring': {},
  'Wire.h': { wire: true },
  'LiquidCrystal_I2C.h': { wire: true, lcd: true },
  'esp32CarrierBoard.h': { wire: true, carrier: true },
};
const LIB_LATER = { 'DHT.h': 'Der DHT11 sitzt nicht auf dem Carrier-Board – er kommt in einer späteren Stufe des Labors.', 'Stepper.h': 'Schrittmotoren kommen in einer späteren Stufe des Labors.' };

/** Makros, die esp32CarrierBoard.h (Bibliothek von R. Rahm) festlegt. */
const CARRIER_MACROS = {
  PRESS: 'LOW', DEBOUNCETIME: '50', TASTERPINS: '{5,23,19,18}', PINANZAHL: '4', SensorAdresse: '0x48', eee895Adresse: '0x5E',
  D0: '9', D1: '10', D2: '14', D3: '4', D4: '33', D5: '15', D6: '13', D7: '32', D8: '2', D9: '27', D10: '5', D11: '23', D12: '19', D13: '18',
  A0: '38', A1: '37', A2: '35', A3: '34', A4: '36', A5: '39', LED_BUILDIN: '12',
};

function lex(src) {
  const toks = [];
  const macros = new Map();
  const includes = [];
  const warnings = [];
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  // Wieder eingefügte .ino (sketchFile): Vorspann überlesen, die Zeilennummern bleiben
  const inoEnd = lines[0] === INO_HEAD ? lines.indexOf(INO_END) : -1;
  for (let i = 0; i < inoEnd; i++) lines[i] = '';
  // Zeilen mit \ am Ende zusammenfügen (Zeilennummer der ersten Zeile)
  let inComment = false;
  const raw = []; // { text, line }
  for (let i = 0; i < lines.length; i++) {
    let text = lines[i];
    const line = i + 1;
    while (/\\\s*$/.test(text) && i + 1 < lines.length) { text = text.replace(/\\\s*$/, ' ') + lines[++i]; }
    raw.push({ text, line });
  }
  const defineFrom = (name, body, params, line) => {
    const sub = [];
    tokenizeLine(body, line, sub, true);
    macros.set(name, { params, body: sub });
  };
  for (const { text, line } of raw) {
    let t = text;
    if (!inComment && /^\s*#/.test(t)) {
      const d = t.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').trim();
      let m;
      if ((m = /^#\s*include\s*[<"]([^>"]+)[>"]/.exec(d))) {
        const name = m[1].trim();
        if (LIB_LATER[name]) throw new CError(`#include <${name}>: ${LIB_LATER[name]}`, line);
        if (!LIBS[name]) throw new CError(`Die Bibliothek <${name}> gibt es im ESP32-Labor nicht.`, line);
        includes.push(name);
        if (LIBS[name].carrier) for (const [k, v] of Object.entries(CARRIER_MACROS)) defineFrom(k, v, null, line);
      } else if ((m = /^#\s*define\s+([A-Za-z_]\w*)(\(([^)]*)\))?\s*(.*)$/.exec(d))) {
        const params = m[2] ? m[3].split(',').map((p) => p.trim()).filter(Boolean) : null;
        defineFrom(m[1], m[4] || '', params, line);
      } else if ((m = /^#\s*undef\s+([A-Za-z_]\w*)/.exec(d))) {
        macros.delete(m[1]);
      } else if (/^#\s*(pragma|ifndef|ifdef|endif|if|else|elif|error|warning|line)\b/.test(d) || d === '#') {
        if (/^#\s*(if|ifdef|ifndef|elif|else)\b/.test(d)) warnings.push({ line, msg: `${d.split(/\s/)[0]} wird im Labor nicht ausgewertet (Zeile zählt immer mit).` });
      } else throw new CError(`Unbekannte Präprozessor-Anweisung: ${d}`, line);
      continue;
    }
    inComment = tokenizeLine(t, line, toks, false, inComment);
  }
  toks.push({ t: 'eof', v: '', line: raw.length ? raw[raw.length - 1].line : 1, col: 0 });
  return { toks: expand(toks, macros), includes, warnings };
}

/** Eine Zeile in Tokens; liefert, ob ein Blockkommentar offen bleibt. */
function tokenizeLine(s, line, out, isMacro, inComment = false) {
  let i = 0;
  while (i < s.length) {
    if (inComment) {
      const e = s.indexOf('*/', i);
      if (e < 0) return true;
      i = e + 2;
      inComment = false;
      continue;
    }
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\f' || c === '\v') { i++; continue; }
    if (s.startsWith('//', i)) break;
    if (s.startsWith('/*', i)) { inComment = true; i += 2; continue; }
    const col = i + 1;
    let m;
    const rest = s.slice(i);
    if ((m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|\d+\.\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+|\d+)([uUlLfF]*)/.exec(rest))) {
      out.push({ t: 'num', v: m[1], suf: m[2].toLowerCase(), line, col });
      i += m[0].length;
      if (/^[A-Za-z_]/.test(s[i] || '')) throw new CError(`Ungültige Zahl: ${m[0]}${s[i]}`, line, col);
      continue;
    }
    if ((m = /^[A-Za-z_]\w*/.exec(rest))) { out.push({ t: 'id', v: m[0], line, col }); i += m[0].length; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let val = '';
      while (j < s.length && s[j] !== c) {
        if (s[j] === '\\') {
          const e = s[j + 1];
          j += 2;
          const simple = { n: '\n', t: '\t', r: '\r', 0: '\0', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', v: '\v', '?': '?' };
          if (e === 'x') {
            const hm = /^[0-9a-fA-F]+/.exec(s.slice(j));
            if (!hm) throw new CError('\\x ohne Hex-Ziffern', line, j);
            val += String.fromCharCode(parseInt(hm[0], 16) & 255);
            j += hm[0].length;
          } else if (/[0-7]/.test(e)) {
            const om = /^[0-7]{0,2}/.exec(s.slice(j));
            val += String.fromCharCode(parseInt(e + om[0], 8) & 255);
            j += om[0].length;
          } else if (simple[e] !== undefined) val += simple[e];
          else val += e;
        } else {
          const cp = s.codePointAt(j);
          const ch = String.fromCodePoint(cp);
          val += utf8Bytes(ch);
          j += ch.length;
        }
      }
      if (j >= s.length) throw new CError(c === '"' ? 'Text ohne schließendes "' : "Zeichen ohne schließendes '", line, col);
      out.push({ t: c === '"' ? 'str' : 'chr', v: val, line, col });
      i = j + 1;
      continue;
    }
    if (c === '#' && isMacro) { i++; continue; }
    const op = OPS.find((o) => s.startsWith(o, i));
    if (!op) throw new CError(`Unerwartetes Zeichen „${c}“`, line, col);
    out.push({ t: 'op', v: op, line, col });
    i += op.length;
  }
  return inComment;
}

/** Makros einsetzen (die Zeile des Aufrufs bleibt). */
function expand(toks, macros, depth = 0, active = new Set()) {
  if (!macros.size) return toks;
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    const mac = tk.t === 'id' && !active.has(tk.v) ? macros.get(tk.v) : null;
    if (!mac) { out.push(tk); continue; }
    if (depth > 30) throw new CError('Makros zu tief verschachtelt', tk.line, tk.col);
    let body = mac.body;
    if (mac.params) {
      if (toks[i + 1]?.v !== '(') { out.push(tk); continue; }
      const args = [[]];
      let lvl = 0;
      let j = i + 2;
      for (; j < toks.length; j++) {
        const v = toks[j].t === 'op' ? toks[j].v : null;
        if (v === '(' || v === '[' || v === '{') lvl++;
        if (v === ')' || v === ']' || v === '}') { if (lvl === 0 && v === ')') break; lvl--; }
        if (v === ',' && lvl === 0) { args.push([]); continue; }
        args[args.length - 1].push(toks[j]);
      }
      if (j >= toks.length) throw new CError(`Makro ${tk.v}: ) fehlt`, tk.line, tk.col);
      body = body.flatMap((b) => {
        const k = b.t === 'id' ? mac.params.indexOf(b.v) : -1;
        return k >= 0 ? args[k] || [] : [b];
      });
      i = j;
    }
    const inner = expand(body.map((b) => ({ ...b, line: tk.line, col: tk.col })), macros, depth + 1, new Set([...active, tk.v]));
    out.push(...inner);
  }
  return out;
}

// ---------- Parser ----------
function parse(toks) {
  let p = 0;
  const enums = new Set(); // Namen von enum-Typen
  const peek = (o = 0) => toks[Math.min(p + o, toks.length - 1)];
  const next = () => toks[p++];
  const is = (v, o = 0) => { const t = peek(o); return (t.t === 'op' || t.t === 'id') && t.v === v; };
  const err = (msg, tk = peek()) => new CError(msg, tk.line, tk.col);
  const expect = (v, what) => {
    if (!is(v)) {
      const tk = peek();
      const got = tk.t === 'eof' ? 'Ende des Programms' : `„${tk.v}“`;
      if (v === ';') throw err(`; fehlt${what ? ` ${what}` : ''} (gefunden: ${got})`, toks[p - 1] && tk.line !== toks[p - 1].line ? toks[p - 1] : tk);
      throw err(`„${v}“ erwartet${what ? ` ${what}` : ''}, gefunden: ${got}`);
    }
    return next();
  };
  const ident = (what = 'Name') => {
    const tk = peek();
    if (tk.t !== 'id') throw err(`${what} erwartet, gefunden: ${tk.t === 'eof' ? 'Ende' : `„${tk.v}“`}`);
    return next().v;
  };

  const typeStart = (o = 0) => {
    const tk = peek(o);
    if (tk.t !== 'id') return false;
    return SPEC_WORDS.has(tk.v) || TYPE_WORDS[tk.v] !== undefined || CLASSES[tk.v] !== undefined || enums.has(tk.v) || tk.v === 'enum' || tk.v === 'auto';
  };

  /** Typangabe (ohne Deklarator) → { t, isConst, isStatic, isVolatile, isr }. */
  function specifiers() {
    const tk0 = peek();
    let words = [];
    let base = null;
    let isConst = false; let isStatic = false; let isVolatile = false; let isr = false;
    for (;;) {
      const tk = peek();
      if (tk.t !== 'id') break;
      const v = tk.v;
      if (UNSUPPORTED_WORDS[v]) throw err(`${UNSUPPORTED_WORDS[v]} wird im ESP32-Labor nicht unterstützt.`);
      if (v === 'const' || v === 'constexpr') { isConst = true; next(); continue; }
      if (v === 'volatile') { isVolatile = true; next(); continue; }
      if (v === 'static') { isStatic = true; next(); continue; }
      if (v === 'inline' || v === 'extern' || v === 'register') { next(); continue; }
      if (v === 'IRAM_ATTR' || v === 'ARDUINO_ISR_ATTR') { isr = true; next(); continue; }
      if (['unsigned', 'signed', 'short', 'long', 'int', 'char'].includes(v)) { if (base) break; words.push(v); next(); continue; }
      if (v === 'enum') {
        if (base || words.length) break;
        next();
        const name = ident('Name des enum');
        if (is('{')) throw err('enum mit {…} bitte außerhalb von Funktionen festlegen.');
        base = T.i32;
        void name;
        continue;
      }
      if (v === 'auto') throw err('auto wird im ESP32-Labor nicht unterstützt – bitte den Typ angeben.');
      if (!base && !words.length && (TYPE_WORDS[v] || enums.has(v))) { base = TYPE_WORDS[v] || T.i32; next(); continue; }
      if (!base && !words.length && CLASSES[v] !== undefined) { base = objT(v); next(); continue; }
      break;
    }
    if (words.length) {
      if (base) throw err('Ungültige Typangabe', tk0);
      const has = (w) => words.includes(w);
      const longs = words.filter((w) => w === 'long').length;
      const uns = has('unsigned');
      if (has('char')) base = uns ? T.u8 : has('signed') ? T.i8 : T.char;
      else if (has('short')) base = uns ? T.u16 : T.i16;
      else if (longs >= 2) base = uns ? T.u64 : T.i64;
      else base = uns ? T.u32 : T.i32;
    }
    if (!base) throw err('Typ erwartet', tk0);
    // „void IRAM_ATTR isr()“: Attribut nach dem Typ
    while (is('IRAM_ATTR') || is('ARDUINO_ISR_ATTR')) { next(); isr = true; }
    return { t: base, isConst, isStatic, isVolatile, isr, line: tk0.line };
  }

  /** Deklarator: * … Name [n]… → { name, t, dims: [Ausdruck|null], ref } */
  function declarator(base, needName = true) {
    let t = base;
    let ref = false;
    while (is('*') || is('const')) { if (next().v === '*') t = ptrTo(t); }
    if (is('&')) { next(); ref = true; }
    const tk = peek();
    let name = null;
    if (tk.t === 'id' && !typeStart()) name = next().v;
    else if (needName) throw err(`Name erwartet, gefunden: ${tk.t === 'eof' ? 'Ende' : `„${tk.v}“`}`);
    const dims = [];
    while (is('[')) {
      next();
      dims.push(is(']') ? null : expr());
      expect(']');
    }
    return { name, t, dims, ref, line: tk.line, col: tk.col };
  }

  function program() {
    const items = [];
    while (peek().t !== 'eof') {
      if (is(';')) { next(); continue; }
      const tk = peek();
      if (is('enum')) {
        // enum Name { A, B = 5 } [var];
        if (peek(2).v === '{' || peek(1).v === '{') {
          next();
          const name = peek().t === 'id' ? next().v : null;
          if (is('class') || is('struct')) throw err('enum class wird nicht unterstützt – bitte nur enum.');
          expect('{');
          const list = [];
          while (!is('}')) {
            const ln = peek();
            const n = ident('Name im enum');
            let val = null;
            if (is('=')) { next(); val = assign(); }
            list.push({ name: n, val, line: ln.line });
            if (!is('}')) expect(',', 'im enum');
          }
          next();
          if (name) enums.add(name);
          items.push({ k: 'enum', name, list, line: tk.line });
          if (peek().t === 'id') {
            const d = declarator(T.i32);
            items.push({ k: 'gdecl', spec: { t: T.i32 }, decls: [initDecl(d)], line: tk.line });
          }
          expect(';', 'nach dem enum');
          continue;
        }
      }
      if (!typeStart()) {
        if (tk.t === 'id' && UNSUPPORTED_WORDS[tk.v]) throw err(`${UNSUPPORTED_WORDS[tk.v]} wird im ESP32-Labor nicht unterstützt.`);
        if (tk.t === 'id' && peek(1).t === 'id') throw err(`Unbekannter Typ „${tk.v}“${tk.v === 'DHT' ? ' (DHT11 kommt in einer späteren Stufe)' : ''}`);
        if (tk.t === 'id' && peek(1).v === '(') throw err(`Anweisung außerhalb einer Funktion: „${tk.v}(…)“ gehört in setup() oder loop().`);
        throw err(`Deklaration erwartet, gefunden: „${tk.v}“`);
      }
      const spec = specifiers();
      const d = declarator(spec.t);
      if (is('(') && !d.dims.length && (spec.t.k !== 'obj' || spec.t.cls === 'String' || d.t.k === 'ptr')) {
        // Funktion oder Objekt mit Konstruktor? Objekt: Klasse + (Werte); Funktion: (Typ Name, …) oder () / (void)
        if (spec.t.k === 'obj' && spec.t.cls !== 'String' && d.t.k !== 'ptr') { /* unten: Objekt */ } else {
          next();
          const params = [];
          if (is('void') && peek(1).v === ')') next();
          while (!is(')')) {
            const ps = specifiers();
            const pd = declarator(ps.t, false);
            let pt = pd.t;
            if (pd.dims.length) { for (let i = pd.dims.length - 1; i >= 1; i--) pt = arrOf(pt, null); pt = ptrTo(pt); }
            let def = null;
            if (is('=')) { next(); def = assign(); }
            // int a[][2]: innere Größen sind Ausdrücke – der Prüfer rechnet sie aus (inner)
            params.push({ name: pd.name, t: pd.ref ? refTo(pt) : pt, isConst: ps.isConst, def, line: pd.line, inner: pd.dims.length > 1 ? { base: pd.t, dims: pd.dims.slice(1) } : null });
            if (!is(')')) expect(',', 'zwischen den Parametern');
          }
          next();
          if (is(';')) { next(); items.push({ k: 'proto', name: d.name, ret: d.t, params, line: d.line }); continue; }
          if (!is('{')) throw err('{ erwartet (Rumpf der Funktion)');
          const body = block();
          items.push({ k: 'func', name: d.name, ret: d.t, params, body, isr: spec.isr, line: d.line, endLine: toks[p - 1].line });
          continue;
        }
      }
      const decls = [initDecl(d)];
      while (is(',')) { next(); decls.push(initDecl(declarator(spec.t))); }
      expect(';', 'nach der Deklaration');
      items.push({ k: 'gdecl', spec, decls, line: tk.line });
    }
    return { items, enums };
  }

  function initDecl(d) {
    let init = null; let ctor = null;
    if (is('=')) { next(); init = is('{') ? initList() : assign(); }
    else if (is('(')) { next(); ctor = []; while (!is(')')) { ctor.push(assign()); if (!is(')')) expect(','); } next(); }
    else if (is('{')) init = initList();
    return { ...d, init, ctor };
  }

  function initList() {
    const tk = expect('{');
    const items = [];
    while (!is('}')) {
      items.push(is('{') ? initList() : assign());
      if (!is('}')) expect(',', 'in der Liste');
    }
    next();
    return { k: 'list', items, line: tk.line };
  }

  function block() {
    const tk = expect('{');
    const body = [];
    while (!is('}')) {
      if (peek().t === 'eof') throw err('} fehlt (Ende des Programms erreicht)', tk);
      body.push(statement());
    }
    next();
    return { k: 'block', body, line: tk.line };
  }

  function statement() {
    const tk = peek();
    const line = tk.line;
    if (is('{')) return block();
    if (is(';')) { next(); return { k: 'empty', line }; }
    if (tk.t === 'id') {
      switch (tk.v) {
        case 'if': {
          next(); expect('(', 'nach if');
          const c = expr(); expect(')', 'nach der Bedingung');
          const a = statement();
          let b = null;
          if (is('else')) { next(); b = statement(); }
          return { k: 'if', c, a, b, line };
        }
        case 'while': { next(); expect('(', 'nach while'); const c = expr(); expect(')', 'nach der Bedingung'); return { k: 'while', c, body: statement(), line }; }
        case 'do': {
          next(); const body = statement();
          if (!is('while')) throw err('while erwartet (do … while)');
          next(); expect('('); const c = expr(); expect(')'); expect(';', 'nach do … while(…)');
          return { k: 'do', c, body, line };
        }
        case 'for': {
          next(); expect('(', 'nach for');
          let init = null;
          if (!is(';')) init = typeStart() ? localDecl(false) : { k: 'expr', e: expr(), line };
          expect(';', 'in for( ; ; )');
          const c = is(';') ? null : expr();
          expect(';', 'in for( ; ; )');
          const inc = is(')') ? null : expr();
          expect(')', 'nach for( ; ; )');
          return { k: 'for', init, c, inc, body: statement(), line };
        }
        case 'switch': {
          next(); expect('('); const c = expr(); expect(')');
          const bt = expect('{');
          const cases = [];
          let cur = null;
          while (!is('}')) {
            if (peek().t === 'eof') throw err('} fehlt (switch)', bt);
            if (is('case')) { const ct = next(); const v = cond(); expect(':', 'nach case'); cur = { v, body: [], line: ct.line }; cases.push(cur); continue; }
            if (is('default')) { const ct = next(); expect(':', 'nach default'); cur = { v: null, body: [], line: ct.line }; cases.push(cur); continue; }
            if (!cur) throw err('Im switch zuerst case … : schreiben');
            cur.body.push(statement());
          }
          next();
          return { k: 'switch', c, cases, line };
        }
        case 'break': next(); expect(';', 'nach break'); return { k: 'break', line };
        case 'continue': next(); expect(';', 'nach continue'); return { k: 'continue', line };
        case 'return': { next(); const e = is(';') ? null : expr(); expect(';', 'nach return'); return { k: 'return', e, line }; }
        case 'else': throw err('else ohne passendes if');
        case 'case': case 'default': throw err(`${tk.v} außerhalb von switch`);
        default: break;
      }
      if (UNSUPPORTED_WORDS[tk.v]) throw err(`${UNSUPPORTED_WORDS[tk.v]} wird im ESP32-Labor nicht unterstützt.`);
      // Deklaration: Typ gefolgt von Name/*/&  (nicht: Funktions-Cast wie int(x))
      if (typeStart() && !(TYPE_WORDS[tk.v] && peek(1).v === '(' ) && !(CLASSES[tk.v] !== undefined && peek(1).v === '(')) {
        const s = localDecl(true);
        return s;
      }
      if (tk.t === 'id' && peek(1).t === 'id' && !['else'].includes(peek(1).v)) throw err(`Unbekannter Typ „${tk.v}“`);
    }
    const e = expr();
    expect(';', 'nach der Anweisung');
    return { k: 'expr', e, line };
  }

  function localDecl(needSemi) {
    const tk = peek();
    const spec = specifiers();
    const decls = [initDecl(declarator(spec.t))];
    while (is(',')) { next(); decls.push(initDecl(declarator(spec.t))); }
    if (needSemi) expect(';', 'nach der Deklaration');
    return { k: 'decl', spec, decls, line: tk.line };
  }

  // Ausdrücke
  function expr() {
    const tk = peek();
    const first = assign();
    if (!is(',')) return first;
    const list = [first];
    while (is(',')) { next(); list.push(assign()); }
    return { k: 'comma', list, line: tk.line, col: tk.col };
  }
  const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
  function assign() {
    const tk = peek();
    const a = cond();
    if (peek().t === 'op' && ASSIGN_OPS.has(peek().v)) {
      const op = next().v;
      const b = is('{') ? initList() : assign();
      return { k: 'asg', op, a, b, line: tk.line, col: tk.col };
    }
    return a;
  }
  function cond() {
    const tk = peek();
    const c = binary(0);
    if (!is('?')) return c;
    next();
    const a = expr();
    expect(':', 'im Ausdruck … ? … : …');
    const b = assign();
    return { k: 'cond', c, a, b, line: tk.line, col: tk.col };
  }
  const PREC = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '<=', '>', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
  function binary(level) {
    if (level >= PREC.length) return unary();
    let a = binary(level + 1);
    while (peek().t === 'op' && PREC[level].includes(peek().v)) {
      const tk = next();
      const b = binary(level + 1);
      a = { k: 'bin', op: tk.v, a, b, line: tk.line, col: tk.col };
    }
    return a;
  }
  function typeName() {
    const spec = specifiers();
    let t = spec.t;
    while (is('*')) { next(); t = ptrTo(t); }
    return t;
  }
  function unary() {
    const tk = peek();
    if (tk.t === 'op') {
      if (tk.v === '++' || tk.v === '--') { next(); return { k: 'pre', op: tk.v, a: unary(), line: tk.line, col: tk.col }; }
      if (['-', '+', '!', '~', '*', '&'].includes(tk.v)) { next(); return { k: 'un', op: tk.v, a: unary(), line: tk.line, col: tk.col }; }
      if (tk.v === '(' && typeStart(1)) {
        // Cast (Typ) Ausdruck – außer Funktions-Cast „(int(x))“, der unten als Klammer läuft
        const save = p;
        next();
        const t = typeName();
        if (is(')')) { next(); return { k: 'cast', t, a: unary(), line: tk.line, col: tk.col }; }
        p = save;
      }
    }
    if (tk.t === 'id' && tk.v === 'sizeof') {
      next();
      if (is('(') && typeStart(1)) { next(); const t = typeName(); while (is('[')) { next(); const n = expr(); expect(']'); void n; } expect(')'); return { k: 'sizeofT', t, line: tk.line, col: tk.col }; }
      return { k: 'sizeofE', a: unary(), line: tk.line, col: tk.col };
    }
    return postfix(primary());
  }
  function postfix(a) {
    for (;;) {
      const tk = peek();
      if (is('[')) { next(); const i = expr(); expect(']', 'nach dem Index'); a = { k: 'idx', a, i, line: tk.line, col: tk.col }; continue; }
      if (is('(')) {
        next();
        const args = [];
        while (!is(')')) { args.push(assign()); if (!is(')')) expect(',', 'zwischen den Argumenten'); }
        next();
        a = { k: 'call', f: a, args, line: a.line, col: a.col };
        continue;
      }
      if (is('.') || is('->')) { next(); const name = ident('Name nach .'); a = { k: 'mem', a, name, arrow: tk.v === '->', line: tk.line, col: tk.col }; continue; }
      if (is('++') || is('--')) { next(); a = { k: 'post', op: tk.v, a, line: tk.line, col: tk.col }; continue; }
      if (is('::')) throw err('„::“ wird im ESP32-Labor nicht unterstützt.');
      return a;
    }
  }
  function primary() {
    const tk = peek();
    if (tk.t === 'num') { next(); return { k: 'num', v: tk.v, suf: tk.suf, line: tk.line, col: tk.col }; }
    if (tk.t === 'chr') { next(); return { k: 'chr', v: tk.v, line: tk.line, col: tk.col }; }
    if (tk.t === 'str') {
      let v = '';
      while (peek().t === 'str') v += next().v;
      return { k: 'str', v, line: tk.line, col: tk.col };
    }
    if (tk.t === 'op' && tk.v === '(') { next(); const e = expr(); expect(')', 'schließende Klammer'); return { ...e, paren: true }; }
    if (tk.t === 'op' && tk.v === '{') return initList();
    if (tk.t === 'id') {
      if (tk.v === 'static_cast' || tk.v === 'reinterpret_cast' || tk.v === 'const_cast') {
        next(); expect('<'); const t = typeName(); expect('>'); expect('('); const a = expr(); expect(')');
        return { k: 'cast', t, a, line: tk.line, col: tk.col };
      }
      if (UNSUPPORTED_WORDS[tk.v]) throw err(`${UNSUPPORTED_WORDS[tk.v]} wird im ESP32-Labor nicht unterstützt.`);
      // Funktions-Cast: int(x), float(x), byte(x), String(x)
      if ((TYPE_WORDS[tk.v] || ['int', 'char', 'long', 'unsigned', 'short'].includes(tk.v)) && peek(1).v === '(') {
        next();
        const t = tk.v === 'String' ? T.str : TYPE_WORDS[tk.v] || { int: T.i32, char: T.char, long: T.i32, unsigned: T.u32, short: T.i16 }[tk.v];
        next();
        const args = [];
        while (!is(')')) { args.push(assign()); if (!is(')')) expect(','); }
        next();
        if (t === T.str) return { k: 'strnew', args, line: tk.line, col: tk.col };
        if (args.length !== 1) throw err(`${tk.v}(…) braucht genau einen Wert`, tk);
        return { k: 'cast', t, a: args[0], line: tk.line, col: tk.col };
      }
      next();
      return { k: 'id', name: tk.v, line: tk.line, col: tk.col };
    }
    if (tk.t === 'eof') throw err('Unerwartetes Ende des Programms');
    throw err(`Unerwartet: „${tk.v}“`);
  }

  return program();
}

// ---------- Bekannte Namen ----------
const CONSTS = {
  HIGH: 1, LOW: 0, INPUT: 0x01, OUTPUT: 0x03, PULLUP: 0x04, INPUT_PULLUP: 0x05, PULLDOWN: 0x08, INPUT_PULLDOWN: 0x09, OPEN_DRAIN: 0x10, OUTPUT_OPEN_DRAIN: 0x13, ANALOG: 0xc0,
  RISING: 1, FALLING: 2, CHANGE: 3, ONLOW: 4, ONHIGH: 5, DEC: 10, HEX: 16, OCT: 8, BIN: 2, LSBFIRST: 0, MSBFIRST: 1,
  true: 1, false: 0, DAC1: 25, DAC2: 26, SDA: 21, SCL: 22,
  A0: 36, A3: 39, A4: 32, A5: 33, A6: 34, A7: 35, A10: 4, A11: 0, A12: 2, A13: 15, A14: 13, A15: 12, A16: 14, A17: 27, A18: 25, A19: 26,
  INT8_MAX: 127, INT8_MIN: -128, UINT8_MAX: 255, INT16_MAX: 32767, INT16_MIN: -32768, UINT16_MAX: 65535, INT32_MAX: 2147483647, INT32_MIN: -2147483648, UINT32_MAX: 4294967295,
  INT_MAX: 2147483647, INT_MIN: -2147483648, LONG_MAX: 2147483647, LONG_MIN: -2147483648,
  portMUX_INITIALIZER_UNLOCKED: 0, SERIAL_8N1: 0x800001c,
};
const FCONSTS = { PI: Math.PI, HALF_PI: Math.PI / 2, TWO_PI: Math.PI * 2, DEG_TO_RAD: Math.PI / 180, RAD_TO_DEG: 180 / Math.PI, EULER: Math.E, M_PI: Math.PI, M_E: Math.E };
const HINT_NAMES = {
  LED_BUILTIN: 'LED_BUILTIN gibt es auf dem Carrier-Board nicht – die LED heißt dort LED_BUILDIN (GPIO 12, aus esp32CarrierBoard.h).',
};

// Eingebaute Funktionen: ret ('common' = gemeinsamer Typ der Argumente), min/max Argumente, gen = braucht Zeit (Generator),
// typed = Indizes der Argumente, die mit ihrem Typ übergeben werden (Ausgabe), lib = nötige Bibliothek.
const F_ = (ret, min, max = min, o = {}) => ({ ret, min, max, ...o });
const FUNCS = {
  pinMode: F_(T.void, 2), digitalWrite: F_(T.void, 2), digitalRead: F_(T.i32, 1), analogRead: F_(T.u16, 1), analogReadMilliVolts: F_(T.u32, 1),
  analogReadResolution: F_(T.void, 1), analogSetAttenuation: F_(T.void, 1), analogWrite: F_(T.void, 2), analogWriteResolution: F_(T.void, 1, 2), dacWrite: F_(T.void, 2),
  delay: F_(T.void, 1, 1, { gen: true }), delayMicroseconds: F_(T.void, 1, 1, { gen: true }), millis: F_(T.u32, 0), micros: F_(T.u32, 0),
  pulseIn: F_(T.u32, 2, 3, { gen: true }),
  attachInterrupt: F_(T.void, 3), detachInterrupt: F_(T.void, 1), digitalPinToInterrupt: F_(T.i32, 1), interrupts: F_(T.void, 0), noInterrupts: F_(T.void, 0),
  portENTER_CRITICAL: F_(T.void, 1), portEXIT_CRITICAL: F_(T.void, 1), portENTER_CRITICAL_ISR: F_(T.void, 1), portEXIT_CRITICAL_ISR: F_(T.void, 1),
  timerBegin: F_(objPtr('hw_timer_t'), 1, 3), timerAttachInterrupt: F_(T.void, 2, 3), timerDetachInterrupt: F_(T.void, 1), timerAlarmWrite: F_(T.void, 3),
  timerAlarmEnable: F_(T.void, 1), timerAlarmDisable: F_(T.void, 1), timerAlarm: F_(T.void, 4), timerStart: F_(T.void, 1), timerStop: F_(T.void, 1),
  timerRestart: F_(T.void, 1), timerWrite: F_(T.void, 2), timerRead: F_(T.u64, 1), timerReadMillis: F_(T.u64, 1), timerReadMicros: F_(T.u64, 1), timerEnd: F_(T.void, 1),
  ledcSetup: F_(T.u32, 3), ledcAttachPin: F_(T.void, 2), ledcDetachPin: F_(T.void, 1), ledcAttach: F_(T.bool, 3), ledcAttachChannel: F_(T.bool, 4), ledcDetach: F_(T.bool, 1),
  ledcWrite: F_(T.void, 2), ledcRead: F_(T.u32, 1), ledcWriteTone: F_(T.u32, 2), ledcReadFreq: F_(T.u32, 1),
  tone: F_(T.void, 2, 3), noTone: F_(T.void, 1),
  map: F_(T.i32, 5), constrain: F_('common', 3), min: F_('common', 2), max: F_('common', 2), abs: F_('common', 1), sq: F_('common', 1),
  sin: F_(T.f64, 1), cos: F_(T.f64, 1), tan: F_(T.f64, 1), asin: F_(T.f64, 1), acos: F_(T.f64, 1), atan: F_(T.f64, 1), atan2: F_(T.f64, 2),
  sqrt: F_(T.f64, 1), pow: F_(T.f64, 2), exp: F_(T.f64, 1), log: F_(T.f64, 1), log10: F_(T.f64, 1), fabs: F_(T.f64, 1), floor: F_(T.f64, 1), ceil: F_(T.f64, 1),
  round: F_(T.f64, 1), fmod: F_(T.f64, 2), trunc: F_(T.f64, 1), radians: F_(T.f64, 1), degrees: F_(T.f64, 1), isnan: F_(T.bool, 1),
  random: F_(T.i32, 1, 2), randomSeed: F_(T.void, 1), esp_random: F_(T.u32, 0),
  bitRead: F_(T.i32, 2), bitSet: F_('lv', 2), bitClear: F_('lv', 2), bitWrite: F_('lv', 3), bit: F_(T.u32, 1), lowByte: F_(T.u8, 1), highByte: F_(T.u8, 1),
  sprintf: F_(T.i32, 2, 30, { typed: 'rest1' }), snprintf: F_(T.i32, 3, 30, { typed: 'rest2' }), strlen: F_(T.u32, 1), strcpy: F_(T.lit, 2), strncpy: F_(T.lit, 3), strcat: F_(T.lit, 2),
  strcmp: F_(T.i32, 2), strncmp: F_(T.i32, 3), atoi: F_(T.i32, 1), atol: F_(T.i32, 1), atof: F_(T.f64, 1), dtostrf: F_(T.lit, 4), itoa: F_(T.lit, 3), memset: F_(T.void, 3),
  isDigit: F_(T.bool, 1), isAlpha: F_(T.bool, 1), isSpace: F_(T.bool, 1), isUpperCase: F_(T.bool, 1), isLowerCase: F_(T.bool, 1), toUpperCase: F_(T.i32, 1), toLowerCase: F_(T.i32, 1),
  isdigit: F_(T.bool, 1), isalpha: F_(T.bool, 1), toupper: F_(T.i32, 1), tolower: F_(T.i32, 1),
  yield: F_(T.void, 0, 0, { gen: true }),
  // esp32CarrierBoard.h
  pinToggle: F_(T.bool, 2, 2, { lib: 'carrier' }), lm75_init: F_(T.void, 0, 0, { lib: 'carrier' }), lm75_read: F_(T.f32, 0, 0, { lib: 'carrier' }),
  eee895_init: F_(T.void, 0, 0, { lib: 'carrier' }), eee895_readCO2: F_(T.u16, 0, 0, { lib: 'carrier' }), eee895_readPressure: F_(T.u16, 0, 0, { lib: 'carrier' }), eee895_readTemp: F_(T.f32, 0, 0, { lib: 'carrier' }),
};
function objPtr(cls) { return ptrTo(objT(cls)); }

// Methoden der Objekte: Klasse → Name → Beschreibung (wie FUNCS; mut = ändert den String selbst)
const PRINT = { print: F_(T.u32, 1, 2, { gen: true, typed: [0] }), println: F_(T.u32, 0, 2, { gen: true, typed: [0] }), write: F_(T.u32, 1, 2, { gen: true, typed: [0] }), printf: F_(T.i32, 1, 30, { gen: true, typed: 'rest0' }) };
const METHODS = {
  HardwareSerial: { ...PRINT, begin: F_(T.void, 1, 4), end: F_(T.void, 0), available: F_(T.i32, 0), read: F_(T.i32, 0), peek: F_(T.i32, 0), flush: F_(T.void, 0, 0, { gen: true }),
    parseInt: F_(T.i32, 0, 1, { gen: true }), parseFloat: F_(T.f32, 0, 1, { gen: true }), readString: F_(T.str, 0, 0, { gen: true }), readStringUntil: F_(T.str, 1, 1, { gen: true }),
    readBytes: F_(T.u32, 2, 2, { gen: true }), readBytesUntil: F_(T.u32, 3, 3, { gen: true }), setTimeout: F_(T.void, 1), availableForWrite: F_(T.i32, 0), find: F_(T.bool, 1, 1, { gen: true }) },
  LiquidCrystal_I2C: { ...PRINT, init: F_(T.void, 0, 0, { gen: true }), begin: F_(T.void, 0, 3, { gen: true }), clear: F_(T.void, 0, 0, { gen: true }), home: F_(T.void, 0, 0, { gen: true }),
    setCursor: F_(T.void, 2, 2, { gen: true }), cursor: F_(T.void, 0, 0, { gen: true }), noCursor: F_(T.void, 0, 0, { gen: true }), blink: F_(T.void, 0, 0, { gen: true }), noBlink: F_(T.void, 0, 0, { gen: true }),
    display: F_(T.void, 0, 0, { gen: true }), noDisplay: F_(T.void, 0, 0, { gen: true }), backlight: F_(T.void, 0, 0, { gen: true }), noBacklight: F_(T.void, 0, 0, { gen: true }),
    setBacklight: F_(T.void, 1, 1, { gen: true }), scrollDisplayLeft: F_(T.void, 0, 0, { gen: true }), scrollDisplayRight: F_(T.void, 0, 0, { gen: true }),
    leftToRight: F_(T.void, 0, 0, { gen: true }), rightToLeft: F_(T.void, 0, 0, { gen: true }), autoscroll: F_(T.void, 0, 0, { gen: true }), noAutoscroll: F_(T.void, 0, 0, { gen: true }),
    createChar: F_(T.void, 2, 2, { gen: true }) },
  TwoWire: { begin: F_(T.bool, 0, 3), setClock: F_(T.void, 1), beginTransmission: F_(T.void, 1), write: F_(T.u32, 1, 2, { typed: [0] }), endTransmission: F_(T.u8, 0, 1, { gen: true }),
    requestFrom: F_(T.u8, 2, 3, { gen: true }), available: F_(T.i32, 0), read: F_(T.i32, 0) },
  String: { length: F_(T.u32, 0), toInt: F_(T.i32, 0), toFloat: F_(T.f32, 0), charAt: F_(T.char, 1), substring: F_(T.str, 1, 2), indexOf: F_(T.i32, 1, 2, { typed: [0] }),
    lastIndexOf: F_(T.i32, 1, 2, { typed: [0] }), equals: F_(T.bool, 1, 1, { typed: [0] }), equalsIgnoreCase: F_(T.bool, 1, 1, { typed: [0] }), startsWith: F_(T.bool, 1, 1, { typed: [0] }),
    endsWith: F_(T.bool, 1, 1, { typed: [0] }), compareTo: F_(T.i32, 1, 1, { typed: [0] }), c_str: F_(T.lit, 0), isEmpty: F_(T.bool, 0),
    trim: F_(T.void, 0, 0, { mut: true }), toUpperCase: F_(T.void, 0, 0, { mut: true }), toLowerCase: F_(T.void, 0, 0, { mut: true }),
    replace: F_(T.void, 2, 2, { mut: true, typed: [0, 1] }), remove: F_(T.void, 1, 2, { mut: true }), concat: F_(T.bool, 1, 1, { mut: true, typed: [0] }), setCharAt: F_(T.void, 2, 2, { mut: true }) },
};
const OBJECTS = { Serial: { cls: 'HardwareSerial', rt: 'RT.Serial' }, Wire: { cls: 'TwoWire', rt: 'RT.Wire', lib: 'wire' } };

// ---------- Übersetzen ----------
const wrapFn = (t) => {
  if (t.k === 'float') return t.bits === 32 ? 'Math.fround' : '';
  if (t.k !== 'int') return '';
  if (t.bool) return 'W.b';
  return { 8: t.s ? 'W.i8' : 'W.u8', 16: t.s ? 'W.i16' : 'W.u16', 32: t.s ? 'W.i32' : 'W.u32', 64: 'W.i64' }[t.bits];
};
const wrap = (t, c) => { const f = wrapFn(t); return f ? `${f}(${c})` : c; };

function promote(t) {
  if (t.k === 'float') return t;
  if (t.k !== 'int') return t;
  if (t.bits < 32 || t.bool) return T.i32;
  return t;
}
function common(a, b) {
  if (a.k === 'float' || b.k === 'float') return (a.k === 'float' && a.bits === 64) || (b.k === 'float' && b.bits === 64) ? T.f64 : T.f32;
  const pa = promote(a); const pb = promote(b);
  if (pa.bits === 64 || pb.bits === 64) return (pa.bits === 64 && !pa.s) || (pb.bits === 64 && !pb.s) ? T.u64 : T.i64;
  if (!pa.s || !pb.s) return T.u32;
  return T.i32;
}

/** Arduino-Programm → { ok, errors, warnings, js, meta }. */
export function compileSketch(src) {
  const errors = [];
  const warnings = [];
  let ast;
  let lx;
  try {
    lx = lex(src);
    warnings.push(...lx.warnings);
    ast = parse(lx.toks);
  } catch (e) {
    if (e instanceof CError) return { ok: false, errors: [{ line: e.line, col: e.col, msg: e.message }], warnings, js: '', meta: null };
    throw e;
  }
  const libs = { wire: false, lcd: false, carrier: false };
  for (const n of lx.includes) Object.assign(libs, Object.fromEntries(Object.entries(LIBS[n]).filter(([, v]) => v)));
  const cg = new Gen(ast, libs, errors, warnings);
  let js = '';
  try { js = cg.program(); } catch (e) {
    if (e instanceof CError) errors.push({ line: e.line, col: e.col, msg: e.message });
    else throw e;
  }
  errors.sort((a, b) => a.line - b.line);
  return { ok: errors.length === 0, errors: errors.slice(0, 30), warnings, js: errors.length ? '' : js, meta: errors.length ? null : cg.meta() };
}

class Gen {
  constructor(ast, libs, errors, warnings) {
    this.ast = ast;
    this.libs = libs;
    this.errors = errors;
    this.warnings = warnings;
    this.globals = new Map(); // Name → { t, js, isConst, cval, volatile, line }
    this.funcs = new Map(); // Name → { ret, params, node }
    this.enumConsts = new Map();
    this.scopes = [];
    this.fn = null; // aktuelle Funktion { name, locals: Map(key → t), used: Map }
    this.lits = []; // Textkonstanten
    this.funcLocals = {}; // Funktion → [{ key, name, t }]
    this.isrFuncs = new Set();
    this.assignedIn = new Map(); // Funktion → Set(globaler Name)
    this.uid = 0;
  }

  err(msg, node) { throw new CError(msg, node?.line || 0, node?.col || 0); }
  warn(msg, node) { if (this.warnings.length < 40) this.warnings.push({ line: node?.line || 0, msg }); }

  // ----- Programm -----
  program() {
    const items = this.ast.items;
    // 1. enums, Funktionsköpfe (Aufruf vor der Definition wie in der Arduino-IDE)
    for (const it of items) {
      if (it.k === 'enum') {
        let v = 0;
        for (const e of it.list) {
          if (e.val) v = this.constEval(e.val);
          this.enumConsts.set(e.name, v);
          v++;
        }
      }
      if (it.k === 'func' || it.k === 'proto') {
        const prev = this.funcs.get(it.name);
        if (it.k === 'func' && prev?.node) this.err(`Die Funktion ${it.name}() gibt es schon (Zeile ${prev.node.line}).`, it);
        if (it.name === 'main') this.err('Ein Arduino-Programm hat kein main() – setup() und loop() stattdessen.', it);
        for (const p of it.params) if (p.inner) { p.t = ptrTo(this.typeWithDims(p.inner.base, p.inner.dims, null, p)); p.inner = null; }
        this.funcs.set(it.name, { ret: it.ret, params: it.params, node: it.k === 'func' ? it : prev?.node || null, line: it.line });
      }
    }
    for (const [name, f] of this.funcs) if (!f.node) this.err(`Die Funktion ${name}() ist nur angekündigt, aber nirgends geschrieben.`, { line: f.line });
    if (!this.funcs.has('setup')) this.err('void setup() fehlt – jedes Arduino-Programm braucht setup() und loop().', { line: 1 });
    if (!this.funcs.has('loop')) this.err('void loop() fehlt – jedes Arduino-Programm braucht setup() und loop().', { line: 1 });
    // 2. globale Variablen (Initialisierung der Reihe nach)
    const init = [];
    for (const it of items) {
      if (it.k !== 'gdecl') continue;
      for (const d of it.decls) init.push(...this.globalDecl(it.spec, d));
    }
    // 3. Funktionen
    const fns = [];
    for (const it of items) if (it.k === 'func') fns.push(this.func(it));
    // ISR ohne volatile
    for (const f of this.isrFuncs) {
      for (const g of this.assignedIn.get(f) || []) {
        const gv = this.globals.get(g);
        if (gv && !gv.volatile && gv.t.k !== 'arr') this.warn(`${g} wird in der ISR ${f}() geändert – besser als volatile deklarieren.`, { line: gv.line });
      }
    }
    const loopNode = this.funcs.get('loop').node;
    const emptyLoop = loopNode.body.body.every((s) => s.k === 'empty');
    const lits = this.lits.map((s) => JSON.stringify(s)).join(',');
    return [
      '"use strict";',
      'const W = RT.W; let T$;',
      `const LIT = [${lits}];`,
      'const G = {}; const F = {};',
      ...fns,
      `function* init$() {\n${init.join('\n')}\n}`,
      `function* main$() { yield* init$(); yield* F.setup(); ${emptyLoop ? 'yield RT.IDLE;' : ''} for (;;) { yield* F.loop(); yield 0; } }`,
      'return { G, F, main: main$ };',
    ].join('\n');
  }

  meta() {
    const globals = [];
    for (const [name, g] of this.globals) {
      if (g.hidden) continue;
      globals.push({ name, key: g.key, type: g.t.name, view: viewType(g.t), cval: g.cval });
    }
    return { globals, locals: this.funcLocals, isr: [...this.isrFuncs], libs: this.libs, funcs: [...this.funcs.keys()] };
  }

  // ----- Konstanten -----
  constEval(e) {
    switch (e.k) {
      case 'num': return numValue(e).v;
      case 'chr': return e.v.charCodeAt(e.v.length - 1) || 0;
      case 'id': {
        if (this.enumConsts.has(e.name)) return this.enumConsts.get(e.name);
        const g = this.lookup(e.name);
        if (g && g.cval !== undefined) return g.cval;
        if (CONSTS[e.name] !== undefined) return CONSTS[e.name];
        if (FCONSTS[e.name] !== undefined) return FCONSTS[e.name];
        this.err(`${e.name} ist keine Konstante (hier braucht es einen festen Wert).`, e);
        break;
      }
      case 'un': {
        const a = this.constEval(e.a);
        return { '-': -a, '+': a, '~': ~a, '!': a ? 0 : 1 }[e.op] ?? this.err('Kein fester Wert', e);
      }
      case 'bin': {
        const a = this.constEval(e.a); const b = this.constEval(e.b);
        const ints = Number.isInteger(a) && Number.isInteger(b);
        switch (e.op) {
          case '+': return a + b; case '-': return a - b; case '*': return a * b;
          case '/': if (b === 0) this.err('Division durch 0', e); return ints ? Math.trunc(a / b) : a / b;
          case '%': if (b === 0) this.err('Division durch 0', e); return a % b;
          case '<<': return a << b; case '>>': return a >> b; case '&': return a & b; case '|': return a | b; case '^': return a ^ b;
          case '==': return +(a === b); case '!=': return +(a !== b); case '<': return +(a < b); case '>': return +(a > b); case '<=': return +(a <= b); case '>=': return +(a >= b);
          case '&&': return +(a && b); case '||': return +(a || b);
          default: break;
        }
        break;
      }
      case 'cond': return this.constEval(e.c) ? this.constEval(e.a) : this.constEval(e.b);
      case 'cast': { const v = this.constEval(e.a); return isInt(e.t) ? numWrap(e.t, v) : v; }
      case 'sizeofT': return sizeOf(e.t);
      case 'sizeofE': return sizeOf(this.typeOnly(e.a));
      default: break;
    }
    this.err('Hier braucht es einen festen Wert (Konstante).', e);
    return 0;
  }
  /** Typ eines Ausdrucks ohne Code (sizeof). */
  typeOnly(e) {
    const save = this.lits.length;
    const r = this.expr(e);
    this.lits.length = save;
    return r.t;
  }

  // ----- Namen -----
  lookup(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) { const v = this.scopes[i].get(name); if (v) return v; }
    return this.globals.get(name) || null;
  }

  typeWithDims(t, dims, init, node) {
    if (!dims.length) return t;
    let n = [];
    for (let i = 0; i < dims.length; i++) {
      if (dims[i] === null) {
        if (i > 0) this.err('Nur die erste Feldgröße darf fehlen.', node);
        if (!init) this.err('Feldgröße fehlt (oder Initialisierung mit {…}).', node);
        if (init.k === 'list') n.push(init.items.length);
        else if (init.k === 'str') n.push(init.v.length + 1);
        else this.err('Feld mit {…} oder "Text" initialisieren.', node);
      } else {
        const v = this.constEval(dims[i]);
        if (!Number.isInteger(v) || v <= 0) this.err('Feldgröße muss eine ganze Zahl > 0 sein.', node);
        if (v > 100000) this.err('Feld zu groß für das Labor (höchstens 100000 Elemente).', node);
        n.push(v);
      }
    }
    let out = t;
    for (let i = n.length - 1; i >= 0; i--) out = arrOf(out, n[i]);
    return out;
  }

  checkNewName(name, node, scope) {
    if (CONSTS[name] !== undefined || FCONSTS[name] !== undefined) this.err(`${name} ist schon vergeben (Arduino-Konstante).`, node);
    if (OBJECTS[name]) this.err(`${name} ist schon vergeben.`, node);
    if (scope.has(name)) this.err(`${name} gibt es hier schon.`, node);
  }

  globalDecl(spec, d) {
    let t = this.typeWithDims(d.t, d.dims, d.init, d);
    if (t.k === 'void') this.err('Eine Variable kann nicht void sein.', d);
    if (d.ref) this.err('Referenzen (&) gehen nur als Parameter.', d);
    this.checkNewName(d.name, d, this.globals);
    if (this.funcs.has(d.name)) this.err(`${d.name} ist schon eine Funktion.`, d);
    const g = { t, key: d.name, js: `G.${d.name}`, isConst: spec.isConst, volatile: spec.isVolatile, line: d.line };
    if (t.k === 'obj' && t.cls !== 'String') return this.objectDecl(g, d, spec);
    // Konstante mit festem Wert: direkt einsetzen
    if (spec.isConst && d.init && (isNum(t)) && !d.dims.length) {
      try { g.cval = numWrapT(t, this.constEval(d.init)); } catch (_) { /* nicht fest */ }
    }
    this.globals.set(d.name, g);
    return [`G.${d.name} = ${this.initValue(t, d.init, d)};`];
  }

  objectDecl(g, d, spec) {
    const cls = g.t.cls;
    if (cls === 'LiquidCrystal_I2C') {
      if (!this.libs.lcd) this.err('LiquidCrystal_I2C ist unbekannt – #include <LiquidCrystal_I2C.h> fehlt.', d);
      const args = d.ctor || [];
      if (args.length < 3) this.err('LiquidCrystal_I2C lcd(Adresse, Spalten, Zeilen) – z. B. lcd(0x27, 16, 2).', d);
      this.globals.set(d.name, g);
      return [`G.${d.name} = RT.newLcd(${args.map((a) => this.conv(this.expr(a), T.i32, a)).join(', ')});`];
    }
    if (cls === 'portMUX_TYPE') {
      this.globals.set(d.name, { ...g, hidden: true });
      return [`G.${d.name} = {};`];
    }
    if (cls === 'hw_timer_t') this.err('hw_timer_t bitte als Zeiger: hw_timer_t *timer = NULL;', d);
    this.err(`${cls}: unbekannte Klasse`, d);
    void spec;
    return [];
  }

  /** Startwert einer Variablen (auch Felder, Listen). */
  initValue(t, init, node) {
    if (t.k === 'arr') {
      if (!init) return this.zeroArr(t);
      if (init.k === 'str' && isInt(t.of) && t.of.bits === 8) {
        const s = init.v;
        if (s.length + 1 > t.n) this.err(`Text zu lang für das Feld (${s.length + 1} Zeichen mit \\0, Platz: ${t.n}).`, node);
        return `RT.strArr(${JSON.stringify(s)}, ${t.n})`;
      }
      if (init.k !== 'list') this.err('Ein Feld bekommt seine Werte mit {…}.', node);
      if (init.items.length > t.n) this.err(`Zu viele Werte für das Feld (${init.items.length}, Platz: ${t.n}).`, node);
      const parts = [];
      for (let i = 0; i < t.n; i++) parts.push(i < init.items.length ? this.initValue(t.of, init.items[i], init.items[i]) : (t.of.k === 'arr' ? this.zeroArr(t.of) : this.zero(t.of)));
      return t.n > 64 && init.items.length < t.n ? `RT.fill([${parts.slice(0, init.items.length).join(', ')}], ${t.n}, () => ${t.of.k === 'arr' ? this.zeroArr(t.of) : this.zero(t.of)})` : `[${parts.join(', ')}]`;
    }
    if (!init) return this.zero(t);
    if (init.k === 'list') {
      if (init.items.length !== 1) this.err('{…} hier nur mit einem Wert.', node);
      return this.conv(this.expr(init.items[0]), t, init.items[0]);
    }
    return this.conv(this.expr(init), t, init);
  }
  zero(t) {
    if (t.k === 'obj' && t.cls === 'String') return '""';
    if (t.k === 'ptr' || t.k === 'lit') return 'null';
    return '0';
  }
  zeroArr(t) {
    const dims = [];
    let x = t;
    while (x.k === 'arr') { dims.push(x.n); x = x.of; }
    return `RT.arr(${JSON.stringify(dims)}, ${this.zero(x)})`;
  }

  // ----- Funktionen -----
  func(node) {
    const info = this.funcs.get(node.name);
    this.fn = { name: node.name, ret: node.ret, locals: [], keys: new Set() };
    this.funcLocals[node.name] = this.fn.locals;
    if ((node.name === 'setup' || node.name === 'loop') && (node.ret.k !== 'void' || node.params.length)) this.err(`${node.name}() muss void ${node.name}() ohne Parameter sein.`, node);
    const scope = new Map();
    this.scopes = [scope];
    const pnames = [];
    for (const p of node.params) {
      if (!p.name) this.err(`Parameter ohne Namen in ${node.name}().`, p);
      if (p.t.k === 'void') this.err('Ein Parameter kann nicht void sein.', p);
      this.checkNewName(p.name, p, scope);
      const key = this.localKey(p.name);
      const isRef = p.t.k === 'ref';
      scope.set(p.name, { t: isRef ? p.t.to : p.t, js: isRef ? null : `L.${key}`, ref: isRef ? `L.${key}` : null, key, isConst: p.isConst });
      this.fn.locals.push({ key, name: p.name, view: viewType(isRef ? p.t.to : p.t), ref: isRef });
      pnames.push({ key, js: `p$${pnames.length}` });
    }
    void info;
    const body = this.stmts(node.body.body);
    const fallOff = node.ret.k !== 'void' ? '\nreturn 0;' : '';
    this.scopes = [];
    const fnName = node.name;
    this.fn = null;
    return `F.${fnName} = function* (${pnames.map((x) => x.js).join(', ')}) {\nconst L = { ${pnames.map((x) => `${JSON.stringify(x.key)}: ${x.js}`).join(', ')} };\nRT.enter(${JSON.stringify(fnName)}, L);\ntry {\n${body}${fallOff}\n} finally { RT.leave(); }\n};`;
  }

  localKey(name) {
    let key = name;
    let i = 1;
    while (this.fn.keys.has(key)) key = `${name}$${++i}`;
    this.fn.keys.add(key);
    return key;
  }

  // ----- Anweisungen -----
  stmts(list) { return list.map((s) => this.stmt(s)).join('\n'); }
  stmt(s) {
    const y = `yield ${s.line};`;
    switch (s.k) {
      case 'block': {
        this.scopes.push(new Map());
        const out = `{\n${this.stmts(s.body)}\n}`;
        this.scopes.pop();
        return out;
      }
      case 'empty': return '';
      case 'decl': return `${y}\n${this.localDecl(s).join(';\n')};`;
      case 'expr': return `${y}\n${this.exprStmt(s.e)};`;
      case 'if': {
        this.condWarn(s.c);
        const c = this.cond(s.c);
        return `${y}\nif (${c}) {\n${this.sub(s.a)}\n}${s.b ? ` else {\n${this.sub(s.b)}\n}` : ''}`;
      }
      case 'while': {
        this.condWarn(s.c);
        return `${y}\nwhile (${this.cond(s.c)}) {\n${this.loopBody(s.body)}\nyield ${s.line};\n}`;
      }
      case 'do': return `${y}\ndo {\n${this.loopBody(s.body)}\nyield ${s.line};\n} while (${this.cond(s.c)});`;
      case 'for': {
        this.scopes.push(new Map());
        let init = '';
        if (s.init) {
          if (s.init.k === 'decl' && s.init.spec.isStatic) this.err('static geht nicht im Kopf von for.', s.init);
          init = s.init.k === 'decl' ? this.localDecl(s.init).join(', ') : this.exprStmt(s.init.e);
        }
        const c = s.c ? this.cond(s.c) : 'true';
        const inc = s.inc ? this.exprStmt(s.inc) : '';
        const body = this.loopBody(s.body);
        this.scopes.pop();
        return `${y}\nfor (${init}; ${c}; ${inc}) {\n${body}\nyield ${s.line};\n}`;
      }
      case 'switch': {
        const v = this.expr(s.c);
        if (!isInt(v.t)) this.err('switch braucht eine ganze Zahl (oder ein Zeichen).', s.c);
        const seen = new Set();
        this.scopes.push(new Map());
        const cases = s.cases.map((c) => {
          let head = 'default:';
          if (c.v) {
            const n = this.constEval(c.v);
            if (seen.has(n)) this.err(`case ${n} gibt es doppelt.`, c);
            seen.add(n);
            head = `case ${n}:`;
          } else if (seen.has('default')) this.err('default gibt es doppelt.', c);
          else seen.add('default');
          return `${head}\n${this.stmts(c.body)}`;
        });
        this.scopes.pop();
        return `${y}\nswitch (${v.c}) {\n${cases.join('\n')}\n}`;
      }
      case 'break': return `${y}\nbreak;`;
      case 'continue': return `${y}\ncontinue;`;
      case 'return': {
        const ret = this.fn.ret;
        if (!s.e) { if (ret.k !== 'void') this.err(`return braucht einen Wert (${this.fn.name}() liefert ${ret.name}).`, s); return `${y}\nreturn;`; }
        if (ret.k === 'void') this.err(`${this.fn.name}() ist void – return ohne Wert.`, s);
        return `${y}\nreturn ${this.conv(this.expr(s.e), ret, s.e)};`;
      }
      default: this.err(`Anweisung ${s.k} unbekannt`, s);
    }
    return '';
  }
  sub(s) {
    if (s.k === 'decl') this.err('Eine Deklaration braucht hier { … }.', s);
    this.scopes.push(new Map());
    const out = this.stmt(s);
    this.scopes.pop();
    return out;
  }
  loopBody(s) { return this.sub(s); }
  condWarn(e) { if (e.k === 'asg' && e.op === '=' && !e.paren) this.warn('Zuweisung „=“ in der Bedingung – gemeint ist vermutlich „==“.', e); }

  localDecl(s) {
    const scope = this.scopes[this.scopes.length - 1];
    const out = [];
    for (const d of s.decls) {
      const t = this.typeWithDims(d.t, d.dims, d.init, d);
      if (t.k === 'void') this.err('Eine Variable kann nicht void sein.', d);
      if (d.ref) this.err('Referenzen (&) gehen im Labor nur als Parameter.', d);
      if (t.k === 'obj' && t.cls !== 'String') this.err(`${t.cls}-Objekte bitte global (außerhalb der Funktionen) anlegen.`, d);
      this.checkNewName(d.name, d, scope);
      if (s.spec.isStatic) {
        // statische lokale Variable: lebt global, wird einmal initialisiert
        const key = `${this.fn.name}$${d.name}`;
        const v = { t, js: `G[${JSON.stringify(key)}]`, key, isConst: s.spec.isConst, volatile: s.spec.isVolatile, line: d.line };
        scope.set(d.name, v);
        this.globals.set(key, { ...v, hidden: false, label: `${d.name} (static in ${this.fn.name})` });
        out.push(`if (!(${JSON.stringify(key)} in G)) ${v.js} = ${this.initValue(t, d.init, d)}`);
        continue;
      }
      const key = this.localKey(d.name);
      const v = { t, js: `L.${key}`, key, isConst: s.spec.isConst, line: d.line };
      if (s.spec.isConst && d.init && isNum(t) && !d.dims.length) { try { v.cval = numWrapT(t, this.constEval(d.init)); } catch (_) { /* nicht fest */ } }
      const init = this.initValue(t, d.init, d);
      scope.set(d.name, v);
      this.fn.locals.push({ key, name: d.name, view: viewType(t) });
      out.push(`L.${key} = ${init}`);
    }
    return out;
  }

  // ----- Ausdrücke -----
  /** Ausdruck als Anweisung: Wert wird nicht gebraucht (i++ wie ++i). */
  exprStmt(e) {
    if (e.k === 'post') return this.expr({ ...e, k: 'pre' }).c;
    if (e.k === 'comma') return e.list.map((x) => this.exprStmt(x)).join(', ');
    return this.expr(e).c;
  }
  /** Bedingung: JS-Wahrheitswert. */
  cond(e) {
    const r = this.expr(e, true);
    if (r.t.k === 'obj' && r.t.cls !== 'String') this.err('Ein Objekt ist keine Bedingung.', e);
    if (r.t.k === 'void') this.err('Eine void-Funktion liefert keinen Wert für die Bedingung.', e);
    if (r.t.k === 'obj') this.err('Ein String ist keine Bedingung.', e);
    return r.c;
  }

  conv(r, to, node) {
    const from = r.t;
    if (from.k === 'void') this.err('Eine void-Funktion liefert keinen Wert.', node);
    if (to.k === 'int' || to.k === 'float') {
      if (from.k === 'int' || from.k === 'float') {
        if (r.cval !== undefined) return String(numWrapT(to, r.cval));
        if (to.bool) return r.isBool ? `(${r.c} ? 1 : 0)` : `(${r.c} ? 1 : 0)`;
        if (to.k === 'float') return to.bits === 32 ? `Math.fround(${r.c})` : (r.isBool ? `(+${r.c})` : r.c);
        if (from.k === 'int' && !r.isBool && fits(from, to)) return r.c;
        return wrap(to, r.c);
      }
      if (from.k === 'ptr' || from.k === 'lit' || from.k === 'arr' || from.k === 'null') {
        if (to.bool) return `(${r.c} ? 1 : 0)`;
        this.err(`Ein ${from.name} lässt sich nicht in ${to.name} umwandeln.`, node);
      }
      if (from.k === 'obj' && from.cls === 'String') this.err(`Ein String ist keine Zahl – z. B. text.toInt() benutzen.`, node);
      this.err(`${from.name} passt nicht zu ${to.name}.`, node);
    }
    if (to.k === 'obj' && to.cls === 'String') {
      if (from.k === 'obj' && from.cls === 'String') return r.c;
      if (from.k === 'lit') return r.c;
      if (isCharSeq(from)) return `RT.text(${r.c})`;
      if (isNum(from)) return `RT.str(${r.c}, ${JSON.stringify(tagOf(from))})`;
      this.err(`${from.name} lässt sich nicht in einen String umwandeln.`, node);
    }
    if (to.k === 'ptr') {
      if (from.k === 'null' || (from.k === 'int' && r.cval === 0)) return 'null';
      if (from.k === 'ptr') {
        if (to.to.k === 'obj' && from.to.k === 'obj' && to.to.cls !== from.to.cls) this.err(`${from.name} passt nicht zu ${to.name}.`, node);
        return r.c;
      }
      if (from.k === 'arr') { if (!sameBase(from.of, to.to)) this.err(`Feld ${from.name} passt nicht zu ${to.name}.`, node); return `RT.ap(${r.c})`; }
      if (from.k === 'lit') { if (!(isInt(to.to) && to.to.bits === 8)) this.err(`Text passt nicht zu ${to.name}.`, node); return `RT.cstr(${r.c})`; }
      this.err(`${from.name} passt nicht zu ${to.name}${from.k === 'int' ? ' (Adresse mit & holen?)' : ''}.`, node);
    }
    if (to.k === 'lit') {
      if (from.k === 'lit') return r.c;
      if (isCharSeq(from)) return `RT.text(${r.c})`;
      this.err(`${from.name} ist kein Text.`, node);
    }
    if (to.k === 'arr') this.err('Felder lassen sich nicht als Ganzes zuweisen – Element für Element kopieren.', node);
    if (to.k === 'obj') this.err(`${to.name}-Objekte lassen sich nicht zuweisen.`, node);
    this.err(`${from.name} passt nicht zu ${to.name}.`, node);
    return r.c;
  }

  /** → { c, t, lv?, cval?, isBool? } (cond: Ergebnis darf JS-boolean sein). */
  expr(e, asCond = false) {
    switch (e.k) {
      case 'num': { const n = numValue(e); return { c: numLit(n.v), t: n.t, cval: n.v }; }
      case 'chr': {
        if (e.v.length !== 1) { if (e.v.length > 1) this.warn(`'${e.v}' ist mehr als ein Byte (Umlaute gehen in '' nicht).`, e); }
        const v = e.v.length ? e.v.charCodeAt(e.v.length - 1) : 0;
        const sv = v > 127 ? v - 256 : v;
        return { c: String(sv), t: T.char, cval: sv };
      }
      case 'str': { return { c: JSON.stringify(e.v), t: T.lit }; }
      case 'list': this.err('{…} geht nur bei der Initialisierung.', e); break;
      case 'id': return this.ident(e);
      case 'comma': {
        const parts = e.list.map((x, i) => (i < e.list.length - 1 ? this.exprStmt(x) : null));
        const last = this.expr(e.list[e.list.length - 1]);
        return { ...last, c: `(${parts.filter(Boolean).join(', ')}, ${last.c})`, lv: null };
      }
      case 'asg': return this.assign(e);
      case 'cond': {
        const c = this.cond(e.c);
        const a = this.expr(e.a); const b = this.expr(e.b);
        let t;
        if (isNum(a.t) && isNum(b.t)) t = common(a.t, b.t);
        else if (a.t.k === 'obj' || b.t.k === 'obj') t = T.str;
        else if (a.t.k === 'lit' && b.t.k === 'lit') t = T.lit;
        else if (a.t.k === b.t.k) t = a.t;
        else if ((a.t.k === 'ptr' || a.t.k === 'arr') && (b.t.k === 'null' || b.cval === 0)) t = a.t.k === 'arr' ? ptrTo(a.t.of) : a.t;
        else this.err(`?: – die beiden Werte passen nicht zusammen (${a.t.name} / ${b.t.name}).`, e);
        return { c: `(${c} ? ${this.conv(a, t, e.a)} : ${this.conv(b, t, e.b)})`, t };
      }
      case 'bin': return this.binary(e, asCond);
      case 'un': return this.unaryOp(e, asCond);
      case 'pre': case 'post': return this.incDec(e);
      case 'cast': {
        const a = this.expr(e.a);
        if (e.t.k === 'ptr') {
          if (a.t.k === 'ptr' || a.t.k === 'arr' || a.t.k === 'null' || a.t.k === 'lit') return { c: a.t.k === 'arr' ? `RT.ap(${a.c})` : a.t.k === 'lit' ? `RT.cstr(${a.c})` : a.c, t: e.t };
          this.err(`(${e.t.name}) geht im Labor nur mit Zeigern.`, e);
        }
        if (e.t.k === 'void') return { c: a.c, t: T.void };
        if (isNum(e.t) && (a.t.k === 'ptr' || a.t.k === 'arr')) this.err('Zeiger lassen sich im Labor nicht in Zahlen umwandeln.', e);
        const c = this.conv(a, e.t, e);
        return { c, t: e.t, cval: a.cval !== undefined && isNum(e.t) ? numWrapT(e.t, a.cval) : undefined };
      }
      case 'sizeofT': return { c: String(sizeOf(e.t)), t: T.u32, cval: sizeOf(e.t) };
      case 'sizeofE': { const t = this.typeOnly(e.a); return { c: String(sizeOf(t)), t: T.u32, cval: sizeOf(t) }; }
      case 'idx': return this.index(e);
      case 'call': return this.call(e);
      case 'mem': {
        if (e.a.k === 'id' && e.a.name === 'Serial') this.err(`Serial.${e.name} ohne Klammern – Methode: Serial.${e.name}(…)`, e);
        this.err(`.${e.name}: Felder von Objekten gibt es im Labor nicht (nur Methoden mit (…)).`, e);
        break;
      }
      case 'strnew': {
        if (e.args.length === 0) return { c: '""', t: T.str };
        const a = this.expr(e.args[0]);
        if (e.args.length === 2) {
          const b = this.conv(this.expr(e.args[1]), T.i32, e.args[1]);
          if (!isNum(a.t)) this.err('String(Wert, Basis/Stellen) nur mit Zahlen.', e);
          return { c: `RT.str(${a.c}, ${JSON.stringify(tagOf(a.t))}, ${b})`, t: T.str };
        }
        return { c: this.conv(a, T.str, e.args[0]), t: T.str };
      }
      default: break;
    }
    this.err(`Ausdruck ${e.k} wird nicht unterstützt.`, e);
    return null;
  }

  ident(e) {
    const name = e.name;
    const v = this.lookup(name);
    if (v) {
      if (v.cval !== undefined) return { c: numLit(v.cval), t: v.t, cval: v.cval, lv: this.varLv(v, e) };
      if (v.ref) return { c: `${v.ref}.o[${v.ref}.k]`, t: v.t, lv: { o: `${v.ref}.o`, k: `${v.ref}.k`, simple: false, v, ref: true } };
      return { c: v.js, t: v.t, lv: this.varLv(v, e) };
    }
    if (this.enumConsts.has(name)) { const n = this.enumConsts.get(name); return { c: numLit(n), t: T.i32, cval: n }; }
    if (this.funcs.has(name)) return { c: JSON.stringify(name), t: T.fn, fn: name };
    if (CONSTS[name] !== undefined) {
      const n = CONSTS[name];
      return { c: numLit(n), t: name === 'true' || name === 'false' ? T.bool : n > 2147483647 ? T.u32 : T.i32, cval: n };
    }
    if (FCONSTS[name] !== undefined) return { c: numLit(FCONSTS[name]), t: T.f64, cval: FCONSTS[name] };
    if (name === 'NULL' || name === 'nullptr') return { c: 'null', t: T.nul, cval: 0 };
    if (OBJECTS[name]) {
      const o = OBJECTS[name];
      if (o.lib && !this.libs[o.lib]) this.err(`${name} ist unbekannt – #include <Wire.h> fehlt.`, e);
      return { c: o.rt, t: objT(o.cls), obj: name };
    }
    if (HINT_NAMES[name]) this.err(HINT_NAMES[name], e);
    if (FUNCS[name]) this.err(`${name} ist eine Funktion – Aufruf mit ${name}(…).`, e);
    const near = nearName(name, [...this.globals.keys(), ...this.scopes.flatMap((s) => [...s.keys()]), ...this.funcs.keys(), ...Object.keys(CONSTS)]);
    this.err(`${name} ist unbekannt${near ? ` – gemeint: ${near}?` : ' (nicht deklariert)'}.`, e);
    return null;
  }

  varLv(v, e) {
    void e;
    if (v.js.startsWith('L.')) return { o: 'L', k: JSON.stringify(v.key), simple: true, js: v.js, v };
    if (v.js.startsWith('G[')) return { o: 'G', k: JSON.stringify(v.key), simple: true, js: v.js, v };
    return { o: 'G', k: JSON.stringify(v.key), simple: true, js: v.js, v };
  }

  index(e) {
    const a = this.expr(e.a);
    const i = this.expr(e.i);
    if (!isInt(i.t)) this.err('Der Index muss eine ganze Zahl sein.', e.i);
    const ic = i.c;
    if (a.t.k === 'arr') {
      if (i.cval !== undefined && (i.cval < 0 || i.cval >= a.t.n)) this.err(`Index ${i.cval} liegt außerhalb des Felds (0 … ${a.t.n - 1}).`, e.i);
      return { c: `RT.ld(${a.c}, ${ic})`, t: a.t.of, lv: { o: a.c, k: ic, simple: false, arr: true, base: a } };
    }
    if (a.t.k === 'ptr') {
      if (a.t.to.k === 'obj') this.err('Index an diesem Zeiger geht nicht.', e);
      return { c: `RT.pld(${a.c}, ${ic})`, t: a.t.to, lv: { ptr: a.c, off: ic, simple: false, base: a } };
    }
    if (a.t.k === 'obj' && a.t.cls === 'String') return { c: `RT.sAt(${a.c}, ${ic})`, t: T.char };
    if (a.t.k === 'lit') return { c: `RT.sAt(${a.c}, ${ic})`, t: T.char };
    this.err(`${a.t.name} ist kein Feld – [ ] geht hier nicht.`, e);
    return null;
  }

  /** Wert in ein lvalue schreiben → JS-Ausdruck (liefert den Wert). */
  store(lv, val, node) {
    if (lv.v?.isConst) this.err(`${node?.a?.name || 'Die Variable'} ist const und lässt sich nicht ändern.`, node);
    if (lv.v && this.fn && lv.v.js && lv.v.js.startsWith('G')) this.noteAssign(lv.v);
    if (lv.simple) return `(${lv.js} = ${val})`;
    if (lv.ptr) return `RT.pst(${lv.ptr}, ${lv.off}, ${val})`;
    if (lv.arr) return `RT.st(${lv.o}, ${lv.k}, ${val})`;
    if (lv.ref) return `(${lv.o}[${lv.k}] = ${val})`;
    this.err('Hier lässt sich nichts zuweisen.', node);
    return '';
  }
  noteAssign(v) {
    const name = [...this.globals.entries()].find(([, g]) => g.js === v.js)?.[0];
    if (!name) return;
    if (!this.assignedIn.has(this.fn.name)) this.assignedIn.set(this.fn.name, new Set());
    this.assignedIn.get(this.fn.name).add(name);
  }
  /** Lesen-Ändern-Schreiben: fn(alterWertCode) → neuer Wert. */
  update(lv, fn, node, post = false) {
    if (lv.v?.isConst) this.err(`${node?.a?.name || 'Die Variable'} ist const und lässt sich nicht ändern.`, node);
    if (lv.v && this.fn && lv.v.js && lv.v.js.startsWith('G')) this.noteAssign(lv.v);
    if (lv.simple) {
      if (post) return `(T$ = ${lv.js}, ${lv.js} = ${fn('T$')}, T$)`;
      return `(${lv.js} = ${fn(lv.js)})`;
    }
    if (lv.ptr) return `RT.pupd(${lv.ptr}, ${lv.off}, (x$) => ${fn('x$')}, ${post})`;
    return `RT.upd(${lv.o}, ${lv.k}, (x$) => ${fn('x$')}, ${post}, ${lv.arr ? 1 : 0})`;
  }

  assign(e) {
    const a = this.expr(e.a);
    if (!a.lv) this.err('Links vom „=“ muss eine Variable stehen.', e.a);
    if (a.t.k === 'arr') this.err('Felder lassen sich nicht als Ganzes zuweisen.', e);
    if (e.op === '=') {
      if (e.b.k === 'list') this.err('{…} geht nur bei der Initialisierung.', e.b);
      const b = this.expr(e.b);
      if (a.t.k === 'obj' && a.t.cls !== 'String') this.err(`${a.t.name}-Objekte lassen sich nicht zuweisen.`, e);
      return { c: this.store(a.lv, this.conv(b, a.t, e.b), e), t: a.t };
    }
    const op = e.op.slice(0, -1);
    if (a.t.k === 'obj' && a.t.cls === 'String') {
      if (op !== '+') this.err(`${e.op} geht mit Strings nicht.`, e);
      const b = this.expr(e.b);
      const bs = this.conv(b, T.str, e.b);
      return { c: this.update(a.lv, (x) => `${x} + ${bs}`, e), t: T.str };
    }
    if (a.t.k === 'ptr') {
      if (op !== '+' && op !== '-') this.err(`${e.op} geht mit Zeigern nicht.`, e);
      const b = this.conv(this.expr(e.b), T.i32, e.b);
      return { c: this.update(a.lv, (x) => `RT.padd(${x}, ${op === '-' ? `-(${b})` : b})`, e), t: a.t };
    }
    const b = this.expr(e.b);
    const r = this.arith(op, { c: '\u0001', t: a.t }, b, e);
    const tmpl = r.c;
    return { c: this.update(a.lv, (x) => this.conv({ c: tmpl.split('\u0001').join(x), t: r.t }, a.t, e), e), t: a.t };
  }

  incDec(e) {
    const a = this.expr(e.a);
    if (!a.lv) this.err(`${e.op} braucht eine Variable.`, e);
    const d = e.op === '++' ? '+ 1' : '- 1';
    if (a.t.k === 'ptr') return { c: this.update(a.lv, (x) => `RT.padd(${x}, ${e.op === '++' ? 1 : -1})`, e, e.k === 'post'), t: a.t };
    if (!isNum(a.t)) this.err(`${e.op} geht nur mit Zahlen.`, e);
    if (a.t.bool) this.err(`${e.op} geht mit bool nicht.`, e);
    return { c: this.update(a.lv, (x) => wrap(a.t, `${x} ${d}`), e, e.k === 'post'), t: a.t };
  }

  unaryOp(e, asCond) {
    if (e.op === '&') {
      const a = this.expr(e.a);
      if (a.fn) return { c: a.c, t: T.fn, fn: a.fn };
      if (!a.lv) this.err('& braucht eine Variable.', e);
      if (a.lv.simple) return { c: `{ o: ${a.lv.o}, k: ${a.lv.k} }`, t: ptrTo(a.t) };
      if (a.lv.ptr) return { c: `RT.padd(${a.lv.ptr}, ${a.lv.off})`, t: ptrTo(a.t) };
      if (a.lv.arr) return { c: `RT.ep(${a.lv.o}, ${a.lv.k})`, t: ptrTo(a.t) };
      if (a.lv.ref) return { c: `{ o: ${a.lv.o}, k: ${a.lv.k} }`, t: ptrTo(a.t) };
      this.err('& geht hier nicht.', e);
    }
    if (e.op === '*') {
      const a = this.expr(e.a);
      if (a.t.k === 'arr') return { c: `RT.ld(${a.c}, 0)`, t: a.t.of, lv: { o: a.c, k: '0', arr: true, simple: false } };
      if (a.t.k !== 'ptr') this.err(`* geht nur mit Zeigern (${a.t.name} ist keiner).`, e);
      if (a.t.to.k === 'obj') this.err('* an diesem Zeiger geht nicht.', e);
      return { c: `RT.pld(${a.c}, 0)`, t: a.t.to, lv: { ptr: a.c, off: '0', simple: false } };
    }
    const a = this.expr(e.a, e.op === '!');
    if (e.op === '!') {
      if (a.t.k === 'obj') this.err('! geht mit Objekten nicht.', e);
      const c = `!(${a.c})`;
      return asCond ? { c, t: T.bool, isBool: true } : { c: `(${c} ? 1 : 0)`, t: T.bool, cval: a.cval !== undefined ? +!a.cval : undefined };
    }
    if (!isNum(a.t)) this.err(`${e.op} geht nur mit Zahlen.`, e);
    const t = promote(a.t);
    const av = a.isBool ? `(+${a.c})` : a.c;
    if (e.op === '-') return { c: wrap(t, `-${av}`), t, cval: a.cval !== undefined ? numWrapT(t, -a.cval) : undefined };
    if (e.op === '+') return { c: av, t, cval: a.cval };
    if (e.op === '~') { if (!isInt(t)) this.err('~ geht nur mit ganzen Zahlen.', e); return { c: wrap(t, `~${av}`), t, cval: a.cval !== undefined ? numWrapT(t, ~a.cval) : undefined }; }
    return null;
  }

  binary(e, asCond) {
    const op = e.op;
    if (op === '&&' || op === '||') {
      const a = this.cond(e.a); const b = this.cond(e.b);
      const c = `(${a} ${op} ${b})`;
      return asCond ? { c, t: T.bool, isBool: true } : { c: `(${c} ? 1 : 0)`, t: T.bool };
    }
    const a = this.expr(e.a); const b = this.expr(e.b);
    // Strings
    if ((a.t.k === 'obj' && a.t.cls === 'String') || (b.t.k === 'obj' && b.t.cls === 'String')) {
      if (op === '+') return { c: `(${this.conv(a, T.str, e.a)} + ${this.conv(b, T.str, e.b)})`, t: T.str };
      if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
        const c = `(${this.conv(a, T.str, e.a)} ${op === '==' ? '===' : op === '!=' ? '!==' : op} ${this.conv(b, T.str, e.b)})`;
        return asCond ? { c, t: T.bool, isBool: true } : { c: `(${c} ? 1 : 0)`, t: T.bool };
      }
      this.err(`${op} geht mit Strings nicht.`, e);
    }
    if (a.t.k === 'lit' && b.t.k === 'lit' && op === '+') this.err('Zwei Texte in "…" lassen sich nicht mit + verbinden – String("…") + "…" benutzen.', e);
    if ((a.t.k === 'lit' || isCharSeq(a.t)) && (b.t.k === 'lit') && (op === '==' || op === '!=')) this.err('Texte vergleicht man mit strcmp(a, b) == 0 (oder mit String).', e);
    // Zeiger
    if (a.t.k === 'ptr' || a.t.k === 'arr' || b.t.k === 'ptr' || a.t.k === 'null' || b.t.k === 'null') {
      if (op === '==' || op === '!=') {
        const pc = (r) => (r.t.k === 'arr' ? `RT.ap(${r.c})` : r.cval === 0 ? 'null' : r.c);
        const c = `${op === '!=' ? '!' : ''}RT.peq(${pc(a)}, ${pc(b)})`;
        return asCond ? { c, t: T.bool, isBool: true } : { c: `(${c} ? 1 : 0)`, t: T.bool };
      }
      if ((op === '+' || op === '-') && (a.t.k === 'ptr' || a.t.k === 'arr') && isInt(b.t)) {
        const base = a.t.k === 'arr' ? `RT.ap(${a.c})` : a.c;
        return { c: `RT.padd(${base}, ${op === '-' ? `-(${b.c})` : b.c})`, t: ptrTo(a.t.k === 'arr' ? a.t.of : a.t.to) };
      }
      this.err(`${op} geht mit Zeigern im Labor nicht.`, e);
    }
    const r = this.arith(op, a, b, e);
    if (r.isBool && !asCond) return { ...r, c: `(${r.c} ? 1 : 0)` };
    return r;
  }

  /** Rechnen mit Zahlen (C-Regeln: Typangleichung, Überlauf, ganzzahlige Division). */
  arith(op, a, b, node) {
    if (!isNum(a.t) || !isNum(b.t)) this.err(`${op} geht nur mit Zahlen (${a.t.name} ${op} ${b.t.name}).`, node);
    const av = a.isBool ? `(+${a.c})` : a.c;
    const bv = b.isBool ? `(+${b.c})` : b.c;
    const cv = (fn) => (a.cval !== undefined && b.cval !== undefined ? fn(a.cval, b.cval) : undefined);
    if (['==', '!=', '<', '>', '<=', '>='].includes(op)) {
      const t = common(a.t, b.t);
      let x = av; let y = bv;
      if (t === T.u32 && (a.t.s || b.t.s)) { x = `(${av} >>> 0)`; y = `(${bv} >>> 0)`; }
      const jsop = op === '==' ? '===' : op === '!=' ? '!==' : op;
      return { c: `(${x} ${jsop} ${y})`, t: T.bool, isBool: true };
    }
    if (op === '<<' || op === '>>') {
      if (!isInt(a.t) || !isInt(b.t)) this.err(`${op} geht nur mit ganzen Zahlen.`, node);
      const t = promote(a.t);
      if (t.bits === 64) return { c: op === '<<' ? `W.i64(${av} * Math.pow(2, ${bv}))` : `Math.floor(${av} / Math.pow(2, ${bv}))`, t };
      const c = op === '<<' ? (t.s ? `(${av} << ${bv})` : `((${av} << ${bv}) >>> 0)`) : (t.s ? `(${av} >> ${bv})` : `(${av} >>> ${bv})`);
      return { c, t, cval: cv((x, y) => numWrapT(t, op === '<<' ? x << y : t.s ? x >> y : x >>> y)) };
    }
    const t = common(a.t, b.t);
    if (t.k === 'float') {
      if (op === '%') this.err('% geht nur mit ganzen Zahlen (für Kommazahlen: fmod).', node);
      if (['&', '|', '^'].includes(op)) this.err(`${op} geht nur mit ganzen Zahlen.`, node);
      const c = `(${av} ${op} ${bv})`;
      return { c: t.bits === 32 ? `Math.fround${c}` : c, t };
    }
    let c;
    switch (op) {
      case '+': case '-': c = wrap(t, `${av} ${op} ${bv}`); break;
      case '*': c = t.bits === 64 ? `W.i64(${av} * ${bv})` : wrap(t, `Math.imul(${av}, ${bv})`); break;
      case '/': if (b.cval === 0) this.err('Division durch 0.', node); c = wrap(t, `RT.idiv(${av}, ${bv})`); break;
      case '%': if (b.cval === 0) this.err('Division durch 0.', node); c = wrap(t, `RT.imod(${av}, ${bv})`); break;
      case '&': case '|': case '^': c = wrap(t, `${av} ${op} ${bv}`); break;
      default: this.err(`Operator ${op} unbekannt`, node);
    }
    const ops = { '+': (x, y) => x + y, '-': (x, y) => x - y, '*': (x, y) => x * y, '/': (x, y) => (y ? Math.trunc(x / y) : 0), '%': (x, y) => (y ? x % y : 0), '&': (x, y) => x & y, '|': (x, y) => x | y, '^': (x, y) => x ^ y };
    return { c, t, cval: cv((x, y) => numWrapT(t, ops[op](x, y))) };
  }

  // ----- Aufrufe -----
  call(e) {
    if (e.f.k === 'mem') return this.methodCall(e);
    if (e.f.k !== 'id') this.err('Aufruf nur von Funktionen über ihren Namen.', e);
    const name = e.f.name;
    const user = this.funcs.get(name);
    const local = this.lookup(name);
    if (local && !user) this.err(`${name} ist eine Variable, keine Funktion.`, e);
    if (user) return this.userCall(name, user, e);
    const f = FUNCS[name];
    if (!f) {
      const near = nearName(name, [...this.funcs.keys(), ...Object.keys(FUNCS)]);
      this.err(`Die Funktion ${name}() ist unbekannt${near ? ` – gemeint: ${near}()?` : ' (im Labor nicht vorhanden)'}.`, e);
    }
    if (f.lib === 'carrier' && !this.libs.carrier) this.err(`${name}() kommt aus der Bibliothek des Carrier-Boards – #include <esp32CarrierBoard.h> fehlt.`, e);
    this.argCount(name, f, e.args, e);
    return this.builtinCall(name, f, e);
  }

  argCount(name, f, args, node) {
    if (args.length < f.min || args.length > f.max) {
      const n = f.min === f.max ? `${f.min}` : `${f.min} bis ${f.max}`;
      this.err(`${name}() braucht ${n} Argument${f.max === 1 && f.min === 1 ? '' : 'e'}, hier: ${args.length}.`, node);
    }
  }

  userCall(name, u, e) {
    const ps = u.params;
    const need = ps.filter((p) => !p.def).length;
    if (e.args.length < need || e.args.length > ps.length) this.err(`${name}() braucht ${need === ps.length ? ps.length : `${need} bis ${ps.length}`} Argument${ps.length === 1 ? '' : 'e'}, hier: ${e.args.length}.`, e);
    const args = ps.map((p, i) => {
      const node = i < e.args.length ? e.args[i] : p.def;
      if (p.t.k === 'ref') {
        const a = this.expr(node);
        if (!a.lv) this.err(`Parameter ${p.name} ist eine Referenz (&) – hier muss eine Variable stehen.`, node);
        if (!sameBase(a.t, p.t.to)) this.err(`${a.t.name} passt nicht zur Referenz ${p.t.name}.`, node);
        if (a.lv.v && a.lv.v.js?.startsWith('G')) this.noteAssign(a.lv.v);
        if (a.lv.simple) return `{ o: ${a.lv.o}, k: ${a.lv.k} }`;
        if (a.lv.ptr) return `RT.padd(${a.lv.ptr}, ${a.lv.off})`;
        if (a.lv.arr) return `RT.ep(${a.lv.o}, ${a.lv.k})`;
        if (a.lv.ref) return `{ o: ${a.lv.o}, k: ${a.lv.k} }`;
        this.err('Hier muss eine Variable stehen.', node);
      }
      return this.conv(this.expr(node), p.t, node);
    });
    return { c: `(yield* F.${name}(${args.join(', ')}))`, t: u.ret };
  }

  /** Argument mit Typ für Ausgaben: Wert, Kennung. */
  typed(node) {
    const a = this.expr(node);
    if (a.t.k === 'void') this.err('Eine void-Funktion liefert nichts zum Ausgeben.', node);
    if (a.t.k === 'obj' && a.t.cls !== 'String') this.err(`${a.t.name} lässt sich nicht ausgeben.`, node);
    if (a.t.k === 'fn') this.err('Eine Funktion lässt sich nicht ausgeben – Aufruf mit (…)?', node);
    const c = a.isBool ? `(+${a.c})` : a.c;
    return `${c}, ${JSON.stringify(tagOf(a.t))}`;
  }

  argsFor(f, args, plainType = T.i32) {
    const t = f.typed;
    return args.map((a, i) => {
      const isTyped = Array.isArray(t) ? t.includes(i) : t === 'rest0' ? true : t === 'rest1' ? i >= 1 : t === 'rest2' ? i >= 2 : false;
      if (isTyped) return this.typed(a);
      return null;
    }).map((x, i) => x ?? this.plainArg(args[i], plainType));
  }
  plainArg(node, t) {
    const a = this.expr(node);
    if (a.t.k === 'fn') return a.c;
    if (isCharSeq(a.t) || a.t.k === 'obj' || a.t.k === 'ptr' || a.t.k === 'arr' || a.t.k === 'null') return a.t.k === 'arr' ? `RT.ap(${a.c})` : a.c;
    if (isFloat(a.t)) return a.c;
    return this.conv(a, t, node);
  }

  builtinCall(name, f, e) {
    const args = e.args;
    // besondere Prüfungen
    if (name === 'attachInterrupt' || name === 'timerAttachInterrupt') {
      const fi = name === 'attachInterrupt' ? 1 : 1;
      const fa = args[fi];
      const r = fa ? this.expr(fa.k === 'un' && fa.op === '&' ? fa.a : fa) : null;
      if (!r?.fn) this.err(`${name}(): Das ${fi + 1}. Argument ist der Name der ISR-Funktion.`, fa || e);
      const isr = this.funcs.get(r.fn);
      if (isr.params.length || isr.ret.k !== 'void') this.err(`Die ISR ${r.fn}() muss void ${r.fn}(void) sein.`, fa);
      if (!isr.node.isr) this.warn(`ISR ${r.fn}() ohne IRAM_ATTR – auf dem ESP32: void IRAM_ATTR ${r.fn}()`, isr.node);
      this.isrFuncs.add(r.fn);
    }
    if (name === 'pinToggle') {
      const p = this.expr(args[1]);
      if (!(p.t.k === 'ptr' && p.t.to.bool)) this.err('pinToggle(pin, &zustand): Der Zustand ist eine bool-Variable, übergeben mit & (Adresse).', args[1]);
    }
    if (f.ret === 'lv') {
      // bitSet(x, n) …: Makros, die die Variable ändern
      const a = this.expr(args[0]);
      if (!a.lv || !isInt(a.t)) this.err(`${name}() braucht eine ganzzahlige Variable.`, args[0]);
      const n = this.conv(this.expr(args[1]), T.i32, args[1]);
      const v = name === 'bitWrite' ? this.conv(this.expr(args[2]), T.i32, args[2]) : null;
      const body = name === 'bitSet' ? (x) => `${x} | (1 << ${n})` : name === 'bitClear' ? (x) => `${x} & ~(1 << ${n})` : (x) => `(${v} ? ${x} | (1 << ${n}) : ${x} & ~(1 << ${n}))`;
      return { c: this.update(a.lv, (x) => wrap(a.t, body(x)), e), t: a.t };
    }
    if (['sprintf', 'snprintf', 'strcpy', 'strncpy', 'strcat', 'dtostrf', 'itoa', 'memset'].includes(name)) {
      const ti = name === 'dtostrf' ? 3 : name === 'itoa' ? 1 : 0;
      const d = this.expr(args[ti]);
      if (!((d.t.k === 'arr' || d.t.k === 'ptr') && isInt(d.t.of || d.t.to))) this.err(`${name}(): Ziel muss ein char-Feld sein, z. B. char text[17];`, args[ti]);
    }
    let ret = f.ret;
    let argCode;
    if (ret === 'common') {
      const rs = args.map((a) => this.expr(a));
      for (const r of rs) if (!isNum(r.t)) this.err(`${name}() geht nur mit Zahlen.`, e);
      ret = rs.slice(1).reduce((t, r) => common(t, r.t), promote(rs[0].t));
      argCode = rs.map((r, i) => this.conv(r, ret, args[i]));
    } else if (['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sqrt', 'pow', 'exp', 'log', 'log10', 'fabs', 'floor', 'ceil', 'round', 'fmod', 'trunc', 'radians', 'degrees', 'isnan', 'atof'].includes(name)) {
      argCode = args.map((a) => (name === 'atof' ? this.plainArg(a) : this.conv(this.expr(a), T.f64, a)));
    } else argCode = this.argsFor(f, args);
    const call = `RT.f.${name}(${argCode.join(', ')})`;
    return { c: f.gen ? `(yield* ${call})` : call, t: ret };
  }

  methodCall(e) {
    const m = e.f;
    const obj = this.expr(m.a);
    if (m.arrow) this.err('-> gibt es im Labor nicht (nur Objekt.methode()).', m);
    if (obj.t.k !== 'obj') {
      if (obj.t.k === 'lit') this.err('Methoden gehen nicht an Texten in "…" – String("…") benutzen.', m);
      this.err(`${obj.t.name} hat keine Methoden – .${m.name}() geht nicht.`, m);
    }
    const cls = obj.t.cls;
    const f = METHODS[cls]?.[m.name];
    if (!f) {
      const near = nearName(m.name, Object.keys(METHODS[cls] || {}));
      this.err(`${cls} hat keine Methode ${m.name}()${near ? ` – gemeint: ${near}()?` : ''}.`, m);
    }
    this.argCount(`${m.a.name || cls}.${m.name}`, f, e.args, e);
    if (cls === 'String') {
      const args = this.argsFor(f, e.args);
      if (f.mut) {
        if (!obj.lv) this.err(`${m.name}() ändert den String – geht nur an einer String-Variablen.`, m);
        return { c: this.update(obj.lv, (x) => `RT.S.${m.name}(${[x, ...args].join(', ')})`, e), t: f.ret === T.bool ? T.str : f.ret, mutRet: f.ret };
      }
      return { c: `RT.S.${m.name}(${[obj.c, ...args].join(', ')})`, t: f.ret };
    }
    if (cls === 'TwoWire' && m.name === 'begin' && e.args.length === 1) this.warn('Wire.begin(adresse) macht den ESP32 zum I²C-Slave – für das Display: Wire.begin() oder Wire.begin(21, 22).', e);
    if (cls === 'HardwareSerial' && m.name === 'readBytes') { const d = this.expr(e.args[0]); if (!(d.t.k === 'arr' || d.t.k === 'ptr')) this.err('readBytes(puffer, anzahl): Puffer ist ein char-Feld.', e.args[0]); }
    if (cls === 'LiquidCrystal_I2C' && m.name === 'createChar') {
      const d = this.expr(e.args[1]);
      if (!(d.t.k === 'arr' || d.t.k === 'ptr')) this.err('createChar(nummer, muster): Muster ist ein Feld mit 8 Bytes.', e.args[1]);
    }
    const args = this.argsFor(f, e.args);
    const call = `${obj.c}.${m.name}(${args.join(', ')})`;
    return { c: f.gen ? `(yield* ${call})` : call, t: f.ret };
  }
}

// ---------- Hilfen ----------
function numValue(e) {
  const s = e.v;
  const suf = e.suf || '';
  if (/^0[xX]/.test(s)) { const v = parseInt(s.slice(2), 16); return { v, t: suf.includes('u') || v > 0x7fffffff ? T.u32 : T.i32 }; }
  if (/^0[bB]/.test(s)) { const v = parseInt(s.slice(2), 2); return { v, t: suf.includes('u') || v > 0x7fffffff ? T.u32 : T.i32 }; }
  if (/[.eE]/.test(s) && !/^0[xX]/.test(s)) return { v: suf.includes('f') ? Math.fround(Number(s)) : Number(s), t: suf.includes('f') ? T.f32 : T.f64 };
  if (/^0\d/.test(s)) { const v = parseInt(s, 8); return { v, t: T.i32 }; }
  const v = Number(s);
  if (suf.includes('ll')) return { v, t: suf.includes('u') ? T.u64 : T.i64 };
  if (suf.includes('u')) return { v: v >>> 0, t: v > 0xffffffff ? T.u64 : T.u32 };
  if (v > 0x7fffffff) return { v, t: v > 0xffffffff ? T.i64 : T.u32 };
  return { v, t: T.i32 };
}
function numLit(v) { return Object.is(v, -0) ? '-0' : v < 0 ? `(${v})` : String(v); }
function numWrap(t, v) {
  if (t.bool) return v ? 1 : 0;
  const n = Math.trunc(v);
  if (!Number.isFinite(n)) return 0;
  switch (t.bits) {
    case 8: return t.s ? (n << 24) >> 24 : n & 255;
    case 16: return t.s ? (n << 16) >> 16 : n & 65535;
    case 32: return t.s ? n | 0 : n >>> 0;
    default: return n;
  }
}
function numWrapT(t, v) { return t.k === 'float' ? (t.bits === 32 ? Math.fround(v) : v) : numWrap(t, v); }
/** Passt jeder Wert von a ohne Umrechnen in b? */
function fits(a, b) {
  if (a.k !== 'int' || b.k !== 'int') return false;
  if (b.bool) return false;
  if (a.bool) return true;
  if (a.s === b.s) return a.bits <= b.bits;
  if (!a.s && b.s) return a.bits < b.bits;
  return false;
}
function sameBase(a, b) {
  if (a.k !== b.k) return false;
  if (a.k === 'int') return a.bits === b.bits && a.s === b.s && !!a.bool === !!b.bool;
  if (a.k === 'float') return a.bits === b.bits;
  if (a.k === 'ptr') return sameBase(a.to, b.to);
  if (a.k === 'arr') return sameBase(a.of, b.of);
  if (a.k === 'obj') return a.cls === b.cls;
  return true;
}
/** Kennung für Ausgaben: i (ganze Zahl), u (ohne Vorzeichen), c (Zeichen), f (Kommazahl), s (Text/String), p (char-Feld/Zeiger), b (bool). */
function tagOf(t) {
  if (t.k === 'int') return t.bool ? 'b' : t.ch ? 'c' : t.s ? 'i' : 'u';
  if (t.k === 'float') return 'f';
  if (t.k === 'lit' || (t.k === 'obj' && t.cls === 'String')) return 's';
  if (isCharSeq(t)) return 'p';
  if (t.k === 'ptr' || t.k === 'null') return 'x';
  return '?';
}
/** Wie die Variablenanzeige einen Wert zeigt. */
function viewType(t) {
  if (t.k === 'arr') return { k: 'arr', of: viewType(t.of), n: t.n, text: isInt(t.of) && t.of.bits === 8 && !!t.of.ch, name: t.name };
  if (t.k === 'int') return { k: t.bool ? 'bool' : t.ch ? 'char' : 'int', name: t.name };
  if (t.k === 'float') return { k: 'float', name: t.name };
  if (t.k === 'obj') return { k: t.cls === 'String' ? 'string' : 'obj', name: t.name };
  if (t.k === 'ptr') return { k: 'ptr', name: t.name };
  return { k: t.k, name: t.name };
}
/** Ähnlicher Name (Tippfehler, Groß/klein). */
function nearName(name, list) {
  const low = name.toLowerCase();
  let best = null; let bestD = name.length <= 4 ? 2 : 3;
  for (const n of new Set(list)) {
    if (n === name) continue;
    if (n.toLowerCase() === low) return n;
    if (CONSTS[n] !== undefined) continue; // Konstanten nur bei gleicher Schreibweise bis auf groß/klein
    const d = lev(low, n.toLowerCase());
    if (d < bestD && n.length > 2) { best = n; bestD = d; }
  }
  return best;
}
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
