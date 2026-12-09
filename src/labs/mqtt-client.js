// Kleiner MQTT-3.1.1-Client über WebSocket (nur QoS 0) für die Labore – ohne fremde Bibliothek,
// damit er auch im eigenständigen Editor und offline (.zlm) mitkommt.
// Gegenstelle: der Broker im LM-Server unter /mqtt (LearningModules docs/mqtt.md).

const enc = new TextEncoder();
const dec = new TextDecoder();

function lenBytes(n) {
  const out = [];
  do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; out.push(d); } while (n);
  return out;
}
function strBytes(s) {
  const b = enc.encode(String(s));
  return [b.length >> 8, b.length & 255, ...b];
}
function packet(type, body) {
  const out = new Uint8Array(1 + lenBytes(body.length).length + body.length);
  const head = [type, ...lenBytes(body.length)];
  out.set(head, 0);
  out.set(body, head.length);
  return out;
}

export function encodeConnect({ clientId, username = '', password = '', keepAlive = 30 }) {
  const flags = 0x02 | (username ? 0x80 : 0) | (password ? 0x40 : 0); // saubere Sitzung
  return packet(0x10, [...strBytes('MQTT'), 4, flags, keepAlive >> 8, keepAlive & 255,
    ...strBytes(clientId), ...(username ? strBytes(username) : []), ...(password ? strBytes(password) : [])]);
}
export function encodePublish(topic, payload) {
  const data = payload instanceof Uint8Array ? payload : enc.encode(String(payload));
  return packet(0x30, [...strBytes(topic), ...data]);
}
export function encodeSubscribe(id, topic) {
  return packet(0x82, [id >> 8, id & 255, ...strBytes(topic), 0]);
}
export const PINGREQ = new Uint8Array([0xc0, 0]);
export const DISCONNECT = new Uint8Array([0xe0, 0]);

/**
 * Zerleger für den Datenstrom: Bytes hinein, ganze Pakete heraus
 * ({ type, flags, body }). Ein Paket kann über mehrere WebSocket-Nachrichten verteilt sein.
 */
export function packetReader() {
  let buf = new Uint8Array(0);
  return (chunk) => {
    const next = new Uint8Array(buf.length + chunk.length);
    next.set(buf, 0);
    next.set(chunk, buf.length);
    buf = next;
    const out = [];
    for (;;) {
      let i = 1, n = 0, mul = 1, done = false;
      while (i < buf.length) { const b = buf[i++]; n += (b & 127) * mul; mul *= 128; if (!(b & 128)) { done = true; break; } }
      if (!done || buf.length < i + n) break;
      out.push({ type: buf[0] >> 4, flags: buf[0] & 15, body: buf.subarray(i, i + n) });
      buf = buf.subarray(i + n);
    }
    return out;
  };
}

/** PUBLISH-Paket → { topic, payload (Text) } */
export function decodePublish(p) {
  const n = (p.body[0] << 8) | p.body[1];
  const topic = dec.decode(p.body.subarray(2, 2 + n));
  const qos = (p.flags >> 1) & 3;
  const start = 2 + n + (qos ? 2 : 0);
  return { topic, payload: dec.decode(p.body.subarray(start)) };
}

/** Passt ein Thema auf einen Filter mit + und #? */
export function topicMatches(filter, topic) {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

const CONNACK_TEXT = {
  1: 'Protokollversion abgelehnt', 2: 'Client-ID abgelehnt', 3: 'Broker nicht verfügbar (zu viele Verbindungen?)',
  4: 'Anmeldung abgelehnt', 5: 'nicht berechtigt',
};

/**
 * Verbindung zum Broker. `credentials()` liefert { url, username, token } – bei jedem (Neu-)Verbinden
 * neu, damit ein abgelaufenes Sitzungstoken ersetzt wird. Verbindet sich nach Abbrüchen selbst wieder.
 * onState('connecting' | 'online' | 'offline' | 'error', text?), onMessage(topic, payload).
 */
export function connectMqtt({ credentials, onMessage = () => {}, onState = () => {}, keepAlive = 30, WebSocketImpl = globalThis.WebSocket }) {
  let ws = null;
  let closed = false;
  let online = false;
  let ping = 0;
  let retry = 0;
  let retryTimer = 0;
  let subId = 1;
  const subs = new Set();

  const send = (bytes) => { if (ws && ws.readyState === 1) ws.send(bytes); };

  async function open() {
    if (closed) return;
    onState('connecting');
    let cred;
    try { cred = await credentials(); } catch (err) { onState('error', err?.message || String(err)); return later(); }
    if (closed) return;
    const read = packetReader();
    try { ws = new WebSocketImpl(cred.url, 'mqtt'); } catch (err) { onState('error', err?.message || String(err)); return later(); }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => send(encodeConnect({ clientId: `lm-${Math.random().toString(36).slice(2, 12)}`, username: cred.username || 'lm', password: cred.token, keepAlive }));
    ws.onmessage = (ev) => {
      const data = ev.data instanceof ArrayBuffer ? new Uint8Array(ev.data) : ev.data instanceof Uint8Array ? ev.data : enc.encode(String(ev.data));
      for (const p of read(data)) {
        if (p.type === 2) { // CONNACK
          const code = p.body[1];
          if (code) { onState('error', CONNACK_TEXT[code] || `Fehler ${code}`); closed = closed || code === 4 || code === 5; ws.close(); return; }
          online = true;
          retry = 0;
          for (const f of subs) send(encodeSubscribe(subId++ & 0xffff || 1, f));
          clearInterval(ping);
          ping = setInterval(() => send(PINGREQ), keepAlive * 1000 * 0.8);
          onState('online');
        } else if (p.type === 3) { // PUBLISH
          const m = decodePublish(p);
          onMessage(m.topic, m.payload);
        } else if (p.type === 9 && p.body[2] === 0x80) { // SUBACK abgelehnt
          onState('error', 'Abonnieren abgelehnt');
        }
      }
    };
    ws.onclose = () => {
      clearInterval(ping);
      const was = online;
      online = false;
      ws = null;
      if (!closed) { onState('offline', was ? 'Verbindung unterbrochen' : ''); later(); }
    };
    ws.onerror = () => {};
  }
  function later() {
    if (closed) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, Math.min(30000, 1000 * 2 ** Math.min(retry++, 5)));
  }

  open();
  return {
    get online() { return online; },
    subscribe(filter) { subs.add(filter); if (online) send(encodeSubscribe(subId++ & 0xffff || 1, filter)); },
    publish(topic, payload) { if (online) send(encodePublish(topic, payload)); return online; },
    close() {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(ping);
      if (ws) { try { send(DISCONNECT); ws.close(); } catch (_) { /* schon zu */ } }
      onState('offline');
    },
  };
}
