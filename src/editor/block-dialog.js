// ==================== BAUSTEIN BEARBEITEN (LM-EDITOR) ====================
//
// Für den eigenständigen Editor: dieselben Felder wie der Dialog in LearningModules (docspec-editor.js),
// ohne dessen YAML-Ansicht. Zeichenrahmen bearbeitet nur LearningModules, hier lässt er sich nur entfernen.

import { KARO_MAX_WIDTH_CM, latexToMathml, TOC_DEFAULT_LEVELS, TOC_DEFAULT_TITLE } from '../doc/docspec.js';
import { escapeAttr, escapeHtml } from '../util/dom.js';
import { mathmlToLatex, mathmlForEditing, looksLikeMathml } from '../doc/mathml-latex.js';

const TITLES = { karo: 'Schreibfeld', formula: 'Formel', quiz: 'Quiz', group: 'Zeichenrahmen', spacer: 'Platz', toc: 'Inhaltsverzeichnis' };
const SCALES = [0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
const PATTERNS = [['karo', '▦ Karo'], ['linien', '☰ Linien'], ['leer', '▢ Leer (Rahmen)'], ['frei', '◌ Unsichtbar (nur Platz)']];

/** Felder aus dem Formular in den Baustein übernehmen – ohne Formular, damit es sich prüfen lässt. */
export function applyBlockFields(block, f) {
  const { width, pattern, align, scale, ...rest } = block;
  if (block.type === 'karo') {
    const next = { ...rest, lines: Math.max(1, Math.min(60, Math.round(Number(f.height) * 2) || 1)) };
    const cm = Math.round(Number(f.width) * 2) / 2;
    if (cm > 0) next.width = `${Math.min(KARO_MAX_WIDTH_CM, cm)}cm`;
    if (f.pattern && f.pattern !== 'karo') next.pattern = f.pattern;
    return next;
  }
  if (block.type === 'formula') {
    const { math: _old, ...keep } = block;
    const { align: _a, ...plain } = keep;
    return { ...plain, latex: f.latex, ...(f.align ? { align: f.align } : {}) };
  }
  if (block.type === 'quiz') {
    return { ...rest, ...(width !== undefined ? { width } : {}), ...(Number(f.scale) !== 1 ? { scale: Number(f.scale) } : {}) };
  }
  if (block.type === 'toc') {
    // Vorgaben (2 Ebenen, „Inhaltsverzeichnis“) nicht mitspeichern; leerer Titel = keine Überschrift.
    const { levels: _l, title: _t, ...keep } = block;
    const levels = Number(f.levels);
    const title = String(f.title ?? '').trim();
    return { ...keep, ...([1, 3].includes(levels) ? { levels } : {}), ...(title !== TOC_DEFAULT_TITLE ? { title } : {}) };
  }
  return block;
}

const TABLE_MAX = { cols: 20, rows: 100 };
const GRID = { cols: 10, rows: 8 };

/** Tabelle als Baustein: `rows` zählt alle Zeilen, eine Kopfzeile mit; leere Zellen. */
export function tableBlock({ cols, rows, header = false, headerColumn = false }) {
  const row = () => Array.from({ length: cols }, () => '');
  return {
    type: 'table',
    // Eine einzige Zeile ist nie eine Kopfzeile – sonst kämen zwei Zeilen heraus.
    ...(header && rows > 1 ? { header: row() } : {}),
    ...(headerColumn ? { headerColumn: true } : {}),
    rows: Array.from({ length: Math.max(1, header && rows > 1 ? rows - 1 : rows) }, row),
  };
}

/**
 * Tabelle einfügen: Größe im Raster wählen (Zeiger bzw. Finger, ein Klick fügt
 * ein) oder als Zahl eingeben – bis 20 × 100 –, dazu Kopfzeile und Kopfspalte.
 * Liefert den Baustein oder `null`.
 */
export function askTable() {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    const cells = [];
    for (let r = 1; r <= GRID.rows; r++) for (let c = 1; c <= GRID.cols; c++) cells.push(`<button type="button" class="ds-tgrid-cell" data-c="${c}" data-r="${r}" tabindex="-1" aria-label="${c} × ${r}"></button>`);
    overlay.innerHTML = `<form class="import-modules-card ds-widget-dialog ds-table-ask" role="dialog" aria-modal="true" aria-label="Tabelle einfügen">
      <h3>▤ Tabelle einfügen</h3>
      <div class="ds-tgrid" style="grid-template-columns:repeat(${GRID.cols}, 1fr)">${cells.join('')}</div>
      <p class="ds-tgrid-size" aria-live="polite">3 Spalten × 4 Zeilen</p>
      <div class="ds-field-form">
        <label>Spalten <input type="number" name="cols" inputmode="numeric" min="1" max="${TABLE_MAX.cols}" value="3" required></label>
        <label>Zeilen <input type="number" name="rows" inputmode="numeric" min="1" max="${TABLE_MAX.rows}" value="4" required></label>
      </div>
      <div class="ds-field-form">
        <label><input type="checkbox" name="header" checked> Kopfzeile</label>
        <label><input type="checkbox" name="headerColumn"> Kopfspalte</label>
      </div>
      <div class="confirm-actions">
        <button type="submit" class="btn btn-primary">Einfügen</button>
        <button type="button" class="btn btn-secondary" data-cancel>Abbrechen</button>
      </div></form>`;
    document.body.appendChild(overlay);
    const form = overlay.querySelector('form');
    const f = form.elements;
    const size = overlay.querySelector('.ds-tgrid-size');
    const clamp = (v, max) => Math.min(max, Math.max(1, Math.round(Number(v)) || 1));
    const paint = (cols, rows) => {
      for (const b of overlay.querySelectorAll('.ds-tgrid-cell')) b.classList.toggle('on', Number(b.dataset.c) <= cols && Number(b.dataset.r) <= rows);
      size.textContent = `${cols} Spalte${cols === 1 ? '' : 'n'} × ${rows} Zeile${rows === 1 ? '' : 'n'}`;
    };
    const fromFields = () => paint(clamp(f.cols.value, TABLE_MAX.cols), clamp(f.rows.value, TABLE_MAX.rows));
    const done = (value) => { document.removeEventListener('keydown', onKey, true); overlay.remove(); resolve(value); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', onKey, true);
    const block = () => tableBlock({ cols: clamp(f.cols.value, TABLE_MAX.cols), rows: clamp(f.rows.value, TABLE_MAX.rows), header: f.header.checked, headerColumn: f.headerColumn.checked });
    const grid = overlay.querySelector('.ds-tgrid');
    grid.addEventListener('pointerover', (e) => {
      const b = e.target.closest('.ds-tgrid-cell');
      if (b) paint(Number(b.dataset.c), Number(b.dataset.r));
    });
    grid.addEventListener('pointerleave', fromFields);
    grid.addEventListener('click', (e) => {
      const b = e.target.closest('.ds-tgrid-cell');
      if (!b) return;
      f.cols.value = b.dataset.c;
      f.rows.value = b.dataset.r;
      done(block());
    });
    form.addEventListener('input', fromFields);
    overlay.querySelector('[data-cancel]').addEventListener('click', () => done(null));
    form.addEventListener('submit', (e) => { e.preventDefault(); done(block()); });
    fromFields();
    f.cols.select();
  });
}

export function openBlockDialog(start, { apply, remove, cancel = () => {} }) {
  // Labor: Vorgabe im Labor selbst bearbeiten (src/labs/labs.js).
  if (start?.type === 'lab') {
    import('../labs/labs.js').then(({ openLabDialog }) => openLabDialog(start)).then((next) => (next ? apply(next) : cancel()));
    return;
  }
  // Alter „Platz“: wird zum unsichtbaren Schreibfeld (eine Zeile ≈ 0,5 cm), wie in LearningModules.
  const block = start.type === 'spacer'
    ? { ...(start.id ? { id: start.id } : {}), type: 'karo', lines: Number.isInteger(start.lines) ? start.lines : 3, pattern: 'frei' }
    : start;
  const formula = block.type === 'formula' && typeof block.latex === 'string';
  const fields = block.type === 'karo' ? `<div class="ds-field-form">
      <label>Höhe <input type="number" name="height" min="0.5" max="30" step="0.5" value="${(Number.isInteger(block.lines) ? block.lines : 4) / 2}"> cm</label>
      <label>Breite <input type="number" name="width" min="1" max="${KARO_MAX_WIDTH_CM}" step="0.5" placeholder="ganz" value="${escapeAttr(parseFloat(block.width) || '')}"> cm</label>
      <label>Muster <select name="pattern">${PATTERNS.map(([v, l]) => `<option value="${v}" ${v === (block.pattern || 'karo') ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>` : formula ? `<div class="ds-field-form ds-formula-form">
      <label class="ds-fx-label">Formel <select class="ds-fx-mode" title="Gespeichert wird immer LaTeX"><option value="latex">LaTeX</option><option value="mathml">MathML</option></select>
        <textarea class="ds-fx-tex" rows="3" spellcheck="false"></textarea></label>
      <input type="hidden" name="latex" value="${escapeAttr(block.latex)}">
      <div class="ds-fx-preview docspec" aria-live="polite"></div>
      <span class="hint ds-fx-hint"></span>
      <label>Lage <select name="align"><option value="">mittig</option><option value="left" ${block.align === 'left' ? 'selected' : ''}>links</option></select></label>
    </div>` : block.type === 'quiz' ? `<div class="ds-field-form">
      <label>Größe im Blatt <select name="scale">${SCALES.map((v) => `<option value="${v}" ${v === (typeof block.scale === 'number' ? block.scale : 1) ? 'selected' : ''}>${Math.round(v * 100)} %</option>`).join('')}</select></label>
    </div>` : block.type === 'toc' ? `<div class="ds-field-form">
      <label>Ebenen <select name="levels">${[[1, '1 – nur Abschnitte (1.)'], [2, '1–2 – Abschnitte und Aufgaben (1.1)'], [3, '1–3 – auch Teilaufgaben (1.1.1)']].map(([v, l]) => `<option value="${v}" ${v === (block.levels || TOC_DEFAULT_LEVELS) ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Überschrift <input type="text" name="title" maxlength="200" value="${escapeAttr(typeof block.title === 'string' ? block.title : TOC_DEFAULT_TITLE)}" placeholder="leer = keine"></label>
      <p class="hint">Die Einträge kommen aus den Überschriften des Dokuments und ändern sich mit. Im Druck mit Seitenzahlen.</p>
    </div>` : '<p class="hint">Diesen Baustein bearbeitet LearningModules. Hier lässt er sich verschieben oder entfernen.</p>';
  const canEdit = block.type === 'karo' || formula || block.type === 'quiz' || block.type === 'toc';
  const overlay = document.createElement('div');
  overlay.className = 'confirm-overlay';
  overlay.innerHTML = `<form class="import-modules-card ds-widget-dialog">
      <h3>${TITLES[block.type] || 'Baustein'} bearbeiten</h3>
      ${fields}
      <div class="confirm-actions">
        ${canEdit ? '<button type="submit" class="btn btn-primary">Übernehmen</button>' : ''}
        <button type="button" class="btn btn-danger" data-del>Entfernen</button>
        <button type="button" class="btn btn-secondary" data-cancel>Abbrechen</button>
      </div></form>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  const form = overlay.querySelector('form');
  overlay.querySelector('[data-cancel]').addEventListener('click', () => { close(); cancel(); });
  overlay.querySelector('[data-del]').addEventListener('click', () => { remove(); close(); });
  // Formel: Eingabe in LaTeX oder MathML (Wahl je Gerät); gespeichert wird immer LaTeX (verstecktes Feld).
  let fxError = '';
  if (formula) {
    const tex = overlay.querySelector('.ds-fx-tex');
    const mode = overlay.querySelector('.ds-fx-mode');
    const hint = overlay.querySelector('.ds-fx-hint');
    const stored = overlay.querySelector('input[name=latex]');
    const preview = overlay.querySelector('.ds-fx-preview');
    try { mode.value = localStorage.getItem('lm_fx_input') === 'mathml' ? 'mathml' : 'latex'; } catch (_) { mode.value = 'latex'; }
    const HINTS = {
      latex: 'Schreibweise wie in LaTeX: \\frac{a}{b}, \\sqrt{x}, x^2, U_{ges}, \\cdot, \\pi, \\Omega, \\text{V}. Eingefügtes MathML wird umgewandelt.',
      mathml: 'MathML, z. B. aus Word, LibreOffice oder einer Webseite kopiert. Gespeichert wird LaTeX – die Vorschau zeigt, was ankommt.',
    };
    const show = () => {
      if (fxError) { preview.innerHTML = `<p class="ds-error">${escapeHtml(fxError)}</p>`; return; }
      try { preview.innerHTML = `<div class="ds-formula">${latexToMathml(stored.value)}</div>`; }
      catch (err) { preview.innerHTML = `<p class="ds-error">${escapeHtml(err.message)}</p>`; }
    };
    const fill = () => {
      hint.textContent = HINTS[mode.value];
      tex.placeholder = mode.value === 'mathml' ? '<math><mi>I</mi><mo>=</mo><mfrac><mi>U</mi><mi>R</mi></mfrac></math>' : 'z. B. I = \\frac{U}{R}';
      tex.rows = mode.value === 'mathml' ? 5 : 3;
      if (mode.value === 'latex') { tex.value = stored.value; return; }
      try { tex.value = stored.value.trim() ? mathmlForEditing(latexToMathml(stored.value)) : ''; } catch (_) { tex.value = ''; }
    };
    tex.addEventListener('input', () => {
      fxError = '';
      const value = tex.value;
      if (mode.value === 'mathml' || looksLikeMathml(value)) {
        if (!value.trim()) stored.value = '';
        else {
          try {
            stored.value = mathmlToLatex(value);
            if (mode.value === 'latex') tex.value = stored.value; // eingefügtes MathML steht danach als LaTeX da
          } catch (err) { fxError = err.message; }
        }
      } else stored.value = value;
      show();
    });
    mode.addEventListener('change', () => {
      try { localStorage.setItem('lm_fx_input', mode.value); } catch (_) { /* egal */ }
      fxError = '';
      fill();
      show();
      tex.focus();
    });
    fill();
    show();
  }
  (formula ? overlay.querySelector('.ds-fx-tex') : form.querySelector('input:not([type=hidden]), textarea, select'))?.focus();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (fxError) return; // MathML lässt sich nicht lesen – die Vorschau zeigt den Grund
    const values = Object.fromEntries(new FormData(form).entries());
    apply(applyBlockFields(block, values));
    close();
  });
}
