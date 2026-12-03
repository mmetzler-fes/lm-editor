// ==================== SEITENKARTE EINES DOKUMENTS ====================
//
// Setzt das Dokument unsichtbar auf ein Messblatt – mit den gemessenen Maßen der Vorlage
// (page.measured, siehe page-layout.js) – und rechnet daraus die Seitenwechsel. Unabhängig davon,
// ob eine Vorschau sichtbar ist: Modul-Editor, Vorschau und Stift-Editor zeigen dasselbe Ergebnis.

import { renderDocSpecHtml } from './docspec.js';
import { layoutPages, collectBlocks, bodyPxOf, applyMeasuredStyles, afterBreakPxOf } from './page-layout.js';

/**
 * Seitenkarte: { pages, breaks: [{ page, id, part, y, at, para? }] } – `at`: Lage des Wechsels im Baustein bzw. bei Text im Absatz `para`
 * (0 = an seinem Anfang, sonst Anteil seiner Höhe 0…1). null, wenn die Vorlage nicht gemessen ist.
 * `page`: Seite aus dem Kontext (width, margin, measured); `refs`: Verweisziele.
 */
export async function computePageMap(spec, page, { refs, showSolutions = false, timeoutMs = 3000 } = {}) {
  const measured = page?.measured;
  const bodyPx = bodyPxOf(measured);
  if (!bodyPx || !spec) return null;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;left:-40000px;top:0;visibility:hidden;pointer-events:none;contain:layout style';
  const sheet = document.createElement('div');
  sheet.className = `lm-paper${page.width > page.height ? ' lm-landscape' : ''}`;
  sheet.style.cssText = `width:${page.width}cm;min-height:0;padding:0 ${page.margin.right}cm 0 ${page.margin.left}cm;zoom:1`;
  sheet.innerHTML = renderDocSpecHtml(spec, { blockIds: true, showSolutions, ...(refs ? { refs } : {}) });
  applyMeasuredStyles(sheet, measured);
  host.appendChild(sheet);
  document.body.appendChild(host);
  try {
    await settle(sheet, timeoutMs);
    const doc = sheet.querySelector('.docspec') || sheet;
    const blocks = collectBlocks(doc);
    const r = layoutPages(blocks, bodyPx, { afterBreakPx: afterBreakPxOf(measured) });
    const byId = new Map(blocks.map((b) => [b.id, b]));
    return {
      pages: r.pages,
      breaks: r.breaks.map((x) => {
        const b = byId.get(x.id);
        if (!b || !x.part) return { ...x, at: 0 };
        // Text: der Absatz (para), in dem die Seite beginnt, und die Lage darin – im Editor ist jeder Absatz
        // ein eigener Knoten mit derselben ID.
        const line = b.parts?.[x.part];
        if (b.kind === 'text' && line && line.para !== undefined) {
          const lines = b.parts.filter((p) => p.para === line.para);
          const top = lines[0].top;
          const h = lines[lines.length - 1].bottom - top;
          return { ...x, para: line.para, at: h > 0 ? clamp01((x.y - top) / h) : 0 };
        }
        const h = b.bottom - b.top;
        return { ...x, at: h > 0 ? clamp01((x.y - b.top) / h) : 0 };
      }),
    };
  } finally {
    host.remove();
  }
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Bilder und Schriften fertig (höchstens `ms`), damit die Höhen stimmen. */
async function settle(sheet, ms) {
  const imgs = [...sheet.querySelectorAll('img')].filter((i) => !i.complete);
  const wait = Promise.all([
    document.fonts?.ready,
    ...imgs.map((i) => new Promise((res) => { i.addEventListener('load', res, { once: true }); i.addEventListener('error', res, { once: true }); })),
  ]);
  await Promise.race([wait, new Promise((res) => setTimeout(res, ms))]);
}

/**
 * Druck übernimmt die Seitenkarte (Plan Seitenansicht, Stufe 4): Vor jeden Baustein, den die Rechnung ganz auf
 * eine neue Seite schiebt, kommt ein Seitenumbruch – nur dort. Geteilte Bausteine (Absatz, Tabelle mitten drin)
 * und Wechsel gleich nach einem eigenen Umbruch bleiben, wie sie sind. Gibt eine Kopie zurück.
 */
export function withPageBreaks(spec, map) {
  if (!spec || !Array.isArray(spec.content) || !map?.breaks?.length) return spec;
  const whole = new Set(map.breaks.filter((b) => !b.part && !b.para).map((b) => b.id));
  const content = [];
  spec.content.forEach((block, i) => {
    const prev = content[content.length - 1];
    // Baustein ohne feste ID: in der Rechnung „p:<Stelle>“ (docspec.js, data-bid)
    const id = block?.id || `p:${i}`;
    if (whole.has(id) && content.length && prev?.type !== 'pagebreak') content.push({ type: 'pagebreak' });
    content.push(block);
  });
  return { ...spec, content };
}

/** Seitenzahl eines PDFs (Seitenobjekte /Type /Page) – für den Abgleich mit der Rechnung; 0, wenn unbekannt. */
export function pdfPageCount(bytes) {
  const text = new TextDecoder('latin1').decode(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  const count = /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/.exec(text) || /\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/.exec(text);
  if (count) return Number(count[1]);
  return (text.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
}

/**
 * Seitenwechsel der Karte auf einem Blatt einzeichnen wie markPageBreaks (page-breaks.js): Linien
 * `.ds-autobreak` „Seite n“ über dem Blatt, die Zahl an eingefügten Seitenumbrüchen. Für ein Blatt, das
 * anders gesetzt ist als der Druck (Stift-Editor): Die Linie steht am Baustein bzw. Absatz, an dem die Seite
 * im Druck beginnt. Liefert die Zahl der Seiten.
 */
export function markPageMap(sheet, map) {
  sheet.querySelectorAll(':scope > .ds-autobreak').forEach((m) => m.remove());
  const docEl = sheet.querySelector('.docspec');
  if (!docEl || !map) return 1;
  const z = sheet.getBoundingClientRect().width / (sheet.offsetWidth || 1) || 1;
  const sheetTop = sheet.getBoundingClientRect().top;
  const y = (px) => (px - sheetTop) / z;
  const marks = [];
  const seen = new Set();
  for (const b of map.breaks || []) {
    const key = `${b.id}#${b.para || 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const wrap = docEl.querySelector(`.ds-b[data-bid="${CSS.escape(b.id)}"]`);
    if (!wrap?.getClientRects().length) continue;
    // Gleich nach einem eingefügten Umbruch: Der trägt die Zahl selbst.
    if (!(b.at > 0) && wrap.previousElementSibling?.dataset?.btype === 'pagebreak') {
      marks.push({ y: y(wrap.previousElementSibling.getBoundingClientRect().top), page: b.page, manual: wrap.previousElementSibling });
      continue;
    }
    const el = b.para !== undefined ? (wrap.querySelectorAll('p')[b.para] || wrap) : wrap;
    const r = el.getBoundingClientRect();
    marks.push({ y: y(r.top + (b.at > 0 ? b.at * r.height : 0)), page: b.page });
  }
  for (const m of marks) {
    if (m.manual) {
      const span = m.manual.querySelector('.ds-pagebreak span, .ds-pagebreak-mark span');
      if (span) span.textContent = `Seitenumbruch · Seite ${m.page}`;
      continue;
    }
    const mark = document.createElement('div');
    mark.className = 'ds-autobreak';
    mark.style.top = `${m.y}px`;
    mark.innerHTML = `<span>Seite ${m.page}</span>`;
    sheet.appendChild(mark);
  }
  return map.pages || 1;
}
