// ESP32-Labor: Arduino-C++ übersetzen (esp-lang.js), simulieren (esp-sim.js), Beispiele, Vorgabe/Stand, Druckbild.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileSketch, sketchFile } from '../src/labs/esp-lang.js';
import { EspSim } from '../src/labs/esp-sim.js';
import { ESP_EXAMPLES } from '../src/labs/esp-examples.js';
import { lcdGlyph } from '../src/labs/esp-board.js';
import { highlightCode } from '../src/labs/code-core.js';
import { labMerge, labValidate, labSvg, labDefault, LAB_NAMES } from '../src/labs/lab-core.js';

function sim(src, opts) {
  const c = compileSketch(src);
  assert.ok(c.ok, JSON.stringify(c.errors));
  return new EspSim(c, opts);
}
/** setup() mit Ausgabe über Serial → Text. */
function out(body, globals = '') {
  const s = sim(`${globals}\nvoid setup() { Serial.begin(115200);\n${body}\n}\nvoid loop() {}`);
  s.run(5e6, 2000);
  const sn = s.snapshot();
  assert.equal(sn.error, null, JSON.stringify(sn.error));
  return sn.serial.replace(/\r\n/g, '\n');
}
const err = (src) => compileSketch(src).errors[0];
const lcdText = (sn) => sn.lcd.lines.map((r) => r.map((c) => String.fromCharCode(c)).join('').trimEnd());

test('ESP32: alle Beispiele übersetzen und laufen ohne Fehler', () => {
  for (const ex of ESP_EXAMPLES) {
    const s = sim(ex.code, { board: ex.board });
    s.run(1.5e6, 2000);
    assert.equal(s.snapshot().error, null, ex.id);
  }
});

test('ESP32: Ganzzahlen wie auf dem ESP32 (Überlauf, Division, unsigned)', () => {
  assert.equal(out('uint8_t a = 250; a += 10; Serial.println(a);'), '4\n');
  assert.equal(out('int8_t b = 127; b++; Serial.println(b);'), '-128\n');
  assert.equal(out('int x = 7 / 2; int y = -7 / 2; int z = -7 % 3; Serial.println(x); Serial.println(y); Serial.println(z);'), '3\n-3\n-1\n');
  assert.equal(out('unsigned long a = 5; unsigned long b = 10; Serial.println(a - b);'), '4294967291\n');
  assert.equal(out('int big = 2147483647; big = big + 1; Serial.println(big);'), '-2147483648\n');
  assert.equal(out('float f = 10 / 4; float g = 10 / 4.0; Serial.println(f); Serial.println(g, 3);'), '2.00\n2.500\n');
  assert.equal(out("char c = 'A'; Serial.println(c); Serial.println(c + 1); byte b = 65; Serial.println(b);"), 'A\n66\n65\n');
  assert.equal(out('Serial.println(255, HEX); Serial.println(5, BIN); Serial.println(-1, HEX);'), 'FF\n101\nFFFFFFFF\n');
  assert.equal(out('bool t = 5; Serial.println(t); Serial.println(!t);'), '1\n0\n');
  assert.equal(out('int a = 3; a <<= 2; a |= 1; Serial.println(a); Serial.println(a >> 1); Serial.println(~a);'), '13\n6\n-14\n');
});

test('ESP32: Felder, Zeiger, Referenzen, static, enum, switch, Funktionen vor der Definition', () => {
  const g = `
enum farbe { ROT, GRUEN = 5, BLAU };
int feld[2][3] = {{1, 2, 3}, {4, 5, 6}};
void tausche(int &a, int &b) { int t = a; a = b; b = t; }
void setze(int *p, int n) { for (int i = 0; i < n; i++) p[i] = i * i; }
int zaehle() { static int n = 0; n++; return n; }
int fak(int n) { return n <= 1 ? 1 : n * fak(n - 1); }`;
  assert.equal(out(`int x = 1, y = 2; tausche(x, y); Serial.println(x * 10 + y);
int a[4]; setze(a, 4); Serial.println(a[3]);
zaehle(); zaehle(); Serial.println(zaehle());
Serial.println(feld[1][2] + BLAU);
Serial.println(fak(5));
Serial.println(spaeter(4));
for (int i = 0; i < 4; i++) { switch (i) { case 0: case 1: Serial.print('a'); break; case 2: Serial.print('b'); default: Serial.print('c'); } }
Serial.println();
Serial.println(sizeof(feld) / sizeof(feld[0]));`, g + '\nint spaeter(int q);\nint spaeter(int q) { return q * 2; }'), '21\n9\n3\n12\n120\n8\naabcc\n2\n');
});

test('ESP32: sprintf, String, Serial.parseInt', () => {
  assert.equal(out('char buf[16]; sprintf(buf, "%5u|%-3d|%02X", 42, 7, 10); Serial.println(buf); Serial.printf("%.2f %s\\n", 3.14159, "ok");'), '   42|7  |0A\n3.14 ok\n');
  assert.equal(out('String s = "Wert: "; s += 12; s += String(2.5, 1); Serial.println(s); Serial.println(s.length()); String t = "  hallo "; t.trim(); t.toUpperCase(); Serial.println(t); Serial.println(String("42").toInt() + 1);'), 'Wert: 122.5\n11\nHALLO\n43\n');
  const s = sim('void setup() { Serial.begin(9600); }\nvoid loop() { if (Serial.available()) { int n = Serial.parseInt(); Serial.println(n * 2); while (Serial.available()) Serial.read(); } }');
  s.run(1e5, 1000);
  s.input({ what: 'serial', text: 'abc 21\n' });
  s.run(3e6, 2000);
  assert.equal(s.snapshot().serial, '42\r\n');
});

test('ESP32: Laufzeitfehler mit Zeile (Feldgrenze, Division durch 0, Pufferüberlauf, delay in ISR)', () => {
  const run = (src) => { const s = sim(src); s.run(2e6, 2000); return s.snapshot().error; };
  let e = run('int a[3];\nvoid setup() {\n  for (int i = 0; i <= 3; i++)\n    a[i] = i;\n}\nvoid loop() {}');
  assert.equal(e.line, 4);
  assert.match(e.msg, /Index 3 liegt außerhalb/);
  e = run('int n = 0;\nvoid setup() {\n  int x = 5 / n;\n}\nvoid loop() {}');
  assert.equal(e.line, 3);
  assert.match(e.msg, /Division durch 0/);
  e = run('void setup() {\n  char b[4];\n  sprintf(b, "%d", 12345);\n}\nvoid loop() {}');
  assert.match(e.msg, /Pufferüberlauf/);
  e = run('void IRAM_ATTR isr() { delay(10); }\nvoid setup() { pinMode(19, INPUT_PULLUP); attachInterrupt(19, isr, FALLING); }\nvoid loop() {}');
  assert.equal(e, null);
  const s = sim('void IRAM_ATTR isr() {\n  delay(10);\n}\nvoid setup() { pinMode(19, INPUT_PULLUP); attachInterrupt(19, isr, FALLING); }\nvoid loop() {}');
  s.run(1e5, 1000);
  s.input({ what: 'button', id: 'S3', down: true });
  s.run(2e5, 1000);
  assert.match(s.snapshot().error.msg, /ISR/);
  e = run('void setup() { pinMode(35, OUTPUT); }\nvoid loop() {}');
  assert.match(e.msg, /nur Eingänge/);
});

test('ESP32: Fehler beim Übersetzen sind verständlich', () => {
  assert.match(err('void setup() { lcd.init(); }\nvoid loop() {}').msg, /lcd ist unbekannt/);
  assert.match(err('LiquidCrystal_I2C lcd(0x27, 16, 2);\nvoid setup() {}\nvoid loop() {}').msg, /#include <LiquidCrystal_I2C.h> fehlt/);
  assert.match(err('void setup() { pinToggle(19, 0); }\nvoid loop() {}').msg, /esp32CarrierBoard.h/);
  assert.match(err('void setup() { digitalWrit(9, LOW); }\nvoid loop() {}').msg, /gemeint: digitalWrite/);
  assert.match(err('void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() {}').msg, /LED_BUILDIN/);
  assert.match(err('void setup() {\n  int x = 3\n}\nvoid loop() {}').msg, /; fehlt/);
  assert.equal(err('void setup() {\n  int x = 3\n}\nvoid loop() {}').line, 2);
  assert.match(err('void setup() {}').msg, /loop\(\) fehlt/);
  assert.match(err('#include <WiFi.h>\nvoid setup() {}\nvoid loop() {}').msg, /gibt es im ESP32-Labor nicht/);
  assert.match(err('const int a = 1;\nvoid setup() { a = 2; }\nvoid loop() {}').msg, /const/);
  const w = compileSketch('int n;\nvoid IRAM_ATTR isr() { n++; }\nvoid setup() { attachInterrupt(19, isr, FALLING); }\nvoid loop() { if (n = 3) {} }').warnings.map((x) => x.msg).join(' | ');
  assert.match(w, /volatile/);
  assert.match(w, /„==“/);
});

test('ESP32: Taster, Interrupt mit Prellen, Hardware-Timer im Takt', () => {
  // Interrupt: jede fallende Flanke zählt – mit Prellen mehrfach
  const src = 'volatile int n = 0;\nvoid IRAM_ATTR isr() { n++; }\nvoid setup() { pinMode(19, INPUT_PULLUP); attachInterrupt(19, isr, FALLING); }\nvoid loop() {}';
  let s = sim(src);
  s.run(1e4, 1000);
  s.input({ what: 'button', id: 'S3', down: true });
  s.run(2e4, 1000);
  assert.equal(s.G.n, 1);
  s = sim(src, { board: { bounce: true } });
  s.run(1e4, 1000);
  s.input({ what: 'button', id: 'S3', down: true });
  s.run(5e4, 1000);
  assert.ok(s.G.n > 1, `Prellen: ${s.G.n}`);
  // Timer 1 ms (Core 2) und Core 3
  for (const t of ['timer = timerBegin(0, 80, true); timerAttachInterrupt(timer, &isr, true); timerAlarmWrite(timer, 1000, true); timerAlarmEnable(timer);',
    'timer = timerBegin(1000000); timerAttachInterrupt(timer, isr); timerAlarm(timer, 1000, true, 0);']) {
    s = sim(`hw_timer_t *timer = NULL;\nvolatile unsigned long ms = 0;\nvoid IRAM_ATTR isr() { ms++; }\nvoid setup() { ${t} }\nvoid loop() { delay(10); }`);
    s.run(1e6 + 50, 2000); // Timer startet erst nach den Anweisungen in setup()
    assert.equal(s.G.ms, 1000);
  }
  // LED-Leiste nullaktiv, Helligkeit über PWM
  s = sim('void setup() { pinMode(9, OUTPUT); digitalWrite(9, LOW); ledcSetup(0, 1000, 8); ledcAttachPin(32, 0); ledcWrite(0, 64); }\nvoid loop() {}');
  s.run(1e5, 1000);
  const sn = s.snapshot();
  assert.equal(sn.leds[9], 1);
  assert.equal(sn.leds[32], 0.75);
});

test('ESP32: LCD (Zeichensatz, eigene Zeichen, Adresse), LM75 über Wire', () => {
  let s = sim('#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x27, 16, 2);\nbyte z[8] = {1, 2, 3, 4, 5, 6, 7, 8};\nvoid setup() { lcd.init(); lcd.createChar(1, z); lcd.print("weg"); lcd.setCursor(2, 1); lcd.print("Wert:"); lcd.print(3.5); lcd.write(1); }\nvoid loop() {}');
  s.run(1e6, 1000);
  let sn = s.snapshot();
  assert.deepEqual(lcdText(sn), ['', '  Wert:3.50\u0001']);
  assert.deepEqual(sn.lcd.cg.slice(8, 16), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(lcdGlyph(0xe1), 'ä');
  assert.equal(lcdGlyph(0xdf), '°');
  assert.equal(lcdGlyph(1), null);
  s = sim('#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x3F, 16, 2);\nvoid setup() { lcd.init(); lcd.print("x"); }\nvoid loop() {}');
  s.run(1e6, 1000);
  sn = s.snapshot();
  assert.ok(sn.hints.some((h) => /0x27/.test(h.msg)));
  s = sim('#include <Wire.h>\nfloat t;\nvoid setup() { Wire.begin(); Wire.beginTransmission(0x48); Wire.write(0); Wire.endTransmission(); Wire.requestFrom(0x48, 2); byte msb = Wire.read(); byte lsb = Wire.read(); t = msb + ((lsb & 0x80) ? 0.5 : 0); }\nvoid loop() {}', { inputs: { temp: 21.5 } });
  s.run(1e5, 1000);
  assert.equal(s.G.t, 21.5);
});

test('ESP32: Einzelschritt und Haltepunkt melden die Zeile', () => {
  const s = sim('int a = 0;\nvoid setup() {\n  a = 1;\n  a = 2;\n}\nvoid loop() {\n  a++;\n  delay(100);\n}');
  s.stepping = true;
  s.run(Infinity, 1000);
  assert.equal(s.line, 3);
  s.step();
  assert.equal(s.line, 4);
  assert.equal(s.G.a, 1);
  s.breaks = new Set([8]);
  s.paused = false;
  s.run(1e6, 1000);
  assert.equal(s.line, 8);
  assert.equal(s.G.a, 3);
  const v = s.vars();
  assert.equal(v.fn, 'loop');
  assert.deepEqual(v.globals.map((x) => `${x.name}=${x.value}`), ['a=3']);
});

test('ESP32-Labor: Vorgabe/Stand, Prüfen, Druckbild, Farben', () => {
  assert.ok(LAB_NAMES.includes('esp32'));
  const def = labDefault('esp32');
  assert.ok(compileSketch(def.code).ok);
  const st = labMerge('esp32', { code: 'START', board: { display: '7seg' }, examples: false }, { code: 'MEINS', board: { analog: 'ldr' }, examples: true });
  assert.equal(st.code, 'MEINS');
  assert.equal(st.start, 'START');
  assert.equal(st.examples, false);
  assert.deepEqual(st.board, { display: '7seg', analog: 'ldr' });
  assert.deepEqual(labValidate({ type: 'lab', lab: 'esp32', preset: def }), []);
  assert.ok(labValidate({ type: 'lab', lab: 'esp32', preset: { board: { display: 'x' } } }).length);
  const svg = labSvg({ lab: 'esp32', preset: def });
  assert.match(svg, /ESP32-Programm/);
  assert.match(svg, /digitalWrite/);
  const src = '#include <Wire.h> // I2C\n#define LED 9\nconst int x = 0x1F; // Kommentar\nvoid setup() { Serial.println("Hallo"); }\n';
  const parts = highlightCode(src, 'cpp');
  assert.equal(parts.map((p) => p.text).join(''), src);
  assert.equal(parts.find((p) => p.text.startsWith('#include')).cls, 'kw');
  assert.equal(parts.find((p) => p.text === '<Wire.h>').cls, 'str');
  assert.equal(parts.find((p) => p.text === '0x1F').cls, 'num');
  assert.equal(parts.find((p) => p.text === 'void').cls, 'kw');
});

test('ESP32: Jumper Hintergrundlicht (pwm = GPIO 2) und Lautsprecher', () => {
  const src = '#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x27, 16, 2);\nvoid setup() { lcd.init(); lcd.backlight(); ledcSetup(1, 5000, 8); ledcAttachPin(2, 1); ledcWrite(1, 64); tone(27, 440); }\nvoid loop() {}';
  const light = (board) => { const s = sim(src, { board }); s.run(1e6, 1000); return s.snapshot(); };
  assert.equal(light({ backlight: 'on' }).lcd.light, 1);
  assert.equal(light({ backlight: 'prg' }).lcd.light, 1);
  assert.equal(light({ backlight: 'pwm' }).lcd.light, 0.25);
  assert.equal(light({ speaker: 'on' }).speaker, 440);
  assert.equal(light({ speaker: 'off' }).speaker, 0);
  const s = sim('#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x27, 16, 2);\nvoid setup() { lcd.init(); lcd.backlight(); }\nvoid loop() {}', { board: { backlight: 'pwm' } });
  s.run(1e6, 1000);
  assert.equal(s.snapshot().lcd.light, 0, 'pwm ohne GPIO 2 = dunkel');
  assert.deepEqual(labValidate({ type: 'lab', lab: 'esp32', preset: { board: { speaker: 'off' } } }), []);
  assert.ok(labValidate({ type: 'lab', lab: 'esp32', preset: { board: { speaker: 'leise' } } }).length);
});

test('ESP32: LDR wie am Board (heller = größer), LED 12 und LED 2 aktiv HIGH', () => {
  const read = (ldr) => { const s = sim('int v;\nvoid setup() { v = analogRead(34); }\nvoid loop() {}', { board: { analog: 'ldr' }, inputs: { ldr } }); s.run(1e5, 1000); return s.G.v; };
  assert.ok(read(0.9) > read(0.1), `hell ${read(0.9)} > dunkel ${read(0.1)}`);
  const s = sim('#include <esp32CarrierBoard.h>\nvoid setup() { pinMode(LED_BUILDIN, OUTPUT); digitalWrite(LED_BUILDIN, HIGH); }\nvoid loop() {}');
  s.run(1e5, 1000);
  const sn = s.snapshot();
  assert.ok(sn.leds[12] > 0.99);
  assert.equal(sn.leds[2], 0);
});

test('ESP32: Tonwechsel kommen mit genauer Zeit (auch kürzer als ein Bild)', () => {
  const s = sim('void setup() {\n  for (int i = 0; i < 3; i++) { tone(27, 440); delay(62); noTone(27); delay(18); }\n  ledcAttach(27, 1000, 8);\n  ledcWriteTone(27, 880);\n}\nvoid loop() {}');
  const ev = [];
  for (let t = 33e3; t < 5e5; t += 33e3) { s.run(t, 1000); ev.push(...s.snapshot().tones); }
  assert.deepEqual(ev.map(([, f]) => f), [440, 0, 440, 0, 440, 0, 880]);
  assert.ok(Math.abs(ev[1][0] - ev[0][0] - 62000) < 50 && Math.abs(ev[2][0] - ev[1][0] - 18000) < 50);
  const off = sim('void setup() { tone(27, 440); }\nvoid loop() {}', { board: { speaker: 'off' } });
  off.run(1e5, 1000);
  assert.deepEqual(off.snapshot().tones, []);
  const ex = ESP_EXAMPLES.find((e) => e.id === 'starwars');
  const sw = sim(ex.code);
  const all = [];
  sw.run(1e5, 1000);
  assert.equal(sw.snapshot().tones.length, 0, 'ohne S1 still');
  sw.input({ what: 'button', id: 'S1', down: true });
  sw.run(2e5, 1000);
  sw.input({ what: 'button', id: 'S1', down: false });
  for (let t = 33e3; t < 25e6; t += 33e3) { sw.run(2e5 + t, 1000); all.push(...sw.snapshot().tones); }
  assert.equal(all.filter(([, f]) => f).length, 87);
});

test('ESP32: zweidimensionales Feld als Parameter (int a[][2])', () => {
  assert.equal(out('Serial.println(summe(f, 3));', 'const int f[][2] = {{1, 2}, {3, 4}, {5, 6}};\nint summe(const int a[][2], int n) { int s = 0; for (int i = 0; i < n; i++) s += a[i][0] * a[i][1]; return s; }'), '44\n');
});

test('ESP32: Sketch als .ino – Hinweise oben, einmalig, gültiger Name, weiter übersetzbar', () => {
  const now = new Date(2026, 11, 12, 9, 5, 7);
  const src = '#include <LiquidCrystal_I2C.h>\r\nLiquidCrystal_I2C lcd(0x27, 16, 2);\r\nvoid setup() {}\r\nvoid loop() {}';
  const f = sketchFile(src, now);
  assert.equal(f.name, 'Sketch_2026-12-12_090507.ino');
  assert.match(f.text, /Bibliothek: LiquidCrystal_I2C/);
  assert.doesNotMatch(f.text, /ESP32_Carrier_Board \(|\r/);
  assert.ok(f.text.endsWith('void loop() {}\n'));
  assert.equal(sketchFile(f.text, now).text, f.text);
  for (const ex of ESP_EXAMPLES) {
    const c = compileSketch(sketchFile(ex.code).text);
    assert.ok(c.ok && !c.warnings?.length, ex.id);
  }
  // Alte PWM-/Timer-Befehle: Umsetzung für Core 3 nur, wo sie gebraucht wird (nicht wegen eines Kommentars)
  const t = (b) => sketchFile(`void setup() { ${b} }\nvoid loop() {}`, now).text;
  assert.match(t('ledcSetup(0, 5000, 8);'), /#define ledcWrite lmWrite/);
  assert.match(t('hw_timer_t *t = timerBegin(0, 80, true);'), /LmTimer/);
  assert.doesNotMatch(t('ledcAttach(2, 5000, 8); /* ledcSetup(0) */ timerBegin(1000000);'), /LmPwm|LmTimer/);
  // Nachträglich geändertes Programm: Vorspann wird neu gebildet, nicht verdoppelt
  const again = sketchFile(t('ledcSetup(0, 5000, 8);').replace('ledcSetup(0, 5000, 8);', ''), now).text;
  assert.doesNotMatch(again, /LmPwm/);
});
