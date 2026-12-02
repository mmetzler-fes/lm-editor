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

/** Adresse des eigenen draw.io – oder null (dann gibt es keine Knöpfe). */
export const drawioAvailable = () => !!window.lmDrawio?.url;

// draw.io rechnet mit 100 Einheiten je Zoll (A4 = 827 × 1169), das Dokument mit CSS-Pixeln (96 je Zoll).
const U_CM = 100 / 2.54;
const CSS_TO_U = 100 / 96;
const A4 = { w: 827, h: 1169 };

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
function svgTextOf(dataUrl) {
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

/**
 * Teile eines SVG: jedes sichtbare Element der obersten Ebene mit seinem Rahmen (getBBox) – ein eigenes
 * kleines SVG je Teil. Nur bei 2–40 Teilen (sonst ein Ganzes: LibreOffice-Zeichnungen sind eine Gruppe).
 */
async function svgParts(svgText, show) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') return null;
  const kids = [...root.children].filter((c) => !/^(defs|style|metadata|title|desc|script)$/i.test(c.localName));
  if (kids.length < 2 || kids.length > 40) return null;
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
    const k = show.w / vbW; // viewBox-Einheiten → px im Dokument
    const defs = [...root.children].filter((c) => /^(defs|style)$/i.test(c.localName)).map((c) => new XMLSerializer().serializeToString(c)).join('');
    const ns = [...root.attributes].filter((a) => /^xmlns(:|$)/.test(a.name)).map((a) => ` ${a.name}="${a.value}"`).join('') || ' xmlns="http://www.w3.org/2000/svg"';
    const liveKids = [...live.children].filter((c) => !/^(defs|style|metadata|title|desc|script)$/i.test(c.localName));
    // Auf dem Bildschirm messen (mit allen Transformationen) und in Einheiten des viewBox umrechnen.
    live.setAttribute('width', String(show.w));
    live.setAttribute('height', String(show.h));
    const sr = live.getBoundingClientRect();
    if (!sr.width) return null;
    const u = vbW / sr.width;
    const parts = [];
    liveKids.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      const pad = 2 * u; // Strichbreite
      const x = vbX + (r.left - sr.left) * u - pad;
      const y = vbY + (r.top - sr.top) * u - pad;
      const w = r.width * u + 2 * pad;
      const h = r.height * u + 2 * pad;
      const own = new XMLSerializer().serializeToString(kids[i]);
      const svg = `<svg${ns} viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${defs}${own}</svg>`;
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

/** mxfile mit den Bildern als Elemente (x, y, w, h in draw.io-Einheiten), Seite A4 und Raster aus `page`. */
function modelOf(cells, page = pageOf()) {
  const body = cells.map((c, i) => `<mxCell id="lm${i + 2}" value="" style="${xmlEsc(imageStyle(c.src))}" vertex="1" parent="1"><mxGeometry x="${Math.round(c.x)}" y="${Math.round(c.y)}" width="${Math.max(1, Math.round(c.w))}" height="${Math.max(1, Math.round(c.h))}" as="geometry"/></mxCell>`).join('');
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
  let y = 0;
  for (const [i, data] of datas.entries()) {
    const nat = await sizeOf(data);
    const w = images[i].widthPx || nat.w;
    const h = (nat.h / nat.w) * w;
    const svg = svgTextOf(data);
    const own = svg && drawioModelOf(svg);
    const parts = svg && !own ? await svgParts(svg, { w, h }) : null;
    if (parts) parts.forEach((p) => cells.push({ ...p, y: p.y + y }));
    else cells.push({ src: data, x: 0, y, w, h });
    y += h + 10;
  }
  return modelOf(cells, page);
}

/**
 * Vollbild mit draw.io. `images`: Bilder, mit denen es losgeht ([] = leere Grafik).
 * Liefert das neue SVG als data:-URL samt Breite in px – oder null (abgebrochen).
 */
export async function editInDrawio({ images = [], title = 'Grafik', page = {} } = {}) {
  const base = window.lmDrawio?.url;
  if (!base) throw new Error('draw.io ist auf diesem Server nicht eingerichtet.');
  const xml = await startModel(images, pageOf(page));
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
      else if (msg.event === 'save') post({ action: 'export', format: 'xmlsvg', xml: msg.xml, spinKey: 'export', border: 4, background: '#ffffff', embedImages: true });
      else if (msg.event === 'export') {
        const data = String(msg.data || '');
        if (!/^data:image\/svg\+xml/i.test(data)) { finish(null); return; }
        // Breite des SVG in px – für die Breite im Dokument.
        const svg = svgTextOf(data) || '';
        const top = /<svg\b[^>]*>/i.exec(svg)?.[0] || '';
        const w = Number(/\swidth="([\d.]+)(px)?"/i.exec(top)?.[1]) || Number(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+)/i.exec(top)?.[1]) || null;
        const b64 = /;base64,/.test(data) ? data : `data:image/svg+xml;base64,${textToB64(svg)}`;
        finish({ src: b64, widthPx: w, widthCm: w ? Math.round((w / U_CM) * 10) / 10 : null });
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
