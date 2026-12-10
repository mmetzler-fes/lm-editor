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

export const FIRMWARE_VERSION = 10;
export const BOARD_MAX = 32;
const ADDR_RE = /^[IQEA]\d{1,3}\.[0-7]$/;
// Wortadressen: Analogeingang (IW4 – Poti, 0 … 27648 wie bei der S7) bzw. PWM-Ausgang (QW4 – Helligkeit 0 … 27648)
const WORD_RE = /^[IQEA]W\d{1,3}$/;
/** Analogeingang bzw. PWM-Ausgang (Wortadresse) statt digitalem Signal? */
export const isWordAddr = (a) => WORD_RE.test(String(a ?? ''));
/** Art einer Zeile der Belegung: i/o digital, a analog ein, p PWM aus. */
export const boardDir = (r) => (isWordAddr(r.addr) ? (r.input ? 'a' : 'p') : (r.input ? 'i' : 'o'));
/** ADC1 des ESP32 (ADC2 geht nicht zusammen mit WLAN). */
export const ADC_PINS = [32, 33, 34, 35, 36, 39];
/** Vorgabe beider Boards: Poti an GPIO 34 als %IW4, PWM an GPIO 2 (LED, am Schulboard auch Licht des LC-Displays) als %QW4. */
const ANALOG_DEFAULT = [{ addr: 'IW4', pin: 34, input: true, invert: false }, { addr: 'QW4', pin: 2, input: false, invert: false }];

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
    ...ANALOG_DEFAULT.map((r) => ({ ...r })),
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
    ...ANALOG_DEFAULT.map((r) => ({ ...r })),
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
    if (!ADDR_RE.test(a) && !WORD_RE.test(a)) { errs.push(`Adresse „${a}“: so wie I0.0, Q1.7 – oder IW4 (Analogeingang), QW4 (PWM).`); continue; }
    if (/^[IE]/.test(a) !== !!r.input) errs.push(`${a}: ${r.input ? 'Eingänge beginnen mit I' : 'Ausgänge beginnen mit Q'}.`);
    if (WORD_RE.test(a) && r.input && !ADC_PINS.includes(r.pin)) errs.push(`${a}: Analogeingang nur an GPIO ${ADC_PINS.join(', ')} (ADC1).`);
    if (addrs.has(hwCanon(a))) errs.push(`${a} steht doppelt da.`);
    addrs.add(hwCanon(a));
    if (!boardPinOk(r.pin, !!r.input, model)) errs.push(`${a}: Pin ${r.pin} geht ${r.pin >= 34 && r.pin <= 39 ? 'nur für Eingänge' : isPico(model) && PICO_RESERVED.includes(r.pin) ? 'nicht (I²C des Boards)' : 'nicht (Boot-, Flash- oder USB-Pin bzw. gibt es nicht)'}.`);
    else if (pins.has(r.pin)) errs.push(`Pin ${r.pin} ist doppelt belegt.`);
    pins.add(r.pin);
  }
  return errs;
}

/** Belegung als Zeile für die Firmware: „I0.0:4:i:1;Q0.0:16:o:0“. */
export const formatBoard = (list) => list.map((r) => `${r.addr}:${r.pin}:${boardDir(r)}:${r.invert ? 1 : 0}`).join(';');

export function parseBoard(text) {
  return String(text ?? '').split(';').map((t) => t.trim()).filter(Boolean).map((t) => {
    const [addr, pin, dir, inv] = t.split(':');
    return { addr, pin: Number(pin), input: dir === 'i' || dir === 'a', invert: inv === '1' };
  });
}

/**
 * Firmware als Arduino-Sketch. Ohne `board`: Vorgabe (so ist sie auch übersetzt zum Aufspielen im Browser);
 * mit `board` (z. B. boardFromTable) steht diese Belegung als Vorgabe drin. Über USB lässt sie sich jederzeit
 * ändern („@cfg …“, im SPS-Labor unter 🔌 Hardware → Pins) und bleibt im Board gespeichert.
 */
export function esp32Firmware(board = null) {
  const list = board || defaultBoard();
  const row = (r) => `  "${r.addr}:${r.pin}:${boardDir(r)}:${r.invert ? 1 : 0};"${r.label ? `  // ${r.label}` : ''}`;
  const rows = list.map(row);
  const picoRows = defaultBoard({ model: 'PICO' }).map(row);
  return `// LearningModules – SPS-Labor ↔ ESP32 (Firmware LM-ESP32, Version ${FIRMWARE_VERSION})
//
// Aufspielen: im SPS-Labor unter 🔌 Hardware → „ESP32 einrichten“ (Chrome/Edge) – oder diesen Sketch
// mit der Arduino-IDE (Board „ESP32 Dev Module“, auch für ESP32-PICO-D4).
// Verbindung: USB direkt aus dem Browser (Web Serial), über Node-RED und MQTT – oder (ab Version 5) selbst
// über WLAN: MQTT über WebSocket mit TLS (wss://…/mqtt, Port 443, wie eine Webseite) zum Broker von LearningModules.
//
// Zeilen über USB (115200 Baud):
//   ESP32 → PC:  I0.0=1            Eingang geändert (alle 2 s der ganze Stand)
//                IW64=23.5         Temperatur in °C vom LM75 am I²C-Bus (ab Version 8, jede Sekunde bei Änderung)
//                IW4=13824         Analogeingang (ab Version 9): 0 … 27648 wie bei der S7, geglättet, bei Änderung
//   PC → ESP32:  Q0.0=1            Ausgang schalten
//                QW4=13824         PWM-Ausgang (ab Version 9): 0 … 27648 = 0 … 100 % (1 kHz, 10 Bit)
//                LCD0=Besucher: 5  Zeile 1 (LCD0) bzw. 2 (LCD1) des LC-Displays (ab Version 7; ä ö ü ß ° µ gehen)
//                ?                 alle Eingänge melden
//                @hello            Kennung: @lm LM-ESP32 <Version> <Chip, z. B. ESP32-D0WD-V3 oder ESP32-PICO-D4> lcd=<0x27 oder -> temp=<0x48 oder ->
//                @i2cscan          Geräte am I²C-Bus (SDA 21, SCL 22): Zeilen „@i2c 0x27“, dann @ok
//                @cfg              Belegung zeigen
//                @cfg I0.0:4:i:1;… Belegung setzen und im Board speichern (Adresse:Pin:Art:invertiert) –
//                                  Art i/o digital, a Analogeingang (IW…, nur GPIO 32–36, 39), p PWM-Ausgang (QW…)
//                @default          zurück zur Vorgabe unten (beim ESP32-PICO-D4 die PICO-Vorgabe, falls nötig)
//                @off              alle Ausgänge aus
//                @wifi Name<Tab>Passwort          WLAN dazu (bis 5) und gleich damit verbinden – das Board nimmt
//                                                 danach immer das stärkste bekannte WLAN, das gerade da ist
//                @wifidel Name     WLAN vergessen
//                @wifis            gespeicherte WLANs: Zeilen „@known Name“, dann @ok
//                @scan             WLANs in der Nähe: Zeilen „@ap <Signal dBm> <0 offen|1 Passwort|2 nur WPA3|3 Enterprise> Name“, dann @ok
//                @mqtt wss://…/mqtt<Tab>Bereich<Tab>Token   Zugang zum Broker speichern (Gerätezugang aus dem SPS-Labor)
//                @net              Stand: @net wlan=… mqtt=… ip=… | WLAN-Name | Server (meldet sich auch bei Änderung)
//                @netoff           alle WLANs und den Zugang vergessen
// Über MQTT: Eingänge gehen als <Bereich>/sps/I0.0 = 1/0 hinaus, Ausgänge kommen als <Bereich>/sps/Q0.0,
// Zeilen des LC-Displays als <Bereich>/sps/LCD0 bzw. LCD1 (Text).
//
// LC-Display (wie am Schulboard): 16 × 2 Zeichen, HD44780 mit PCF8574 an I²C (SDA 21, SCL 22, Adresse 0x27
// oder 0x3F – wird beim Start gesucht). Nur, wenn 21 und 22 nicht als Ein-/Ausgang belegt sind.
// Temperatursensor LM75 (Adresse 0x48–0x4F, am Schulboard 0x48): Analogeingang IW64 in °C (0,1 genau);
// im SPS-Labor ein Eingang mit Adresse %IW64, z. B. rTemp (REAL).
// Bricht die Verbindung ab, gehen alle Ausgänge aus.
//
// Eingänge mit INPUT_PULLUP: Taster/Schalter gegen GND – gedrückt = LOW, darum invertiert (1).
// Pins 34–39: nur Eingänge, ohne Pull-up (Widerstand außen).
// Ausgänge: invertiert 0, wenn die LED bei HIGH leuchtet (LED gegen GND); 1, wenn sie bei LOW leuchtet.
// Ausgänge nie direkt mit Motoren oder Relais belasten – Treiber bzw. Relaismodul dazwischen.

#include <Preferences.h>
#include <Wire.h>
#include <WiFi.h>
#include "mqtt_client.h"
#include "esp_crt_bundle.h"
#include "esp_tls_errors.h"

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

struct Signal { char addr[8]; int pin; bool input; bool invert; int last; char kind; float avg; unsigned long t; }; // kind: i o a p
Signal sig[MAX_SIG];
int count = 0;
Preferences prefs;
String line;
unsigned long lastAll = 0;
bool pico = false; // ESP32-PICO-D4: Flash an 16/17 statt 9/10

// WLAN und MQTT (im Board gespeichert)
#define MAX_WIFI 5
String wSsid[MAX_WIFI], wPass[MAX_WIFI];
int wCount = 0;
String wifiSsid;                 // WLAN, mit dem es gerade verbindet
String mqttUrl, mqttBase, mqttTok;
volatile int wReason = 0;        // letzter Grund für den Abbruch (WIFI_REASON_…)
bool wScanning = false, wNoneFound = false;
unsigned long wTry = 0;
esp_mqtt_client_handle_t mq = NULL;
volatile bool mqOn = false;      // mit dem Broker verbunden
volatile bool pubAll = false;    // gerade verbunden: alle Eingänge melden
volatile bool offNow = false;    // Verbindung weg: Ausgänge aus
volatile int mqErr = 0;          // 1 = Zugang abgelehnt, 2 = TLS/Zertifikat, 3 = Netz
String netShown;
unsigned long lastNet = 0, lastPub = 0;

// ---------- LC-Display: HD44780 über PCF8574 (P0 RS, P1 RW, P2 E, P3 Licht, P4–P7 D4–D7) ----------
#define LCD_SDA 21
#define LCD_SCL 22
#define LCD_COLS 16
#define LCD_ROWS 2
int lcdAddr = 0;                 // 0 = kein Display gefunden
bool wireOn = false;
String lcdShown[LCD_ROWS];
char lcdIn[LCD_ROWS][48];        // Zeile von MQTT (anderer Task) – schreibt loop()
volatile bool lcdNew[LCD_ROWS];
int tempAddr = 0;                // LM75: 0 = keiner
float tempLast = -999;
unsigned long lastTemp = 0;
portMUX_TYPE lcdMux = portMUX_INITIALIZER_UNLOCKED;

void lcdNibble(uint8_t v) {      // v: obere 4 Bit Daten, unten RS
  Wire.beginTransmission(lcdAddr);
  Wire.write(v | 0x0C);          // E = 1, Licht an
  Wire.write((v | 0x08) & ~0x04); // E = 0
  Wire.endTransmission();
  delayMicroseconds(40);
}
void lcdSend(uint8_t b, uint8_t rs) { lcdNibble((b & 0xF0) | rs); lcdNibble(((b << 4) & 0xF0) | rs); }
void lcdCmd(uint8_t c) { lcdSend(c, 0); if (c < 4) delay(2); }

// UTF-8 → Zeichensatz des HD44780 (ROM A00): Umlaute, ß, °, µ, Ω; Unbekanntes als ?
int lcdChars(const String &s, uint8_t *out, int max) {
  int n = 0;
  for (unsigned int i = 0; i < s.length() && n < max; i++) {
    uint8_t c = s[i];
    if (c < 0x80) { out[n++] = c < 0x20 ? ' ' : c; continue; }
    uint32_t cp = 0;
    int more = (c & 0xE0) == 0xC0 ? 1 : (c & 0xF0) == 0xE0 ? 2 : (c & 0xF8) == 0xF0 ? 3 : 0;
    cp = c & (0x3F >> more);
    for (int k = 0; k < more && i + 1 < s.length(); k++) cp = (cp << 6) | (s[++i] & 0x3F);
    uint8_t m = '?';
    switch (cp) {
      case 0xE4: case 0xC4: m = 0xE1; break; // ä Ä
      case 0xF6: case 0xD6: m = 0xEF; break; // ö Ö
      case 0xFC: case 0xDC: m = 0xF5; break; // ü Ü
      case 0xDF: m = 0xE2; break;            // ß
      case 0xB0: m = 0xDF; break;            // °
      case 0xB5: case 0x3BC: m = 0xE4; break; // µ
      case 0x3A9: m = 0xF4; break;           // Ω
      case 0x3C0: m = 0xF7; break;           // π
      case 0x3A3: m = 0xF6; break;           // Σ
      case 0xB7: m = 0xA5; break;            // ·
    }
    out[n++] = m;
  }
  return n;
}

void lcdLine(int row, const String &text) {
  if (!lcdAddr || row < 0 || row >= LCD_ROWS || text == lcdShown[row]) return;
  lcdShown[row] = text;
  uint8_t buf[LCD_COLS];
  int n = lcdChars(text, buf, LCD_COLS);
  while (n < LCD_COLS) buf[n++] = ' ';
  lcdCmd(0x80 | (row ? 0x40 : 0x00));
  for (int i = 0; i < LCD_COLS; i++) lcdSend(buf[i], 1);
}

bool i2cThere(int addr) { Wire.beginTransmission(addr); return Wire.endTransmission() == 0; }

// LM75: Register 0 = Temperatur, 2 Byte, obere 9–11 Bit in 1/256 °C
bool tempRead(int addr, float &t) {
  Wire.beginTransmission(addr);
  Wire.write(0);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(addr, 2) != 2) return false;
  int16_t raw = (int16_t)((Wire.read() << 8) | Wire.read());
  t = raw / 256.0;
  return t > -55 && t < 130;
}

String tempText() { return String(round(tempLast * 10) / 10.0, 1); }

// Display suchen und einschalten – nur, wenn SDA/SCL nicht als Ein- oder Ausgang belegt sind
void lcdSetup() {
  bool busy = false;
  for (int i = 0; i < count; i++) if (sig[i].pin == LCD_SDA || sig[i].pin == LCD_SCL) busy = true;
  if (busy) { if (wireOn) { Wire.end(); wireOn = false; } lcdAddr = 0; tempAddr = 0; return; }
  if (!wireOn) { Wire.begin(LCD_SDA, LCD_SCL); wireOn = true; }
  tempAddr = 0;
  float t;
  for (int a = 0x48; a <= 0x4F && !tempAddr; a++) if (i2cThere(a) && tempRead(a, t)) { tempAddr = a; tempLast = -999; }
  const int cand[] = { 0x27, 0x3F, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x38, 0x39, 0x3A, 0x3B, 0x3C, 0x3D, 0x3E };
  int found = 0;
  for (int a : cand) if (i2cThere(a)) { found = a; break; }
  if (found == lcdAddr) return;
  lcdAddr = found;
  if (!lcdAddr) return;
  delay(50);
  Wire.beginTransmission(lcdAddr); Wire.write(0x08); Wire.endTransmission();
  for (int k = 0; k < 3; k++) { lcdNibble(0x30); delay(5); } // sicher in den 8-Bit-Modus, dann 4 Bit
  lcdNibble(0x20);
  lcdCmd(0x28); // 4 Bit, 2 Zeilen
  lcdCmd(0x0C); // an, ohne Cursor
  lcdCmd(0x06); // nach rechts weiter
  lcdCmd(0x01); // löschen
  for (int r = 0; r < LCD_ROWS; r++) lcdShown[r] = "\\x01"; // sicher neu schreiben
  lcdLine(0, "LM-ESP32 " + String(LM_VERSION));
  lcdLine(1, "bereit");
}

// LCD0=Text bzw. LCD1=Text (USB oder MQTT)
bool lcdKey(const char *key, int &row) {
  if (strncmp(key, "LCD", 3) || !isDigit(key[3]) || key[4]) return false;
  row = key[3] - '0';
  return true;
}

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
    if (dir != "i" && dir != "o" && dir != "a" && dir != "p") { err = "i, o, a oder p: " + item; return false; }
    bool input = dir == "i" || dir == "a";
    bool word = addr.length() > 1 && addr[1] == 'W';
    if (word != (dir == "a" || dir == "p")) { err = "IW/QW nur mit a bzw. p: " + item; return false; }
    if (dir == "a" && !(pin >= 32 && pin <= 36) && pin != 39) { err = "Analog nur an GPIO 32-36, 39: " + item; return false; }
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
    out[n].kind = dir[0];
    out[n].avg = -1;
    out[n].t = 0;
    n++;
  }
  return true;
}

String currentConfig() {
  String s;
  for (int i = 0; i < count; i++) {
    if (i) s += ';';
    s += String(sig[i].addr) + ':' + sig[i].pin + ':' + sig[i].kind + ':' + (sig[i].invert ? 1 : 0);
  }
  return s;
}

// E0.0 = I0.0, A0.0 = Q0.0 (deutsche Zuordnungstabelle)
bool sameAddr(const char *a, const char *b) {
  char x = a[0] == 'E' ? 'I' : a[0] == 'A' ? 'Q' : a[0];
  char y = b[0] == 'E' ? 'I' : b[0] == 'A' ? 'Q' : b[0];
  return x == y && strcmp(a + 1, b + 1) == 0;
}

// PWM: 0 … 27648 → Tastverhältnis 0 … 1023 (10 Bit); invertiert: LED gegen 3,3 V
void pwmWrite(Signal &s, long v) {
  long d = constrain(v, 0L, 27648L) * 1023L / 27648L;
  ledcWrite(s.pin, s.invert ? 1023 - d : d);
}

void setOutput(const char *addr, long v) {
  for (int i = 0; i < count; i++) {
    if (sig[i].input || !sameAddr(addr, sig[i].addr)) continue;
    if (sig[i].kind == 'p') pwmWrite(sig[i], v);
    else digitalWrite(sig[i].pin, ((v != 0) != sig[i].invert) ? HIGH : LOW);
  }
}

void outputsOff() {
  for (int i = 0; i < count; i++) {
    if (sig[i].input) continue;
    if (sig[i].kind == 'p') pwmWrite(sig[i], 0);
    else digitalWrite(sig[i].pin, sig[i].invert ? HIGH : LOW);
  }
}

void apply(Signal *next, int n) {
  outputsOff();
  for (int i = 0; i < count; i++) { if (sig[i].kind == 'p') ledcDetach(sig[i].pin); pinMode(sig[i].pin, INPUT); } // alte Belegung freigeben
  for (int i = 0; i < n; i++) sig[i] = next[i];
  count = n;
  for (int i = 0; i < count; i++) {
    if (sig[i].kind == 'a') pinMode(sig[i].pin, INPUT); // analogRead: 0 … 3,3 V
    else if (sig[i].kind == 'p') { ledcAttach(sig[i].pin, 1000, 10); pwmWrite(sig[i], 0); }
    else if (sig[i].input) pinMode(sig[i].pin, sig[i].pin >= 34 ? INPUT : INPUT_PULLUP);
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

// Analogeingang: geglättet, 0 … 27648
int analogValue(Signal &s) {
  int v = s.avg < 0 ? 0 : (int)lround(s.avg * 27648.0 / 4095.0);
  return v < 70 ? 0 : v > 27578 ? 27648 : v; // Enden sicher erreichen
}
int inputValue(Signal &s) { return s.kind == 'a' ? analogValue(s) : readInput(s); }

void sendAll() {
  for (int i = 0; i < count; i++) {
    if (!sig[i].input) continue;
    Serial.printf("%s=%d\\n", sig[i].addr, inputValue(sig[i]));
  }
  if (tempAddr && tempLast > -100) Serial.println("IW64=" + tempText());
}

// Vorgabe laden: die obere, beim PICO-D4 die eigene, falls die obere dort Flash-Pins nutzt
void loadDefaults(Signal *next, int &n) {
  String err;
  if (!parseConfig(DEFAULTS, next, n, err) && pico) parseConfig(DEFAULTS_PICO, next, n, err);
}

void publish(const char *addr, int v) {
  if (!mq || !mqOn) return;
  String t = mqttBase + "/sps/" + addr;
  String p = String(v);
  esp_mqtt_client_publish(mq, t.c_str(), p.c_str(), 0, 0, 0);
}

void publishText(const char *addr, const String &v) {
  if (!mq || !mqOn) return;
  String t = mqttBase + "/sps/" + addr;
  esp_mqtt_client_publish(mq, t.c_str(), v.c_str(), 0, 0, 0);
}

void publishAll() {
  for (int i = 0; i < count; i++) if (sig[i].input) publish(sig[i].addr, inputValue(sig[i]));
  if (tempAddr && tempLast > -100) publishText("IW64", tempText());
}

void mqttEvent(void *arg, esp_event_base_t base, int32_t id, void *data) {
  esp_mqtt_event_handle_t ev = (esp_mqtt_event_handle_t)data;
  if (id == MQTT_EVENT_CONNECTED) {
    mqOn = true;
    mqErr = 0;
    String t = mqttBase + "/sps/+";
    esp_mqtt_client_subscribe(mq, t.c_str(), 0);
    pubAll = true;
  } else if (id == MQTT_EVENT_DISCONNECTED) {
    if (mqOn) offNow = true;
    mqOn = false;
  } else if (id == MQTT_EVENT_ERROR && ev->error_handle) {
    if (ev->error_handle->error_type == MQTT_ERROR_TYPE_CONNECTION_REFUSED) mqErr = 1;
    else if (ev->error_handle->esp_tls_last_esp_err == ESP_ERR_ESP_TLS_CANNOT_RESOLVE_HOSTNAME
          || ev->error_handle->esp_tls_last_esp_err == ESP_ERR_ESP_TLS_FAILED_CONNECT_TO_HOST
          || ev->error_handle->esp_tls_last_esp_err == ESP_ERR_ESP_TLS_CONNECTION_TIMEOUT) mqErr = 3;
    else if (ev->error_handle->esp_tls_stack_err || ev->error_handle->esp_tls_last_esp_err) mqErr = 2;
    else mqErr = 3;
  } else if (id == MQTT_EVENT_DATA) {
    // <Bereich>/sps/Q0.0 = 1/0 – nur Ausgänge (Eingänge schickt das Board selbst); LCD0/LCD1 = Text
    int tl = ev->topic_len;
    if (tl <= 0 || tl > 120 || ev->data_len < 0) return;
    char topic[128], val[9];
    memcpy(topic, ev->topic, tl);
    topic[tl] = 0;
    const char *lk = strrchr(topic, '/');
    int row;
    if (lk && lcdKey(lk + 1, row)) {
      if (row >= LCD_ROWS) return;
      int n = ev->data_len < 47 ? ev->data_len : 47;
      portENTER_CRITICAL(&lcdMux);
      memcpy(lcdIn[row], ev->data, n);
      lcdIn[row][n] = 0;
      lcdNew[row] = true;
      portEXIT_CRITICAL(&lcdMux);
      return;
    }
    if (ev->data_len <= 0 || ev->data_len > 8) return;
    memcpy(val, ev->data, ev->data_len);
    val[ev->data_len] = 0;
    const char *key = strrchr(topic, '/');
    if (!key || (key[1] != 'Q' && key[1] != 'A')) return;
    setOutput(key + 1, atol(val));
  }
}

// ---------- WLANs: bis zu 5 gespeichert, das stärkste vorhandene wird genommen ----------
void saveWifis() {
  prefs.putInt("wn", wCount);
  for (int i = 0; i < MAX_WIFI; i++) {
    String k = String(i);
    if (i < wCount) { prefs.putString(("s" + k).c_str(), wSsid[i]); prefs.putString(("p" + k).c_str(), wPass[i]); }
    else { prefs.remove(("s" + k).c_str()); prefs.remove(("p" + k).c_str()); }
  }
}

void loadWifis() {
  wCount = 0;
  String old = prefs.getString("ssid", ""); // Firmware 5: ein WLAN
  if (old.length()) {
    wSsid[0] = old; wPass[0] = prefs.getString("pass", ""); wCount = 1;
    prefs.remove("ssid"); prefs.remove("pass");
    saveWifis();
    return;
  }
  int n = prefs.getInt("wn", 0);
  for (int i = 0; i < n && i < MAX_WIFI; i++) {
    String k = String(i);
    wSsid[wCount] = prefs.getString(("s" + k).c_str(), "");
    wPass[wCount] = prefs.getString(("p" + k).c_str(), "");
    if (wSsid[wCount].length()) wCount++;
  }
}

int findWifi(const String &name) {
  for (int i = 0; i < wCount; i++) if (wSsid[i] == name) return i;
  return -1;
}

void connectWifi(int i) {
  wifiSsid = wSsid[i];
  wReason = 0;
  wNoneFound = false;
  WiFi.disconnect(false);
  WiFi.begin(wSsid[i].c_str(), wPass[i].c_str());
  wTry = millis();
}

void wifiEvent(arduino_event_id_t event, arduino_event_info_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) wReason = info.wifi_sta_disconnected.reason;
  if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) wReason = 0;
}

// Nicht verbunden: nach 15 s neu suchen und das stärkste bekannte WLAN nehmen (Hotspot, Schule …)
void wifiLoop() {
  if (!wCount) return;
  if (WiFi.status() == WL_CONNECTED) { wTry = millis(); return; }
  if (wScanning) {
    int n = WiFi.scanComplete();
    if (n == WIFI_SCAN_RUNNING) return;
    wScanning = false;
    int best = -1, bestRssi = -1000;
    for (int k = 0; k < n; k++) {
      int i = findWifi(WiFi.SSID(k));
      if (i >= 0 && WiFi.RSSI(k) > bestRssi) { best = i; bestRssi = WiFi.RSSI(k); }
    }
    WiFi.scanDelete();
    if (best >= 0) connectWifi(best);
    else { wNoneFound = true; wTry = millis(); }
    return;
  }
  if (millis() - wTry > 15000) {
    WiFi.disconnect(false);
    WiFi.scanNetworks(true);
    wScanning = true;
    wTry = millis();
  }
}

void startWifi() {
  WiFi.disconnect(true);
  wScanning = false;
  if (!wCount) { wifiSsid = ""; WiFi.mode(WIFI_OFF); return; }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  wTry = millis() - 20000; // gleich suchen
  wifiSsid = "";
}

void startNet() {
  if (mq) { esp_mqtt_client_stop(mq); esp_mqtt_client_destroy(mq); mq = NULL; }
  if (mqOn) offNow = true;
  mqOn = false;
  mqErr = 0;
  if (!mqttUrl.length() || !mqttTok.length()) return;
  esp_mqtt_client_config_t cfg = {};
  cfg.broker.address.uri = mqttUrl.c_str();
  cfg.broker.verification.crt_bundle_attach = esp_crt_bundle_attach; // Zertifikat des Servers prüfen (z. B. Let's Encrypt)
  cfg.credentials.username = "lm";
  cfg.credentials.authentication.password = mqttTok.c_str();
  cfg.session.keepalive = 30;
  cfg.network.reconnect_timeout_ms = 5000;
  cfg.network.timeout_ms = 10000;
  mq = esp_mqtt_client_init(&cfg);
  if (!mq) return;
  esp_mqtt_client_register_event(mq, (esp_mqtt_event_id_t)ESP_EVENT_ANY_ID, mqttEvent, NULL);
  esp_mqtt_client_start(mq);
}

String netStatus() {
  String w = "aus";
  if (wCount) {
    int r = wReason;
    w = WiFi.status() == WL_CONNECTED ? "verbunden"
      : wNoneFound || r == WIFI_REASON_NO_AP_FOUND ? "nicht_gefunden"
      : r == WIFI_REASON_AUTH_FAIL || r == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT || r == WIFI_REASON_HANDSHAKE_TIMEOUT || r == WIFI_REASON_AUTH_EXPIRE ? "passwort"
      : r == WIFI_REASON_NO_AP_FOUND_W_COMPATIBLE_SECURITY || r == WIFI_REASON_NO_AP_FOUND_IN_AUTHMODE_THRESHOLD ? "verschluesselung"
      : "suche";
  }
  String m = !mqttUrl.length() || !wCount ? "aus" : w != "verbunden" ? "wartet" : mqOn ? "verbunden" : mqErr == 1 ? "abgelehnt" : mqErr == 2 ? "tls" : mqErr == 3 ? "server" : "verbinde";
  String host = mqttUrl;
  int p = host.indexOf("://");
  if (p >= 0) host = host.substring(p + 3);
  p = host.indexOf('/');
  if (p >= 0) host = host.substring(0, p);
  return "@net wlan=" + w + " mqtt=" + m + " ip=" + (w == "verbunden" ? WiFi.localIP().toString() : String("-")) + " | " + wifiSsid + " | " + host;
}

void hello() {
  String lcd = lcdAddr ? "0x" + String(lcdAddr, HEX) : "-";
  String tmp = tempAddr ? "0x" + String(tempAddr, HEX) : "-";
  Serial.printf("@lm LM-ESP32 %d %s lcd=%s temp=%s\\n", LM_VERSION, ESP.getChipModel(), lcd.c_str(), tmp.c_str());
}

void setup() {
  Serial.begin(115200);
  esp_log_level_set("*", ESP_LOG_NONE); // Meldungen von WLAN/TLS nicht in die Zeilen über USB mischen
  pico = String(ESP.getChipModel()).indexOf("PICO") >= 0;
  Signal next[MAX_SIG];
  int n = 0;
  String err;
  prefs.begin("lm", false);
  String saved = prefs.getString("cfg", "");
  if (!saved.length() || !parseConfig(saved, next, n, err)) loadDefaults(next, n);
  apply(next, n);
  lcdSetup();
  hello();
  WiFi.onEvent(wifiEvent);
  loadWifis();
  startWifi();
  mqttUrl = prefs.getString("url", "");
  mqttBase = prefs.getString("base", "");
  mqttTok = prefs.getString("tok", "");
  startNet();
}

void command(String cmd) {
  Signal next[MAX_SIG];
  int n = 0;
  String err;
  if (cmd == "@hello") { hello(); return; }
  if (cmd == "@cfg") { Serial.println("@cfg " + currentConfig()); return; }
  if (cmd == "@off") { outputsOff(); Serial.println("@ok"); return; }
  if (cmd == "@net") { Serial.println(netStatus()); return; }
  if (cmd == "@i2cscan") {
    if (!wireOn) { Serial.println("@err I2C-Pins 21/22 sind als Ein-/Ausgang belegt"); return; }
    for (int a = 0x08; a < 0x78; a++) if (i2cThere(a)) Serial.printf("@i2c 0x%02X\\n", a);
    Serial.println("@ok");
    return;
  }
  if (cmd == "@netoff") {
    mqttUrl = mqttBase = mqttTok = "";
    wCount = 0;
    saveWifis();
    prefs.remove("url"); prefs.remove("base"); prefs.remove("tok");
    startNet();
    startWifi();
    Serial.println("@ok");
    return;
  }
  if (cmd.startsWith("@wifi ")) {
    String rest = cmd.substring(6);
    int t = rest.indexOf('\\t');
    String name = t < 0 ? rest : rest.substring(0, t);
    String pass = t < 0 ? "" : rest.substring(t + 1);
    if (!name.length() || name.length() > 32 || pass.length() > 63) { Serial.println("@err WLAN-Name 1–32, Passwort bis 63 Zeichen"); return; }
    int i = findWifi(name);
    if (i < 0) {
      if (wCount >= MAX_WIFI) { Serial.println("@err schon 5 WLANs – erst eins löschen"); return; }
      i = wCount++;
    }
    wSsid[i] = name;
    wPass[i] = pass;
    saveWifis();
    if (WiFi.getMode() != WIFI_STA) { WiFi.mode(WIFI_STA); WiFi.setAutoReconnect(true); }
    if (wScanning) { WiFi.scanDelete(); wScanning = false; }
    connectWifi(i); // gleich ausprobieren
    Serial.println("@ok");
    return;
  }
  if (cmd.startsWith("@wifidel ")) {
    int i = findWifi(cmd.substring(9));
    if (i < 0) { Serial.println("@err nicht gespeichert"); return; }
    bool current = wSsid[i] == wifiSsid;
    for (int k = i; k < wCount - 1; k++) { wSsid[k] = wSsid[k + 1]; wPass[k] = wPass[k + 1]; }
    wCount--;
    saveWifis();
    if (current || !wCount) startWifi();
    Serial.println("@ok");
    return;
  }
  if (cmd == "@wifis") {
    for (int i = 0; i < wCount; i++) Serial.println("@known " + wSsid[i]);
    Serial.println("@ok");
    return;
  }
  if (cmd == "@scan") {
    if (WiFi.getMode() == WIFI_OFF) WiFi.mode(WIFI_STA);
    if (wScanning) { WiFi.scanDelete(); wScanning = false; }
    int n = WiFi.scanNetworks();
    for (int k = 0; k < n && k < 30; k++) {
      wifi_auth_mode_t a = WiFi.encryptionType(k);
      int kind = a == WIFI_AUTH_OPEN ? 0 : a == WIFI_AUTH_WPA3_PSK ? 2 : (a == WIFI_AUTH_WPA2_ENTERPRISE || a == WIFI_AUTH_WPA3_ENT_192 || a == WIFI_AUTH_WPA2_WPA3_ENTERPRISE || a == WIFI_AUTH_WPA3_ENTERPRISE) ? 3 : 1;
      if (WiFi.SSID(k).length()) Serial.printf("@ap %d %d %s\\n", WiFi.RSSI(k), kind, WiFi.SSID(k).c_str());
    }
    WiFi.scanDelete();
    if (!wCount) WiFi.mode(WIFI_OFF);
    Serial.println("@ok");
    return;
  }
  if (cmd.startsWith("@mqtt ")) {
    String rest = cmd.substring(6);
    int a = rest.indexOf('\\t'), b = rest.indexOf('\\t', a + 1);
    if (a < 0 || b < 0) { Serial.println("@err Format: @mqtt Adresse<Tab>Bereich<Tab>Token"); return; }
    String url = rest.substring(0, a);
    if (!url.startsWith("wss://") && !url.startsWith("ws://") && !url.startsWith("mqtts://") && !url.startsWith("mqtt://")) { Serial.println("@err Adresse: wss://…/mqtt"); return; }
    mqttUrl = url;
    mqttBase = rest.substring(a + 1, b);
    mqttTok = rest.substring(b + 1);
    prefs.putString("url", mqttUrl);
    prefs.putString("base", mqttBase);
    prefs.putString("tok", mqttTok);
    startNet();
    Serial.println("@ok");
    return;
  }
  if (cmd == "@default") {
    loadDefaults(next, n);
    apply(next, n);
    lcdSetup();
    prefs.remove("cfg");
    Serial.println("@ok");
    return;
  }
  if (cmd.startsWith("@cfg ")) {
    String cfg = cmd.substring(5);
    if (!parseConfig(cfg, next, n, err)) { Serial.println("@err " + err); return; }
    apply(next, n);
    lcdSetup();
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
  int row;
  if (lcdKey(addr.c_str(), row)) { lcdLine(row, cmd.substring(eq + 1)); return; }
  setOutput(addr.c_str(), cmd.substring(eq + 1).toInt());
}

void loop() {
  // Eingänge: bei Änderung melden (einfach entprellt), alle 2 s den ganzen Stand
  for (int i = 0; i < count; i++) {
    if (!sig[i].input) continue;
    if (sig[i].kind == 'a') {
      // alle 20 ms messen und glätten; melden bei Änderung um mehr als 0,5 % (höchstens 10× je Sekunde) und an den Enden
      if (millis() - sig[i].t < 20) continue;
      int raw = analogRead(sig[i].pin);
      sig[i].avg = sig[i].avg < 0 ? raw : sig[i].avg * 0.8 + raw * 0.2;
      int v = analogValue(sig[i]);
      static unsigned long lastA[MAX_SIG];
      bool edge = (v == 0 || v == 27648) && v != sig[i].last;
      if ((abs(v - sig[i].last) > 138 || edge || sig[i].last < 0) && millis() - lastA[i] >= 100) {
        lastA[i] = millis();
        sig[i].last = v;
        Serial.printf("%s=%d\\n", sig[i].addr, v);
        publish(sig[i].addr, v);
      }
      sig[i].t = millis();
      continue;
    }
    int v = readInput(sig[i]);
    if (v != sig[i].last) {
      sig[i].last = v;
      Serial.printf("%s=%d\\n", sig[i].addr, v);
      publish(sig[i].addr, v);
    }
  }
  // Temperatur (LM75): jede Sekunde lesen, bei Änderung um 0,1 °C melden
  if (tempAddr && millis() - lastTemp > 1000) {
    lastTemp = millis();
    float t;
    if (tempRead(tempAddr, t) && fabs(round(t * 10) / 10.0 - tempLast) > 0.05) {
      tempLast = round(t * 10) / 10.0;
      Serial.println("IW64=" + tempText());
      publishText("IW64", tempText());
    }
  }
  if (millis() - lastAll > 2000) { lastAll = millis(); sendAll(); }
  // MQTT: nach dem Verbinden und alle 5 s den ganzen Stand; Verbindung weg → Ausgänge aus
  if (offNow) { offNow = false; outputsOff(); }
  for (int r = 0; r < LCD_ROWS; r++) {
    if (!lcdNew[r]) continue;
    char buf[48]; // erst kopieren, dann String bauen – im gesperrten Abschnitt keinen Speicher anlegen
    portENTER_CRITICAL(&lcdMux);
    memcpy(buf, lcdIn[r], sizeof(buf));
    lcdNew[r] = false;
    portEXIT_CRITICAL(&lcdMux);
    buf[sizeof(buf) - 1] = 0;
    lcdLine(r, String(buf));
  }
  if (pubAll || (mqOn && millis() - lastPub > 5000)) { pubAll = false; lastPub = millis(); publishAll(); }
  wifiLoop();
  if (millis() - lastNet > 1000) {
    lastNet = millis();
    String s = netStatus();
    if (s != netShown) { netShown = s; Serial.println(s); }
  }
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
      func: `const key = String(msg.topic).split('/').pop();\nif (/^LCD\\d$/.test(key)) { msg.payload = key + '=' + String(msg.payload).replace(/[\\r\\n]+/g, ' '); return msg; } // Zeile des LC-Displays\nif (!/^[QA]/.test(key)) return null; // Eingänge kommen vom ESP32 selbst\nmsg.payload = key + '=' + (Number(msg.payload) ? 1 : 0); // Zeilenende hängt der Port an\nreturn msg;`, wires: [[serOut]] },
    { id: serOut, type: 'serial out', z: tab, name: 'PC → ESP32', serial, x: 580, y: 180, wires: [] },
    { id: hello, type: 'inject', z: tab, name: 'Stand abfragen', props: [{ p: 'payload' }], payload: '?', payloadType: 'str', once: true, onceDelay: '2', repeat: '', x: 360, y: 240, wires: [[serOut]] },
  ];
}
