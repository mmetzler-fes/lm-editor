// ==================== DRAW.IO IM LM-EDITOR – AUCH OFFLINE ====================
//
// draw.io kommt vom LearningModules-Server, der den Editor ausliefert (/drawio/, src/drawio-proxy.ts).
// Es bringt einen eigenen Service Worker mit der Liste seiner Dateien mit (der Server ergänzt ihn um die
// Einstellungen des Containers, lm-offline.js): Einmal eingerichtet, startet es
// ohne Netz und holt neue Fassungen selbst. Auf GitHub Pages gibt es kein draw.io, dann fehlen die Knöpfe.

const PATH = '/drawio/';
const canWork = () => 'serviceWorker' in navigator && window.isSecureContext;
const scope = () => new URL(PATH, window.location.href).href;

/** Liegt draw.io vollständig auf diesem Gerät? */
export async function drawioReady() {
  if (!canWork()) return false;
  const reg = await navigator.serviceWorker.getRegistration(PATH).catch(() => null);
  return !!reg?.active && reg.scope === scope();
}

async function onServer() {
  try {
    const res = await fetch('/api/drawio/config', { cache: 'no-store' });
    const c = res.ok ? await res.json() : null;
    return c?.available === true && c.url === PATH;
  } catch (_) { return false; }
}

/**
 * Stellt fest, ob draw.io hier geht, und setzt window.lmDrawio (editor/drawio.js).
 * Liefert { ready: auf dem Gerät, server: vom Server ladbar, canWork }.
 */
export async function checkDrawio() {
  const [ready, server] = await Promise.all([drawioReady(), onServer()]);
  window.lmDrawio = ready || server ? { url: PATH } : null;
  return { ready, server, canWork: canWork() };
}

/** draw.io samt deutscher Oberfläche auf dieses Gerät laden. Wirft, wenn es nicht klappt. */
export async function loadDrawioOffline() {
  const reg = await navigator.serviceWorker.register(`${PATH}lm-offline.js`, { scope: PATH, updateViaCache: 'none' });
  const worker = reg.installing || reg.waiting || reg.active;
  await new Promise((resolve, reject) => {
    const check = () => {
      if (worker.state === 'activated') resolve();
      else if (worker.state === 'redundant') reject(new Error('Nicht alle Dateien ließen sich laden.'));
    };
    worker.addEventListener('statechange', check);
    check();
  });
  // Sprachdateien holt draw.io sonst erst beim ersten Gebrauch.
  await new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = resolve;
    setTimeout(resolve, 15000);
    worker.postMessage({ warmLazy: 'resources/dia_de.txt' }, [ch.port2]);
  });
  // Bitte an den Browser, die Daten nicht von selbst wegzuräumen.
  await navigator.storage?.persist?.().catch(() => {});
}
