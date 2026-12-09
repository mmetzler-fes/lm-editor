// ==================== .odt LESEN (gemeinsamer Kern) ====================
//
// Eine Fassung für Browser (lm-editor, src/import/odt.js) und Server
// (LearningModules, src/core/interchange/odt/odt.ts lädt diese Datei über
// src/core/browser-module.ts). Deshalb: keine imports und nichts, was nur eine
// der beiden Welten hat (kein Buffer, btoa, TextEncoder, path). Das Auspacken
// des ZIP erledigt der Gastgeber und reicht ein Paket herein:
//
//   pkg.text(name)  → Inhalt eines Eintrags als Text (UTF-8) oder undefined
//   pkg.file(name)  → { size, base64 } eines Eintrags (Bilder) oder undefined
//
// Ergebnis ist HTML; daraus macht htmlToDocSpec (src/doc/docspec-html.js) das
// Dokument. Änderungen am Import gehören hierher – nie in die Gastgeber.

const extname = (p) => /\.[^./\\]*$/.exec(p)?.[0] ?? '';
const basename = (p, ext = '') => {
    const b = String(p).split(/[\\/]/).pop() ?? '';
    return ext && b.endsWith(ext) ? b.slice(0, -ext.length) : b;
};
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Text als UTF-8 in Base64 – ohne btoa/Buffer, damit es überall gleich läuft. */
function utf8Base64(text) {
    const bytes = [];
    for (const ch of String(text)) {
        const c = ch.codePointAt(0);
        if (c < 0x80) bytes.push(c);
        else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
        const n = (a << 16) | (b << 8) | c;
        out += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
    }
    return out;
}
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_m, e) => {
    if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? '';
});
function parseXml(xml) {
    const root = { name: '#root', attrs: {}, children: [] };
    const stack = [root];
    const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    let m;
    while ((m = token.exec(xml))) {
        const top = stack[stack.length - 1];
        if (m[1] !== undefined) {
            top.children.push(m[1]);
        }
        else if (m[3]) {
            if (m[2] === '/') {
                if (stack.length > 1)
                    stack.pop();
                continue;
            }
            const attrs = {};
            const attrRe = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
            let a;
            while ((a = attrRe.exec(m[4] || '')))
                attrs[a[1]] = decode(a[2] ?? a[3] ?? '');
            const node = { name: m[3], attrs, children: [] };
            top.children.push(node);
            if (m[5] !== '/')
                stack.push(node);
        }
        else if (m[6] !== undefined) {
            top.children.push(decode(m[6]));
        }
    }
    return root;
}
const elements = (n) => n.children.filter((c) => typeof c !== 'string');
const find = (n, name) => {
    for (const c of elements(n)) {
        if (c.name === name)
            return c;
        const deep = find(c, name);
        if (deep)
            return deep;
    }
    return undefined;
};
const textOf = (n) => typeof n === 'string' ? n : n.children.map(textOf).join('');
/** Text des Absatzes selbst – ohne den Text in verankerten Zeichnungen und Rahmen. */
const ownTextOf = (n) => typeof n === 'string' ? n : /^(draw|svg):/.test(n.name) ? '' : n.children.map(ownTextOf).join('');
// ---- Formatvorlagen ----
// Zeichenbreiten von Arial/Helvetica in 1/1000 em (Schriftmetrik; Liberation Sans und Arimo sind
// gleich breit). Die frühere Schätzung (Kleinbuchstaben 0,52 em) war 6–8 % zu schmal: Der Import
// packte zu viel in eine Zeile, im Browser lief der Text dann in Tabellen und Bilder daneben.
const ARIAL_W = {};
for (const [chars, w] of [
    [' !,./:;[\\]ft', 278],
    ['ijl', 222],
    ['I', 278],
    ['J', 500],
    ['()-`r', 333],
    ['"', 355],
    ["'", 191],
    ['*', 389],
    ['°', 400],
    ['^', 469],
    ['|', 260],
    ['{}', 334],
    ['cksvxyz', 500],
    ['abdeghnopqu0123456789äöü$#?_~€µ–', 556],
    ['ß', 611],
    ['+<=>×±', 584],
    ['L', 556],
    ['FTZ', 611],
    ['ABEKPSVXYÄ', 667],
    ['CDHNRUÜ', 722],
    ['GOQÖ', 778],
    ['mM', 833],
    ['%', 889],
    ['w', 722],
    ['W', 944],
    ['&', 667],
    ['@', 1015],
    ['—…', 1000],
    ['„“”‚‘’', 333],
    ['·•', 278],
])
    for (const ch of chars)
        ARIAL_W[ch] = w;
const SVG_FONT = "Arial, Helvetica, 'Liberation Sans', Arimo, sans-serif";
/** Breite in px – genug, um wie LibreOffice umzubrechen. Unbekannte Zeichen (Griechisch …) ≈ 0,6 em. */
export function textWidth(s, size, bold) {
    let em = 0;
    for (const ch of s)
        em += (ARIAL_W[ch] ?? (/[A-Z]/.test(ch) ? 667 : 600)) / 1000;
    return em * size * (bold ? 1.07 : 1);
}
/**
 * Eine Zeile auf `maxWidth` umbrechen: an Leerzeichen, nach „-“ und an weichen Trennstellen
 * (U+00AD, dort dann mit „-“). Ein Wort, das allein zu breit ist, bleibt ganz.
 */
export function wrapLine(text, size, bold, maxWidth) {
    const clean = (t) => t.replace(/\u00ad/g, '');
    if (!(maxWidth > 0) || textWidth(clean(text), size, bold) <= maxWidth)
        return [clean(text)];
    const pieces = text.split(/(?<=[ \-\u00ad])/);
    const out = [];
    let line = '';
    for (const piece of pieces) {
        const next = line + piece;
        const shown = clean(next).replace(/ +$/, '');
        if (line && textWidth(shown, size, bold) > maxWidth) {
            out.push(clean(line).replace(/ +$/, '') + (line.endsWith('\u00ad') ? '-' : ''));
            line = piece;
        }
        else
            line = next;
    }
    if (line)
        out.push(clean(line).replace(/ +$/, ''));
    return out;
}
const MONO_FONT_RE = /\b(mono|monospace|courier|consolas|menlo|monaco|typewriter|code|cousine|inconsolata)\b/i;
const CODE_STYLE_RE = /^(source text|quelltext|preformatted text|vorformatierter text|code|source code)$/i;
/** Name, unter dem die Standardvorlage für Zeichnungen geführt wird. */
const DEFAULT_GRAPHIC = '#default-graphic';
class Styles {
    styles = new Map();
    /** Listenvorlage → je Ebene nummeriert (ol) oder mit Aufzählungszeichen (ul). */
    lists = new Map();
    /** Bildfüllungen: Name → Pfad im Archiv (aus styles.xml). */
    fillImages = new Map();
    read(root) {
        if (!root)
            return;
        const visit = (n) => {
            if (n.name === 'style:style')
                this.readStyle(n);
            else if (n.name === 'style:default-style' && n.attrs['style:family'] === 'graphic') {
                this.readStyle({ ...n, attrs: { ...n.attrs, 'style:name': DEFAULT_GRAPHIC } });
            }
            else if (n.name === 'text:list-style')
                this.readList(n);
            else if (n.name === 'draw:fill-image') {
                if (n.attrs['draw:name'] && n.attrs['xlink:href'])
                    this.fillImages.set(n.attrs['draw:name'], n.attrs['xlink:href']);
            }
            else
                for (const c of elements(n))
                    visit(c);
        };
        visit(root);
    }
    readStyle(n) {
        const name = n.attrs['style:name'];
        if (!name)
            return;
        const info = {
            parent: n.attrs['style:parent-style-name'],
            displayName: n.attrs['style:display-name'] || name,
            listStyle: n.attrs['style:list-style-name'],
        };
        const tp = elements(n).find((c) => c.name === 'style:text-properties');
        if (tp) {
            const weight = tp.attrs['fo:font-weight'];
            if (weight)
                info.bold = weight === 'bold' || Number(weight) >= 600;
            const fstyle = tp.attrs['fo:font-style'];
            if (fstyle)
                info.italic = fstyle === 'italic' || fstyle === 'oblique';
            const ul = tp.attrs['style:text-underline-style'];
            if (ul)
                info.underline = ul !== 'none';
            const lt = tp.attrs['style:text-line-through-style'];
            if (lt)
                info.strike = lt !== 'none';
            const pos = tp.attrs['style:text-position'] || '';
            if (/^(super|\d)/.test(pos) && !/^0/.test(pos))
                info.position = 'super';
            if (/^(sub|-)/.test(pos))
                info.position = 'sub';
            const display = tp.attrs['text:display'];
            if (display)
                info.hidden = display === 'none';
            // Code: feste Zeichenbreite oder eine Festbreitenschrift; eine andere Schrift hebt es wieder auf.
            const font = `${tp.attrs['style:font-name'] || ''} ${tp.attrs['fo:font-family'] || ''}`.trim();
            if (tp.attrs['style:font-pitch'] === 'fixed' || MONO_FONT_RE.test(font))
                info.mono = true;
            else if (font)
                info.mono = false;
        }
        if (CODE_STYLE_RE.test(info.displayName || ''))
            info.mono = true;
        const gp = elements(n).find((c) => c.name === 'style:graphic-properties');
        if (gp) {
            const g = gp.attrs;
            if (g['draw:stroke'])
                info.stroke = g['draw:stroke'];
            if (g['svg:stroke-color'])
                info.strokeColor = g['svg:stroke-color'];
            if (g['svg:stroke-width'])
                info.strokeWidth = g['svg:stroke-width'];
            if (g['draw:fill'])
                info.fill = g['draw:fill'];
            if (g['draw:fill-color'])
                info.fillColor = g['draw:fill-color'];
            if (g['draw:marker-start'] !== undefined)
                info.markerStart = g['draw:marker-start'];
            if (g['draw:marker-end'] !== undefined)
                info.markerEnd = g['draw:marker-end'];
            if (g['draw:fill-image-name'])
                info.fillImage = g['draw:fill-image-name'];
            if (g['fo:clip'])
                info.clip = g['fo:clip'];
            if (g['fo:border'])
                info.border = g['fo:border'];
            if (g['fo:background-color'])
                info.background = g['fo:background-color'];
            if (g['draw:textarea-vertical-align'])
                info.textVAlign = g['draw:textarea-vertical-align'];
            if (g['draw:textarea-horizontal-align'])
                info.textHAlign = g['draw:textarea-horizontal-align'];
            const pad = g['fo:padding-left'] || g['fo:padding'];
            if (pad)
                info.padding = pad;
            if (g['style:wrap'])
                info.wrap = g['style:wrap'];
        }
        if (tp?.attrs['fo:color'])
            info.fontColor = tp.attrs['fo:color'];
        if (tp?.attrs['fo:font-size'] && !/%$/.test(tp.attrs['fo:font-size']))
            info.fontSize = tp.attrs['fo:font-size'];
        const pp = elements(n).find((c) => c.name === 'style:paragraph-properties');
        const align = pp?.attrs['fo:text-align'];
        if (align) {
            info.align = align === 'center' ? 'center' : align === 'end' || align === 'right' ? 'right'
                : align === 'justify' ? 'justify' : 'left';
        }
        const cp = elements(n).find((c) => c.name === 'style:table-column-properties');
        if (cp?.attrs['style:column-width'])
            info.columnWidth = cp.attrs['style:column-width'];
        const rp = elements(n).find((c) => c.name === 'style:table-row-properties');
        const height = rp?.attrs['style:row-height'] || rp?.attrs['style:min-row-height'];
        if (height)
            info.rowHeight = height;
        const tcp = elements(n).find((c) => c.name === 'style:table-cell-properties');
        if (tcp) {
            const b = tcp.attrs['fo:border'] || tcp.attrs['fo:border-top'] || tcp.attrs['fo:border-bottom'] || tcp.attrs['fo:border-left'] || tcp.attrs['fo:border-right'];
            if (b)
                info.cellBorder = b;
            // Oben und unten ohne Rand: Trennspalte zwischen Tabellen (splitTable).
            const none = (v) => /^(none|hidden|0)/.test(String(v || '').trim());
            if (none(tcp.attrs['fo:border-top'] ?? tcp.attrs['fo:border']) && none(tcp.attrs['fo:border-bottom'] ?? tcp.attrs['fo:border']))
                info.cellOpenVertical = true;
        }
        this.styles.set(name, { ...this.styles.get(name), ...info });
    }
    readList(n) {
        const name = n.attrs['style:name'];
        if (!name)
            return;
        const levels = new Map();
        for (const c of elements(n)) {
            const level = Number(c.attrs['text:level'] || 1);
            if (c.name === 'text:list-level-style-number') {
                // Ohne Zahlenformat ist die "Nummerierung" leer – dann eher eine Liste ohne Zeichen.
                levels.set(level, c.attrs['style:num-format'] ? 'ol' : 'ul');
            }
            else
                levels.set(level, 'ul');
        }
        this.lists.set(name, levels);
    }
    /** Eigenschaft mit Vererbung über die Elternvorlagen. */
    prop(name, key) {
        const seen = new Set();
        while (name && !seen.has(name)) {
            seen.add(name);
            const s = this.styles.get(name);
            if (!s)
                return undefined;
            if (s[key] !== undefined)
                return s[key];
            name = s.parent;
        }
        return undefined;
    }
    /** Eigenschaft einer Zeichnung, notfalls aus der Standardvorlage für Grafiken. */
    graphic(name, key) {
        return this.prop(name, key) ?? this.prop(DEFAULT_GRAPHIC, key);
    }
    /** Heißt die Vorlage (oder eine Elternvorlage) so? */
    inherits(name, pattern) {
        const seen = new Set();
        while (name && !seen.has(name)) {
            seen.add(name);
            if (pattern.test(name) || pattern.test(this.styles.get(name)?.displayName || ''))
                return true;
            name = this.styles.get(name)?.parent;
        }
        return false;
    }
    /** Pfad des Bildes einer Bildfüllung. */
    fillImage(name) {
        return name ? this.fillImages.get(name) : undefined;
    }
    listType(listStyle, level) {
        return this.lists.get(listStyle || '')?.get(level) || 'ul';
    }
}
// ---- Umwandlung ----
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const IMAGE_TYPES = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
};
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 20 * 1024 * 1024;
/** Länge wie "8.5cm", "3in" oder "120pt" in CSS-Pixel. */
const BESIDE_OPEN = '<!--lm-beside-->';
const BESIDE_CLOSE = '<!--/lm-beside-->';
/** Ende (Index hinter dem schließenden Tag) des Elements, das bei `start` beginnt – oder -1. */
function elementEnd(s, start) {
    const tag = /^<([a-z0-9]+)/i.exec(s.slice(start))?.[1];
    if (!tag)
        return -1;
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
    re.lastIndex = start;
    let depth = 0;
    for (let m = re.exec(s); m; m = re.exec(s)) {
        if (m[1]) {
            if (--depth === 0)
                return re.lastIndex;
        }
        else if (!m[0].endsWith('/>'))
            depth++;
    }
    return -1;
}
/**
 * Textrahmen, die schmal neben dem Text standen (z. B. eine Wertetabelle neben
 * der Schaltung), hängen am Absatz davor – meist der Überschrift. Im Blatt
 * folgen sie dem Block, neben dem sie standen; über eine Überschrift hinweg
 * wandern sie nicht.
 */
function placeBeside(html) {
    let out = html;
    let from = 0;
    for (;;) {
        const a = out.indexOf(BESIDE_OPEN, from);
        if (a < 0)
            break;
        const b = out.indexOf(BESIDE_CLOSE, a);
        if (b < 0)
            break;
        const chunk = out.slice(a + BESIDE_OPEN.length, b);
        const rest = out.slice(b + BESIDE_CLOSE.length);
        const next = /^\s*(?:<p data-empty="1"><br><\/p>\s*)*(?=<(p|div|table|ul|ol|figure)\b)/i.exec(rest);
        const end = next ? elementEnd(rest, next[0].length) : -1;
        if (end > 0) {
            out = out.slice(0, a) + rest.slice(0, end) + chunk + rest.slice(end);
            from = a + end + chunk.length;
        }
        else {
            out = out.slice(0, a) + chunk + rest;
            from = a + chunk.length;
        }
    }
    return out;
}
/** Länge in cm, auf 0,1 gerundet – null ohne brauchbare Angabe. */
function lengthCm(value) {
    const m = /^([\d.]+)\s*(cm|mm|in|pt|pc|px)$/.exec(String(value || '').trim());
    const cm = m ? parseFloat(m[1]) * ({ cm: 1, mm: 0.1, in: 2.54, pt: 2.54 / 72, pc: 2.54 / 6, px: 2.54 / 96 }[m[2]] ?? 1) : 0;
    return cm > 0 ? Math.round(cm * 10) / 10 : null;
}
/** Wie toPx, auch negativ (Lage links oder über der Seite); ohne Angabe 0. */
const signedPx = (v) => {
    const t = String(v ?? '').trim();
    return t.startsWith('-') ? -(toPx(t.slice(1)) ?? 0) : toPx(t) ?? 0;
};
/**
 * Punkt (px) durch eine ODF-Transformation ("rotate (0.5) translate (2cm 1cm)")
 * – Schritte in Leserichtung, Drehwinkel gegen den Uhrzeigersinn.
 */
function odfPoint(t, x, y) {
    for (const m of (t || '').matchAll(/(rotate|translate|scale)\s*\(([^)]*)\)/g)) {
        const args = m[2].trim().split(/[\s,]+/);
        if (m[1] === 'rotate') {
            const a = -parseFloat(args[0]) || 0;
            [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
        }
        else if (m[1] === 'translate') {
            x += signedPx(args[0]);
            y += signedPx(args[1]);
        }
        else {
            x *= parseFloat(args[0]) || 1;
            y *= parseFloat(args[1] ?? args[0]) || 1;
        }
    }
    return [x, y];
}
// ---- Zugeschnittene Bilder (fo:clip) ----
// LibreOffice speichert das ganze Bild und dazu den Rand, der weggeschnitten ist:
// fo:clip="rect(oben, rechts, unten, links)" in cm, gemessen an der Originalgröße
// des Bilds (Pixel und Auflösung der Datei, ohne Angabe 96 dpi). Der sichtbare Rest
// füllt den Rahmen (svg:width × svg:height), auch verzerrt.
// Ergebnis: ein SVG mit dem Bild darin und dem Ausschnitt als viewBox.

const B64_INDEX = Object.fromEntries([...B64].map((c, i) => [c, i]));

/** Die ersten Bytes aus Base64 (für den Bildkopf genügt der Anfang). */
function base64Head(b64, maxBytes = 256 * 1024) {
  const chars = b64.slice(0, Math.ceil(maxBytes / 3) * 4).replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((chars.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < chars.length; i += 4) {
    const n = (B64_INDEX[chars[i]] << 18) | (B64_INDEX[chars[i + 1]] << 12) | ((B64_INDEX[chars[i + 2]] ?? 0) << 6) | (B64_INDEX[chars[i + 3]] ?? 0);
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/** Pixel und Auflösung (dpi) eines PNG oder JPEG; sonst null. */
function imageGeometry(bytes) {
  const u16 = (i) => (bytes[i] << 8) | bytes[i + 1];
  const u32 = (i) => ((bytes[i] << 24) >>> 0) + ((bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]);
  // PNG: IHDR, dann ggf. pHYs (Pixel je Meter).
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const r = { width: u32(16), height: u32(20), dpiX: 96, dpiY: 96 };
    for (let i = 8; i + 8 < bytes.length;) {
      const len = u32(i);
      const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
      if (type === 'pHYs' && bytes[i + 16] === 1) {
        const x = u32(i + 8);
        const y = u32(i + 12);
        if (x && y) { r.dpiX = x * 0.0254; r.dpiY = y * 0.0254; }
      }
      if (type === 'IDAT' || type === 'IEND') break;
      i += 12 + len;
    }
    return r.width && r.height ? r : null;
  }
  // JPEG: JFIF-Dichte (APP0) und Größe aus dem SOF-Segment.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let dpiX = 96;
    let dpiY = 96;
    for (let i = 2; i + 9 < bytes.length;) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = u16(i + 2);
      if (marker === 0xe0 && String.fromCharCode(...bytes.slice(i + 4, i + 8)) === 'JFIF') {
        const unit = bytes[i + 11];
        const x = u16(i + 12);
        const y = u16(i + 14);
        if (x && y && unit === 1) { dpiX = x; dpiY = y; }
        if (x && y && unit === 2) { dpiX = x * 2.54; dpiY = y * 2.54; }
      }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        const height = u16(i + 5);
        const width = u16(i + 7);
        return width && height ? { width, height, dpiX, dpiY } : null;
      }
      if (marker === 0xda) break;
      i += 2 + len;
    }
  }
  return null;
}

const cmOf = (v) => {
  const m = /^(-?\d+(?:\.\d+)?)(cm|mm|in|pt|px)?$/.exec(String(v).trim());
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  return { cm: n, mm: n / 10, in: n * 2.54, pt: (n / 72) * 2.54, px: (n / 96) * 2.54 }[m[2] || 'cm'];
};

/** fo:clip="rect(o, r, u, l)" → Rand in cm, null ohne Zuschnitt. */
function parseClip(clip) {
  const m = /^rect\(\s*([^,\s]+)[,\s]+([^,\s]+)[,\s]+([^,\s]+)[,\s]+([^,\s)]+)\s*\)$/.exec(String(clip || '').trim());
  if (!m) return null;
  const [top, right, bottom, left] = m.slice(1).map((v) => (v === 'auto' ? 0 : cmOf(v)));
  if (![top, right, bottom, left].every(Number.isFinite)) return null;
  if (top <= 0.005 && right <= 0.005 && bottom <= 0.005 && left <= 0.005) return null;
  return { top, right, bottom, left };
}

/**
 * Zugeschnittenes Bild als SVG-Text: `mime`/`b64` das Originalbild, `clip` aus parseClip,
 * `frameW`/`frameH` die Größe des Rahmens in px. null, wenn sich nichts sinnvoll schneiden lässt.
 */
function clippedSvg(mime, b64, clip, frameW, frameH) {
  const geo = imageGeometry(base64Head(b64));
  if (!geo || !clip) return null;
  const px = (cm, dpi) => (cm / 2.54) * dpi;
  const l = px(clip.left, geo.dpiX);
  const t = px(clip.top, geo.dpiY);
  const w = geo.width - l - px(clip.right, geo.dpiX);
  const h = geo.height - t - px(clip.bottom, geo.dpiY);
  if (!(w > 1 && h > 1)) return null;
  const r = (n) => Math.round(n * 100) / 100;
  const fw = frameW || r(w);
  const fh = frameH || r(h);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${r(fw)}" height="${r(fh)}"`
    + ` viewBox="${r(l)} ${r(t)} ${r(w)} ${r(h)}" preserveAspectRatio="none">`
    + `<image width="${geo.width}" height="${geo.height}" preserveAspectRatio="none" xlink:href="data:${mime};base64,${b64}"/></svg>`;
}

/**
 * Klein genug für ein Bild im Text: Zeichen, Formelbild, Schaltzeichen (bis 1,2 cm hoch oder
 * bis 4 × 2,5 cm). Größere Bilder neben Text werden eigene Bausteine (sonst sprengen sie die Zeile).
 */
function smallImage(tag) {
    const w = Number(/\swidth="(\d+(?:\.\d+)?)"/.exec(tag)?.[1]) || 0;
    const h = Number(/\sdata-h="(\d+(?:\.\d+)?)"/.exec(tag)?.[1]) || 0;
    const cm = 96 / 2.54;
    if (!w)
        return false;
    if (!h)
        return w <= 3 * cm;
    return h <= 1.2 * cm || (w <= 4 * cm && h <= 2.5 * cm);
}
function toPx(value) {
    const m = /^([\d.]+)\s*(cm|mm|in|pt|pc|px)?$/.exec(String(value || '').trim());
    if (!m)
        return null;
    const n = parseFloat(m[1]);
    const factor = { cm: 37.8, mm: 3.78, in: 96, pt: 96 / 72, pc: 16, px: 1 }[m[2] || 'px'] ?? 1;
    return Math.round(n * factor);
}
const SKIP = new Set([
    'text:sequence-decls', 'text:variable-decls', 'text:user-field-decls', 'office:forms',
    'text:tracked-changes', 'text:soft-page-break', 'text:bookmark', 'text:bookmark-start',
    'text:bookmark-end', 'text:reference-mark', 'text:reference-mark-start', 'text:reference-mark-end',
    'office:annotation', 'office:annotation-end', 'text:note', 'text:table-of-content',
    'text:alphabetical-index', 'text:illustration-index', 'text:table-index', 'text:bibliography',
    'table:table-column', 'table:table-columns', 'table:table-column-group', 'svg:title', 'svg:desc',
]);
const DRAWINGS = new Set([
    'draw:g', 'draw:custom-shape', 'draw:line', 'draw:polygon', 'draw:polyline', 'draw:rect',
    'draw:ellipse', 'draw:circle', 'draw:path', 'draw:connector', 'draw:measure', 'draw:control',
]);
// ---- Zeichnungen als SVG ----
/**
 * Wandelt Zeichnungselemente (Linien, Rechtecke, Ellipsen, Polygone,
 * Pfade, Verbinder, einfache Formen, Gruppen) in ein SVG-Bild.
 *
 * Alle Zeichnungen eines Absatzes landen in einem gemeinsamen Bild, damit
 * ihre Lage zueinander erhalten bleibt – zusammen mit den frei verankerten
 * Bildern und Textrahmen desselben Absatzes (Beschriftungen auf einem Foto,
 * Schrittkästen in einem Ablaufplan). Bildfüllungen werden als Bild unter
 * die Form gelegt, Textrahmen behalten Rand, Hintergrund und Ausrichtung.
 *
 * Formen aus der Formen-Palette (Sterne, Sprechblasen …) werden nur
 * übernommen, wenn ihr Umriss ohne Formeln beschrieben ist; sonst
 * erscheinen sie als Rechteck bzw. Ellipse mit ihrem Text.
 */
class DrawingSvg {
    styles;
    imageData;
    parts = [];
    markers = new Map();
    minX = Infinity;
    minY = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
    shapes = 0;
    constructor(styles, imageData) {
        this.styles = styles;
        this.imageData = imageData;
    }
    grow(x, y) {
        this.minX = Math.min(this.minX, x);
        this.minY = Math.min(this.minY, y);
        this.maxX = Math.max(this.maxX, x);
        this.maxY = Math.max(this.maxY, y);
    }
    /** ODF-Transformation ("rotate (0.5) translate (2cm 1cm)") als SVG-Attribut. */
    transform(n) {
        const t = n.attrs['draw:transform'];
        if (!t)
            return { attr: '', dx: 0, dy: 0 };
        const ops = [];
        let dx = 0;
        let dy = 0;
        for (const m of t.matchAll(/(rotate|translate|scale|skewX|skewY)\s*\(([^)]*)\)/g)) {
            const args = m[2].trim().split(/[\s,]+/);
            if (m[1] === 'rotate')
                ops.push(`rotate(${(-parseFloat(args[0]) * 180) / Math.PI})`);
            else if (m[1] === 'translate') {
                const x = toPx(args[0]) ?? 0;
                const y = toPx(args[1] ?? '0') ?? 0;
                dx += x;
                dy += y;
                ops.push(`translate(${x} ${y})`);
            }
            else if (m[1] === 'scale')
                ops.push(`scale(${parseFloat(args[0])} ${parseFloat(args[1] ?? args[0])})`);
        }
        // ODF wendet die Schritte in Leserichtung an, SVG von rechts nach links.
        return { attr: ops.length ? ` transform="${ops.reverse().join(' ')}"` : '', dx, dy };
    }
    paint(n, closed) {
        const style = n.attrs['draw:style-name'];
        const g = (k) => this.styles.graphic(style, k);
        const stroke = g('stroke') === 'none' ? 'none' : g('strokeColor') || '#3465a4';
        const width = Math.max(1, toPx(g('strokeWidth') || '0') || 1);
        const dash = g('stroke') === 'dash' ? ' stroke-dasharray="6 4"' : '';
        const fill = !closed || g('fill') === 'none' || g('fill') === 'bitmap' || g('fill') === 'gradient' && !g('fillColor') ? 'none'
            : g('fillColor') || '#729fcf';
        let markers = '';
        if (stroke !== 'none') {
            if (g('markerEnd'))
                markers += ` marker-end="url(#${this.marker(stroke)})"`;
            if (g('markerStart'))
                markers += ` marker-start="url(#${this.marker(stroke)})"`;
        }
        return `stroke="${esc(stroke)}" stroke-width="${width}" fill="${esc(fill)}"${dash}${markers}`;
    }
    marker(color) {
        let id = this.markers.get(color);
        if (!id) {
            id = `a${this.markers.size}`;
            this.markers.set(color, id);
        }
        return id;
    }
    box(n) {
        return {
            x: toPx(n.attrs['svg:x']) ?? 0,
            y: toPx(n.attrs['svg:y']) ?? 0,
            // Mitwachsende Textrahmen haben oft nur eine Mindestgröße.
            w: toPx(n.attrs['svg:width']) ?? toPx(n.attrs['fo:min-width']) ?? 0,
            h: toPx(n.attrs['svg:height']) ?? toPx(n.attrs['fo:min-height']) ?? 0,
        };
    }
    /**
     * Bildfüllung einer Form: das Bild in ihrem Rahmen, darüber zeichnet die
     * Form selbst nur noch ihren Umriss. Für nicht rechteckige Formen ist das
     * eine Näherung – in Arbeitsblättern sind es praktisch immer Rechtecke.
     */
    bitmap(n, b, tr) {
        const style = n.attrs['draw:style-name'];
        if (this.styles.graphic(style, 'fill') !== 'bitmap')
            return '';
        const href = this.styles.fillImage(this.styles.graphic(style, 'fillImage'));
        const data = href ? this.imageData(href) : null;
        return data
            ? `<image href="${data}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" preserveAspectRatio="none"${tr}/>`
            : '';
    }
    /** Zeilen eines Absatzes: Zeilenumbrüche, Tabs und Leerzeichen wie im Dokument. */
    lineText(p) {
        const walk = (n) => {
            if (typeof n === 'string')
                return n.replace(/\s+/g, ' ');
            if (n.name === 'text:line-break')
                return '\n';
            if (n.name === 'text:tab')
                return '    ';
            if (n.name === 'text:s')
                return ' '.repeat(Math.min(Number(n.attrs['text:c'] || 1), 20));
            if (DRAWINGS.has(n.name) || n.name === 'draw:frame')
                return '';
            return n.children.map(walk).join('');
        };
        return walk(p).split('\n');
    }
    /** Schriftgröße eines Absatzes (oder seines ersten Abschnitts) in px. */
    fontSize(p, fallback) {
        const own = toPx(this.styles.prop(p.attrs['text:style-name'], 'fontSize'));
        if (own)
            return own;
        const span = elements(p).find((c) => c.name === 'text:span' && this.styles.prop(c.attrs['text:style-name'], 'fontSize'));
        return toPx(this.styles.prop(span?.attrs['text:style-name'], 'fontSize')) || fallback;
    }
    /**
     * Text in einer Form oder einem Textrahmen. Ausrichtung, Schriftgröße,
     * Fettdruck und Farbe kommen aus den Absatzvorlagen; ohne Angabe gelten
     * die Vorgaben des Aufrufers (Formen: mittig, Textrahmen: oben links).
     */
    textBlock(container, b, tr, opts) {
        const paras = elements(container).filter((c) => c.name === 'text:p' || c.name === 'text:h');
        const lines = [];
        for (const p of paras) {
            const style = p.attrs['text:style-name'];
            const size = this.fontSize(p, 14.7);
            const align = this.styles.prop(style, 'align') || opts.h;
            const span = elements(p).find((c) => c.name === 'text:span');
            const bold = !!(this.styles.prop(style, 'bold') || this.styles.prop(span?.attrs['text:style-name'], 'bold'));
            const color = this.styles.prop(style, 'fontColor') || this.styles.prop(span?.attrs['text:style-name'], 'fontColor') || opts.color || '#000000';
            // Umbrechen wie LibreOffice: an Leerzeichen, nach Bindestrichen und weichen Trennstellen.
            for (const text of this.lineText(p)) {
                for (const part of wrapLine(text.replace(/\s+$/, ''), size, bold, b.w - 2 * opts.pad))
                    lines.push({ text: part, size, align, bold, color });
            }
        }
        // Leerzeilen am Ende fallen weg; die am Anfang sind oft gewollter Abstand.
        while (lines.length && !lines[lines.length - 1].text.trim())
            lines.pop();
        if (!lines.length)
            return '';
        const total = lines.reduce((sum, l) => sum + l.size * 1.2, 0);
        let y = opts.v === 'bottom' ? b.y + b.h - opts.pad - total
            : opts.v === 'top' ? b.y + opts.pad
                : b.y + b.h / 2 - total / 2;
        let out = '';
        for (const l of lines) {
            y += l.size * 1.2;
            if (!l.text.trim())
                continue;
            const x = l.align === 'center' ? b.x + b.w / 2 : l.align === 'right' ? b.x + b.w - opts.pad : b.x + opts.pad;
            const anchor = l.align === 'center' ? 'middle' : l.align === 'right' ? 'end' : 'start';
            out += `<text x="${x.toFixed(1)}" y="${(y - l.size * 0.28).toFixed(1)}" font-family="${SVG_FONT}"` +
                ` font-size="${l.size.toFixed(1)}"${l.bold ? ' font-weight="bold"' : ''} fill="${esc(l.color)}"` +
                ` text-anchor="${anchor}" xml:space="preserve"${tr}>${esc(l.text)}</text>`;
        }
        return out;
    }
    /** Text in einer Form – standardmäßig mittig, sofern die Form nichts anderes sagt. */
    label(n, b, tr) {
        const style = n.attrs['draw:style-name'];
        const h = this.styles.graphic(style, 'textHAlign');
        return this.textBlock(n, b, tr, {
            h: h === 'left' ? 'left' : h === 'right' ? 'right' : 'center',
            v: this.styles.graphic(style, 'textVAlign') || 'middle',
            pad: toPx(this.styles.graphic(style, 'padding')) ?? 5,
            color: this.styles.graphic(n.attrs['draw:text-style-name'], 'fontColor'),
        });
    }
    /** Textrahmen: Rand und Hintergrund wie im Dokument, Text oben links. */
    textFrame(n, box, b, tr) {
        const style = n.attrs['draw:style-name'];
        const g = (k) => this.styles.graphic(style, k);
        const border = /([\d.]+\s*(?:pt|cm|mm|in|px))\s+(solid|dashed|dotted|double)\s+(#[0-9a-f]{6})/i.exec(g('border') || '');
        const bg = g('fill') === 'solid' ? g('fillColor') : g('background') && g('background') !== 'transparent' ? g('background') : '';
        let out = this.bitmap(n, b, tr);
        if (border || bg) {
            const sw = border ? Math.max(1, toPx(border[1]) || 1) : 0;
            out += `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${esc(bg || 'none')}"` +
                `${border ? ` stroke="${esc(border[3])}" stroke-width="${sw}"${border[2] === 'dashed' ? ' stroke-dasharray="6 4"' : ''}` : ''}${tr}/>`;
        }
        return out + this.textBlock(box, b, tr, {
            h: 'left',
            v: g('textVAlign') || 'top',
            pad: toPx(g('padding')) ?? 2,
        });
    }
    /** Punkte einer viewBox auf den Rahmen der Form umrechnen. */
    fit(n, b) {
        const vb = (n.attrs['svg:viewBox'] || '').trim().split(/[\s,]+/).map(Number);
        const [vx, vy, vw, vh] = vb.length === 4 && vb[2] && vb[3] ? vb : [0, 0, b.w || 1, b.h || 1];
        return { sx: (b.w || vw) / vw, sy: (b.h || vh) / vh, vx, vy };
    }
    add(n) {
        const t = this.transform(n);
        const b = this.box(n);
        // Für den Rahmen des Bildes zählt die verschobene Lage; die Drehung
        // wird dabei nicht nachgerechnet – etwas Rand fängt das auf.
        const ox = b.x + t.dx;
        const oy = b.y + t.dy;
        switch (n.name) {
            case 'draw:g': {
                let any = false;
                for (const c of elements(n))
                    any = this.add(c) || any;
                return any;
            }
            case 'draw:line':
            case 'draw:connector': {
                const x1 = toPx(n.attrs['svg:x1']) ?? 0;
                const y1 = toPx(n.attrs['svg:y1']) ?? 0;
                const x2 = toPx(n.attrs['svg:x2']) ?? 0;
                const y2 = toPx(n.attrs['svg:y2']) ?? 0;
                this.grow(x1 + t.dx, y1 + t.dy);
                this.grow(x2 + t.dx, y2 + t.dy);
                this.parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${this.paint(n, false)}${t.attr}/>`);
                this.parts.push(this.label(n, { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }, t.attr));
                break;
            }
            case 'draw:rect': {
                const r = toPx(n.attrs['draw:corner-radius']) ?? 0;
                this.parts.push(this.bitmap(n, b, t.attr));
                this.parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"${r ? ` rx="${r}"` : ''} ${this.paint(n, true)}${t.attr}/>`);
                this.parts.push(this.label(n, b, t.attr));
                break;
            }
            case 'draw:ellipse':
            case 'draw:circle':
                this.parts.push(this.bitmap(n, b, t.attr));
                this.parts.push(`<ellipse cx="${b.x + b.w / 2}" cy="${b.y + b.h / 2}" rx="${b.w / 2}" ry="${b.h / 2}" ${this.paint(n, true)}${t.attr}/>`);
                this.parts.push(this.label(n, b, t.attr));
                break;
            case 'draw:polygon':
            case 'draw:polyline': {
                const f = this.fit(n, b);
                const pts = (n.attrs['draw:points'] || '').trim().split(/\s+/).map((p) => p.split(',').map(Number))
                    .filter((p) => p.length === 2 && p.every(Number.isFinite))
                    .map(([px, py]) => `${b.x + (px - f.vx) * f.sx},${b.y + (py - f.vy) * f.sy}`)
                    .join(' ');
                const closed = n.name === 'draw:polygon';
                if (closed)
                    this.parts.push(this.bitmap(n, b, t.attr));
                this.parts.push(`<${closed ? 'polygon' : 'polyline'} points="${pts}" ${this.paint(n, closed)}${t.attr}/>`);
                break;
            }
            case 'draw:path': {
                const f = this.fit(n, b);
                const d = n.attrs['svg:d'] || '';
                const closed = /z\s*$/i.test(d.trim());
                if (closed)
                    this.parts.push(this.bitmap(n, b, t.attr));
                this.parts.push(`<path d="${esc(d)}" vector-effect="non-scaling-stroke" ${this.paint(n, closed)}` +
                    ` transform="${t.attr ? t.attr.slice(12, -1) + ' ' : ''}translate(${b.x} ${b.y}) scale(${f.sx} ${f.sy}) translate(${-f.vx} ${-f.vy})"/>`);
                break;
            }
            case 'draw:custom-shape': {
                const geo = elements(n).find((c) => c.name === 'draw:enhanced-geometry');
                const type = geo?.attrs['draw:type'] || '';
                const path = geo?.attrs['draw:enhanced-path'] || '';
                this.parts.push(this.bitmap(n, b, t.attr));
                // Umriss ohne Formeln ($, ?) und nur mit einfachen Befehlen: direkt übernehmen.
                if (geo && path && !/[?$]/.test(path) && /^[\sMLCZNFS\d.,-]+$/.test(path)) {
                    const f = this.fit(geo, b);
                    const noFill = /F/.test(path);
                    const d = path.replace(/[NFS]/g, ' ').trim();
                    this.parts.push(`<path d="${esc(d)}" vector-effect="non-scaling-stroke" ${this.paint(n, !noFill)}` +
                        ` transform="${t.attr ? t.attr.slice(12, -1) + ' ' : ''}translate(${b.x} ${b.y}) scale(${f.sx} ${f.sy}) translate(${-f.vx} ${-f.vy})"/>`);
                }
                else if (/ellipse|circle|ring/i.test(type)) {
                    this.parts.push(`<ellipse cx="${b.x + b.w / 2}" cy="${b.y + b.h / 2}" rx="${b.w / 2}" ry="${b.h / 2}" ${this.paint(n, true)}${t.attr}/>`);
                }
                else {
                    const r = /round/i.test(type) ? Math.min(b.w, b.h) / 6 : 0;
                    this.parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"${r ? ` rx="${r}"` : ''} ${this.paint(n, true)}${t.attr}/>`);
                }
                this.parts.push(this.label(n, b, t.attr));
                break;
            }
            case 'draw:frame': {
                // Mehrere draw:image: das erste lesbare (z. B. PNG-Ersatz für eine SVM-Grafik).
                let data = null;
                for (const img of elements(n).filter((c) => c.name === 'draw:image')) {
                    data = this.imageData(img.attrs['xlink:href'] || '');
                    if (data)
                        break;
                }
                if (data) {
                    this.parts.push(`<image href="${data}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" preserveAspectRatio="none"${t.attr}/>`);
                }
                else {
                    const box = elements(n).find((c) => c.name === 'draw:text-box');
                    if (!box)
                        return false;
                    this.parts.push(this.textFrame(n, box, b, t.attr));
                }
                break;
            }
            default:
                return false;
        }
        if (n.name !== 'draw:line' && n.name !== 'draw:connector') {
            if (/rotate/.test(n.attrs['draw:transform'] || '')) {
                // Gedreht (z. B. ein hochkant gestelltes Foto): alle vier Ecken zählen.
                for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
                    this.grow(...odfPoint(n.attrs['draw:transform'], px, py));
                }
            }
            else {
                this.grow(ox, oy);
                this.grow(ox + b.w, oy + b.h);
            }
        }
        this.shapes++;
        return true;
    }
    /** Das fertige Bild als <img>, oder '' wenn nichts darzustellen war. */
    toImg() {
        if (!this.shapes || !Number.isFinite(this.minX))
            return '';
        const pad = 12;
        const x = Math.floor(this.minX - pad);
        const y = Math.floor(this.minY - pad);
        const w = Math.ceil(this.maxX - this.minX + 2 * pad);
        const h = Math.ceil(this.maxY - this.minY + 2 * pad);
        const defs = [...this.markers].map(([color, id]) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
            `<path d="M0,0L10,5L0,10z" fill="${esc(color)}"/></marker>`).join('');
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">` +
            (defs ? `<defs>${defs}</defs>` : '') + fitTextToEdges(this.parts.join('')) + '</svg>';
        return `<img src="data:image/svg+xml;base64,${utf8Base64(svg)}" alt="Zeichnung" width="${w}">`;
    }
}
/**
 * Eine Zeile darf nicht über die nächste senkrechte Kante rechts von ihr laufen (Linie, Rahmen,
 * Tabellenrand auf ihrer Höhe). Solche Zeilen bekommen `textLength` – der Browser setzt sie dann
 * genau so breit, mit welcher Schrift auch immer (Ersatzschrift, PDF-Import mit zu breiten
 * Rahmen). Müsste eine Zeile um mehr als 30 % schrumpfen, liegt sie mit Absicht auf der Linie
 * (Beschriftung) und bleibt, wie sie ist. Gedrehte Teile (transform) zählen nicht mit.
 */
function fitTextToEdges(body) {
    const edges = [];
    for (const m of body.matchAll(/<line x1="([\d.-]+)" y1="([\d.-]+)" x2="([\d.-]+)" y2="([\d.-]+)"([^>]*)\/>/g)) {
        if (/transform=/.test(m[5]) || Math.abs(+m[1] - +m[3]) > 1.5 || Math.abs(+m[2] - +m[4]) < 10) continue;
        edges.push({ x: +m[1], y1: Math.min(+m[2], +m[4]), y2: Math.max(+m[2], +m[4]) });
    }
    for (const m of body.matchAll(/<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"([^>]*)\/>/g)) {
        if (/transform=/.test(m[5]) || /stroke="none"/.test(m[5]) || +m[4] < 10) continue;
        edges.push({ x: +m[1], y1: +m[2], y2: +m[2] + +m[4] }, { x: +m[1] + +m[3], y1: +m[2], y2: +m[2] + +m[4] });
    }
    if (!edges.length) return body;
    return body.replace(/<text x="([\d.-]+)" y="([\d.-]+)"([^>]*)>([^<]*)<\/text>/g, (all, xs, ys, attrs, text) => {
        if (/transform=|textLength=/.test(attrs) || !/text-anchor="start"/.test(attrs)) return all;
        const size = Number(/font-size="([\d.]+)"/.exec(attrs)?.[1] || 0);
        if (!size || !text.trim()) return all;
        const x = +xs; const y = +ys;
        const plain = text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
        const w = textWidth(plain.replace(/ +$/, ''), size, /font-weight="bold"/.test(attrs));
        // Nächste Kante rechts vom Zeilenanfang auf Höhe der Zeile (Grundlinie bis Oberlänge)
        const right = edges.filter((e) => e.x > x + 2 && e.y1 < y && e.y2 > y - size * 0.7).reduce((m, e) => Math.min(m, e.x), Infinity);
        if (!Number.isFinite(right)) return all;
        const room = right - x - 3;
        const length = Math.min(w, room);
        if (length < 0.7 * w) return all;
        return `<text x="${xs}" y="${ys}"${attrs} textLength="${length.toFixed(1)}" lengthAdjust="spacingAndGlyphs">${text}</text>`;
    });
}
/** So lang wird eine Überschrift nicht – ein Absatz mit Überschriften-Vorlage (sieht im Dokument aus wie Text). */
const MAX_HEADING_CHARS = 200;
/**
 * Nummerierte Gliederung (1.1.1 …): Hier steht in Klassenarbeiten oft der ganze Aufgabentext in der
 * Überschrift, auch über 200 Zeichen – sie bleibt trotzdem Teilaufgabe (sonst fehlt die Nummer).
 */
const MAX_NUMBERED_HEADING_CHARS = 800;
/**
 * Titel aus den Metadaten (nur ohne Dateinamen) nur, wenn er nach einem Titel
 * aussieht: Vorlagen tragen oft „1“, „Unbenannt“ oder den Namen der Vorlage –
 * dann zählt die erste Überschrift.
 */
export function usableTitle(t) {
    const s = String(t || '').trim();
    return (s.match(/\p{L}/gu) || []).length >= 3 && !/^(unbenannt|untitled|ohne titel|titel|dokument|document|vorlage)\s*\d*$/i.test(s);
}
/**
 * Ausgepacktes .odt/.odp/.odg (siehe Kopf der Datei) → { title, html, warnings, stats }.
 * opts.drawings: Name → { svgBase64, widthMm } (von LibreOffice gezeichnet),
 * opts.stored: Name → { url, source } (schon in der Nextcloud abgelegt).
 */
export function odtPackageToHtml(pkg, fileName = '', opts = {}) {
    const read = (entry) => pkg.text(entry);
    const mimetype = (read('mimetype') || '').trim();
    // Folien aus Impress (.odp) und Seiten aus Draw (.odg) – PowerPoint kommt
    // über LibreOffice als .odg (Renderer, POST /convert-odt).
    if (mimetype && !/^application\/vnd\.oasis\.opendocument\.(text|presentation|graphics)/.test(mimetype)) {
        throw new Error('Das ist kein Writer-, Impress- oder Draw-Dokument.');
    }
    const contentXml = read('content.xml');
    if (!contentXml)
        throw new Error('content.xml fehlt – die Datei ist beschädigt.');
    // Tabellen in Word-Textfeldern schreibt LibreOffice als loext:table – sonst wie table:table.
    const content = parseXml(contentXml.replace(/<(\/?)loext:table/g, '<$1table:table'));
    const styles = new Styles();
    const stylesXml = read('styles.xml');
    const stylesRoot = stylesXml ? parseXml(stylesXml) : undefined;
    styles.read(stylesRoot);
    // Nummerierte Gliederung (Extras → Kapitelnummerierung, auch die Druckvorlage von
    // LearningModules): Ebenen mit Nummernformat. Eine Überschrift dieser Ebene ist dann
    // Abschnitt (1.), Aufgabe (1.1) bzw. Teilaufgabe (1.1.1) – außer als Listenkopf
    // (text:is-list-header), so schreibt LibreOffice Überschriften ohne Nummer.
    const outlineNumbered = {};
    const outlineStyle = stylesRoot ? find(stylesRoot, 'text:outline-style') : undefined;
    for (const l of outlineStyle ? elements(outlineStyle) : []) {
        if (l.name === 'text:outline-level-style' && (l.attrs['style:num-format'] || '').trim()) outlineNumbered[Number(l.attrs['text:level'])] = true;
    }
    styles.read(find(content, 'office:automatic-styles'));
    const slideBody = find(content, 'office:presentation') ?? find(content, 'office:drawing');
    const body = find(content, 'office:text') ?? slideBody;
    if (!body)
        throw new Error('Das Dokument enthält keinen Text.');
    const stats = { headings: 0, paragraphs: 0, tables: 0, images: 0, drawings: 0, exported: 0 };
    let skippedDrawings = 0;
    let skippedImages = 0;
    let skippedLarge = 0;
    let linkedImages = 0;
    let imageBytes = 0;
    // ---- Bilder ----
    const image = (frame) => {
        for (const img of elements(frame).filter((c) => c.name === 'draw:image')) {
            const href = img.attrs['xlink:href'] || '';
            const type = IMAGE_TYPES[extname(href).slice(1).toLowerCase()];
            if (/^[a-z]+:/i.test(href) || href.startsWith('../') || href.startsWith('/')) {
                // Nur verknüpft, nicht im Dokument eingebettet.
                linkedImages++;
                return '';
            }
            if (!type)
                continue;
            const data = pkg.file(href.replace(/^\.\//, ''));
            if (!data) {
                linkedImages++;
                return '';
            }
            if (data.size > MAX_IMAGE_BYTES || imageBytes + data.size > MAX_TOTAL_IMAGE_BYTES) {
                skippedLarge++;
                return '';
            }
            imageBytes += data.size;
            stats.images++;
            const width = toPx(frame.attrs['svg:width']);
            const height = toPx(frame.attrs['svg:height']);
            const alt = textOf(elements(frame).find((c) => c.name === 'svg:title') || '') || frame.attrs['draw:name'] || '';
            // In LibreOffice zugeschnitten (fo:clip): nur der sichtbare Ausschnitt – als SVG um das Bild.
            const clip = type !== 'image/svg+xml' ? parseClip(styles.graphic(frame.attrs['draw:style-name'], 'clip')) : null;
            const cut = clip ? clippedSvg(type, data.base64, clip, width, height) : null;
            const src = cut ? `data:image/svg+xml;base64,${utf8Base64(cut)}` : `data:${type};base64,${data.base64}`;
            return `<img src="${src}" alt="${esc(alt)}"${width ? ` width="${width}"` : ''}${height ? ` data-h="${height}"` : ''}>`;
        }
        return null;
    };
    /** Bilddaten für eine Zeichnung (als data:-URL), sofern eingebettet und lesbar. */
    const imageData = (href) => {
        const type = IMAGE_TYPES[extname(href).slice(1).toLowerCase()];
        if (!type || /^[a-z]+:/i.test(href))
            return null;
        const data = pkg.file(href.replace(/^\.\//, ''));
        if (!data || data.size > MAX_IMAGE_BYTES || imageBytes + data.size > MAX_TOTAL_IMAGE_BYTES)
            return null;
        imageBytes += data.size;
        return `data:${type};base64,${data.base64}`;
    };
    /** Mehrere Zeichnungselemente zu einem Bild; zählt, was nicht ging. */
    const drawing = (nodes) => {
        const svg = new DrawingSvg(styles, imageData);
        // Stapelreihenfolge wie im Dokument: Bilder unten, Beschriftungen oben.
        const z = (n) => Number(n.attrs['draw:z-index'] ?? 0);
        for (const n of [...nodes].sort((a, b) => z(a) - z(b)))
            if (!svg.add(n))
                skippedDrawings++;
        const img = svg.toImg();
        if (img) {
            stats.images++;
            stats.drawings++;
        }
        return img;
    };
    // ---- Inline-Inhalt ----
    const wrap = (html, styleName, skipBold = false) => {
        if (!html)
            return html;
        if (!skipBold && styles.prop(styleName, 'bold'))
            html = `<strong>${html}</strong>`;
        if (styles.prop(styleName, 'italic'))
            html = `<em>${html}</em>`;
        if (styles.prop(styleName, 'underline'))
            html = `<u>${html}</u>`;
        if (styles.prop(styleName, 'strike'))
            html = `<s>${html}</s>`;
        const pos = styles.prop(styleName, 'position');
        if (pos === 'sub')
            html = `<sub>${html}</sub>`;
        if (pos === 'super')
            html = `<sup>${html}</sup>`;
        if (styles.prop(styleName, 'mono')) {
            // Schriftgröße in pt mitgeben – der Dokument-Leser übernimmt sie als size des Code-Bausteins.
            const m = /^([\d.]+)pt$/.exec(String(styles.prop(styleName, 'fontSize') || ''));
            html = `<code${m ? ` data-pt="${Math.round(Number(m[1]) * 10) / 10}"` : ''}>${html}</code>`;
        }
        return html;
    };
    /**
     * Inhalt eines Textrahmens: mit Rand ein Kasten, ohne Rand (fo:border="none")
     * nur der Inhalt – solche Rahmen setzen z. B. eine Tabelle neben den Text.
     */
    const textBox = (frame, box) => {
        const inner = blocks(box);
        if (!inner.trim())
            return '';
        const html = styles.graphic(frame.attrs['draw:style-name'], 'border') === 'none' ? inner : `<div class="ws-box">${inner}</div>`;
        const width = toPx(frame.attrs['svg:width']) ?? 0;
        const beside = anchored(frame) && frame.attrs['svg:x'] !== undefined && width > 0 && width < 380;
        return beside ? `${BESIDE_OPEN}${html}${BESIDE_CLOSE}` : html;
    };
    /** Lage und Größe einer Form oder eines Rahmens in px (Drehungen nicht nachgerechnet). */
    const extentOf = (n) => {
        if (n.name === 'draw:g') {
            const kids = elements(n).map(extentOf).filter(Boolean);
            return kids.length ? unionOf(kids) : null;
        }
        if (n.name === 'draw:line' || n.name === 'draw:connector') {
            const x1 = toPx(n.attrs['svg:x1']) ?? 0; const x2 = toPx(n.attrs['svg:x2']) ?? 0;
            const y1 = toPx(n.attrs['svg:y1']) ?? 0; const y2 = toPx(n.attrs['svg:y2']) ?? 0;
            return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
        }
        const x = toPx(n.attrs['svg:x']); const y = toPx(n.attrs['svg:y']);
        const w = toPx(n.attrs['svg:width']) ?? toPx(n.attrs['fo:min-width']);
        const h = toPx(n.attrs['svg:height']) ?? toPx(n.attrs['fo:min-height']);
        return x === undefined || y === undefined || !w ? null : { x, y, w, h: h ?? 0 };
    };
    const unionOf = (list) => {
        const x = Math.min(...list.map((b) => b.x)); const y = Math.min(...list.map((b) => b.y));
        return { x, y, w: Math.max(...list.map((b) => b.x + b.w)) - x, h: Math.max(...list.map((b) => b.y + b.h)) - y };
    };
    const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    /**
     * Große Textrahmen (Fließtext, nicht Beschriftung) aus einer Zeichnung lösen, wenn sie
     * neben, über oder unter ihr liegen statt auf ihr: Dann werden sie echter Text – neben
     * der Zeichnung als Spalte, darüber/darunter als eigener Absatz. In einer Zeichnung wäre
     * der Text fest umbrochen und liefe mit einer anderen Schrift über den Rand; so bricht er
     * selbst um und bleibt editierbar. Liefert HTML oder null (dann alles wie bisher zeichnen).
     */
    const MIN_FREE_TEXT = 60;
    const splitTextFrames = (frames, shapes) => {
        // Kandidaten auch in Gruppen (draw:g): Folien und Tafelbilder fassen Text und Zeichnung oft zusammen.
        const isCandidate = (f) => f.name === 'draw:frame' && isTextFrame(f) && textOf(f).trim().length >= MIN_FREE_TEXT;
        const inGroups = (list) => list.flatMap((n) => (n.name === 'draw:g' ? inGroups(elements(n)) : isCandidate(n) ? [n] : []));
        const text = [...frames.filter(isCandidate), ...inGroups(shapes)]
            .map((f) => ({ f, b: extentOf(f) })).filter((t) => t.b && t.b.h > 0);
        if (!text.length) return null;
        const taken = new Set(text.map((t) => t.f));
        // Gruppen ohne die herausgelösten Rahmen (flache Kopie, Kinder gefiltert).
        const without = (n) => (n.name === 'draw:g'
            ? { ...n, children: n.children.filter((c) => typeof c === 'string' || !taken.has(c)).map((c) => (typeof c === 'string' ? c : without(c))) }
            : n);
        const others = [...frames.filter((f) => !taken.has(f)), ...shapes.map(without)]
            .filter((n) => n.name !== 'draw:g' || elements(n).length);
        const ext = others.map(extentOf).filter(Boolean);
        if (!ext.length) return null;
        const R = unionOf(ext);
        const free = text.filter((t) => overlap(t.b, R) <= 0.1 * t.b.w * t.b.h);
        if (!free.length) return null;
        // Rahmen, die auf der Zeichnung liegen, bleiben darin (an ihrer Stelle in der Stapelfolge).
        const keep = new Set(text.filter((t) => !free.includes(t)).map((t) => t.f));
        const restore = (orig) => (orig.name === 'draw:g'
            ? { ...orig, children: orig.children.filter((c) => typeof c === 'string' || !taken.has(c) || keep.has(c)).map((c) => (typeof c === 'string' ? c : restore(c))) }
            : orig);
        const img = drawing([...frames.filter((f) => !taken.has(f) || keep.has(f)), ...shapes.map(restore)].filter((n) => n.name !== 'draw:g' || elements(n).length));
        const html = (t) => {
            const box = elements(t.f).find((x) => x.name === 'draw:text-box');
            const inner = blocks(box);
            return styles.graphic(t.f.attrs['draw:style-name'], 'border') === 'none' ? inner : `<div class="ws-box">${inner}</div>`;
        };
        const items = [{ b: R, html: img ? `<p>${img}</p>` : '' }, ...free.map((t) => ({ b: t.b, html: html(t) }))];
        // Neben der Zeichnung: senkrecht überlappend → Spalten von links nach rechts; sonst übereinander.
        const vOverlap = (a, b) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.25 * Math.min(a.h || 1, b.h || 1);
        const beside = items.filter((i) => i === items[0] || vOverlap(i.b, R)).sort((a, b) => a.b.x - b.b.x);
        const stacked = items.filter((i) => !beside.includes(i));
        let row = '';
        if (beside.length > 1) {
            const total = beside.reduce((n, i) => n + i.b.w, 0) || 1;
            const widths = beside.map((i) => `<col style="width:${((17 * i.b.w) / total).toFixed(1)}cm">`).join('');
            row = `<table class="ws-columns"><colgroup>${widths}</colgroup><tbody><tr>${beside.map((i) => `<td>${i.html || '<p><br></p>'}</td>`).join('')}</tr></tbody></table>`;
        } else row = items[0].html;
        const rowItem = { b: unionOf(beside.map((i) => i.b)), html: row };
        return [rowItem, ...stacked].sort((a, b) => a.b.y - b.b.y).map((i) => i.html).join('');
    };
    /** Frei verankert (am Absatz, Zeichen, Seite) statt wie ein Buchstabe im Text. */
    const anchored = (c) => !!c.attrs['text:anchor-type'] && c.attrs['text:anchor-type'] !== 'as-char';
    const isImageFrame = (f) => elements(f).some((c) => c.name === 'draw:image');
    const isTextFrame = (f) => elements(f).some((c) => c.name === 'draw:text-box');
    /**
     * Seite, an der ein einzelnes verankertes Bild stehen soll, damit der Text
     * es umfließt wie im Dokument – oder null für eine eigene Zeile (kein
     * Umfluss eingestellt oder breiter als gut die Hälfte des Satzspiegels).
     */
    const floatSide = (f) => {
        const wrap = styles.graphic(f.attrs['draw:style-name'], 'wrap');
        if (wrap === 'none' || wrap === 'run-through')
            return null;
        const x = toPx(f.attrs['svg:x']) ?? 0;
        const w = toPx(f.attrs['svg:width']) ?? 0;
        if (!w || w > 380)
            return null;
        // Satzspiegel einer A4-Seite mit üblichen Rändern: rund 17 cm.
        return x + w / 2 > 320 ? 'right' : 'left';
    };
    // ---- Zeichenebenen (opts.layouts, Probe) ----
    // Bilder, Zeichnungen und Textrahmen, die in LibreOffice übereinanderliegen, als ein
    // Zeichenrahmen (Baustein group): Bilder in ihrer Ebene, Textrahmen als Text darüber.
    const layoutOf = new Map();
    for (const g of opts.layouts || [])
        for (const m of g.members || [])
            layoutOf.set(m.name, g);
    const layoutEls = new Map();
    if (layoutOf.size) {
        const walk = (n) => {
            for (const c of elements(n)) {
                const name = c.attrs?.['draw:name'];
                if (name && layoutOf.has(name) && !layoutEls.has(name))
                    layoutEls.set(name, c);
                walk(c);
            }
        };
        walk(body);
    }
    const layoutDone = new Map(); // Gruppe → HTML des Rahmens bzw. false (dann wie bisher je Teil)
    const ptOf = (v) => {
        const m = /^([\d.]+)\s*pt$/i.exec(String(v || '').trim());
        return m ? Math.max(4, Math.min(72, Math.round(Number(m[1]) * 2) / 2)) : undefined;
    };
    const layoutItem = (m) => {
        const el = layoutEls.get(m.name);
        if (m.kind === 'drawing') {
            const d = opts.drawings?.get(m.name);
            if (!d)
                return null;
            const stored = opts.stored?.get(m.name);
            stats.exported++;
            return { src: stored ? stored.url : `data:image/svg+xml;base64,${d.svgBase64}`, alt: 'Zeichnung', ...(stored ? { source: stored.source } : {}) };
        }
        if (!el)
            return null;
        if (m.kind === 'image') {
            const html = image(el);
            const src = html && /src="([^"]+)"/.exec(html)?.[1];
            return src ? { src } : null;
        }
        const box = elements(el).find((x) => x.name === 'draw:text-box');
        const paras = box ? elements(box).filter((x) => x.name === 'text:p' || x.name === 'text:h') : [];
        const text = paras.map((p) => textOf(p).replace(/\s+/g, ' ').trim()).join('\n').trim();
        if (!text)
            return null;
        const first = paras[0];
        const span = first && elements(first).find((x) => x.name === 'text:span' && styles.prop(x.attrs['text:style-name'], 'fontSize'));
        const size = ptOf(styles.prop(span?.attrs['text:style-name'], 'fontSize') || styles.prop(first?.attrs['text:style-name'], 'fontSize'));
        const align = styles.prop(first?.attrs['text:style-name'], 'align');
        return { text, ...(size ? { size } : {}), ...(align === 'center' || align === 'right' ? { align } : {}) };
    };
    /** Zeichenrahmen für den Teil `c` einer Zeichenebene: HTML beim ersten Teil, '' bei den übrigen, null ohne Ebene. */
    const layoutAt = (c) => {
        const g = layoutOf.get(c.attrs?.['draw:name'] || '');
        if (!g)
            return null;
        if (!layoutDone.has(g)) {
            const W = Math.max(...g.members.map((m) => m.x + m.w));
            const H = Math.max(...g.members.map((m) => m.y + m.h));
            const pct = (v, of) => Math.round((v / of) * 100000) / 1000;
            const items = [];
            for (const m of g.members) {
                const it = layoutItem(m);
                if (!it) {
                    items.length = 0;
                    break;
                }
                items.push({ ...it, x: pct(m.x, W), y: pct(m.y, H), w: pct(m.w, W), h: pct(m.h, H) });
            }
            if (!items.length || !(W > 0) || !(H > 0)) {
                layoutDone.set(g, false);
            }
            else {
                stats.images += items.filter((it) => it.src).length;
                const block = { type: 'group', width: `${Math.round(Math.min(W / 10, 25.5) * 100) / 100}cm`, ratio: Math.round((H / W) * 10000) / 10000, align: 'center', items };
                layoutDone.set(g, `<div data-block="${encodeURIComponent(JSON.stringify(block))}"></div>`);
                return layoutDone.get(g);
            }
        }
        return layoutDone.get(g) === false ? null : '';
    };
    /**
     * Von LibreOffice gezeichnet (OdtOptions.drawings)? Dann das SVG als Bild, sonst null.
     * '' für Teile einer zusammengefassten Zeichnung (lmdraw-<n>-teil<k>) – sie
     * stecken schon im Bild von lmdraw-<n>.
     */
    const exported = (c) => {
        if (opts.drawings && /^lmdraw-\d+-teil\d+$/.test(c.attrs['draw:name'] || ''))
            return '';
        const d = opts.drawings?.get(c.attrs['draw:name'] || '');
        if (!d)
            return null;
        stats.images++;
        stats.exported++;
        const width = d.widthMm ? Math.round((d.widthMm * 96) / 25.4) : 0;
        const stored = opts.stored?.get(c.attrs['draw:name'] || '');
        const src = stored ? esc(stored.url) : `data:image/svg+xml;base64,${d.svgBase64}`;
        return `<img src="${src}" alt="Zeichnung"${width ? ` width="${width}"` : ''}${stored ? ` data-source="${esc(stored.source)}"` : ''}>`;
    };
    /**
     * Frei verankerte Blöcke desselben Absatzes (Zeichnungen, Tabellen aus
     * Textfeldern) in der Reihenfolge, in der sie auf der Seite stehen.
     */
    /** Senkrechte Lage einer Form im Absatz (px) – bei gedrehten aus draw:transform. */
    const yOf = (c) => {
        const y = toPx(c.attrs['svg:y']);
        if (y != null)
            return y;
        const m = /translate\s*\(\s*[-\d.]+[a-z]*\s+([-\d.]+[a-z]*)\s*\)/.exec(c.attrs['draw:transform'] || '');
        return (m && toPx(m[1])) ?? undefined;
    };
    // ---- Ausgeblendetes (Lösung im Arbeitsblatt) ----
    // Ausgeblendete Absätze, Zeichen, Bereiche, Felder: wird eine Lösung (data-solution), nie sichtbarer Text.
    // Innerhalb einer schon ausgeblendeten Hülle (hiddenDepth > 0) steht es als gewöhnlicher Inhalt darin.
    let hiddenDepth = 0;
    const solutionWrap = (html) => (html ? `<div data-solution="1">${html}</div>` : '');
    const asHidden = (fn) => { hiddenDepth++; try { return fn(); } finally { hiddenDepth--; } };
    /** Absatz/Überschrift ausgeblendet: Vorlage mit text:display="none" oder Feld „Versteckter Absatz“. */
    const isHiddenPara = (c) => !!styles.prop(c.attrs['text:style-name'], 'hidden')
        || elements(c).some((x) => x.name === 'text:hidden-paragraph' && x.attrs['text:is-hidden'] !== 'false');
    /** Bereich ausgeblendet (Bereich → Ausblenden, auch mit Bedingung). */
    const isHiddenSection = (c) => c.attrs['text:display'] === 'none' || c.attrs['text:display'] === 'condition' || !!c.attrs['text:condition'];
    /** Liste/Tabelle, deren Absätze mit Text alle ausgeblendet sind. */
    const allHidden = (n) => {
        let any = false;
        let all = true;
        const visit = (x) => {
            if (!all)
                return;
            if (x.name === 'text:p' || x.name === 'text:h') {
                if (!textOf(x).trim())
                    return;
                any = true;
                if (!isHiddenPara(x))
                    all = false;
                return;
            }
            for (const c of elements(x))
                visit(c);
        };
        visit(n);
        return any && all;
    };
    const byPosition = (out) => {
        const slots = out.map((s, k) => ('block' in s && typeof s.y === 'number' ? k : -1)).filter((k) => k >= 0);
        if (slots.length > 1) {
            const sorted = slots.map((k) => out[k]).sort((a, b) => a.y - b.y);
            slots.forEach((k, m) => { out[k] = sorted[m]; });
        }
        return out;
    };
    const inline = (n) => {
        const out = [];
        // Zeichnungen eines Absatzes werden gesammelt und am Ende als ein Bild
        // ausgegeben – so bleibt ihre Lage zueinander erhalten. Frei verankerte
        // Rahmen (Bilder, Textrahmen) desselben Absatzes kommen mit hinein, wenn
        // sie zusammengehören: Beschriftungen auf einem Foto, Schrittkästen in
        // einem Ablaufplan, Bilder nebeneinander.
        const shapes = [];
        const frames = [];
        for (const c of n.children) {
            if (typeof c === 'string') {
                out.push({ inline: esc(c.replace(/\s+/g, ' ')) });
                continue;
            }
            if (SKIP.has(c.name))
                continue;
            const layer = layoutAt(c);
            if (layer !== null) {
                if (layer)
                    out.push({ block: layer, y: yOf(c) });
                continue;
            }
            const ready = exported(c);
            if (ready === '')
                continue;
            if (ready !== null) {
                // Wie ein Buchstabe im Text bleibt im Text, sonst eine eigene Zeile.
                out.push(c.attrs['text:anchor-type'] === 'as-char' ? { inline: ready } : { block: `<p>${ready.replace('<img ', '<img class="ws-img-center" ')}</p>`, y: yOf(c) });
                continue;
            }
            switch (c.name) {
                case 'text:s': {
                    const count = Math.min(Number(c.attrs['text:c'] || 1), 40);
                    out.push({ inline: '&nbsp;'.repeat(count) });
                    break;
                }
                case 'text:tab':
                    out.push({ inline: '&emsp;' });
                    break;
                case 'text:line-break':
                    out.push({ inline: '<br>' });
                    break;
                case 'text:hidden-text': {
                    // Feld „Versteckter Text“: sein Text wird eine Lösung an dieser Stelle.
                    const v = c.attrs['text:string-value'] || textOf(c);
                    if (v && hiddenDepth)
                        out.push({ inline: esc(v) });
                    else if (v && c.attrs['text:is-hidden'] !== 'false')
                        out.push({ block: solutionWrap(`<p>${esc(v)}</p>`) });
                    else if (v)
                        out.push({ inline: esc(v) });
                    break;
                }
                case 'text:hidden-paragraph':
                    break;
                case 'text:span': {
                    // Ausgeblendete Zeichen im Satz: als Lösung an dieser Stelle (der Absatz teilt sich dort).
                    if (!hiddenDepth && styles.prop(c.attrs['text:style-name'], 'hidden')) {
                        const inner = asHidden(() => inline(c));
                        const html = inner.map((x) => ('inline' in x ? x.inline : '')).join('').trim();
                        if (html.replace(/<[^>]+>|&nbsp;|&emsp;|\s/g, ''))
                            out.push({ block: solutionWrap(`<p>${wrap(html, c.attrs['text:style-name'])}</p>`) });
                        inner.filter((x) => 'block' in x).forEach((x) => out.push({ block: solutionWrap(x.block) }));
                        break;
                    }
                    const inner = inline(c);
                    for (const seg of inner) {
                        out.push('inline' in seg ? { inline: wrap(seg.inline, c.attrs['text:style-name']) } : seg);
                    }
                    break;
                }
                case 'text:a': {
                    const href = c.attrs['xlink:href'] || '';
                    const inner = inline(c);
                    const text = inner.map((s) => ('inline' in s ? s.inline : '')).join('');
                    out.push({ inline: /^(https?:|mailto:)/i.test(href) ? `<a href="${esc(href)}">${text}</a>` : text });
                    inner.filter((s) => 'block' in s).forEach((s) => out.push(s));
                    break;
                }
                case 'draw:frame': {
                    if (anchored(c)) {
                        frames.push(c);
                        break;
                    }
                    const img = image(c);
                    if (img !== null) {
                        if (img)
                            out.push({ inline: img });
                        break;
                    }
                    const box = elements(c).find((x) => x.name === 'draw:text-box');
                    if (box) {
                        const inner = textBox(c, box);
                        if (inner)
                            out.push({ block: inner });
                        break;
                    }
                    if (elements(c).some((x) => x.name === 'draw:image' || x.name === 'draw:object' || x.name === 'draw:object-ole')) {
                        skippedImages++;
                    }
                    break;
                }
                case 'draw:a':
                    inline(c).forEach((s) => out.push(s));
                    break;
                default:
                    // Word-Textfeld mit Tabelle: die Tabelle, keine Zeichnung (zum Ausfüllen).
                    if (c.name === 'draw:custom-shape' && elements(c).some((x) => x.name === 'table:table')) {
                        const inner = blocks(c);
                        if (inner.trim())
                            out.push({ block: inner, y: anchored(c) ? yOf(c) : undefined });
                        break;
                    }
                    if (DRAWINGS.has(c.name)) {
                        shapes.push(c);
                        break;
                    }
                    // Unbekanntes Inline-Element (Feld, Querverweis, Nummer): Text übernehmen.
                    inline(c).forEach((s) => out.push(s));
            }
        }
        // Zusammensetzen, wenn es Formen gibt oder Text auf/neben Bildern steht.
        const compose = shapes.length > 0 ||
            (frames.length > 1 && frames.some(isTextFrame) && frames.some(isImageFrame));
        if (compose) {
            const split = splitTextFrames(frames, shapes);
            if (split) {
                out.push({ block: split });
                return byPosition(out);
            }
            const img = drawing([...frames, ...shapes]);
            if (img)
                out.push({ block: `<p>${img}</p>` });
            return byPosition(out);
        }
        for (const f of frames) {
            const img = image(f);
            if (img !== null) {
                if (!img)
                    continue;
                const side = floatSide(f);
                if (side)
                    out.push({ float: img.replace('<img ', `<img class="ws-float-${side}" `) });
                else
                    out.push({ block: `<p>${img.replace('<img ', '<img class="ws-img-center" ')}</p>` });
                continue;
            }
            const box = elements(f).find((x) => x.name === 'draw:text-box');
            if (box) {
                const inner = textBox(f, box);
                if (inner)
                    out.push({ block: inner });
                continue;
            }
            if (elements(f).some((x) => x.name === 'draw:image' || x.name === 'draw:object' || x.name === 'draw:object-ole')) {
                skippedImages++;
            }
        }
        return byPosition(out);
    };
    // ---- Blöcke ----
    /** Absatz oder Überschrift; Textrahmen darin brechen ihn auf. */
    const paragraph = (n, tag) => {
        const styleName = n.attrs['text:style-name'];
        const align = styles.prop(styleName, 'align');
        const alignAttr = align && align !== 'left' ? ` style="text-align:${align}"` : '';
        const isHeading = tag !== 'p';
        const parts = [];
        let buffer = '';
        const flush = () => {
            // Aneinanderstoßender Code (je Zeile bzw. Teilstück ein <code>) wird ein Stück.
            const html = buffer.replace(/<\/code><code(?: data-pt="[\d.]+")?>/g, '').replace(/^(\s|&nbsp;)+|(\s|&nbsp;)+$/g, '');
            const visible = html.replace(/<br>|&nbsp;|&emsp;|\s/g, '');
            // Bilder „wie ein Zeichen“ neben Text: Bild im Text (data-inline) statt eigener Baustein.
            // Allein im Absatz bleiben sie ein Bild-Baustein (zentrierbar, mit Unterschrift).
            const words = html.replace(/<img\b[^>]*>/g, '').replace(/<[^>]+>/g, '').replace(/&nbsp;|&emsp;|\s/g, '');
            const withInline = words && /<img\b/.test(html)
                ? html.replace(/<img\b(?![^>]*\bws-float-)[^>]*>/g, (tag) => (smallImage(tag) ? tag.replace('<img', '<img data-inline="1"') : tag))
                : html;
            if (visible) {
                parts.push(`<${tag}${alignAttr}>${wrap(withInline, styleName, isHeading)}</${tag}>`);
                if (isHeading)
                    stats.headings++;
                else
                    stats.paragraphs++;
            }
            else if (/<img/.test(html)) {
                parts.push(`<p${alignAttr}>${html}</p>`);
            }
            buffer = '';
        };
        for (const seg of inline(n)) {
            if ('inline' in seg)
                buffer += seg.inline;
            // Am Anfang des Absatzes, damit der ganze Absatz das Bild umfließt.
            else if ('float' in seg)
                buffer = seg.float + buffer;
            else {
                flush();
                parts.push(seg.block);
            }
        }
        flush();
        // Leere Absätze sind in Arbeitsblättern Platz zum Schreiben. Einer reicht
        // als Abstand; mehr fasst `blocks` ohnehin zusammen.
        return parts.length ? parts.join('') : '<p data-empty="1"><br></p>';
    };
    const headingTag = (n) => {
        const level = Number(n.attrs['text:outline-level'] || 1);
        return `h${Math.min(4, Math.max(2, level + 1))}`;
    };
    /**
     * Überschrift in einer nummerierten Gliederung: Abschnitt (1.), Aufgabe (1.1)
     * oder Teilaufgabe (1.1.1) nach ihrer Ebene – die Nummer setzt das Dokument.
     */
    const numberedHeading = (c, tag) => {
        const html = paragraph(c, headingTag(c));
        if (tag !== 'ol')
            return html;
        const level = Number(c.attrs['text:outline-level'] || 1);
        const ds = level <= 1 ? 'section' : level === 2 ? 'task' : 'subtask';
        return html.replace(/<(h[2-6])(?=[ >])/, `<$1 data-ds="${ds}"`);
    };
    const hasHeading = (n) => elements(n).some((c) => c.name === 'text:h' || (c.name !== 'table:table' && hasHeading(c)));
    /**
     * Liste – Punkte mit Überschriften (Gliederung aus Writer/Word: „2.1.2
     * Funktionsgleichung“) aber ohne Liste: Die Nummern setzt das Dokument
     * selbst (Abschnitt, Aufgabe, Teilaufgabe), und was darunter steht – etwa
     * ein Rahmen mit Tabelle – bliebe sonst im Listenpunkt stecken.
     */
    const list = (n, listStyle, depth) => {
        const styleName = n.attrs['text:style-name'] || listStyle;
        const tag = styles.listType(styleName, depth);
        let html = '';
        let open = '';
        for (const item of elements(n).filter((c) => c.name === 'text:list-item' || c.name === 'text:list-header')) {
            const inner = elements(item)
                .map((c) => c.name === 'text:list' ? list(c, styleName, depth + 1)
                : c.name === 'text:p' ? paragraph(c, 'p').replace(/^<p data-empty="1"><br><\/p>$/, '')
                    : c.name === 'text:h' ? numberedHeading(c, tag)
                        : blocks({ name: '#', attrs: {}, children: [c] }))
                .join('');
            if (hasHeading(item)) {
                if (open)
                    html += `<${tag}>${open}</${tag}>`;
                open = '';
                html += inner;
            }
            else
                open += `<li>${inner}</li>`;
        }
        return html + (open ? `<${tag}>${open}</${tag}>` : '');
    };
    // Spaltenbreiten (<col style="width">) und Zeilenhöhen (<tr style="height">)
    // – der Editor liest sie als widths/heights (docspec-html.js).
    const columnWidths = (n) => {
        const out = [];
        const visit = (x) => {
            for (const c of elements(x)) {
                if (c.name === 'table:table-column') {
                    const repeat = Math.min(Number(c.attrs['table:number-columns-repeated'] || 1), 50);
                    const cm = lengthCm(styles.prop(c.attrs['table:style-name'], 'columnWidth'));
                    for (let i = 0; i < repeat; i++)
                        out.push(cm ? `${cm}cm` : '');
                }
                else if (['table:table-columns', 'table:table-header-columns', 'table:table-column-group'].includes(c.name))
                    visit(c);
            }
        };
        visit(n);
        return out;
    };
    /**
     * Höhe einer Zeile: fest aus der Zeilenvorlage, sonst aus leeren Absätzen –
     * so lassen Arbeitsblätter Platz zum Zeichnen (z. B. „Funktionsplan“).
     */
    const rowHeight = (row) => {
        const fixed = lengthCm(styles.prop(row.attrs['table:style-name'], 'rowHeight'));
        if (fixed && fixed >= 0.6)
            return `${fixed}cm`;
        let lines = 0;
        for (const cell of elements(row).filter((c) => c.name === 'table:table-cell')) {
            const kids = elements(cell);
            const empty = kids.length > 1 && kids.every((k) => k.name === 'text:p' && !textOf(k).trim() && !elements(k).length);
            if (empty)
                lines = Math.max(lines, kids.length);
        }
        return lines >= 2 ? `${Math.round(lines * 0.55 * 10) / 10}cm` : '';
    };
    /** Zeilen einer Tabelle, auch aus Kopfzeilen und Zeilengruppen. */
    const tableRowsOf = (n) => elements(n).flatMap((c) => (c.name === 'table:table-row' ? [c]
        : ['table:table-header-rows', 'table:table-rows', 'table:table-row-group'].includes(c.name) ? tableRowsOf(c) : []));
    /**
     * Layout-Tabelle: Steckt in einer Zelle eine weitere Tabelle, oder ist es eine
     * einzeilige randlose Tabelle mit Text neben einem Bild/Schaubild, ordnet die
     * äußere nur nebeneinander an (z. B. Schaltung links, Wertetabelle/Text rechts).
     * Jede Zeile wird ein Spalten-Baustein (table.ws-columns → type: columns).
     */
    const hasVisualInCell = (cell) => elements(cell).some((x) => (x.name === 'draw:frame' && isImageFrame(x) && !isTextFrame(x)) || DRAWINGS.has(x.name) || hasVisualInCell(x));
    const layoutTable = (n) => {
        const rows = tableRowsOf(n);
        const cellsOf = (r) => elements(r).filter((c) => c.name === 'table:table-cell');
        const nestedTable = rows.some((r) => cellsOf(r).length >= 2 && cellsOf(r).some((c) => elements(c).some((x) => x.name === 'table:table')));
        const firstCells = rows.length === 1 ? cellsOf(rows[0]) : [];
        const borderlessBeside = rows.length === 1
            && !elements(n).some((c) => c.name === 'table:table-header-rows')
            && firstCells.length >= 2 && firstCells.length <= 4
            && firstCells.every((c) => styles.prop(c.attrs['table:style-name'], 'cellBorder') === 'none')
            && firstCells.some((c) => !!textOf(c).trim())
            && firstCells.some((c) => hasVisualInCell(c));
        // Nur mit mindestens zwei Zellen nebeneinander – eine einzelne Zelle mit Tabelle ist ein Kasten.
        if (!nestedTable && !borderlessBeside)
            return null;
        const widths = columnWidths(n);
        const cols = widths.length && widths.every(Boolean) ? `<colgroup>${widths.map((w) => `<col style="width:${w}">`).join('')}</colgroup>` : '';
        return rows.map((r) => {
            const cells = cellsOf(r).map((c) => blocks(c).replace(/^<p data-empty="1"><br><\/p>$/, ''));
            if (cells.length < 2)
                return cells.join('');
            if (cells.every((c) => !c.replace(/<p data-empty="1"><br><\/p>/g, '').trim()))
                return '';
            return `<table class="ws-columns">${cols}<tbody><tr>${cells.map((c) => `<td>${c || '<p><br></p>'}</td>`).join('')}</tr></tbody></table>`;
        }).join('');
    };
    /**
     * Mehrere kleine Tabellen, die Word als eine breite Tabelle mit leeren
     * Trennspalten anlegt (Trennspalte: in allen Zeilen leer, oben und unten ohne
     * Rand) – nebeneinander als einzelne Tabellen, sonst bekämen die Trennspalten
     * Rahmen. Nur ohne verbundene oder wiederholte Zellen; sonst null.
     */
    const splitTable = (n) => {
        const rows = tableRowsOf(n);
        if (rows.length < 1 || elements(n).some((c) => c.name === 'table:table-header-rows'))
            return null;
        const cellRows = rows.map((r) => elements(r).filter((c) => c.name === 'table:table-cell' || c.name === 'table:covered-table-cell'));
        const width = cellRows[0].length;
        if (width < 3 || cellRows.some((r) => r.length !== width || r.some((c) => c.name !== 'table:table-cell'
            || ['table:number-columns-spanned', 'table:number-rows-spanned', 'table:number-columns-repeated'].some((a) => Number(c.attrs[a] || 1) > 1))))
            return null;
        const gap = (k) => cellRows.every((r) => !textOf(r[k]).trim() && !elements(r[k]).some((x) => x.name !== 'text:p')
            && styles.prop(r[k].attrs['table:style-name'], 'cellOpenVertical'));
        const segments = [];
        let cur = [];
        for (let k = 0; k < width; k++) {
            if (gap(k)) {
                if (cur.length)
                    segments.push(cur);
                cur = [];
            }
            else
                cur.push(k);
        }
        if (cur.length)
            segments.push(cur);
        if (segments.length < 2)
            return null;
        stats.tables += segments.length;
        const widths = columnWidths(n);
        const cm = (w) => { const m = /^([\d.]+)cm$/.exec(w || ''); return m ? Number(m[1]) : NaN; };
        const tables = segments.map((cols) => {
            const ws = cols.map((k) => widths[k]);
            const colgroup = ws.every(Boolean) ? `<colgroup>${ws.map((w) => `<col style="width:${w}">`).join('')}</colgroup>` : '';
            const body = rows.map((r, ri) => {
                const h = rowHeight(r);
                return `<tr${h ? ` style="height:${h}"` : ''}>${cols.map((k) => `<td>${blocks(cellRows[ri][k]).replace(/^<p data-empty="1"><br><\/p>$/, '')}</td>`).join('')}</tr>`;
            }).join('');
            return { html: `<table>${colgroup}<tbody>${body}</tbody></table>`, w: cols.reduce((s, k) => s + cm(widths[k]), 0) };
        });
        // Etwas Luft: Zellrahmen und Innenabstand machen die Tabelle breiter als die Summe ihrer Spalten.
        const outer = tables.every((t) => t.w > 0) ? `<colgroup>${tables.map((t) => `<col style="width:${Math.round((t.w + 0.5) * 100) / 100}cm">`).join('')}</colgroup>` : '';
        return `<table class="ws-columns">${outer}<tbody><tr>${tables.map((t) => `<td>${t.html}</td>`).join('')}</tr></tbody></table>`;
    };
    /**
     * Bilder, die an einem Absatz in einer Zelle hängen, aber rechts außerhalb der Zelle stehen
     * (svg:x hinter der Spaltenbreite – Word verankert so Bilder neben einer Tabelle): aus der
     * Zelle nehmen und als Bild rechts neben der Tabelle davorstellen. Sonst landeten sie in der Zelle.
     */
    const liftOutsideFrames = (n) => {
        const widths = columnWidths(n).map((w) => toPx(w) ?? 0);
        const lifted = [];
        const walk = (node, cellW) => {
            node.children = node.children.filter((c) => {
                if (typeof c === 'string')
                    return true;
                if (c.name === 'draw:frame' && anchored(c) && isImageFrame(c) && !isTextFrame(c)) {
                    const x = toPx(c.attrs['svg:x']) ?? 0;
                    if (cellW > 0 && x >= cellW) {
                        lifted.push(c);
                        return false;
                    }
                    return true;
                }
                if (c.name !== 'table:table')
                    walk(c, cellW);
                return true;
            });
        };
        for (const row of tableRowsOf(n)) {
            let col = 0;
            for (const cell of elements(row)) {
                if (cell.name !== 'table:table-cell' && cell.name !== 'table:covered-table-cell')
                    continue;
                const span = Math.max(1, Number(cell.attrs['table:number-columns-spanned'] || 1));
                const cellW = widths.slice(col, col + span).reduce((a, b) => a + b, 0);
                if (cell.name === 'table:table-cell')
                    walk(cell, cellW);
                col += Math.max(span, Number(cell.attrs['table:number-columns-repeated'] || 1));
            }
        }
        return lifted.map((f) => {
            const img = exported(f) ?? image(f);
            return img ? `<p>${img.replace('<img ', '<img class="ws-float-right" ')}</p>` : '';
        }).join('');
    };
    const table = (n) => liftOutsideFrames(n) + tableInner(n);
    /**
     * Zelle in kleinerer Schrift (z. B. Datentabellen in 8 pt): Alle Absätze der Zelle haben dieselbe
     * Größe unter der Grundschrift → die Größe mitgeben. Sonst bricht eine breite Tabelle in der
     * Ansicht mitten im Wort um.
     */
    const smallCellText = (cell, html) => {
        // Code (Schreibmaschinenschrift) bringt seine Größe selbst mit (Code-Baustein mit size).
        if (!html || html.includes('<code') || html.includes('<img') || elements(cell).some((c) => c.name !== 'text:p')) return html;
        const sizes = new Set();
        for (const p of elements(cell)) {
            if (!textOf(p).trim()) continue;
            const span = elements(p).find((x) => x.name === 'text:span' && styles.prop(x.attrs['text:style-name'], 'fontSize'));
            const m = /^([\d.]+)pt$/.exec(String(styles.prop(span?.attrs['text:style-name'], 'fontSize') || styles.prop(p.attrs['text:style-name'], 'fontSize') || ''));
            sizes.add(m ? Number(m[1]) : 0);
        }
        const [pt] = [...sizes];
        if (sizes.size !== 1 || !(pt >= 6 && pt < 10.5)) return html;
        return html.replace(/<p((?: [a-z-]+="[^"]*")*)>(?!<br><\/p>)([\s\S]*?)<\/p>/g, (m, attrs, inner) => (/data-empty/.test(attrs) || !inner.trim() ? m : `<p${attrs}><span style="font-size:${Math.round(pt)}pt">${inner}</span></p>`));
    };
    const tableInner = (n) => {
        const layout = layoutTable(n);
        if (layout !== null)
            return layout;
        const split = splitTable(n);
        if (split !== null)
            return split;
        stats.tables++;
        const rowsHtml = (container, cellTag) => {
            let html = '';
            for (const c of elements(container)) {
                if (c.name === 'table:table-row') {
                    const repeat = Math.min(Number(c.attrs['table:number-rows-repeated'] || 1), 50);
                    const cells = elements(c)
                        .filter((cell) => cell.name === 'table:table-cell')
                        .map((cell) => {
                        const colspan = Number(cell.attrs['table:number-columns-spanned'] || 1);
                        const rowspan = Number(cell.attrs['table:number-rows-spanned'] || 1);
                        const repeatCols = Math.min(Number(cell.attrs['table:number-columns-repeated'] || 1), 50);
                        const inner = smallCellText(cell, blocks(cell).replace(/^<p data-empty="1"><br><\/p>$/, ''));
                        const attrs = `${colspan > 1 ? ` colspan="${colspan}"` : ''}${rowspan > 1 ? ` rowspan="${rowspan}"` : ''}`;
                        return `<${cellTag}${attrs}>${inner}</${cellTag}>`.repeat(repeatCols);
                    })
                        .join('');
                    const h = rowHeight(c);
                    html += `<tr${h ? ` style="height:${h}"` : ''}>${cells}</tr>`.repeat(repeat);
                }
                else if (c.name === 'table:table-rows' || c.name === 'table:table-row-group') {
                    html += rowsHtml(c, cellTag);
                }
            }
            return html;
        };
        const header = elements(n).find((c) => c.name === 'table:table-header-rows');
        const head = header ? `<thead>${rowsHtml(header, 'th')}</thead>` : '';
        // Breiten nur, wenn alle Spalten eine haben – sonst rechnet der Renderer selbst.
        const widths = columnWidths(n);
        const cols = widths.length && widths.every(Boolean) ? `<colgroup>${widths.map((w) => `<col style="width:${w}">`).join('')}</colgroup>` : '';
        return `<table>${cols}${head}<tbody>${rowsHtml(n, 'td')}</tbody></table>`;
    };
    // ---- Abbildungen nebeneinander ----
    //
    // In Arbeitsblättern stehen Abbildungen oft nebeneinander: jedes Bild am
    // eigenen (sonst leeren) Absatz verankert, per Position nebeneinander
    // gerückt, leere Absätze halten den Platz frei, darunter eine Zeile
    // „Abbildung 1 ⇥ Abbildung 2 ⇥ …“. Daraus wird eine Tabelle ohne Linien:
    // oben die Bilder, darunter die Unterschriften.
    /** Verankerte Bildrahmen eines Absatzes, der sonst nichts enthält – oder null. */
    const framesOnly = (p) => {
        if (p.name !== 'text:p')
            return null;
        const frames = [];
        for (const c of p.children) {
            if (typeof c === 'string') {
                if (c.trim())
                    return null;
                continue;
            }
            if (SKIP.has(c.name) || c.name === 'text:soft-page-break' || c.name === 'text:bookmark')
                continue;
            if (c.name === 'draw:frame' && anchored(c) && isImageFrame(c) && !isTextFrame(c))
                frames.push(c);
            else
                return null;
        }
        return frames;
    };
    /** Text eines Absatzes mit Tabs als \t (für die Zeile der Bildunterschriften). */
    const tabText = (n) => {
        if (typeof n === 'string')
            return n;
        if (n.name === 'text:tab')
            return '\t';
        if (n.name === 'text:s')
            return ' ';
        return n.children.map(tabText).join('');
    };
    /**
     * Ab `start` eine Reihe nebeneinanderstehender Abbildungen: Liefert das
     * HTML und wie viele Elemente sie verbraucht – oder null.
     */
    const figureRow = (list, start) => {
        // Absätze ungefähr eine Zeile hoch – genug, um zu sehen, ob die Bilder nebeneinander stehen.
        const LINE = 19;
        const placed = [];
        let i = start;
        for (; i < list.length; i++) {
            const frames = framesOnly(list[i]);
            if (!frames)
                break;
            // Unterhalb aller bisherigen Bilder beginnt etwas Neues.
            if (placed.length && (i - start) * LINE >= Math.max(...placed.map((p) => p.bottom)))
                break;
            for (const f of frames) {
                const top = (i - start) * LINE + (toPx(f.attrs['svg:y']) ?? 0);
                placed.push({ f, x: toPx(f.attrs['svg:x']) ?? 0, top, bottom: top + (toPx(f.attrs['svg:height']) ?? 0) });
            }
        }
        // Leere Absätze am Ende gehören noch zum Platz der Bilder.
        while (i > start && !framesOnly(list[i - 1])?.length)
            i--;
        if (placed.length < 2)
            return null;
        // Nebeneinander: alle Bilder teilen sich ein Stück Höhe.
        if (Math.max(...placed.map((p) => p.top)) >= Math.min(...placed.map((p) => p.bottom)))
            return null;
        placed.sort((a, b) => a.x - b.x);
        const cells = placed.map((p) => exported(p.f) ?? image(p.f)).filter((img) => !!img);
        if (cells.length < 2)
            return null;
        // Leere Absätze danach (der freigehaltene Platz) und die Zeile der Unterschriften.
        let j = i;
        while (j < list.length && list[j].name === 'text:p' && !textOf(list[j]).trim() && framesOnly(list[j])?.length === 0)
            j++;
        let captions = null;
        if (j < list.length && list[j].name === 'text:p') {
            const texts = tabText(list[j]).split('\t').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
            if (texts.length === cells.length) {
                const style = list[j].attrs['text:style-name'];
                captions = texts.map((t) => wrap(esc(t), style));
                j++;
            }
        }
        stats.tables++;
        const row = (items) => `<tr>${items.map((x) => `<td>${x}</td>`).join('')}</tr>`;
        return {
            html: `<table class="ws-table-plain"><tbody>${row(cells)}${captions ? row(captions) : ''}</tbody></table>`,
            used: (captions ? j : i) - start,
        };
    };
    /**
     * Absatz nur aus Unterstrichen oder Punkten (z. B. „_______________“ oder
     * „...............“ als Schreiblinie in Word/Writer) → Schreibfeld (Linien).
     */
    const isWriteLineParagraph = (p) => {
        if (p.name !== 'text:p')
            return false;
        if (elements(p).some((c) => c.name === 'draw:frame' || DRAWINGS.has(c.name)))
            return false;
        const raw = textOf(p).trim();
        if (raw.length < 12 || !/^[_.\u2026\s]+$/.test(raw))
            return false;
        return (raw.match(/[_.\u2026]/g) || []).length >= 12;
    };
    /**
     * Mustererkennung für Überschriften und Aufgaben in normalen <text:p>-Absätzen,
     * die im Originaldokument ohne Gliederungsvorlage nur fett (bzw. größer) gesetzt wurden.
     */
    const recognizeParagraphPattern = (c, html) => {
        const m = /^<p(?:\s+style="[^"]*")?><strong>([^<]+)<\/strong><\/p>$/.exec(html);
        if (!m)
            return html;
        const inner = m[1].trim();
        if (!inner || inner.length > MAX_HEADING_CHARS)
            return html;
        // 1. Explizite Aufgaben-/Übungs-Überschrift: „Aufgabe 1: …“, „Aufgabe 2 (4 P.): …“, „Übung 1: …“
        const taskMatch = /^(?:Aufgabe|Übung)\s+\d+[a-z]?\s*(\([^)]+\))?\s*(?:[:.–-]\s*(.*))?$/i.exec(inner);
        if (taskMatch) {
            const pts = (taskMatch[1] || '').trim();
            const rest = (taskMatch[2] || '').trim();
            const title = rest && pts ? `${rest} ${pts}` : rest || pts || inner;
            return `<h3 data-ds="task">${title}</h3>`;
        }
        const subtaskMatch = /^Teilaufgabe\s+[a-z0-9)+.]+\s*(?:[:.–-]\s*(.+))?$/i.exec(inner);
        if (subtaskMatch) {
            const rest = (subtaskMatch[1] || '').trim();
            return `<h4 data-ds="subtask">${rest || inner}</h4>`;
        }
        // 2. Nummerierte Gliederungs-Überschrift in Fettschrift: „1. Grundlagen“, „1.1 Spannung“, „1.1.1 Messung“
        const numSub = /^(\d+\.\d+\.\d+)\.?\s+([A-ZÄÖÜa-zäöü].*)$/.exec(inner);
        if (numSub && !/\.\s*$/.test(numSub[2]))
            return `<h4 data-ds="subtask">${numSub[2].trim()}</h4>`;
        const numTask = /^(\d+\.\d+)\.?\s+([A-ZÄÖÜa-zäöü].*)$/.exec(inner);
        if (numTask && !/\.\s*$/.test(numTask[2]))
            return `<h3 data-ds="task">${numTask[2].trim()}</h3>`;
        const numSec = /^(\d+)\.\s+([A-ZÄÖÜa-zäöü].*)$/.exec(inner);
        if (numSec && !/\.\s*$/.test(numSec[2]) && numSec[2].length <= 90)
            return `<h2 data-ds="section">${numSec[2].trim()}</h2>`;
        // 3. Nicht-nummerierte Überschrift durch größere Fettschrift (ab 13 pt)
        const spanStyle = elements(c).length === 1 && elements(c)[0].name === 'text:span' ? elements(c)[0].attrs['text:style-name'] : undefined;
        const fontSize = styles.prop(spanStyle, 'fontSize') || styles.prop(c.attrs['text:style-name'], 'fontSize');
        const ptMatch = /^([\d.]+)\s*pt$/i.exec(String(fontSize || '').trim());
        if (ptMatch) {
            const pt = parseFloat(ptMatch[1]);
            if (pt >= 15)
                return `<h2>${inner}</h2>`;
            if (pt >= 13)
                return `<h3>${inner}</h3>`;
        }
        return html;
    };
    function blocks(n) {
        const parts = [];
        const kids = elements(n);
        for (let k = 0; k < kids.length; k++) {
            const c = kids[k];
            // Inhaltsverzeichnis: als Baustein, der seine Einträge selbst aus den Überschriften bildet
            // (Ebenen und Überschrift wie in Writer; „alle Ebenen“ → Vorgabe 2).
            if (c.name === 'text:table-of-content') {
                const source = elements(c).find((x) => x.name === 'text:table-of-content-source');
                const level = Number(source?.attrs['text:outline-level']);
                const titleTpl = source && elements(source).find((x) => x.name === 'text:index-title-template');
                const title = titleTpl ? textOf(titleTpl).trim() : '';
                const block = { type: 'toc', ...(level === 1 || level === 3 ? { levels: level } : {}), ...(title !== 'Inhaltsverzeichnis' ? { title } : {}) };
                parts.push(`<div data-block="${encodeURIComponent(JSON.stringify(block))}"></div>`);
                continue;
            }
            if (SKIP.has(c.name))
                continue;
            if (isWriteLineParagraph(c) && !styles.prop(c.attrs['text:style-name'], 'hidden')) {
                let lines = 1;
                while (k + 1 < kids.length && isWriteLineParagraph(kids[k + 1]) && !styles.prop(kids[k + 1].attrs['text:style-name'], 'hidden')) {
                    lines++;
                    k++;
                }
                parts.push(`<div data-block="${encodeURIComponent(JSON.stringify({ type: 'karo', pattern: 'linien', lines: Math.min(60, lines) }))}"></div>`);
                continue;
            }
            const figures = c.name === 'text:p' ? figureRow(kids, k) : null;
            if (figures) {
                parts.push(figures.html);
                k += figures.used - 1;
                continue;
            }
            if (c.name === 'text:p' || c.name === 'text:h') {
                // Überschrift ohne Text (z. B. nur eine verankerte Zeichnung): gewöhnlicher
                // Absatz – sonst geht das Bild mit dem leeren Aufgabentitel verloren.
                const headText = c.name === 'text:h' ? ownTextOf(c).trim() : '';
                const outlineLevel = Number(c.attrs['text:outline-level'] || 1);
                const maxChars = outlineLevel <= 3 && outlineNumbered[outlineLevel] && c.attrs['text:is-list-header'] !== 'true' ? MAX_NUMBERED_HEADING_CHARS : MAX_HEADING_CHARS;
                const tag = c.name === 'text:h' && headText && textOf(c).trim().length <= maxChars ? headingTag(c)
                    : styles.inherits(c.attrs['text:style-name'], /^Title$/i) ? 'h2'
                        : styles.inherits(c.attrs['text:style-name'], /^Subtitle$/i) ? 'h3' : 'p';
                const numbered = c.name === 'text:h' && /^h[2-4]$/.test(tag) && outlineLevel <= 3
                    && outlineNumbered[outlineLevel] && c.attrs['text:is-list-header'] !== 'true';
                const hidePara = !hiddenDepth && isHiddenPara(c);
                const plainHtml = hidePara ? asHidden(() => paragraph(c, tag)) : paragraph(c, tag);
                const rawHtml = numbered
                    ? plainHtml.replace(/^<(h[2-4])(?=[ >])/, `<$1 data-ds="${['section', 'task', 'subtask'][outlineLevel - 1]}"`)
                    : plainHtml;
                const html = c.name === 'text:p' && tag === 'p' ? recognizeParagraphPattern(c, rawHtml) : rawHtml;
                // Ausgeblendet (Lösung im Arbeitsblatt): bleibt verborgen – als Lösung, nicht als Text.
                if (hidePara) {
                    if (!/^<p data-empty="1">/.test(html))
                        parts.push(solutionWrap(html));
                }
                else
                    parts.push(html);
            }
            else if (c.name === 'text:list')
                parts.push(!hiddenDepth && allHidden(c) ? solutionWrap(asHidden(() => list(c, undefined, 1))) : list(c, undefined, 1));
            else if (c.name === 'table:table')
                parts.push(!hiddenDepth && allHidden(c) ? solutionWrap(asHidden(() => table(c))) : table(c));
            else if (c.name === 'text:section' && !hiddenDepth && isHiddenSection(c))
                parts.push(solutionWrap(asHidden(() => blocks(c))));
            else if (c.name === 'text:section' || c.name === 'text:index-body')
                parts.push(blocks(c));
            else if (c.name === 'draw:frame' || c.name === 'draw:a') {
                for (const seg of inline({ name: '#', attrs: {}, children: [c] })) {
                    parts.push('inline' in seg ? `<p>${seg.inline}</p>` : 'float' in seg ? `<p>${seg.float}</p>` : seg.block);
                }
            }
            else if (DRAWINGS.has(c.name)) {
                const img = drawing([c]);
                if (img)
                    parts.push(`<p>${img}</p>`);
            }
        }
        // Mehrere Leerabsätze hintereinander: einer genügt; am Anfang und Ende keiner.
        // Aufeinanderfolgende ausgeblendete Absätze sind eine Lösung.
        return parts
            .join('')
            .replace(/<\/div><div data-solution="1">/g, '')
            .replace(/(<p data-empty="1"><br><\/p>)+/g, '<p><br></p>')
            .replace(/^(<p><br><\/p>)+|(<p><br><\/p>)+$/g, '');
    }
    // ---- Folien (.odp) und Zeichenseiten (.odg) ----
    //
    // Jede Folie: Titel als Überschrift, darunter Textrahmen, Bilder und
    // Zeichnungen in Leserichtung. Was auf der Folie nebeneinander stand (Text
    // links, Bilder rechts), wird ein Spalten-Baustein mit den Breiten der
    // Folie. Fußzeile, Foliennummer, Datum und die Masterseite (Logo, Hintergrund)
    // bleiben weg, ebenso ein Bild, das fast die ganze Folie füllt. Jede Folie
    // beginnt eine neue Seite; ihre Notizen stehen darunter als ausgeblendete Lösung.
    const slideStats = { slides: 0, backgrounds: 0, notes: 0 };
    /** Seitenumbruch als fester Baustein (docspec-html.js liest div[data-block]). */
    const PAGEBREAK = `<div data-block="${encodeURIComponent(JSON.stringify({ type: 'pagebreak' }))}"></div>`;
    /** Platzhalter der Vorlage, die kein Inhalt sind. */
    const TEMPLATE_CLASSES = new Set(['footer', 'header', 'page-number', 'date-time', 'handout']);
    // Satzbreite des Blatts in px (A4 mit üblichen Rändern, rund 17 cm) – darauf wird die Folie verkleinert.
    const SHEET_PX = 643;
    const findBy = (n, pred) => {
        for (const c of elements(n)) {
            if (pred(c))
                return c;
            const deep = findBy(c, pred);
            if (deep)
                return deep;
        }
        return undefined;
    };
    const allBy = (n, pred) => elements(n).flatMap((c) => (pred(c) ? [c] : allBy(c, pred)));
    /** Größe der Seite (px) laut Masterseite – Folien sind meist 25,4 × 14,3 cm, Zeichenseiten A4. */
    const pageSize = (master) => {
        const roots = [stylesRoot, content].filter((r) => !!r);
        const mp = roots.map((r) => findBy(r, (x) => x.name === 'style:master-page' && x.attrs['style:name'] === master)).find(Boolean);
        const layoutName = mp?.attrs['style:page-layout-name'];
        const layout = layoutName ? roots.map((r) => findBy(r, (x) => x.name === 'style:page-layout' && x.attrs['style:name'] === layoutName)).find(Boolean) : undefined;
        const props = layout ? elements(layout).find((c) => c.name === 'style:page-layout-properties') : undefined;
        return { w: toPx(props?.attrs['fo:page-width']) || 960, h: toPx(props?.attrs['fo:page-height']) || 540 };
    };
    /** Lage eines Elements auf der Seite (px), mit Drehung und Verschiebung. */
    const bounds = (n) => {
        let pts;
        if (n.name === 'draw:g') {
            const parts = elements(n).map(bounds).filter((b) => !!b);
            pts = parts.flatMap((b) => [[b.x, b.y], [b.x + b.w, b.y + b.h]]);
        }
        else if (n.name === 'draw:line' || n.name === 'draw:connector') {
            pts = [[signedPx(n.attrs['svg:x1']), signedPx(n.attrs['svg:y1'])], [signedPx(n.attrs['svg:x2']), signedPx(n.attrs['svg:y2'])]];
        }
        else {
            const x = signedPx(n.attrs['svg:x']);
            const y = signedPx(n.attrs['svg:y']);
            const w = toPx(n.attrs['svg:width']) ?? 0;
            const h = toPx(n.attrs['svg:height']) ?? 0;
            const t = n.attrs['draw:transform'];
            pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([px, py]) => (t ? odfPoint(t, px, py) : [px, py]));
        }
        if (!pts.length)
            return null;
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    };
    /** Form mit sichtbarem Rand oder Füllung (sonst nur ein Textfeld). */
    const visibleShape = (n) => {
        const st = n.attrs['draw:style-name'];
        return (styles.graphic(st, 'stroke') ?? 'none') !== 'none' || (styles.graphic(st, 'fill') ?? 'none') !== 'none';
    };
    /** Rechteckige Form mit Text – wird Text (mit Rand ein Kasten) statt Zeichnung. */
    const textShape = (n) => {
        if (n.name === 'draw:rect')
            return true;
        if (n.name !== 'draw:custom-shape')
            return false;
        const type = elements(n).find((c) => c.name === 'draw:enhanced-geometry')?.attrs['draw:type'] || 'rectangle';
        return /rect/i.test(type);
    };
    const paragraphsOf = (n) => allBy(n, (x) => x.name === 'text:p' || x.name === 'text:h');
    const plain = (s) => s.replace(/\s+/g, ' ').trim();
    /** Text eines Rahmens als eine Zeile (für Titel). */
    const lineHtml = (holder) => paragraphsOf(holder)
        .map((p) => paragraph(p, 'p').replace(/^<p[^>]*>|<\/p>$/g, '').replace(/<br>/g, ' ').trim())
        .filter(Boolean).join(' ');
    /** Bilder auf die Satzbreite verkleinern – so groß wie auf der Folie im Verhältnis zur Seite. */
    const scaleImg = (img, scale) => img.replace(/ width="(\d+)"/, (_m, w) => ` width="${Math.max(16, Math.round(Number(w) * scale))}"`);
    /**
     * Listen einer Folie aufräumen: PowerPoint teilt eine Liste je Absatzformat
     * in mehrere und setzt einen eingerückten Punkt in leere Listenpunkte der
     * Ebenen darüber. Aufeinanderfolgende Listen werden eine, ein leerer Punkt
     * mit Unterliste hängt am Punkt davor (bzw. fällt am Anfang weg) – sonst
     * stünden leere Aufzählungszeichen im Blatt und die Nummern begännen neu.
     */
    const tidyLists = (html) => {
        const join = (h) => h.replace(/<\/(ul|ol)><\1>/g, '').replace(/<\/li><li>(?=<(ul|ol)>)/g, '');
        for (let before = ''; before !== html;) {
            before = html;
            // Erst zusammenfügen, bis nichts mehr geht – dann am Listenanfang eine Hülle auspacken.
            for (let joined = join(html); joined !== html; joined = join(html))
                html = joined;
            for (const m of html.matchAll(/<(ul|ol)><li>(?=<(?:ul|ol)>)/g)) {
                const outerEnd = elementEnd(html, m.index);
                const inner = m.index + m[0].length;
                const innerEnd = elementEnd(html, inner);
                if (outerEnd > 0 && innerEnd > 0 && html.slice(innerEnd, outerEnd) === `</li></${m[1]}>`) {
                    html = html.slice(0, m.index) + html.slice(inner, innerEnd) + html.slice(outerEnd);
                    break;
                }
            }
        }
        return html;
    };
    // Ein Zeilenumbruch, einzeln fett oder kursiv gesetzt (PowerPoint), ist nur ein Zeilenumbruch.
    const bareBreaks = (html) => {
        for (let before = ''; before !== html;) {
            before = html;
            html = html.replace(/<(strong|em|u|s)>(\s*<br>\s*)<\/\1>/g, '$2');
        }
        return html;
    };
    const slideText = (holder) => bareBreaks(tidyLists(blocks(holder)));
    /** Elemente in Gruppen, die sich entlang einer Achse nicht überlappen (Zeilen bzw. Spalten). */
    const cut = (items, axis) => {
        const TOL = 6;
        const pos = (i) => (axis === 'y' ? i.y : i.x);
        const len = (i) => (axis === 'y' ? i.h : i.w);
        const groups = [];
        let end = -Infinity;
        for (const i of [...items].sort((a, b) => pos(a) - pos(b))) {
            if (!groups.length || pos(i) >= end - TOL)
                groups.push([i]);
            else
                groups[groups.length - 1].push(i);
            end = Math.max(end, pos(i) + len(i));
        }
        return groups;
    };
    /**
     * Anordnung wie auf der Folie: erst Zeilen (übereinander), darin Spalten
     * (nebeneinander) als Spalten-Baustein. In einer Spalte keine weiteren
     * Spalten – Bilder nebeneinander werden dort eine randlose Tabelle.
     */
    const arrange = (items, inColumn) => {
        if (items.length === 1)
            return items[0].html;
        const rows = cut(items, 'y');
        if (rows.length > 1)
            return rows.map((r) => arrange(r, inColumn)).join('');
        const cols = cut(items, 'x');
        if (cols.length < 2)
            return [...items].sort((a, b) => a.y - b.y || a.x - b.x).map((i) => i.html).join('');
        if (inColumn) {
            if (cols.some((c) => c.some((i) => i.kind === 'text')))
                return cols.map((c) => arrange(c, true)).join('');
            stats.tables++;
            return `<table class="ws-table-plain"><tbody><tr>${cols.map((c) => `<td>${arrange(c, true)}</td>`).join('')}</tr></tbody></table>`;
        }
        const groups = cols.length > 4 ? [...cols.slice(0, 3), cols.slice(3).flat()] : cols;
        const left = groups.map((g) => Math.min(...g.map((i) => i.x)));
        const right = Math.max(...items.map((i) => i.x + i.w));
        const spans = left.map((l, k) => (k + 1 < left.length ? left[k + 1] : right) - l);
        const total = spans.reduce((a, b) => a + b, 0) || 1;
        const widths = spans.map((s) => `<col style="width:${((17 * s) / total).toFixed(1)}cm">`).join('');
        return `<table class="ws-columns"><colgroup>${widths}</colgroup><tbody><tr>${groups.map((g) => `<td>${arrange(g, true) || '<p><br></p>'}</td>`).join('')}</tr></tbody></table>`;
    };
    /** Eine Folie als HTML; `prevTitle`: Titel der Folie davor – derselbe wird nicht wiederholt. */
    const slide = (page, prevTitle) => {
        const size = pageSize(page.attrs['draw:master-page-name']);
        const scale = Math.min(1, SHEET_PX / size.w);
        let title = '';
        let titleHtml = '';
        let notes = '';
        const items = [];
        const shapes = [];
        for (const c of elements(page)) {
            if (c.name === 'presentation:notes') {
                // Notizen: unter der Folie als ausgeblendete Lösung (Hinweis für die Lehrkraft).
                for (const f of allBy(c, (x) => x.attrs['presentation:class'] === 'notes')) {
                    const box = elements(f).find((x) => x.name === 'draw:text-box');
                    if (box && textOf(box).trim())
                        notes += slideText(box);
                }
                if (notes)
                    slideStats.notes++;
                continue;
            }
            const cls = c.attrs['presentation:class'] || '';
            if (TEMPLATE_CLASSES.has(cls) || c.attrs['presentation:placeholder'] === 'true')
                continue;
            const b = bounds(c);
            if (!b)
                continue;
            const box = elements(c).find((x) => x.name === 'draw:text-box');
            const holder = box ?? (c.name !== 'draw:frame' && c.name !== 'draw:g' ? c : undefined);
            const hasText = !!holder && !!textOf(holder).trim();
            if (cls === 'title' && hasText && !title) {
                title = plain(textOf(holder));
                titleHtml = lineHtml(holder);
                continue;
            }
            if (c.name === 'draw:frame' && isImageFrame(c)) {
                // Füllt fast die ganze Folie: Hintergrund (Titelfolie), kein Inhalt.
                if (b.w * b.h >= 0.6 * size.w * size.h) {
                    slideStats.backgrounds++;
                    continue;
                }
                // Gedreht (hochkant gestelltes Foto): als Zeichnung, damit die Drehung bleibt.
                const img = /rotate/.test(c.attrs['draw:transform'] || '') ? drawing([c]) : image(c);
                if (img === null)
                    skippedImages++;
                else if (img)
                    items.push({ ...b, html: `<p>${scaleImg(img, scale)}</p>`, kind: 'image', node: c });
                continue;
            }
            if (c.name === 'draw:frame') {
                if (box && hasText) {
                    const inner = slideText(box);
                    items.push({ ...b, html: cls === 'subtitle' ? `<h3>${lineHtml(box)}</h3>` : inner, kind: 'text', node: c, holder: box });
                }
                else if (!box && elements(c).some((x) => x.name === 'draw:object' || x.name === 'draw:object-ole'))
                    skippedImages++;
                continue;
            }
            if (!DRAWINGS.has(c.name))
                continue;
            if (hasText && textShape(c)) {
                const inner = slideText(c);
                items.push({ ...b, html: visibleShape(c) ? `<div class="ws-box">${inner}</div>` : inner, kind: 'text', node: c, holder: c });
            }
            else
                shapes.push(c);
        }
        // Formen (Pfeile, Kästen, Gruppen) werden ein Bild – samt der Textrahmen
        // und Bilder, die auf ihnen liegen (Beschriftungen).
        if (shapes.length) {
            const parts = shapes.map(bounds).filter((r) => !!r);
            const ux = Math.min(...parts.map((r) => r.x));
            const uy = Math.min(...parts.map((r) => r.y));
            const u = { x: ux, y: uy, w: Math.max(...parts.map((r) => r.x + r.w)) - ux, h: Math.max(...parts.map((r) => r.y + r.h)) - uy };
            const overlap = (i) => Math.max(0, Math.min(i.x + i.w, u.x + u.w) - Math.max(i.x, u.x)) * Math.max(0, Math.min(i.y + i.h, u.y + u.h) - Math.max(i.y, u.y));
            const on = items.filter((i) => i.w * i.h > 0 && overlap(i) >= 0.7 * i.w * i.h);
            const img = drawing([...shapes, ...on.map((i) => i.node)]);
            if (img) {
                for (const i of on)
                    items.splice(items.indexOf(i), 1);
                const all = [u, ...on];
                const x = Math.min(...all.map((r) => r.x));
                const y = Math.min(...all.map((r) => r.y));
                items.push({ x, y, w: Math.max(...all.map((r) => r.x + r.w)) - x, h: Math.max(...all.map((r) => r.y + r.h)) - y,
                    html: `<p>${scaleImg(img, scale)}</p>`, kind: 'drawing', node: shapes[0] });
            }
        }
        // Eine kurze Zeile ganz oben unter dem Titel (z. B. „Hintergrund“) ist die Unterüberschrift.
        const top = [...items].sort((a, b) => a.y - b.y)[0];
        if (title && top?.kind === 'text' && top.holder && !/^<h3>/.test(top.html) && top.h <= 60
            && paragraphsOf(top.holder).filter((p) => textOf(p).trim()).length === 1 && plain(textOf(top.holder)).length <= 80
            && items.every((i) => i === top || i.y >= top.y + top.h - 6)) {
            top.html = `<h3>${lineHtml(top.holder)}</h3>`;
        }
        const head = title && title !== prevTitle && titleHtml ? `<h2>${titleHtml}</h2>` : '';
        const body = arrange(items.filter((i) => i.html.trim()), false);
        return { html: head + body + (notes ? `<div data-solution="1">${notes}</div>` : ''), title };
    };
    const slides = (root) => {
        const out = [];
        let prev = '';
        for (const page of elements(root).filter((c) => c.name === 'draw:page')) {
            slideStats.slides++;
            const s = slide(page, prev);
            if (s.title)
                prev = s.title;
            if (!s.html.trim())
                continue;
            // Jede Folie beginnt eine neue Seite.
            if (out.length)
                out.push(PAGEBREAK);
            out.push(s.html);
        }
        return out.join('');
    };
    const html = slideBody ? slides(slideBody) : placeBeside(blocks(body));
    const meta = read('meta.xml');
    const metaTitle = meta ? textOf(find(parseXml(meta), 'dc:title') || '').trim() : '';
    const firstHeading = /<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/.exec(html)?.[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
    const fromFile = basename(fileName || '', extname(fileName || '')).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
    // Der Dateiname zählt zuerst: Die Metadaten bleiben beim Kopieren und Umbenennen stehen und tragen
    // oft den Titel eines älteren Dokuments oder der Vorlage.
    const heading = firstHeading ? decodeHtml(firstHeading) : '';
    const title = fromFile || (slideBody
        ? heading || 'Präsentation'
        : (usableTitle(metaTitle) ? metaTitle : '') || heading || 'Arbeitsblatt');
    const warnings = [];
    if (slideBody && slideStats.slides) {
        warnings.push(`${slideStats.slides} ${slideStats.slides === 1 ? 'Folie' : 'Folien'} übernommen: je Folie eine Seite mit Titel, Text, Listen und Bildern – ohne Folienvorlage (Logo, Fußzeile, Foliennummer), Schriftgrößen und Farben.`);
    }
    if (slideStats.backgrounds) {
        warnings.push(`${slideStats.backgrounds} ${slideStats.backgrounds === 1 ? 'Bild füllte' : 'Bilder füllten'} fast die ganze Folie (Hintergrund) und ${slideStats.backgrounds === 1 ? 'ist' : 'sind'} weggelassen.`);
    }
    if (slideStats.notes) {
        warnings.push(`Notizen zu ${slideStats.notes} ${slideStats.notes === 1 ? 'Folie' : 'Folien'} als ausgeblendete Lösung unter der Folie übernommen.`);
    }
    if (stats.drawings) {
        warnings.push(`${stats.drawings} Zeichnung${stats.drawings === 1 ? '' : 'en'} als Bild übernommen – bitte kurz prüfen: Komplexe Formen werden vereinfacht, Schriften durch Arial ersetzt.`);
    }
    if (skippedDrawings) {
        warnings.push(`${skippedDrawings} Zeichnungselement${skippedDrawings === 1 ? '' : 'e'} nicht übernommen (z. B. Steuerelemente oder Maßlinien).`);
    }
    if (skippedImages) {
        warnings.push(`${skippedImages} Grafik${skippedImages === 1 ? '' : 'en'} in einem Fremdformat (z. B. SVM, WMF, eingebettetes Objekt) nicht übernommen – in LibreOffice als PNG einfügen, dann klappt es.`);
    }
    if (linkedImages) {
        warnings.push(`${linkedImages} Bild${linkedImages === 1 ? ' ist' : 'er sind'} nur verknüpft statt eingebettet – in LibreOffice unter Bearbeiten → Verknüpfungen „Lösen“, dann neu importieren.`);
    }
    if (skippedLarge) {
        warnings.push(`${skippedLarge} Bild${skippedLarge === 1 ? '' : 'er'} zu groß (über 4 MB je Bild bzw. 20 MB insgesamt) – bitte verkleinern.`);
    }
    if (!html.trim())
        warnings.push('Im Dokument wurde kein übertragbarer Inhalt gefunden.');
    return { title, html, warnings, stats };
}
function decodeHtml(s) {
    return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}
