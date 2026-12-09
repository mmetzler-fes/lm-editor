// Vorlagen für die Verbindung SPS-Labor ↔ echte Hardware (hardware.js):
// ESP32-Sketch (USB, Zeilen „I0.0=1“ / „Q0.0=1“) und Node-RED-Flow (USB ↔ MQTT-Broker von LM).

/** Adresse einer Zeile der Zuordnungstabelle als Signalname: „%I0.0“ → „I0.0“ (ohne Adresse: Symbol). */
export function hwKey(x) {
  const a = String(x?.addr ?? '').replace(/[%\s]/g, '').toUpperCase();
  if (/^[IQEAM][BWD]?\d+(\.\d+)?$/.test(a)) return a;
  const n = String(x?.name ?? '').trim();
  return /^[\w.-]{1,40}$/.test(n) ? n : '';
}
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
const cstr = (s) => JSON.stringify(String(s));
const comment = (s) => String(s ?? '').replace(/[\r\n*/]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Arduino-Sketch für den ESP32 nach der Zuordnungstabelle (digitale Ein- und Ausgänge). */
export function esp32Sketch(io = [], { lowActive = false } = {}) {
  const ins = io.filter((x) => hwIsInput(x) && hwKey(x) && !/^[IE][WD]/.test(hwKey(x)));
  const outs = io.filter((x) => hwIsOutput(x) && hwKey(x) && !/^[QA][WD]/.test(hwKey(x)));
  const row = (x, i, input) => {
    const pin = (input ? IN_PINS : OUT_PINS)[i];
    const label = [x.name, x.desc].filter(Boolean).map(comment).join(' – ');
    return `  { ${cstr(hwKey(x))}, ${pin ?? -1}, ${input}, ${input || lowActive ? 'true ' : 'false'}, -1 },  // ${label}${pin === undefined ? ' (Pin eintragen!)' : ''}`;
  };
  const rows = [...ins.map((x, i) => row(x, i, true)), ...outs.map((x, i) => row(x, i, false))];
  return `// LearningModules – SPS-Labor ↔ ESP32 über USB
// Der ESP32 meldet Eingänge als Zeile „I0.0=1“ und schaltet Ausgänge bei „Q0.0=1“.
// Node-RED auf dem PC leitet zwischen USB und dem MQTT-Broker von LearningModules weiter.
//
// Pins unten an die eigene Schaltung anpassen.
// Eingänge mit INPUT_PULLUP: Taster/Schalter gegen GND – gedrückt = LOW, darum invert = true.
// Ausgänge: invert = false, wenn die LED bei HIGH leuchtet (LED + Vorwiderstand gegen GND);
// invert = true, wenn sie bei LOW leuchtet (LED gegen 3,3 V, bei manchen Boards so verdrahtet).
// Ausgänge nie direkt mit Motoren oder Relais belasten – Treiber bzw. Relaismodul dazwischen.

struct Signal { const char* addr; int pin; bool input; bool invert; int last; };

Signal signals[] = {
${rows.length ? rows.join('\n') : '  // { "I0.0", 4, true, true, -1 },   // Beispiel Eingang\n  // { "Q0.0", 16, false, false, -1 }, // Beispiel Ausgang'}
};
const int COUNT = sizeof(signals) / sizeof(signals[0]);

String line;
unsigned long lastAll = 0;

int readInput(Signal &s) {
  int v = digitalRead(s.pin) == HIGH ? 1 : 0;
  return s.invert ? 1 - v : v;
}

void sendAll() {
  for (int i = 0; i < COUNT; i++) {
    if (!signals[i].input) continue;
    Serial.printf("%s=%d\\n", signals[i].addr, readInput(signals[i]));
  }
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < COUNT; i++) {
    if (signals[i].input) pinMode(signals[i].pin, INPUT_PULLUP);
    else { pinMode(signals[i].pin, OUTPUT); digitalWrite(signals[i].pin, signals[i].invert ? HIGH : LOW); } // aus
  }
}

void handle(String cmd) {
  cmd.trim();
  if (cmd == "?") { sendAll(); return; }
  int eq = cmd.indexOf('=');
  if (eq < 0) return;
  String addr = cmd.substring(0, eq);
  bool on = cmd.substring(eq + 1).toInt() != 0;
  for (int i = 0; i < COUNT; i++) {
    if (!signals[i].input && addr == signals[i].addr) digitalWrite(signals[i].pin, (on != signals[i].invert) ? HIGH : LOW);
  }
}

void loop() {
  // Eingänge: bei Änderung melden (einfach entprellt), alle 2 s den ganzen Stand
  for (int i = 0; i < COUNT; i++) {
    if (!signals[i].input) continue;
    int v = readInput(signals[i]);
    if (v != signals[i].last) {
      signals[i].last = v;
      Serial.printf("%s=%d\\n", signals[i].addr, v);
    }
  }
  if (millis() - lastAll > 2000) { lastAll = millis(); sendAll(); }
  // Ausgänge: Zeilen vom PC
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\\n') { handle(line); line = ""; }
    else if (c != '\\r' && line.length() < 64) line += c;
  }
  delay(10);
}
`;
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
