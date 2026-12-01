/**
 * Bilder aus dem RTF der Zwischenablage.
 *
 * LibreOffice legt beim Kopieren HTML ab, dessen Bilder auf eigene Zwischendateien zeigen
 * (file:///tmp/lu…/…gif) – die darf der Browser nicht lesen. Dieselben Bilder stehen aber im
 * RTF daneben, in derselben Reihenfolge: als PNG/JPEG oder als WMF/EMF, das die Bitmap
 * einschließt. Hier werden sie herausgelöst (BMP aus WMF/EMF, PNG/JPEG unverändert).
 */

const hexBytes = (hex) => {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
};

/** BITMAPINFO + Bildpunkte → vollständige .bmp-Datei. */
function dibToBmp(dib) {
  const dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const headerSize = dv.getUint32(0, true);
  const bpp = dv.getUint16(14, true);
  const compression = dv.getUint32(16, true);
  let colors = headerSize >= 40 ? dv.getUint32(32, true) : 0;
  if (!colors && bpp <= 8) colors = 1 << bpp;
  const masks = compression === 3 && headerSize === 40 ? 12 : 0;
  const out = new Uint8Array(14 + dib.length);
  const o = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  o.setUint32(2, out.length, true);
  o.setUint32(10, 14 + headerSize + masks + colors * 4, true);
  out.set(dib, 14);
  return { bpp, bmp: out };
}

/** WMF → die Bitmap mit der größten Farbtiefe (LibreOffice legt daneben eine Maske ab). */
function wmfBitmap(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let off = dv.getUint32(0, true) === 0x9ac6cdd7 ? 22 : 0; // Placeable-Kopf
  off += dv.getUint16(off + 2, true) * 2; // Kopfgröße in Worten
  let best = null;
  while (off + 6 <= b.length) {
    const size = dv.getUint32(off, true);
    const fn = dv.getUint16(off + 4, true);
    if (size < 3 || fn === 0) break;
    const end = Math.min(b.length, off + size * 2);
    // META_STRETCHDIB: rop(4) + 9 Worte · META_DIBSTRETCHBLT: rop(4) + 8 Worte · META_SETDIBTODEV: 9 Worte
    const start = fn === 0x0f43 ? off + 6 + 22 : fn === 0x0b41 ? off + 6 + 20 : fn === 0x0d33 ? off + 6 + 18 : 0;
    if (start && start + 40 <= end) {
      const got = dibToBmp(b.subarray(start, end));
      if (!best || got.bpp > best.bpp) best = got;
    }
    off = end;
  }
  return best?.bmp || null;
}

/** EMF → Bitmap aus EMR_STRETCHDIBITS / EMR_STRETCHBLT / EMR_BITBLT (größte Farbtiefe). */
function emfBitmap(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let off = 0;
  let best = null;
  while (off + 8 <= b.length) {
    const type = dv.getUint32(off, true);
    const size = dv.getUint32(off + 4, true);
    if (size < 8) break;
    // offBmiSrc/cbBmiSrc/offBitsSrc/cbBitsSrc stehen je Satzart an anderer Stelle.
    const at = type === 81 ? 48 : type === 76 ? 84 : type === 77 ? 84 : 0;
    if (at && off + at + 16 <= b.length) {
      const [offBmi, cbBmi, offBits, cbBits] = [0, 4, 8, 12].map((d) => dv.getUint32(off + at + d, true));
      if (cbBmi >= 40 && cbBits > 0 && off + offBits + cbBits <= b.length) {
        const dib = new Uint8Array(cbBmi + cbBits);
        dib.set(b.subarray(off + offBmi, off + offBmi + cbBmi), 0);
        dib.set(b.subarray(off + offBits, off + offBits + cbBits), cbBmi);
        const got = dibToBmp(dib);
        if (!best || got.bpp > best.bpp) best = got;
      }
    }
    if (type === 14) break; // EMR_EOF
    off += size;
  }
  return best?.bmp || null;
}

/** Ende der Gruppe, die bei `open` ('{') beginnt. */
function groupEnd(rtf, open) {
  let depth = 0;
  for (let i = open; i < rtf.length; i++) {
    const c = rtf[i];
    if (c === '\\') { i++; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return rtf.length;
}

/**
 * Bilder des RTF in Dokumentreihenfolge: [{ type: 'image/png'|'image/jpeg'|'image/bmp', bytes } | null].
 * null steht für ein Bild, das sich nicht lesen lässt – die Reihenfolge bleibt so erhalten.
 * Ersatzbilder in {\nonshppict …} (Doppel für alte Leser) werden übersprungen.
 */
export function rtfPictures(rtf) {
  const out = [];
  const text = String(rtf || '');
  const re = /\{\\\*\\nonshppict|\{\\pict/g;
  let m;
  while ((m = re.exec(text))) {
    const end = groupEnd(text, m.index);
    if (m[0].includes('nonshppict')) { re.lastIndex = end; continue; }
    const body = text.slice(m.index, end);
    re.lastIndex = end;
    // Unter-Gruppen ({\*\blipuid …}) weg, dann folgt nach den Steuerwörtern der Hex-Block.
    let flat = body.slice(1);
    for (let i = flat.indexOf('{'); i >= 0; i = flat.indexOf('{')) flat = flat.slice(0, i) + flat.slice(groupEnd(flat, i) + 1);
    const words = flat.match(/\\[a-z]+-?\d*/g) || [];
    const bytes = hexBytes(flat.replace(/\\[a-z]+-?\d* ?/g, ''));
    let pic = null;
    try {
      if (words.includes('\\pngblip')) pic = { type: 'image/png', bytes };
      else if (/\\jpegblip/.test(flat)) pic = { type: 'image/jpeg', bytes };
      else if (/\\wmetafile/.test(flat)) { const bmp = wmfBitmap(bytes); pic = bmp && { type: 'image/bmp', bytes: bmp }; }
      else if (/\\emfblip/.test(flat)) { const bmp = emfBitmap(bytes); pic = bmp && { type: 'image/bmp', bytes: bmp }; }
      else if (/\\dibitmap/.test(flat)) pic = { type: 'image/bmp', bytes: dibToBmp(bytes).bmp };
    } catch { pic = null; }
    out.push(pic && pic.bytes.length ? pic : null);
  }
  return out;
}

/** Bilder im HTML, die auf lokale Dateien zeigen (file:…) – nur diese werden ersetzt. */
export const LOCAL_IMG = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(file:[^"']*)\2/gi;

/**
 * file:-Bilder im HTML der Reihe nach durch die Bilder aus dem RTF ersetzen.
 * `toSrc({ type, bytes })` → Promise<Adresse|null> (z. B. PNG abgelegt in der Bildablage).
 */
export async function replaceLocalImages(html, rtf, toSrc) {
  const locals = [...String(html).matchAll(LOCAL_IMG)];
  if (!locals.length || !rtf) return html;
  const pics = rtfPictures(rtf);
  const srcs = await Promise.all(locals.map((_, i) => (pics[i] ? toSrc(pics[i]).catch(() => null) : null)));
  let i = 0;
  return html.replace(LOCAL_IMG, (all, head, q) => {
    const src = srcs[i++];
    return src ? `${head}${q}${src}${q}` : all;
  });
}
