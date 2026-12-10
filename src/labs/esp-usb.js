// ESP32 direkt über USB aus dem Browser (Web Serial, Chrome/Edge am PC):
// Zeilen lesen/schreiben (Firmware LM-ESP32, hardware-files.js) und die Firmware aufspielen (esptool-js).

export const serialSupported = () => typeof navigator !== 'undefined' && !!navigator.serial && typeof navigator.serial.requestPort === 'function';

// USB-Seriell-Chips auf ESP32-Boards: Silicon Labs CP210x, WCH CH340/CH9102, FTDI, Espressif (USB nativ).
// Eingebaute Schnittstellen (ttyS*/COM1) haben keine USB-Kennung und werden so ausgeblendet.
export const USB_SERIAL_VENDORS = [0x10c4, 0x1a86, 0x0403, 0x303a];
const isUsbSerial = (port) => USB_SERIAL_VENDORS.includes(port.getInfo?.().usbVendorId);

/** Anschluss wählen: schon freigegebener ESP32-Adapter (genau einer) – sonst fragt der Browser (nur USB-Adapter). */
export async function pickPort({ ask = true } = {}) {
  if (!ask) {
    const known = (await navigator.serial.getPorts()).filter(isUsbSerial);
    if (known.length === 1) return known[0];
  }
  return navigator.serial.requestPort({ filters: USB_SERIAL_VENDORS.map((usbVendorId) => ({ usbVendorId })) });
}

/**
 * Zeilenweise Verbindung (115200 Baud). `onLine(text)` je Zeile, `onClose()` wenn das Gerät weg ist
 * (Kabel gezogen) – nicht nach close(). Liefert { port, write(line), close() }.
 */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Sauberer Neustart über die Steuerleitungen (Auto-Reset der Boards: RTS → EN, DTR → IO0): kurz Reset, dann beide
 * frei – so startet die Firmware und nicht der Flash-Modus. Beim Öffnen setzt der Browser DTR und RTS; je nach
 * Reihenfolge hing der ESP32 sonst stumm im Flash-Modus (ESP32-PICO-D4, 2026-12-10).
 */
async function cleanStart(port) {
  try {
    await port.setSignals({ dataTerminalReady: false, requestToSend: true }); // Reset, IO0 hoch
    await wait(120);
    await port.setSignals({ dataTerminalReady: false, requestToSend: false }); // Start der Firmware
  } catch (_) { /* Adapter ohne Steuerleitungen: nichts zu tun */ }
}

export async function openLine(port, { onLine, onClose } = {}) {
  try {
    await port.open({ baudRate: 115200 });
  } catch (err) {
    if (/already open|InvalidState|Failed to open/i.test(`${err?.name} ${err?.message}`)) {
      throw new Error('Der USB-Anschluss ist schon belegt – anderen Tab mit dem SPS-Labor schließen bzw. dort „Trennen“, Seriellen Monitor der Arduino-IDE oder Node-RED beenden, notfalls das Kabel kurz ziehen.');
    }
    throw err;
  }
  await cleanStart(port);
  const enc = new TextEncoder();
  const writer = port.writable.getWriter();
  let reader = null;
  let closed = false;
  const loop = (async () => {
    const dec = new TextDecoder();
    let buf = '';
    while (port.readable && !closed) {
      reader = port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const l = buf.slice(0, i).replace(/\r$/, '').trim();
            buf = buf.slice(i + 1);
            if (l) onLine?.(l);
          }
          if (buf.length > 4000) buf = ''; // kein Zeilenende (falsche Baudrate): verwerfen
        }
      } catch (_) {
        break; // Gerät weg oder Lesefehler
      } finally {
        try { reader.releaseLock(); } catch (_) { /* schon frei */ }
      }
    }
    if (!closed) {
      closed = true;
      try { writer.releaseLock(); } catch (_) { /* schon frei */ }
      try { await port.close(); } catch (_) { /* schon zu */ }
      onClose?.();
    }
  })();
  return {
    port,
    async write(line) {
      if (closed) return;
      try { await writer.write(enc.encode(`${line}\n`)); } catch (_) { /* Gerät weg: meldet die Leseschleife */ }
    },
    async close() {
      if (closed) return;
      closed = true;
      try { await port.setSignals({ dataTerminalReady: false, requestToSend: false }); } catch (_) { /* schon zu */ }
      try { await reader?.cancel(); } catch (_) { /* schon zu */ }
      await loop.catch(() => {});
      try { await writer.close(); } catch (_) { /* schon zu */ }
      try { writer.releaseLock(); } catch (_) { /* schon frei */ }
      try { await port.close(); } catch (_) { /* schon zu */ }
    },
  };
}

const FIRMWARE_DIR = new URL('../vendor/lm-esp32/', import.meta.url);

/**
 * Firmware LM-ESP32 aufspielen. Der Anschluss muss geschlossen sein (esptool öffnet ihn selbst).
 * Nur die vier Teile werden geschrieben – der Bereich der Einstellungen (Pin-Belegung) bleibt stehen.
 * `onStep(text)`, `onProgress(0…1)`.
 */
export async function flashFirmware(port, { onStep = () => {}, onProgress = () => {} } = {}) {
  onStep('Firmware wird geladen …');
  const mres = await fetch(new URL('manifest.json', FIRMWARE_DIR));
  const manifest = mres.ok ? await mres.json().catch(() => null) : null;
  const build = manifest?.builds?.find((b) => b.chipFamily === 'ESP32');
  if (!build) throw new Error('Die Firmware liegt nicht auf dem Server (vendor/lm-esp32/manifest.json fehlt).');
  const files = await Promise.all(build.parts.map(async (p) => {
    const res = await fetch(new URL(p.path, FIRMWARE_DIR));
    if (!res.ok) throw new Error(`${p.path} fehlt auf dem Server.`);
    return { data: new Uint8Array(await res.arrayBuffer()), address: p.offset };
  }));
  const { ESPLoader, Transport } = await import('../vendor/esptool-js/esptool.mjs');
  const transport = new Transport(port, true);
  const log = [];
  const terminal = { clean() {}, writeLine(t) { log.push(t); }, write(t) { log.push(t); } };
  try {
    onStep('Verbinde mit dem ESP32 … (falls es hängt: BOOT-Taste gedrückt halten)');
    const loader = new ESPLoader({ transport, baudrate: 115200, terminal });
    const chip = await loader.main();
    if ((loader.chip?.CHIP_NAME || '') !== 'ESP32') {
      throw new Error(`Gefunden: ${chip}. Die Firmware ist für den klassischen ESP32 (z. B. ESP32-DevKit).`);
    }
    onStep(`${chip} gefunden – Firmware wird geschrieben …`);
    const total = files.reduce((n, f) => n + f.data.length, 0);
    const done = files.map(() => 0);
    await loader.writeFlash({
      fileArray: files, flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep', eraseAll: false, compress: true,
      reportProgress: (i, written, size) => { done[i] = (written / size) * files[i].data.length; onProgress(done.reduce((a, b) => a + b, 0) / total); },
    });
    onStep('Neustart …');
    await loader.after('hard_reset');
    return { chip, version: manifest.version };
  } catch (err) {
    const msg = String(err?.message || err);
    if (/Failed to connect|Timed out|No serial data/i.test(msg)) {
      throw new Error('Der ESP32 antwortet nicht. BOOT-Taste gedrückt halten und noch einmal „Firmware aufspielen“ – bzw. den Seriellen Monitor der Arduino-IDE schließen.');
    }
    throw err;
  } finally {
    try { await transport.disconnect(); } catch (_) { /* schon zu */ }
  }
}
