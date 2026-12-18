// Vollbild eines Labors (Tafel, Beamer, iPad) – Aussehen: Klasse sps-full in labs.css.

/** `btn` schaltet `el` ins Vollbild. `onChange(an)` nach jedem Wechsel. Liefert { isFull, leave, destroy }. */
export function fullView(el, btn, onChange = () => {}) {
  const isFull = () => el.classList.contains('sps-full');
  let placeholder = null; // Platz im Blatt, solange das Labor direkt an der Seite hängt
  let watch = 0;
  const paint = () => {
    btn.textContent = isFull() ? '✕ Vollbild' : '⛶ Vollbild';
    btn.title = isFull() ? 'Vollbild beenden (Esc)' : 'Labor über den ganzen Bildschirm';
    btn.classList.toggle('lab-on', isFull());
  };
  function set(on) {
    // In der Vorgabe (Dialog) wird der Dialog bildschirmfüllend: Übernehmen/Abbrechen bleiben sichtbar.
    const dlg = el.closest('.lab-dialog');
    if (dlg) dlg.classList.toggle('lab-dialog-full', on);
    // Verkleinertes Blatt (Stift-Editor: transform) hielte „position: fixed“ fest – darum an die Seite hängen
    else if (on && !placeholder && el.parentNode) {
      placeholder = document.createComment('lab-full');
      el.parentNode.insertBefore(placeholder, el);
      document.body.appendChild(el);
    } else if (!on && placeholder) {
      if (placeholder.isConnected) placeholder.parentNode.insertBefore(el, placeholder); else el.remove();
      placeholder.remove();
      placeholder = null;
    }
    el.classList.toggle('sps-full', on);
    if (!on) el.classList.remove('sps-fs-touch');
    document.documentElement.classList.toggle('sps-full-open', on);
    clearInterval(watch);
    // Blatt inzwischen geschlossen: das Labor darf nicht über allem hängen bleiben
    if (on) watch = setInterval(() => { if (placeholder && !placeholder.isConnected) leave(); }, 500);
    paint();
    onChange(on);
  }
  function leave() {
    if (!isFull()) return;
    set(false);
    if (document.fullscreenElement || document.webkitFullscreenElement) { try { (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {}); } catch (_) { /* schon zu */ } }
  }
  const onClick = () => {
    if (isFull()) { leave(); return; }
    set(true);
    const fsEl = el.closest('.lab-overlay') || el;
    try { (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen)?.call(fsEl)?.catch?.(() => {}); } catch (_) { /* Fenster füllen reicht */ }
  };
  const onFs = () => {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    // iPad: Safari legt im Vollbild sein ✕ oben links über die Seite – dort Platz lassen
    el.classList.toggle('sps-fs-touch', !!fs && fs === el && navigator.maxTouchPoints > 1);
    // Ein Dateidialog (Speichern unter …) beendet das Vollbild des Browsers – das Labor bleibt dann fensterfüllend.
    if (!fs && isFull() && !el.dataset.keepFull) set(false);
  };
  const onKey = (e) => { if (e.key === 'Escape') leave(); };
  btn.addEventListener('click', onClick);
  document.addEventListener('fullscreenchange', onFs);
  document.addEventListener('webkitfullscreenchange', onFs);
  document.addEventListener('keydown', onKey);
  paint();
  return { isFull, leave, destroy() {
    leave();
    document.removeEventListener('fullscreenchange', onFs);
    document.removeEventListener('webkitfullscreenchange', onFs);
    document.removeEventListener('keydown', onKey);
  } };
}

/** Während `work` (z. B. Speichern-Dialog) bleibt das Labor `el` groß, auch wenn der Browser sein Vollbild beendet. */
export async function keepFullWhile(el, work) {
  el.dataset.keepFull = '1';
  try { return await work(); } finally { setTimeout(() => { delete el.dataset.keepFull; }, 500); }
}
