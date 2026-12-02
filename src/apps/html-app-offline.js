// ==================== HTML-APP AUS DER .ZLM ====================
//
// Eine HTML-App, deren Datei in der .zlm liegt (media/app-….html, FORMAT.md), läuft hier ohne Server:
// in einem Rahmen mit eigenem, leerem Ursprung (sandbox ohne allow-same-origin) – sie sieht weder den
// Editor noch seinen Speicher. Eine Regel im Kopf der Seite sperrt Netz, fremde Skripte und Formulare.
// Dazu lm-bridge.js (dieselbe Fassung wie in LearningModules, ein Test dort hält beide gleich): Die App
// spricht dasselbe Protokoll wie dort (Schnittstelle 2, docs/html-apps.md in LearningModules).
//
// Ohne Server gibt es keine Ergebnisse für die Lehrkraft: „Überprüfen“ zeigt nur hier, ob es stimmt.
// Der Stand der App kommt mit den Eingaben des Blatts in die Ebene (forms, „app:<Modul>“) und so in die Datei.

const MAX_STATE = 256 * 1024;
const MAX_DOWNLOAD = 10 * 1024 * 1024;
const DOWNLOAD_TYPES = /\.(xlsx|csv|pdf|png|jpe?g|txt)$/i;

const CSP = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", 'img-src data: blob:', 'font-src data:',
  'media-src data: blob:', "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "frame-src 'none'", "worker-src 'none'",
].join('; ');

let bridge = null;
const bridgeJs = () => (bridge ||= fetch(new URL('./lm-bridge.js', import.meta.url)).then((r) => {
  if (!r.ok) throw new Error(`lm-bridge.js: HTTP ${r.status}`);
  return r.text();
}));

/** Steckbrief der App (<script type="application/lm-app+json">) oder null. */
export function appManifest(html) {
  try {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const el = doc.querySelector('script[type="application/lm-app+json"]');
    return el ? JSON.parse(el.textContent) : null;
  } catch (_) {
    return null;
  }
}

const stepsOf = (manifest) => (manifest?.units || []).flatMap((u) => (u.steps || []).map((s) => ({ unit: u.id, unitTitle: u.title, id: s.id, title: s.title, kind: s.kind })));

/** Seite für den Rahmen: Regel zuerst, dann die Brücke, dann die App (wie beim Ausliefern in LearningModules). */
export function offlineAppPage(html, bridgeCode) {
  const body = String(html).replace(/^﻿?\s*<!doctype[^>]*>/i, '');
  const csp = CSP.replace(/"/g, '&quot;');
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><script>${String(bridgeCode).replace(/<\/script/gi, '<\\/script')}</script>${body}`;
}

function offerDownload(name, blob) {
  const safe = String(name || '').replace(/[^\wäöüÄÖÜß.-]+/g, '_').slice(0, 120);
  if (!DOWNLOAD_TYPES.test(safe)) return `Dateien vom Typ „${safe.split('.').pop()}“ sind nicht erlaubt.`;
  if (!(blob instanceof Blob) || blob.size > MAX_DOWNLOAD) return 'Die Datei fehlt oder ist größer als 10 MB.';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  a.download = safe;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return null;
}

/**
 * `html`: Datei der App. `moduleId`: Schlüssel für den Stand (forms „app:<moduleId>“). `content.step`:
 * fester Schritt (Untermodul), sonst wählt man ihn oben aus. `source`: Adresse in LearningModules (Hinweis).
 */
export async function mountOfflineApp({ el, html, moduleId, content = {}, title = '' }) {
  el.textContent = 'HTML-App wird geladen …';
  let code;
  try { code = await bridgeJs(); } catch (err) {
    el.textContent = `Die HTML-App lässt sich nicht starten (${err.message}).`;
    return;
  }
  const manifest = appManifest(html);
  const steps = stepsOf(manifest);
  let step = content?.step || steps[0] || null;
  if (!step) { el.textContent = 'Die HTML-App hat keinen Steckbrief (application/lm-app+json).'; return; }

  el.textContent = '';
  const wrap = document.createElement('div');
  wrap.className = 'lm-app-offline';
  wrap.style.cssText = 'display:flex; flex-direction:column; gap:6px;';
  if (moduleId) wrap.dataset.appKey = String(moduleId);
  const bar = document.createElement('div');
  bar.className = 'lm-app-bar';
  const button = (text, cls, tip) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn ${cls} btn-sm`;
    b.textContent = text;
    if (tip) { b.title = tip; b.setAttribute('aria-label', tip); }
    return b;
  };
  const frame = document.createElement('iframe');
  frame.title = title || 'HTML-App';
  // Ohne allow-same-origin: eigener, leerer Ursprung – kein Zugriff auf den Editor und seinen Speicher.
  frame.setAttribute('sandbox', 'allow-scripts allow-modals allow-forms allow-downloads');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', '');
  frame.style.cssText = 'width:100%; height:75vh; border:1px solid var(--border, #cbd5e1); border-radius:8px; background:#fff;';
  const page = offlineAppPage(html, code);
  const reload = () => { frame.srcdoc = page; };

  // Schritt wählen (◀ Auswahl ▶), wenn die App mehrere hat und kein Schritt fest ist.
  let pick = null;
  if (!content?.step && steps.length > 1) {
    pick = document.createElement('select');
    pick.setAttribute('aria-label', 'Schritt der App');
    for (const s of steps) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.unitTitle && s.unitTitle !== s.title ? `${s.unitTitle}: ${s.title}` : s.title;
      pick.appendChild(opt);
    }
    const prev = button('◀', 'btn-secondary', 'Vorheriger Schritt');
    const next = button('▶', 'btn-secondary', 'Nächster Schritt');
    const sync = () => { prev.disabled = pick.selectedIndex <= 0; next.disabled = pick.selectedIndex >= steps.length - 1; };
    pick.addEventListener('change', () => { step = steps.find((s) => s.id === pick.value) || step; sync(); showCheck(); reload(); });
    prev.addEventListener('click', () => { if (pick.selectedIndex > 0) { pick.selectedIndex -= 1; pick.dispatchEvent(new Event('change')); } });
    next.addEventListener('click', () => { if (pick.selectedIndex < steps.length - 1) { pick.selectedIndex += 1; pick.dispatchEvent(new Event('change')); } });
    sync();
    bar.append(prev, pick, next);
  }
  const checkBtn = button('✓ Überprüfen', 'btn-primary', 'Antwort prüfen – nur hier, ohne Server geht kein Ergebnis an die Lehrkraft');
  const verdict = document.createElement('span');
  verdict.className = 'lm-app-verdict';
  verdict.setAttribute('aria-live', 'polite');
  const fitBtn = button('↔', 'btn-secondary', 'App an die Breite anpassen');
  bar.append(checkBtn, verdict, fitBtn);
  let lastAnswer = null;
  let checked = false;
  function showCheck() {
    checkBtn.hidden = step.kind !== 'task';
    checked = false;
    lastAnswer = null;
    verdict.textContent = '';
  }
  showCheck();

  const send = (type, data) => frame.contentWindow?.postMessage({ lm: 2, type, data }, '*');
  checkBtn.addEventListener('click', () => {
    send('lm.flush', {});
    send('lm.check', {});
    checked = true;
    setTimeout(() => {
      const ok = lastAnswer?.isCorrect;
      verdict.textContent = ok === true ? '✓ Richtig' : ok === false ? '✗ Noch nicht richtig' : '';
    }, 300);
  });
  fitBtn.addEventListener('click', () => send('lm.zoom', { fit: 'width' }));

  // Stand: aus der Ebene (restoreForms setzt wrap._appPending) – beim Schrittwechsel der letzte.
  wrap._appState = null;
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== frame.contentWindow || !m || m.lm !== 2) return;
    switch (m.type) {
      case 'lm.ready': {
        if (wrap._appPending !== undefined) { wrap._appState = wrap._appPending; delete wrap._appPending; }
        if (wrap._appState == null && moduleId) {
          // Stand aus der Ebene (form-state.js: restoreForms hängt die Eingaben ans Blatt).
          for (let n = wrap.parentElement; n; n = n.parentElement) {
            const st = n._lmAppForms?.[`app:${moduleId}`];
            if (st !== undefined) { wrap._appState = st; break; }
          }
        }
        send('lm.init', { mode: 'anonymous', run: 'quiz', step, state: wrap._appState, displayName: null, zoom: 1, fit: 'width' });
        break;
      }
      case 'lm.shown': setTimeout(() => send('lm.zoom', { fit: 'width' }), 250); break;
      case 'lm.answer':
        lastAnswer = m.data || null;
        if (checked) { checked = false; verdict.textContent = ''; }
        break;
      case 'lm.state': {
        const data = m.data?.data ?? null;
        if (JSON.stringify(data).length > MAX_STATE) { send('lm.error', { code: 'state-too-large', message: 'Der Stand ist größer als 256 KB.' }); break; }
        wrap._appState = data;
        // Wie eine Eingabe im Blatt: Der Stift-Editor speichert kurz danach (forms).
        wrap.dispatchEvent(new Event('input', { bubbles: true }));
        break;
      }
      case 'lm.goto': {
        const id = String(m.data?.step || '');
        if (pick && steps.some((s) => s.id === id)) { pick.value = id; pick.dispatchEvent(new Event('change')); } else send('lm.error', { code: 'goto', message: 'Springen ist hier nicht möglich.' });
        break;
      }
      case 'lm.download': {
        const problem = offerDownload(m.data?.name, m.data?.blob);
        if (problem) send('lm.error', { code: 'download', message: problem });
        break;
      }
      default:
    }
  });
  wrap.append(bar, frame);
  el.appendChild(wrap);
  reload();
}
