// Vorlagen für die Verbindung SPS-Labor ↔ echte Hardware (hardware.js):
// ESP32-Sketch (USB, Zeilen „I0.0=1“ / „Q0.0=1“) und Node-RED-Flow (USB ↔ MQTT-Broker von LM).

/** Adresse einer Zeile der Zuordnungstabelle als Signalname: „%I0.0“ → „I0.0“ (ohne Adresse: Symbol). */
export function hwKey(x) {
  const a = String(x?.addr ?? '').replace(/[%\s]/g, '').toUpperCase();
  if (/^[IQEAM][BWD]?\d+(\.\d+)?$/.test(a)) return a;
  const n = String(x?.name ?? '').trim();
  return /^[\w.-]{1,40}$/.test(n) ? n : '';
}
/** Adresse ohne Sprachunterschied: E = I (Eingang), A = Q (Ausgang) – E0.0 und I0.0 sind dasselbe Signal. */
export const hwCanon = (k) => String(k ?? '').replace(/^E/, 'I').replace(/^A/, 'Q');
export const hwIsInput = (x) => x?.kind === 'in';
export const hwIsOutput = (x) => x?.kind === 'out';
/** Thema eines Signals im eigenen Bereich. */
export const hwTopic = (base, key) => `${base}/sps/${key}`;

/** Wert aus einer Nachricht: 1/0, true/false, on/off, ein/aus – oder eine Zahl (Analogwert). */
export function hwValue(payload) {
  const s = String(payload ?? '').trim().toLowerCase();
  if (['1', 'true', 'on', 'ein', 'high'].includes(s)) return 1;
  if (['0', 'false', 'off', 'aus', 'low', ''].includes(s)) return 0;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

// Freie GPIOs des ESP32 (DevKit), ohne Boot- und Flash-Pins.
const IN_PINS = [4, 13, 14, 27, 26, 25, 33, 32];
const OUT_PINS = [16, 17, 18, 19, 21, 22, 23, 5];
// ESP32-PICO-D4: Flash an 6–8, 11, 16, 17 – dafür sind 9 und 10 frei. Vorgabe der Schulboards.
// Taster des Schulboards an 5, 23, 19, 18; 21/22 sind dort I²C (SDA/SCL) und gesperrt. 39: nur Eingang, ohne Pull-up.
const PICO_IN_PINS = [5, 23, 19, 18, 25, 26, 27, 39];
/** Pins, die das PICO-D4-Schulboard anderweitig braucht (I²C) – dort gesperrt. */
export const PICO_RESERVED = [21, 22];
const PICO_OUT_PINS = [9, 10, 14, 4, 33, 15, 13, 32];
/** Modellname aus der Kennung der Firmware (@lm LM-ESP32 2 ESP32-PICO-D4) → PICO-Regeln? */
export const isPico = (model) => /PICO/i.test(String(model ?? ''));
const comment = (s) => String(s ?? '').replace(/[\r\n*/]+/g, ' ').replace(/\s+/g, ' ').trim();

// ---- Firmware LM-ESP32: Belegung im Board (über USB einstellbar), Zeilen „I0.0=1“ / „Q0.0=1“ ----

export const FIRMWARE_VERSION = 4;
export const BOARD_MAX = 32;
const ADDR_RE = /^[IQEA]\d{1,3}\.[0-7]$/;

/**
 * Pins, die der ESP32 dafür hergibt: ohne Flash, USB-Seriell (1, 3) und die Boot-Pins 0 und 12.
 * Klassisch (DevKit): Flash an 6–11. ESP32-PICO-D4 (model): Flash an 6–8, 11, 16, 17, dafür 9 und 10 frei;
 * 21/22 dort gesperrt (I²C des Schulboards).
 * 34–39 nur als Eingang und ohne inneren Pull-up (Widerstand außen nötig).
 */
export function boardPinOk(pin, input, model = '') {
  if (!Number.isInteger(pin) || pin < 2 || pin > 39) return false;
  if ([3, 6, 7, 8, 11, 12, 20, 24, 28, 29, 30, 31].includes(pin)) return false;
  if (isPico(model) ? [16, 17, ...PICO_RESERVED].includes(pin) : [9, 10].includes(pin)) return false;
  return input || pin < 34;
}

/** Belegung: [{ addr, pin, input, invert }] – Vorgabe I0.0–I0.7 und Q0.0–Q0.7 (Eingänge gegen GND). */
export function defaultBoard({ lowActive, model = '' } = {}) {
  const [ins, outs] = isPico(model) ? [PICO_IN_PINS, PICO_OUT_PINS] : [IN_PINS, OUT_PINS];
  lowActive ??= isPico(model); // Schulboard mit PICO-D4: LEDs leuchten bei LOW
  return [
    ...ins.map((pin, i) => ({ addr: `I0.${i}`, pin, input: true, invert: true })),
    ...outs.map((pin, i) => ({ addr: `Q0.${i}`, pin, input: false, invert: !!lowActive })),
  ];
}

/** Belegung nach der Zuordnungstabelle (Reihenfolge der Zeilen, wie der frühere Sketch). */
export function boardFromTable(io = [], { lowActive = false } = {}) {
  const key = (x) => hwKey(x); // E/A bleiben E/A – so meldet der ESP32 dieselben Namen wie die Tabelle
  const ins = io.filter((x) => hwIsInput(x) && ADDR_RE.test(key(x)));
  const outs = io.filter((x) => hwIsOutput(x) && ADDR_RE.test(key(x)));
  return [
    ...ins.slice(0, IN_PINS.length).map((x, i) => ({ addr: key(x), pin: IN_PINS[i], input: true, invert: true, label: [x.name, x.desc].filter(Boolean).map(comment).join(' – ') })),
    ...outs.slice(0, OUT_PINS.length).map((x, i) => ({ addr: key(x), pin: OUT_PINS[i], input: false, invert: !!lowActive, label: [x.name, x.desc].filter(Boolean).map(comment).join(' – ') })),
  ];
}

/** Fehler einer Belegung (leer = in Ordnung) – dieselben Regeln prüft die Firmware. */
export function boardErrors(list, model = '') {
  const errs = [];
  if (!Array.isArray(list)) return ['Keine Belegung.'];
  if (list.length > BOARD_MAX) errs.push(`Höchstens ${BOARD_MAX} Signale.`);
  const addrs = new Set();
  const pins = new Set();
  for (const r of list) {
    const a = String(r?.addr ?? '');
    if (!ADDR_RE.test(a)) { errs.push(`Adresse „${a}“: so wie I0.0 oder Q1.7.`); continue; }
    if (/^[IE]/.test(a) !== !!r.input) errs.push(`${a}: ${r.input ? 'Eingänge beginnen mit I' : 'Ausgänge beginnen mit Q'}.`);
    if (addrs.has(hwCanon(a))) errs.push(`${a} steht doppelt da.`);
    addrs.add(hwCanon(a));
    if (!boardPinOk(r.pin, !!r.input, model)) errs.push(`${a}: Pin ${r.pin} geht ${r.pin >= 34 && r.pin <= 39 ? 'nur für Eingänge' : isPico(model) && PICO_RESERVED.includes(r.pin) ? 'nicht (I²C des Boards)' : 'nicht (Boot-, Flash- oder USB-Pin bzw. gibt es nicht)'}.`);
    else if (pins.has(r.pin)) errs.push(`Pin ${r.pin} ist doppelt belegt.`);
    pins.add(r.pin);
  }
  return errs;
}

/** Belegung als Zeile für die Firmware: „I0.0:4:i:1;Q0.0:16:o:0“. */
export const formatBoard = (list) => list.map((r) => `${r.addr}:${r.pin}:${r.input ? 'i' : 'o'}:${r.invert ? 1 : 0}`).join(';');

export function parseBoard(text) {
  return String(text ?? '').split(';').map((t) => t.trim()).filter(Boolean).map((t) => {
    const [addr, pin, dir, inv] = t.split(':');
    return { addr, pin: Number(pin), input: dir === 'i', invert: inv === '1' };
  });
}

/**
 * Firmware als Arduino-Sketch. Ohne `board`: Vorgabe (so ist sie auch übersetzt zum Aufspielen im Browser);
 * mit `board` (z. B. boardFromTable) steht diese Belegung als Vorgabe drin. Über USB lässt sie sich jederzeit
 * ändern („@cfg …“, im SPS-Labor unter 🔌 Hardware → Pins) und bleibt im Board gespeichert.
 */
export function esp32Firmware(board = null) {
  const list = board || defaultBoard();
  const row = (r) => `  "${r.addr}:${r.pin}:${r.input ? 'i' : 'o'}:${r.invert ? 1 : 0};"${r.label ? `  // ${r.label}` : ''}`;
  const rows = list.map(row);
  const picoRows = defaultBoard({ model: 'PICO' }).map(row);
  return `// LearningModules – SPS-Labor ↔ ESP32 (Firmware LM-ESP32, Version ${FIRMWARE_VERSION})
//
// Aufspielen: im SPS-Labor unter 🔌 Hardware → „ESP32 einrichten“ (Chrome/Edge) – oder diesen Sketch
// mit der Arduino-IDE (Board „ESP32 Dev Module“, auch für ESP32-PICO-D4).
// Verbindung: USB direkt aus dem Browser (Web Serial) oder über Node-RED und MQTT.
//
// Zeilen über USB (115200 Baud):
//   ESP32 → PC:  I0.0=1            Eingang geändert (alle 2 s der ganze Stand)
//   PC → ESP32:  Q0.0=1            Ausgang schalten
//                ?                 alle Eingänge melden
//                @hello            Kennung: @lm LM-ESP32 <Version> <Chip, z. B. ESP32-D0WD-V3 oder ESP32-PICO-D4>
//                @cfg              Belegung zeigen
//                @cfg I0.0:4:i:1;… Belegung setzen und im Board speichern (Adresse:Pin:i/o:invertiert)
//                @default          zurück zur Vorgabe unten (beim ESP32-PICO-D4 die PICO-Vorgabe, falls nötig)
//                @off              alle Ausgänge aus
//
// Eingänge mit INPUT_PULLUP: Taster/Schalter gegen GND – gedrückt = LOW, darum invertiert (1).
// Pins 34–39: nur Eingänge, ohne Pull-up (Widerstand außen).
// Ausgänge: invertiert 0, wenn die LED bei HIGH leuchtet (LED gegen GND); 1, wenn sie bei LOW leuchtet.
// Ausgänge nie direkt mit Motoren oder Relais belasten – Treiber bzw. Relaismodul dazwischen.

#include <Preferences.h>

#define LM_VERSION ${FIRMWARE_VERSION}
#define MAX_SIG ${BOARD_MAX}

// Vorgabe: Adresse:Pin:i/o:invertiert
const char* DEFAULTS =
${rows.join('\n')}
  "";

// ESP32-PICO-D4 (Flash an GPIO 16/17, dafür 9/10 frei): diese Vorgabe, wenn die obere dort nicht geht
const char* DEFAULTS_PICO =
${picoRows.join('\n')}
  "";

struct Signal { char addr[8]; int pin; bool input; bool invert; int last; };
Signal sig[MAX_SIG];
int count = 0;
Preferences prefs;
String line;
unsigned long lastAll = 0;
bool pico = false; // ESP32-PICO-D4: Flash an 16/17 statt 9/10

bool pinOk(int pin, bool input) {
  if (pin < 2 || pin > 39) return false;
  if (pin == 3 || (pin >= 6 && pin <= 8) || pin == 11 || pin == 12 || pin == 20 || pin == 24 || (pin >= 28 && pin <= 31)) return false;
  if (pico ? (pin == 16 || pin == 17 || pin == 21 || pin == 22) : (pin == 9 || pin == 10)) return false; // PICO-Schulboard: 21/22 = I²C
  return input || pin < 34;
}

bool parseConfig(const String &cfg, Signal *out, int &n, String &err) {
  n = 0;
  int start = 0;
  while (start < (int)cfg.length()) {
    int end = cfg.indexOf(';', start);
    if (end < 0) end = cfg.length();
    String item = cfg.substring(start, end);
    item.trim();
    start = end + 1;
    if (!item.length()) continue;
    if (n >= MAX_SIG) { err = "zu viele Signale"; return false; }
    int a = item.indexOf(':'), b = item.indexOf(':', a + 1), c = item.indexOf(':', b + 1);
    if (a < 2 || b < 0 || c < 0 || a > 6) { err = "Format: " + item; return false; }
    String addr = item.substring(0, a), pinText = item.substring(a + 1, b), dir = item.substring(b + 1, c);
    for (unsigned int k = 0; k < pinText.length(); k++) if (!isDigit(pinText[k])) { err = "Pin: " + item; return false; }
    int pin = pinText.toInt();
    if (dir != "i" && dir != "o") { err = "i oder o: " + item; return false; }
    bool input = dir == "i";
    if (!pinOk(pin, input)) { err = "Pin " + pinText + " geht nicht fuer " + addr; return false; }
    for (int k = 0; k < n; k++) {
      if (out[k].pin == pin) { err = "Pin doppelt: " + pinText; return false; }
      if (addr == out[k].addr) { err = "Adresse doppelt: " + addr; return false; }
    }
    strcpy(out[n].addr, addr.c_str());
    out[n].pin = pin;
    out[n].input = input;
    out[n].invert = item.substring(c + 1).toInt() != 0;
    out[n].last = -1;
    n++;
  }
  return true;
}

String currentConfig() {
  String s;
  for (int i = 0; i < count; i++) {
    if (i) s += ';';
    s += String(sig[i].addr) + ':' + sig[i].pin + ':' + (sig[i].input ? 'i' : 'o') + ':' + (sig[i].invert ? 1 : 0);
  }
  return s;
}

void outputsOff() {
  for (int i = 0; i < count; i++) if (!sig[i].input) digitalWrite(sig[i].pin, sig[i].invert ? HIGH : LOW);
}

void apply(Signal *next, int n) {
  outputsOff();
  for (int i = 0; i < count; i++) pinMode(sig[i].pin, INPUT); // alte Belegung freigeben
  for (int i = 0; i < n; i++) sig[i] = next[i];
  count = n;
  for (int i = 0; i < count; i++) {
    if (sig[i].input) pinMode(sig[i].pin, sig[i].pin >= 34 ? INPUT : INPUT_PULLUP);
    else {
      // aus – vor und nach pinMode: pinMode setzt den Pegel bei manchen Pins zurück (Core 3.x, z. B. GPIO 13/15/32/33)
      digitalWrite(sig[i].pin, sig[i].invert ? HIGH : LOW);
      pinMode(sig[i].pin, OUTPUT);
      digitalWrite(sig[i].pin, sig[i].invert ? HIGH : LOW);
    }
  }
}

int readInput(Signal &s) {
  int v = digitalRead(s.pin) == HIGH ? 1 : 0;
  return s.invert ? 1 - v : v;
}

void sendAll() {
  for (int i = 0; i < count; i++) {
    if (!sig[i].input) continue;
    Serial.printf("%s=%d\\n", sig[i].addr, readInput(sig[i]));
  }
}

// Vorgabe laden: die obere, beim PICO-D4 die eigene, falls die obere dort Flash-Pins nutzt
void loadDefaults(Signal *next, int &n) {
  String err;
  if (!parseConfig(DEFAULTS, next, n, err) && pico) parseConfig(DEFAULTS_PICO, next, n, err);
}

void hello() { Serial.printf("@lm LM-ESP32 %d %s\\n", LM_VERSION, ESP.getChipModel()); }

void setup() {
  Serial.begin(115200);
  pico = String(ESP.getChipModel()).indexOf("PICO") >= 0;
  Signal next[MAX_SIG];
  int n = 0;
  String err;
  prefs.begin("lm", false);
  String saved = prefs.getString("cfg", "");
  if (!saved.length() || !parseConfig(saved, next, n, err)) loadDefaults(next, n);
  apply(next, n);
  hello();
}

void command(String cmd) {
  Signal next[MAX_SIG];
  int n = 0;
  String err;
  if (cmd == "@hello") { hello(); return; }
  if (cmd == "@cfg") { Serial.println("@cfg " + currentConfig()); return; }
  if (cmd == "@off") { outputsOff(); Serial.println("@ok"); return; }
  if (cmd == "@default") {
    loadDefaults(next, n);
    apply(next, n);
    prefs.remove("cfg");
    Serial.println("@ok");
    return;
  }
  if (cmd.startsWith("@cfg ")) {
    String cfg = cmd.substring(5);
    if (!parseConfig(cfg, next, n, err)) { Serial.println("@err " + err); return; }
    apply(next, n);
    prefs.putString("cfg", cfg);
    Serial.println("@ok");
    return;
  }
  Serial.println("@err unbekannt: " + cmd);
}

void handle(String cmd) {
  cmd.trim();
  if (!cmd.length()) return;
  if (cmd == "?") { sendAll(); return; }
  if (cmd[0] == '@') { command(cmd); return; }
  int eq = cmd.indexOf('=');
  if (eq < 0) return;
  String addr = cmd.substring(0, eq);
  bool on = cmd.substring(eq + 1).toInt() != 0;
  for (int i = 0; i < count; i++) {
    if (!sig[i].input && addr == sig[i].addr) digitalWrite(sig[i].pin, (on != sig[i].invert) ? HIGH : LOW);
  }
}

void loop() {
  // Eingänge: bei Änderung melden (einfach entprellt), alle 2 s den ganzen Stand
  for (int i = 0; i < count; i++) {
    if (!sig[i].input) continue;
    int v = readInput(sig[i]);
    if (v != sig[i].last) {
      sig[i].last = v;
      Serial.printf("%s=%d\\n", sig[i].addr, v);
    }
  }
  if (millis() - lastAll > 2000) { lastAll = millis(); sendAll(); }
  // Zeilen vom PC
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\\n') { handle(line); line = ""; }
    else if (c != '\\r' && line.length() < 600) line += c;
  }
  delay(10);
}
`;
}

/** Sketch nach der Zuordnungstabelle (frühere Schnittstelle): die Firmware mit dieser Belegung als Vorgabe. */
export function esp32Sketch(io = [], { lowActive = false } = {}) {
  const board = boardFromTable(io, { lowActive });
  return esp32Firmware(board.length ? board : defaultBoard({ lowActive }));
}

const nid = () => Array.from({ length: 16 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

/**
 * Node-RED-Flow: USB (serialport) ↔ MQTT-Broker von LM. `conn`: { url, username, token, topicBase }.
 * Braucht die Palette „node-red-node-serialport“. Der Port (z. B. COM3, /dev/ttyUSB0) wird im Flow eingetragen.
 */
export function nodeRedFlow(conn, { port = 'COM3' } = {}) {
  const tab = nid(), broker = nid(), serial = nid();
  const inSer = nid(), toMqtt = nid(), mqttOut = nid(), mqttIn = nid(), toSer = nid(), serOut = nid(), hello = nid(), note = nid();
  const base = `${conn.topicBase}/sps`;
  return [
    { id: tab, type: 'tab', label: 'LearningModules SPS', info: 'Leitet zwischen ESP32 (USB) und dem MQTT-Broker von LearningModules weiter.' },
    { id: note, type: 'comment', z: tab, name: `Themen: ${base}/I… (vom ESP32), ${base}/Q… (zum ESP32). Port im Knoten „ESP32“ einstellen.`, x: 380, y: 40, wires: [] },
    { id: broker, type: 'mqtt-broker', name: 'LearningModules', broker: conn.url, port: '443', tls: '', clientid: '', autoConnect: true, usetls: true, protocolVersion: '4', keepalive: '30', cleansession: true,
      birthTopic: '', closeTopic: '', willTopic: '', credentials: { user: conn.username || 'lm', password: conn.token } },
    { id: serial, type: 'serial-port', name: 'ESP32', serialport: port, serialbaud: '115200', databits: '8', parity: 'none', stopbits: '1', waitfor: '', dtr: 'none', rts: 'none', cts: 'none', dsr: 'none',
      newline: '\\n', bin: 'false', out: 'char', addchar: '\\n', responsetimeout: '10000' },
    { id: inSer, type: 'serial in', z: tab, name: 'ESP32 → PC', serial, x: 130, y: 100, wires: [[toMqtt]] },
    { id: toMqtt, type: 'function', z: tab, name: 'Zeile → MQTT', x: 330, y: 100, outputs: 1,
      func: `const m = /^([A-Za-z][\\w.]*)=(.+)$/.exec(String(msg.payload).trim());\nif (!m) return null;\nmsg.topic = ${JSON.stringify(base)} + '/' + m[1];\nmsg.payload = m[2];\nreturn msg;`, wires: [[mqttOut]] },
    { id: mqttOut, type: 'mqtt out', z: tab, name: 'an LearningModules', topic: '', qos: '0', retain: 'false', broker, x: 560, y: 100, wires: [] },
    { id: mqttIn, type: 'mqtt in', z: tab, name: 'von LearningModules', topic: `${base}/+`, qos: '0', datatype: 'utf8', broker, x: 150, y: 180, wires: [[toSer]] },
    { id: toSer, type: 'function', z: tab, name: 'nur Ausgänge → Zeile', x: 370, y: 180, outputs: 1,
      func: `const key = String(msg.topic).split('/').pop();\nif (!/^[QA]/.test(key)) return null; // Eingänge kommen vom ESP32 selbst\nmsg.payload = key + '=' + (Number(msg.payload) ? 1 : 0); // Zeilenende hängt der Port an\nreturn msg;`, wires: [[serOut]] },
    { id: serOut, type: 'serial out', z: tab, name: 'PC → ESP32', serial, x: 580, y: 180, wires: [] },
    { id: hello, type: 'inject', z: tab, name: 'Stand abfragen', props: [{ p: 'payload' }], payload: '?', payloadType: 'str', once: true, onceDelay: '2', repeat: '', x: 360, y: 240, wires: [[serOut]] },
  ];
}
