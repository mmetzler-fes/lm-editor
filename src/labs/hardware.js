// SPS-Labor ↔ echte Hardware. Zwei Wege mit denselben Zeilen bzw. Signalnamen (I0.0, Q0.0 …):
//  • USB direkt (Web Serial, Chrome/Edge am PC): ESP32 mit Firmware LM-ESP32 (hardware-files.js) –
//    aufspielen und Pins einstellen ebenfalls hier, ohne Arduino-IDE und Node-RED;
//  • MQTT über den Broker von LearningModules (docs/mqtt.md im Server): Eingänge kommen als
//    `<bereich>/sps/I0.0 = 1`, Ausgänge gehen als `<bereich>/sps/Q0.0 = 1` hinaus (z. B. Node-RED, Raspberry Pi).
// Der Gastgeber stellt für MQTT globalThis.lmMqtt bereit (Anmeldung, Gerätezugänge).

import { h } from './labs.js';
import { connectMqtt } from './mqtt-client.js';
import {
  hwKey, hwCanon, hwIsInput, hwIsOutput, hwTopic, hwValue, esp32Sketch, nodeRedFlow,
  defaultBoard, boardFromTable, boardErrors, formatBoard, parseBoard, boardPinOk, FIRMWARE_VERSION, BOARD_MAX, boardDir, isWordAddr, ADC_PINS,
} from './hardware-files.js';
import { serialSupported, pickPort, openLine, flashFirmware } from './esp-usb.js';
import { plantLcd } from './plant-core.js';

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* Rückfall */ }
  const ta = h('textarea', { style: { position: 'fixed', left: '-9999px' } });
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
  ta.remove();
  return ok;
}

const LINE_RE = /^([A-Za-z][\w.]*)=(.+)$/;

/**
 * `io()`: Zeilen der Zuordnungstabelle; `onInput()`: ein Eingang hat sich geändert (neu rechnen/zeichnen).
 * Liefert { button(), value(x), outputs(vars|null), destroy() }.
 */
export function mountHardware({ io, say = () => {}, openPop, onInput = () => {}, exam = false }) {
  const host = globalThis.lmMqtt;
  const mqttOk = !!host && (typeof host.available !== 'function' || host.available());
  const usbOk = serialSupported();
  const usable = !exam && (mqttOk || usbOk);
  let conn = null; // MQTT
  let usb = null; // { port, write, close } – Web Serial
  let usbReady = false; // erst wenn der ESP32 gestartet ist und seine Belegung bekannt ist, Ausgänge senden
  /** Name im ESP32 für eine Adresse der Tabelle (A0.0 → Q0.0, wie in der Belegung). */
  const usbAddr = (key) => board?.find((r) => hwCanon(r.addr) === hwCanon(key))?.addr || key;
  let usbPort = null; // zuletzt benutzter Anschluss (für Aufspielen und Wiederverbinden)
  let firmware = null; // { version } – Kennung der LM-Firmware, null = unbekannt (eigener Sketch)
  let board = null; // Belegung im Board (über USB gelesen)
  let base = '';
  let state = 'offline';
  let stateText = '';
  let busy = ''; // Aufspielen läuft: Text
  const inputs = new Map();
  const sent = new Map();
  let btn = null;
  let popBody = null; // Inhalt des offenen Fensters (wird bei Änderungen neu gezeichnet)
  let lastFlow = null; // zuletzt erzeugter Gerätezugang (Token nur in dieser Sitzung sichtbar)
  let draft = null; // Pin-Belegung in Bearbeitung
  let lcdUsed = false; // schon einmal etwas aufs Display geschickt
  let lastBoardMsg = 0; // zuletzt ein Eingang über MQTT (das Board meldet alle 5 s den Stand)
  const hwIsInputKey = (key) => /^[IE]/.test(key);
  let net = null; // WLAN/MQTT des ESP32 (Firmware 5): { wlan, mqtt, ip, ssid, host }
  let wifiName = ''; // Eingaben im Fenster (bleiben beim Neuzeichnen)
  let wifiPass = '';
  let known = null; // gespeicherte WLANs im Board (Firmware 6)
  let aps = null; // Ergebnis von „WLANs suchen“: [{ name, rssi, kind }]
  let collect = null; // Zeilen @known/@ap während eines Befehls
  let netEl = null; // Statuszeilen im Fenster – nur sie werden bei @net neu geschrieben (Eingabefelder behalten den Fokus)
  const online = () => !!usb || !!conn?.online;

  const label = () => ({ online: `🔌 ${usb ? 'USB' : 'Hardware'} ●`, connecting: '🔌 Hardware …', error: '🔌 Hardware ⚠' }[state] || '🔌 Hardware');
  function paint() {
    if (btn) { btn.textContent = label(); btn.classList.toggle('lab-on', state === 'online'); }
    if (popBody?.isConnected) renderPanel();
  }

  // ---------- Eingänge (gleich für USB und MQTT) ----------
  function gotInput(key, payload) {
    const x = io().find((r) => hwIsInput(r) && hwCanon(hwKey(r)) === hwCanon(key)); // ESP32 meldet I0.0, Tabelle sagt E0.0
    if (!x) return;
    const v = hwValue(payload);
    const k = hwKey(x);
    if (v === null || inputs.get(k) === v) return;
    inputs.set(k, v);
    onInput(x, v);
  }

  // ---------- USB ----------
  // Mitschrift: was hinausgeht (→) und hereinkommt (←); Eingänge nur bei Änderung (sonst alle 2 s der ganze Stand)
  const traffic = [];
  const logged = new Map();
  let logEl = null;
  function logLine(dir, text) {
    const m = dir === '←' && LINE_RE.exec(text);
    if (m) { if (logged.get(m[1]) === m[2]) return; logged.set(m[1], m[2]); }
    const t = new Date();
    traffic.push(`${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')} ${dir} ${text}`);
    if (traffic.length > 40) traffic.shift();
    if (logEl?.isConnected) { logEl.textContent = traffic.join('\n'); logEl.scrollTop = logEl.scrollHeight; }
  }
  let pending = null; // { resolve, timer } – Antwort auf einen @-Befehl
  function onLine(line) {
    logLine('←', line);
    if (line.startsWith('@lm ')) {
      const [, , ver, model = '', ...more] = line.split(/\s+/); // @lm LM-ESP32 7 ESP32-PICO-D4 lcd=0x27 (Version 1: ohne Modell)
      const v = Number(ver);
      const fresh = !firmware;
      const kv = (k) => { const t = more.find((x) => x.startsWith(`${k}=`))?.slice(k.length + 1) || ''; return t === '-' ? '' : t; };
      firmware = { version: Number.isFinite(v) ? v : 0, model, lcd: kv('lcd'), temp: kv('temp') };
      if (fresh) { void readBoard(); paint(); }
      return;
    }
    if (line.startsWith('@net ')) {
      // @net wlan=verbunden mqtt=verbinde ip=192.168.1.5 | Schul-WLAN | lm.example.de
      const [head, ssid = '', host2 = ''] = line.slice(5).split(' | ');
      const kv = Object.fromEntries(head.trim().split(/\s+/).map((t) => t.split('=')));
      const had = !!net;
      net = { wlan: kv.wlan || 'aus', mqtt: kv.mqtt || 'aus', ip: kv.ip || '-', ssid: ssid.trim(), host: host2.trim() };
      if (had && netEl?.isConnected) paintNet(); else paint();
      return;
    }
    if (line.startsWith('@known ') || line.startsWith('@ap ')) { collect?.push(line); return; }
    if (line.startsWith('@cfg ') || line === '@cfg' || line === '@ok' || line.startsWith('@err')) {
      if (pending) { clearTimeout(pending.timer); const p = pending; pending = null; p.resolve(line); }
      return;
    }
    const m = LINE_RE.exec(line);
    if (m) gotInput(m[1], m[2]);
  }
  /** @-Befehl senden und auf die Antwort warten (null: keine Antwort). */
  function command(text, ms = 2500) {
    if (!usb) return Promise.resolve(null);
    if (pending) { clearTimeout(pending.timer); pending.resolve(null); }
    return new Promise((resolve) => {
      pending = { resolve, timer: setTimeout(() => { pending = null; resolve(null); }, ms) };
      void usb.write(text);
    });
  }
  async function readBoard() {
    const ans = await command('@cfg');
    if (ans?.startsWith('@cfg')) {
      board = parseBoard(ans.slice(4));
      draft = null;
      if (usbReady) { sent.clear(); outputs(lastVars); } // neue Belegung: alle Ausgänge neu senden
      paint();
    }
  }

  async function connectUsb(ask = true) {
    if (usb || conn || busy) return;
    state = 'connecting';
    stateText = '';
    paint();
    try {
      const port = ask ? await pickPort() : usbPort || await pickPort({ ask: false });
      usbPort = port;
      usbReady = false;
      firmware = null;
      board = null;
      logged.clear();
      const line = await openLine(port, {
        onLine,
        onClose: () => {
          usb = null;
          net = null;
          known = null;
          aps = null;
          state = 'offline';
          stateText = 'USB getrennt (Kabel gezogen?)';
          inputs.clear();
          onInput();
          paint();
        },
      });
      // Mitschrift ohne WLAN-Passwort und Token
      usb = { ...line, write: (text) => { logLine('→', /^@(wifi|mqtt) /.test(text) ? `${text.split('\t')[0]}\t…` : text); return line.write(text); } };
      state = 'online';
      sent.clear();
      paint();
      // Kennung abfragen – der ESP32 startet beim Öffnen oft neu und meldet sich dann selbst.
      for (let i = 0; i < 6 && usb && !firmware; i++) {
        await usb.write('@hello');
        await new Promise((r) => setTimeout(r, 600));
      }
      for (let i = 0; i < 20 && usb && firmware && !board; i++) await new Promise((r) => setTimeout(r, 150)); // Belegung abwarten
      usbReady = true;
      // Jetzt erst alle Ausgänge senden – was die Simulation vorher schickte, ging im Start des ESP32 verloren.
      // @off: alle Ausgänge des ESP32 aus – auch die, die nicht in der Tabelle stehen (Firmware 2 ließ manche beim Start an).
      if (usb && firmware) await usb.write('@off');
      if (usb) { sent.clear(); outputs(lastVars); await usb.write('?'); }
      if (usb && firmware?.version >= 5) await usb.write('@net');
      known = null;
      paint();
    } catch (err) {
      usb = null;
      if (err?.name === 'NotFoundError') { state = 'offline'; stateText = ''; } // nichts gewählt
      else {
        state = 'error';
        stateText = /already open|Failed to open/i.test(String(err?.message)) ? 'Der Anschluss ist belegt – Seriellen Monitor der Arduino-IDE bzw. Node-RED schließen.' : String(err?.message || err);
      }
      paint();
    }
  }

  // ---------- MQTT ----------
  function connectMqttLink() {
    if (conn || usb) return;
    conn = connectMqtt({
      credentials: async () => {
        const s = await host.session();
        if (s?.enabled === false) throw new Error('Der Broker ist auf dem Server ausgeschaltet.');
        base = s.topicBase;
        return { url: s.url, username: s.username, token: s.token };
      },
      onState: (st, text = '') => {
        state = st;
        stateText = text;
        if (st === 'online') { conn.subscribe(`${base}/sps/+`); sent.clear(); outputs(lastVars); }
        if (st !== 'online') { inputs.clear(); onInput(); }
        paint();
      },
      onMessage: (topic, payload) => {
        const key = topic.slice(`${base}/sps/`.length);
        if (!topic.startsWith(`${base}/sps/`) || !key) return;
        // Ein Board meldet sich (neu): Es kennt die Ausgänge noch nicht – alle schicken (es gibt keine gehaltenen Nachrichten).
        if (hwIsInputKey(key)) {
          if (Date.now() - lastBoardMsg > 8000) { sent.clear(); outputs(lastVars); }
          lastBoardMsg = Date.now();
        }
        gotInput(key, payload);
      },
    });
  }

  async function disconnect() {
    if (usb) {
      const link = usb;
      for (const x of io()) if (hwIsOutput(x) && hwKey(x)) await link.write(`${usbAddr(hwKey(x))}=0`); // sicher aus
      if (firmware) await link.write('@off');
      usb = null;
      await link.close();
    }
    if (conn) {
      for (const x of io()) if (hwIsOutput(x) && hwKey(x)) conn.publish(hwTopic(base, hwKey(x)), '0'); // sicher aus
      conn.close();
      conn = null;
    }
    inputs.clear();
    sent.clear();
    state = 'offline';
    stateText = '';
    paint();
    onInput();
  }

  let lastVars = null;
  let lastLcd = null;
  /**
   * Ausgänge senden, wenn sie sich ändern (vars = null: Steuerung steht, alles aus).
   * lcd: Zeilen für das LC-Display am Board (plantLcd) – als LCD0=Text über USB bzw. Thema <Bereich>/sps/LCD0.
   */
  function outputs(vars, lcd = lastLcd) {
    lastVars = vars;
    lastLcd = vars ? lcd : null;
    if (!online() || (usb && !usbReady)) return;
    const lines = lastLcd || (lcdUsed ? ['', ''] : []); // Steuerung steht: Display leeren
    if (lastLcd) lcdUsed = true;
    lines.forEach((t0, k) => {
      const t = String(t0 ?? '').replace(/[\r\n]+/g, ' ').trimEnd();
      const key = `LCD${k}`;
      if (sent.get(key) === t) return;
      sent.set(key, t);
      if (usb) void usb.write(`${key}=${t}`);
      else conn.publish(hwTopic(base, key), t);
    });
    for (const x of io()) {
      if (!hwIsOutput(x) || !hwKey(x)) continue;
      const raw = vars ? vars[String(x.name ?? '').trim()] : 0;
      const v = typeof raw === 'number' ? raw : raw ? 1 : 0;
      const key = hwKey(x);
      if (sent.get(key) === v) continue;
      sent.set(key, v);
      if (usb) void usb.write(`${usbAddr(key)}=${v}`); // Name wie im ESP32 (A0.0 ↔ Q0.0)
      else conn.publish(hwTopic(base, key), String(v));
    }
  }

  /** Wert eines Eingangs von der Hardware – oder undefined (dann gilt Taster bzw. Anlage). */
  const value = (x) => (online() ? inputs.get(hwKey(x)) : undefined);

  // ---------- Firmware aufspielen ----------
  async function flash() {
    if (busy) return;
    let port = usbPort;
    if (usb) { await disconnect(); }
    try {
      if (!port) port = await pickPort();
    } catch (err) { if (err?.name !== 'NotFoundError') say(String(err?.message || err)); return; }
    usbPort = port;
    let pct = 0;
    let step = '';
    const show = () => { busy = `${step}${pct ? ` ${Math.round(pct * 100)} %` : ''}`; paint(); };
    try {
      const res = await flashFirmware(port, { onStep: (t) => { step = t; show(); }, onProgress: (p) => { pct = p; show(); } });
      busy = '';
      say(`✅ Firmware LM-ESP32 ${res.version} aufgespielt – jetzt „USB verbinden“`);
      stateText = 'Firmware aufgespielt.';
      paint();
      await new Promise((r) => setTimeout(r, 1200)); // Neustart des ESP32
      await connectUsb(false);
    } catch (err) {
      busy = '';
      state = 'error';
      stateText = String(err?.message || err);
      paint();
    }
  }

  // ---------- Fenster ----------
  function pinsEditor() {
    const wrap = h('div', { class: 'hw-pins' });
    if (!usb) {
      wrap.append(h('span', { class: 'lab-hint', text: 'Pins einstellen: erst „USB verbinden“.' }));
      return wrap;
    }
    if (!firmware) {
      wrap.append(h('span', { class: 'lab-hint', text: 'Auf dem ESP32 läuft nicht die Firmware LM-ESP32 (eigener Sketch?) – Ein- und Ausgänge gehen trotzdem; Pins einstellen nur mit der Firmware.' }));
      return wrap;
    }
    if (!board) {
      wrap.append(h('span', { class: 'lab-hint', text: 'Belegung wird gelesen …' }));
      return wrap;
    }
    draft ||= board.map((r) => ({ ...r }));
    const model = firmware?.model || '';
    const errs = boardErrors(draft, model);
    const changed = formatBoard(draft) !== formatBoard(board);
    const used = new Set(draft.map((r) => hwCanon(r.addr)));
    const missing = io().map(hwKey).filter((k, i) => (/^[IQEA]\d+\.[0-7]$/.test(k) || (isWordAddr(k) && k !== 'IW64' && k !== 'EW64')) && (hwIsInput(io()[i]) || hwIsOutput(io()[i])) && !used.has(hwCanon(k)));
    const rerender = () => paint();
    const rows = draft.map((r, i) => h('tr', {},
      h('td', {}, h('input', { class: 'lab-input', value: r.addr, size: 5, oninput: (e) => { r.addr = e.target.value.trim().toUpperCase(); r.input = /^[IE]/.test(r.addr); }, onchange: rerender })),
      h('td', {}, h('input', { class: 'lab-input', type: 'number', min: 2, max: 39, value: r.pin, style: 'width:4em', onchange: (e) => { r.pin = Number(e.target.value); rerender(); } })),
      h('td', { text: { i: 'Eingang', o: 'Ausgang', a: 'Analog ein', p: 'PWM aus' }[boardDir(r)] }),
      h('td', {}, h('label', { title: r.input ? 'Gedrückt = LOW (Taster gegen GND, Pull-up)' : 'Leuchtet bei LOW (LED gegen 3,3 V)' },
        h('input', { type: 'checkbox', checked: !!r.invert, onchange: (e) => { r.invert = e.target.checked; rerender(); } }), ' LOW = 1')),
      h('td', {}, h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Zeile löschen', onclick: () => { draft.splice(i, 1); rerender(); } }, '✕'))));
    const free = (input) => [4, 13, 14, 27, 26, 25, 33, 32, 34, 35, 36, 39, 9, 10, 16, 17, 18, 19, 21, 22, 23, 5, 15, 2].find((p) => boardPinOk(p, input, model) && !draft.some((r) => r.pin === p));
    wrap.append(
      h('div', { class: 'lab-label', text: `Pins des ${model || 'ESP32'} (Firmware ${firmware.version}${firmware.version < FIRMWARE_VERSION ? ' – bitte neu aufspielen' : ''})` }),
      h('table', { class: 'hw-pin-table' }, h('tr', {}, h('th', { text: 'Adresse' }), h('th', { text: 'GPIO' }), h('th', { text: 'Art' }), h('th', { text: 'invertiert' }), h('th', {})), ...rows),
      missing.length ? h('div', { class: 'lab-hint hw-warn', text: `Nicht auf dem Board: ${missing.join(', ')}` }) : null,
      errs.length ? h('div', { class: 'lab-hint hw-warn', text: errs.join(' ') }) : null,
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', disabled: draft.length >= BOARD_MAX, title: 'Zeile dazu (nächster freier Pin)', onclick: () => { draft.push({ addr: 'Q0.0', pin: free(false) ?? 2, input: false, invert: false }); rerender(); } }, '+ Zeile'),
        missing.length ? h('button', { type: 'button', class: 'lab-btn', title: 'Fehlende Adressen der Zuordnungstabelle mit freien Pins ergänzen', onclick: () => {
          for (const k of missing) {
            const input = /^[IE]/.test(k);
            const pin = isWordAddr(k) && input ? ADC_PINS.find((p) => !draft.some((r) => r.pin === p)) : free(input);
            if (pin === undefined || draft.length >= BOARD_MAX) break;
            draft.push({ addr: k, pin, input, invert: !isWordAddr(k) && (input || draft.some((r) => !r.input && r.invert)) });
          }
          rerender();
        } }, '+ aus Zuordnungstabelle') : null,
        h('button', { type: 'button', class: 'lab-btn', title: `Vorgabe ${model || 'ESP32'}: ${(() => { const d = defaultBoard({ model }); const dig = d.filter((r) => !isWordAddr(r.addr)); return `I0.0–I0.7 an GPIO ${dig.filter((r) => r.input).map((r) => r.pin).join(', ')}; Q0.0–Q0.7 an ${dig.filter((r) => !r.input).map((r) => r.pin).join(', ')}; Poti IW4 an 34, PWM QW4 an 2`; })()}`, onclick: () => { draft = defaultBoard({ lowActive: draft.some((r) => !r.input && r.invert), model }); rerender(); } }, 'Vorgabe'),
        h('button', { type: 'button', class: 'lab-btn', title: 'Alle Ausgänge leuchten bei LOW (LED gegen 3,3 V, z. B. Carrier Board von AS-Elektronik) – bzw. wieder bei HIGH', onclick: () => {
          const low = !draft.filter((r) => !r.input).every((r) => r.invert);
          for (const r of draft) if (!r.input && !isWordAddr(r.addr)) r.invert = low;
          rerender();
        } }, 'Ausgänge LOW/HIGH')),
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn lab-btn-primary', disabled: !changed || errs.length > 0, onclick: async () => {
          const ans = await command(`@cfg ${formatBoard(draft)}`);
          if (ans === '@ok') { board = draft.map((r) => ({ ...r })); draft = null; say('✅ Belegung im ESP32 gespeichert'); sent.clear(); outputs(lastVars); void usb?.write('?'); }
          else say(ans?.startsWith('@err') ? `ESP32: ${ans.slice(5)}` : 'Keine Antwort vom ESP32');
          rerender();
        } }, '💾 Im ESP32 speichern'),
        changed ? h('button', { type: 'button', class: 'lab-btn', onclick: () => { draft = null; rerender(); } }, 'Verwerfen') : null));
    return wrap;
  }

  async function devicesPanel(box) {
    box.replaceChildren(h('span', { class: 'lab-hint', text: 'Gerätezugänge werden geladen …' }));
    let list = [];
    try { list = await host.listDevices(); } catch (err) { box.replaceChildren(h('span', { class: 'lab-hint', text: `Gerätezugänge: ${err.message}` })); return; }
    const when = (d) => (d ? new Date(d).toLocaleDateString('de-DE') : '–');
    box.replaceChildren(
      h('div', { class: 'lab-label', text: 'Gerätezugänge (Node-RED, ESP32 im WLAN)' }),
      ...(list.length ? list.map((d) => h('div', { class: 'lab-row' },
        h('span', { text: `${d.name} · bis ${when(d.expiresAt)} · zuletzt ${d.lastSeenAt ? when(d.lastSeenAt) : 'nie'}` }),
        h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Zugang löschen – das Gerät (Node-RED bzw. ESP32) kommt damit nicht mehr hinein', onclick: async () => {
          if (!confirm(`Gerätezugang „${d.name}“ löschen?`)) return;
          try { await host.removeDevice(d.id); } catch (err) { say(err.message); }
          void devicesPanel(box);
        } }, '✕'))) : [h('span', { class: 'lab-hint', text: 'Noch keiner.' })]));
  }

  // Zustand der aufgeklappten Abschnitte (das Fenster wird bei Änderungen neu gezeichnet)
  const opened = { esp: !mqttOk, sketch: false, nodered: false, wlan: false };
  const section = (key, title, ...body) => {
    const d = h('details', { open: opened[key] }, h('summary', { text: title }), ...body.filter(Boolean));
    d.addEventListener('toggle', () => { opened[key] = d.open; });
    return d;
  };
  let noderedBox = null;

  function renderPanel() {
    const status = busy || { online: usb ? `Verbunden über USB${firmware ? ` – Firmware LM-ESP32 ${firmware.version}${firmware.model ? ` (${firmware.model})` : ''}${firmware.version >= 7 ? ` · LC-Display ${firmware.lcd ? `an ${firmware.lcd}` : 'nicht gefunden'}` : ' · LC-Display erst ab Firmware 7'}${firmware.temp ? ` · Temperatur (LM75) als %IW64` : ''}` : ' – keine Antwort der Firmware (eigener Sketch? sonst EN/RST-Taste am ESP32 drücken)'}` : `Verbunden über MQTT – Bereich ${base}/sps`, connecting: 'Verbinde …', error: `⚠️ ${stateText}`, offline: stateText || 'Nicht verbunden' }[state] || '';
    const linked = online() || state === 'connecting';
    const low = h('input', { type: 'checkbox' });
    try { low.checked = localStorage.getItem('lm-hw-low') === '1'; } catch (_) { /* ohne */ }
    low.addEventListener('change', () => { try { localStorage.setItem('lm-hw-low', low.checked ? '1' : '0'); } catch (_) { /* ohne */ } });

    const children = [
      h('span', { class: `lab-hint${state === 'error' ? ' hw-warn' : ''}`, text: status }),
      h('div', { class: 'lab-row' },
        linked
          ? h('button', { type: 'button', class: 'lab-btn lab-btn-primary', disabled: !!busy, onclick: () => void disconnect() }, 'Trennen')
          : [
            usbOk ? h('button', { type: 'button', class: 'lab-btn lab-btn-primary', disabled: !!busy, title: 'ESP32 per USB an diesem PC (Chrome/Edge)', onclick: () => void connectUsb(true) }, '🔌 USB verbinden') : null,
            mqttOk ? h('button', { type: 'button', class: usbOk ? 'lab-btn' : 'lab-btn lab-btn-primary', disabled: !!busy, title: 'Über den MQTT-Broker von LearningModules (Node-RED, Raspberry Pi …)', onclick: () => { connectMqttLink(); paint(); } }, '📡 MQTT verbinden') : null,
          ]),
      h('span', { class: 'lab-hint', text: 'Eingänge von der Hardware ersetzen die Taster; Ausgänge gehen hinaus.' }),
      usbOk ? section('esp', 'ESP32 einrichten (USB)',
        h('p', { class: 'lab-hint', text: '1. ESP32 per USB anschließen, „Firmware aufspielen“ (einmal, etwa 30 s). 2. „USB verbinden“. 3. Pins prüfen und speichern – sie bleiben im ESP32, auch für andere Arbeitsblätter.' }),
        h('p', { class: 'lab-hint', text: 'ESP32 nicht in der Auswahl? Datenkabel statt Ladekabel nehmen; Windows: Treiber CP210x bzw. CH340 installieren; Linux: Chromium als Snap braucht „sudo snap connect chromium:raw-usb“ (oder Google Chrome nehmen).' }),
        h('div', { class: 'lab-row' },
          h('button', { type: 'button', class: 'lab-btn', disabled: !!busy || !!conn, title: 'Firmware LM-ESP32 auf den ESP32 schreiben (klassischer ESP32, z. B. DevKit). Die Pin-Belegung bleibt erhalten.', onclick: () => void flash() }, '⚡ Firmware aufspielen'),
          h('span', { class: 'lab-hint', text: `Version ${FIRMWARE_VERSION}` })),
        pinsEditor()) : null,
      usbOk ? section('wlan', 'ESP32 über WLAN (ohne Kabel)', wlanPanel()) : null,
      usbOk ? section('log', 'Mitschrift USB',
        h('p', { class: 'lab-hint', text: '→ an den ESP32, ← vom ESP32 (Eingänge nur bei Änderung).' }),
        logEl = h('pre', { class: 'hw-log', text: traffic.join('\n') || '(noch nichts)' })) : null,
      section('sketch', 'Alternativ: Sketch für die Arduino-IDE',
        h('p', { class: 'lab-hint', text: 'Nicht nötig, wenn die Firmware oben aufgespielt ist. Für alle, die lieber selbst aufspielen: dieselbe Firmware als Arduino-Sketch (Board „ESP32 Dev Module“), Pins nach dieser Zuordnungstabelle vorbelegt.' }),
        h('div', { class: 'lab-row' },
          h('button', { type: 'button', class: 'lab-btn', onclick: async () => say((await copyText(esp32Sketch(io(), { lowActive: low.checked }))) ? '📋 ESP32-Sketch kopiert' : 'Kopieren ging nicht') }, '📋 ESP32-Sketch kopieren'),
          h('label', { class: 'lab-hint', title: 'Ausgänge low-aktiv: LED gegen 3,3 V (z. B. ESP32 Carrier Board von AS-Elektronik)' }, low, ' LEDs leuchten bei LOW'))),
      mqttOk ? section('nodered', 'Node-RED (MQTT)', noderedPanel()) : null,
    ];
    popBody.replaceChildren(...children.flat().filter(Boolean));
  }

  // ---------- WLAN (Firmware 5): MQTT über wss://…/mqtt, Port 443 mit TLS ----------
  const NET_TEXT = {
    wlan: { aus: 'kein WLAN gespeichert', suche: 'sucht bzw. verbindet …', verbunden: 'verbunden', nicht_gefunden: 'kein gespeichertes WLAN in der Nähe (Name? nur 2,4 GHz)', passwort: 'Passwort falsch', verschluesselung: 'Verschlüsselung passt nicht (nur WPA3? am Router WPA2/WPA3 einstellen)', abgelehnt: 'abgelehnt (Passwort?)' },
    mqtt: { aus: 'nicht eingerichtet', wartet: 'wartet auf das WLAN', server: 'Server nicht erreichbar (Adresse? Internet im WLAN?)', verbinde: 'verbindet …', verbunden: 'verbunden', abgelehnt: 'Zugang abgelehnt (gelöscht oder abgelaufen? „🔑 Neuer Zugang“)', tls: 'verschlüsselte Verbindung scheitert (Uhrzeit/Zertifikat, Proxy im Schulnetz?)' },
  };
  const AP_KIND = ['offen', '', 'nur WPA3 – geht evtl. nicht', 'Enterprise – geht nicht'];
  function paintNet() {
    if (!netEl || !net) return;
    netEl.replaceChildren(
      h('div', { text: `WLAN: ${NET_TEXT.wlan[net.wlan] || net.wlan}${net.ssid ? ` – „${net.ssid}“` : ''}${net.wlan === 'verbunden' && net.ip !== '-' ? ` (IP ${net.ip})` : ''}` }),
      h('div', { text: `LearningModules: ${NET_TEXT.mqtt[net.mqtt] || net.mqtt}${net.host ? ` – ${net.host}` : ''}` }));
  }
  /** Befehl, dessen Antwort aus Zeilen (@known/@ap) und @ok besteht. */
  async function listCommand(text, ms) {
    collect = [];
    const ans = await command(text, ms);
    const lines = collect;
    collect = null;
    return ans === '@ok' ? lines : null;
  }
  async function loadKnown() {
    const lines = await listCommand('@wifis', 3000);
    if (lines) { known = lines.map((l) => l.slice(7)); paint(); }
  }
  function wlanPanel() {
    const box = h('div', { class: 'hw-wlan' });
    netEl = null;
    box.append(h('p', { class: 'lab-hint', text: 'Der ESP32 verbindet sich selbst über das WLAN mit LearningModules – verschlüsselt über Port 443 wie eine Webseite. Danach kann das USB-Kabel ab (Strom z. B. von einer Powerbank), und das SPS-Labor verbindet sich mit „📡 MQTT verbinden“ – auch am iPad. Bis zu 5 WLANs (z. B. Schule und Handy-Hotspot): das Board nimmt das stärkste, das gerade da ist. Geht nicht in WLANs mit Anmeldeseite oder mit Benutzername (WPA2-Enterprise); nur 2,4 GHz.' }));
    if (!mqttOk) { box.append(h('p', { class: 'lab-hint hw-warn', text: 'Dafür braucht es die Anmeldung in LearningModules (MQTT-Broker).' })); return box; }
    if (!usb) { box.append(h('p', { class: 'lab-hint', text: 'Zum Einrichten erst „USB verbinden“.' })); return box; }
    if (!firmware || firmware.version < 6) { box.append(h('p', { class: 'lab-hint hw-warn', text: 'Braucht die Firmware LM-ESP32 ab Version 6 – oben „⚡ Firmware aufspielen“ (Pins und WLAN bleiben).' })); return box; }
    if (/^wss?:\/\/(localhost|127\.|\[::1\])/i.test(location.origin.replace(/^http/, 'ws'))) {
      box.append(h('p', { class: 'lab-hint hw-warn', text: 'Diese Seite läuft auf localhost – diese Adresse erreicht der ESP32 nicht. Zum Einrichten des Zugangs LearningModules über die Server-Adresse öffnen.' }));
    }
    netEl = h('div', { class: 'hw-net' });
    paintNet();
    box.append(netEl);
    if (known === null) void loadKnown();
    const name = h('input', { type: 'text', class: 'lab-input', value: wifiName, size: 18, placeholder: 'WLAN-Name', autocomplete: 'off', spellcheck: false, oninput: (e) => { wifiName = e.target.value; } });
    const pass = h('input', { type: 'password', class: 'lab-input', value: wifiPass, size: 18, placeholder: 'WLAN-Passwort', autocomplete: 'new-password', oninput: (e) => { wifiPass = e.target.value; } });
    for (const f of [name, pass]) f.addEventListener('keydown', (e) => e.stopPropagation());
    const bad = (v) => /[\t\r\n]/.test(v);
    const ensureAccess = async (fresh) => {
      if (!fresh && net && net.mqtt !== 'aus' && net.mqtt !== 'abgelehnt') return true;
      let dev;
      try { dev = await host.createDevice(`ESP32 ${firmware.model || ''} ${new Date().toLocaleDateString('de-DE')}`.replace(/\s+/g, ' ')); } catch (err) { say(`Zugang: ${err.message}`); return false; }
      const ans = await command(`@mqtt ${dev.url}\t${dev.topicBase}\t${dev.token}`, 4000);
      if (ans !== '@ok') { say(ans?.startsWith('@err') ? `ESP32: ${ans.slice(5)}` : 'Keine Antwort vom ESP32'); return false; }
      return true;
    };
    const addWifi = async () => {
      const ssid = wifiName.trim();
      if (!ssid) { say('WLAN-Name fehlt.'); return; }
      if (bad(ssid) || bad(wifiPass)) { say('WLAN-Name und Passwort ohne Tabulator und Zeilenumbruch.'); return; }
      if (wifiName !== ssid && !confirm(`Der WLAN-Name hat Leerzeichen am Anfang oder Ende – als „${ssid}“ speichern?`)) return;
      const ans = await command(`@wifi ${ssid}\t${wifiPass}`, 4000);
      if (ans !== '@ok') { say(ans?.startsWith('@err') ? `ESP32: ${ans.slice(5)}` : 'Keine Antwort vom ESP32'); return; }
      if (!(await ensureAccess(false))) return;
      wifiName = '';
      wifiPass = '';
      say(`📶 „${ssid}“ im ESP32 gespeichert – er verbindet sich jetzt (Stand siehe oben).`);
      await loadKnown();
      void usb?.write('@net');
    };
    const scan = async (btnEl) => {
      btnEl.disabled = true;
      btnEl.textContent = '🔍 Suche …';
      const lines = await listCommand('@scan', 12000);
      if (!lines) { say('Keine Antwort vom ESP32'); paint(); return; }
      const seen = new Map();
      for (const l of lines) {
        const m = /^@ap (-?\d+) (\d) (.+)$/.exec(l);
        if (m && !(seen.get(m[3])?.rssi >= Number(m[1]))) seen.set(m[3], { name: m[3], rssi: Number(m[1]), kind: Number(m[2]) });
      }
      aps = [...seen.values()].sort((a, b) => b.rssi - a.rssi);
      paint();
    };
    const bars = (rssi) => (rssi > -55 ? '▂▄▆█' : rssi > -67 ? '▂▄▆' : rssi > -78 ? '▂▄' : '▂');
    const scanBtn = h('button', { type: 'button', class: 'lab-btn', title: 'WLANs in der Nähe zeigen (2,4 GHz) – anklicken übernimmt den Namen', onclick: (e) => void scan(e.currentTarget) }, '🔍 WLANs suchen');
    box.append(
      known?.length ? h('div', { class: 'hw-known' },
        h('div', { class: 'lab-label', text: 'Im ESP32 gespeichert' }),
        ...known.map((k) => h('div', { class: 'lab-row' },
          h('span', { text: `${net?.wlan === 'verbunden' && net.ssid === k ? '● ' : ''}${k}` }),
          h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Dieses WLAN im ESP32 vergessen', onclick: async () => {
            const ans = await command(`@wifidel ${k}`, 4000);
            if (ans !== '@ok') say(ans?.startsWith('@err') ? `ESP32: ${ans.slice(5)}` : 'Keine Antwort vom ESP32');
            await loadKnown();
          } }, '✕')))) : null,
      aps ? h('div', { class: 'hw-aps' },
        h('div', { class: 'lab-label', text: aps.length ? 'In der Nähe (anklicken übernimmt den Namen)' : 'Kein WLAN gefunden (nur 2,4 GHz)' }),
        ...aps.map((a) => h('button', { type: 'button', class: 'lab-mini hw-ap', disabled: a.kind === 3, title: AP_KIND[a.kind] || 'mit Passwort', onclick: () => { wifiName = a.name; wifiPass = ''; aps = null; paint(); setTimeout(() => popBody?.querySelector('.hw-wlan input[type=password]')?.focus(), 0); } },
          `${bars(a.rssi)} ${a.name}${a.kind === 0 ? ' (offen)' : ''}${a.kind >= 2 ? ` (${AP_KIND[a.kind]})` : ''}`))) : null,
      h('div', { class: 'lab-row' }, name, pass),
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn lab-btn-primary', disabled: (known?.length || 0) >= 5 && !known.includes(wifiName.trim()), title: 'WLAN im ESP32 speichern (dazu, bis 5) und gleich damit verbinden; fehlt noch ein Zugang zu LearningModules, wird er erzeugt (mit deinen Rechten, unter „Gerätezugänge“ löschbar)', onclick: () => void addWifi() }, '📶 WLAN speichern'),
        scanBtn),
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', title: 'Neuen Gerätezugang erzeugen und im ESP32 speichern (z. B. wenn der alte gelöscht wurde oder das Board an eine andere Person geht)', onclick: async () => { if (await ensureAccess(true)) { say('🔑 Neuer Zugang im ESP32'); void usb?.write('@net'); } } }, '🔑 Neuer Zugang'),
        net && (net.wlan !== 'aus' || net.mqtt !== 'aus') ? h('button', { type: 'button', class: 'lab-btn', title: 'Alle WLANs und den Zugang im ESP32 löschen – dann nur noch USB', onclick: async () => {
          if (!confirm('Alle WLANs und den Zugang im ESP32 löschen?')) return;
          const ans = await command('@netoff', 5000);
          say(ans === '@ok' ? 'WLAN und Zugang im ESP32 gelöscht' : 'Keine Antwort vom ESP32');
          await loadKnown();
          void usb?.write('@net');
        } }, 'Alles löschen') : null),
      h('p', { class: 'lab-hint', text: 'Der Zugang gehört dem, der ihn hier erzeugt: Das Board erscheint dann in dessen SPS-Labor unter „📡 MQTT verbinden“. Am USB können Kabel und WLAN gleichzeitig laufen.' }));
    return box;
  }

  function noderedPanel() {
    if (noderedBox) return noderedBox;
    const devBox = h('div', { class: 'hw-devices' });
    const portGuess = /win/i.test(navigator.platform || '') ? 'COM3' : /mac/i.test(navigator.platform || '') ? '/dev/cu.usbserial-0001' : '/dev/ttyUSB0';
    const port = h('input', { type: 'text', class: 'lab-input', value: portGuess, size: 14, title: 'USB-Anschluss des ESP32 am PC (Windows: Geräte-Manager → COM-Ports)' });
    const flowRow = h('div', { class: 'lab-row' });
    const paintFlow = () => flowRow.replaceChildren(lastFlow
      ? h('button', { type: 'button', class: 'lab-btn', title: 'In Node-RED: Menü → Importieren → einfügen. Braucht die Palette „node-red-node-serialport“.', onclick: async () => {
        say((await copyText(JSON.stringify(nodeRedFlow(lastFlow, { port: port.value.trim() || portGuess }), null, 2))) ? '📋 Node-RED-Flow kopiert – in Node-RED importieren' : 'Kopieren ging nicht');
      } }, '📋 Node-RED-Flow kopieren')
      : h('button', { type: 'button', class: 'lab-btn', title: 'Neuer Zugang nur für Node-RED – mit deinen Rechten, jederzeit löschbar', onclick: async () => {
        try {
          lastFlow = await host.createDevice(`Node-RED ${new Date().toLocaleDateString('de-DE')}`);
          paintFlow();
          void devicesPanel(devBox);
          say('🔑 Zugang erzeugt – jetzt den Flow kopieren (das Token steckt darin und wird nur jetzt angezeigt)');
        } catch (err) { say(err.message); }
      } }, '🔑 Zugang für Node-RED erzeugen'));
    paintFlow();
    void devicesPanel(devBox);
    noderedBox = h('div', {},
      h('p', { class: 'lab-hint', text: 'Für Geräte, die nicht am eigenen PC hängen: ESP32 mit der Firmware bzw. dem Sketch, Node-RED leitet zwischen USB und dem Broker weiter. 1. Zugang erzeugen, Flow kopieren, in Node-RED importieren, Port prüfen, „Deploy“. 2. Hier „MQTT verbinden“ und ▶ Start.' }),
      h('div', { class: 'lab-row' }, h('span', { class: 'lab-hint', text: 'USB-Port:' }), port),
      flowRow,
      devBox);
    return noderedBox;
  }

  function panel(e) {
    popBody = h('div', { class: 'hw-panel' });
    noderedBox = null;
    renderPanel();
    openPop(e, 'Hardware', popBody);
  }

  return {
    available: usable,
    button() {
      if (!usable) return null;
      btn = h('button', { type: 'button', class: 'lab-btn', title: 'Mit echter Hardware verbinden: ESP32 per USB oder über den MQTT-Broker von LearningModules', onclick: (e) => panel(e) }, label());
      paint();
      return btn;
    },
    value,
    outputs,
    destroy() { void disconnect(); },
  };
}

/**
 * Gemeinsame Hardware-Anbindung für SPS-Labor und SPS-Labor Pro – beide haben dieselbe Zuordnungstabelle
 * (io mit Adressen) und dieselbe Anlage. getSt(): Stand des Labors (st.io, st.plant).
 * Liefert { button(), input(x, sim, analog), cycle(vars, world), stop(), value(x), destroy() }:
 *  • input: Wert eines Eingangs – betätigt hat die Hardware Vorrang, in Ruhe gilt `sim` (Taster am Bildschirm, Anlage);
 *  • cycle: nach jedem Zyklus Ausgänge und LC-Display (erstes 📟 LCD der Anlage) senden;
 *  • stop: Steuerung steht – alles aus, Display leer.
 */
export function mountLabHardware({ getSt, say, openPop, onInput, exam = false }) {
  const io = () => getSt()?.io || [];
  const hw = mountHardware({ io, say, openPop, onInput, exam });
  return {
    button: () => hw.button(),
    value: (x) => hw.value(x),
    input(x, sim, analog = false) {
      const v = hw.value(x);
      if (v === undefined) return sim;
      if (analog || /^[IE][WD]\d/.test(hwKey(x))) return v; // Analogwert (z. B. %IW64 = Temperatur vom LM75)
      // Elektrischer Zustand wie vom ESP32 gemeldet: weicht er von der Ruhelage ab (Schließer 0, Öffner 1), gilt er.
      const sig = v ? 1 : 0;
      return sig !== (x.contact === 'NC' ? 1 : 0) ? sig : sim;
    },
    cycle(vars, world) {
      const st = getSt();
      hw.outputs(vars, st?.plant ? plantLcd(st.plant, world, vars) : null);
    },
    stop: () => hw.outputs(null),
    /** Eingänge, deren Wert gerade von der Hardware kommt: Map Name → Wert (Poti, Temperatur … zeigen ihn auch im Stopp). */
    names: () => new Map(io().filter((x) => x.kind === 'in' && x.name && hw.value(x) !== undefined).map((x) => [String(x.name).trim(), hw.value(x)])),
    destroy: () => hw.destroy(),
  };
}
