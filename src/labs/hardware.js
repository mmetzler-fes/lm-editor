// SPS-Labor ↔ echte Hardware über den MQTT-Broker von LearningModules (docs/mqtt.md im Server).
// Eingänge kommen als `<bereich>/sps/I0.0 = 1`, Ausgänge gehen als `<bereich>/sps/Q0.0 = 1` hinaus.
// Der Gastgeber stellt globalThis.lmMqtt bereit (Anmeldung, Gerätezugänge); ohne ihn gibt es keinen Knopf.

import { h } from './labs.js';
import { connectMqtt } from './mqtt-client.js';
import { hwKey, hwIsInput, hwIsOutput, hwTopic, hwValue, esp32Sketch, nodeRedFlow } from './hardware-files.js';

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

/**
 * `io()`: Zeilen der Zuordnungstabelle; `onInput()`: ein Eingang hat sich geändert (neu rechnen/zeichnen).
 * Liefert { button(), value(x), outputs(vars|null), destroy() }.
 */
export function mountHardware({ io, say = () => {}, openPop, onInput = () => {}, exam = false }) {
  const host = globalThis.lmMqtt;
  const usable = !exam && !!host && (typeof host.available !== 'function' || host.available());
  let conn = null;
  let base = '';
  let state = 'offline';
  let stateText = '';
  const inputs = new Map();
  const sent = new Map();
  let btn = null;
  let statusEl = null;
  let connBtn = null;
  let lastFlow = null; // zuletzt erzeugter Gerätezugang (Token nur in dieser Sitzung sichtbar)

  const label = () => ({ online: '🔌 Hardware ●', connecting: '🔌 Hardware …', error: '🔌 Hardware ⚠' }[state] || '🔌 Hardware');
  function paint() {
    if (btn) { btn.textContent = label(); btn.classList.toggle('lab-on', state === 'online'); }
    if (connBtn) connBtn.textContent = conn ? 'Trennen' : 'Verbinden';
    if (statusEl) statusEl.textContent = { online: `Verbunden – Bereich ${base}/sps`, connecting: 'Verbinde …', error: `Fehler: ${stateText}`, offline: stateText || 'Nicht verbunden' }[state] || '';
  }

  function connect() {
    if (conn) return;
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
        const x = io().find((r) => hwIsInput(r) && hwKey(r) === key);
        if (!x) return;
        const v = hwValue(payload);
        if (v === null || inputs.get(key) === v) return;
        inputs.set(key, v);
        onInput(x, v);
      },
    });
  }
  function disconnect() {
    if (!conn) return;
    for (const x of io()) if (hwIsOutput(x) && hwKey(x)) conn.publish(hwTopic(base, hwKey(x)), '0'); // sicher aus
    conn.close();
    conn = null;
    inputs.clear();
    sent.clear();
    state = 'offline';
    stateText = '';
    paint();
    onInput();
  }

  let lastVars = null;
  /** Ausgänge senden, wenn sie sich ändern (vars = null: Steuerung steht, alles aus). */
  function outputs(vars) {
    lastVars = vars;
    if (!conn?.online) return;
    for (const x of io()) {
      if (!hwIsOutput(x) || !hwKey(x)) continue;
      const raw = vars ? vars[String(x.name ?? '').trim()] : 0;
      const v = typeof raw === 'number' ? raw : raw ? 1 : 0;
      const key = hwKey(x);
      if (sent.get(key) === v) continue;
      sent.set(key, v);
      conn.publish(hwTopic(base, key), String(v));
    }
  }

  /** Wert eines Eingangs von der Hardware – oder undefined (dann gilt Taster bzw. Anlage). */
  const value = (x) => (conn?.online ? inputs.get(hwKey(x)) : undefined);

  async function devicesPanel(box) {
    box.replaceChildren(h('span', { class: 'lab-hint', text: 'Gerätezugänge werden geladen …' }));
    let list = [];
    try { list = await host.listDevices(); } catch (err) { box.replaceChildren(h('span', { class: 'lab-hint', text: `Gerätezugänge: ${err.message}` })); return; }
    const when = (d) => (d ? new Date(d).toLocaleDateString('de-DE') : '–');
    box.replaceChildren(
      h('div', { class: 'lab-label', text: 'Gerätezugänge (Node-RED)' }),
      ...(list.length ? list.map((d) => h('div', { class: 'lab-row' },
        h('span', { text: `${d.name} · bis ${when(d.expiresAt)} · zuletzt ${d.lastSeenAt ? when(d.lastSeenAt) : 'nie'}` }),
        h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Zugang löschen – Node-RED kommt damit nicht mehr hinein', onclick: async () => {
          if (!confirm(`Gerätezugang „${d.name}“ löschen?`)) return;
          try { await host.removeDevice(d.id); } catch (err) { say(err.message); }
          void devicesPanel(box);
        } }, '✕'))) : [h('span', { class: 'lab-hint', text: 'Noch keiner.' })]));
  }

  function panel(e) {
    statusEl = h('span', { class: 'lab-hint' });
    const devBox = h('div', { class: 'hw-devices' });
    const portGuess = /win/i.test(navigator.platform || '') ? 'COM3' : /mac/i.test(navigator.platform || '') ? '/dev/cu.usbserial-0001' : '/dev/ttyUSB0';
    const port = h('input', { type: 'text', class: 'lab-input', value: portGuess, size: 14, title: 'USB-Anschluss des ESP32 am PC (Windows: Geräte-Manager → COM-Ports)' });
    const flowRow = h('div', { class: 'lab-row' });
    const low = h('input', { type: 'checkbox' });
    try { low.checked = localStorage.getItem('lm-hw-low') === '1'; } catch (_) { /* ohne */ }
    low.addEventListener('change', () => { try { localStorage.setItem('lm-hw-low', low.checked ? '1' : '0'); } catch (_) { /* ohne */ } });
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
    openPop(e, 'Hardware (MQTT)',
      statusEl,
      h('div', { class: 'lab-row' },
        connBtn = h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: () => { if (conn) disconnect(); else connect(); paint(); } }, conn ? 'Trennen' : 'Verbinden'),
        h('span', { class: 'lab-hint', text: 'Eingänge von der Hardware ersetzen die Taster; Ausgänge gehen hinaus.' })),
      h('details', {},
        h('summary', { text: 'Node-RED und ESP32 einrichten' }),
        h('p', { class: 'lab-hint', text: '1. ESP32-Sketch kopieren, Pins anpassen, mit der Arduino-IDE aufspielen. 2. Zugang erzeugen und Flow kopieren, in Node-RED importieren, Port prüfen, „Deploy“. 3. Hier „Verbinden“ und ▶ Start.' }),
        h('div', { class: 'lab-row' },
          h('button', { type: 'button', class: 'lab-btn', title: 'Arduino-Sketch nach dieser Zuordnungstabelle', onclick: async () => say((await copyText(esp32Sketch(io(), { lowActive: low.checked }))) ? '📋 ESP32-Sketch kopiert' : 'Kopieren ging nicht') }, '📋 ESP32-Sketch kopieren'),
          h('label', { class: 'lab-hint', title: 'Ausgänge low-aktiv: LED gegen 3,3 V (z. B. ESP32 Carrier Board von AS-Elektronik)' }, low, ' LEDs leuchten bei LOW')),
        h('div', { class: 'lab-row' }, h('span', { class: 'lab-hint', text: 'USB-Port:' }), port),
        flowRow,
        devBox));
    paint();
    void devicesPanel(devBox);
  }

  return {
    available: usable,
    button() {
      if (!usable) return null;
      btn = h('button', { type: 'button', class: 'lab-btn', title: 'Mit echter Hardware verbinden (ESP32 über Node-RED, MQTT-Broker von LearningModules)', onclick: (e) => panel(e) }, label());
      paint();
      return btn;
    },
    value,
    outputs,
    destroy() { disconnect(); },
  };
}
