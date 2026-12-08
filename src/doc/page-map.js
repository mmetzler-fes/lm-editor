// ==================== SEITENKARTE EINES DOKUMENTS ====================
//
// Setzt das Dokument unsichtbar auf ein Messblatt – mit den gemessenen Maßen der Vorlage
// (page.measured, siehe page-layout.js) – und rechnet daraus die Seitenwechsel. Unabhängig davon,
// ob eine Vorschau sichtbar ist: Modul-Editor, Vorschau und Stift-Editor zeigen dasselbe Ergebnis.

import { renderDocSpecHtml, areaPagesLabel } from './docspec.js';

export { areaPagesLabel };
import { layoutSegments, collectBlocks, bodyPxOf, applyMeasuredStyles, afterBreakPxOf } from './page-layout.js';
import { expandSpecIncludes } from './include.js';

/**
 * Seitenkarte: { pages, breaks: [{ page, id, part, y, at, para? }], segments } – `at`: Lage des Wechsels im Baustein bzw. bei Text im Absatz `para`
 * (0 = an seinem Anfang, sonst Anteil seiner Höhe 0…1). null, wenn die Vorlage nicht gemessen ist.
 * `segments`: Abschnitte gleichen Formats [{ orientation, area (ID des Bereichs oder null), firstPage, pages }] –
 * ein Bereich im anderen Format (Baustein orientation) steht auf eigenen, gedrehten Seiten.
 * `page`: Seite aus dem Kontext (width, height, margin, measured; measured.rotated: Maße gedrehter Seiten); `refs`: Verweisziele.
 */
export async function computePageMap(spec, page, { refs, showSolutions = false, timeoutMs = 3000 } = {}) {
  const measured = page?.measured;
  const bodyPx = bodyPxOf(measured);
  if (!bodyPx || !spec) return null;
  const own = page.width > page.height ? 'landscape' : 'portrait';
  // Eingebundene Dokumente wie im Druck: ihre Bausteine an ihrer Stelle, in der anderen Ausrichtung als Bereich.
  spec = expandSpecIncludes(spec, own);
  const turned = (spec.content || []).some((b) => b?.type === 'orientation' && areaOrientation(b) !== own);
  const html = renderDocSpecHtml(spec, { blockIds: true, showSolutions, ...(refs ? { refs } : {}) });
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;left:-40000px;top:0;visibility:hidden;pointer-events:none;contain:layout style';
  const sheet = measureSheet(host, page, measured, html);
  // Zweites Messblatt mit gedrehter Seite – nur für die Bereiche im anderen Format.
  const tPage = turned ? { ...page, width: page.height, height: page.width } : null;
  const tMeasured = turned ? rotatedMeasure(page, measured) : null;
  const tSheet = turned ? measureSheet(host, tPage, tMeasured, html) : null;
  document.body.appendChild(host);
  try {
    await settle(host, timeoutMs);
    const doc = sheet.querySelector('.docspec') || sheet;
    const tDoc = tSheet ? tSheet.querySelector('.docspec') || tSheet : null;
    const wrapOf = (d, id) => d.querySelector(`:scope > .ds-b[data-bid="${CSS.escape(id)}"] .ds-orientation`);
    const segments = [];
    let cur = null;
    for (const b of collectBlocks(doc)) {
      if (b.kind !== 'area') {
        if (!cur) segments.push(cur = { blocks: [], bodyPx, orientation: own });
        cur.blocks.push(b);
      } else if (b.orientation === own) {
        // Bereich im Format des Blatts: steht im Fluss wie seine Bausteine.
        const inner = wrapOf(doc, b.id);
        if (!inner) continue;
        if (!cur) segments.push(cur = { blocks: [], bodyPx, orientation: own });
        cur.blocks.push(...collectBlocks(doc, inner));
      } else {
        const inner = wrapOf(tDoc, b.id);
        segments.push({ blocks: inner ? collectBlocks(tDoc, inner) : [], bodyPx: bodyPxOf(tMeasured), afterBreakPx: afterBreakPxOf(tMeasured), orientation: b.orientation, area: b.id });
        cur = null;
      }
    }
    const r = layoutSegments(segments, { afterBreakPx: afterBreakPxOf(measured) });
    const byId = new Map(segments.flatMap((g) => g.blocks).map((b) => [b.id, b]));
    return {
      pages: r.pages,
      segments: r.segments,
      breaks: r.breaks.map(({ segment, ...x }) => {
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

const areaOrientation = (b) => (b?.orientation === 'portrait' ? 'portrait' : 'landscape');

/** Messblatt: Breite und Ränder der Seite, Schrift und Abstände wie im Druck gemessen. */
function measureSheet(host, page, measured, html) {
  const sheet = document.createElement('div');
  sheet.className = `lm-paper lm-measure${page.width > page.height ? ' lm-landscape' : ''}`;
  sheet.style.cssText = `width:${page.width}cm;min-height:0;padding:0 ${page.margin.right}cm 0 ${page.margin.left}cm;zoom:1`;
  sheet.innerHTML = html;
  applyMeasuredStyles(sheet, measured);
  host.appendChild(sheet);
  return sheet;
}

/**
 * Maße der gedrehten Seiten (Bereich im anderen Format): gemessen (measured.rotated) – sonst aus dem Blatt
 * geschätzt: gleiche Kopfzeile und Ränder, Seite gedreht.
 */
export function rotatedMeasure(page, measured) {
  if (measured?.rotated?.bodyBottomCm > measured.rotated.bodyTopCm) return measured.rotated;
  if (!measured) return null;
  const textWidthCm = measured.textWidthCm > 0 ? Math.max(1, page.height - page.margin.left - page.margin.right) : measured.textWidthCm;
  return { ...measured, bodyBottomCm: page.width - (page.height - measured.bodyBottomCm), textWidthCm };
}

/** Maße eines Bereichs im anderen Format am Blatt (paper.css): Breite der gedrehten Seite, Ränder. */
export function areaVars(el, page) {
  if (!el || !page) return;
  el.style.setProperty('--lm-area-w', `${page.height}cm`);
  el.style.setProperty('--lm-ml', `${page.margin.left}cm`);
  el.style.setProperty('--lm-mr', `${page.margin.right}cm`);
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
  // Bausteine ohne feste ID: in der Rechnung „p:<Stelle>“ (docspec.js, data-bid). Am Anfang eines Bereichs und gleich
  // danach braucht es keinen Umbruch – der Wechsel des Seitenformats beginnt ohnehin eine neue Seite.
  const walk = (blocks, path) => {
    const content = [];
    blocks.forEach((block, i) => {
      const prev = content[content.length - 1];
      const id = block?.id || `p:${[...path, i].join('.')}`;
      if (whole.has(id) && content.length && prev?.type !== 'pagebreak' && prev?.type !== 'orientation' && block?.type !== 'orientation') content.push({ type: 'pagebreak' });
      content.push(block?.type === 'orientation' && Array.isArray(block.blocks) ? { ...block, blocks: walk(block.blocks, [...path, i]) } : block);
    });
    return content;
  };
  return { ...spec, content: walk(spec.content, []) };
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
    // Im Bereich hoch/quer: die Linie so breit wie er.
    const area = wrap.closest('.ds-orientation');
    marks.push({ y: y(r.top + (b.at > 0 ? b.at * r.height : 0)), page: b.page, width: area ? area.offsetWidth : 0 });
  }
  // Bereiche hoch/quer: ihre Seiten an der Beschriftung.
  docEl.querySelectorAll(':scope > .ds-b[data-btype="orientation"]').forEach((w) => {
    const label = areaPagesLabel(map, w.dataset.bid);
    const area = w.querySelector('.ds-orientation');
    if (label) area?.setAttribute('data-pages', label); else area?.removeAttribute('data-pages');
  });
  for (const m of marks) {
    if (m.manual) {
      const span = m.manual.querySelector('.ds-pagebreak span, .ds-pagebreak-mark span');
      if (span) span.textContent = `Seitenumbruch · Seite ${m.page}`;
      continue;
    }
    const mark = document.createElement('div');
    mark.className = 'ds-autobreak';
    mark.style.top = `${m.y}px`;
    if (m.width) { mark.style.right = 'auto'; mark.style.width = `${m.width}px`; }
    mark.innerHTML = `<span>Seite ${m.page}</span>`;
    sheet.appendChild(mark);
  }
  return map.pages || 1;
}
