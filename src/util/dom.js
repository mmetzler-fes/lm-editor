import { icon } from './icons.js';
// ==================== HILFSFUNKTIONEN FÜR DIE ANZEIGE ====================
//
// Aus utils.js von LearningModules (die App reicht sie von dort weiter):
// Freigabelinks, Escapen, Farben, HTML bereinigen, Kontextmenü, Zoom,
// Ziehen per Pointer-Events.

/**
 * Freigabelinks auf die Datei selbst umbiegen. Ein Nextcloud-Link
 * ".../s/<Kürzel>" öffnet eine Webseite; erst ".../s/<Kürzel>/download"
 * liefert die Datei – ein <img> oder <audio> mit der Webseite bleibt leer.
 * (Kopie in hotspot-editor.js, das als klassisches Skript nicht importiert.)
 */
export function normalizeShareUrl(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  const m = /^(https?:\/\/[^?#]+?\/(?:index\.php\/)?s\/[A-Za-z0-9]+)\/?(?:[?#].*)?$/.exec(u);
  return m ? `${m[1]}/download` : u;
}

export function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

export function escapeAttr(str) {
  return String(str ?? '').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Mischt eine Farbe mit Weiss und liefert wieder einen vollen Hex-Wert.
 * Sieht aus wie dieselbe Farbe mit wenig Deckkraft auf weissem Grund, ist
 * aber undurchsichtig - was darunter liegt, bleibt damit verdeckt.
 *
 * `ratio` ist der Farbanteil: 0.25 entspricht optisch alpha 0.25.
 */
export function hexTint(hex, ratio) {
  const mix = (v) => Math.round(255 + (v - 255) * ratio);
  const r = mix(parseInt(hex.slice(1, 3), 16));
  const g = mix(parseInt(hex.slice(3, 5), 16));
  const b = mix(parseInt(hex.slice(5, 7), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

export function sanitizeModuleDescriptionHtml(html) {
  return sanitizeRichHtml(html, false);
}

/**
 * Inhalt eines Arbeitsblatts. Wie die Modulbeschreibung, zusätzlich Bilder
 * (nur als data:-Bild oder https), H4, Unter-/Hochstellung, Trennlinien und
 * Textrahmen (div.ws-box) – das, was der .odt-Import erzeugt.
 */
/** Erlaubte Klassen an Bildern im Arbeitsblatt (siehe .worksheet-content in styles.css). */
export const WORKSHEET_IMAGE_CLASSES = new Set(['ws-float-left', 'ws-float-right', 'ws-img-center', 'ws-img-right', 'ws-img-border']);

export function sanitizeWorksheetHtml(html) {
  return sanitizeRichHtml(html, true);
}

function sanitizeRichHtml(html, worksheet) {
  const allowedTags = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'UL', 'OL', 'LI',
    'H1', 'H2', 'H3', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'A', 'SPAN', 'FONT']);
  if (worksheet) ['IMG', 'H4', 'SUB', 'SUP', 'HR', 'DIV'].forEach((t) => allowedTags.add(t));
  const template = document.createElement('template');
  template.innerHTML = html || '';

  const sanitizeNode = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return document.createTextNode(node.textContent || '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) {
      return document.createDocumentFragment();
    }

    const tag = node.tagName.toUpperCase();
    const fragment = document.createDocumentFragment();

    if (!allowedTags.has(tag)) {
      Array.from(node.childNodes).forEach((child) => {
        fragment.appendChild(sanitizeNode(child));
      });
      return fragment;
    }

    const clean = document.createElement(tag.toLowerCase());

    if (tag === 'A') {
      const href = node.getAttribute('href') || '';
      if (/^(https?:|mailto:|#)/i.test(href)) {
        clean.setAttribute('href', href);
        clean.setAttribute('target', '_blank');
        clean.setAttribute('rel', 'noopener noreferrer');
      }
    }

    if (tag === 'TH' || tag === 'TD') {
      const colspan = node.getAttribute('colspan');
      const rowspan = node.getAttribute('rowspan');
      if (colspan && /^\d+$/.test(colspan)) clean.setAttribute('colspan', colspan);
      if (rowspan && /^\d+$/.test(rowspan)) clean.setAttribute('rowspan', rowspan);
    }

    if (tag === 'IMG') {
      // Kein SVG als Adresse von außen und nichts außer Bildern: Ein
      // data:-Bild bzw. https-Bild führt im <img> kein Skript aus.
      const src = node.getAttribute('src') || '';
      if (!/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(src) && !/^https:\/\//i.test(src)) {
        return document.createDocumentFragment();
      }
      clean.setAttribute('src', src);
      const alt = node.getAttribute('alt');
      if (alt) clean.setAttribute('alt', alt);
      const width = node.getAttribute('width');
      if (width && /^\d{1,4}$/.test(width)) clean.setAttribute('width', width);
      // Lage und Rahmen eines Bildes – nur diese festen Klassen, kein freies CSS.
      const classes = (node.getAttribute('class') || '').split(/\s+/).filter((c) => WORKSHEET_IMAGE_CLASSES.has(c));
      if (worksheet && classes.length) clean.className = classes.join(' ');
    }

    if (tag === 'DIV' && node.classList.contains('ws-box')) clean.className = 'ws-box';

    if (tag === 'FONT') {
      const size = node.getAttribute('size');
      if (size && /^[1-7]$/.test(size)) clean.setAttribute('size', size);
    }

    const style = node.getAttribute('style') || '';
    const textAlignMatch = style.match(/text-align\s*:\s*(left|center|right|justify)/i);
    if (textAlignMatch && ['P', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'TH', 'TD', 'SPAN'].includes(tag)) {
      clean.style.textAlign = textAlignMatch[1].toLowerCase();
    }
    const marginBottomMatch = style.match(/margin-bottom\s*:\s*(\d+px)/i);
    if (marginBottomMatch && ['P', 'H1', 'H2', 'H3', 'DIV', 'LI', 'UL', 'OL'].includes(tag)) {
      clean.style.marginBottom = marginBottomMatch[1].toLowerCase();
    }

    Array.from(node.childNodes).forEach((child) => {
      clean.appendChild(sanitizeNode(child));
    });

    return clean;
  };

  const out = document.createElement('div');
  Array.from(template.content.childNodes).forEach((child) => {
    out.appendChild(sanitizeNode(child));
  });

  return out.innerHTML;
}

/**
 * Kleines Kontextmenue an der Zeigerposition. Schliesst bei Klick daneben,
 * Escape, Scrollen oder wenn ein Eintrag gewaehlt wurde.
 * items: [{ label, onClick, danger }]
 *
 * Gleiche Funktion wie in content-editors.js (klassisches Skript, kann nicht
 * importieren).
 */
/**
 * Kontextmenü an (x, y). Einträge: { label, onClick, danger?, hint? },
 * `icon` (SVG-Markup) davor, '-' als Trenner, { heading } als Überschrift, { label, submenu: [...] } öffnet ein Untermenü (▸) beim
 * Darüberfahren oder Klicken – auch verschachtelt.
 */
/** Lage und maximale Höhe eines Kontextmenüs so begrenzen, dass es immer im sichtbaren Ausschnitt liegt. */
export function clampMenuBox({ x, y, width, height, viewW, viewH, alt = null, pad = 8 }) {
  const maxHeight = Math.max(120, Math.floor(viewH - pad * 2));
  const usedH = Math.min(height, maxHeight);
  let left = x;
  // Kein Platz rechts: links neben dem Elternmenü.
  if (alt !== null && left + width > viewW - pad) left = alt - width;
  left = Math.max(pad, Math.min(left, viewW - width - pad));
  const top = Math.max(pad, Math.min(y, viewH - usedH - pad));
  return { left: Math.round(left), top: Math.round(top), maxHeight };
}

export function showContextMenu(x, y, items) {
  document.querySelectorAll('.ctx-menu').forEach((m) => m._close?.());
  const menus = [];
  const close = () => {
    menus.forEach((m) => m.remove());
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('blur', close);
  };
  const onOutside = (e) => { if (!menus.some((m) => m.contains(e.target))) close(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const onScroll = (e) => { if (!menus.some((m) => m.contains(e.target))) close(); };

  const place = (menu, px, py, alt = null) => {
    const viewW = Math.floor(Math.min(window.innerWidth, window.visualViewport?.width || window.innerWidth));
    const viewH = Math.floor(Math.min(window.innerHeight, window.visualViewport?.height || window.innerHeight));
    const maxH = Math.max(120, viewH - 16);
    // Höher als der sichtbare Ausschnitt: zuverlässig in Pixeln begrenzen und scrollbar machen.
    menu.style.boxSizing = 'border-box';
    menu.style.maxHeight = `${maxH}px`;
    menu.style.overflowY = 'auto';
    menu.style.overflowX = 'hidden';
    const r = menu.getBoundingClientRect();
    const box = clampMenuBox({ x: px, y: py, width: r.width, height: r.height, viewW, viewH, alt });
    menu.style.left = `${box.left}px`;
    menu.style.top = `${box.top}px`;
    menu.style.maxHeight = `${box.maxHeight}px`;
  };

  const build = (list, level) => {
    const menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu._close = close;
    menu.dataset.level = String(level);
    // Untermenüs tiefer als diese Ebene schließen.
    const closeBelow = () => { while (menus.length > level + 1) menus.pop().remove(); };
    // Beim Scrollen im Menü offene Untermenüs schließen (sonst schweben sie versetzt).
    menu.addEventListener('scroll', closeBelow, { passive: true });
    menu.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    list.forEach((item) => {
      if (item === '-') {
        menu.appendChild(Object.assign(document.createElement('div'), { className: 'ctx-menu-sep' }));
        return;
      }
      if (item.heading) {
        menu.appendChild(Object.assign(document.createElement('div'), { className: 'ctx-menu-heading', textContent: item.heading }));
        return;
      }
      const { label, onClick, danger, submenu, hint, icon } = item;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ctx-menu-item' + (danger ? ' danger' : '') + (submenu ? ' ctx-has-sub' : '') + (icon ? ' ctx-has-icon' : '');
      if (icon) {
        // Gezeichnetes Symbol (SVG-Markup aus dem eigenen Code, nie aus Nutzerdaten) vor dem Text.
        const ico = document.createElement('span');
        ico.className = 'ctx-menu-icon';
        ico.innerHTML = icon;
        btn.append(ico, Object.assign(document.createElement('span'), { className: 'ctx-menu-label', textContent: label }));
      } else btn.textContent = label;
      if (hint || submenu) {
        const side = document.createElement('span');
        side.className = 'ctx-menu-hint';
        side.textContent = submenu ? '▸' : hint;
        btn.appendChild(side);
      }
      // Den Fokus nicht nehmen – die Schreibmarke im Editor bleibt, wo sie war.
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      const openSub = () => {
        closeBelow();
        if (!submenu?.length) return;
        const sub = build(submenu, level + 1);
        const r = btn.getBoundingClientRect();
        place(sub, r.right - 2, r.top - 4, r.left + 2);
      };
      btn.addEventListener('mouseenter', () => (submenu ? openSub() : closeBelow()));
      btn.addEventListener('click', () => {
        if (submenu) { openSub(); return; }
        close();
        onClick?.();
      });
      menu.appendChild(btn);
    });
    document.body.appendChild(menu);
    menus.push(menu);
    return menu;
  };

  place(build(items, 0), x, y);
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('blur', close);
}

/**
 * Ziehen per Pointer-Events statt nativem HTML5-Drag&Drop, damit Finger und
 * Stift ein Element sofort bewegen. Natives Drag&Drop startet auf dem iPad
 * erst nach langem Druecken. Vorbild ist pointerDrag.ts in LibreSpice.
 *
 * Waehrend des Ziehens folgt eine Kopie (Geist) dem Zeiger; das Original
 * bekommt die Klasse `dragging`. Losgelassen wird per elementFromPoint
 * ermittelt, worueber das Element liegt.
 *
 * Optionen:
 *  - onHover(target, info)  bei jeder Bewegung, am Ende mit null
 *  - onDrop(target, info)   beim Loslassen nach einer echten Bewegung
 *                           info = { x, y, rect, pointerType }: Zeigerposition
 *                           und Rechteck der mitgezogenen Kopie, damit der
 *                           Aufrufer auch knapp daneben noch einrasten kann
 *  - onLongPress(x, y)      Finger/Stift ruht LONG_PRESS_MS lang (Ersatz fuer
 *                           Rechtsklick, iPadOS kennt kein contextmenu)
 *  - canLongPress()         ob der lange Druck gerade etwas ausloesen soll
 *  - canDrag()              ob das Element gerade ziehbar ist (z. B. nur eine
 *                           gefuellte Luecke)
 *  - scrollContainer        wird am oberen/unteren Rand mitgescrollt –
 *                           zusätzlich zu den scrollenden Vorfahren des
 *                           Elements und dem Fenster, die das Ziehen selbst
 *                           findet (siehe edgeScrollStep)
 *
 * Ein Tippen ohne Bewegung bleibt ein normaler click.
 */
// Ab dieser Bewegung wird gezogen. Fuer Finger groesser: Ein ruhig
// gehaltener Finger zittert, das darf den langen Druck nicht abbrechen.
const DRAG_THRESHOLD = { mouse: 4, pen: 6, touch: 10 };
const LONG_PRESS_MS = 500;

// Der click, den der Browser nach Ziehen bzw. langem Druck noch nachschiebt,
// darf nichts ausloesen (sonst wanderte das Element per Klick weiter). Ein
// Klick ins gerade geoeffnete Kontextmenue bleibt erlaubt.
function swallowNextClick() {
  const stop = (e) => {
    if (e.target.closest && e.target.closest('.ctx-menu')) return;
    e.stopPropagation(); e.preventDefault();
    window.removeEventListener('click', stop, true);
  };
  window.addEventListener('click', stop, true);
  setTimeout(() => window.removeEventListener('click', stop, true), 400);
}

/**
 * Wie stark ein Element insgesamt gezoomt ist (CSS `zoom` aller Vorfahren,
 * z. B. der Inhaltszoom aus der Seitenleiste). Koordinaten aus Maus- und
 * Zeigerereignissen und getBoundingClientRect() sind Bildschirm-Pixel;
 * Längen im Inneren gelten vor dem Zoom – geteilt durch diesen Faktor.
 */
export function effectiveZoom(el) {
  let z = 1;
  for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
    const v = parseFloat(getComputedStyle(n).zoom);
    if (v > 0) z *= v;
  }
  return z;
}

// ---- Beim Ziehen am Rand mitscrollen ----
//
// Auf dem iPad endet die Fläche oft knapp unter der Ablage: Ein Element von
// unten muss nach oben zu einer Zone, die schon aus dem Bild gescrollt ist.
// Nahe am Rand scrollt deshalb, was dort scrollen kann – je näher am Rand
// (oder darüber hinaus), desto schneller. Gesucht wird selbst: die scrollenden
// Vorfahren unter dem Zeiger und des gezogenen Elements, zuletzt das Fenster.
// Gemessen wird am sichtbaren Teil (visualViewport – auch bei Pinch-Zoom).

/** Breite des Randstreifens in Bildschirm-Pixeln, je Zeigerart. */
const EDGE_SCROLL_PX = { touch: 90, pen: 70, mouse: 50 };
/** Höchstens so viele Pixel je Bild (ca. 60 je Sekunde). */
const EDGE_SCROLL_MAX = 24;

function scrollingAncestors(start) {
  const out = [];
  for (let n = start; n && n.nodeType === 1; n = n.parentElement) {
    if (n === document.body || n === document.documentElement) break;
    const o = getComputedStyle(n).overflowY;
    if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1) out.push(n);
  }
  return out;
}

/** Sichtbarer senkrechter Bereich [oben, unten] von `n` (null: das Fenster). */
function visibleBand(n) {
  const vv = window.visualViewport;
  let top = vv ? vv.offsetTop : 0;
  let bottom = top + (vv ? vv.height : window.innerHeight);
  if (n) {
    const r = n.getBoundingClientRect();
    top = Math.max(top, r.top);
    bottom = Math.min(bottom, r.bottom);
  }
  return [top, bottom];
}

/** -1 … 1: wie tief der Punkt im oberen (−) bzw. unteren (+) Randstreifen liegt; darüber hinaus ±1. */
function edgeDepth(y, [top, bottom], px) {
  const edge = Math.min(px, (bottom - top) / 4);
  if (edge < 8) return 0;
  if (y < top + edge) return -Math.min(1, (top + edge - y) / edge);
  if (y > bottom - edge) return Math.min(1, (y - (bottom - edge)) / edge);
  return 0;
}

function canScroll(n, dir) {
  if (!n) {
    const se = document.scrollingElement || document.documentElement;
    return dir < 0 ? window.scrollY > 0 : window.scrollY + window.innerHeight < se.scrollHeight - 1;
  }
  return dir < 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1;
}

/**
 * Ein Schritt Randscrollen für den Zeiger bei (x, y). Innere Flächen (etwa
 * eine scrollende Ablage) zählen nur, solange der Zeiger in ihnen liegt;
 * die äußerste scrollende Fläche und das Fenster auch, wenn er darüber
 * hinaus gezogen wird (Kopfzeile, Bildschirmrand). Gibt zurück, ob gescrollt wurde.
 */
export function edgeScrollStep(x, y, el, pointerType, extra) {
  const px = EDGE_SCROLL_PX[pointerType] ?? 60;
  const under = document.elementFromPoint(x, y);
  const list = [];
  for (const n of [...scrollingAncestors(under), ...scrollingAncestors(el), extra]) {
    if (n && !list.includes(n) && n.isConnected) list.push(n);
  }
  const by = (n, d) => {
    const step = Math.sign(d) * Math.max(2, Math.round(Math.abs(d) * EDGE_SCROLL_MAX));
    if (n) n.scrollTop += step; else window.scrollBy(0, step);
    return true;
  };
  for (const n of list) {
    const r = n.getBoundingClientRect();
    if (x < r.left || x > r.right) continue;
    const band = visibleBand(n);
    if (y < band[0] || y > band[1]) continue;
    const d = edgeDepth(y, band, px);
    if (d && canScroll(n, d)) return by(n, d);
  }
  // Am Rand des Bildschirms (oder darüber hinaus, etwa über der Kopfzeile):
  // das Fenster, sonst die größte scrollende Fläche – die Seite, nicht eine Ablage.
  const win = edgeDepth(y, visibleBand(null), px);
  if (!win) return false;
  if (canScroll(null, win)) return by(null, win);
  const height = (n) => { const [t, b] = visibleBand(n); return b - t; };
  const outer = list.filter((n) => canScroll(n, win)).sort((a, b) => height(b) - height(a))[0];
  if (outer) return by(outer, win);
  return false;
}

export function attachPointerDrag(el, { onHover, onDrop, onLongPress, canLongPress, canDrag, scrollContainer } = {}) {
  el.draggable = false;
  // Liegt das Element in markiertem Text, zöge der Browser sonst die
  // Markierung (dragstart) und bräche unser Ziehen ab (pointercancel) – das
  // Wort käme nie an, stattdessen wanderte der markierte Text mit.
  el.addEventListener('dragstart', (e) => e.preventDefault());
  el.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (canDrag && !canDrag()) return;
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed) sel.removeAllRanges();
    // Maus und Stift: keine neue Markierung und kein Ziehen des Browsers
    // beginnen. Beim Finger bleibt es, wie es ist (touch-action regelt das).
    if (e.pointerType !== 'touch') e.preventDefault();
    const id = e.pointerId;
    const x0 = e.clientX, y0 = e.clientY;
    let ghost = null, offX = 0, offY = 0, zoom = 1;
    let pressTimer = null;

    if (onLongPress && e.pointerType !== 'mouse' && (!canLongPress || canLongPress())) {
      pressTimer = setTimeout(() => {
        pressTimer = null;
        cleanup();
        swallowNextClick();
        onLongPress(x0, y0);
      }, LONG_PRESS_MS);
    }

    const hit = (ev) => document.elementFromPoint(ev.clientX, ev.clientY);
    const info = (ev) => ({
      x: ev.clientX, y: ev.clientY, pointerType: e.pointerType,
      rect: ghost ? ghost.getBoundingClientRect() : null,
    });

    // Am Rand mitscrollen: solange der Zeiger nahe am oberen/unteren Rand
    // ruht, läuft die Fläche weiter – auch ohne neue Bewegung.
    let lastX = x0, lastY = y0, scrollFrame = 0;
    const scrollLoop = () => {
      scrollFrame = 0;
      if (!ghost) return;
      if (edgeScrollStep(lastX, lastY, el, e.pointerType, scrollContainer)) {
        if (onHover) onHover(document.elementFromPoint(lastX, lastY), info({ clientX: lastX, clientY: lastY }));
      }
      scrollFrame = requestAnimationFrame(scrollLoop);
    };

    const move = (ev) => {
      if (ev.pointerId !== id) return;
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < (DRAG_THRESHOLD[e.pointerType] ?? 6)) return;
        if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
        const r = el.getBoundingClientRect();
        offX = x0 - r.left; offY = y0 - r.top;
        // Die Kopie hängt am body, außerhalb des gezoomten Inhalts – sie
        // bekommt denselben Zoom, damit sie so groß aussieht wie das Original.
        zoom = effectiveZoom(el);
        ghost = el.cloneNode(true);
        // Ohne id und data-*: Die Kopie soll fuer keine Auswertung wie ein
        // echtes Element aussehen.
        ghost.removeAttribute('id');
        Object.keys(ghost.dataset).forEach((k) => delete ghost.dataset[k]);
        ghost.classList.add('drag-ghost');
        Object.assign(ghost.style, {
          position: 'fixed', margin: '0', width: r.width / zoom + 'px',
          pointerEvents: 'none', zIndex: '10000', zoom: String(zoom),
        });
        document.body.appendChild(ghost);
        el.classList.add('dragging');
      }
      ev.preventDefault();
      ghost.style.left = (ev.clientX - offX) / zoom + 'px';
      ghost.style.top = (ev.clientY - offY) / zoom + 'px';
      lastX = ev.clientX; lastY = ev.clientY;
      if (onHover) onHover(hit(ev), info(ev));
      if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollLoop);
    };

    const end = (ev) => {
      if (ev.pointerId !== id) return;
      const dragged = !!ghost;
      // Ziel noch im Ziehzustand bestimmen (Zoneninhalte sind dann per CSS
      // nicht treffbar, es zaehlt die Zone selbst).
      const drop = dragged && ev.type === 'pointerup' ? { target: hit(ev), info: info(ev) } : null;
      cleanup();
      if (dragged) {
        swallowNextClick();
        if (drop && drop.target && onDrop) onDrop(drop.target, drop.info);
      }
    };

    function cleanup() {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      if (scrollFrame) { cancelAnimationFrame(scrollFrame); scrollFrame = 0; }
      if (ghost) { ghost.remove(); ghost = null; }
      el.classList.remove('dragging');
      if (onHover) onHover(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('pointerdown', secondFinger, true);
    }

    // Kommt ein zweiter Finger dazu, ist es eine Zoom-Geste (Stift-Editor): nicht ziehen.
    const secondFinger = (ev) => {
      if (ev.pointerId === id || ev.pointerType !== 'touch' || e.pointerType !== 'touch') return;
      cleanup();
    };

    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('pointerdown', secondFinger, true);
  });
}

/**
 * Apple Pencil: nie Handschrift, nur antippen und markieren – in `el` und allem darin.
 * Safari macht aus Stiftstrichen in Textfeldern und Schreibflächen sonst Text (Scribble) – teils
 * fügt es Buchstaben ein, teils markiert es. Stift-Berührungen (touchType 'stylus', nur Safari
 * kennt sie) werden deshalb angehalten, und der Stift bedient die Felder selbst:
 *   - Schreibfläche (contenteditable): Antippen setzt die Marke, Ziehen markiert, Doppeltippen
 *     markiert das Wort. Löschen und Einfügen dann über die Tastatur oder das Menü.
 *   - Eingabefeld, Textfeld: Antippen setzt den Fokus (geschrieben wird mit der Tastatur).
 * Knöpfe, Links, Auswahllisten, Häkchen und nicht editierbare Bausteine (contenteditable="false")
 * bleiben, wie sie sind – dort schreibt Scribble ohnehin nicht. Mehrfach angemeldet (z. B. die
 * ganze Ansicht und darin eine Fläche) zählt ein Ereignis nur einmal.
 * Gibt eine Funktion zum Abmelden zurück.
 */
export function penSelects(el) {
  if (typeof Touch === 'undefined' || !('touchType' in Touch.prototype)) return () => {};
  const CONTROL = 'button, a, select, summary, label, [role="button"], [role="menuitem"], [contenteditable="false"], '
    + 'input[type="checkbox"], input[type="radio"], input[type="file"], input[type="range"], input[type="color"], input[type="button"], input[type="submit"]';
  const fieldOf = (t) => (t?.closest?.(CONTROL) ? null : t?.closest?.('input, textarea') || null);
  const hostOf = (t) => (t?.closest?.(CONTROL) ? null : t?.closest?.('[contenteditable="true"], [contenteditable=""]') || null);
  const hold = (e) => {
    if (e.__lmPenHeld || !e.cancelable || ![...e.touches].some((x) => x.touchType === 'stylus')) return;
    if (!fieldOf(e.target) && !hostOf(e.target)) return;
    e.__lmPenHeld = true;
    e.preventDefault();
  };
  const caretAt = (host, x, y) => {
    const r = document.caretRangeFromPoint?.(x, y);
    return r && host.contains(r.startContainer) ? [r.startContainer, r.startOffset] : null;
  };
  let anchor = null;
  let field = null;
  let lastTap = 0;
  let lastXY = [0, 0];
  const down = (e) => {
    if (e.__lmPen || e.pointerType !== 'pen') return;
    e.__lmPen = true;
    anchor = null;
    field = fieldOf(e.target);
    if (field) return; // Fokus beim Abheben (pointerup) – wie ein Antippen
    const host = hostOf(e.target);
    const at = host && caretAt(host, e.clientX, e.clientY);
    if (!at) return;
    host.focus({ preventScroll: true });
    const sel = window.getSelection();
    const now = Date.now();
    const again = now - lastTap < 350 && Math.hypot(e.clientX - lastXY[0], e.clientY - lastXY[1]) < 20;
    lastTap = now;
    lastXY = [e.clientX, e.clientY];
    sel.setBaseAndExtent(at[0], at[1], at[0], at[1]);
    if (again && sel.modify) {
      // Doppeltippen: das Wort an der Stelle
      sel.modify('move', 'backward', 'word');
      sel.modify('extend', 'forward', 'word');
      return;
    }
    anchor = { host, at };
  };
  const move = (e) => {
    if (e.__lmPenMove || !anchor || e.pointerType !== 'pen' || !e.buttons) return;
    e.__lmPenMove = true;
    const at = caretAt(anchor.host, e.clientX, e.clientY);
    if (at) window.getSelection().setBaseAndExtent(anchor.at[0], anchor.at[1], at[0], at[1]);
  };
  const up = (e) => {
    if (e.__lmPenUp || e.pointerType !== 'pen') return;
    e.__lmPenUp = true;
    anchor = null;
    if (field && e.type === 'pointerup' && fieldOf(e.target) === field && document.activeElement !== field) field.focus({ preventScroll: true });
    field = null;
  };
  el.addEventListener('touchstart', hold, { passive: false, capture: true });
  el.addEventListener('touchmove', hold, { passive: false, capture: true });
  el.addEventListener('pointerdown', down, true);
  el.addEventListener('pointermove', move, true);
  el.addEventListener('pointerup', up, true);
  el.addEventListener('pointercancel', up, true);
  return () => {
    el.removeEventListener('touchstart', hold, { capture: true });
    el.removeEventListener('touchmove', hold, { capture: true });
    el.removeEventListener('pointerdown', down, true);
    el.removeEventListener('pointermove', move, true);
    el.removeEventListener('pointerup', up, true);
    el.removeEventListener('pointercancel', up, true);
  };
}

/** Nächster Vorfahr, der senkrecht scrollt – sonst das Dokument. */
function scrollParentOf(el) {
  for (let n = el?.parentElement; n && n !== document.body; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
  }
  return null;
}

/**
 * Lesestelle merken (z. B. beim Wechsel Arbeitsblatt ↔ Lösung): der erste Baustein (`items`, Vorgabe
 * [data-bid]), der oben im sichtbaren Bereich beginnt – Lösungen selbst zählen nicht, sie kommen und gehen.
 * Gibt `restore()` zurück: scrollt so, dass derselbe Baustein wieder an derselben Stelle steht.
 */
export function scrollAnchor(root, { scroller = null, items = '[data-bid]' } = {}) {
  if (!root) return () => {};
  const sc = scroller || scrollParentOf(root);
  const viewTop = () => (sc ? sc.getBoundingClientRect().top : 0);
  const list = () => {
    let els = [...root.querySelectorAll(items)];
    if (!els.length && items === '[data-bid]') els = [...root.querySelectorAll('.docspec > *')];
    return els.filter((el) => !el.closest('.ds-solution') && el.getClientRects().length);
  };
  const els = list();
  const top0 = viewTop();
  // Erster Baustein, der im Bild beginnt; ragt keiner herein, der letzte darüber.
  let k = els.findIndex((el) => el.getBoundingClientRect().top >= top0 - 1);
  if (k < 0) k = els.length - 1;
  const a = els[k];
  if (!a) return () => {};
  const bid = a.dataset?.bid || null;
  const off = a.getBoundingClientRect().top - top0;
  return () => {
    const now = list();
    const el = (bid && now.find((x) => x.dataset?.bid === bid)) || now[Math.min(k, now.length - 1)];
    if (!el) return;
    const d = el.getBoundingClientRect().top - viewTop() - off;
    if (Math.abs(d) < 1) return;
    if (sc) sc.scrollTop += d; else (document.scrollingElement || document.documentElement).scrollTop += d;
  };
}

/**
 * Umschalter „📄 Arbeitsblatt | 💡 Lösung“ – überall gleich (Dokument-Ansicht,
 * Vorschau im Modul-Editor, Stift-Editor). Statt „Lösungen zeigen/verbergen“
 * sieht man, welche Fassung gerade zu sehen ist; „Lösung“ ist rot hinterlegt.
 * `onChange(showing)` bei jedem Wechsel. Gibt `{ el, set(showing) }` zurück.
 */
export function solutionSwitch({ showing = false, onChange, compact = false, label = 'Lösung', hint = 'Mit den Lösungen (rot)' } = {}) {
  const el = document.createElement('span');
  el.className = 'sol-switch';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Fassung');
  el.innerHTML = `<button type="button" data-sol="0" title="So sieht es die Klasse – ohne Lösungen">${icon('document')} ${compact ? 'Blatt' : 'Arbeitsblatt'}</button>`
    + `<button type="button" data-sol="1" title="${hint}">${icon('learn')} ${label}</button>`;
  const set = (on) => {
    showing = !!on;
    el.querySelectorAll('[data-sol]').forEach((b) => {
      const active = (b.dataset.sol === '1') === showing;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sol]');
    if (!b || (b.dataset.sol === '1') === showing) return;
    set(b.dataset.sol === '1');
    onChange?.(showing);
  });
  set(showing);
  return { el, set };
}
