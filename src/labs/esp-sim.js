// ==================== ESP32-LABOR: SIMULATION ====================
//
// ESP32 auf dem Carrier-Board von AS-Elektronik (Bibliothek esp32CarrierBoard.h von R. Rahm) – ohne DOM.
// Das übersetzte Programm (esp-lang.js) läuft als Generator: Jede Anweisung meldet ihre Zeile und kostet
// simulierte Zeit; delay(), LCD, Serial und I²C kosten so viel Zeit wie am echten Board (ungefähr).
// Zwischen zwei Anweisungen kommen Interrupts dran (Taster-Flanken, Hardware-Timer).
//
// Platine: Taster S1–S4 an GPIO 5, 23, 19, 18 (nullaktiv) · LED-Leiste bzw. 7-Segment-Anzeige (Jumper)
// a…h an 9, 10, 14, 4, 33, 15, 13, 32 (nullaktiv: LOW = an) · LCD 16×2 an I²C 0x27 (SDA 21, SCL 22) mit
// Jumper fürs Hintergrundlicht · LM75 an 0x48 · Poti oder LDR (Jumper) an GPIO 34 · Lautsprecher an 27 ·
// LED an 12 (LED_BUILDIN) · DAC an 25/26 · Reset-Taster.

export const BOARD = {
  buttons: [{ id: 'S1', pin: 5 }, { id: 'S2', pin: 23 }, { id: 'S3', pin: 19 }, { id: 'S4', pin: 18 }],
  ledPins: [9, 10, 14, 4, 33, 15, 13, 32], // a b c d e f g h (dp) – LED-Leiste von unten nach oben
  lcdAddr: 0x27, lm75Addr: 0x48, analogPin: 34, speakerPin: 27, backlightPin: 2, ledBuiltin: 12, boardLeds: [12, 2] /* LED 12 (LED_BUILDIN) und LED 2 auf der Platine, aktiv HIGH – am Board geprüft 2026-12-11 */, dacPins: [25, 26], sda: 21, scl: 22,
};
export const BOARD_DEFAULT = { display: 'led', analog: 'poti', backlight: 'on', speaker: 'on', bounce: false };

const STEP_US = 0.2; // eine Anweisung
const LOOP_US = 1; // ein Durchlauf von loop() außen herum
const ISR_US = 2; // Sprung in eine ISR
const LCD_BYTE_US = 450; // ein Byte zum LCD über I²C (100 kHz)
const LCD_SLOW_US = 2000; // clear(), home()
const ANALOG_US = 10;
const I2C_BYTE_US = 100;
const MAX_DEPTH = 200;
const BAD_PINS = new Set([6, 7, 8, 11, 16, 17, 20, 24, 28, 29, 30, 31]);
const ADC_PINS = new Set([32, 33, 34, 35, 36, 37, 38, 39, 0, 2, 4, 12, 13, 14, 15, 25, 26, 27]);

export class RtError extends Error {}
const fail = (msg) => { throw new RtError(msg); };

/** Zeit der Uhr (Browser oder Node). */
const wall = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class EspSim {
  /**
   * compiled: Ergebnis von compileSketch (ok); opts: { board: {…BOARD_DEFAULT}, make: (js) => Funktion(RT) }
   * make: new Function('RT', js) – nur im Worker bzw. im Test (die Seite erlaubt kein eval).
   */
  constructor(compiled, { board = {}, make = null, inputs = {} } = {}) {
    this.meta = compiled.meta;
    this.board = { ...BOARD_DEFAULT, ...board };
    this.now = 0;
    this.line = 0;
    this.paused = false;
    this.stepping = false;
    this.breaks = new Set();
    this.error = null;
    this.halted = false;
    this.hints = [];
    this.hintKeys = new Set();
    this.pins = Array.from({ length: 40 }, () => ({ mode: 0, out: 0, isr: null, last: 1, hi: 0, since: 0, toggles: 0 }));
    this.pressed = {}; // Pin → gedrückt
    this.poti = inputs.poti ?? 0.5;
    this.ldr = inputs.ldr ?? 0.6;
    this.temp = inputs.temp ?? 22.5;
    this.events = []; // { t, run }
    this.timers = [];
    this.pending = [];
    this.lost = 0;
    this.intOn = true;
    this.inIsr = 0;
    this.frames = [];
    this.adcBits = 12;
    this.ledc = { mode: 0, ch: new Map() }; // Kanal (2.x) bzw. Pin (3.x) → { freq, bits, duty, pins:Set }
    this.analogWriteBits = 8;
    this.tone = null; // { pin, freq }
    this.toneLog = []; // Tonwechsel am Lautsprecher [Zeit µs, Hz] – die Anzeige spielt sie taktgenau ab
    this.toneLast = 0;
    this.toneUsed = false;
    this.dac = { 25: null, 26: null };
    this.serial = { begun: false, baud: 0, out: '', rx: '', timeout: 1000, txEnd: 0 };
    this.wire = { begun: false, tx: null, rx: [], lm75Ptr: 0 };
    this.lcd = newLcdState();
    this.frameStart = 0;
    this.rt = this.makeRt();
    const prog = (make || ((js) => new Function('RT', js)))(compiled.js)(this.rt);
    this.G = prog.G;
    this.stack = [{ g: prog.main(), wait: -1, isr: null }];
    this.F = prog.F;
  }

  // ---------- Hinweise ----------
  hint(key, msg) {
    if (this.hintKeys.has(key) || this.hints.length > 40) return;
    this.hintKeys.add(key);
    this.hints.push({ line: this.line, msg });
  }

  // ---------- Ablauf ----------
  /**
   * Bis zur Zeit target (µs) rechnen – höchstens budgetMs Millisekunden echte Zeit.
   * → 'time' | 'budget' | 'pause' | 'idle' | 'error' | 'halt'
   */
  run(target, budgetMs = 12) {
    const t0 = wall();
    let n = 0;
    for (;;) {
      if (this.error) return 'error';
      if (this.halted) return 'halt';
      if (this.paused) return 'pause';
      this.fireDue();
      if (this.pending.length && this.intOn && !this.inIsr) this.startIsr(this.pending.shift());
      const top = this.stack[this.stack.length - 1];
      if (top.wait > this.now) {
        const t = Math.min(top.wait, this.nextEvent(), target);
        if (t === Infinity) return 'idle';
        if (t > this.now) this.now = t;
        if (this.now >= target && top.wait > this.now) return 'time';
        continue;
      }
      if (this.now >= target) return 'time';
      if ((++n & 255) === 0 && wall() - t0 > budgetMs) return 'budget';
      let r;
      try { r = top.g.next(); } catch (e) { this.fail(e); return 'error'; }
      if (r.done) {
        if (top.isr) this.endIsr(top);
        else { this.halted = true; return 'halt'; }
        continue;
      }
      const v = r.value;
      if (typeof v === 'number') {
        if (v === 0) { this.now += LOOP_US; continue; }
        this.now += STEP_US;
        this.line = v;
        this.lineIsr = top.isr;
        if (this.stepping || this.breaks.has(v)) { this.stepping = false; this.paused = true; return 'pause'; }
      } else if (v && v.w !== undefined) {
        top.wait = v.w;
      }
    }
  }

  /** Eine Anweisung weiter (vom Halt aus). */
  step() {
    this.paused = false;
    this.stepping = true;
    const r = this.run(Infinity, 200);
    if (r !== 'pause') this.stepping = false;
    return r;
  }

  fail(e) {
    if (e instanceof RtError) this.error = { line: this.line, msg: e.message };
    else if (e instanceof RangeError || e?.name === 'RangeError') this.error = { line: this.line, msg: 'Stapelüberlauf – Rekursion ohne Ende?' };
    else this.error = { line: this.line, msg: `Interner Fehler im Labor: ${e?.message || e}` };
  }

  startIsr(name) {
    const fn = this.F[name];
    if (!fn) return;
    this.inIsr++;
    this.now += ISR_US;
    this.stack.push({ g: fn(), wait: -1, isr: name });
  }
  endIsr(top) {
    this.stack.pop();
    this.inIsr--;
    // Pegel-Interrupt: solange der Pegel ansteht, gleich wieder
    for (let p = 0; p < 40; p++) {
      const pin = this.pins[p];
      if (pin.isr && pin.isr.fn === top.isr && (pin.isr.mode === 4 || pin.isr.mode === 5)) {
        if (this.level(p) === (pin.isr.mode === 5 ? 1 : 0)) this.pend(pin.isr.fn);
      }
    }
  }
  pend(fn) {
    if (this.pending.includes(fn)) { this.lost++; return; }
    this.pending.push(fn);
  }

  nextEvent() {
    let t = this.events.length ? this.events[0].t : Infinity;
    for (const tm of this.timers) if (tm.next < t) t = tm.next;
    return t;
  }
  schedule(t, run) {
    const ev = { t, run };
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].t > t) i--;
    this.events.splice(i, 0, ev);
  }
  fireDue() {
    while (this.events.length && this.events[0].t <= this.now) this.events.shift().run();
    for (const tm of this.timers) {
      while (tm.next <= this.now) {
        const tf = tm.next;
        if (tm.isr) this.pend(tm.isr);
        if (tm.reload) { tm.base = 0; tm.t0 = tf; tm.next = tf + tm.alarm / tm.rate; } else { tm.alarmOn = false; tm.next = Infinity; }
      }
    }
  }

  // ---------- Pins ----------
  checkPin(pin, what) {
    if (!Number.isInteger(pin) || pin < 0 || pin > 39 || BAD_PINS.has(pin)) fail(`${what}: GPIO ${pin} gibt es am ESP32 des Carrier-Boards nicht (bzw. ist für den Flash belegt).`);
  }
  /** Pegel am Pin: Ausgang → was geschrieben wurde; Eingang → was die Platine liefert. */
  level(pin) {
    const p = this.pins[pin];
    if (p.mode === 3 || p.mode === 0x13) return p.out;
    if (this.pressed[pin] !== undefined || BOARD.buttons.some((b) => b.pin === pin)) {
      if (this.pressed[pin]) return 0;
      return p.mode === 9 ? 0 : 1; // Pull-up (intern oder offen: am Board meist 1)
    }
    if (pin === BOARD.analogPin) return this.analogFrac() > 0.5 ? 1 : 0;
    if (p.mode === 5) return 1;
    if (p.mode === 9) return 0;
    return 0;
  }
  setOut(pin, v) {
    const p = this.pins[pin];
    const nv = v ? 1 : 0;
    if (p.out === nv) return;
    // Zeit HIGH mitschreiben (Helligkeit der LEDs, Ton am Lautsprecher)
    if (p.out) p.hi += this.now - Math.max(p.since, this.frameStart);
    p.since = this.now;
    p.out = nv;
    p.toggles++;
  }
  /** Eingang hat sich geändert (Taster): Flanke → Interrupt. */
  inputChanged(pin) {
    const p = this.pins[pin];
    const lv = this.level(pin);
    if (lv === p.last) return;
    const rising = lv === 1;
    p.last = lv;
    if (!p.isr) return;
    const m = p.isr.mode;
    if (m === 3 || (m === 1 && rising) || (m === 2 && !rising) || (m === 4 && !rising) || (m === 5 && rising)) this.pend(p.isr.fn);
  }
  /** Taster drücken/loslassen (Prellen: ein paar schnelle Wechsel vorher). */
  press(pin, down) {
    if (!!this.pressed[pin] === !!down) return;
    if (this.board.bounce) {
      const steps = [150, 420, 800, 1300, 2100, 3000];
      steps.forEach((dt, i) => this.schedule(this.now + dt, () => { this.pressed[pin] = i % 2 === 0 ? down : !down; this.inputChanged(pin); }));
      this.schedule(this.now + 3600, () => { this.pressed[pin] = down; this.inputChanged(pin); });
      return;
    }
    this.pressed[pin] = down;
    this.inputChanged(pin);
  }
  /** Ton am Lautsprecher aus tone()/ledc (ohne Wechsel per digitalWrite). */
  toneFreq() {
    if (this.board.speaker === 'off') return 0;
    if (this.tone && this.tone.pin === BOARD.speakerPin) return this.tone.freq;
    const pwm = this.pwmOf(BOARD.speakerPin);
    if (pwm && pwm.tone) return pwm.freq;
    if (pwm && pwm.frac > 0 && pwm.frac < 1) return pwm.freq;
    return 0;
  }
  /** Nach jeder Änderung an tone/ledc: Wechsel mit Zeitpunkt merken. */
  spk() {
    const f = this.toneFreq();
    if (f === this.toneLast) return;
    this.toneLast = f;
    if (f) this.toneUsed = true;
    this.toneLog.push([this.now, f]);
    if (this.toneLog.length > 4000) this.toneLog.shift();
  }
  // LDR: heller → größerer Wert (am Board geprüft 2026-12-11; der Schaltplan im Arbeitsblatt zeigt es andersherum)
  analogFrac() { return this.board.analog === 'ldr' ? this.ldr : this.poti; }

  /** Anteil HIGH seit Bildanfang (0…1), danach neues Bild. */
  dutyHigh(pin, span) {
    const p = this.pins[pin];
    const pwm = this.pwmOf(pin);
    if (pwm) return pwm.frac;
    let hi = p.hi;
    if (p.out) hi += this.now - Math.max(p.since, this.frameStart);
    return span > 0 ? Math.max(0, Math.min(1, hi / span)) : p.out;
  }
  pwmOf(pin) {
    for (const c of this.ledc.ch.values()) {
      if (c.pins.has(pin)) return { frac: c.tone ? 0.5 : c.duty / ((1 << c.bits) || 1), freq: c.tone || c.freq, tone: !!c.tone && c.duty > 0 };
    }
    return null;
  }

  // ---------- Bild für die Anzeige ----------
  snapshot({ vars = false } = {}) {
    const span = this.now - this.frameStart;
    const leds = {};
    for (const pin of BOARD.ledPins) {
      const p = this.pins[pin];
      const isOut = p.mode === 3 || p.mode === 0x13 || !!this.pwmOf(pin);
      const hi = isOut ? this.dutyHigh(pin, span) : 1;
      leds[pin] = 1 - hi; // Leiste/7-Segment nullaktiv
    }
    for (const pin of BOARD.boardLeds) {
      const p = this.pins[pin];
      leds[pin] = p.mode === 3 || p.mode === 0x13 || this.pwmOf(pin) ? this.dutyHigh(pin, span) : 0; // aktiv HIGH
    }
    // Lautsprecher: Ton (ledc/tone) oder Wechsel per digitalWrite
    let freq = 0;
    const sp = this.pins[BOARD.speakerPin];
    const pwm = this.pwmOf(BOARD.speakerPin);
    if (this.tone && this.tone.pin === BOARD.speakerPin) freq = this.tone.freq;
    else if (pwm && pwm.tone) freq = pwm.freq;
    else if (pwm && pwm.frac > 0 && pwm.frac < 1) freq = pwm.freq;
    else if (span > 0 && sp.toggles > 4) freq = Math.round(sp.toggles / 2 / (span / 1e6));
    if (this.board.speaker === 'off') freq = 0; // Jumper Lautsprecher offen
    // Jumper Hintergrundlicht auf pwm: Helligkeit = Anteil HIGH an GPIO 2
    const bp = this.pins[BOARD.backlightPin];
    const blPwm = bp.mode === 3 || bp.mode === 0x13 || this.pwmOf(BOARD.backlightPin) ? this.dutyHigh(BOARD.backlightPin, span) : 0;
    const out = {
      t: this.now, line: this.line, isr: this.lineIsr || null, paused: this.paused, error: this.error, halted: this.halted,
      leds, speaker: freq, dac: { ...this.dac }, lcd: lcdView(this.lcd, this.board, blPwm), lost: this.lost,
      serial: this.serial.out, baud: this.serial.begun ? this.serial.baud : 0, hints: this.hints.splice(0),
      tones: this.toneLog.splice(0), toneEv: this.toneUsed,
    };
    this.serial.out = '';
    for (const p of this.pins) { p.hi = 0; p.toggles = 0; p.since = Math.max(p.since, this.now); }
    this.frameStart = this.now;
    if (vars) out.vars = this.vars();
    return out;
  }

  /** Variablen fürs Debuggen: globale und lokale der aktuellen Funktion. */
  vars() {
    const g = (this.meta?.globals || []).map((v) => ({ name: v.name, type: v.type, value: v.cval !== undefined ? fmtView(v.cval, v.view) : fmtView(this.G[v.key], v.view) }));
    const fr = this.frames[this.frames.length - 1];
    let local = [];
    if (fr) {
      const defs = this.meta?.locals?.[fr.name] || [];
      local = defs.filter((d) => d.key in fr.L).map((d) => {
        let v = fr.L[d.key];
        if (d.ref && v && v.o) v = v.o[v.k];
        return { name: d.name, type: d.view.name || '', value: fmtView(v, d.view) };
      });
    }
    return { globals: g, locals: local, fn: fr?.name || null, stack: this.frames.map((f) => f.name) };
  }

  // ---------- Eingaben von außen ----------
  input(m) {
    switch (m.what) {
      case 'button': { const b = BOARD.buttons.find((x) => x.id === m.id); if (b) this.press(b.pin, !!m.down); break; }
      case 'poti': this.poti = clamp01(m.v); break;
      case 'ldr': this.ldr = clamp01(m.v); break;
      case 'temp': this.temp = Math.max(-55, Math.min(125, Number(m.v) || 0)); break;
      case 'board': this.board = { ...this.board, ...m.board }; this.spk(); break;
      case 'serial': this.serial.rx += utf8(String(m.text ?? '')); break;
      default: break;
    }
  }

  // ---------- Laufzeit für das übersetzte Programm ----------
  makeRt() {
    const sim = this;
    const W = { i8: (x) => (x << 24) >> 24, u8: (x) => x & 255, i16: (x) => (x << 16) >> 16, u16: (x) => x & 65535, i32: (x) => x | 0, u32: (x) => x >>> 0, i64: (x) => Math.trunc(x) || 0, b: (x) => (x ? 1 : 0) };
    const wait = (us) => ({ w: sim.now + Math.max(0, us) });
    const noIsrWait = (what) => { if (sim.inIsr) fail(`${what} in einer ISR geht auf dem ESP32 nicht (die ISR muss sofort fertig werden).`); };
    const lits = new Map();
    const oob = (i, n) => fail(`Index ${i} liegt außerhalb des Felds (gültig: 0 … ${n - 1}).`);
    const RT = {
      W, IDLE: { w: Infinity },
      enter(name, L) {
        sim.frames.push({ name, L });
        if (sim.frames.length > MAX_DEPTH) fail('Zu viele verschachtelte Aufrufe – Rekursion ohne Ende?');
      },
      leave() { sim.frames.pop(); },
      ld(a, i) { if (i >= 0 && i < a.length) return a[i]; return oob(i, a.length); },
      st(a, i, v) { if (i >= 0 && i < a.length) { a[i] = v; return v; } return oob(i, a.length); },
      chk(a, i) { if (i >= 0 && i < a.length) return i; return oob(i, a.length); },
      upd(o, k, fn, post, isArr) {
        if (isArr && !(k >= 0 && k < o.length)) oob(k, o.length);
        const old = o[k]; const nv = fn(old); o[k] = nv; return post ? old : nv;
      },
      pref(p, off) {
        if (!p) fail('Zugriff über einen NULL-Zeiger.');
        if (typeof p.k === 'string') { if (off !== 0) fail('Zeigerrechnung geht nur innerhalb von Feldern.'); return p; }
        const k = p.k + off;
        if (!(k >= 0 && k < p.o.length)) fail(`Zeiger zeigt außerhalb des Felds (Element ${k}, gültig: 0 … ${p.o.length - 1}).`);
        return { o: p.o, k };
      },
      pld(p, off) { const r = RT.pref(p, off); return r.o[r.k]; },
      pst(p, off, v) { const r = RT.pref(p, off); r.o[r.k] = v; return v; },
      pupd(p, off, fn, post) { const r = RT.pref(p, off); const old = r.o[r.k]; const nv = fn(old); r.o[r.k] = nv; return post ? old : nv; },
      ap(a) { return { o: a, k: 0 }; },
      ep(a, i) { if (i >= 0 && i <= a.length) return { o: a, k: i }; return oob(i, a.length); },
      padd(p, n) {
        if (!p) fail('Rechnen mit einem NULL-Zeiger.');
        if (typeof p.k === 'string') { if (n !== 0) fail('Zeigerrechnung geht nur innerhalb von Feldern.'); return p; }
        return { o: p.o, k: p.k + n };
      },
      peq(a, b) { if (!a || !b) return !a && !b; return a === b || (a.o === b.o && a.k === b.k); },
      idiv(a, b) { if (b === 0) fail('Division durch 0.'); return Math.trunc(a / b); },
      imod(a, b) { if (b === 0) fail('Division durch 0 (Rest %).'); return a % b; },
      arr(dims, zero) {
        const mk = (d) => (d === dims.length - 1 ? new Array(dims[d]).fill(zero) : Array.from({ length: dims[d] }, () => mk(d + 1)));
        return mk(0);
      },
      fill(prefix, n, mk) { while (prefix.length < n) prefix.push(mk()); return prefix; },
      strArr(s, n) { const a = new Array(n).fill(0); for (let i = 0; i < s.length && i < n; i++) a[i] = sb(s.charCodeAt(i)); return a; },
      cstr(s) {
        let a = lits.get(s);
        if (!a) { a = [...s].map((c) => sb(c.charCodeAt(0))); a.push(0); lits.set(s, a); }
        return { o: a, k: 0 };
      },
      text: readText,
      str: (v, tag, opt) => toStr(v, tag, opt),
      sAt(s, i) { const c = s.charCodeAt(i); return Number.isNaN(c) ? 0 : sb(c); },
      S: STRING_METHODS,
      Serial: null, Wire: null,
      newLcd: (addr, cols, rows) => makeLcd(sim, addr, cols, rows),
      f: null,
    };
    RT.Serial = makeSerial(sim);
    RT.Wire = makeWire(sim);
    const timerOf = (t) => { if (!t || !t.timer) fail('Timer ist NULL – erst timer = timerBegin(…) aufrufen.'); return t; };
    const recalc = (tm) => {
      tm.next = Infinity;
      if (!tm.alarmOn || !tm.running || !tm.isr || !(tm.rate > 0)) return;
      const period = tm.alarm / tm.rate;
      if (tm.reload && period < 10) fail(`Timer-Interrupt alle ${period.toFixed(2)} µs ist zu schnell für das Labor (mindestens 10 µs).`);
      const c = tm.base + (sim.now - tm.t0) * tm.rate;
      if (tm.alarm > c) tm.next = sim.now + (tm.alarm - c) / tm.rate;
      else if (tm.reload) tm.next = sim.now; // Zähler schon darüber: gleich auslösen
    };
    const tcount = (tm) => tm.base + (tm.running ? (sim.now - tm.t0) * tm.rate : 0);
    const ledcChan = (key, what) => {
      const c = sim.ledc.ch.get(key);
      if (!c) fail(sim.ledc.mode === 3 ? `${what}: Pin ${key} ist nicht mit ledcAttach(${key}, frequenz, bits) eingerichtet.` : `${what}: Kanal ${key} ist nicht mit ledcSetup(${key}, frequenz, bits) eingerichtet.`);
      return c;
    };
    const ledcMode = (m, what) => {
      if (sim.ledc.mode && sim.ledc.mode !== m) fail(`${what}: ledcSetup/ledcAttachPin (ESP32-Core 2) und ledcAttach (Core 3) bitte nicht mischen.`);
      sim.ledc.mode = m;
    };
    const isOutPin = (pin) => [3, 0x13].includes(sim.pins[pin].mode);
    RT.f = {
      pinMode(pin, mode) {
        sim.checkPin(pin, 'pinMode');
        if ((mode === 3 || mode === 0x13) && pin >= 34) fail(`GPIO ${pin}: Die Pins 34 bis 39 sind am ESP32 nur Eingänge.`);
        if ((mode === 5 || mode === 9) && pin >= 34) sim.hint(`pu${pin}`, `GPIO ${pin} hat keinen internen Pull-up/Pull-down (34–39).`);
        if (![1, 3, 5, 9, 0x10, 0x13, 0xc0].includes(mode)) fail(`pinMode(${pin}, ${mode}): unbekannte Betriebsart – INPUT, OUTPUT, INPUT_PULLUP …`);
        sim.pins[pin].mode = mode;
        if (mode === 1 && BOARD.buttons.some((b) => b.pin === pin)) sim.hint(`fl${pin}`, `Taster an GPIO ${pin} mit INPUT: Ohne INPUT_PULLUP schwebt der Eingang am echten Board – hier gilt losgelassen = HIGH.`);
        sim.pins[pin].last = sim.level(pin);
      },
      digitalWrite(pin, v) {
        sim.checkPin(pin, 'digitalWrite');
        if (pin >= 34) fail(`digitalWrite(${pin}, …): GPIO 34 bis 39 sind nur Eingänge.`);
        if (!isOutPin(pin)) sim.hint(`dw${pin}`, `digitalWrite(${pin}, …) ohne pinMode(${pin}, OUTPUT) – der Pin gibt nichts aus.`);
        sim.setOut(pin, v);
      },
      digitalRead(pin) {
        sim.checkPin(pin, 'digitalRead');
        if (sim.pins[pin].mode === 0 && BOARD.buttons.some((b) => b.pin === pin)) sim.hint(`dr${pin}`, `digitalRead(${pin}) ohne pinMode – am echten Board fehlt dann der Pull-up (INPUT_PULLUP).`);
        return sim.level(pin);
      },
      analogRead(pin) {
        sim.checkPin(pin, 'analogRead');
        if (!ADC_PINS.has(pin)) fail(`analogRead(${pin}): GPIO ${pin} hat keinen Analog-Eingang (ADC).`);
        sim.now += ANALOG_US;
        let frac = 0;
        if (pin === BOARD.analogPin) frac = sim.analogFrac();
        else sim.hint(`ar${pin}`, `analogRead(${pin}): An GPIO ${pin} hängt auf dem Carrier-Board nichts – Poti/LDR sind an GPIO 34 (A3).`);
        return Math.round(frac * ((1 << sim.adcBits) - 1));
      },
      analogReadMilliVolts(pin) { const raw = RT.f.analogRead(pin); return Math.round((raw / ((1 << sim.adcBits) - 1)) * 3300); },
      analogReadResolution(bits) { if (bits < 9 || bits > 12) fail('analogReadResolution: 9 bis 12 Bit.'); sim.adcBits = bits; },
      analogSetAttenuation() {},
      analogWriteResolution(a, b) { sim.analogWriteBits = b === undefined ? a : b; },
      analogWrite(pin, v) {
        sim.checkPin(pin, 'analogWrite');
        if (pin >= 34) fail(`analogWrite(${pin}, …): GPIO 34 bis 39 sind nur Eingänge.`);
        const key = `a${pin}`;
        let c = sim.ledc.ch.get(key);
        if (!c) { c = { freq: 1000, bits: sim.analogWriteBits, duty: 0, pins: new Set([pin]) }; sim.ledc.ch.set(key, c); }
        c.duty = Math.max(0, Math.min((1 << c.bits), Math.trunc(v)));
      },
      dacWrite(pin, v) {
        if (pin !== 25 && pin !== 26) fail(`dacWrite(${pin}, …): Den DAC gibt es nur an GPIO 25 (DAC1) und 26 (DAC2).`);
        sim.dac[pin] = Math.trunc(v) & 255;
      },
      *delay(ms) { noIsrWait('delay()'); yield wait((ms >>> 0) * 1000); },
      *delayMicroseconds(us) { yield wait(us >>> 0); },
      millis() { return Math.floor(sim.now / 1000) >>> 0; },
      micros() { return Math.floor(sim.now) >>> 0; },
      *pulseIn(pin, state, timeout = 1000000) {
        sim.checkPin(pin, 'pulseIn');
        noIsrWait('pulseIn()');
        sim.hint(`pi${pin}`, `pulseIn(${pin}, …): An GPIO ${pin} liefert auf dem Carrier-Board nichts Impulse (Ultraschall kommt später) – Ergebnis 0 nach ${timeout} µs.`);
        void state;
        yield wait(timeout >>> 0);
        return 0;
      },
      *yield() { yield wait(1); },
      attachInterrupt(pin, fn, mode) {
        sim.checkPin(pin, 'attachInterrupt');
        if (![1, 2, 3, 4, 5].includes(mode)) fail('attachInterrupt: Auslöser RISING, FALLING, CHANGE, ONLOW oder ONHIGH.');
        sim.pins[pin].isr = { fn, mode };
        sim.pins[pin].last = sim.level(pin);
      },
      detachInterrupt(pin) { sim.pins[pin].isr = null; },
      digitalPinToInterrupt(pin) { return pin; },
      interrupts() { sim.intOn = true; },
      noInterrupts() { sim.intOn = false; },
      portENTER_CRITICAL() { sim.intOn = false; },
      portEXIT_CRITICAL() { sim.intOn = true; },
      portENTER_CRITICAL_ISR() {},
      portEXIT_CRITICAL_ISR() {},
      timerBegin(a, div, up) {
        let rate;
        if (div === undefined) { if (!(a > 0)) fail('timerBegin(frequenz): Frequenz in Hz > 0, z. B. timerBegin(1000000).'); rate = a / 1e6; }
        else {
          if (!(a >= 0 && a <= 3)) fail('timerBegin(nummer, teiler, aufwärts): Timer 0 bis 3.');
          if (!(div >= 2 && div <= 65536)) fail('timerBegin: Teiler 2 bis 65536 (80 → 1 MHz).');
          rate = 80 / div;
          if (sim.timers.some((t) => t.num === a)) fail(`Timer ${a} läuft schon.`);
        }
        const tm = { timer: true, num: div === undefined ? sim.timers.length : a, rate, up: up !== 0, running: true, base: 0, t0: sim.now, alarm: 0, reload: false, alarmOn: false, isr: null, next: Infinity };
        if (sim.timers.length >= 4) fail('Der ESP32 hat nur 4 Hardware-Timer.');
        sim.timers.push(tm);
        return tm;
      },
      timerAttachInterrupt(t, fn) { const tm = timerOf(t); tm.isr = fn; if (tm.core3) recalc(tm); else recalc(tm); },
      timerDetachInterrupt(t) { const tm = timerOf(t); tm.isr = null; recalc(tm); },
      timerAlarmWrite(t, alarm, reload) { const tm = timerOf(t); tm.alarm = Number(alarm); tm.reload = !!reload; if (!(tm.alarm > 0)) fail('timerAlarmWrite: Alarmwert > 0.'); recalc(tm); },
      timerAlarmEnable(t) { const tm = timerOf(t); if (!(tm.alarm > 0)) fail('timerAlarmEnable: erst timerAlarmWrite(timer, wert, true).'); tm.alarmOn = true; recalc(tm); },
      timerAlarmDisable(t) { const tm = timerOf(t); tm.alarmOn = false; recalc(tm); },
      timerAlarm(t, alarm, reload) { const tm = timerOf(t); tm.alarm = Number(alarm); tm.reload = !!reload; if (!(tm.alarm > 0)) fail('timerAlarm: Alarmwert > 0.'); tm.alarmOn = true; recalc(tm); },
      timerStart(t) { const tm = timerOf(t); if (!tm.running) { tm.running = true; tm.t0 = sim.now; } recalc(tm); },
      timerStop(t) { const tm = timerOf(t); if (tm.running) { tm.base = tcount(tm); tm.running = false; } recalc(tm); },
      timerRestart(t) { const tm = timerOf(t); tm.base = 0; tm.t0 = sim.now; recalc(tm); },
      timerWrite(t, v) { const tm = timerOf(t); tm.base = Number(v); tm.t0 = sim.now; recalc(tm); },
      timerRead(t) { return Math.floor(tcount(timerOf(t))); },
      timerReadMicros(t) { const tm = timerOf(t); return Math.floor(tcount(tm) / tm.rate); },
      timerReadMillis(t) { const tm = timerOf(t); return Math.floor(tcount(tm) / tm.rate / 1000); },
      timerEnd(t) { const tm = timerOf(t); tm.alarmOn = false; tm.running = false; recalc(tm); },
      ledcSetup(ch, freq, bits) {
        ledcMode(2, 'ledcSetup');
        if (!(ch >= 0 && ch <= 15)) fail('ledcSetup: Kanal 0 bis 15.');
        if (!(bits >= 1 && bits <= 16)) fail('ledcSetup: Auflösung 1 bis 16 Bit.');
        const old = sim.ledc.ch.get(ch);
        sim.ledc.ch.set(ch, { freq, bits, duty: old?.duty || 0, pins: old?.pins || new Set() });
        return freq;
      },
      ledcAttachPin(pin, ch) {
        ledcMode(2, 'ledcAttachPin');
        sim.checkPin(pin, 'ledcAttachPin');
        if (pin >= 34) fail(`ledcAttachPin(${pin}, …): GPIO 34 bis 39 sind nur Eingänge.`);
        const c = ledcChan(ch, 'ledcAttachPin');
        for (const o of sim.ledc.ch.values()) o.pins.delete(pin);
        c.pins.add(pin);
      },
      ledcDetachPin(pin) { for (const o of sim.ledc.ch.values()) o.pins.delete(pin); },
      ledcAttach(pin, freq, bits) {
        ledcMode(3, 'ledcAttach');
        sim.checkPin(pin, 'ledcAttach');
        if (pin >= 34) fail(`ledcAttach(${pin}, …): GPIO 34 bis 39 sind nur Eingänge.`);
        sim.ledc.ch.set(pin, { freq, bits, duty: 0, pins: new Set([pin]) });
        return 1;
      },
      ledcAttachChannel(pin, freq, bits, ch) { void ch; return RT.f.ledcAttach(pin, freq, bits); },
      ledcDetach(pin) { sim.ledc.ch.delete(pin); return 1; },
      ledcWrite(key, duty) {
        if (!sim.ledc.mode) fail('ledcWrite ohne ledcSetup/ledcAttachPin (bzw. ledcAttach) vorher.');
        const c = ledcChan(key, 'ledcWrite');
        const max = 1 << c.bits;
        const d = Math.trunc(duty) >>> 0;
        if (d > max) sim.hint(`lw${key}`, `ledcWrite: Tastgrad ${d} ist größer als ${max} (${c.bits} Bit).`);
        c.duty = Math.min(d, max);
        c.tone = 0;
      },
      ledcRead(key) { return ledcChan(key, 'ledcRead').duty; },
      ledcWriteTone(key, freq) { const c = ledcChan(key, 'ledcWriteTone'); c.tone = freq > 0 ? freq : 0; c.duty = freq > 0 ? 1 << (c.bits - 1) : 0; return freq; },
      ledcReadFreq(key) { const c = ledcChan(key, 'ledcReadFreq'); return c.tone || c.freq; },
      tone(pin, freq, dur) {
        sim.checkPin(pin, 'tone');
        sim.tone = freq > 0 ? { pin, freq } : null;
        if (dur > 0) { const tok = sim.tone; sim.schedule(sim.now + dur * 1000, () => { if (sim.tone === tok) { sim.tone = null; sim.spk(); } }); }
      },
      noTone() { sim.tone = null; },
      map(x, a, b, c, d) {
        const run = (b - a) | 0;
        if (run === 0) { sim.hint('map0', 'map(): in_min und in_max sind gleich – Ergebnis -1.'); return -1; }
        return (Math.trunc(Math.imul((x - a) | 0, (d - c) | 0) / run) + c) | 0;
      },
      constrain(x, a, b) { return x < a ? a : x > b ? b : x; },
      min(a, b) { return a < b ? a : b; },
      max(a, b) { return a > b ? a : b; },
      abs(a) { return a < 0 ? -a : a; },
      sq(a) { return a * a; },
      sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
      sqrt: Math.sqrt, pow: Math.pow, exp: Math.exp, log: Math.log, log10: Math.log10, fabs: Math.abs, floor: Math.floor, ceil: Math.ceil,
      round: (x) => Math.sign(x) * Math.round(Math.abs(x)), fmod: (a, b) => a % b, trunc: Math.trunc,
      radians: (d) => (d * Math.PI) / 180, degrees: (r) => (r * 180) / Math.PI, isnan: (x) => (Number.isNaN(x) ? 1 : 0),
      random(a, b) {
        const lo = b === undefined ? 0 : a; const hi = b === undefined ? a : b;
        if (hi <= lo) return lo;
        return lo + Math.floor(Math.random() * (hi - lo));
      },
      randomSeed() {},
      esp_random() { return Math.floor(Math.random() * 4294967296) >>> 0; },
      bitRead(x, n) { return (x >>> n) & 1; },
      bit(n) { return (1 << n) >>> 0; },
      lowByte(x) { return x & 255; },
      highByte(x) { return (x >>> 8) & 255; },
      sprintf(dst, fmt, ft, ...args) { const s = cFormat(readText(fmt), args); writeText(dst, s, 'sprintf'); return s.length; },
      snprintf(dst, n, fmt, ft, ...args) {
        const s = cFormat(readText(fmt), args);
        if (n > 0) writeText(dst, s.slice(0, n - 1), 'snprintf');
        return s.length;
      },
      strlen(p) { return readText(p).length; },
      strcpy(d, s) { writeText(d, readText(s), 'strcpy'); return d; },
      strncpy(d, s, n) { const t = readText(s).slice(0, n); writeRaw(d, t, n, 'strncpy'); return d; },
      strcat(d, s) { writeText(d, readText(d) + readText(s), 'strcat'); return d; },
      strcmp(a, b) { const x = readText(a); const y = readText(b); return x < y ? -1 : x > y ? 1 : 0; },
      strncmp(a, b, n) { const x = readText(a).slice(0, n); const y = readText(b).slice(0, n); return x < y ? -1 : x > y ? 1 : 0; },
      atoi(p) { return parseCInt(readText(p)); },
      atol(p) { return parseCInt(readText(p)); },
      atof(p) { return parseFloat(readText(p).trim()) || 0; },
      dtostrf(v, width, prec, buf) {
        let s = Number(v).toFixed(Math.max(0, prec | 0));
        const w = width | 0;
        s = w < 0 ? s.padEnd(-w) : s.padStart(w);
        writeText(buf, s, 'dtostrf');
        return buf;
      },
      itoa(v, buf, base) { writeText(buf, (base === 10 ? (v | 0) : (v >>> 0)).toString(base || 10), 'itoa'); return buf; },
      memset(p, v, n) { for (let i = 0; i < n; i++) RT.pst(p, i, v & 255); },
      isDigit: (c) => +(c >= 48 && c <= 57), isdigit: (c) => +(c >= 48 && c <= 57),
      isAlpha: (c) => +((c | 32) >= 97 && (c | 32) <= 122), isalpha: (c) => +((c | 32) >= 97 && (c | 32) <= 122),
      isSpace: (c) => +(c === 32 || (c >= 9 && c <= 13)), isUpperCase: (c) => +(c >= 65 && c <= 90), isLowerCase: (c) => +(c >= 97 && c <= 122),
      toUpperCase: (c) => (c >= 97 && c <= 122 ? c - 32 : c), toupper: (c) => (c >= 97 && c <= 122 ? c - 32 : c),
      toLowerCase: (c) => (c >= 65 && c <= 90 ? c + 32 : c), tolower: (c) => (c >= 65 && c <= 90 ? c + 32 : c),
      // esp32CarrierBoard.h (R. Rahm) – wie dort programmiert
      pinToggle(pin, state) {
        const lib = sim.carrier || (sim.carrier = { old: new Map() });
        const pressedNow = RT.f.digitalRead(pin) === 0;
        let ret = 1;
        const t = Math.floor(sim.now / 1000);
        if (pressedNow) {
          if (t - (lib.old.get(pin) || 0) > 50) { RT.pst(state, 0, RT.pld(state, 0) ? 0 : 1); ret = 0; }
          lib.old.set(pin, t);
        }
        return ret;
      },
      lm75_init() { sim.wire.begun = true; sim.wire.lm75Ptr = 0; },
      lm75_read() { sim.now += 3 * I2C_BYTE_US; return Math.round(sim.temp * 2) / 2; },
      eee895_init() { sim.wire.begun = true; },
      eee895_readCO2() { sim.hint('co2', 'CO2-Sensor (EE895): Das Shield steckt im Labor nicht – Ergebnis 0.'); return 0; },
      eee895_readPressure() { return 0; },
      eee895_readTemp() { return 0; },
    };
    // Tonwechsel mit genauer Zeit festhalten (kurze Noten und Pausen fallen sonst zwischen zwei Bilder)
    for (const k of ['tone', 'noTone', 'ledcWriteTone', 'ledcWriteNote', 'ledcWrite', 'ledcSetup', 'ledcAttach', 'ledcAttachPin', 'ledcAttachChannel', 'ledcDetach', 'ledcDetachPin', 'ledcChangeFrequency']) {
      const fn = RT.f[k];
      if (typeof fn === 'function' && fn.constructor.name === 'Function') RT.f[k] = function (...a) { const r = fn.apply(this, a); sim.spk(); return r; };
    }
    return RT;
  }
}

// ---------- Serial ----------
function makeSerial(sim) {
  const s = sim.serial;
  const send = function* (bytes) {
    if (!bytes) return 0;
    if (!s.begun) { sim.hint('sb', 'Serial.print ohne Serial.begin(…) – am echten Board kommt nichts an.'); return bytes.length; }
    s.out += bytes;
    if (s.out.length > 20000) s.out = s.out.slice(-20000);
    // Sendepuffer 128 Byte: erst wenn er voll ist, wartet das Programm
    const per = 10e6 / (s.baud || 115200);
    s.txEnd = Math.max(s.txEnd, sim.now) + bytes.length * per;
    const ahead = s.txEnd - sim.now - 128 * per;
    if (ahead > 0 && !sim.inIsr) yield { w: sim.now + ahead };
    return bytes.length;
  };
  const waitData = function* () {
    const end = sim.now + s.timeout * 1000;
    while (!s.rx.length && sim.now < end) {
      if (sim.inIsr) return false;
      yield { w: Math.min(end, sim.now + 1000) };
    }
    return s.rx.length > 0;
  };
  return {
    begin(baud) { s.begun = true; s.baud = baud > 0 ? baud : 115200; },
    end() { s.begun = false; },
    *print(v, tag, opt) { return yield* send(printText(v, tag, opt)); },
    *println(v, tag, opt) { return yield* send((v === undefined ? '' : printText(v, tag, opt)) + '\r\n'); },
    *write(v, tag) { return yield* send(tag === 's' || tag === 'p' ? readText(v) : String.fromCharCode(v & 255)); },
    *printf(fmt, ft, ...args) { return yield* send(cFormat(readText(fmt), args)); },
    available() { return s.rx.length; },
    availableForWrite() { return 128; },
    read() { if (!s.rx.length) return -1; const c = s.rx.charCodeAt(0); s.rx = s.rx.slice(1); return c; },
    peek() { return s.rx.length ? s.rx.charCodeAt(0) : -1; },
    *flush() { if (s.txEnd > sim.now) yield { w: s.txEnd }; },
    setTimeout(ms) { s.timeout = Math.max(0, ms >>> 0); },
    *parseInt() {
      for (;;) {
        if (!(yield* waitData())) return 0;
        const c = s.rx[0];
        if (c === '-' || (c >= '0' && c <= '9')) break;
        s.rx = s.rx.slice(1);
      }
      let txt = '';
      if (s.rx[0] === '-') { txt = '-'; s.rx = s.rx.slice(1); }
      for (;;) {
        if (!s.rx.length && !(yield* waitData())) break;
        const c = s.rx[0];
        if (!(c >= '0' && c <= '9')) break;
        txt += c; s.rx = s.rx.slice(1);
      }
      return (parseInt(txt, 10) || 0) | 0;
    },
    *parseFloat() {
      for (;;) {
        if (!(yield* waitData())) return 0;
        const c = s.rx[0];
        if (c === '-' || c === '.' || (c >= '0' && c <= '9')) break;
        s.rx = s.rx.slice(1);
      }
      let txt = '';
      for (;;) {
        if (!s.rx.length && !(yield* waitData())) break;
        const c = s.rx[0];
        if (!(c === '-' && !txt) && !(c >= '0' && c <= '9') && !(c === '.' && !txt.includes('.'))) break;
        txt += c; s.rx = s.rx.slice(1);
      }
      return Math.fround(parseFloat(txt) || 0);
    },
    *readString() {
      let txt = '';
      while (yield* waitData()) { txt += s.rx; s.rx = ''; }
      return txt;
    },
    *readStringUntil(end) {
      let txt = '';
      const e = String.fromCharCode(end & 255);
      while (yield* waitData()) {
        const c = s.rx[0]; s.rx = s.rx.slice(1);
        if (c === e) break;
        txt += c;
      }
      return txt;
    },
    *readBytes(buf, n) {
      let i = 0;
      while (i < n && (yield* waitData())) { const c = s.rx.charCodeAt(0); s.rx = s.rx.slice(1); writeByte(buf, i++, c); }
      return i;
    },
    *readBytesUntil(end, buf, n) {
      let i = 0;
      while (i < n && (yield* waitData())) {
        const c = s.rx.charCodeAt(0); s.rx = s.rx.slice(1);
        if (c === (end & 255)) break;
        writeByte(buf, i++, c);
      }
      return i;
    },
    *find(target) {
      const t = readText(target);
      let got = '';
      while (yield* waitData()) {
        got += s.rx[0]; s.rx = s.rx.slice(1);
        if (got.endsWith(t)) return 1;
      }
      return 0;
    },
  };
}

// ---------- I²C (Wire) ----------
function makeWire(sim) {
  const w = sim.wire;
  const present = (a) => a === BOARD.lcdAddr || a === BOARD.lm75Addr;
  return {
    begin(sda, scl) {
      if (sda !== undefined && scl !== undefined && (sda !== BOARD.sda || scl !== BOARD.scl)) sim.hint('i2cpins', `Wire.begin(${sda}, ${scl}): Auf dem Carrier-Board liegt I²C an SDA 21 und SCL 22.`);
      w.begun = true;
      return 1;
    },
    setClock() {},
    beginTransmission(addr) { w.tx = { addr: addr & 127, bytes: [] }; },
    write(v, tag) {
      if (!w.tx) fail('Wire.write ohne Wire.beginTransmission(adresse) vorher.');
      const s = tag === 's' || tag === 'p' ? readText(v) : String.fromCharCode(v & 255);
      for (const c of s) w.tx.bytes.push(c.charCodeAt(0));
      return s.length;
    },
    *endTransmission() {
      if (!w.begun) sim.hint('wb', 'Wire.endTransmission ohne Wire.begin() vorher.');
      const tx = w.tx;
      w.tx = null;
      if (!tx) return 4;
      yield { w: sim.now + (tx.bytes.length + 1) * I2C_BYTE_US };
      if (!present(tx.addr)) { sim.hint(`na${tx.addr}`, `I²C: An Adresse 0x${tx.addr.toString(16)} antwortet niemand (LCD 0x27, LM75 0x48).`); return 2; }
      if (tx.addr === BOARD.lm75Addr && tx.bytes.length) w.lm75Ptr = tx.bytes[0] & 3;
      return 0;
    },
    *requestFrom(addr, n) {
      if (!w.begun) sim.hint('wb', 'Wire.requestFrom ohne Wire.begin() vorher.');
      yield { w: sim.now + (n + 1) * I2C_BYTE_US };
      w.rx = [];
      if (addr === BOARD.lm75Addr) {
        let bytes;
        if (w.lm75Ptr === 0) {
          const raw = Math.round(sim.temp * 2) & 0x1ff; // 9 Bit, 0,5 °C
          bytes = [(raw >> 1) & 0xff, (raw & 1) << 7];
        } else if (w.lm75Ptr === 1) bytes = [0];
        else bytes = [w.lm75Ptr === 2 ? 75 : 80, 0];
        for (let i = 0; i < n; i++) w.rx.push(bytes[i % bytes.length]);
        return n;
      }
      if (!present(addr)) sim.hint(`na${addr}`, `I²C: An Adresse 0x${(addr & 127).toString(16)} antwortet niemand (LCD 0x27, LM75 0x48).`);
      return 0;
    },
    available() { return w.rx.length; },
    read() { return w.rx.length ? w.rx.shift() : -1; },
  };
}

// ---------- LCD 16×2 (HD44780 hinter PCF8574 an 0x27) ----------
function newLcdState() {
  return { ready: false, dd: new Uint8Array(128).fill(32), cg: new Uint8Array(64), ac: 0, cgMode: false, inc: 1, autoscroll: false, shift: 0, on: true, cursor: false, blink: false, light: false, level: 255 };
}
function lcdView(l, board, blPwm = 0) {
  // ON: immer an; pwm: GPIO 2 (z. B. ledcWrite) steuert die Helligkeit; prg/OFF: lcd.backlight()/noBacklight()
  const bl = board.backlight === 'on' ? 1 : board.backlight === 'pwm' ? blPwm : l.light ? l.level / 255 : 0;
  const lines = [];
  for (let r = 0; r < 2; r++) {
    const row = [];
    for (let c = 0; c < 16; c++) row.push(l.dd[(r ? 0x40 : 0) + ((c + l.shift + 40) % 40)]);
    lines.push(row);
  }
  let cur = null;
  if (l.ready && (l.cursor || l.blink) && !l.cgMode) {
    const row = l.ac >= 0x40 ? 1 : 0;
    const col = ((l.ac - (row ? 0x40 : 0)) - l.shift + 40) % 40;
    if (col < 16) cur = { row, col, line: l.cursor, blink: l.blink };
  }
  return { ready: l.ready, on: l.on, light: bl, lines, cg: Array.from(l.cg), cursor: cur };
}
function makeLcd(sim, addr, cols, rows) {
  const l = sim.lcd;
  const mine = addr === BOARD.lcdAddr;
  if (!mine) sim.hint('lcdaddr', `LiquidCrystal_I2C lcd(0x${addr.toString(16)}, …): Das LCD auf dem Carrier-Board hat die Adresse 0x27 – so bleibt es leer.`);
  if (mine && (cols !== 16 || rows !== 2)) sim.hint('lcdsize', `LCD ${cols}×${rows}: Auf dem Board sitzt ein Display mit 16 Spalten und 2 Zeilen.`);
  const offs = [0x00, 0x40, 0x14, 0x54];
  const cost = (n) => ({ w: sim.now + n * LCD_BYTE_US });
  const need = () => { if (mine && !l.ready) sim.hint('lcdinit', 'lcd.init() (oder lcd.begin()) fehlt – ohne bleibt das Display leer.'); return mine && l.ready; };
  const advance = () => {
    if (l.cgMode) { l.ac = (l.ac + 1) & 63; return; }
    let a = l.ac + l.inc;
    if (l.inc > 0) { if (a === 0x28) a = 0x40; else if (a === 0x68) a = 0; }
    else { if (a === -1) a = 0x67; else if (a === 0x3f) a = 0x27; }
    l.ac = a;
    if (l.autoscroll) l.shift = (l.shift + l.inc + 40) % 40;
  };
  const putByte = (b) => {
    if (!need()) return;
    if (l.cgMode) l.cg[l.ac & 63] = b & 0x1f;
    else l.dd[l.ac & 127] = b & 255;
    advance();
  };
  const putText = function* (s) {
    for (let i = 0; i < s.length; i++) putByte(s.charCodeAt(i));
    if (s.length) yield cost(s.length);
    return s.length;
  };
  const cmd = function* (fn, n = 1) { if (mine) fn(); yield cost(n); };
  return {
    *init() {
      yield { w: sim.now + 50000 };
      if (!mine) return;
      sim.wire.begun = true;
      Object.assign(l, newLcdState(), { ready: true, light: false });
    },
    *begin() { yield* this.init(); },
    *clear() { if (need()) { l.dd.fill(32); l.ac = 0; l.shift = 0; l.cgMode = false; l.inc = 1; } yield { w: sim.now + LCD_SLOW_US + LCD_BYTE_US }; },
    *home() { if (need()) { l.ac = 0; l.shift = 0; l.cgMode = false; } yield { w: sim.now + LCD_SLOW_US + LCD_BYTE_US }; },
    *setCursor(c, r) {
      if (need()) {
        const row = Math.max(0, Math.min(r, (rows || 2) - 1));
        if (r >= (rows || 2)) sim.hint('lcdrow', `setCursor(${c}, ${r}): Zeile ${r} gibt es nicht – das Display hat die Zeilen 0 und 1.`);
        l.ac = ((c & 255) + offs[row & 3]) & 127;
        l.cgMode = false;
      }
      yield cost(1);
    },
    *cursor() { yield* cmd(() => { l.cursor = true; }); },
    *noCursor() { yield* cmd(() => { l.cursor = false; }); },
    *blink() { yield* cmd(() => { l.blink = true; }); },
    *noBlink() { yield* cmd(() => { l.blink = false; }); },
    *display() { yield* cmd(() => { l.on = true; }); },
    *noDisplay() { yield* cmd(() => { l.on = false; }); },
    *backlight() { yield* cmd(() => { l.light = true; l.level = 255; }); },
    *noBacklight() { yield* cmd(() => { l.light = false; }); },
    *setBacklight(v) { yield* cmd(() => { l.light = v > 0; l.level = 255; }); },
    *scrollDisplayLeft() { yield* cmd(() => { l.shift = (l.shift + 1) % 40; }); },
    *scrollDisplayRight() { yield* cmd(() => { l.shift = (l.shift + 39) % 40; }); },
    *leftToRight() { yield* cmd(() => { l.inc = 1; }); },
    *rightToLeft() { yield* cmd(() => { l.inc = -1; }); },
    *autoscroll() { yield* cmd(() => { l.autoscroll = true; }); },
    *noAutoscroll() { yield* cmd(() => { l.autoscroll = false; }); },
    *createChar(n, pat) {
      if (need()) {
        const loc = n & 7;
        for (let i = 0; i < 8; i++) l.cg[loc * 8 + i] = (Array.isArray(pat) ? (pat[i] ?? 0) : RT_pld(pat, i)) & 0x1f;
        l.cgMode = true; // wie die Bibliothek: Adresse steht danach im CGRAM – erst setCursor/clear/home
        l.ac = (loc * 8 + 8) & 63;
      }
      yield cost(9);
    },
    *print(v, tag, opt) { return yield* putText(printText(v, tag, opt)); },
    *println(v, tag, opt) { return yield* putText((v === undefined ? '' : printText(v, tag, opt)) + '\r\n'); },
    *write(v, tag) { return yield* putText(tag === 's' || tag === 'p' ? readText(v) : String.fromCharCode(v & 255)); },
    *printf(fmt, ft, ...args) { return yield* putText(cFormat(readText(fmt), args)); },
  };
}
function RT_pld(p, i) {
  if (!p) return 0;
  if (Array.isArray(p)) return p[i] ?? 0;
  return Array.isArray(p.o) ? (p.o[p.k + i] ?? 0) : 0;
}

// ---------- Text ----------
/** Byte (vorzeichenbehaftetes char wie auf dem ESP32? Nein: char ist dort signed) */
function sb(c) { c &= 255; return c > 127 ? c - 256 : c; }
/** Text aus "…" (JS-Byte-Text), char-Feld oder Zeiger lesen (bis \0). */
function readText(v) {
  if (typeof v === 'string') return v;
  if (v == null) fail('Text über einen NULL-Zeiger.');
  let a; let k = 0;
  if (Array.isArray(v)) a = v;
  else if (Array.isArray(v.o)) { a = v.o; k = v.k; } else return String.fromCharCode(v.o[v.k] & 255);
  let s = '';
  for (let i = k; i < a.length; i++) {
    const c = a[i] & 255;
    if (!c) return s;
    s += String.fromCharCode(c);
  }
  fail('Text ohne abschließendes \\0 – das Feld ist voll bis zum Ende.');
  return s;
}
function writeByte(dst, i, c) {
  const a = Array.isArray(dst) ? dst : dst?.o;
  const k = (Array.isArray(dst) ? 0 : dst?.k || 0) + i;
  if (!Array.isArray(a)) fail('Ziel ist kein char-Feld.');
  if (k >= a.length) fail(`Pufferüberlauf: Das Feld hat nur ${a.length} Plätze.`);
  a[k] = sb(c);
}
function writeText(dst, s, what) {
  const a = Array.isArray(dst) ? dst : dst?.o;
  const k = Array.isArray(dst) ? 0 : dst?.k || 0;
  if (!Array.isArray(a)) fail(`${what}: Ziel ist kein char-Feld.`);
  if (k + s.length + 1 > a.length) fail(`${what}: Pufferüberlauf – „${s}“ braucht ${s.length + 1} Zeichen (mit \\0), im Feld ist Platz für ${a.length - k}.`);
  for (let i = 0; i < s.length; i++) a[k + i] = sb(s.charCodeAt(i));
  a[k + s.length] = 0;
}
function writeRaw(dst, s, n, what) {
  const a = Array.isArray(dst) ? dst : dst?.o;
  const k = Array.isArray(dst) ? 0 : dst?.k || 0;
  if (!Array.isArray(a)) fail(`${what}: Ziel ist kein char-Feld.`);
  if (k + n > a.length) fail(`${what}: Pufferüberlauf.`);
  for (let i = 0; i < n; i++) a[k + i] = i < s.length ? sb(s.charCodeAt(i)) : 0;
}
function utf8(s) { let out = ''; for (const b of new TextEncoder().encode(s)) out += String.fromCharCode(b); return out; }
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
function parseCInt(s) { const m = /^\s*([+-]?\d+)/.exec(s); return m ? parseInt(m[1], 10) | 0 : 0; }

/** Print::print wie bei Arduino. */
function printText(v, tag, opt) {
  switch (tag) {
    case 's': return v;
    case 'p': return readText(v);
    case 'c': return opt !== undefined ? numText(v, opt) : String.fromCharCode(v & 255);
    case 'f': return floatText(v, opt === undefined ? 2 : opt);
    case 'b': case 'i': case 'u': return numText(v, opt === undefined ? 10 : opt);
    case 'x': return v ? '0x3ffb0000' : '0';
    default: return String(v);
  }
}
function numText(v, base) {
  if (base === 0) return String.fromCharCode(v & 255);
  if (base === 10) return String(Math.trunc(v));
  const u = v < 0 ? (v >>> 0) : v;
  return Math.trunc(u).toString(base < 2 ? 10 : base).toUpperCase();
}
function floatText(v, digits) {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return 'inf';
  if (v > 4294967040) return 'ovf';
  if (v < -4294967040) return 'ovf';
  let d = Math.max(0, digits | 0);
  let x = v;
  let s = '';
  if (x < 0) { s = '-'; x = -x; }
  x += 0.5 / 10 ** d; // Arduino rundet so
  const ip = Math.floor(x);
  s += String(ip);
  if (d > 0) {
    s += '.';
    let rem = x - ip;
    while (d-- > 0) { rem *= 10; const dg = Math.floor(rem); s += dg; rem -= dg; }
  }
  return s;
}
/** String(…) aus Arduino. */
function toStr(v, tag, opt) {
  if (tag === 's') return v;
  if (tag === 'p') return readText(v);
  if (tag === 'c') return String.fromCharCode(v & 255);
  if (tag === 'f') return floatText(v, opt === undefined ? 2 : opt);
  return numText(v, opt === undefined ? 10 : opt);
}
/** printf/sprintf-Format mit Argumenten [wert, kennung, wert, kennung …]. */
function cFormat(fmt, args) {
  let ai = 0;
  const nextArg = () => { const v = args[ai]; const t = args[ai + 1]; ai += 2; return [v, t]; };
  return fmt.replace(/%([-+ 0#]*)(\*|\d+)?(?:\.(\*|\d+))?(hh|h|ll|l|z|j|t|L)?([diuxXoceEfFgGsp%])/g, (m, flags, width, prec, _len, conv) => {
    if (conv === '%') return '%';
    let w = width === '*' ? nextArg()[0] : width !== undefined ? parseInt(width, 10) : 0;
    let p = prec === '*' ? nextArg()[0] : prec !== undefined ? parseInt(prec, 10) : undefined;
    let left = flags.includes('-');
    if (w < 0) { left = true; w = -w; }
    if (ai >= args.length) fail(`printf/sprintf: Zu wenig Werte für das Format „${fmt}“.`);
    const [v, tag] = nextArg();
    let s;
    let num = false;
    switch (conv) {
      case 'd': case 'i': { const n = tag === 'f' ? Math.trunc(v) : v; s = String(Math.abs(Math.trunc(n))); if (p !== undefined) s = s.padStart(p, '0'); if (n < 0) s = `-${s}`; else if (flags.includes('+')) s = `+${s}`; else if (flags.includes(' ')) s = ` ${s}`; num = true; break; }
      case 'u': s = String(Math.trunc(v) >>> 0); if (p !== undefined) s = s.padStart(p, '0'); num = true; break;
      case 'x': case 'X': case 'o': {
        s = (Math.trunc(v) >>> 0).toString(conv === 'o' ? 8 : 16);
        if (conv === 'X') s = s.toUpperCase();
        if (p !== undefined) s = s.padStart(p, '0');
        if (flags.includes('#') && v) s = (conv === 'o' ? '0' : conv === 'X' ? '0X' : '0x') + s;
        num = true; break;
      }
      case 'c': s = String.fromCharCode(v & 255); break;
      case 's': s = tag === 's' ? v : tag === 'p' ? readText(v) : fail('%s braucht einen Text.'); if (p !== undefined) s = s.slice(0, p); break;
      case 'p': s = `0x${(v ? 0x3ffb0000 : 0).toString(16)}`; break;
      default: {
        const x = Number(v);
        const pp = p === undefined ? 6 : p;
        if (conv === 'f' || conv === 'F') s = x.toFixed(pp);
        else if (conv === 'e' || conv === 'E') { s = x.toExponential(pp).replace(/e([+-])(\d)$/, 'e$10$2'); if (conv === 'E') s = s.toUpperCase(); }
        else { s = String(Number(x.toPrecision(pp || 1))); if (conv === 'G') s = s.toUpperCase(); }
        if (x >= 0 && flags.includes('+')) s = `+${s}`;
        num = true;
      }
    }
    if (s.length < w) {
      if (left) s = s.padEnd(w);
      else if (num && flags.includes('0')) { const sign = /^[+-]/.test(s) ? s[0] : ''; s = sign + s.slice(sign.length).padStart(w - sign.length, '0'); }
      else s = s.padStart(w);
    }
    return s;
  });
}

const STRING_METHODS = {
  length: (s) => s.length,
  toInt: (s) => parseCInt(s),
  toFloat: (s) => Math.fround(parseFloat(s) || 0),
  charAt: (s, i) => { const c = s.charCodeAt(i); return Number.isNaN(c) ? 0 : sb(c); },
  substring(s, a, b) { let x = a; let y = b === undefined ? s.length : b; if (x > y) [x, y] = [y, x]; return s.slice(Math.max(0, x), Math.max(0, y)); },
  indexOf: (s, v, tag, from = 0) => s.indexOf(tag === 'c' || tag === 'i' || tag === 'u' ? String.fromCharCode(v & 255) : toStr(v, tag), from),
  lastIndexOf: (s, v, tag, from) => s.lastIndexOf(tag === 'c' || tag === 'i' || tag === 'u' ? String.fromCharCode(v & 255) : toStr(v, tag), from === undefined ? Infinity : from),
  equals: (s, v, tag) => +(s === toStr(v, tag)),
  equalsIgnoreCase: (s, v, tag) => +(s.toLowerCase() === toStr(v, tag).toLowerCase()),
  startsWith: (s, v, tag) => +s.startsWith(toStr(v, tag)),
  endsWith: (s, v, tag) => +s.endsWith(toStr(v, tag)),
  compareTo: (s, v, tag) => { const t = toStr(v, tag); return s < t ? -1 : s > t ? 1 : 0; },
  c_str: (s) => s,
  isEmpty: (s) => +(s.length === 0),
  trim: (s) => s.replace(/^[\s]+|[\s]+$/g, ''),
  toUpperCase: (s) => s.replace(/[a-z]/g, (c) => c.toUpperCase()),
  toLowerCase: (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase()),
  replace: (s, a, ta, b, tb) => {
    const x = ta === 'c' ? String.fromCharCode(a & 255) : toStr(a, ta);
    const y = tb === 'c' ? String.fromCharCode(b & 255) : toStr(b, tb);
    return x ? s.split(x).join(y) : s;
  },
  remove: (s, i, n) => (n === undefined ? s.slice(0, i) : s.slice(0, i) + s.slice(i + n)),
  concat: (s, v, tag) => s + toStr(v, tag),
  setCharAt: (s, i, c) => (i >= 0 && i < s.length ? s.slice(0, i) + String.fromCharCode(c & 255) + s.slice(i + 1) : s),
};

/** Wert für die Variablenanzeige. */
export function fmtView(v, view) {
  if (v === undefined) return '–';
  switch (view?.k) {
    case 'bool': return v ? 'true' : 'false';
    case 'char': { const c = v & 255; return c >= 32 && c < 127 ? `${v} '${String.fromCharCode(c)}'` : String(v); }
    case 'int': return String(v);
    case 'float': return Number.isInteger(v) ? `${v}.0` : String(Number(v.toPrecision(7)));
    case 'string': return JSON.stringify(v);
    case 'ptr': if (!v) return 'NULL'; if (v.timer) return 'Timer'; return Array.isArray(v.o) ? `→ Feld[${v.k}]` : `→ ${String(v.k).replace(/\$.*$/, '')}`;
    case 'arr': {
      if (!Array.isArray(v)) return '–';
      if (view.text) {
        const z = v.indexOf(0);
        const s = (z < 0 ? v : v.slice(0, z)).map((c) => ((c & 255) >= 32 && (c & 255) < 127 ? String.fromCharCode(c & 255) : '·')).join('');
        return `"${s}"`;
      }
      const items = v.slice(0, 16).map((x) => fmtView(x, view.of));
      return `{${items.join(', ')}${v.length > 16 ? ', …' : ''}}`;
    }
    case 'obj': return v && v.timer ? 'Timer' : '(Objekt)';
    default: return v === null ? 'NULL' : typeof v === 'object' ? (v.timer ? 'Timer' : '(…)') : String(v);
  }
}
