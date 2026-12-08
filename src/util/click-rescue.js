// ==================== KLICK-RETTUNG (iPad) ====================
//
// Safari am iPad kann nach einer Zwei-Finger-Geste „hängen bleiben“: Berührungen kommen weiter an (pointerdown,
// touchstart, pointerup, touchend), aber es entsteht kein click mehr – nirgends in der App, nur hartes Beenden half
// (Aufzeichnung im Feedback 2026-12-08). Hier: Wurde ein Knopf sauber angetippt (kurz, ohne Ziehen) und kommt
// danach kein click, löst die App ihn selbst aus. Kommt der click wie gewohnt, passiert nichts.

const TARGET = 'button, [role="button"], a[href], summary, label, input[type="checkbox"], input[type="radio"], .ws-tab';
const MOVE = 10;      // Pixel: mehr ist Ziehen bzw. Scrollen
const HOLD = 800;     // ms: länger ist langes Drücken (Menü)
const WAIT = 600;     // ms: so lange darf der echte click auf sich warten lassen

export function initClickRescue(win = window) {
  if (win.__lmClickRescue) return;
  win.__lmClickRescue = true;
  const doc = win.document;
  let down = null;
  let lastClick = 0;
  // Fenster, Einfangphase, als Erstes angemeldet: sieht jeden click, auch wenn ihn später jemand absichtlich schluckt.
  win.addEventListener('click', () => { lastClick = Date.now(); }, true);
  doc.addEventListener('pointerdown', (e) => {
    down = null;
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    const el = e.target?.closest?.(TARGET);
    if (el) down = { id: e.pointerId, x: e.clientX, y: e.clientY, el, t: Date.now() };
  }, true);
  doc.addEventListener('pointermove', (e) => {
    if (down && e.pointerId === down.id && Math.hypot(e.clientX - down.x, e.clientY - down.y) > MOVE) down = null;
  }, true);
  doc.addEventListener('pointercancel', (e) => { if (down?.id === e.pointerId) down = null; }, true);
  doc.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d || e.pointerId !== d.id) return;
    const at = Date.now();
    if (at - d.t > HOLD || Math.hypot(e.clientX - d.x, e.clientY - d.y) > MOVE) return;
    win.setTimeout(() => {
      if (lastClick >= at - 50) return; // der echte click kam
      const el = d.el;
      if (!el.isConnected || el.disabled || el.closest?.('[inert], [aria-disabled="true"]')) return;
      el.click();
    }, WAIT);
  }, true);
}
