// LearningModules – SPS-Labor ↔ ESP32 (Firmware LM-ESP32, Version 4)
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

#define LM_VERSION 4
#define MAX_SIG 32

// Vorgabe: Adresse:Pin:i/o:invertiert
const char* DEFAULTS =
  "I0.0:4:i:1;"
  "I0.1:13:i:1;"
  "I0.2:14:i:1;"
  "I0.3:27:i:1;"
  "I0.4:26:i:1;"
  "I0.5:25:i:1;"
  "I0.6:33:i:1;"
  "I0.7:32:i:1;"
  "Q0.0:16:o:0;"
  "Q0.1:17:o:0;"
  "Q0.2:18:o:0;"
  "Q0.3:19:o:0;"
  "Q0.4:21:o:0;"
  "Q0.5:22:o:0;"
  "Q0.6:23:o:0;"
  "Q0.7:5:o:0;"
  "";

// ESP32-PICO-D4 (Flash an GPIO 16/17, dafür 9/10 frei): diese Vorgabe, wenn die obere dort nicht geht
const char* DEFAULTS_PICO =
  "I0.0:5:i:1;"
  "I0.1:23:i:1;"
  "I0.2:19:i:1;"
  "I0.3:18:i:1;"
  "I0.4:25:i:1;"
  "I0.5:26:i:1;"
  "I0.6:27:i:1;"
  "I0.7:39:i:1;"
  "Q0.0:9:o:1;"
  "Q0.1:10:o:1;"
  "Q0.2:14:o:1;"
  "Q0.3:4:o:1;"
  "Q0.4:33:o:1;"
  "Q0.5:15:o:1;"
  "Q0.6:13:o:1;"
  "Q0.7:32:o:1;"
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
    Serial.printf("%s=%d\n", sig[i].addr, readInput(sig[i]));
  }
}

// Vorgabe laden: die obere, beim PICO-D4 die eigene, falls die obere dort Flash-Pins nutzt
void loadDefaults(Signal *next, int &n) {
  String err;
  if (!parseConfig(DEFAULTS, next, n, err) && pico) parseConfig(DEFAULTS_PICO, next, n, err);
}

void hello() { Serial.printf("@lm LM-ESP32 %d %s\n", LM_VERSION, ESP.getChipModel()); }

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
      Serial.printf("%s=%d\n", sig[i].addr, v);
    }
  }
  if (millis() - lastAll > 2000) { lastAll = millis(); sendAll(); }
  // Zeilen vom PC
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n') { handle(line); line = ""; }
    else if (c != '\r' && line.length() < 600) line += c;
  }
  delay(10);
}
