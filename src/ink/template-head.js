// ==================== KOPFZEILE DER VORLAGE (VORSCHAU) ====================
//
// Der Renderer setzt ein Blatt ohne Inhalt mit der Vorlage eines Dokuments;
// von Seite 1 bleibt der Streifen bis zum Ende der Kopfzeile. Stift-Editor und
// Modul-Editor setzen ihn oben aufs Blatt – nur zur Ansicht.

let pdfjs = null;
async function pdfLib() {
  if (!pdfjs) {
    pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  }
  return pdfjs;
}

/** Streifen aus dem PDF (ArrayBuffer): { src, cm } – Höhe in cm ab der Blattkante. */
export async function headStripFromPdf(data) {
  return (await headStripsFromPdf(data, 1))[0];
}

/**
 * Marke am Anfang des Inhalts im leeren Blatt (headSpec): Ihre Lage im PDF sagt, wo der Text der Seite
 * beginnt – die Kopfzeile wächst in LibreOffice mit ihrem Inhalt über ihre Mindesthöhe hinaus.
 */
export const BODY_MARK = 'LMTOP';
export const BODY_MARK_BLOCK = { type: 'text', text: `[${BODY_MARK}]{grau,8pt}` };
/** Inhalt des leeren Blatts für die Kopfzeilen: Marke, dann n−1 Seitenumbrüche (n Seiten). */
export const headSpecContent = (n = 1) => [BODY_MARK_BLOCK, ...Array.from({ length: Math.max(0, Math.min(98, n - 1)) }, () => ({ type: 'pagebreak' }))];

/**
 * Streifen jeder Seite (höchstens `max`): [{ src, cm }] – etwa Kopfzeilen mit „Seite 2/5“.
 * Steht die Marke im Blatt: `list.bodyTopCm` = Beginn des Inhalts ab der Blattkante.
 */
export async function headStripsFromPdf(data, max = 99) {
  const lib = await pdfLib();
  const pdf = await lib.getDocument({ data: new Uint8Array(data) }).promise;
  const out = [];
  let bodyTopCm = 0;
  for (let i = 1; i <= Math.min(pdf.numPages, max); i++) {
    const page = await pdf.getPage(i);
    if (i === 1) bodyTopCm = await markTopCm(page);
    out.push(await stripOf(page, bodyTopCm));
  }
  out.bodyTopCm = bodyTopCm;
  return out;
}

/** Oberkante der Marke in cm ab der Blattkante (0: nicht gefunden). */
async function markTopCm(page) {
  try {
    const vp = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    const hit = items.find((it) => String(it.str || '').includes(BODY_MARK));
    if (!hit) return 0;
    const size = hit.height || Math.abs(hit.transform[3]) || 8;
    // Grundlinie minus Schriftgröße ≈ Oberkante der Zeile (pt → cm).
    const topPt = vp.height - hit.transform[5] - size;
    return Math.max(0, topPt / 72 * 2.54);
  } catch (_) {
    return 0;
  }
}

async function stripOf(page, bodyTopCm = 0) {
  const scale = 2;
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  // Von oben: erste Zeile mit Inhalt, dann bis zur ersten Lücke von 1 cm (danach käme nur noch die Fußzeile).
  const pxPerCm = canvas.height / (vp.height / scale / 72 * 2.54);
  const { data: px } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const inked = (y) => {
    for (let x = 0; x < canvas.width; x += 2) {
      const i = (y * canvas.width + x) * 4;
      if (px[i] < 200 || px[i + 1] < 200 || px[i + 2] < 200) return true;
    }
    return false;
  };
  let y = 0;
  while (y < canvas.height && !inked(y)) y++;
  let last = y;
  for (; y < canvas.height && y - last < pxPerCm; y++) if (inked(y)) last = y;
  if (last <= 0 || last >= canvas.height) throw new Error('Die Vorlage hat keine Kopfzeile.');
  let cut = Math.min(canvas.height, last + Math.round(pxPerCm * 0.3));
  // Die Marke gehört nicht zum Streifen: höchstens bis kurz davor.
  if (bodyTopCm > 0) cut = Math.min(cut, Math.round((bodyTopCm - 0.05) * pxPerCm));
  const strip = document.createElement('canvas');
  strip.width = canvas.width;
  strip.height = cut;
  strip.getContext('2d').drawImage(canvas, 0, 0);
  return { src: strip.toDataURL('image/png'), cm: cut / pxPerCm };
}
