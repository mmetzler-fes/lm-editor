/**
 * Leiste und Menüs um die Tiptap-Fläche (pm-editor.js), gemeinsam für LearningModules
 * (docspec-tiptap.js) und den eigenständigen lm-editor (src/app/text-editor.js).
 * Dialoge, die vom Gastgeber abhängen, kommen über `host`.
 */
import { createPmEditor } from './pm-editor.js';
import { CODE_SIZES, FONT_SIZES } from '../doc/docspec.js';
import { groupRow, ungroup } from '../doc/image-group.js';
import { htmlToDocSpec, specToEditorHtml } from '../doc/docspec-html.js';
import { escapeAttr, showContextMenu } from '../util/dom.js';
import { mountBlockGutter } from './pm-gutter.js';
import { openParagraphDialog } from './paragraph-dialog.js';
import { openSpecialCharDialog } from './special-chars.js';
import { openLinkDialog } from './link-dialog.js';
import { openCropDialog, dataUrlFile } from './image-crop.js';
import { drawioAvailable, drawioToBlock, drawioGroupToBlock } from './drawio.js';

const BLOCK_NAMES = { orientation: 'Bereich', box: 'Kasten', note: 'Hinweis', solution: 'Lösung', columns: 'Spalten', table: 'Tabelle', bulletList: 'Liste', orderedList: 'Liste', codeBlock: 'Code', blockquote: 'Zitat' };
/** Name eines Bausteins am Stück im Menü („🗑 Linien entfernen“). */
function atomName(b) {
  if (b.type === 'karo') return { linien: 'Linien', leer: 'Leeres Feld', frei: 'Freies Feld' }[b.pattern] || 'Karo';
  return { image: 'Bild', group: 'Zeichenrahmen', quiz: 'Quiz', formula: 'Formel', spacer: 'Abstand', pagebreak: 'Seitenumbruch', toc: 'Inhaltsverzeichnis', lab: 'Labor' }[b.type] || 'Baustein';
}
/** Einfügen im Kontextmenü: „¶ Text“ direkt, der Rest im Untermenü – sonst wird das Menü höher als das Fenster. */
function insertMenu(entries) {
  const list = entries.filter((x, i, a) => !(x === '-' && (i === 0 || a[i - 1] === '-')));
  const text = list.find((x) => x !== '-' && /^¶/.test(x.label || ''));
  const rest = list.filter((x) => x !== text);
  while (rest[0] === '-') rest.shift();
  return [...(text ? [text] : []), ...(rest.length ? [{ label: '➕ Einfügen', submenu: rest }] : [])];
}
const COLOR_NAMES = { blau: '🟦 Blau', gruen: '🟩 Grün', orange: '🟧 Orange', lila: '🟪 Lila', grau: '⬜ Grau' };
const HL_NAMES = { gelb: '🟨 Gelb', gruen: '🟩 Grün', blau: '🟦 Blau', rosa: '🩷 Rosa' };
const MARKS = [['bold', '<b>F</b>', 'Fett (Strg+B)'], ['italic', '<i>K</i>', 'Kursiv (Strg+I)'], ['underline', '<u>U</u>', 'Unterstrichen (Strg+U)'],
  ['strike', '<s>D</s>', 'Durchgestrichen'], ['superscript', 'x²', 'Hochgestellt (Strg+H)'], ['subscript', 'x₂', 'Tiefgestellt (Strg+T bzw. Strg+#)'], ['code', '&lt;/&gt;', 'Code im Text']];
const MARKERS = [['', '• Punkt'], ['dash', '– Strich'], ['arrow', '➤ Pfeil'], ['square', '■ Quadrat'], ['check', '☐ Checkliste']];
const NUMBERINGS = [['', '1. 2. 3.'], ['a', 'a) b) c)'], ['i', 'i. ii. iii.']];
const KINDS = `<option value="p">Text</option>
  <optgroup label="Mit Nummer"><option value="section">§ Abschnitt (1.)</option><option value="task">Aufgabe (1.1)</option><option value="subtask">Teilaufgabe (1.1.1)</option></optgroup>
  <optgroup label="Ohne Nummer"><option value="heading">Überschrift 1</option><option value="heading2">Überschrift 2</option><option value="heading3">Überschrift 3</option></optgroup>
  <optgroup label="Liste"><option value="ul">• Aufzählung</option><option value="ol">1. Nummerierung</option></optgroup>
  <option value="note">Hinweis</option>`;

const asImg = (block) => Object.assign(new Image(), { src: block.src, alt: block.alt || '' });
// Kopieren und Speichern stellt der Gastgeber bereit (LearningModules); ohne ihn fehlen die Knöpfe.
const copyImage = async (block) => {
  const tools = window.appImageClipboard;
  if (tools) tools.tell(await tools.copy(asImg(block)));
};
const saveImage = async (block) => {
  const tools = window.appImageClipboard;
  if (tools) tools.tell(await tools.save(asImg(block)));
};
const cutImage = async (block, remove) => {
  const tools = window.appImageClipboard;
  if (!tools) return false;
  const res = await tools.copy(asImg(block));
  tools.tell(res);
  if (res?.ok) { remove?.(); return true; }
  return false;
};

/**
 * Bild zuschneiden (Dialog); das Ergebnis kommt in die Bildablage der App (sonst als data:-URL).
 * Eine Breite in cm schrumpft mit, damit der Rest so groß bleibt wie vorher. null = abgebrochen.
 */
export async function cropImageBlock(block, storeImage = (file) => window.appImageStore?.(file)) {
  const cut = await openCropDialog(block.src);
  if (!cut) return null;
  let src = cut.src;
  try {
    const stored = await storeImage?.(dataUrlFile(cut.src));
    if (stored?.src) src = stored.src;
    else if (stored === null) return null; // Ablage abgebrochen
  } catch (_) { /* ohne Ablage: data:-URL */ }
  const cm = /^(\d+(?:\.\d+)?)cm$/.exec(String(block.width ?? ''))?.[1];
  const width = cm ? `${Math.max(0.5, Math.round(Number(cm) * cut.fraction * 10) / 10)}cm` : block.width;
  return { ...block, src, ...(width ? { width } : {}) };
}

/**
 * Dialog für ein Bild im Text: Breite, Beschreibung; zuschneiden, als eigenes Bild, entfernen.
 * `ops`: { apply(attrs), remove(), toBlock() }.
 */
export function openInlineImageDialog(attrs, { apply, remove, toBlock }, storeImage = (file) => window.appImageStore?.(file)) {
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  const unit = /^(\d+(?:\.\d+)?)(cm|mm|px)$/.exec(String(attrs.width ?? ''));
  const cm = unit ? (unit[2] === 'cm' ? Number(unit[1]) : unit[2] === 'mm' ? Number(unit[1]) / 10 : Math.round((Number(unit[1]) / 96) * 2.54 * 100) / 100) : '';
  overlay.innerHTML = `<form class="import-modules-card ds-para-dialog ds-image-dialog" role="dialog" aria-modal="true">
      <h3>🖼 Bild im Text</h3>
      <div class="ds-pm-image-preview"></div>
      <div class="ds-image-tools">
        ${window.appImageClipboard ? `<button type="button" class="btn btn-secondary btn-sm" data-a="copy" title="Für LibreOffice Draw, Word, OneNote">📋 Kopieren</button>
        <button type="button" class="btn btn-secondary btn-sm" data-a="cut" title="In die Zwischenablage kopieren und entfernen">✂ Ausschneiden</button>
        <button type="button" class="btn btn-secondary btn-sm" data-a="save" title="Als Datei speichern">⬇ Speichern</button>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" data-a="crop" title="Rand wegschneiden – das Original bleibt unverändert">✂ Zuschneiden</button>
        ${drawioAvailable() ? '<button type="button" class="btn btn-secondary btn-sm" data-a="drawio" title="Im Vollbild mit draw.io bearbeiten – Teile verschieben, Linien, Text und Formen ergänzen">📐 draw.io</button>' : ''}
        <button type="button" class="btn btn-secondary btn-sm" data-a="block" title="Eigenes Bild unter dem Absatz – mit Lage, Unterschrift, Rahmen">⬚ Als eigenes Bild</button>
      </div>
      <div class="ds-para-grid">
        <label>Breite<span class="ds-para-in"><input name="width" inputmode="decimal" value="${String(cm).replace('.', ',')}" placeholder="wie das Bild"> cm</span></label>
        <label class="ds-image-wide">Beschreibung (Screenreader)<input name="alt" maxlength="200" value="${escapeAttr(attrs.alt ?? '')}" placeholder="Was zeigt das Bild?"></label>
      </div>
      <p class="hint">Steht in der Zeile wie ein Zeichen, mittig zur Schrift.</p>
      <p class="hint ds-para-error" hidden>Breite bitte als Zahl in cm, 0,2 bis 16,5.</p>
      <div class="confirm-actions">
        <button type="button" class="btn btn-danger ds-image-del" data-a="del">🗑 Entfernen</button>
        <button type="button" class="btn btn-secondary" data-a="cancel">Abbrechen</button>
        <button type="submit" class="btn btn-primary">OK</button>
      </div></form>`;
  document.body.appendChild(overlay);
  let src = attrs.src;
  const preview = overlay.querySelector('.ds-pm-image-preview');
  const show = () => { preview.replaceChildren(Object.assign(new Image(), { src: src || '', alt: '' })); };
  show();
  const close = () => overlay.remove();
  const widthField = overlay.querySelector('[name=width]');
  overlay.addEventListener('click', async (e) => {
    const what = e.target.closest?.('[data-a]')?.dataset?.a;
    if (what === 'cancel') close();
    else if (what === 'del') { remove(); close(); }
    else if (what === 'copy') await copyImage({ ...attrs, src });
    else if (what === 'cut') { if (await cutImage({ ...attrs, src }, remove)) close(); }
    else if (what === 'save') await saveImage({ ...attrs, src });
    else if (what === 'block') { close(); toBlock(); }
    else if (what === 'crop') {
      const typed = Number(widthField.value.trim().replace(',', '.'));
      const cut = await cropImageBlock({ src, ...(typed > 0 ? { width: `${typed}cm` } : {}) }, storeImage);
      if (cut) {
        src = cut.src;
        show();
        const w = /^(\d+(?:\.\d+)?)cm$/.exec(String(cut.width ?? ''))?.[1];
        if (w) widthField.value = w.replace('.', ',');
      }
    } else if (what === 'drawio') {
      const typed = Number(widthField.value.trim().replace(',', '.'));
      overlay.style.display = 'none';
      let saved = false;
      try {
        const next = await drawioToBlock([{ src, width: typed > 0 ? `${typed}cm` : attrs.width }], { store: storeImage });
        if (next) {
          const alt = overlay.querySelector('[name=alt]')?.value.trim() || null;
          apply({ src: next.src, width: next.width ?? (typed > 0 ? `${typed}cm` : attrs.width ?? null), alt });
          saved = true;
          close();
        }
      } finally { if (!saved) overlay.style.display = ''; }
    }
  });
  overlay.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = widthField.value.trim().replace(',', '.');
    let width = attrs.width ?? null;
    if (typed) {
      const n = Number(typed);
      if (!(n >= 0.2 && n <= 16.5)) { overlay.querySelector('.ds-para-error').hidden = false; return; }
      width = `${n}cm`;
    } else width = null;
    const alt = e.target.elements.alt.value.trim();
    apply({ src, width, alt: alt || null });
    close();
  });
}

/**
 * Dialog für ein Bild in einer Tabellenzelle (`cell.images`):
 * Vorschau, Kopieren, Speichern, Ersetzen, Zuschneiden, draw.io, Breite, Beschreibung, Entfernen.
 */
export function openCellImageDialog(cellImg, { storeImage = (file) => window.appImageStore?.(file), page = {} } = {}) {
  const { img, apply, remove } = cellImg;
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  const cm = /^(\d+(?:\.\d+)?)cm$/.exec(String(img.width ?? ''))?.[1] ?? '';
  overlay.innerHTML = `<form class="import-modules-card ds-para-dialog ds-image-dialog" role="dialog" aria-modal="true">
      <h3>🖼 Bild in Tabellenzelle</h3>
      <div class="ds-pm-image-preview"></div>
      <div class="ds-image-tools">
        ${window.appImageClipboard ? `<button type="button" class="btn btn-secondary btn-sm" data-a="copy" title="Für LibreOffice Draw, Word, OneNote">📋 Kopieren</button>
        <button type="button" class="btn btn-secondary btn-sm" data-a="cut" title="In die Zwischenablage kopieren und aus Zelle entfernen">✂ Ausschneiden</button>
        <button type="button" class="btn btn-secondary btn-sm" data-a="save" title="Als Datei speichern">⬇ Speichern</button>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" data-a="replace" title="Anderes Bild wählen">🔁 Ersetzen</button>
        <button type="button" class="btn btn-secondary btn-sm" data-a="crop" title="Rand wegschneiden – das Original bleibt unverändert">✂ Zuschneiden</button>
        ${drawioAvailable() ? '<button type="button" class="btn btn-secondary btn-sm" data-a="drawio" title="Im Vollbild mit draw.io bearbeiten – Teile verschieben, Linien, Text und Formen ergänzen">📐 draw.io</button>' : ''}
      </div>
      <div class="ds-para-grid">
        <label>Breite<span class="ds-para-in"><input name="width" inputmode="decimal" value="${String(cm).replace('.', ',')}" placeholder="wie die Zelle"> cm</span></label>
        <label class="ds-image-wide">Beschreibung (Screenreader)<input name="alt" maxlength="200" value="${escapeAttr(img.alt ?? '')}" placeholder="Was zeigt das Bild?"></label>
      </div>
      <p class="hint ds-para-error" hidden>Breite bitte als Zahl in cm, 0,5 bis 16,5.</p>
      <div class="confirm-actions">
        <button type="button" class="btn btn-danger ds-image-del" data-a="del">🗑 Entfernen</button>
        <button type="button" class="btn btn-secondary" data-a="cancel">Abbrechen</button>
        <button type="submit" class="btn btn-primary">OK</button>
      </div></form>`;
  document.body.appendChild(overlay);
  let src = img.src;
  let drawn = false;
  const preview = overlay.querySelector('.ds-pm-image-preview');
  const widthField = overlay.querySelector('[name=width]');
  const show = () => { preview.replaceChildren(Object.assign(new Image(), { src: src || '', alt: '' })); };
  show();
  const close = () => overlay.remove();
  overlay.addEventListener('click', async (e) => {
    const what = e.target.closest?.('[data-a]')?.dataset?.a;
    if (what === 'cancel') close();
    else if (what === 'del') { remove(); close(); }
    else if (what === 'copy') await copyImage({ ...img, src });
    else if (what === 'cut') { if (await cutImage({ ...img, src }, remove)) close(); }
    else if (what === 'save') await saveImage({ ...img, src });
    else if (what === 'replace') {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
      input.onchange = async () => {
        const file = input.files?.[0];
        const stored = file && await storeImage(file);
        if (stored?.src) { src = stored.src; drawn = true; show(); }
      };
      input.click();
    } else if (what === 'crop') {
      const typed = Number(widthField.value.trim().replace(',', '.'));
      const cut = await cropImageBlock({ src, ...(typed > 0 ? { width: `${typed}cm` } : {}) }, storeImage);
      if (cut) {
        src = cut.src;
        show();
        const w = /^(\d+(?:\.\d+)?)cm$/.exec(String(cut.width ?? ''))?.[1];
        if (w) widthField.value = w.replace('.', ',');
      }
    } else if (what === 'drawio') {
      const typed = Number(widthField.value.trim().replace(',', '.'));
      overlay.style.display = 'none';
      let saved = false;
      try {
        const next = await drawioToBlock([{ src, width: typed > 0 ? `${typed}cm` : img.width }], { store: storeImage, page });
        if (next) {
          const alt = overlay.querySelector('[name=alt]')?.value.trim();
          const { source, ...rest } = img;
          const updated = { ...rest, ...next };
          if (alt) updated.alt = alt; else delete updated.alt;
          apply(updated);
          saved = true;
          close();
        }
      } finally { if (!saved) overlay.style.display = ''; }
    }
  });
  overlay.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = widthField.value.trim().replace(',', '.');
    let width;
    if (typed) {
      const n = Number(typed);
      if (!(n >= 0.5 && n <= 16.5)) { overlay.querySelector('.ds-para-error').hidden = false; return; }
      width = `${n}cm`;
    }
    const alt = e.target.elements.alt.value.trim();
    const { source, ...rest } = img;
    const next = { ...rest, src };
    if (!drawn && source) next.source = source;
    if (width) next.width = width; else delete next.width;
    if (alt) next.alt = alt; else delete next.alt;
    apply(next);
    close();
  });
}

/** Natürliche Breite eines Bilds in cm (96 dpi), höchstens `max`. */
const naturalCm = (src, max) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve(Math.max(0.3, Math.min(max, Math.round(((img.naturalWidth || 96) / 96) * 2.54 * 10) / 10)));
  img.onerror = () => resolve(Math.min(1, max));
  img.src = src;
});

const IMAGE_PLACES = [['', 'wie der Text der Vorlage'], ['float:left', 'neben dem Text, links'], ['float:right', 'neben dem Text, rechts'], ['align:center', 'eigene Zeile, mittig'], ['align:right', 'eigene Zeile, rechts']];

/**
 * Dialog für ein Bild: Breite, Lage, Rahmen, Beschriftung; ersetzen, kopieren, speichern.
 * `storeImage(file)` → `{ src }`: wie ein neues Bild abgelegt wird; ohne Angabe die Ablage von LearningModules.
 */
export function openImageDialog(block, { apply, remove, storeImage = (file) => window.appImageStore?.(file) }) {
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  const place = block.float ? `float:${block.float}` : block.align ? `align:${block.align}` : '';
  const cm = /^(\d+(?:\.\d+)?)cm$/.exec(String(block.width ?? ''))?.[1] ?? '';
  const hcm = /^(\d+(?:\.\d+)?)cm$/.exec(String(block.height ?? ''))?.[1] ?? '';
  // Werkzeuge am Bild unter der Vorschau, unten nur Entfernen | Abbrechen OK – sonst ragt die Knopfreihe aus dem Fenster.
  overlay.innerHTML = `<form class="import-modules-card ds-para-dialog ds-image-dialog" role="dialog" aria-modal="true">
      <h3>🖼 Bild</h3>
      <div class="ds-pm-image-preview"></div>
      <div class="ds-image-tools">
        ${window.appImageClipboard ? `<button type="button" class="btn btn-secondary btn-sm" data-a="copy" title="Für LibreOffice Draw, Word, OneNote">📋 Kopieren</button>
        <button type="button" class="btn btn-secondary btn-sm" data-a="cut" title="In die Zwischenablage kopieren und entfernen">✂ Ausschneiden</button>
        <button type="button" class="btn btn-secondary btn-sm" data-a="save" title="Als Datei speichern">⬇ Speichern</button>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" data-a="replace" title="Anderes Bild wählen – Breite und Lage bleiben">🔁 Ersetzen</button>
        <button type="button" class="btn btn-secondary btn-sm" data-a="crop" title="Rand wegschneiden – das Original bleibt unverändert">✂ Zuschneiden</button>
        ${drawioAvailable() ? '<button type="button" class="btn btn-secondary btn-sm" data-a="drawio" title="Im Vollbild mit draw.io bearbeiten – Teile verschieben, Linien, Text und Formen ergänzen">📐 draw.io</button>' : ''}
      </div>
      <div class="ds-para-grid">
        <label>Breite<span class="ds-para-in"><input name="width" inputmode="decimal" value="${String(cm).replace('.', ',')}" placeholder="${escapeAttr(cm ? '' : String(block.width ?? 'wie das Bild'))}"> cm</span></label>
        <label>Höhe<span class="ds-para-in"><input name="height" inputmode="decimal" value="${String(hcm).replace('.', ',')}" placeholder="aus der Breite"> cm</span></label>
        <label class="ds-image-ratio" title="Gesperrt: Höhe folgt der Breite (und umgekehrt), das Bild wird nicht verzerrt"><input type="checkbox" name="ratio" ${hcm ? '' : 'checked'}> 🔒 Seitenverhältnis</label>
        <label>Lage<select name="place">${IMAGE_PLACES.map(([v, l]) => `<option value="${v}" ${v === place ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>Unterschrift<input name="caption" value="${escapeAttr(block.caption ?? '')}" placeholder="unter dem Bild"></label>
        <label class="ds-image-border"><input type="checkbox" name="border" ${block.border ? 'checked' : ''}> Rahmen</label>
        <label class="ds-image-wide">Beschreibung (Screenreader)<input name="alt" maxlength="200" value="${escapeAttr(block.alt ?? '')}" placeholder="Was zeigt das Bild?"></label>
      </div>
      <p class="hint">16,5 cm heißt „ganze Breite“: Im Querformat füllt das Bild die Zeile.</p>
      <p class="hint ds-para-error" hidden>Breite und Höhe bitte als Zahl in cm, 0,5 bis 25,5.</p>
      <div class="confirm-actions">
        <button type="button" class="btn btn-danger ds-image-del" data-a="del">🗑 Entfernen</button>
        <button type="button" class="btn btn-secondary" data-a="cancel">Abbrechen</button>
        <button type="submit" class="btn btn-primary">OK</button>
      </div></form>`;
  document.body.appendChild(overlay);
  let src = block.src;
  let drawn = false; // in draw.io bearbeitet: die .odg gehört nicht mehr dazu
  const preview = overlay.querySelector('.ds-pm-image-preview');
  // Seitenverhältnis des Bilds (Höhe / Breite), sobald es geladen ist.
  let ratio = 0;
  const num = (name) => Number(overlay.querySelector(`[name=${name}]`).value.trim().replace(',', '.'));
  const put = (name, v) => { overlay.querySelector(`[name=${name}]`).value = v > 0 ? String(Math.round(v * 100) / 100).replace('.', ',') : ''; };
  const locked = () => overlay.querySelector('[name=ratio]').checked;
  // Gesperrt: die andere Angabe nachführen.
  const follow = (from) => {
    if (!locked() || !ratio) return;
    if (from === 'width') put('height', num('width') > 0 ? num('width') * ratio : 0);
    else put('width', num('height') > 0 ? num('height') / ratio : 0);
  };
  const show = () => {
    const img = Object.assign(new Image(), { src: src || '', alt: '' });
    img.addEventListener('load', () => {
      ratio = img.naturalWidth ? img.naturalHeight / img.naturalWidth : 0;
      if (locked()) follow('width');
    });
    preview.replaceChildren(img);
  };
  show();
  overlay.querySelector('[name=width]').addEventListener('input', () => follow('width'));
  overlay.querySelector('[name=height]').addEventListener('input', () => follow('height'));
  overlay.querySelector('[name=ratio]').addEventListener('change', () => follow('width'));
  const close = () => overlay.remove();
  overlay.addEventListener('click', async (e) => {
    const what = e.target.closest?.('[data-a]')?.dataset?.a;
    if (what === 'cancel') close();
    else if (what === 'del') { remove(); close(); } else if (what === 'copy') await copyImage({ ...block, src });
    else if (what === 'cut') { if (await cutImage({ ...block, src }, remove)) close(); }
    else if (what === 'save') await saveImage({ ...block, src });
    else if (what === 'crop') {
      const typed = Number(overlay.querySelector('[name=width]').value.trim().replace(',', '.'));
      const cut = await cropImageBlock({ src, ...(typed > 0 ? { width: `${typed}cm` } : {}) }, storeImage);
      if (cut) {
        src = cut.src;
        show();
        const w = /^(\d+(?:\.\d+)?)cm$/.exec(String(cut.width ?? ''))?.[1];
        if (w) overlay.querySelector('[name=width]').value = w.replace('.', ',');
        overlay.querySelector('[name=ratio]').checked = true; // neuer Ausschnitt: die Höhe folgt
      }
    } else if (what === 'drawio') {
      const typed = Number(overlay.querySelector('[name=width]').value.trim().replace(',', '.'));
      overlay.style.display = 'none';
      let saved = false;
      try {
        const next = await drawioToBlock([{ src, width: typed > 0 ? `${typed}cm` : block.width }], { store: storeImage });
        if (next) {
          src = next.src;
          drawn = true;
          show();
          const w = /^(\d+(?:\.\d+)?)cm$/.exec(String(next.width ?? ''))?.[1];
          if (w) overlay.querySelector('[name=width]').value = w.replace('.', ',');
          overlay.querySelector('[name=ratio]').checked = true;
          // Direkt wie bei „Speichern & beenden“ übernehmen (kein zweites OK nötig).
          saved = true;
          overlay.querySelector('form').requestSubmit();
        }
      } finally { if (!saved) overlay.style.display = ''; }
    } else if (what === 'replace') {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
      input.onchange = async () => {
        const file = input.files?.[0];
        const stored = file && await storeImage(file);
        if (stored?.src) { src = stored.src; show(); }
      };
      input.click();
    }
  });
  overlay.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const { width, height, float, align, border, caption, alt, ...rest } = block;
    if (drawn) delete rest.source;
    const next = { ...rest, src };
    const typed = f.width.value.trim().replace(',', '.');
    if (typed) {
      const n = Number(typed);
      if (!(n >= 0.5 && n <= 25.5)) { overlay.querySelector('.ds-para-error').hidden = false; return; }
      next.width = `${n}cm`;
    } else if (width && !cm) next.width = width; // z. B. 172px bleibt, solange niemand etwas einträgt
    // Höhe: gesperrt ergibt sie sich aus der Breite (nur Höhe eingetragen: daraus die Breite);
    // frei wird sie gespeichert und das Bild gestreckt.
    const typedH = f.height.value.trim().replace(',', '.');
    if (typedH) {
      const h = Number(typedH);
      if (!(h >= 0.5 && h <= 25.5)) { overlay.querySelector('.ds-para-error').hidden = false; return; }
      if (!f.ratio.checked) next.height = `${h}cm`;
      else if (!typed && ratio) next.width = `${Math.round((h / ratio) * 100) / 100}cm`;
    }
    const [field, value] = f.place.value.split(':');
    if (field) next[field] = value;
    if (f.border.checked) next.border = true;
    if (f.caption.value.trim()) next.caption = f.caption.value.trim();
    if (f.alt.value.trim()) next.alt = f.alt.value.trim();
    apply(next);
    close();
  });
}

/**
 * In `box` öffnen. `host`: { spec, onChange(spec), editBlock(block, apply), insertEntries(pm),
 * fullWidthCm(), status(text), tableProps(td)?, imageFromFile(file), hint? }. Ohne `tableProps` fehlt ⚙. Liefert die Fläche (createPmEditor) samt `el`.
 */
export function mountTiptapSurface(box, host) {
  box.innerHTML = `
    <div class="ds-vtoolbar rich-text-toolbar ds-pm-toolbar">
      <button type="button" class="rt-btn ds-pm-plus" title="Einfügen: Quiz, Schreibfeld, Lösung, Formel, Bild …">➕</button>
      <select class="ds-vblock" title="Absatzart">${KINDS}</select>
      ${MARKS.map(([m, label, title]) => `<button type="button" class="rt-btn" data-mark="${m}" title="${title}">${label}</button>`).join('')}
      <span class="ds-tb-sep"></span>
      <button type="button" class="rt-btn" data-dd="size" title="Schriftgröße"><span class="ds-dd-size">pt</span><span class="ds-dd-caret">▾</span></button>
      <button type="button" class="rt-btn" data-dd="color" title="Textfarbe"><span class="ds-dd-a">A</span><span class="ds-dd-caret">▾</span></button>
      <button type="button" class="rt-btn" data-dd="hl" title="Hervorheben">🖍<span class="ds-dd-caret">▾</span></button>
      <button type="button" class="rt-btn" data-dd="align" title="Ausrichtung">≡<span class="ds-dd-caret">▾</span></button>
      <button type="button" class="rt-btn" data-dd="lh" title="Zeilenabstand">↕≡<span class="ds-dd-caret">▾</span></button>
      <button type="button" class="rt-btn" data-dd="ul" title="Aufzählung: Punkt, Strich, Pfeil, Quadrat, Checkliste">•≡<span class="ds-dd-caret">▾</span></button>
      <button type="button" class="rt-btn" data-dd="ol" title="Nummerierung: 1. / a) / i.">1≡<span class="ds-dd-caret">▾</span></button>
      <button type="button" class="rt-btn" data-do="outdent" title="Einzug verkleinern">⇤|</button>
      <button type="button" class="rt-btn" data-do="indent" title="Einzug vergrößern">|⇥</button>
      <span class="ds-tb-sep"></span>
      <button type="button" class="rt-btn" data-do="link" title="Link">🔗</button>
      <button type="button" class="rt-btn" data-do="chars" title="Sonderzeichen: Ω µ ± → α … (wie in LibreOffice)">Ω</button>
      <button type="button" class="rt-btn" data-do="clear" title="Formatierung löschen">T̸</button>
      <button type="button" class="rt-btn" data-do="para" title="Absatz: Abstand vor/nach, Einzug, Zeilenabstand, Ausrichtung – an einer Aufgabe: ihre Punkte">¶ Absatz …</button>
      <button type="button" class="rt-btn" data-dd="table" title="Zeile, Spalte, Zelle, Tabelle" hidden>▤ Tabelle<span class="ds-dd-caret">▾</span></button>
      <span class="ds-tb-sep"></span>
      <button type="button" class="rt-btn" data-do="undo" title="Rückgängig (Strg+Z)">↶</button>
      <button type="button" class="rt-btn" data-do="redo" title="Wiederholen (Strg+Y)">↷</button>
    </div>
    <div class="ds-surface ds-pm-surface worksheet-content lm-paper"></div>
    <p class="hint">${host.hint ?? 'Neuer Editor (Tiptap). '}➕, Rechtsklick oder (+) links am Baustein fügt ein, ⠿ zieht ihn woandershin. Bausteine (grau) anklicken zum Verschieben, Doppelklick zum Bearbeiten, Umschalt+ bzw. Strg+Klick markiert mehrere Bilder (📐 draw.io); Strg+Z macht auch das rückgängig.</p>`;
  const toolbar = box.querySelector('.ds-pm-toolbar');
  const select = toolbar.querySelector('.ds-vblock');
  const refresh = () => {
    select.value = pm.blockKind();
    toolbar.querySelectorAll('[data-mark]').forEach((b) => b.classList.toggle('active', pm.isActive(b.dataset.mark)));
    toolbar.querySelector('[data-dd="table"]').hidden = !pm.inTable();
  };
  const el = box.querySelector('.ds-pm-surface');
  const pm = createPmEditor(el, host.spec, {
    onChange: (spec) => { refresh(); host.onChange(spec); },
    onSelection: () => refresh(),
    editBlock: host.editBlock,
    fullWidthCm: host.fullWidthCm,
    onWarnings: (list) => host.status(`⚠️ ${list.join(' · ')}`),
    imageFromFile: (file) => host.imageFromFile(file),
    // 📋 in der Leiste über einem Bild – nur, wo der Gastgeber Bilder kopieren kann.
    copyImage: window.appImageClipboard ? copyImage : null,
    editInlineImage: (attrs, ops) => openInlineImageDialog(attrs, ops, host.storeImage),
    penSelects: host.penSelects,
    quizView: host.quizView,
  });
  pm.el = el;
  const insertMenu = () => [
    ...(pm.editor.state.selection.$from.parent.isTextblock && host.imageFromFile ? [{ label: '🖼 Bild im Text …', onClick: insertInlineImage }, '-'] : []),
    ...host.insertEntries(pm),
  ];
  // (+) und ⠿ am Rand jedes Bausteins (wie im Stift-Editor).
  mountBlockGutter(el, pm, (x, y) => showContextMenu(x, y, host.insertEntries(pm)));

  /**
   * ⚙-Dialog des alten Editors: arbeitet auf einer Kopie der Tabelle im Dokument (unsichtbar);
   * was er ändert, kommt über die Spec zurück. So gibt es Eigenschaften und Lesen nur einmal.
   */
  const tableDialog = () => {
    const at = pm.tableAt();
    if (!at) return;
    const holder = document.createElement('div');
    holder.hidden = true;
    holder.innerHTML = specToEditorHtml({ content: [pm.blockAt(at.pos)] });
    document.body.appendChild(holder);
    const table = holder.querySelector('table');
    const row = table.rows[at.row] || table.rows[0];
    const cell = row?.cells[at.col] || row?.cells[0];
    let timer = null;
    const watch = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        watch.disconnect();
        const next = htmlToDocSpec(holder.innerHTML).spec.content;
        holder.remove();
        if (next.length) pm.replaceAt(at.pos, next);
      }, 0);
    });
    watch.observe(holder, { attributes: true, childList: true, subtree: true });
    host.tableProps(cell);
    // Abgebrochen: Es kam keine Änderung, der Dialog ist zu – dann wird die Kopie nicht mehr gebraucht.
    const overlay = [...document.querySelectorAll('.confirm-overlay')].pop();
    new MutationObserver((_m, self) => {
      if (overlay?.isConnected) return;
      self.disconnect();
      setTimeout(() => { if (!timer) { watch.disconnect(); holder.remove(); } }, 50);
    }).observe(document.body, { childList: true });
  };
  /** Kleiner Dialog: Breite der Tabelle in cm. */
  const askTableWidth = (pos) => {
    const now = pm.tableWidth(pos);
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `<form class="import-modules-card ds-tprops" role="dialog" aria-modal="true">
        <h3>↔ Breite der Tabelle</h3>
        <label>Breite<span class="ds-para-in"><input name="w" inputmode="decimal" value="${now ? String(now).replace('.', ',') : ''}" placeholder="z. B. 8"> cm</span></label>
        <p class="hint">Feste Spalten werden im gleichen Verhältnis breiter oder schmaler.</p>
        <p class="hint ds-para-error" hidden>Bitte eine Zahl zwischen 1 und 25,5 (A4 quer).</p>
        <div class="confirm-actions"><button type="button" class="btn btn-secondary" data-x>Abbrechen</button><button type="submit" class="btn btn-primary">OK</button></div>
      </form>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('[data-x]').addEventListener('click', close);
    const input = overlay.querySelector('input');
    input.focus();
    input.select();
    overlay.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = Number(String(input.value).trim().replace(',', '.'));
      if (!(v >= 1 && v <= 25.5)) { overlay.querySelector('.ds-para-error').hidden = false; return; }
      close();
      pm.setTableWidth(pos, v);
      // Schmaler als der Inhalt (Text und Innenabstand der Zellen) geht nicht – dann sagen, wie schmal es geht.
      requestAnimationFrame(() => {
        const shown = pm.renderedTableCm?.(pos);
        if (shown && shown > v + 0.2) host.status?.(`ℹ️ Schmaler als ${String(shown).replace('.', ',')} cm geht es mit diesem Inhalt nicht (Text und Innenabstand der Zellen).`);
      });
    });
  };
  /** Zellen teilen (wie LibreOffice): Anzahl und Richtung. */
  const askSplit = () => {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `<form class="import-modules-card ds-tprops" role="dialog" aria-modal="true">
        <h3>⊟ Zellen teilen</h3>
        <label>Teilen in<span class="ds-para-in"><input name="n" type="number" inputmode="numeric" min="2" max="20" value="2"> Zellen</span></label>
        <fieldset class="ds-split-dir"><legend>Richtung</legend>
          <label><input type="radio" name="dir" value="cols" checked> ⇔ nebeneinander (Spalten)</label>
          <label><input type="radio" name="dir" value="rows"> ⇕ untereinander (Zeilen)</label>
        </fieldset>
        <p class="hint">Reicht die Zelle nicht, kommen Spalten bzw. Zeilen dazu – die übrigen Zellen dort werden entsprechend breiter bzw. höher.</p>
        <div class="confirm-actions"><button type="button" class="btn btn-secondary" data-x>Abbrechen</button><button type="submit" class="btn btn-primary">OK</button></div>
      </form>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelector('[data-x]').addEventListener('click', close);
    const f = overlay.querySelector('form');
    f.elements.n.select();
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const n = Math.round(Number(f.elements.n.value));
      if (!(n >= 2 && n <= 20)) { f.elements.n.focus(); return; }
      close();
      if (!pm.table.splitInto(n, f.elements.dir.value)) host.status?.('⊟ Die Zelle ließ sich nicht teilen.');
    });
  };
  /** Tabellenmenü, gegliedert wie in LibreOffice (Tabelle › Einfügen / Löschen / Auswählen / Größe …). */
  const tableMenu = () => {
    const at = pm.tableAt();
    const check = (on, label) => `${on ? '✓ ' : ''}${label}`;
    return [
      { label: '➕ Einfügen', submenu: [
        { label: '⬆ Zeile darüber', onClick: () => pm.table.addRowBefore() },
        { label: '⬇ Zeile darunter', onClick: () => pm.table.addRowAfter() }, '-',
        { label: '⬅ Spalte links', onClick: () => pm.table.addColumnBefore() },
        { label: '➡ Spalte rechts', onClick: () => pm.table.addColumnAfter() },
      ] },
      { label: '✕ Löschen', submenu: [
        { label: 'Zeile', onClick: () => pm.table.deleteRow() },
        { label: 'Spalte', onClick: () => pm.table.deleteColumn() }, '-',
        { label: '🗑 Ganze Tabelle', danger: true, onClick: () => pm.table.deleteTable() },
      ] },
      { label: '⬚ Auswählen', submenu: [
        { label: 'Ganze Tabelle', onClick: () => pm.selectAt(at.pos) },
      ] },
      { label: '⇔ Größe', submenu: [
        pm.selectedColumns(at.pos)
          ? { label: 'Markierte Spalten gleich breit', title: 'Die markierten Spalten teilen sich ihre gemeinsame Breite gleichmäßig', onClick: () => pm.distribute(at.pos, 'cols') }
          : { label: 'Spalten gleichmäßig verteilen', title: 'Alle Spalten gleich breit über die Breite der Tabelle (sonst die Seitenbreite). Mehrere Zellen markiert: nur diese Spalten', onClick: () => pm.distribute(at.pos, 'cols') },
        { label: 'Spaltenbreiten automatisch', title: 'Keine festen Breiten: Die Tabelle füllt die Zeile, die Spalten richten sich nach dem Inhalt', onClick: () => pm.distribute(at.pos, 'auto') },
        { label: 'Zeilen ohne feste Höhe', onClick: () => pm.distribute(at.pos, 'rows') }, '-',
        { label: 'Breite der Tabelle …', title: 'Breite in cm – feste Spalten ändern sich im gleichen Verhältnis. Ziehen geht auch: am rechten Außenrand der Tabelle', onClick: () => askTableWidth(at.pos) },
      ] },
      '-',
      { label: '⊞ Zellen verbinden', onClick: () => pm.table.mergeCells() },
      { label: '⊟ Zellen teilen …', onClick: askSplit },
      '-',
      { label: '⇤ Ausrichtung', submenu: [
        { label: check(!at.node.attrs.position, 'Links'), onClick: () => pm.tablePosition(at.pos, '') },
        { label: check(at.node.attrs.position === 'center', 'Mitte'), onClick: () => pm.tablePosition(at.pos, 'center') },
        { label: check(at.node.attrs.position === 'right', 'Rechts'), title: 'In Spalten: innerhalb der Spalte', onClick: () => pm.tablePosition(at.pos, 'right') },
      ] },
      { label: check(at.node.attrs.headerColumn === true, 'Kopfspalte'), title: 'Erste Spalte als Kopf – fett und hinterlegt, wie die Kopfzeile', onClick: () => pm.toggleHeaderColumn(at.pos) },
      { label: '▦ Tabelle', submenu: [
        { label: '↑ Nach oben', onClick: () => pm.move(-1) },
        { label: '↓ Nach unten', onClick: () => pm.move(1) },
        { label: '⧉ Verdoppeln', onClick: () => pm.duplicate() },
      ] },
      ...(host.tableProps ? ['-', { label: '⚙ Eigenschaften …', onClick: tableDialog }] : []),
    ];
  };
  const menus = {
    size: () => [{ label: 'Standard (wie die Vorlage)', onClick: () => pm.setSize(0) }, '-',
      ...FONT_SIZES.map((pt) => ({ label: `${pt} pt`, onClick: () => pm.setSize(pt) }))],
    color: () => [...Object.entries(COLOR_NAMES).map(([k, label]) => ({ label, onClick: () => pm.setColor(k) })),
      '-', { label: '✕ Automatisch (schwarz)', onClick: () => pm.setColor(null) }],
    hl: () => [...Object.entries(HL_NAMES).map(([k, label]) => ({ label, onClick: () => pm.setHighlight(k) })),
      '-', { label: '✕ Keine', onClick: () => pm.setHighlight(null) }],
    table: tableMenu,
    align: () => [['left', '⇤ Linksbündig'], ['center', '↔ Zentriert'], ['right', '⇥ Rechtsbündig'], ['justify', '☰ Blocksatz']].map(([d, label]) => ({ label, onClick: () => pm.setAlign(d) })),
    lh: () => [[1, 'Einfach'], [1.15, '1,15'], [1.5, '1,5'], [2, 'Doppelt']].map(([v, label]) => ({ label, onClick: () => pm.setLineHeight(v) })),
    ul: () => MARKERS.map(([k, label]) => ({ label, onClick: () => listKind('bulletList', 'marker', k) })),
    ol: () => NUMBERINGS.map(([k, label]) => ({ label, onClick: () => listKind('orderedList', 'numbering', k) })),
  };
  /** Liste anlegen, falls die Auswahl in keiner steht, dann ihre Art setzen. */
  const listKind = (type, field, value) => {
    if (!pm.enclosing(type)) pm.setBlockKind(type === 'bulletList' ? 'ul' : 'ol');
    const list = pm.enclosing(type);
    if (list) pm.updateAttrsAt(list.pos, { [field]: value || null });
  };
  /** Was Kasten und Code über den Text hinaus haben: Titel und Rahmenfarbe, Beschriftung und Größe. */
  const fieldEntries = () => {
    const box = pm.enclosing('box');
    const code = pm.enclosing('codeBlock');
    const ask = (at, field, label) => () => {
      const value = window.prompt(label, at.node.attrs[field] ?? '');
      if (value !== null) pm.updateAttrsAt(at.pos, { [field]: value.trim() || null });
    };
    return [
      ...(box ? [{ label: '▢ Titel des Kastens …', onClick: ask(box, 'title', 'Titel des Kastens') },
        { label: box.node.attrs.shaded ? '▢ Kasten ohne Hintergrund' : '▢ Kasten mit Hintergrund', onClick: () => pm.updateAttrsAt(box.pos, { shaded: box.node.attrs.shaded ? null : true }) }] : []),
      ...(code ? [{ label: code.node.attrs.run ? '🐍 Nicht mehr ausführbar (nur Code)' : '🐍 Als Python ausführbar (▶ im Blatt)',
        onClick: () => pm.updateAttrsAt(code.pos, code.node.attrs.run ? { run: null, view: null } : { run: true }) },
        ...(code.node.attrs.run ? [{ label: code.node.attrs.view === 'result' ? '📊 Code wieder zeigen (normaler Python-Block)' : '📊 Nur Ergebnis zeigen – Code versteckt, mit Reglern',
          onClick: () => pm.updateAttrsAt(code.pos, { view: code.node.attrs.view === 'result' ? null : 'result' }) }] : []),
        { label: '⌨ Beschriftung des Codes …', onClick: ask(code, 'caption', 'Beschriftung, z. B. datei.ino') },
        { label: '⌨ Schriftgröße des Codes', onClick: () => {
          const value = Number(window.prompt(`Schriftgröße in pt (${CODE_SIZES.join(', ')}; leer: Standard)`, code.node.attrs.size ?? ''));
          pm.updateAttrsAt(code.pos, { size: CODE_SIZES.includes(value) ? value : null });
        } }] : []),
    ];
  };

  /** ¶-Dialog aus dem alten Editor: arbeitet auf einem Element, das danach wieder zu Feldern wird. */
  /** Aufgabe bzw. Teilaufgabe an der Schreibmarke – oder null. */
  const taskHead = () => {
    const head = pm.enclosing('heading');
    return head && ['section', 'task', 'subtask'].includes(head.node.attrs.role) ? head : null;
  };
  /** Punkte einer Aufgabe (Klassenarbeit, Auswertung nach Punkten, {{PUNKTE}} der Vorlage). */
  const pointsDialog = () => {
    const head = taskHead();
    if (!head) return;
    {
      const cur = head.node.attrs.points;
      const typed = window.prompt('Punkte dieser Aufgabe (leer: keine). Ihre Quizze teilen sich die Punkte in der Auswertung.', cur ? String(cur).replace('.', ',') : '');
      if (typed === null) return;
      const n = Number(typed.trim().replace(',', '.'));
      if (typed.trim() && !(n > 0 && n <= 1000)) { host.status('Punkte: eine Zahl über 0, z. B. 4 oder 1,5.'); return; }
      pm.updateAttrsAt(head.pos, { points: typed.trim() ? Math.round(n * 100) / 100 : null });
    }
  };
  const paragraphDialog = () => {
    // An einer Aufgabe bzw. Teilaufgabe: ihre Punkte.
    if (taskHead()) { pointsDialog(); return; }
    const at = pm.paragraphAttrs();
    if (!at) { host.status('¶ gilt für Absätze und Listen.'); return; }
    const isList = at.node.type.name !== 'paragraph';
    const { id, joined, extra, ...fields } = at.node.attrs;
    const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null));
    const block = isList ? { type: 'list', ordered: at.node.type.name === 'orderedList', items: ['x'], ...clean } : { type: 'text', text: 'x', ...clean };
    const tmp = document.createElement('div');
    tmp.innerHTML = specToEditorHtml({ content: [block] });
    const target = tmp.firstElementChild;
    const watch = new MutationObserver(() => {
      watch.disconnect();
      const next = htmlToDocSpec(tmp.innerHTML).spec.content[0] || {};
      const attrs = Object.fromEntries(Object.keys(clean).map((k) => [k, null]));
      for (const k of ['align', 'indent', 'firstLine', 'spaceBefore', 'spaceAfter', 'lineHeight']) if (next[k] !== undefined) attrs[k] = next[k];
      for (const k of ['align', 'indent', 'firstLine', 'spaceBefore', 'spaceAfter', 'lineHeight']) if (next[k] === undefined) attrs[k] = null;
      pm.updateAttrsAt(at.pos, attrs);
    });
    watch.observe(target, { attributes: true });
    openParagraphDialog(target);
  };
  /** Sonderzeichen-Dialog: fügt an der Schreibmarke ein, solange er offen ist. */
  const specialChars = () => openSpecialCharDialog({
    insert: (ch) => { if (!pm.insertText(ch)) host.status('Ω: Erst in den Text klicken – dort kommt das Zeichen hin.'); },
    onClose: () => pm.focus(),
  });
  const actions = {
    undo: () => pm.undo(),
    redo: () => pm.redo(),
    clear: () => pm.clearMarks(),
    indent: () => pm.indent(1),
    outdent: () => pm.indent(-1),
    para: paragraphDialog,
    chars: () => specialChars(),
    link: () => {
      const cur = pm.linkInfo();
      openLinkDialog({
        href: cur.href,
        text: cur.text && cur.text !== cur.href ? cur.text : '',
        onOk: ({ href, text }) => { if (!pm.applyLink(href, text)) host.status('🔗: Erst in den Text klicken – dort kommt der Link hin.'); },
        onClose: () => pm.focus(),
      });
    },
  };

  toolbar.querySelectorAll('button').forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
  select.addEventListener('change', () => pm.setBlockKind(select.value));
  toolbar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.mark) { pm.toggleMark(b.dataset.mark); refresh(); }
    else if (b.dataset.do) actions[b.dataset.do]();
    else if (b.dataset.dd) {
      const r = b.getBoundingClientRect();
      showContextMenu(r.left, r.bottom + 4, menus[b.dataset.dd]());
    } else if (b.classList.contains('ds-pm-plus')) {
      const r = b.getBoundingClientRect();
      showContextMenu(r.left, r.bottom + 4, insertMenu());
    }
  });
  /** Bilder nebeneinander in einen Zeichenrahmen: Seitenverhältnisse erst messen. */
  const groupImages = async (run) => {
    const measure = (block) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ src: block.src, alt: block.alt, source: block.source, aspect: img.naturalWidth / (img.naturalHeight || 1) });
      img.onerror = () => resolve({ src: block.src, alt: block.alt, source: block.source });
      img.src = block.src;
    });
    const images = await Promise.all(run.images.map(measure));
    pm.replaceRange(run.from, run.to, [{ type: 'group', ...groupRow(images) }]);
  };
  /** Bild im Text an der Schreibmarke: Datei wählen, ablegen wie andere Bilder, Breite wie das Bild (höchstens 2,5 cm). */
  const insertInlineImage = () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml' });
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const block = await host.imageFromFile?.(file);
      if (!block?.src) return;
      pm.insertInlineImage({ src: block.src, alt: block.alt || null, width: `${await naturalCm(block.src, 2.5)}cm` });
    };
    input.click();
  };
  /** Menüeinträge für ein gewähltes Bild im Text. */
  const inlineImageEntries = () => {
    const sel = pm.selectedInlineImage?.();
    if (!sel) return [];
    return [
      { label: '🖼 Bild im Text …', onClick: () => sel.edit() },
      ...(drawioAvailable() ? [{ label: '📐 In draw.io bearbeiten …', onClick: async () => {
        const next = await drawioToBlock([sel.attrs], { store: host.storeImage, page: drawioPage() });
        if (next) sel.apply?.(next);
      } }] : []),
      ...(window.appImageClipboard ? [
        { label: '📋 Bild kopieren', onClick: () => copyImage(sel.attrs) },
        { label: '✂ Bild ausschneiden', onClick: () => cutImage(sel.attrs, sel.remove) },
        { label: '⬇ Bild speichern', onClick: () => saveImage(sel.attrs) },
      ] : []),
      { label: '⬚ Als eigenes Bild (Baustein)', onClick: () => sel.toBlock() },
      { label: '🗑 Bild entfernen', danger: true, onClick: () => sel.remove?.() },
    ];
  };
  /** Menüeinträge für ein Bild in einer Tabellenzelle (`cell.images`). */
  const cellImageEntries = (cellImg) => {
    if (!cellImg) return [];
    return [
      { label: '✏️ Bild bearbeiten …', onClick: () => openCellImageDialog(cellImg, { storeImage: host.storeImage, page: drawioPage() }) },
      ...(drawioAvailable() ? [{ label: '📐 In draw.io bearbeiten …', onClick: async () => {
        const next = await drawioToBlock([cellImg.img], { store: host.storeImage, page: drawioPage() });
        if (next) { const { source, ...rest } = cellImg.img; cellImg.apply({ ...rest, ...next }); }
      } }] : []),
      ...(window.appImageClipboard ? [
        { label: '📋 Bild kopieren', onClick: () => copyImage(cellImg.img) },
        { label: '✂ Bild ausschneiden', onClick: () => cutImage(cellImg.img, cellImg.remove) },
      ] : []),
      { label: '✂ Zuschneiden …', onClick: async () => {
        const cut = await cropImageBlock(cellImg.img, host.storeImage);
        if (cut) cellImg.apply(cut);
      } },
      ...(window.appImageClipboard ? [
        { label: '⬇ Bild speichern', onClick: () => saveImage(cellImg.img) },
      ] : []),
      { label: '🗑 Bild aus Zelle entfernen', danger: true, onClick: () => cellImg.remove() },
    ];
  };
  /** Seite in draw.io: quer, wenn das Dokument quer ist (Textbreite über 20 cm). */
  const drawioPage = () => ({ landscape: Number(host.fullWidthCm?.()) > 20 });
  // Bereich im anderen Seitenformat: im Hochformat-Blatt quer, im Querformat-Blatt hoch.
  const areaKind = () => (drawioPage().landscape ? 'portrait' : 'landscape');
  const areaWord = () => (areaKind() === 'landscape' ? 'Querformat' : 'Hochformat');
  /** Menüeinträge für den gewählten Baustein am Stück. */
  const atomEntries = () => {
    const sel = pm.selectedBlock();
    if (!sel) return inlineImageEntries();
    const run = pm.imageRun();
    const image = sel.block.type === 'image';
    const moreImage = image ? [
      { label: '↘ Als Bild im Text (wie ein Zeichen)', onClick: () => pm.imageToInline() },
      ...(run ? [{ label: `⊞ Mit den folgenden Bildern gruppieren (${run.images.length})`, onClick: () => { void groupImages(run); } }] : []),
      ...(run && drawioAvailable() ? [{ label: `📐 In draw.io übereinanderlegen (${run.images.length} Bilder) …`, title: 'Die Bilder als Teile einer Grafik – verschieben, übereinanderlegen, ergänzen', onClick: async () => {
        const next = await drawioToBlock(run.images, { page: drawioPage() });
        if (!next) return;
        const { float, align, alt, caption } = run.images[0];
        pm.replaceRange(run.from, run.to, [{ type: 'image', ...(float ? { float } : {}), ...(align ? { align } : {}), ...(alt ? { alt } : {}), ...(caption ? { caption } : {}), ...next }]);
      } }] : []),
    ] : [];
    return [
      { label: '✏️ Bearbeiten', onClick: () => host.editBlock(sel.block, sel.apply) },
      // Grafikbereich: in draw.io bearbeiten (Teile einzeln verschieben).
      ...(image && drawioAvailable() ? [{ label: '📐 In draw.io bearbeiten …', onClick: async () => {
        const next = await drawioToBlock([sel.block], { page: drawioPage() });
        // Die .odg (🖍 In Draw bearbeiten) passt danach nicht mehr dazu.
        if (next) { const { source, ...rest } = sel.block; sel.apply({ ...rest, ...next }); }
      } }] : []),
      ...(image ? [
        ...(window.appImageClipboard ? [
          { label: '📋 Bild kopieren', onClick: () => copyImage(sel.block) },
          { label: '✂ Bild ausschneiden', onClick: () => cutImage(sel.block, () => pm.removeBlock(sel)) },
        ] : []),
        { label: '✂ Zuschneiden …', onClick: async () => { const cut = await cropImageBlock(sel.block); if (cut) sel.apply(cut); } },
        ...(window.appImageClipboard ? [
          { label: '⬇ Bild speichern', onClick: () => saveImage(sel.block) },
        ] : []),
        { label: '🖼 Weitere Bild-Aktionen', submenu: moreImage },
      ] : []),
      // Zeichenrahmen: Bilder als draw.io-Elemente, Textfenster auf einer gesperrten Ebene darüber.
      ...(sel.block.type === 'group' && drawioAvailable() ? [{ label: '📐 In draw.io bearbeiten …', title: 'Bilder in draw.io bearbeiten – die Texte liegen als gesperrte Ebene „Text (Dokument)“ darüber und bleiben Text im Dokument', onClick: async () => {
        const next = await drawioGroupToBlock(sel.block, { page: drawioPage() });
        if (next) sel.apply(next);
      } }] : []),
      ...(sel.block.type === 'group' ? [{ label: '⊟ Gruppierung lösen', onClick: () => sel.apply(ungroup(sel.block)) }] : []),
      // Entfernen ohne Tastatur (Entf geht auch) – z. B. am iPad.
      { label: `🗑 ${atomName(sel.block)} entfernen`, hint: 'Entf', danger: true, onClick: () => pm.removeBlock(sel) },
    ];
  };
  /** Menü für mehrere markierte Bausteine (pm-block-marks.js): Zwischenablage, Gruppieren, Entfernen. */
  const marksMenu = (n) => {
    const clip = (kind) => {
      pm.editor.view.focus();
      // Kopiert über die Auswahl wie Strg+C/X; manche Browser lassen das aus dem Menü nicht zu.
      let ok = false;
      try { ok = document.execCommand(kind); } catch (_) { ok = false; }
      if (!ok) host.status?.(`Bitte ${kind === 'copy' ? 'Strg+C' : 'Strg+X'} drücken – die Markierung bleibt.`);
    };
    const images = drawioAvailable() ? pm.imagesInSelection() : [];
    return [
      { heading: n === 1 ? '1 Baustein markiert' : `${n} Bausteine markiert` },
      { label: '⧉ Kopieren', hint: 'Strg+C', onClick: () => clip('copy') },
      { label: '✂ Ausschneiden', hint: 'Strg+X', onClick: () => clip('cut') },
      '-',
      ...(n >= 2 ? [{ label: '▥ Nebeneinander in 2 Spalten', onClick: () => pm.groupMarked('columns', 2) }] : []),
      ...(n >= 3 ? [{ label: '▥ Nebeneinander in 3 Spalten', onClick: () => pm.groupMarked('columns', 3) }] : []),
      { label: '▭ In einen Kasten', onClick: () => pm.groupMarked('box') },
      { label: `⟲ Im ${areaWord()} setzen`, title: 'Eigene Seiten im anderen Format, gleiche Kopf- und Fußzeile', onClick: () => { if (!pm.groupMarked(areaKind())) host.status?.('⟲ Nur Bausteine der obersten Ebene, und kein Bereich im Bereich.'); } },
      ...(images.length > 1 ? [{
        label: `📐 ${images.length} markierte Bilder in draw.io übereinanderlegen …`,
        onClick: async () => {
          const next = await drawioToBlock(images.map((i) => i.block), { page: drawioPage() });
          if (!next) return;
          const ok = pm.replaceImages(images, { type: 'image', ...next });
          if (!ok) host.status?.('📐 Das Dokument hat sich inzwischen geändert – die Grafik bitte noch einmal übereinanderlegen.');
        },
      }] : []),
      '-',
      { label: n === 1 ? '🗑 Baustein entfernen' : `🗑 ${n} Bausteine entfernen`, hint: 'Entf', danger: true, onClick: () => pm.deleteMarked() },
    ];
  };
  el.addEventListener('dblclick', (e) => {
    const cellImg = pm.cellImageAt?.(e.target);
    if (!cellImg) return;
    e.preventDefault();
    e.stopPropagation();
    openCellImageDialog(cellImg, { storeImage: host.storeImage, page: drawioPage() });
  });
  el.addEventListener('contextmenu', (e) => {
    if (e.shiftKey) return; // Menü des Browsers
    // Eingabefelder in Bausteinen (SQL-Feld, Antwortfeld, Python-Code): Menü des Browsers mit Ausschneiden/Kopieren/Einfügen.
    if (e.target.closest?.('.ds-lab textarea, .ds-lab input, .ds-lab [contenteditable="true"], .py-block textarea')) return;
    e.preventDefault();
    // Mehrere Bausteine markiert (Strg+Klick, ⠿) und in einen davon geklickt: eigenes Menü, Markierung bleibt.
    const top = pm.blockAt(e.clientX, e.clientY);
    const marked0 = pm.markedBlocks();
    if (pm.multiMarked() && top && marked0.includes(top.pos)) {
      showContextMenu(e.clientX, e.clientY, [...marksMenu(marked0.length), '-', { label: '➕ Einfügen', submenu: insertMenu() }]);
      return;
    }
    const cellImg = pm.cellImageAt?.(e.target);
    const atom = !cellImg && e.target.closest?.('[data-pm-atom]');
    const head = !cellImg && !atom && e.target.closest?.('[data-pm="heading"]');
    // Markierung über mehrere Bilder (mit der Maus aufgezogen): bleibt, auch beim Rechtsklick auf ein Bild darin.
    const marked = drawioAvailable() ? pm.imagesInSelection() : [];
    const images0 = marked;
    if (cellImg) cellImg.focusCell();
    else if (atom && marked.length && pm.inSelection(pm.posOfDom(atom))) { /* Markierung behalten */ } else if (atom) pm.selectAt(pm.posOfDom(atom));
    // Überschrift (auch ihre Nummer oder die Punkte): Schreibmarke in den Titel – sonst bliebe z. B. ein gewähltes Karo gewählt.
    else if (head) pm.placeInHeading(head, e.clientX, e.clientY);
    else pm.placeAt(e.clientX, e.clientY);
    const fields = fieldEntries();
    // Baustein unter der Maus – vor dem Setzen der Schreibmarke ermittelt (die kann in einen anderen springen).
    // Nicht bei Absätzen/Überschriften (Tastatur) und Bausteinen am Stück (eigenes Menü) – sonst Kasten, Hinweis, Spalten, Tabelle, Liste, Code ….
    const hit = images0.length ? null : pm.blockAt(e.clientX, e.clientY);
    const under = hit && !['paragraph', 'heading'].includes(hit.node.type.name) && !hit.node.isAtom ? hit : null;
    // Darin (z. B. Code in einer Tabellenzelle): der innerste Baustein – entfernen, Absatz davor/danach.
    const innerHit = images0.length ? null : pm.innerBlockAt(e.clientX, e.clientY);
    const inner = innerHit && !innerHit.node.isAtom && innerHit.pos !== under?.pos ? innerHit : null;
    const areaAt = under?.node.type.name === 'orientation' ? under : pm.enclosing('orientation');
    const area = () => areaAt;
    const underName0 = under && (BLOCK_NAMES[under.node.type.name] || 'Baustein');
    // Tabelle in der Tabelle: „Innere“/„Äußere“, sonst stünde zweimal „Tabelle entfernen“ da.
    const twin = inner && under && inner.node.type.name === under.node.type.name;
    const innerName = inner && (twin ? `Innere ${BLOCK_NAMES[inner.node.type.name] || 'Baustein'}` : (BLOCK_NAMES[inner.node.type.name] || 'Baustein'));
    const underName = twin ? `Äußere ${underName0}` : underName0;
    // Tabelle als Rahmen um Bausteine (Aufgaben-Tabellen, Karos, Lösungen …): auflösen, Inhalt bleibt.
    const TEXTY = ['paragraph', 'heading', 'bulletList', 'orderedList'];
    const wraps = (node) => { let found = false; node.forEach((row) => row.forEach((cell) => cell.forEach((c) => { if (!TEXTY.includes(c.type.name)) found = true; }))); return found; };
    const tableHere = pm.enclosing('table');
    const clip = (cut, pos = null) => {
      let ok = false;
      try { ok = pm.copyAt(pos, cut); } catch (_) { ok = false; }
      if (!ok) host.status?.(`Bitte ${cut ? 'Strg+X' : 'Strg+C'} drücken – die Markierung bleibt.`);
    };
    const clipEntries = [
      ...(pm.hasSelection() ? [
        { label: '✂ Ausschneiden', hint: 'Strg+X', onClick: () => clip(true) },
        { label: '⧉ Kopieren', hint: 'Strg+C', onClick: () => clip(false) },
      ] : []),
      { label: '📋 Einfügen', hint: 'Strg+V', onClick: async () => {
        if (!(await pm.pasteFromClipboard())) host.status?.('📋 Der Browser lässt das Lesen der Zwischenablage nicht zu – bitte Strg+V drücken (oder in den Website-Einstellungen „Zwischenablage“ erlauben).');
      } },
    ];
    const images = drawioAvailable() ? pm.imagesInSelection() : [];
    const selBlock = pm.selectedBlock();
    const selInline = !selBlock ? pm.selectedInlineImage?.() : null;
    const isImageCtx = !!(cellImg || images.length || selBlock?.block.type === 'image' || selBlock?.block.type === 'group' || selInline);
    const primaryEntries = [
      ...(images.length ? [{
        label: images.length > 1 ? `📐 ${images.length} markierte Bilder in draw.io übereinanderlegen …` : '📐 Markiertes Bild in draw.io bearbeiten …',
        title: 'Die Bilder als Teile einer Grafik – verschieben, übereinanderlegen, ergänzen. Text dazwischen bleibt stehen.',
        onClick: async () => {
          const next = await drawioToBlock(images.map((i) => i.block), { page: drawioPage() });
          if (!next) return;
          const { float, align, alt, caption } = images[0].block;
          const ok = pm.replaceImages(images, { type: 'image', ...(float ? { float } : {}), ...(align ? { align } : {}), ...(alt ? { alt } : {}), ...(caption ? { caption } : {}), ...next });
          if (!ok) host.status?.('📐 Das Dokument hat sich inzwischen geändert – die Grafik bitte noch einmal übereinanderlegen.');
        },
      }] : []),
      ...cellImageEntries(cellImg),
      ...(cellImg || images.length ? [] : atomEntries()),
    ];
    const textEntries = [
      ...fields, ...(fields.length ? ['-'] : []),
      ...(taskHead() ? [{ label: `🏅 Punkte der Aufgabe …${Number(taskHead().node.attrs.points) > 0 ? ` (${String(taskHead().node.attrs.points).replace('.', ',')})` : ''}`, onClick: pointsDialog }] : []),
      ...(pm.paragraphAttrs() ? [{ label: '¶ Absatz …', onClick: paragraphDialog }] : []),
      ...(pm.editor.state.selection.$from.parent.isTextblock ? [{ label: 'Ω Sonderzeichen …', onClick: specialChars }] : []),
      // Ohne Tabellen, Formatierung und Bausteine der Quelle – z. B. Text aus einer anderen Tabellenzelle.
      ...(pm.editor.state.selection.$from.parent.isTextblock ? [{
        label: '📋 Als Text einfügen', hint: 'Strg+Umschalt+V',
        onClick: async () => { if (!(await pm.pastePlain())) host.status?.('📋 Der Browser lässt das Lesen der Zwischenablage hier nicht zu – bitte Strg+Umschalt+V drücken.'); },
      }] : []),
      ...(pm.editor.state.selection.$from.parent.isTextblock && host.imageFromFile ? [{ label: '🖼 Bild im Text …', onClick: insertInlineImage }] : []),
    ];
    const blockEntries = [
      { label: '↑ Nach oben', onClick: () => pm.move(-1) },
      { label: '↓ Nach unten', onClick: () => pm.move(1) },
      { label: '⧉ Verdoppeln', onClick: () => pm.duplicate() },
      ...(inner ? [
        '-',
        { label: `¶ Absatz vor ${innerName === 'Baustein' ? 'dem Baustein' : `„${innerName}“`}`, onClick: () => pm.paragraphBeside(inner, false) },
        { label: `¶ Absatz nach ${innerName === 'Baustein' ? 'dem Baustein' : `„${innerName}“`}`, onClick: () => pm.paragraphBeside(inner, true) },
        { label: `🗑 ${innerName} entfernen`, danger: true, onClick: () => pm.removeBlock(inner) },
      ] : []),
      ...(under?.node.type.name === 'table' && wraps(under.node) ? [{
        label: `⊟ ${twin ? 'Äußere Tabelle' : 'Tabelle'} auflösen`,
        title: 'Der Inhalt der Zellen (z. B. die inneren Tabellen) bleibt und steht untereinander – dann lassen sich Lösungen dazwischen einfügen',
        onClick: () => pm.ungroup(under.pos),
      }] : []),
      ...(under && ['box', 'columns'].includes(under.node.type.name) ? [{
        label: under.node.type.name === 'box' ? '⊟ Kasten auflösen' : '⊟ Spalten auflösen',
        onClick: () => pm.ungroup(under.pos),
      }] : []),
      // Hoch-/Querformat-Bereich um die Stelle: auflösen (Inhalt bleibt) – auch aus einem Absatz darin heraus.
      ...(area() ? [{
        label: `⊟ ${area().node.attrs.orientation === 'portrait' ? 'Hochformat' : 'Querformat'}-Bereich auflösen`,
        title: 'Die Bausteine bleiben, sie stehen wieder im Format des Blatts',
        onClick: () => pm.ungroup(area().pos),
      }] : []),
      ...(under ? [{ label: `🗑 ${underName} entfernen`, danger: true, onClick: () => pm.removeBlock(under) }] : []),
    ];
    /** Die Tabelle an der Schreibmarke (die innerste) als Ganzes: wählen, kopieren, ausschneiden. */
    function tableWhole() {
      if (!tableHere) return [];
      const name = twin && tableHere.pos !== under?.pos ? 'Innere Tabelle' : 'Tabelle';
      return ['-',
        { label: `⬚ ${name} auswählen`, onClick: () => pm.selectAt(tableHere.pos) },
        { label: `⧉ ${name} kopieren`, onClick: () => clip(false, tableHere.pos) },
        { label: `✂ ${name} ausschneiden`, onClick: () => clip(true, tableHere.pos) },
      ];
    }
    // Bei Bildern (in Tabellen, im Text oder als Baustein) bleiben die Bild-Aktionen direkt oben;
    // Tabelle, Text und Baustein-Aktionen wandern in übersichtliche Untermenüs, damit das Menü kurz bleibt.
    const tableSub = pm.inTable() ? {
      label: '▦ Tabelle',
      submenu: [
        ...tableMenu(),
        ...tableWhole(),
        ...(under?.node.type.name === 'table' ? ['-', { label: `🗑 ${underName} entfernen`, danger: true, onClick: () => pm.removeBlock(under) }] : []),
      ],
    } : null;
    const entries = isImageCtx ? [
      ...primaryEntries,
      '-',
      ...clipEntries, '-',
      ...(tableSub ? [tableSub] : []),
      ...(textEntries.length ? [{ label: pm.inTable() ? '¶ Zelle & Text' : '¶ Text & Absatz', submenu: textEntries }] : []),
      { label: '↕ Baustein', submenu: under?.node.type.name === 'table' ? blockEntries.slice(0, -1) : blockEntries },
      { label: '➕ Einfügen', submenu: insertMenu() },
    ] : [
      ...primaryEntries, ...(primaryEntries.length ? ['-'] : []),
      ...clipEntries, '-',
      ...(pm.inTable() ? [...tableMenu(), ...tableWhole(), '-'] : []),
      ...textEntries,
      ...blockEntries,
      // Alles zum Einfügen als Untermenü – das Menü bleibt kurz (➕ in der Leiste und (+) am Rand zeigen die Liste direkt).
      '-', { label: '➕ Einfügen', submenu: insertMenu() },
    ];
    showContextMenu(e.clientX, e.clientY, entries);
  });
  refresh();
  return pm;
}
