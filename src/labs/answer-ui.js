// ==================== ANTWORTFELD ====================
//
// Freie Antwort der Schüler – in der Klassenarbeit bewertet sie die Lehrkraft (Ergebnisansicht).
// Arten (Vorgabe `format`): text, relation (Relationenmodell: Primärschlüssel unterstrichen,
// Fremdschlüssel gestrichelt), code (Schreibmaschinenschrift). Gespeichert wird reiner Text mit
// `++PK++` und `+~FK~+` (lab-core.js answerRuns).

import { h } from './labs.js';
import { answerHtml, ANSWER_FORMATS } from './lab-core.js';

const FORMAT_LABELS = { text: 'Text', relation: 'Relationenmodell (PK unterstrichen, FK gestrichelt)', code: 'Code (Schreibmaschinenschrift)' };
const clone = (v) => JSON.parse(JSON.stringify(v ?? null));

// ---- Relationenmodell: bearbeitbares Feld ↔ Text mit Markierungen ----

function toMarkup(root) {
  let out = '';
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) out += c.nodeValue.replace(/ /g, ' ');
      else if (c.nodeName === 'BR') out += '\n';
      else if (c.nodeName === 'U' && (c.classList.contains('ans-pk') || c.classList.contains('ans-fk'))) {
        const t = c.textContent.replace(/ /g, ' ');
        if (t.trim()) out += c.classList.contains('ans-pk') ? `++${t}++` : `+~${t}~+`;
        else out += t;
      } else if (c.nodeName === 'DIV' || c.nodeName === 'P') {
        if (out && !out.endsWith('\n')) out += '\n';
        walk(c);
      } else walk(c);
    }
  };
  walk(root);
  return out.replace(/\n$/, '');
}

function fromMarkup(root, text) {
  root.innerHTML = answerHtml(text, 'relation');
}

/**
 * Nur PK/FK-Markierungen und Zeilenumbrüche bleiben im Feld. Chrome übernimmt sonst eine gelöschte
 * Unterstreichung als „Schreibformat“ (<u> ohne Klasse bzw. text-decoration): Alles Getippte erschien
 * unterstrichen, eine PK darin doppelt – gespeichert wurde es aber ohne (Klassenarbeit 2026-12-10).
 * Die Schreibmarke bleibt an ihrer Stelle im Text.
 */
function cleanField(root) {
  const stray = [...root.querySelectorAll('*')].filter((el) => {
    if (el.nodeName === 'BR') return false;
    if (el.nodeName === 'U' && (el.classList.contains('ans-pk') || el.classList.contains('ans-fk'))) {
      return !!el.parentElement?.closest('u.ans-pk, u.ans-fk'); // verschachtelt: innere weg
    }
    if ((el.nodeName === 'DIV' || el.nodeName === 'P') && !el.getAttribute('style')) return false;
    return true;
  });
  if (!stray.length) return false;
  const caret = caretOffset(root);
  for (const el of stray.reverse()) el.replaceWith(...el.childNodes);
  root.normalize();
  if (caret !== null) setCaret(root, caret);
  return true;
}

/** Schreibmarke als Zeichenzahl im Feld (Text und <br>). */
function caretOffset(root) {
  const sel = window.getSelection();
  if (!sel?.rangeCount || !root.contains(sel.focusNode)) return null;
  const r = document.createRange();
  r.selectNodeContents(root);
  r.setEnd(sel.focusNode, sel.focusOffset);
  const frag = r.cloneContents();
  return (frag.textContent || '').length + frag.querySelectorAll('br').length;
}

function setCaret(root, n) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let left = n;
  const r = document.createRange();
  r.selectNodeContents(root);
  r.collapse(false);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 3) {
      if (left <= node.nodeValue.length) { r.setStart(node, left); r.collapse(true); break; }
      left -= node.nodeValue.length;
    } else if (node.nodeName === 'BR') {
      if (left === 0) { r.setStartBefore(node); r.collapse(true); break; }
      left -= 1;
    }
  }
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
}

/** Markierung (pk/fk) um die Auswahl – oder entfernen, wenn die Auswahl schon in einer steckt. */
function markSelection(root, kind) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return false;
  const inside = (node) => (node.nodeType === 1 ? node : node.parentElement)?.closest?.('u.ans-pk, u.ans-fk');
  const wrap = inside(range.startContainer);
  if (wrap && root.contains(wrap) && (kind === null || wrap === inside(range.endContainer))) {
    // Schon markiert: aufheben (bzw. die Art wechseln)
    if (kind && !wrap.classList.contains(`ans-${kind}`)) {
      wrap.className = `ans-${kind}`;
      wrap.style.textDecorationStyle = kind === 'fk' ? 'dashed' : '';
    } else wrap.replaceWith(document.createTextNode(wrap.textContent));
    root.normalize();
    return true;
  }
  if (range.collapsed || !kind) return false;
  const text = range.toString();
  if (!text.trim() || /\n/.test(text)) return false;
  const u = document.createElement('u');
  u.className = `ans-${kind}`;
  if (kind === 'fk') u.style.textDecorationStyle = 'dashed';
  u.textContent = text;
  range.deleteContents();
  range.insertNode(u);
  sel.removeAllRanges();
  const after = document.createRange();
  after.setStartAfter(u);
  after.collapse(true);
  sel.addRange(after);
  root.normalize();
  return true;
}

export function mount(el, { state, mode, onChange, exam = false }) {
  const teacher = mode === 'teacher';
  let st = clone(state) || {};
  if (!ANSWER_FORMATS.includes(st.format)) st.format = 'text';
  if (!Number.isInteger(st.lines)) st.lines = 4;
  const changed = () => onChange?.(getState());

  el.classList.add('lab-answer');
  const box = h('div', { class: 'ans-box' });
  const solBox = h('div', { class: 'ans-solution' });
  const settings = h('div', { class: 'ans-settings' });
  el.replaceChildren(settings, box, solBox);

  let field = null; // textarea oder bearbeitbares Feld
  const valueOf = () => (field ? (field.tagName === 'TEXTAREA' ? field.value : toMarkup(field)) : st.text || '');
  const stop = (e) => e.stopPropagation(); // Stift-Editor/Durchlauf: Tasten gehören dem Feld

  function paintField() {
    const minH = `${st.lines * 1.6 + 0.6}em`;
    if (st.format === 'relation') {
      field = h('div', { class: 'ans-input ans-rel', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Antwort', spellcheck: 'false' });
      field.style.minHeight = minH;
      fromMarkup(field, st.text || '');
      field.addEventListener('keydown', (e) => {
        stop(e);
        if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertLineBreak') || document.execCommand('insertText', false, '\n'); }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'u') { e.preventDefault(); if (markSelection(field, 'pk')) input(); }
      });
      field.addEventListener('paste', (e) => {
        e.preventDefault();
        const t = e.clipboardData?.getData('text/plain') || '';
        document.execCommand('insertText', false, t);
      });
      const btn = (label, title, kind) => h('button', { type: 'button', class: 'lab-btn', title, onmousedown: (e) => e.preventDefault(), onclick: () => { if (markSelection(field, kind)) input(); else field.focus(); } }, label);
      const bar = h('div', { class: 'ans-bar' },
        btn('PK unterstreichen', 'Markierten Text als Primärschlüssel unterstreichen (Strg+U)', 'pk'),
        btn('FK gestrichelt', 'Markierten Text als Fremdschlüssel gestrichelt unterstreichen', 'fk'),
        btn('Markierung entfernen', 'Unterstreichung an der Schreibmarke entfernen', null),
        h('span', { class: 'lab-hint', text: 'Text markieren, dann klicken.' }));
      box.replaceChildren(bar, field);
    } else {
      field = h('textarea', { class: `ans-input${st.format === 'code' ? ' ans-code' : ''}`, rows: st.lines, spellcheck: st.format === 'code' ? 'false' : 'true', 'aria-label': 'Antwort' });
      field.value = st.text || '';
      field.addEventListener('keydown', (e) => {
        stop(e);
        if (st.format === 'code' && e.key === 'Tab') {
          e.preventDefault();
          const { selectionStart: a, selectionEnd: b } = field;
          field.setRangeText('  ', a, b, 'end');
          input();
        }
      });
      box.replaceChildren(field);
    }
    field.addEventListener('input', input);
    field.addEventListener('pointerdown', stop);
    if (teacher) field.setAttribute('placeholder', 'Anfangstext (optional) – hier steht, was die Schüler zu Beginn sehen');
  }
  let timer = null;
  function input() {
    if (field && field.tagName !== 'TEXTAREA') cleanField(field);
    st.text = valueOf();
    clearTimeout(timer);
    timer = setTimeout(changed, 250);
  }

  function paintSettings() {
    settings.replaceChildren();
    if (!teacher) return;
    const fmt = h('select', { class: 'lab-input', 'aria-label': 'Art der Antwort' }, ...ANSWER_FORMATS.map((f) => h('option', { value: f, selected: st.format === f }, FORMAT_LABELS[f])));
    fmt.addEventListener('change', () => { st.text = valueOf(); st.format = fmt.value; paintField(); changed(); });
    const lines = h('input', { type: 'number', class: 'lab-input', min: 1, max: 40, value: st.lines, style: 'width:4.5em', 'aria-label': 'Höhe in Zeilen' });
    lines.addEventListener('change', () => { st.lines = Math.max(1, Math.min(40, Math.round(Number(lines.value) || 4))); lines.value = st.lines; paintField(); changed(); });
    const sol = h('textarea', { class: 'ans-input ans-solution-input', rows: 3, placeholder: 'Musterlösung (optional) – Schüler sehen sie nur mit 💡; im Lösungsdruck als Lösung' });
    sol.value = st.solution || '';
    sol.addEventListener('keydown', stop);
    sol.addEventListener('input', () => { if (sol.value.trim()) st.solution = sol.value; else delete st.solution; clearTimeout(timer); timer = setTimeout(changed, 250); });
    settings.append(
      h('div', { class: 'lab-row' }, h('label', {}, 'Art ', fmt), h('label', {}, 'Höhe (Zeilen) ', lines),
        h('span', { class: 'lab-hint', text: 'Bewertet die Lehrkraft (Ergebnisse der Klassenarbeit). Punkte: an der Aufgabe.' })),
      h('details', { class: 'ans-sol-teacher', open: !!st.solution }, h('summary', {}, '💡 Musterlösung'), sol));
  }

  function paintSolution() {
    solBox.replaceChildren();
    if (teacher || exam || !st.solution) return;
    const panel = h('div', { class: 'ans-solution-panel', hidden: true });
    panel.innerHTML = answerHtml(st.solution, st.format);
    solBox.append(h('button', { type: 'button', class: 'lab-btn', onclick: () => { panel.hidden = !panel.hidden; } }, '💡 Musterlösung'), panel);
  }

  function getState() {
    const out = clone({ ...st, text: valueOf() });
    if (!teacher) { delete out.solution; }
    return out;
  }
  function setState(next) {
    st = { ...st, ...(clone(next) || {}) };
    if (!ANSWER_FORMATS.includes(st.format)) st.format = 'text';
    paintSettings();
    paintField();
    paintSolution();
  }

  /** Antwort für Durchlauf und Klassenarbeit – die Punkte vergibt die Lehrkraft. */
  function answer(blockId) {
    const text = valueOf();
    return {
      moduleId: `lab:${blockId}`, moduleTitle: 'Antwort', moduleType: 'textAnswer',
      pending: true, isCorrect: false, points: 0,
      userAnswer: text.trim() ? text : '(leer)', answerFormat: st.format,
      score: 'wird von der Lehrkraft bewertet', correctAnswer: '',
    };
  }

  paintSettings();
  paintField();
  paintSolution();
  return { getState, setState, answer, destroy() { clearTimeout(timer); } };
}
