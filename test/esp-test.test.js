// ESP32-Labor: Prüfungen (Abläufe) – esp-test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runEspTests, espTestSummary } from '../src/labs/esp-test.js';
import { ESP_EXAMPLES } from '../src/labs/esp-examples.js';

const ex = (id) => ESP_EXAMPLES.find((e) => e.id === id);

const ZAEHLER_TESTS = [
  { id: 't1', label: 'Start', steps: [{ t: 200, expect: { lcd: ['Besucherzähler', 'Anzahl:     0'] } }] },
  { id: 't2', label: 'S3 zählt hoch', points: 2, steps: [
    { t: 200, set: { S3: true } }, { t: 300, set: { S3: false } },
    { t: 400, set: { S3: true } }, { t: 500, set: { S3: false } },
    { t: 600, expect: { lcd: [null, 'Anzahl:     2'] } },
  ] },
  { id: 't3', label: 'S2 zählt nicht unter 0', steps: [
    { t: 200, set: { S2: true } }, { t: 300, set: { S2: false } },
    { t: 400, expect: { lcd: [null, 'Anzahl:     0'] } },
  ] },
];

test('ESP32-Prüfung: Musterlösung besteht alle Abläufe', () => {
  const r = runEspTests(ex('zaehler').code, { tests: ZAEHLER_TESTS });
  assert.ok(r.ok);
  assert.deepEqual(r.items.map((x) => x.ok), [true, true, true], JSON.stringify(r.items));
  assert.equal(r.score.fraction, 1);
});

test('ESP32-Prüfung: Fehler kosten Teilpunkte, mit verständlicher Meldung', () => {
  // S2 zählt unter 0 (uint16_t läuft über) – Prüfung 3 schlägt fehl
  const wrong = ex('zaehler').code.replace('if (count != 0) count--;', 'count--;');
  const r = runEspTests(wrong, { tests: ZAEHLER_TESTS });
  assert.deepEqual(r.items.map((x) => x.ok), [true, true, false]);
  assert.match(r.items[2].msg, /LCD Zeile 2: „Anzahl:     0“ erwartet, war „Anzahl: 65535“/);
  assert.equal(r.score.earned, 3);
  assert.equal(r.score.total, 4);
});

test('ESP32-Prüfung: nicht übersetzbar, Laufzeitfehler, Endlosschleife', () => {
  const t = [{ id: 'a', steps: [{ t: 100, expect: { led12: 1 } }] }];
  const r1 = runEspTests('void setup() { int x = ; }\nvoid loop() {}', { tests: t });
  assert.equal(r1.ok, false);
  assert.match(r1.items[0].msg, /lässt sich nicht übersetzen \(Zeile 1/);
  const r2 = runEspTests('int a[3];\nint i = 5;\nvoid setup() { a[i] = 1; }\nvoid loop() {}', { tests: t });
  assert.match(r2.items[0].msg, /Laufzeitfehler in Zeile 3: Index 5/);
  const r3 = runEspTests('void setup() {}\nvoid loop() { }', { tests: [{ id: 'b', steps: [{ t: 60000, expect: { led12: 1 } }] }] }, { budgetMs: 300 });
  assert.equal(r3.items[0].ok, false);
});

test('ESP32-Prüfung: LED-Leiste, LED 12, Serial, Ton, Interrupt und Zeitfenster', () => {
  const code = `
const int S1 = 5;
volatile int n = 0;
void IRAM_ATTR isr() { n++; }
void setup() {
  Serial.begin(115200);
  pinMode(12, OUTPUT);
  const int leds[] = {9, 10, 14, 4, 33, 15, 13, 32};
  for (int i = 0; i < 8; i++) { pinMode(leds[i], OUTPUT); digitalWrite(leds[i], HIGH); }
  pinMode(S1, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(S1), isr, FALLING);
}
void loop() {
  static int last = 0;
  if (n != last) {
    last = n;
    Serial.print("n=");
    Serial.println(n);
    digitalWrite(9, n % 2 ? LOW : HIGH);
    digitalWrite(12, HIGH);
    tone(27, 440 * n);
    delay(150);              // reagiert verzögert – das Zeitfenster fängt es ab
  }
}`;
  const tests = [
    { id: 'a', steps: [{ t: 100, expect: { bar: '00000000', led12: 0, tone: 0 } }] },
    { id: 'b', steps: [
      { t: 100, set: { S1: true } }, { t: 400, set: { S1: false } },
      { t: 100, expect: { bar: '1-------', led12: 1, serial: 'n=1', tone: 440 } },
      { t: 500, set: { S1: true } },
      { t: 500, expect: { bar: '0', serial: 'n=2\n', tone: 880 } },
    ] },
    { id: 'c', steps: [{ t: 100, set: { S1: true } }, { t: 100, within: 50, expect: { serial: 'n=1' } }] },
  ];
  // 'c': Ausgabe kommt sofort nach dem Druck – auch mit kleinem Fenster
  const r = runEspTests(code, { tests });
  assert.deepEqual(r.items.map((x) => x.ok), [true, true, true], JSON.stringify(r.items));
  // zu kleines Fenster für die verzögerte LED: schlägt fehl
  const late = runEspTests(code.replace('Serial.print("n=");', 'delay(400); Serial.print("n=");'), { tests: [tests[2]] });
  assert.equal(late.items[0].ok, false);
  assert.match(late.items[0].msg, /serielle Ausgabe „n=1“ fehlt/);
});

test('ESP32-Prüfung: Beschreibung für Lehrkraft und Ergebnis', () => {
  assert.equal(espTestSummary(ZAEHLER_TESTS[1]).split(' · ').length, 5);
  assert.match(espTestSummary(ZAEHLER_TESTS[1]), /0,2 s: S3 drücken/);
  assert.match(espTestSummary(ZAEHLER_TESTS[1]), /0,6 s: erwartet LCD 2 „Anzahl:     2“/);
});

test('ESP32-Prüfung: Helligkeit (PWM) einer LED mit Toleranz', () => {
  const pwm = 'void setup() { ledcAttach(2, 1000, 12); }\nvoid loop() { ledcWrite(2, analogRead(34)); delay(50); }';
  const onoff = 'void setup() { pinMode(2, OUTPUT); }\nvoid loop() { digitalWrite(2, analogRead(34) > 2048); delay(50); }';
  const tests = [{ id: 'd', inputs: { poti: 0.4 }, steps: [{ t: 300, expect: { led2: 0.4 } }, { t: 400, set: { poti: 0.75 } }, { t: 400, expect: { led2: 0.75 } }] }];
  assert.equal(runEspTests(pwm, { tests }).items[0].ok, true);
  const r = runEspTests(onoff, { tests });
  assert.equal(r.items[0].ok, false);
  assert.match(r.items[0].msg, /LED 2 Helligkeit 40 % erwartet, war 0 %/);
  assert.match(espTestSummary(tests[0]), /LED 2 40 %/);
});
