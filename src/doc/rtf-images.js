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

const rgb = (lo, hi) => `rgb(${lo & 255},${(lo >> 8) & 255},${hi & 255})`;

/**
 * WMF → Zeichenliste: { win: {x, y, w, h}, ops: [...] } in logischen Einheiten.
 * ops: { k: 'img', bmp, x, y, w, h } · { k: 'poly', pts, closed, stroke, fill, lw } · { k: 'text', x, y, s, size, font, color, align }.
 * Nur was LibreOffice und Word für Zeichnungen schreiben; Masken (SRCPAINT) bleiben weg.
 */
export function wmfOps(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let off = dv.getUint32(0, true) === 0x9ac6cdd7 ? 22 : 0;
  off += dv.getUint16(off + 2, true) * 2;
  const win = { x: 0, y: 0, w: 0, h: 0 };
  const objs = [];
  const st = { pen: { style: 0, w: 1, color: 'rgb(0,0,0)' }, brush: { style: 0, color: 'rgb(255,255,255)' }, font: { size: 12, face: 'Arial', weight: 400, italic: false }, color: 'rgb(0,0,0)', align: 0, pos: [0, 0] };
  const stack = [];
  const ops = [];
  const add = (o) => { const i = objs.findIndex((x) => x === undefined); if (i < 0) objs.push(o); else objs[i] = o; };
  const pen = () => (st.pen.style === 5 ? null : st.pen.color);
  const fill = () => (st.brush.style === 1 ? null : st.brush.color);
  const lw = () => Math.max(1, st.pen.w);
  while (off + 6 <= b.length) {
    const size = dv.getUint32(off, true);
    const fn = dv.getUint16(off + 4, true);
    if (size < 3 || fn === 0) break;
    const end = Math.min(b.length, off + size * 2);
    const p = off + 6;
    const w = (i) => dv.getInt16(p + i * 2, true);
    const uw = (i) => dv.getUint16(p + i * 2, true);
    switch (fn) {
      case 0x020b: win.y = w(0); win.x = w(1); break;
      case 0x020c: win.h = w(0); win.w = w(1); break;
      case 0x02fa: add({ t: 'pen', style: uw(0) & 15, w: w(1), color: rgb(uw(3), uw(4)) }); break;
      case 0x02fc: add({ t: 'brush', style: uw(0), color: rgb(uw(1), uw(2)) }); break;
      case 0x02fb: {
        let face = '';
        for (let i = p + 18; i < end && b[i]; i++) face += String.fromCharCode(b[i]);
        add({ t: 'font', size: Math.abs(w(0)), weight: w(4), italic: !!(uw(5) & 255), face: face || 'Arial' });
        break;
      }
      case 0x00f7: case 0x0142: add({ t: 'other' }); break; // Palette, Muster
      case 0x012d: { const o = objs[uw(0)]; if (o?.t === 'pen') st.pen = o; else if (o?.t === 'brush') st.brush = o; else if (o?.t === 'font') st.font = o; break; }
      case 0x01f0: objs[uw(0)] = undefined; break;
      case 0x0209: st.color = rgb(uw(0), uw(1)); break;
      case 0x012e: st.align = uw(0); break;
      case 0x001e: stack.push({ ...st }); break;
      case 0x0127: if (stack.length) Object.assign(st, stack.pop()); break;
      case 0x0214: st.pos = [w(1), w(0)]; break;
      case 0x0213: ops.push({ k: 'poly', pts: [st.pos, [w(1), w(0)]], closed: false, stroke: pen(), fill: null, lw: lw() }); st.pos = [w(1), w(0)]; break;
      case 0x0324: case 0x0325: {
        const n = w(0);
        const pts = [];
        for (let i = 0; i < n; i++) pts.push([w(1 + i * 2), w(2 + i * 2)]);
        ops.push({ k: 'poly', pts, closed: fn === 0x0324, stroke: pen(), fill: fn === 0x0324 ? fill() : null, lw: lw() });
        break;
      }
      case 0x041b: { const [bt, r, t, l] = [w(0), w(1), w(2), w(3)]; ops.push({ k: 'poly', pts: [[l, t], [r, t], [r, bt], [l, bt]], closed: true, stroke: pen(), fill: fill(), lw: lw() }); break; }
      case 0x0a32: case 0x0521: {
        let x; let y; let n; let at;
        if (fn === 0x0a32) { y = w(0); x = w(1); n = w(2); at = p + 8 + (uw(3) & 6 ? 8 : 0); } else { n = w(0); at = p + 2; const words = (n + 1) >> 1; y = w(1 + words); x = w(2 + words); }
        let s = '';
        for (let i = 0; i < n && at + i < end; i++) s += String.fromCharCode(b[at + i]);
        try { s = new TextDecoder('windows-1252').decode(b.subarray(at, Math.min(end, at + n))); } catch { /* Latin-1 */ }
        ops.push({ k: 'text', x, y, s, size: st.font.size, font: st.font.face, weight: st.font.weight, italic: st.font.italic, color: st.color, align: st.align });
        break;
      }
      case 0x0f43: case 0x0b41: {
        const rop = dv.getUint32(p, true);
        const q = fn === 0x0f43 ? p + 6 : p + 4; // srcH srcW ySrc xSrc destH destW yDst xDst
        const g = (i) => dv.getInt16(q + i * 2, true);
        if (rop !== 0x00ee0086 && q + 16 + 40 <= end) {
          ops.push({ k: 'img', bmp: dibToBmp(b.subarray(q + 16, end)).bmp, x: g(7), y: g(6), w: g(5), h: g(4) });
        }
        break;
      }
      default: break;
    }
    off = end;
  }
  return { win, ops };
}

/** Zeichenliste auf eine 2D-Fläche. `loadBmp(bytes)` → Promise<Bild> (createImageBitmap). */
export async function drawWmf(ctx, { win, ops }, width, height, loadBmp) {
  const sx = width / (win.w || width);
  const sy = height / (win.h || height);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  const X = (x) => (x - win.x) * sx;
  const Y = (y) => (y - win.y) * sy;
  for (const o of ops) {
    if (o.k === 'img') {
      const im = await loadBmp(o.bmp).catch(() => null);
      if (im) ctx.drawImage(im, X(o.x), Y(o.y), o.w * sx, o.h * sy);
    } else if (o.k === 'poly' && o.pts.length) {
      ctx.beginPath();
      o.pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      if (o.closed) ctx.closePath();
      if (o.fill) { ctx.fillStyle = o.fill; ctx.fill(); }
      if (o.stroke) { ctx.strokeStyle = o.stroke; ctx.lineWidth = Math.max(1, o.lw * sx); ctx.stroke(); }
    } else if (o.k === 'text') {
      ctx.fillStyle = o.color;
      ctx.font = `${o.italic ? 'italic ' : ''}${o.weight >= 600 ? 'bold ' : ''}${Math.max(1, o.size * sy)}px "${o.font}", sans-serif`;
      const v = o.align & 24;
      ctx.textBaseline = v === 24 ? 'alphabetic' : v === 8 ? 'bottom' : 'top';
      const h = o.align & 6;
      ctx.textAlign = h === 6 ? 'center' : h === 2 ? 'right' : 'left';
      ctx.fillText(o.s, X(o.x), Y(o.y));
    }
  }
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
      else if (/\\wmetafile/.test(flat)) {
        // Ganz nachzeichnen (Text und Linien über der Bitmap); die Bitmap allein bleibt als Rückfall.
        const bmp = wmfBitmap(bytes);
        const goal = (k) => Number((flat.match(new RegExp(`\\\\${k}(\\d+)`)) || [])[1]) || 0;
        pic = { type: 'image/bmp', bytes: bmp || new Uint8Array(1), wmf: wmfOps(bytes), widthPx: Math.round(goal('picwgoal') / 15), heightPx: Math.round(goal('pichgoal') / 15) };
        if (!bmp && !pic.wmf.ops.length) pic = null;
      }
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
  // Nacheinander: Gleichzeitiges Ablegen kann sich in die Quere kommen.
  const srcs = [];
  for (let i = 0; i < locals.length; i++) srcs.push(pics[i] ? await toSrc(pics[i], i).catch(() => null) : null);
  let i = 0;
  return html.replace(LOCAL_IMG, (all, head, q) => {
    const src = srcs[i++];
    return src ? `${head}${q}${src}${q}` : all;
  });
}
