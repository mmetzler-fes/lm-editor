// ==================== GRAFIKBEREICH MIT DRAW.IO ====================
//
// Ein Grafikbereich ist ein Bild im Dokument, dessen SVG die draw.io-Zeichnung mitträgt (draw.io
// „bearbeitbares SVG“: <svg content="<mxfile …>">). Überall, wo Bilder gezeigt werden (Blatt, Druck,
// PDF, OneNote, GoodNotes), ist es ein gewöhnliches SVG; „📐 In draw.io bearbeiten“ öffnet es im
// Vollbild wieder mit allen Elementen.
//
// Aus einem gewöhnlichen Bild (z. B. vom Import) wird beim ersten Öffnen ein Grafikbereich: das Bild als
// Element – besteht ein SVG aus mehreren Teilen nebeneinander (Bild + Kurve des Imports), wird jeder Teil
// ein eigenes Element. Mehrere Bilder untereinander lassen sich so zu einer Grafik übereinanderlegen.
//
// draw.io läuft vom eigenen Server (Gastgeber: window.lmDrawio = { url: '/drawio/' }), Einbettungsmodus
// mit postMessage (https://www.drawio.com/doc/faq/embed-mode).

import { toCm, fromCm } from '../doc/image-group.js';
import { isTextItem, FRAME_FILLS, FRAME_TEXT_COLORS } from '../doc/docspec.js';

/** Adresse des eigenen draw.io – oder null (dann gibt es keine Knöpfe). */
export const drawioAvailable = () => !!window.lmDrawio?.url;

// draw.io rechnet mit 100 Einheiten je Zoll (A4 = 827 × 1169), das Dokument mit CSS-Pixeln (96 je Zoll).
const U_CM = 100 / 2.54;
const CSS_TO_U = 100 / 96;
const A4 = { w: 827, h: 1169 };
const PNG_SCALE = 3;

/**
 * Seite und Raster für neue Grafiken: A4 hoch oder quer, Raster in mm (Vorgabe 1 mm – feine Verschiebungen). `page` vom Aufrufer
 * ({ landscape }), sonst die Einstellungen der Lehrkraft (⚙️: drawioOrientation, drawioGridMm).
 */
function pageOf(page = {}) {
  const s = window.appSettings?.get?.() || {};
  const pick = s.drawioOrientation === 'portrait' ? false : s.drawioOrientation === 'landscape' ? true : !!page.landscape;
  const mm = Number(page.gridMm ?? s.drawioGridMm) > 0 ? Number(page.gridMm ?? s.drawioGridMm) : 1;
  return { landscape: pick, grid: Math.round(mm * (U_CM / 10) * 1000) / 1000 };
}

/** Bilddaten (data:-URL) einer Bildquelle. */
async function dataUrlOf(src) {
  if (/^data:/i.test(src)) return src;
  const res = await fetch(src, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('Das Bild ließ sich nicht laden.');
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const b64ToText = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
const textToB64 = (text) => {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** SVG-Text einer data:-URL (base64 oder Prozent-kodiert) – sonst null. */
export function svgTextOf(dataUrl) {
  const m = /^data:image\/svg\+xml(;charset=[^;,]+)?(;base64)?,(.*)$/is.exec(dataUrl);
  if (!m) return null;
  try { return m[2] ? b64ToText(m[3]) : decodeURIComponent(m[3]); } catch (_) { return null; }
}

/** Die draw.io-Zeichnung (mxfile) in einem SVG – oder null. */
export function drawioModelOf(svgText) {
  if (!svgText || !/<svg[\s>]/i.test(svgText)) return null;
  try {
    const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
    const content = doc.documentElement?.getAttribute('content');
    return content && /<mxfile[\s>]/.test(content) ? content : null;
  } catch (_) { return null; }
}

/** Ist das Bild schon ein Grafikbereich (draw.io-SVG)? Lädt das Bild dafür. */
export async function isDrawioImage(src) {
  try { return !!drawioModelOf(svgTextOf(await dataUrlOf(src))); } catch (_) { return false; }
}

/** Natürliche Größe eines Bilds in px. */
function sizeOf(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: (img.naturalWidth || 300) * CSS_TO_U, h: (img.naturalHeight || 200) * CSS_TO_U });
    img.onerror = () => resolve({ w: 300 * CSS_TO_U, h: 200 * CSS_TO_U });
    img.src = dataUrl;
  });
}

/** CSS-Farbe (`rgb(...)`, `#rgb`, `#rrggbb`) → `#rrggbb` für draw.io. */
export function cssColorToHex(color, fallback = '#000000') {
  const s = String(color || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')).join('')}`;
  return fallback;
}

/** Erste Schriftfamilie aus einer CSS-Liste, ohne Anführungs- oder Stil-Trennzeichen. */
const cleanFontFamily = (ff) => String(ff || '').split(',')[0].replace(/['";=]/g, '').trim() || 'Liberation Sans';

/** Attribut (oder Inline-Style) von `el` nach oben bis `stop` suchen. */
function svgAttrOf(el, name, stop) {
  for (let cur = el; cur && cur !== stop; cur = cur.parentElement) {
    const a = cur.getAttribute?.(name);
    if (a && a !== 'inherit') return a;
    const st = cur.style?.[name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())];
    if (st && st !== 'inherit') return st;
  }
  return '';
}

/**
 * Einzelne Textzeilen eines SVG-`<text>`-Elements auslesen (z. B. LibreOffice `<tspan class="TextParagraph">`).
 * Liefert je Zeile `{ el, text, fontSizeSvg, fontFamily, bold, italic, color }` – oder `null`, wenn gedreht/leer.
 */
export function svgTextLines(textEl) {
  if (!textEl || textEl.localName?.toLowerCase() !== 'text') return null;
  if (/rotate|skew|matrix/i.test(textEl.getAttribute?.('transform') || '')) return null;
  const paras = [...(textEl.querySelectorAll?.('tspan.TextParagraph') || [])];
  const nodes = paras.length ? paras : [textEl];
  // Hoch- und Tiefstellungen (R₁ als verschobenes tspan) gingen als einfacher Text verloren – dann bleibt es Grafik.
  if (!paras.length && textEl.querySelector?.('tspan[dy], tspan[baseline-shift]')) return null;
  const stop = textEl.closest?.('svg')?.parentElement ?? textEl.parentElement;
  const out = [];
  for (const node of nodes) {
    const text = String(node.textContent || '').replace(/\r\n?/g, '\n').trim();
    if (!text) continue;
    // Innerstes tspan mit Schriftangaben bevorzugen (LibreOffice legt font-size/weight/fill dort ab).
    const styled = node.querySelector?.('tspan[font-size], tspan[fill], tspan[font-weight]') || node.querySelector?.('tspan') || node;
    const fsRaw = svgAttrOf(styled, 'font-size', stop) || (typeof getComputedStyle === 'function' ? getComputedStyle(styled).fontSize : '');
    const fsNum = parseFloat(fsRaw);
    const fontSizeSvg = Number.isFinite(fsNum) && fsNum > 0 ? fsNum * (/pt\s*$/i.test(fsRaw) ? 96 / 72 : 1) : 0;
    const fw = svgAttrOf(styled, 'font-weight', stop);
    const fs = svgAttrOf(styled, 'font-style', stop);
    const bold = fw === 'bold' || Number(fw) >= 600;
    const italic = /italic|oblique/i.test(fs);
    const fontFamily = cleanFontFamily(svgAttrOf(styled, 'font-family', stop));
    const color = cssColorToHex(svgAttrOf(styled, 'fill', stop));
    out.push({ el: node, text, fontSizeSvg, fontFamily, bold, italic, color });
  }
  return out.length ? out : null;
}

/** draw.io-Stil für ein direkt bearbeitbares Text-Element aus einem SVG. */
export function svgTextStyle(c) {
  const fontStyle = (c.bold ? 1 : 0) | (c.italic ? 2 : 0);
  return [
    'text', 'html=0', 'strokeColor=none', 'fillColor=none',
    'align=left', 'verticalAlign=middle', 'whiteSpace=nowrap', 'resizable=1',
    'spacing=0', 'spacingLeft=0', 'spacingRight=0', 'spacingTop=0', 'spacingBottom=0',
    `fontFamily=${cleanFontFamily(c.fontFamily)}`,
    `fontSize=${Math.max(4, Math.round((c.fontSize || 12) * 10) / 10)}`,
    ...(fontStyle ? [`fontStyle=${fontStyle}`] : []),
    `fontColor=${cssColorToHex(c.color)}`,
  ].join(';') + ';';
}

const MAX_PARTS = 150;
const NO_SHAPE = /^(defs|style|metadata|title|desc|script)$/i;
/** Diese Angaben einer Hülle gelten für ihren Inhalt weiter und lassen sich an jedes Teil weitergeben. */
const INHERITED = /^(fill|stroke|color|font|text-anchor|letter-spacing|word-spacing)(-|$)/;

/** Weiße Fläche über das ganze Bild: nur Hintergrund, in draw.io läge sie im Weg. */
function isBackdrop(el, root) {
  if (el.localName !== 'rect' || cssColorToHex(el.getAttribute('fill') === 'white' ? '#fff' : el.getAttribute('fill')) !== '#ffffff') return false;
  const [, , w, h] = (root.getAttribute('viewBox') || `0 0 ${parseFloat(root.getAttribute('width'))} ${parseFloat(root.getAttribute('height'))}`).trim().split(/[\s,]+/).map(Number);
  const covers = (name, full) => { const v = el.getAttribute(name) || ''; return (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v) / full) >= 0.99; };
  return covers('width', w) && covers('height', h);
}

/**
 * Die Teile eines SVG und die geerbten Angaben ihrer Hüllen. Steckt alles in einer einfachen Gruppe (nur Strich,
 * Füllung, Schrift), zählt ihr Inhalt; Gruppen mit Lage, Klasse oder Ausschnitt (LibreOffice) bleiben ganz.
 */
export function svgShapes(root) {
  const inherited = {};
  const take = (el) => { for (const a of [...el.attributes]) if (INHERITED.test(a.name)) inherited[a.name] = a.value; };
  const inside = (el) => [...el.children].filter((c) => !NO_SHAPE.test(c.localName));
  take(root);
  let kids = inside(root).filter((c) => !isBackdrop(c, root));
  while (kids.length === 1 && kids[0].localName === 'g' && [...kids[0].attributes].every((a) => INHERITED.test(a.name))) {
    take(kids[0]);
    kids = inside(kids[0]);
  }
  return { kids, inherited };
}

/**
 * Teile eines SVG: jedes sichtbare Element der obersten Ebene mit seinem Rahmen (getBBox) –
 * `<text>`-Elemente als direkt in draw.io bearbeitbare Textfelder, übrige Elemente als kleine SVGs.
 * Nur bei 2–150 Teilen (sonst ein Ganzes: LibreOffice-Zeichnungen sind eine Gruppe).
 */
export async function svgParts(svgText, show) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') return null;
  const { kids, inherited } = svgShapes(root);
  if (kids.length < 2 || kids.length > MAX_PARTS) return null;
  const shell = Object.entries(inherited).map(([n, v]) => ` ${n}="${xmlEsc(v)}"`).join('');
  // Messen im Dokument (unsichtbar), in der Größe, in der das Bild gezeigt wird.
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;visibility:hidden;';
  const live = document.importNode(root, true);
  host.appendChild(live);
  document.body.appendChild(host);
  try {
    const vb = live.viewBox?.baseVal;
    const vbX = vb && vb.width ? vb.x : 0;
    const vbY = vb && vb.width ? vb.y : 0;
    const vbW = vb && vb.width ? vb.width : (parseFloat(root.getAttribute('width')) || show.w);
    const k = show.w / vbW; // viewBox-Einheiten → draw.io-Einheiten
    const defs = [...root.children].filter((c) => /^(defs|style)$/i.test(c.localName)).map((c) => new XMLSerializer().serializeToString(c)).join('');
    const ns = [...root.attributes].filter((a) => /^xmlns(:|$)/.test(a.name)).map((a) => ` ${a.name}="${a.value}"`).join('') || ' xmlns="http://www.w3.org/2000/svg"';
    const liveKids = svgShapes(live).kids;
    // Auf dem Bildschirm messen (mit allen Transformationen) und in Einheiten des viewBox umrechnen.
    live.setAttribute('width', String(show.w));
    live.setAttribute('height', String(show.h));
    const sr = live.getBoundingClientRect();
    if (!sr.width) return null;
    const u = vbW / sr.width;
    const sx = show.w / sr.width;
    const sy = sr.height ? show.h / sr.height : sx;
    const parts = [];
    liveKids.forEach((el, i) => {
      // Text-Elemente als echte, in draw.io editierbare Textfelder statt eingefrorener Einzelbilder.
      const lines = svgTextLines(el);
      if (lines) {
        let added = 0;
        for (const ln of lines) {
          const r = ln.el.getBoundingClientRect();
          if (!r.width && !r.height) continue;
          const fontSize = ln.fontSizeSvg ? ln.fontSizeSvg * k : Math.max(8, r.height * sy * 0.85);
          parts.push({
            text: ln.text,
            x: (r.left - sr.left) * sx,
            y: (r.top - sr.top) * sy,
            w: r.width * sx + 6,
            h: Math.max(r.height * sy, fontSize * 1.15),
            fontSize,
            fontFamily: ln.fontFamily,
            bold: ln.bold,
            italic: ln.italic,
            color: ln.color,
          });
          added++;
        }
        if (added) return;
      }
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      const pad = 2 * u; // Strichbreite
      const x = vbX + (r.left - sr.left) * u - pad;
      const y = vbY + (r.top - sr.top) * u - pad;
      const w = r.width * u + 2 * pad;
      const h = r.height * u + 2 * pad;
      const own = new XMLSerializer().serializeToString(kids[i]);
      const svg = `<svg${ns} viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${defs}${shell ? `<g${shell}>${own}</g>` : own}</svg>`;
      parts.push({ src: `data:image/svg+xml;base64,${textToB64(svg)}`, x: (x - vbX) * k, y: (y - vbY) * k, w: w * k, h: h * k });
    });
    return parts.length >= 2 ? parts : null;
  } finally {
    host.remove();
  }
}

const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** draw.io-Stil für ein Bild-Element: data:-URL ohne „;base64“ (das „;“ trennt in draw.io die Stilangaben). */
const imageStyle = (dataUrl) => {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
  const data = m ? `data:${m[1]},${m[2] ? m[3] : btoa(unescape(encodeURIComponent(decodeURIComponent(m[3]))))}` : dataUrl;
  return `shape=image;imageAspect=0;aspect=fixed;verticalLabelPosition=bottom;verticalAlign=top;image=${data};`;
};

/** mxfile mit Bild- und Text-Elementen (x, y, w, h in draw.io-Einheiten), Seite A4 und Raster aus `page`. */
export function modelOf(cells, page = pageOf()) {
  const body = cells.map((c, i) => {
    const isText = c.text !== undefined;
    const style = isText ? svgTextStyle(c) : imageStyle(c.src);
    const value = isText ? xmlEsc(c.text) : '';
    return `<mxCell id="lm${i + 2}" value="${value}" style="${xmlEsc(style)}" vertex="1" parent="1"><mxGeometry x="${Math.round(c.x)}" y="${Math.round(c.y)}" width="${Math.max(1, Math.round(c.w))}" height="${Math.max(1, Math.round(c.h))}" as="geometry"/></mxCell>`;
  }).join('');
  return `<mxfile host="LearningModules"><diagram id="lm" name="Grafik"><mxGraphModel grid="1" gridSize="${page.grid}" guides="1" tooltips="1" connect="1" arrows="1" page="1" pageScale="1" pageWidth="${page.landscape ? A4.h : A4.w}" pageHeight="${page.landscape ? A4.w : A4.h}" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/>${body}</root></mxGraphModel></diagram></mxfile>`;
}

/**
 * Elemente für draw.io aus einem oder mehreren Bildern (untereinander, wie im Dokument).
 * `images`: [{ src, widthPx? }]. Ein Bild, das schon ein Grafikbereich ist, bringt seine Zeichnung mit
 * (nur, wenn es allein geöffnet wird).
 */
async function startModel(images, page) {
  if (!images.length) return modelOf([], page);
  const datas = await Promise.all(images.map((i) => dataUrlOf(i.src)));
  if (datas.length === 1) {
    const own = drawioModelOf(svgTextOf(datas[0]));
    if (own) return own;
  }
  const cells = [];
  // Abstand zum Seitenrand: sonst liegt der Dreh-Griff (↻ über der rechten oberen Ecke) außerhalb der Ansicht.
  const MARGIN = 40;
  let y = MARGIN;
  for (const [i, data] of datas.entries()) {
    const nat = await sizeOf(data);
    const w = images[i].widthPx || nat.w;
    const h = (nat.h / nat.w) * w;
    const svg = svgTextOf(data);
    const own = svg && drawioModelOf(svg);
    const parts = svg && !own ? await svgParts(svg, { w, h }) : null;
    if (parts) parts.forEach((p) => cells.push({ ...p, x: p.x + MARGIN, y: p.y + y }));
    else cells.push({ src: data, x: MARGIN, y, w, h });
    y += h + 10;
  }
  return modelOf(cells, page);
}

/**
 * Vollbild mit draw.io. `images`: Bilder, mit denen es losgeht ([] = leere Grafik).
 * Liefert das neue SVG als data:-URL samt Breite in px – oder null (abgebrochen).
 * `png`: statt des SVG ein PNG (dreifach aufgelöst) und die Zeichnung selbst als `xml`.
 */
export async function editInDrawio({ images = [], title = 'Grafik', page = {}, model = null, prepare = null, png = false } = {}) {
  const base = window.lmDrawio?.url;
  if (!base) throw new Error('draw.io ist auf diesem Server nicht eingerichtet.');
  const xml = model || await startModel(images, pageOf(page));
  let kept = null; // was `prepare` beim Speichern mitgibt (Zeichenrahmen: die Texte)
  const overlay = document.createElement('div');
  overlay.className = 'lm-drawio';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10050;background:#fff;';
  const frame = document.createElement('iframe');
  const q = new URLSearchParams({ embed: '1', proto: 'json', spin: '1', lang: 'de', ui: 'kennedy', saveAndExit: '1', noSaveBtn: '1', libraries: '1', stealth: '1', grid: '1' });
  frame.src = `${base}${base.includes('?') ? '&' : '?'}${q}`;
  frame.style.cssText = 'border:0;width:100%;height:100%;display:block;';
  frame.setAttribute('title', `draw.io – ${title}`);
  overlay.appendChild(frame);
  document.body.appendChild(overlay);
  const html = document.documentElement;
  const overflow = html.style.overflow;
  html.style.overflow = 'hidden'; // die Seite darunter rollt nicht mit
  const origin = new URL(frame.src, location.href).origin;
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMsg);
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      html.style.overflow = overflow;
      resolve(value);
    };
    const post = (msg) => frame.contentWindow?.postMessage(JSON.stringify(msg), origin);
    const onKey = (e) => { if (e.key === 'Escape' && e.target === document.body) e.stopPropagation(); };
    const onMsg = async (e) => {
      if (e.source !== frame.contentWindow || e.origin !== origin) return;
      let msg;
      try { msg = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch (_) { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.event === 'init') post({ action: 'load', xml, autosave: 0, title, saveAndExit: '1', noSaveBtn: '1' });
      else if (msg.event === 'save') {
        // Zeichenrahmen: Textebene heraus (bleibt Dokumenttext), ohne Rand – die Lage zählt.
        const ready = prepare ? await prepare(msg.xml).catch(() => null) : null;
        if (prepare && !ready) { finish(null); return; }
        kept = ready?.keep ?? null;
        if (png) { kept = String(msg.xml || ''); post({ action: 'export', format: 'png', xml: msg.xml, spinKey: 'export', border: 4, scale: PNG_SCALE, background: '#ffffff' }); return; }
        post({ action: 'export', format: 'xmlsvg', xml: ready ? ready.xml : msg.xml, spinKey: 'export', border: ready ? 0 : 4, ...(ready ? {} : { background: '#ffffff' }), embedImages: true });
      }
      else if (msg.event === 'export') {
        const data = String(msg.data || '');
        if (png) {
          if (!/^data:image\/png;base64,/i.test(data)) { finish(null); return; }
          const img = new Image();
          img.onload = () => finish({ src: data, xml: kept, widthCm: Math.round((img.naturalWidth / PNG_SCALE / U_CM) * 10) / 10 });
          img.onerror = () => finish(null);
          img.src = data;
          return;
        }
        if (!/^data:image\/svg\+xml/i.test(data)) { finish(null); return; }
        // Breite des SVG in px – für die Breite im Dokument.
        const svg = svgTextOf(data) || '';
        const top = /<svg\b[^>]*>/i.exec(svg)?.[0] || '';
        const w = Number(/\swidth="([\d.]+)(px)?"/i.exec(top)?.[1]) || Number(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/i.exec(top)?.[1]) || null;
        const h = Number(/\sheight="([\d.]+)(px)?"/i.exec(top)?.[1]) || Number(/viewBox="[-\d.]+ [-\d.]+ [\d.]+ ([\d.]+)/i.exec(top)?.[1]) || null;
        const b64 = /;base64,/.test(data) ? data : `data:image/svg+xml;base64,${textToB64(svg)}`;
        finish({ src: b64, widthPx: w, heightPx: h, widthCm: w ? Math.round((w / U_CM) * 10) / 10 : null, keep: kept });
      } else if (msg.event === 'exit') finish(null);
    };
    window.addEventListener('message', onMsg);
    document.addEventListener('keydown', onKey, true);
  });
}

/** Ein data:-SVG als Datei – zum Ablegen wie andere Bilder (Nextcloud bzw. App). */
export function svgFile(dataUrl, name = 'grafik.svg') {
  const text = svgTextOf(dataUrl) || '';
  return new File([text], name, { type: 'image/svg+xml' });
}

/** Breite eines Bausteins (12cm, 427px) in draw.io-Einheiten – oder null. */
function pxOf(width) {
  const m = /^([\d.]+)(cm|px)$/.exec(String(width ?? ''));
  if (!m) return null;
  return m[2] === 'cm' ? Number(m[1]) * U_CM : Number(m[1]) * CSS_TO_U;
}

/**
 * Bilder (Bausteine { src, width }) in draw.io bearbeiten bzw. übereinanderlegen; [] = neue Grafik.
 * Das Ergebnis wird wie andere Bilder abgelegt (`store(file)` → { src }; ohne: data:-URL).
 * Liefert { src, width } für den Baustein – oder null (abgebrochen).
 */
export async function drawioToBlock(blocks, { store = (f) => window.appImageStore?.(f), title = 'Grafik', page = {} } = {}) {
  const r = await editInDrawio({ images: blocks.map((b) => ({ src: b.src, widthPx: pxOf(b.width) })), title, page });
  if (!r) return null;
  let src = r.src;
  try {
    const stored = await store?.(svgFile(r.src, 'grafik.svg'));
    if (stored?.src) src = stored.src;
  } catch (_) { /* dann als data:-URL im Dokument */ }
  const cm = r.widthCm ? Math.min(16.5, Math.max(1, r.widthCm)) : null;
  return { src, ...(cm ? { width: `${cm}cm` } : {}) };
}

// ==================== ZEICHENRAHMEN (Baustein group) IN DRAW.IO ====================
//
// Ein Zeichenrahmen aus dem Import (Probe „Zeichenebenen“): Bilder übereinander, Textfenster als Text
// darüber. In draw.io werden die Bilder Elemente, die Textfenster stehen auf einer gesperrten Ebene
// „Text (Dokument)“ – zum Sehen beim Verschieben; entsperrt lassen sie sich mitverschieben. Beim Speichern
// werden die Bildebenen ein SVG, die Texte bleiben Text im Rahmen (mit ihrer neuen Lage).

const TEXT_LAYER = 'lmtext';
const ANCHOR = 'lmanchor';
const PT_U = 100 / 72; // 1 pt in draw.io-Einheiten

/** Ein mxfile als XML-Dokument mit lesbaren Diagrammen (draw.io speichert sie oft gepackt). */
async function plainModel(mxfile) {
  const doc = new DOMParser().parseFromString(mxfile, 'text/xml');
  for (const d of [...doc.getElementsByTagName('diagram')]) {
    if (d.getElementsByTagName('mxGraphModel').length) continue;
    const raw = d.textContent.trim();
    if (!raw) continue;
    const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
    const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    const model = new DOMParser().parseFromString(decodeURIComponent(text), 'text/xml').documentElement;
    d.textContent = '';
    d.appendChild(doc.importNode(model, true));
  }
  return doc;
}

const cellsOf = (doc) => [...doc.getElementsByTagName('mxCell')];
const geoOf = (cell) => [...cell.children].find((c) => c.localName === 'mxGeometry') || null;
const num = (el, name) => Number(el?.getAttribute(name)) || 0;

/** Zellen einer Ebene samt allem darin entfernen. */
function dropLayer(doc, layerId) {
  const cells = cellsOf(doc);
  const byId = new Map(cells.map((c) => [c.getAttribute('id'), c]));
  const inLayer = (c) => {
    for (let p = c, n = 0; p && n < 50; p = byId.get(p.getAttribute('parent')), n++) if (p.getAttribute('id') === layerId) return true;
    return false;
  };
  for (const c of cells) if (inLayer(c)) c.remove();
}

/** Rahmen (draw.io-Einheiten) aller Elemente außerhalb der Textebene – oder null, wenn keine da sind. */
function boundsOf(doc) {
  const cells = cellsOf(doc);
  const byId = new Map(cells.map((c) => [c.getAttribute('id'), c]));
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  const add = (x, y, w = 0, h = 0) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h); };
  for (const c of cells) {
    const vertex = c.getAttribute('vertex') === '1';
    if (!vertex && c.getAttribute('edge') !== '1') continue;
    // Lage der Eltern (Gruppen) dazu; Ebenen (Eltern von „0“) haben keine Lage.
    let ox = 0; let oy = 0; let layer = null;
    for (let p = byId.get(c.getAttribute('parent')), n = 0; p && n < 50; p = byId.get(p.getAttribute('parent')), n++) {
      if (p.getAttribute('parent') === '0' || !p.getAttribute('parent')) { layer = p.getAttribute('id'); break; }
      const g = geoOf(p);
      ox += num(g, 'x'); oy += num(g, 'y');
    }
    if (layer === TEXT_LAYER || c.getAttribute('id') === ANCHOR) continue;
    const g = geoOf(c);
    if (!g) continue;
    if (vertex) add(ox + num(g, 'x'), oy + num(g, 'y'), num(g, 'width'), num(g, 'height'));
    else for (const pt of g.getElementsByTagName('mxPoint')) add(ox + num(pt, 'x'), oy + num(pt, 'y'));
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** draw.io-Stil eines Textfensters (Schrift, Ausrichtung, Rand, Füllung wie im Rahmen). */
function textStyle(it) {
  return ['text', 'html=0', 'whiteSpace=wrap', 'overflow=hidden', 'fontFamily=Liberation Sans',
    `fontSize=${Math.round((it.size ?? 11) * PT_U * 100) / 100}`, `align=${it.align || 'left'}`, 'verticalAlign=top',
    `spacingTop=${Math.round(2 * PT_U)}`, `spacingLeft=${Math.round(4 * PT_U)}`, `spacingRight=${Math.round(4 * PT_U)}`, 'spacing=0',
    `fillColor=${it.fill ? FRAME_FILLS[it.fill] : 'none'}`, `strokeColor=${it.border ? '#000000' : 'none'}`,
    `fontColor=${it.color ? FRAME_TEXT_COLORS[it.color] : '#000000'}`].join(';') + ';';
}

/**
 * mxfile für einen Zeichenrahmen: Bilder als Elemente (bzw. die mitgebrachte Zeichnung, wenn der
 * Rahmen schon einmal in draw.io war), Textfenster auf der gesperrten Ebene „Text (Dokument)“.
 */
export async function groupModel(block, page = pageOf(), { lockText = true } = {}) {
  const { items } = toCm(block);
  const images = items.filter((it) => !isTextItem(it));
  const texts = items.filter(isTextItem);
  let doc = null;
  let origin = { x: 40, y: 40 }; // wo die linke obere Ecke des Rahmens in draw.io liegt
  if (images.length === 1) {
    const own = drawioModelOf(svgTextOf(await dataUrlOf(images[0].src)));
    if (own) {
      doc = await plainModel(own);
      dropLayer(doc, TEXT_LAYER);
      cellsOf(doc).find((c) => c.getAttribute('id') === ANCHOR)?.remove();
      const b = boundsOf(doc);
      if (b) origin = { x: b.x - images[0].x * U_CM, y: b.y - images[0].y * U_CM };
    }
  }
  if (!doc) {
    const datas = await Promise.all(images.map((it) => dataUrlOf(it.src)));
    doc = new DOMParser().parseFromString(modelOf(images.map((it, i) => ({
      src: datas[i], x: origin.x + it.x * U_CM, y: origin.y + it.y * U_CM, w: it.w * U_CM, h: it.h * U_CM,
    })), page), 'text/xml');
  }
  const root = doc.getElementsByTagName('root')[0];
  if (!root) throw new Error('Die Zeichnung ließ sich nicht lesen.');
  // Neuer Rahmen (lockText false): Ebene immer da und offen – Textfelder darauf werden Dokumenttext.
  if (texts.length || !lockText) {
    const cell = (attrs, geo) => {
      const c = doc.createElement('mxCell');
      for (const [k, v] of Object.entries(attrs)) c.setAttribute(k, v);
      if (geo) {
        const g = doc.createElement('mxGeometry');
        for (const [k, v] of Object.entries(geo)) g.setAttribute(k, String(Math.round(v * 100) / 100));
        g.setAttribute('as', 'geometry');
        c.appendChild(g);
      }
      root.appendChild(c);
    };
    cell({ id: TEXT_LAYER, value: 'Text (Dokument)', style: lockText ? 'locked=1;' : '', parent: '0' });
    texts.forEach((it, k) => cell({ id: `lmt${k}`, value: it.text, style: textStyle(it), vertex: '1', parent: TEXT_LAYER },
      { x: origin.x + it.x * U_CM, y: origin.y + it.y * U_CM, width: it.w * U_CM, height: it.h * U_CM }));
  }
  return new XMLSerializer().serializeToString(doc);
}

/**
 * Beim Speichern: Textebene herausnehmen (Lage und Text merken), unsichtbaren Anker an die linke obere
 * Ecke der Bildelemente – so beginnt das SVG genau dort, und die Texte sitzen wieder richtig.
 */
export async function splitGroupModel(xml, texts) {
  const doc = await plainModel(xml);
  const cells = cellsOf(doc);
  const kept = [];
  const firstLayer = cells.find((c) => c.getAttribute('parent') === '0' && c.getAttribute('id') !== TEXT_LAYER)?.getAttribute('id') || '1';
  const hasKids = new Set(cells.map((c) => c.getAttribute('parent')));
  for (const c of cells) {
    if (c.getAttribute('parent') !== TEXT_LAYER) continue;
    const m = /^lmt(\d+)$/.exec(c.getAttribute('id') || '');
    const g = geoOf(c);
    const old = m ? texts[Number(m[1])] : null;
    const style = c.getAttribute('style') || '';
    const value = c.getAttribute('value') ?? '';
    const text = /html=1/.test(style) ? htmlText(value) : value;
    // Dokumenttext wird nur ein schlichtes Textfeld (Textwerkzeug: Stil „text;…“, ohne Inhalt darin).
    // Alles andere, was auf der Textebene gezeichnet wurde – Formen mit Beschriftung, Tabellen/Entitäten
    // samt ihren Zeilen, Verbindungslinien –, gehört zur Grafik und wandert auf die Zeichenebene.
    const plainText = c.getAttribute('vertex') === '1' && /^text(;|$)/.test(style) && !hasKids.has(c.getAttribute('id'));
    if (!old && (!g || !plainText || !text.trim())) {
      c.setAttribute('parent', firstLayer);
      continue;
    }
    if (!g) continue;
    kept.push({ ...(old || styleText(c.getAttribute('style') || '')), text,
      x: num(g, 'x'), y: num(g, 'y'), w: num(g, 'width'), h: num(g, 'height') });
  }
  dropLayer(doc, TEXT_LAYER);
  cells.find((c) => c.getAttribute('id') === ANCHOR)?.remove();
  const b = boundsOf(doc);
  if (b) {
    const layer = cellsOf(doc).find((c) => c.getAttribute('parent') === '0');
    const a = doc.createElement('mxCell');
    a.setAttribute('id', ANCHOR);
    a.setAttribute('value', '');
    a.setAttribute('style', 'fillColor=none;strokeColor=none;');
    a.setAttribute('vertex', '1');
    a.setAttribute('parent', layer?.getAttribute('id') || '1');
    const g = doc.createElement('mxGeometry');
    for (const [k, v] of [['x', b.x], ['y', b.y], ['width', 1], ['height', 1]]) g.setAttribute(k, String(v));
    g.setAttribute('as', 'geometry');
    a.appendChild(g);
    doc.getElementsByTagName('root')[0].appendChild(a);
  }
  return { xml: new XMLSerializer().serializeToString(doc), keep: { texts: kept, bounds: b } };
}

/** Text eines draw.io-Felds mit HTML (Vorgabe für neue Textfelder): Zeilen als \n. */
function htmlText(html) {
  const tmp = new DOMParser().parseFromString(`<body>${String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(div|p)>/gi, '\n')}</body>`, 'text/html');
  return (tmp.body.textContent || '').replace(/\n+$/, '');
}

/** Neues Textfeld aus draw.io: Größe, Ausrichtung und Farben, soweit es sie im Dokument gibt. */
function styleText(style) {
  const get = (k) => new RegExp(`(?:^|;)${k}=([^;]*)`).exec(style)?.[1];
  const size = Number(get('fontSize'));
  const align = get('align');
  const fill = get('fillColor');
  const stroke = get('strokeColor');
  const key = (table, v) => Object.entries(table).find(([, c]) => String(c).toLowerCase() === String(v || '').toLowerCase())?.[0];
  return {
    size: size ? Math.max(4, Math.min(72, Math.round((size / PT_U) * 2) / 2)) : 11,
    ...(align && align !== 'left' ? { align } : {}),
    ...(key(FRAME_FILLS, fill) ? { fill: key(FRAME_FILLS, fill) } : {}),
    ...(stroke && stroke !== 'none' ? { border: true } : {}),
  };
}

/**
 * Zeichenrahmen in draw.io bearbeiten. Liefert den neuen Rahmen (Bilder als ein SVG, Texte mit neuer Lage)
 * – oder null (abgebrochen). `store(file)` legt das SVG ab wie andere Bilder (ohne: data:-URL).
 */
export async function drawioGroupToBlock(block, { store = (f) => window.appImageStore?.(f), title = 'Zeichenrahmen', page = {}, lockText = true } = {}) {
  const texts = (block.items?.length ? toCm(block).items : []).filter(isTextItem);
  const model = await groupModel(block, pageOf(page), { lockText });
  const r = await editInDrawio({ model, title, page, prepare: (xml) => splitGroupModel(xml, texts) });
  if (!r) return null;
  const { texts: moved = [], bounds } = r.keep || {};
  const items = moved.map(({ x, y, w, h, ...it }) => ({ ...it, x: x / U_CM, y: y / U_CM, w: w / U_CM, h: h / U_CM }));
  if (bounds && r.widthPx && r.heightPx) {
    let src = r.src;
    try {
      const stored = await store?.(svgFile(r.src, 'grafik.svg'));
      if (stored?.src) src = stored.src;
    } catch (_) { /* dann als data:-URL im Dokument */ }
    items.unshift({ src, alt: 'Grafik', x: bounds.x / U_CM, y: bounds.y / U_CM, w: r.widthPx / U_CM, h: r.heightPx / U_CM });
  }
  if (!items.length) return null;
  return fromCm(items, block);
}
