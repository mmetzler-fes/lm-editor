// ==================== SEITENRECHNUNG ====================
//
// Die eine Stelle, die Seitenumbrüche berechnet (Plan: docs/plan-seitenansicht.md in LearningModules).
// Modul-Editor (Bearbeitungsfeld, Vorschau), Stift-Editor und Druck bekommen dasselbe Ergebnis und
// zeigen es nur verschieden an.
//
// Eingabe: die Bausteine der obersten Ebene mit ihren Lagen im Fluss (px, von oben) – geteilt werden
// darf ein Baustein nur zwischen seinen Teilen:
//   { id, kind, top, bottom, spaceAbove?, parts?: [{ top, bottom }], headerBottom? }
//   kind: 'heading' | 'text' (parts = Zeilen) | 'list' (parts = Punkte) | 'table' (parts = Zeilen,
//         headerBottom = Unterkante der Kopfzeile, die auf jeder Seite wiederholt wird) |
//         'container' (parts = innere Bausteine) | 'atom' (nie teilen: Bild, Formel, Quiz …) | 'pagebreak'
// und die Satzhöhe einer Seite in px (aus der gemessenen Vorlage: bodyBottomCm − bodyTopCm).
//
// Regeln (dieselben setzt der Druck um):
//   - Überschrift bleibt beim folgenden Baustein (passt dessen erster Teil nicht mehr, wandert sie mit),
//   - Text: mindestens 2 Zeilen am Seitenende und 2 am Seitenanfang, sonst ganz auf die neue Seite,
//   - Tabelle: zwischen Zeilen, mindestens 1 Datenzeile je Seite, die Kopfzeile kommt wieder,
//   - Liste/Kasten/Spalten: zwischen ihren Teilen,
//   - nie teilen: atom; manueller Seitenumbruch zählt,
//   - vor einem großen Baustein (`big`: Tabelle, Schreibfeld, Bild, Spalten, Kasten) bleiben bis zu
//     3 Absätze/Überschriften davor bei ihm (wie keep_karo_with_question im Renderer) – Textzeilen
//     tragen dafür ihre Absatznummer (`para`).
//
// Ergebnis: { pages, breaks: [{ page, id, part, y }] } – je Seitenwechsel: neue Seite `page` (2, 3 …)
// beginnt bei Baustein `id`, Teil `part` (0 = am Anfang des Bausteins), an der Stelle `y` im Fluss.

const MIN_LINES = 2;

/**
 * Bausteine → Seitenwechsel. `bodyPx`: Satzhöhe einer Seite; `afterBreakPx`: nach einem manuellen
 * Seitenumbruch beginnt der Text so viel tiefer (der Druck setzt dort einen leeren Absatz).
 */
export function layoutPages(blocks, bodyPx, { afterBreakPx = 0 } = {}) {
  const breaks = [];
  const n = blocks.length;
  if (!n || !(bodyPx > 0)) return { pages: 1, breaks };
  const topOf = (b) => b.top - (b.spaceAbove || 0);
  let page = 1;
  let start = { i: 0, part: 0 }; // wo die aktuelle Seite beginnt
  let end = topOf(blocks[0]) + bodyPx;
  /** Neue Seite ab Baustein i, Teil part, Stelle y; `taken`: oben schon belegt (wiederholter Tabellenkopf). */
  const newPage = (i, part, y, taken = 0) => {
    page++;
    breaks.push({ page, id: blocks[i].id, part, y });
    start = { i, part };
    end = y + bodyPx - taken;
  };
  /** Steht Baustein i oben auf der Seite (davor höchstens Überschriften derselben Seite)? */
  const atTop = (i) => start.part === 0 && start.i <= i && blocks.slice(start.i, i).every((b) => b.kind === 'heading');
  /** Umbruch vor Baustein i – samt den Überschriften direkt davor (nicht vor den Seitenanfang zurück). */
  const breakBefore = (i) => {
    let j = i;
    while (j - 1 > start.i && blocks[j - 1].kind === 'heading') j--;
    // Überschrift und Baustein zusammen größer als eine Seite: wie im Druck nur der Baustein.
    if (j !== i && blocks[i].bottom - topOf(blocks[j]) > bodyPx) j = i;
    newPage(j, 0, topOf(blocks[j]));
    return j;
  };

  /**
   * Großer Baustein i passt nicht mehr: mit ihm auf die neue Seite gehen bis zu 3 Absätze bzw.
   * Überschriften davor (eine kurze Liste zählt als einer) – nicht über große Bausteine, Umbrüche oder
   * den Seitenanfang hinweg. Gibt den Baustein zurück, ab dem neu geprüft wird.
   */
  const keepWith = (i) => {
    let at = { i, part: 0 };
    let count = 0;
    for (let j = i - 1; j >= 0 && count < 3; j--) {
      const v = blocks[j];
      if (j < start.i || (j === start.i && start.part > 0 && v.kind !== 'text')) break;
      if (v.kind === 'heading' || (v.kind === 'list' && (v.parts?.length || 1) <= 4)) {
        if (j === start.i && start.part === 0) break;
        at = { i: j, part: 0 }; count++; continue;
      }
      if (v.kind !== 'text' || !v.parts?.length) break;
      // Absätze des Textbausteins von hinten
      const paras = [...new Set(v.parts.map((p) => p.para ?? 0))].reverse();
      let stop = false;
      for (const pi of paras) {
        if (count >= 3) break;
        const first = v.parts.findIndex((p) => (p.para ?? 0) === pi);
        if (j === start.i && first <= start.part) { stop = true; break; }
        at = { i: j, part: first }; count++;
      }
      if (stop || count >= 3 || at.i !== j || at.part !== 0) break;
    }
    if (at.i === i) return breakBefore(i);
    const v = blocks[at.i];
    // Vortext und Baustein zusammen größer als eine Seite: der Druck lässt den Vortext stehen.
    if (blocks[i].bottom - (at.part ? v.parts[at.part].top : topOf(v)) > bodyPx) { newPage(i, 0, topOf(blocks[i])); return i + 1; }
    newPage(at.i, at.part, at.part ? v.parts[at.part].top : topOf(v));
    // Der Rest des Textbausteins steht schon auf der neuen Seite: hinter ihm weiterprüfen.
    return at.part ? at.i + 1 : at.i;
  };

  let i = 0;
  while (i < n) {
    const b = blocks[i];
    if (b.kind === 'pagebreak') {
      if (i + 1 < n) newPage(i + 1, 0, topOf(blocks[i + 1]) - afterBreakPx);
      i++;
      continue;
    }
    if (b.bottom <= end) { i++; continue; }
    const parts = splittable(b, bodyPx) ? b.parts : null;
    if (!parts) {
      if (!atTop(i)) { i = b.big ? keepWith(i) : breakBefore(i); continue; }
      // Oben stehen nur Überschriften, der Baustein passt aber für sich auf eine Seite: wie im Druck
      // bleiben die Überschriften stehen, er rückt allein weiter.
      if (i > start.i && b.bottom - b.top <= bodyPx) newPage(i, 0, topOf(b));
      i++; // sonst größer als eine Seite: bleibt, wie er ist
      continue;
    }
    // Teilbar: so viele Teile, wie auf diese Seite passen.
    let k = 0;
    while (k < parts.length && parts[k].bottom <= end) k++;
    if (k === parts.length) { i++; continue; } // alle Teile passen (nur Abstand darunter ragt über)
    const taken = b.kind === 'table' && b.headerBottom ? b.headerBottom - b.top : 0;
    const minHere = b.kind === 'text' ? MIN_LINES : b.kind === 'table' && taken ? firstDataRow(b) + 1 : 1;
    const minThere = b.kind === 'text' ? MIN_LINES : 1;
    if (k >= minHere && parts.length - k < minThere && parts.length - minThere >= minHere) {
      k = parts.length - minThere; // Hurenkind vermeiden: eine Zeile mehr auf die neue Seite
    } else if (k < minHere || parts.length - k < minThere) {
      if (!atTop(i)) { i = breakBefore(i); continue; }
      k = Math.max(1, Math.min(k, parts.length - 1)); // passt so nicht: wenigstens weiter
    }
    // Umbrechen, bis der Rest auf eine Seite passt.
    while (k > 0 && k < parts.length) {
      newPage(i, k, parts[k].top, taken);
      let m = k;
      while (m < parts.length && parts[m].bottom <= end) m++;
      if (m >= parts.length) break;
      if (m === k) m = k + 1; // ein Teil größer als eine Seite
      if (b.kind === 'text' && parts.length - m < MIN_LINES && m - MIN_LINES >= k + MIN_LINES) m = parts.length - MIN_LINES;
      k = m;
    }
    i++;
  }
  return { pages: page, breaks };
}

/**
 * Abschnitte mit eigenem Seitenformat (Bereich hoch/quer, Baustein `orientation`): je Abschnitt
 * { blocks, bodyPx, afterBreakPx?, orientation, area? } – Bausteine wie bei layoutPages, Satzhöhe seiner
 * Seiten. Jeder Abschnitt nach dem ersten beginnt auf einer neuen Seite; ein eigener Seitenumbruch direkt
 * am Wechsel zählt nicht (wie im Druck, tidy_switches). Leere Abschnitte fallen weg.
 * Ergebnis wie layoutPages, dazu `segments`: [{ orientation, area, firstPage, pages }].
 */
export function layoutSegments(segments, { afterBreakPx = 0 } = {}) {
  const breaks = [];
  const out = [];
  let pages = 0;
  const list = segments.filter((g) => g.blocks.some((b) => b.kind !== 'pagebreak'));
  list.forEach((g, k) => {
    let blocks = g.blocks;
    // Umbrüche am Wechsel fallen weg (davor und danach).
    if (k > 0) { let i = 0; while (blocks[i]?.kind === 'pagebreak') i++; blocks = blocks.slice(i); }
    if (k < list.length - 1) { let j = blocks.length; while (blocks[j - 1]?.kind === 'pagebreak') j--; blocks = blocks.slice(0, j); }
    const r = layoutPages(blocks, g.bodyPx, { afterBreakPx: g.afterBreakPx ?? afterBreakPx });
    if (pages > 0) breaks.push({ page: pages + 1, id: blocks[0].id, part: 0, y: blocks[0].top - (blocks[0].spaceAbove || 0), segment: k });
    for (const x of r.breaks) breaks.push({ ...x, page: x.page + pages, segment: k });
    out.push({ orientation: g.orientation, area: g.area || null, firstPage: pages + 1, pages: r.pages });
    pages += r.pages;
  });
  return { pages: Math.max(1, pages), breaks, segments: out };
}

function splittable(b, bodyPx) {
  if (!Array.isArray(b.parts) || b.parts.length < 2) return false;
  // Schreibfeld: nur geteilt, wenn es größer als eine Seite ist (sonst rückt es ganz weiter) – wie im Druck.
  if (b.kind === 'karo') return b.bottom - b.top > bodyPx;
  return ['text', 'list', 'table', 'container'].includes(b.kind);
}

/** Index der ersten Datenzeile (nach der Kopfzeile) einer Tabelle. */
function firstDataRow(b) {
  return Math.max(0, b.parts.findIndex((p) => p.top >= b.headerBottom - 0.5));
}

// ---------- Bausteine aus dem dargestellten Blatt ablesen (Browser) ----------

/** px je cm im Blatt (CSS-Zentimeter). */
export const PX_PER_CM = 96 / 2.54;

/** Satzhöhe einer Seite in px aus der gemessenen Vorlage (page.measured); null = unbekannt. */
export function bodyPxOf(measured) {
  const h = measured && measured.bodyBottomCm - measured.bodyTopCm;
  return h > 0 ? h * PX_PER_CM : null;
}

const HEADINGS = new Set(['section', 'task', 'subtask', 'heading']);
/** Was der Druck nie zerreißt und mit seinem Vortext auf die nächste Seite schiebt (Tabelle oder Bild im .odt). */
const BIG = new Set(['table', 'karo', 'image', 'columns', 'box']);
const TEXTS = new Set(['text', 'note']);

/**
 * Bausteine der obersten Ebene eines Blatts (gerendert mit blockIds: `.ds-b[data-bid]`) mit ihren Lagen
 * in px ab der Oberkante von `sheet` – Eingabe für layoutPages(). Das Blatt muss sichtbar gesetzt sein
 * (auch außerhalb des Bildschirms) und ohne Zoom.
 */
export function collectBlocks(sheet, root = sheet) {
  const origin = sheet.getBoundingClientRect().top;
  const box = (r) => ({ top: r.top - origin, bottom: r.bottom - origin });
  const out = [];
  // `root`: nur die Bausteine darin, die keinen Baustein mehr darüber haben (z. B. die eines Bereichs).
  for (const el of root.querySelectorAll('.ds-b[data-bid]')) {
    const outer = el.parentElement?.closest('.ds-b[data-bid]');
    if (outer && root.contains(outer)) continue; // nur oberste Ebene
    const type = el.dataset.btype || '';
    const r = box(el.getBoundingClientRect());
    const b = { id: el.dataset.bid, kind: 'atom', ...r, ...(BIG.has(type) ? { big: true } : {}) };
    const first = el.firstElementChild;
    if (type === 'pagebreak') b.kind = 'pagebreak';
    else if (HEADINGS.has(type)) {
      b.kind = 'heading';
      b.spaceAbove = first ? parseFloat(getComputedStyle(first).marginTop) || 0 : 0;
    } else if (TEXTS.has(type)) {
      b.kind = 'text';
      const paras = [...el.querySelectorAll('p')];
      b.parts = (paras.length ? paras : [el]).flatMap((p, k) => lineBoxes(p, box).map((l) => ({ ...l, para: k })));
    } else if (type === 'list') {
      const list = el.querySelector('.ds-list');
      b.kind = 'list';
      b.parts = list ? [...list.children].map((li) => box(li.getBoundingClientRect())) : [];
    } else if (type === 'table') {
      const table = el.querySelector('table');
      b.kind = 'table';
      b.parts = table ? [...table.rows].map((tr) => box(tr.getBoundingClientRect())) : [];
      const head = table?.tHead;
      if (head) b.headerBottom = box(head.getBoundingClientRect()).bottom;
    } else if (type === 'karo') {
      // Schreibfeld: Zeilen zu 0,5 cm (Linien: 1 cm, leer: am Stück) – geteilt nur, wenn größer als eine Seite.
      const field = el.querySelector('.ds-karo');
      b.kind = 'karo';
      if (field && !field.classList.contains('ds-karo-leer') && !field.classList.contains('ds-karo-frei')) {
        const f = box(field.getBoundingClientRect());
        const row = (field.classList.contains('ds-karo-linien') ? 1 : 0.5) * PX_PER_CM;
        const n = Math.max(1, Math.round((f.bottom - f.top) / row));
        b.parts = Array.from({ length: n }, (_, k) => ({ top: f.top + k * row, bottom: k === n - 1 ? f.bottom : f.top + (k + 1) * row }));
      }
    } else if (type === 'orientation') {
      b.kind = 'area'; // Bereich im anderen Format: page-map.js rechnet ihn auf eigenen Seiten
      b.orientation = el.querySelector('.ds-orientation')?.dataset.orientation || 'landscape';
    } else if (type === 'box' || type === 'solution') {
      const inner = el.querySelector('.ds-box, .ds-solution') || first;
      b.kind = 'container';
      b.parts = inner ? [...inner.children].map((c) => box(c.getBoundingClientRect())).filter((p) => p.bottom > p.top) : [];
    }
    out.push(b);
  }
  return out;
}

/** Zeilen eines Textbausteins: Rechtecke der Zeilenstücke, nach Oberkante zu Zeilen zusammengefasst. */
function lineBoxes(el, box) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const rects = [...range.getClientRects()].filter((r) => r.height > 0 && r.width > 0).map(box).sort((a, b) => a.top - b.top);
  const lines = [];
  for (const r of rects) {
    const last = lines[lines.length - 1];
    if (last && r.top < last.bottom - 2) { last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom); }
    else lines.push({ ...r });
  }
  return lines;
}

// ---------- Blatt wie im Druck setzen ----------

const STYLE_KEYS = ['text', 'h1', 'h2', 'h3'];

/**
 * Setzt Schrift, Zeilenhöhe und Abstände von Text und Überschriften wie im Druck (page.measured.styles,
 * gemessen am Probeblatt der Vorlage) – über CSS-Variablen und die Klasse `lm-measured` (paper.css).
 * Abstände als Innenabstand: Sie addieren sich wie in LibreOffice, statt wie Außenabstände zusammenzufallen.
 */
export function applyMeasuredStyles(sheet, measured) {
  const st = measured?.styles;
  sheet.classList.toggle('lm-measured', !!st);
  for (const k of STYLE_KEYS) {
    const s = st?.[k];
    for (const p of ['pt', 'line', 'above', 'below', 'weight']) sheet.style.removeProperty(`--lm-${k}-${p}`);
    if (!s) continue;
    const ptCm = s.pt * 2.54 / 72;
    sheet.style.setProperty(`--lm-${k}-pt`, `${s.pt}pt`);
    // Zeilenhöhe im Verhältnis zur Schrift: größere Schrift im Text ergibt wie im Druck höhere Zeilen.
    sheet.style.setProperty(`--lm-${k}-line`, String(Math.round((s.lineCm / ptCm) * 1000) / 1000));
    sheet.style.setProperty(`--lm-${k}-above`, `${s.aboveCm}cm`);
    sheet.style.setProperty(`--lm-${k}-below`, `${s.belowCm}cm`);
    sheet.style.setProperty(`--lm-${k}-weight`, s.bold ? '700' : '400');
  }
  // Abstand um ein Schreibfeld (je Seite); zu Überschriften gilt im Druck der größere von beiden.
  sheet.style.removeProperty('--lm-karo-gap');
  if (measured?.karo?.betweenTextCm >= 0) sheet.style.setProperty('--lm-karo-gap', `${measured.karo.betweenTextCm / 2}cm`);
  // Neben einer Überschrift: was der Druck über deren Abstände hinaus lässt (gemessen zwischen zwei Überschriften
  // der Ebene 3) – je Seite die Hälfte. Grundvorlage: 0 (nur der größere Abstand), andere Vorlagen: beide.
  // Satzbreite des Textes wie im Druck (Zeilenumbrüche): Die Vorlage kann schmaler setzen als Seite minus Rand.
  sheet.style.removeProperty('--lm-text-width');
  if (measured?.textWidthCm > 0) sheet.style.setProperty('--lm-text-width', `${measured.textWidthCm}cm`);
  sheet.style.removeProperty('--lm-karo-head-gap');
  const h3 = st?.h3;
  if (measured?.karo?.betweenHeadingsCm >= 0 && h3) {
    const extra = Math.max(0, measured.karo.betweenHeadingsCm - h3.aboveCm - h3.belowCm);
    sheet.style.setProperty('--lm-karo-head-gap', `${(extra / 2).toFixed(3)}cm`);
  }
}

/** Nach einem manuellen Seitenumbruch beginnt der Text im Druck so viel tiefer (px). */
export function afterBreakPxOf(measured) {
  return (measured?.afterBreakCm || 0) * PX_PER_CM;
}
