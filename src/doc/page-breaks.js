// ==================== SEITENUMBRÜCHE IN DER VORSCHAU ====================
//
// Das Dokument steht auf einem A4-Blatt (paper.css, Ränder der Schulvorlage).
// Hier wird gemessen, wo eine Seite voll ist, und dort eine Linie gezogen –
// ungefähr wie im Druck: Bausteine (Schreibfeld, Bild, Formel, Tabellenzeile,
// Überschrift …) rutschen ganz auf die nächste Seite, Absätze brechen
// zwischen zwei Zeilen. Die Satzhöhe kommt vom Aufrufer (Seite der Vorlage
// samt Kopfzeile), sonst A4 nach paper.css.

const CM = 96 / 2.54;
// Satzhöhe ohne Angabe: Blatthöhe minus Rand oben (1,27 cm) und unten (1 cm).
const BODY_CM = { portrait: 29.7 - 2.27, landscape: 21 - 2.27 };

// Was nicht über eine Seite hinweg geteilt wird.
const ATOMIC = '.ds-pagehead, .ds-pagehead-row, tr, img, svg, figure, pre, h1, h2, h3, h4, h5, h6, .ds-karo, .ds-formula, .ds-quiz, .ds-code, .ds-group-box, .ds-float, .ds-columns, .ds-spacer, .ds-pagebreak, .ds-pagebreak-mark';
// Eingefügter Seitenumbruch: in der Vorschau sichtbar, im Blatt des Stift-Editors als Marke.
const MANUAL = '.ds-pagebreak, .ds-pagebreak-mark';
// Eingeschobener Seitenwechsel (Rest der Seite, Lücke, Kopfzeile der nächsten Seite): Dahinter beginnt die Seite.
const HEAD = '.ds-pagehead, .ds-pagehead-row';
const SKIP = `${MANUAL}, ${HEAD}`;
// Text, der zwischen zwei Zeilen bricht.
const LINES = 'p, li, blockquote';

/** Umbrüche messen. Liefert { breaks: [{ y, el, pageEnd }], manual: [{ el, y, end }] } – y in Pixeln ab dem Inhalt. */
function measure(sheet, docEl, H) {
  const z = sheet.getBoundingClientRect().width / (sheet.offsetWidth || 1) || 1;
  const origin = docEl.getBoundingClientRect().top;
  const top = (el) => (el.getBoundingClientRect().top - origin) / z;
  const bottom = (el) => (el.getBoundingClientRect().bottom - origin) / z;
  // Eingefügte Umbrüche (wo immer sie stehen, auch in einer Aufgabe) und eingeschobene Seitenwechsel:
  // Dahinter beginnt eine neue Seite. Ein Umbruch mit Seitenwechsel dahinter zählt nur einmal.
  const starts = [...docEl.querySelectorAll(SKIP)].filter((el) => el.offsetHeight)
    .filter((el) => !(el.matches(MANUAL) && el.nextElementSibling?.matches(HEAD)))
    .map((el) => ({ el, y: top(el), end: bottom(el), head: el.matches(HEAD) })).sort((a, b) => a.y - b.y);
  const pending = starts.slice();
  const breaks = [];
  let pageEnd = H;

  const HEADINGS = 'h1, h2, h3, h4, h5, h6';
  const isHeading = (e) => !!e && (e.matches(HEADINGS) || (e.matches('.ds-b') && e.children.length === 1 && e.firstElementChild.matches(HEADINGS)));
  // Überschriften direkt davor (nicht schon oben auf der Seite) gehören mit auf die neue Seite.
  const withHeading = (el, pageTop) => {
    let at = el;
    let unit = el.parentElement?.matches('.ds-b') && el.parentElement.firstElementChild === el ? el.parentElement : el;
    for (let prev = unit.previousElementSibling; isHeading(prev) && top(prev) > pageTop; prev = prev.previousElementSibling) { at = prev; unit = prev; }
    return at;
  };
  const visit = (el) => {
    if (!el.offsetHeight || el.matches(SKIP)) return;
    const t = top(el);
    const b = bottom(el);
    while (pending.length && t >= pending[0].end - 0.5) pageEnd = pending.shift().end + H;
    const inner = !el.matches(ATOMIC) && el.querySelector(SKIP);
    if (b <= pageEnd + 0.5 && !inner) return;
    // Liegt ganz hinter dem Seitenende (etwa im Abstand davor): Umbruch im Abstand.
    while (t >= pageEnd) { breaks.push({ y: pageEnd, el, pageEnd }); pageEnd += H; }
    if (b <= pageEnd + 0.5 && !inner) return;
    const kids = [...el.children].filter((k) => k.offsetHeight);
    // Nebeneinander (Spalten, Bildgruppen): als Ganzes.
    const sideBySide = kids.some((k, i) => i && Math.abs(top(k) - top(kids[i - 1])) < 1 && kids[i - 1].getBoundingClientRect().right <= k.getBoundingClientRect().left + 1);
    // Text mit Bild, Formel … (etwa ein Listenpunkt mit Bild): nicht zeilenweise.
    const lines = el.matches(LINES) && !el.querySelector(ATOMIC);
    if (inner || (kids.length > (el.matches(LINES) ? 1 : 0) && !el.matches(ATOMIC) && !lines && !sideBySide)) {
      kids.forEach(visit);
      return;
    }
    if (lines) {
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 16;
      while (b > pageEnd + 0.5) {
        const y = Math.max(t, t + Math.floor((pageEnd - t) / lh) * lh);
        breaks.push({ y, el, pageEnd });
        pageEnd = y + H;
      }
      return;
    }
    while (b > pageEnd + 0.5) {
      // Passt der Baustein auf eine Seite, rutscht er ganz hinüber – sonst wird er geteilt.
      const whole = t > pageEnd - H + 1 && b - t <= H;
      // Wie im Druck: Eine Überschrift (Aufgabe, Teilaufgabe) davor geht mit hinüber.
      const at = whole ? withHeading(el, pageEnd - H + 1) : null;
      const y = whole ? top(at) : pageEnd;
      breaks.push({ y, el: at, pageEnd });
      pageEnd = y + H;
    }
  };
  [...docEl.children].forEach(visit);
  return { breaks, starts, top, z };
}

/** Seitenwechsel vor `el` (bzw. hinter dem eingefügten Umbruch `after`) einschieben: Rest der Seite, Lücke, Kopf. */
function insertHead(sheet, docEl, { el, after, pageEnd, pad, src }) {
  const box = document.createElement('div');
  box.className = 'ds-pagehead';
  box.setAttribute('aria-hidden', 'true');
  box.contentEditable = 'false';
  box.innerHTML = `<div class="ds-pagehead-gap"></div><div class="ds-pagehead-top">${src ? `<img alt="" src="${src}">` : ''}</div>`;
  let node = box;
  if (el && el.matches('tr')) {
    // Tabellenzeile: als eigene Zeile über die ganze Breite.
    const tr = document.createElement('tr');
    tr.className = 'ds-pagehead-row';
    const td = document.createElement('td');
    td.colSpan = 99;
    td.appendChild(box);
    tr.appendChild(td);
    node = tr;
  }
  if (after) after.after(node); else el.before(node);
  // Erst jetzt steht fest, wo er beginnt (Abstände davor): Rest der Seite bis zu ihrem Ende.
  const z = sheet.getBoundingClientRect().width / (sheet.offsetWidth || 1) || 1;
  const r = box.getBoundingClientRect();
  const rest = Math.max(0, pageEnd - (r.top - docEl.getBoundingClientRect().top) / z);
  box.style.height = `${rest + pad.bottom + pad.gap + pad.top}px`;
  const [gap, top] = box.children;
  gap.style.top = `${rest + pad.bottom}px`;
  gap.style.height = `${pad.gap}px`;
  top.style.top = `${rest + pad.bottom + pad.gap}px`;
  top.style.height = `${pad.top}px`;
  // So breit wie das Papier: vom linken Rand des Blatts aus.
  const left = (sheet.getBoundingClientRect().left - r.left) / z;
  for (const part of box.children) { part.style.left = `${left}px`; part.style.width = `${sheet.offsetWidth}px`; }
  return node;
}

/**
 * Seitenumbrüche in `sheet` (.lm-paper mit .docspec) messen und einzeichnen. Das Blatt muss in
 * natürlicher Größe (ohne zoom) auf der Seite stehen. `bodyCm`: Satzhöhe einer Seite in cm (sonst A4
 * hoch bzw. quer). Liefert die Zahl der Seiten.
 *
 * `pages`: Seiten wie auf Papier – an jedem Seitenwechsel der Rest der Seite, eine Lücke und oben auf
 * der neuen Seite (im Rand) die Kopfzeile: `pages.src(i)` (Bild der Kopfzeile von Seite i, 0 = erste)
 * oder nichts. Ohne `pages`: nur gestrichelte Linien „Seite n“.
 *
 * Danach steht in `sheet.dataset.breakPages` je eingefügtem Umbruch (Reihenfolge im Dokument) die
 * Nummer der Seite, die mit ihm beginnt (leer, wenn er ausgeblendet ist).
 */
export function markPageBreaks(sheet, { landscape = false, bodyCm = 0, pages = null } = {}) {
  sheet.querySelectorAll(':scope > .ds-autobreak').forEach((m) => m.remove());
  sheet.querySelectorAll('.ds-pagehead-row, .ds-pagehead').forEach((m) => m.remove());
  const docEl = sheet.querySelector('.docspec');
  if (!docEl) return 1;
  const H = (bodyCm > 1 ? bodyCm : BODY_CM[landscape ? 'landscape' : 'portrait']) * CM;
  let result = measure(sheet, docEl, H);
  if (pages) {
    const css = getComputedStyle(sheet);
    const pad = { top: parseFloat(css.paddingTop) || 0, bottom: parseFloat(css.paddingBottom) || 0, gap: 0.6 * CM };
    // Von oben nach unten je einen Seitenwechsel einschieben und neu messen – alles dahinter rutscht mit.
    for (let guard = 0; guard < 300; guard++) {
      const brk = result.breaks.find((b) => b.el && result.top(b.el) > b.pageEnd - H + 1);
      const manual = result.starts.find((m) => !m.head);
      const next = [brk && { y: result.top(brk.el), el: brk.el, pageEnd: brk.pageEnd }, manual && { y: manual.end, after: manual.el }]
        .filter(Boolean).sort((a, b) => a.y - b.y)[0];
      if (!next) break;
      // Seitenende bei einem eingefügten Umbruch: die Seite begann am letzten Seitenwechsel davor.
      if (next.after) {
        const prev = result.starts.filter((m) => m.head && m.end <= next.y + 0.5).pop();
        next.pageEnd = (prev ? prev.end : 0) + H;
      }
      insertHead(sheet, docEl, { el: next.el, after: next.after, pageEnd: next.pageEnd, pad, src: null });
      result = measure(sheet, docEl, H);
    }
  }

  // Nummern in der Reihenfolge auf dem Blatt – Seitenwechsel, eingefügte und berechnete Umbrüche zusammen.
  const offset = (docEl.getBoundingClientRect().top - sheet.getBoundingClientRect().top) / result.z;
  const all = [...result.breaks.map((b) => ({ y: b.y })), ...result.starts].sort((a, b) => a.y - b.y);
  const pageOf = new Map();
  all.forEach((brk, i) => {
    const no = i + 2;
    if (brk.el) {
      pageOf.set(brk.el, no);
      if (brk.head) {
        const img = brk.el.querySelector('.ds-pagehead-top');
        if (img) img.dataset.headPage = String(no - 1);
        // Der eingefügte Umbruch direkt davor beginnt diese Seite.
        const before = brk.el.matches('.ds-pagehead-row') ? null : brk.el.previousElementSibling;
        if (before?.matches(MANUAL)) pageOf.set(before, no);
        const label = before?.querySelector?.('span');
        if (label && before.matches(MANUAL)) label.textContent = `Seitenumbruch · Seite ${no}`;
        return;
      }
      const span = brk.el.querySelector('span');
      if (span) span.textContent = `Seitenumbruch · Seite ${no}`;
      return;
    }
    const mark = document.createElement('div');
    mark.className = 'ds-autobreak';
    mark.style.top = `${offset + brk.y}px`;
    mark.innerHTML = `<span>Seite ${no}</span>`;
    sheet.appendChild(mark);
  });
  sheet.dataset.breakPages = [...docEl.querySelectorAll(MANUAL)].map((el) => pageOf.get(el) || '').join(',');
  // Berechnete Seitenwechsel vor einem ganzen Baustein (mit blockIds: .ds-b[data-bid]): welche Seite dort beginnt –
  // der Modul-Editor zeichnet sie im Bearbeitungsfeld ein. Mitten in einem Baustein (Tabellenzeile, Absatz): nicht.
  const startsAt = [];
  for (const [el, no] of pageOf) {
    if (!el.matches(HEAD)) continue;
    const prev = el.previousElementSibling;
    if (prev?.matches(MANUAL) || prev?.querySelector?.(':scope > .ds-pagebreak, :scope > .ds-pagebreak-mark')) continue;
    let block = null;
    if (el.parentElement === docEl) block = el.nextElementSibling;
    else if (el.parentElement?.matches('.ds-b') && el.parentElement.parentElement === docEl && !prev) block = el.parentElement;
    if (block?.dataset?.bid) startsAt.push({ bid: block.dataset.bid, page: no });
  }
  sheet.dataset.pageStarts = JSON.stringify(startsAt);
  const count = all.length + 1;
  if (pages?.src) setPageHeads(sheet, (i) => pages.src(i, count));
  if (pages?.note) setPageHeadNote(sheet, pages.note());
  return count;
}

/** Hinweis im Kopfbereich der Seiten ohne Bild (z. B. „Kopfzeile wird geladen …“ oder warum sie fehlt); leer = keiner. */
export function setPageHeadNote(sheet, text) {
  sheet.querySelectorAll('.ds-pagehead-top').forEach((box) => {
    let note = box.querySelector('.ds-pagehead-note');
    if (!text || box.querySelector('img')) { note?.remove(); return; }
    if (!note) { note = document.createElement('span'); note.className = 'ds-pagehead-note'; box.appendChild(note); }
    note.textContent = text;
  });
}

/** Bilder der Kopfzeilen setzen: `src(i)` für Seite i (0 = erste; ihr Kopf: ein Element mit data-head-page="0" oben im Blatt, falls vorhanden). */
export function setPageHeads(sheet, src) {
  sheet.querySelectorAll('[data-head-page]').forEach((box) => {
    const url = src(Number(box.dataset.headPage));
    let img = box.querySelector('img');
    if (!url) { img?.remove(); return; }
    box.querySelector('.ds-pagehead-note')?.remove();
    if (!img) { img = document.createElement('img'); img.alt = ''; box.appendChild(img); }
    if (img.getAttribute('src') !== url) img.src = url;
  });
}
