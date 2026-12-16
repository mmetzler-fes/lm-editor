// ==================== DRAW.IO IM LM-EDITOR – AUCH OFFLINE ====================
//
// draw.io kommt vom LearningModules-Server, der den Editor ausliefert (/drawio/, src/drawio-proxy.ts), oder liegt
// neben dem Editor (vendor/drawio/, tools/fetch-drawio.mjs – so auf GitHub Pages). Es bringt einen eigenen Service Worker mit der Liste seiner Dateien mit (der Server ergänzt ihn um die
// Einstellungen des Containers, lm-offline.js): Einmal eingerichtet, startet es
// ohne Netz und holt neue Fassungen selbst. Gibt es beides nicht, fehlen die Knöpfe.

const SERVER = '/drawio/';
const LOCAL = new URL('../../vendor/drawio/', import.meta.url).pathname;
let path = SERVER;
const canWork = () => 'serviceWorker' in navigator && window.isSecureContext;

/** Liegt das draw.io aus diesem Ordner vollständig auf diesem Gerät? */
async function drawioReady(dir) {
  if (!canWork()) return false;
  const reg = await navigator.serviceWorker.getRegistration(dir).catch(() => null);
  return !!reg?.active && reg.scope === new URL(dir, window.location.href).href;
}

async function onServer() {
  try {
    const res = await fetch('/api/drawio/config', { cache: 'no-store' });
    const c = res.ok ? await res.json() : null;
    return c?.available === true && c.url === SERVER;
  } catch (_) { return false; }
}

/** Liegt draw.io neben dem Editor? (Manche Server antworten auf alles mit ihrer Startseite, daher der Blick auf die Art.) */
async function besideEditor() {
  try {
    const res = await fetch(`${LOCAL}lm-offline.js`, { method: 'HEAD', cache: 'no-store' });
    return res.ok && /javascript/.test(res.headers.get('content-type') || '');
  } catch (_) { return false; }
}

/**
 * Stellt fest, ob draw.io hier geht, und setzt window.lmDrawio (editor/drawio.js).
 * Liefert { ready: auf dem Gerät, server: vom Server ladbar, canWork }.
 */
export async function checkDrawio() {
  const [serverReady, localReady, server] = await Promise.all([drawioReady(SERVER), drawioReady(LOCAL), onServer()]);
  const beside = !server && !serverReady && (localReady || await besideEditor());
  path = beside ? LOCAL : SERVER;
  const ready = beside ? localReady : serverReady;
  window.lmDrawio = ready || server || beside ? { url: beside ? `${LOCAL}index.html` : SERVER } : null;
  return { ready, server: server || beside, canWork: canWork() };
}

/** draw.io samt deutscher Oberfläche auf dieses Gerät laden. Wirft, wenn es nicht klappt. */
export async function loadDrawioOffline() {
  const reg = await navigator.serviceWorker.register(`${path}lm-offline.js`, { scope: path, updateViaCache: 'none' });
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
