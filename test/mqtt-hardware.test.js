import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeConnect, encodePublish, encodeSubscribe, packetReader, decodePublish, topicMatches } from '../src/labs/mqtt-client.js';
import { hwKey, hwValue, hwTopic, esp32Sketch, nodeRedFlow } from '../src/labs/hardware-files.js';

test('MQTT: CONNECT mit Benutzer und Passwort', () => {
  const p = encodeConnect({ clientId: 'c1', username: 'lm', password: 'geheim', keepAlive: 30 });
  assert.equal(p[0], 0x10);
  assert.equal(p[1], p.length - 2);
  assert.deepEqual([...p.subarray(2, 8)], [0, 4, 77, 81, 84, 84]); // "MQTT"
  assert.equal(p[8], 4);
  assert.equal(p[9], 0xc2);
  assert.ok(Buffer.from(p).toString('latin1').endsWith('geheim'));
});

test('MQTT: Pakete über mehrere Nachrichten zerlegen, PUBLISH lesen', () => {
  const read = packetReader();
  const a = encodePublish('lm/s/A/sps/Q0.0', '1');
  const b = encodeSubscribe(7, 'lm/s/A/sps/+');
  const all = new Uint8Array([...a, ...b]);
  assert.deepEqual(read(all.subarray(0, 1)), []);
  assert.deepEqual(read(all.subarray(1, 5)), []);
  const got = read(all.subarray(5));
  assert.equal(got.length, 2);
  assert.equal(got[0].type, 3);
  assert.deepEqual(decodePublish(got[0]), { topic: 'lm/s/A/sps/Q0.0', payload: '1' });
  assert.equal(got[1].type, 8);
});

test('MQTT: lange Nachricht (Restlänge über 127)', () => {
  const p = encodePublish('t', 'x'.repeat(300));
  const [m] = packetReader()(p);
  assert.equal(decodePublish(m).payload.length, 300);
});

test('MQTT: Filter mit + und #', () => {
  assert.ok(topicMatches('a/+/c', 'a/b/c'));
  assert.ok(topicMatches('a/#', 'a/b/c'));
  assert.ok(!topicMatches('a/+', 'a/b/c'));
  assert.ok(!topicMatches('a/b', 'a/b/c'));
});

test('Hardware: Signalname, Wert, Thema', () => {
  assert.equal(hwKey({ addr: '%I0.0', name: 'S1' }), 'I0.0');
  assert.equal(hwKey({ addr: ' %q1.7 ', name: 'Y' }), 'Q1.7');
  assert.equal(hwKey({ addr: '%IW64', name: 'B1' }), 'IW64');
  assert.equal(hwKey({ name: 'tonT1' }), 'tonT1');
  assert.equal(hwValue('1'), 1);
  assert.equal(hwValue('false'), 0);
  assert.equal(hwValue('12,5'), 12.5);
  assert.equal(hwValue('xyz'), null);
  assert.equal(hwTopic('lm/s/A', 'I0.0'), 'lm/s/A/sps/I0.0');
});

test('Hardware: ESP32-Sketch nach der Zuordnungstabelle', () => {
  const sk = esp32Sketch([
    { kind: 'in', name: 'S1', addr: '%I0.0', desc: 'Start' },
    { kind: 'in', name: 'B1', addr: '%IW64' },
    { kind: 'out', name: 'Y1', addr: '%Q0.0', desc: 'Motor */ ein' },
  ]);
  assert.match(sk, /"I0\.0:4:i:1;"  \/\/ S1 – Start/);
  assert.match(sk, /"Q0\.0:16:o:0;"  \/\/ Y1 – Motor ein/);
  assert.ok(!sk.includes('"IW64:')); // Wortadressen sind keine Pins (IW64 = Temperatur vom LM75)
  assert.ok(sk.includes('Serial.printf("%s=%d\\n"'));
  assert.match(esp32Sketch([{ kind: 'out', name: 'Y1', addr: '%Q0.0' }], { lowActive: true }), /"Q0\.0:16:o:1;"/);
});

test('Hardware: Belegung des Boards – Vorgabe, Zeile hin und zurück, Fehler', async () => {
  const { defaultBoard, formatBoard, parseBoard, boardErrors, boardPinOk, esp32Firmware, FIRMWARE_VERSION } = await import('../src/labs/hardware-files.js');
  const d = defaultBoard();
  assert.equal(d.length, 18); // 8 Eingänge, 8 Ausgänge, Poti IW4 (GPIO 34), PWM QW4 (GPIO 2)
  assert.deepEqual(boardErrors(d), []);
  assert.deepEqual(parseBoard(formatBoard(d)), d);
  assert.ok(defaultBoard({ lowActive: true }).filter((r) => !r.input && !/W/.test(r.addr)).every((r) => r.invert));
  assert.ok(!boardPinOk(6, true) && !boardPinOk(0, false) && !boardPinOk(1, false) && !boardPinOk(12, true));
  assert.ok(boardPinOk(34, true) && !boardPinOk(34, false) && boardPinOk(2, false));
  assert.equal(boardErrors([{ addr: 'I0.0', pin: 4, input: true }, { addr: 'Q0.0', pin: 4, input: false }]).length, 1);
  assert.equal(boardErrors([{ addr: 'Q0.0', pin: 16, input: true }]).length, 1);
  assert.equal(boardErrors([{ addr: 'X1', pin: 16, input: false }]).length, 1);
  // Die übersetzte Firmware (vendor) stammt aus genau diesem Sketch
  const { readFileSync } = await import('node:fs');
  const ino = readFileSync(new URL('../firmware/lm-esp32/lm-esp32.ino', import.meta.url), 'utf8');
  assert.equal(ino, esp32Firmware(), 'firmware/lm-esp32/lm-esp32.ino veraltet: node tools/build-firmware.mjs');
  const manifest = JSON.parse(readFileSync(new URL('../src/vendor/lm-esp32/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, String(FIRMWARE_VERSION));
  // Ab Version 5: WLAN + MQTT, ab 6 mehrere WLANs über wss (Port 443, TLS mit Zertifikatsprüfung)
  for (const t of ['@wifi ', '@wifidel ', '@wifis', '@scan', '@mqtt ', '@net', '@netoff', 'WIFI_REASON_AUTH_FAIL', 'esp_crt_bundle_attach', '/sps/+', 'outputsOff()']) assert.ok(ino.includes(t), t);
});

test('Hardware: Node-RED-Flow mit Broker, Themen und Port', () => {
  const flow = nodeRedFlow({ url: 'wss://lm.example/mqtt', username: 'lm', token: 'd1.x.y', topicBase: 'lm/u/T' }, { port: '/dev/ttyUSB0' });
  const broker = flow.find((n) => n.type === 'mqtt-broker');
  assert.equal(broker.broker, 'wss://lm.example/mqtt');
  assert.equal(broker.credentials.password, 'd1.x.y');
  assert.equal(flow.find((n) => n.type === 'mqtt in').topic, 'lm/u/T/sps/+');
  assert.equal(flow.find((n) => n.type === 'serial-port').serialport, '/dev/ttyUSB0');
  const ids = new Set(flow.map((n) => n.id));
  for (const n of flow) for (const w of (n.wires || []).flat()) assert.ok(ids.has(w), `Verbindung ${w}`);
  // Die Funktionen sind gültiges JavaScript
  for (const n of flow.filter((x) => x.type === 'function')) new Function('msg', n.func);
  const toMqtt = flow.find((n) => n.name === 'Zeile → MQTT');
  assert.deepEqual(new Function('msg', toMqtt.func)({ payload: 'I0.0=1\r' }), { payload: '1', topic: 'lm/u/T/sps/I0.0' });
  const toSer = flow.find((n) => n.name === 'nur Ausgänge → Zeile');
  assert.equal(new Function('msg', toSer.func)({ topic: 'lm/u/T/sps/I0.0', payload: '1' }), null);
  assert.equal(new Function('msg', toSer.func)({ topic: 'lm/u/T/sps/Q0.0', payload: '1' }).payload, 'Q0.0=1');
});

test('E/A und I/Q sind dasselbe Signal (Tabelle deutsch, ESP32 international)', async () => {
  const { hwCanon, boardErrors } = await import('../src/labs/hardware-files.js');
  assert.equal(hwCanon('E0.3'), 'I0.3');
  assert.equal(hwCanon('A1.7'), 'Q1.7');
  assert.equal(hwCanon('Q0.0'), 'Q0.0');
  assert.ok(boardErrors([{ addr: 'A0.0', pin: 16, input: false }, { addr: 'Q0.0', pin: 17, input: false }]).some((e) => /doppelt/.test(e)));
});

test('ESP32-PICO-D4: 9/10 frei, 16/17 Flash; eigene Vorgabe', async () => {
  const { boardPinOk, defaultBoard, boardErrors, esp32Firmware } = await import('../src/labs/hardware-files.js');
  assert.ok(!boardPinOk(9, false) && boardPinOk(16, false));
  assert.ok(boardPinOk(9, false, 'ESP32-PICO-D4') && boardPinOk(10, false, 'ESP32-PICO-D4') && !boardPinOk(16, false, 'ESP32-PICO-D4') && !boardPinOk(17, true, 'ESP32-PICO-D4'));
  const d = defaultBoard({ model: 'ESP32-PICO-D4' });
  assert.deepEqual(d.filter((r) => !r.input && !/W/.test(r.addr)).map((r) => r.pin), [9, 10, 14, 4, 33, 15, 13, 32]);
  assert.deepEqual(boardErrors(d, 'ESP32-PICO-D4'), []);
  assert.equal(d.find((r) => r.addr === 'I0.7').pin, 39);
  assert.ok(!boardPinOk(21, true, 'ESP32-PICO-D4') && boardPinOk(21, true));
  assert.ok(boardErrors(defaultBoard(), 'ESP32-PICO-D4').length > 0);
  const ino = esp32Firmware();
  assert.match(ino, /DEFAULTS_PICO =\n {2}"I0\.0:5:i:1;"/);
  assert.match(ino, /"Q0\.0:9:o:1;"/);
  assert.ok(d.filter((r) => !r.input && !/W/.test(r.addr)).every((r) => r.invert), 'PICO: LEDs low-aktiv');
});

test('Firmware 7/8: LC-Display + LM75 über LCD0=… und MQTT, Node-RED reicht LCD-Zeilen weiter', async () => {
  const { esp32Firmware, nodeRedFlow } = await import('../src/labs/hardware-files.js');
  const fw = esp32Firmware();
  assert.match(fw, /#include <Wire\.h>/);
  assert.match(fw, /lcdKey\(addr\.c_str\(\), row\)/);
  assert.match(fw, /@i2cscan/);
  assert.match(fw, /lcd=%s temp=%s/);
  assert.match(fw, /IW64=/);
  assert.doesNotMatch(fw, /[\x00-\x08]/); // keine Steuerzeichen im Quelltext
  const toSer = nodeRedFlow({ url: 'x', token: 't', topicBase: 'b' }).find((n) => n.name === 'nur Ausgänge → Zeile');
  // eslint-disable-next-line no-new-func
  const f = new Function('msg', toSer.func);
  assert.equal(f({ topic: 'b/sps/LCD1', payload: 'Hallo\nWelt' }).payload, 'LCD1=Hallo Welt');
  assert.equal(f({ topic: 'b/sps/Q0.1', payload: '1' }).payload, 'Q0.1=1');
});

test('Firmware 9: Analogeingang (a) und PWM-Ausgang (p) in der Belegung', async () => {
  const { defaultBoard, formatBoard, parseBoard, boardErrors, boardDir, esp32Firmware } = await import('../src/labs/hardware-files.js');
  const d = defaultBoard({ model: 'ESP32-PICO-D4' });
  assert.match(formatBoard(d), /IW4:34:a:0;QW4:2:p:0$/);
  assert.deepEqual(parseBoard(formatBoard(d)), d);
  assert.equal(boardDir({ addr: 'IW4', input: true }), 'a');
  assert.equal(boardDir({ addr: 'QW4', input: false }), 'p');
  assert.ok(boardErrors([{ addr: 'IW4', pin: 25, input: true }]).some((e) => /ADC1/.test(e))); // ADC2 nicht mit WLAN
  assert.deepEqual(boardErrors([{ addr: 'IW4', pin: 35, input: true }, { addr: 'QW4', pin: 2, input: false }]), []);
  const fw = esp32Firmware();
  for (const t of ['ledcAttach(sig[i].pin, 1000, 10)', 'analogRead(sig[i].pin)', 'pwmWrite(', 'atol(val)', '"IW4:34:a:0;"', '"QW4:2:p:0;"']) assert.ok(fw.includes(t), t);
});
