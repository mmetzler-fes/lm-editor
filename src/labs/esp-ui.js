// ==================== ESP32-LABOR (Bedienung) ====================
//
// Links das Arduino-Programm (C++, farbig, Zeilennummern, Haltepunkte per Klick auf die Nummer), darunter
// Meldungen und Variablen; rechts das Carrier-Board (Taster drücken, Jumper stecken, Poti drehen), Regler für
// Poti/LDR/Temperatur und der serielle Monitor. ▶ Start übersetzt und startet das Programm im Worker
// (esp-worker.js); ⏸ hält an, ⏭ führt eine Anweisung aus, ⏹ beendet. Kern: esp-lang.js, esp-sim.js.
//
// Stand: { code, board: { display, analog, backlight, speaker, bounce }, inputs: { poti, ldr, temp } }
// Vorgabe der Lehrkraft: { code (Startcode), board, examples (Beispiele für Schüler, Vorgabe an),
//   solution (Musterlösung, Schüler nur mit 💡), tests (Prüfungen = aufgezeichnete Abläufe, esp-test.js),
//   examTests (Klassenarbeit: Schüler sehen, welche Prüfungen bestanden sind) }.
// Bewertung (Durchlauf, Klassenarbeit): answer() – die Prüfungen laufen nach jeder Änderung still in einem eigenen
// Worker; bei Abgaben über einen Link prüft der Server noch einmal (src/results/esp-check.ts).

import { h } from './labs.js';
import { highlightCode } from './code-core.js';
import { compileSketch, sketchFile } from './esp-lang.js';
import { BOARD, BOARD_DEFAULT } from './esp-sim.js';
import { boardSvg, updateBoard } from './esp-board.js';
import { ESP_EXAMPLES, ESP_DEFAULT_CODE } from './esp-examples.js';
import { espTestSummary } from './esp-test.js';

const WORKER = new URL('./esp-worker.js', import.meta.url);
const LINE_PX = 21;
const PAD_PX = 6.3; // 0.45em bei 14px
const SPEEDS = [[1, '1×'], [0.5, '½×'], [0.25, '¼×'], [0.1, '1/10×'], [0.01, '1/100×']];
const ENDINGS = [['\n', 'Neue Zeile'], ['', 'Kein Zeilenende'], ['\r', 'Wagenrücklauf (CR)'], ['\r\n', 'NL und CR']];
const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
const fmtT = (us) => `${(us / 1e6).toFixed(3).replace('.', ',')} s`;
const fmtP = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
/** Kurzer Fingerabdruck eines Programms (Prüfergebnis gehört zu genau diesem Stand). */
const fingerprint = (s) => { let x = 0; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0; return `${s.length}:${x}`; };
const pts = (t) => (typeof t?.points === 'number' && t.points >= 0 ? t.points : 1);
export function mount(el, { state, mode, onChange, say = () => {}, exam = false }) {
  const teacher = mode === 'teacher';
  const st = clone(state) || {};
  if (typeof st.code !== 'string') st.code = typeof st.start === 'string' && st.start ? st.start : ESP_DEFAULT_CODE;
  st.board = { ...BOARD_DEFAULT, ...(st.board || {}) };
  st.inputs = { poti: 0.5, ldr: 0.6, temp: 22.5, ...(st.inputs || {}) };
  const showExamples = !exam && (teacher || st.examples !== false);

  let worker = null;
  let running = false; // Worker mit Programm
  let paused = false;
  let lastSnap = null;
  let line = 0; // Zeile, an der das Programm steht (angehalten)
  let errLine = 0;
  let runError = null;
  let compileMsgs = { errors: [], warnings: [] };
  let hints = [];
  let watch = false;
  let speed = 1;
  let vars = null;
  let simTime = 0;
  let ratio = 1;
  let baud = 0;
  const breaks = new Set();
  const pressed = {}; const latched = {};
  let volume = 0;
  let audio = null;
  let destroyed = false;
  const decoder = new TextDecoder('utf-8');
  // Prüfungen
  if (!Array.isArray(st.tests)) st.tests = [];
  let editing = 'code'; // Lehrkraft: Editor zeigt Startcode ('code') oder Musterlösung ('solution')
  let testRes = null; // { hash, ok, items, score, solution } – letztes Prüfergebnis
  let testShown = false; // Schüler: Ergebnis sichtbar (nach ✓ Prüfen)
  let testWorker = null;
  let testSeq = 0;
  let testTimer = 0;
  let testBusy = false;
  let recording = null; // Lehrkraft: { steps, board, inputs, serial, pick }
  const examHidden = exam && !st.examTests; // Klassenarbeit: Ergebnis erst nach der Abgabe

  const changed = () => onChange(getState());
  const root = h('div', { class: 'lab-code esp-lab' });
  el.append(root);

  // ---------- Leiste ----------
  const btn = (label, title, onclick, cls = '') => h('button', { type: 'button', class: `lab-btn ${cls}`, title, onclick }, label);
  const startBtn = btn('▶ Start', 'Programm übersetzen und starten (Strg + Enter)', () => start(false), 'lab-btn-primary');
  const pauseBtn = btn('⏸ Pause', 'Anhalten – Zeile und Variablen ansehen', () => togglePause());
  const stepBtn = btn('⏭ Schritt', 'Eine Anweisung ausführen (startet angehalten, wenn das Programm steht)', () => step());
  const stopBtn = btn('⏹ Stopp', 'Programm beenden', () => stop());
  const speedSel = h('select', { class: 'lab-select', title: 'Tempo der Simulation (Zeitlupe)', onchange: () => { speed = Number(speedSel.value); worker?.postMessage({ type: 'speed', v: speed }); } },
    ...SPEEDS.map(([v, l]) => h('option', { value: String(v) }, l)));
  const watchBtn = btn('👁 Variablen', 'Variablen beim Laufen mitlesen', () => { watch = !watch; watchBtn.classList.toggle('lab-on', watch); worker?.postMessage({ type: 'watch', on: watch }); paintVars(); });
  const exBtn = showExamples ? btn('📂 Beispiele', 'Ein Beispielprogramm laden', (e) => openExamples(e)) : null;
  const resetBtn = !teacher && st.start ? btn('↺ Startcode', 'Den Startcode der Lehrkraft wiederherstellen', () => {
    if (!confirm('Dein Programm durch den Startcode ersetzen?')) return;
    setCode(st.start);
  }) : null;
  // Für das echte Board: als Datei für die Arduino IDE (nicht in der Klassenarbeit)
  const inoBtn = exam ? null : btn('⬇ .ino', 'Sketch speichern – in der Arduino IDE öffnen und auf den ESP32 laden', () => {
    const f = sketchFile(input.value);
    const url = URL.createObjectURL(new Blob([f.text], { type: 'application/octet-stream' }));
    const a = h('a', { href: url, download: f.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    status.textContent = `⬇ ${f.name} gespeichert – in der Arduino IDE öffnen, Board „ESP32 PICO-D4“ wählen.`;
  });
  const fullBtn = btn('⛶ Vollbild', 'Labor über den ganzen Bildschirm (Tafel, Beamer)', () => setFull(!root.classList.contains('sps-full')));
  const status = h('span', { class: 'lab-hint esp-status', 'aria-live': 'polite' });
  const bar = h('div', { class: 'lab-row esp-bar' }, startBtn, pauseBtn, stepBtn, stopBtn, speedSel, watchBtn, exBtn, resetBtn, inoBtn, fullBtn, status);

  // ---------- Editor ----------
  const gutter = h('div', { class: 'code-gutter esp-gutter', title: 'Klick auf eine Zeilennummer: Haltepunkt setzen/entfernen' });
  const hl = h('pre', { class: 'code-hl', 'aria-hidden': 'true' });
  const marks = h('div', { class: 'esp-marks', 'aria-hidden': 'true' });
  const input = h('textarea', { class: 'code-input', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', wrap: 'off', rows: 18, 'aria-label': 'Arduino-Programm (C++)' });
  input.value = st.code;
  const editor = h('div', { class: 'code-editor esp-editor' }, h('div', { class: 'esp-gutter-wrap' }, gutter), h('div', { class: 'code-area' }, marks, hl, input));
  const msgs = h('div', { class: 'esp-msgs', 'aria-live': 'polite' });
  const varsBox = h('div', { class: 'esp-vars', hidden: true });
  const checksBox = h('div', { class: 'esp-checks' });
  const solBox = h('div', { class: 'esp-solution' });
  const left = h('div', { class: 'esp-left' }, editor, msgs, varsBox, checksBox, solBox);

  // ---------- Platine ----------
  const boardBox = h('div', { class: 'esp-board', tabindex: '0', title: 'Tasten 1–4: Taster S1–S4' });
  boardBox.innerHTML = boardSvg();
  const svg = boardBox.querySelector('svg');
  const slider = (label, key, min, max, stepV, fmt, title) => {
    const out = h('span', { class: 'esp-val' });
    const inp = h('input', { type: 'range', min, max, step: stepV, value: String(st.inputs[key]), title, 'aria-label': label });
    const show = () => { out.textContent = fmt(Number(inp.value)); };
    inp.addEventListener('input', () => { st.inputs[key] = Number(inp.value); show(); sendInput(key, st.inputs[key]); paintBoard(); });
    inp.addEventListener('change', changed);
    show();
    return { el: h('label', { class: 'esp-ctl' }, h('span', { text: label }), inp, out), inp, show };
  };
  const potiCtl = slider('Poti', 'poti', 0, 1, 0.001, (v) => `${Math.round(v * 4095)}`, 'Stellung des Potis (analogRead(34) bei Jumper „Poti“)');
  const ldrCtl = slider('Licht (LDR)', 'ldr', 0, 1, 0.001, (v) => `${Math.round(v * 100)} %`, 'Helligkeit am Fotowiderstand – heller ergibt einen größeren Wert bei analogRead(34) (Jumper „LDR“)');
  const tempCtl = slider('Temperatur', 'temp', -20, 60, 0.5, (v) => `${v.toFixed(1).replace('.', ',')} °C`, 'Temperatur am LM75');
  const bounceBox = h('input', { type: 'checkbox', checked: !!st.board.bounce, onchange: () => { st.board.bounce = bounceBox.checked; sendBoard(); changed(); } });
  const soundBox = h('input', { type: 'checkbox', checked: false, onchange: () => { volume = soundBox.checked ? Math.max(volume, 0.5) : 0; ensureAudio(); paintBoard(); playTone(); } });
  const controls = h('div', { class: 'esp-controls' }, potiCtl.el, ldrCtl.el, tempCtl.el,
    h('label', { class: 'esp-ctl esp-chk', title: 'Beim Drücken und Loslassen wechselt der Pegel ein paar Mal schnell – wie bei echten Tastern' }, bounceBox, ' Taster prellen'),
    h('label', { class: 'esp-ctl esp-chk', title: 'Lautsprecher (GPIO 27) hörbar machen' }, soundBox, ' 🔊 Ton'));

  // ---------- Serieller Monitor ----------
  const serialOut = h('pre', { class: 'esp-serial-out', 'aria-label': 'Ausgabe des seriellen Monitors', 'aria-live': 'off' });
  const serialIn = h('input', { type: 'text', class: 'esp-serial-in', placeholder: 'Text an den ESP32 senden …', spellcheck: false, autocomplete: 'off' });
  const endingSel = h('select', { class: 'lab-select', title: 'Was nach dem Text mitgeschickt wird' }, ...ENDINGS.map(([v, l]) => h('option', { value: JSON.stringify(v) }, l)));
  const baudLabel = h('span', { class: 'lab-hint' });
  const sendSerial = () => {
    const text = serialIn.value + JSON.parse(endingSel.value);
    if (!running) { say('Erst ▶ Start – dann kommt der Text beim ESP32 an.'); return; }
    worker?.postMessage({ type: 'input', what: 'serial', text });
    serialIn.value = '';
  };
  serialIn.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); sendSerial(); } });
  const serialBox = h('div', { class: 'esp-serial' },
    h('div', { class: 'lab-row esp-serial-head' }, h('strong', { text: 'Serieller Monitor' }), baudLabel,
      h('button', { type: 'button', class: 'lab-mini', title: 'Ausgabe löschen', onclick: () => { serialOut.textContent = ''; } }, 'Löschen')),
    serialOut,
    h('div', { class: 'lab-row esp-serial-row' }, serialIn, endingSel, h('button', { type: 'button', class: 'lab-btn', onclick: sendSerial }, 'Senden')));
  const right = h('div', { class: 'esp-right' }, boardBox, controls, serialBox);

  // ---------- Lehrkraft ----------
  const setup = teacher ? h('div', { class: 'esp-setup' }) : null;

  root.append(...[bar, h('div', { class: 'esp-main' }, left, right), setup].filter(Boolean));

  // ---------- Editor: Zeichnen ----------
  function paint() {
    hl.replaceChildren(...highlightCode(input.value, 'cpp').map((t) => (t.cls ? h('span', { class: `code-${t.cls}` }, t.text) : document.createTextNode(t.text))), document.createTextNode('\n'));
    const n = input.value.split('\n').length;
    if (gutter.childElementCount !== n) {
      gutter.replaceChildren(...Array.from({ length: n }, (_, i) => h('div', { class: 'esp-ln', 'data-ln': String(i + 1) }, String(i + 1))));
    }
    gutter.querySelectorAll('.esp-ln').forEach((d) => {
      const ln = Number(d.dataset.ln);
      d.classList.toggle('esp-bp', breaks.has(ln));
      d.classList.toggle('esp-ln-err', ln === errLine);
      d.classList.toggle('esp-ln-cur', paused && ln === line);
    });
    input.style.height = 'auto';
    const maxLines = root.classList.contains('sps-full') ? 200 : 30;
    input.style.height = `${Math.min(Math.max(input.scrollHeight + 2, 14 * LINE_PX), maxLines * LINE_PX)}px`;
    paintMarks();
    sync();
  }
  function paintMarks() {
    const band = (ln, cls) => h('div', { class: `esp-band ${cls}`, style: { top: `${PAD_PX + (ln - 1) * LINE_PX}px` } });
    marks.replaceChildren(...[errLine ? band(errLine, 'esp-band-err') : null, paused && line ? band(line, 'esp-band-cur') : null].filter(Boolean));
  }
  function sync() {
    hl.style.transform = `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`;
    marks.style.transform = `translateY(${-input.scrollTop}px)`;
    gutter.style.transform = `translateY(${-input.scrollTop}px)`;
  }
  function showLine(ln) {
    if (!ln) return;
    const top = PAD_PX + (ln - 1) * LINE_PX;
    if (top < input.scrollTop || top > input.scrollTop + input.clientHeight - LINE_PX * 2) input.scrollTop = Math.max(0, top - input.clientHeight / 3);
    sync();
  }
  function gotoLine(ln) {
    if (!ln) return;
    const lines = input.value.split('\n');
    let pos = 0;
    for (let i = 0; i < ln - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    input.focus();
    input.setSelectionRange(pos, pos + (lines[ln - 1] || '').length);
    showLine(ln);
  }
  function setCode(code) { input.value = code; onEdit(); }

  let compileTimer = 0;
  function onEdit() {
    st[editing] = input.value;
    paint();
    clearTimeout(input._t);
    input._t = setTimeout(changed, 500);
    scheduleTests();
    clearTimeout(compileTimer);
    compileTimer = setTimeout(checkCode, 600);
  }
  /** Übersetzen ohne Start: Fehler gleich beim Tippen zeigen. */
  function checkCode() {
    if (destroyed) return;
    const c = compileSketch(input.value);
    compileMsgs = { errors: c.errors, warnings: c.warnings };
    errLine = c.errors[0]?.line || (runError?.line ?? 0);
    paint();
    paintMsgs();
  }
  input.addEventListener('input', onEdit);
  input.addEventListener('scroll', sync);
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); start(false); return; }
    const a = input.selectionStart; const b = input.selectionEnd; const v = input.value;
    if (e.key === 'Tab') {
      e.preventDefault();
      const lineStart = v.lastIndexOf('\n', a - 1) + 1;
      if (e.shiftKey || a !== b) {
        const end = v.indexOf('\n', b - (b > a && v[b - 1] === '\n' ? 1 : 0));
        const stop = end < 0 ? v.length : end;
        const next = v.slice(lineStart, stop).split('\n').map((l) => (e.shiftKey ? l.replace(/^ {1,2}/, '') : `  ${l}`)).join('\n');
        input.setRangeText(next, lineStart, stop, 'select');
      } else input.setRangeText('  ', a, b, 'end');
      onEdit();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      const lineStart = v.lastIndexOf('\n', a - 1) + 1;
      const ln = v.slice(lineStart, a);
      let ind = /^[ \t]*/.exec(ln)[0];
      if (/[{(]\s*$/.test(ln)) ind += '  ';
      input.setRangeText(`\n${ind}`, a, b, 'end');
      onEdit();
      return;
    }
    if (e.key === '}' && a === b) {
      // „}“ allein in der Zeile: eine Stufe zurück
      const lineStart = v.lastIndexOf('\n', a - 1) + 1;
      const before = v.slice(lineStart, a);
      if (/^ {2,}$/.test(before)) { e.preventDefault(); input.setRangeText(`${before.slice(2)}}`, lineStart, a, 'end'); onEdit(); }
    }
  });
  gutter.addEventListener('click', (e) => {
    const d = e.target.closest('.esp-ln');
    if (!d) return;
    const ln = Number(d.dataset.ln);
    if (breaks.has(ln)) breaks.delete(ln); else breaks.add(ln);
    worker?.postMessage({ type: 'breaks', lines: [...breaks] });
    paint();
  });

  // ---------- Meldungen, Variablen ----------
  function paintMsgs() {
    const item = (cls, ln, text) => h('button', { type: 'button', class: `esp-msg ${cls}`, disabled: !ln, onclick: () => gotoLine(ln) }, ln ? h('span', { class: 'esp-msg-ln', text: `Zeile ${ln}` }) : null, h('span', { text }));
    const list = [
      runError ? item('esp-msg-err', runError.line, `Fehler beim Ausführen: ${runError.msg}`) : null,
      ...compileMsgs.errors.map((m) => item('esp-msg-err', m.line, m.msg)),
      ...compileMsgs.warnings.map((m) => item('esp-msg-warn', m.line, m.msg)),
      ...hints.map((m) => item('esp-msg-hint', m.line, m.msg)),
    ].filter(Boolean);
    msgs.replaceChildren(...list);
    msgs.hidden = !list.length;
  }
  function paintVars() {
    varsBox.hidden = !(watch || paused) || !vars;
    if (varsBox.hidden) return;
    const rows = (list) => list.map((v) => h('tr', {}, h('td', { class: 'esp-var-name', text: v.name }), h('td', { class: 'esp-var-type', text: v.type }), h('td', { class: 'esp-var-val', text: v.value })));
    varsBox.replaceChildren(...[
      vars.locals.length ? h('div', { class: 'lab-label', text: `Lokal in ${vars.fn}()` }) : null,
      vars.locals.length ? h('table', { class: 'esp-var-table' }, ...rows(vars.locals)) : null,
      h('div', { class: 'lab-label', text: 'Global' }),
      vars.globals.length ? h('table', { class: 'esp-var-table' }, ...rows(vars.globals)) : h('div', { class: 'lab-hint', text: 'Keine globalen Variablen.' }),
      vars.stack.length > 1 ? h('div', { class: 'lab-hint', text: `Aufrufe: ${vars.stack.join(' → ')}` }) : null].filter(Boolean));
  }

  // ---------- Leiste: Zustand ----------
  function paintBar() {
    startBtn.textContent = running ? '↻ Neu starten' : '▶ Start';
    pauseBtn.disabled = !running || !!runError;
    pauseBtn.textContent = paused ? '▶ Weiter' : '⏸ Pause';
    stepBtn.disabled = !!(running && (!paused || runError));
    stopBtn.disabled = !running;
    let s;
    if (runError) s = `⚠ Fehler in Zeile ${runError.line} · ${fmtT(simTime)}`;
    else if (!running) s = '■ Programm steht';
    else if (paused) s = `⏸ angehalten in Zeile ${line}${vars?.fn ? ` (${vars.fn})` : ''} · ${fmtT(simTime)}`;
    else s = `▶ läuft · ${fmtT(simTime)}${ratio < 0.95 ? ` · ${Math.round(ratio * 100)} % der Echtzeit` : ''}`;
    status.textContent = s;
    baudLabel.textContent = baud ? ` · ${baud} Baud` : '';
  }

  // ---------- Platine: Bedienung ----------
  function paintBoard() { updateBoard(svg, lastSnap, st.board, { pressed, latched, volume, poti: st.inputs.poti, temp: st.inputs.temp }); }
  function sendInput(what, v) { worker?.postMessage({ type: 'input', what, v }); }
  function sendBoard() { worker?.postMessage({ type: 'input', what: 'board', board: st.board }); }
  function press(id, down) {
    if (!!pressed[id] === !!down) return;
    pressed[id] = !!down;
    worker?.postMessage({ type: 'input', what: 'button', id, down: !!down });
    paintBoard();
  }
  svg.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-btn]');
    if (b) {
      e.preventDefault();
      const id = b.dataset.btn;
      if (e.altKey || e.button === 2) { latched[id] = !latched[id]; press(id, latched[id]); return; }
      if (latched[id]) { latched[id] = false; press(id, false); return; }
      press(id, true);
      const up = () => { if (!latched[id]) press(id, false); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      return;
    }
    const poti = e.target.closest('[data-act="poti"]');
    if (poti) {
      e.preventDefault();
      // Drehen wie am echten Poti: Winkel vom Mittelpunkt (567|345) zum Zeiger, Anschläge bei ±135°.
      // Im toten Bereich unten bleibt der Knopf am näheren Anschlag (kein Sprung von 0 auf 1).
      const move = (ev, first = false) => {
        const m = svg.getScreenCTM();
        if (!m) return;
        const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
        const dx = pt.x - 567; const dy = pt.y - 345;
        if (dx * dx + dy * dy < 9) return; // zu nah an der Mitte: Richtung unbestimmt
        const a = Math.atan2(dx, -dy) * (180 / Math.PI);
        const end = st.inputs.poti < 0.5 ? 0 : 1;
        let v = Math.abs(a) <= 135 ? (a + 135) / 270 : end;
        if (!first && Math.abs(v - st.inputs.poti) > 0.6) v = end; // schnell unten durch: am Anschlag bleiben
        setPoti(v);
      };
      move(e, true);
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); changed(); };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }
  });
  svg.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-btn]')) e.preventDefault(); });
  svg.addEventListener('wheel', (e) => { if (!e.target.closest('[data-act="poti"]')) return; e.preventDefault(); setPoti(st.inputs.poti - Math.sign(e.deltaY) * 0.02); clearTimeout(svg._w); svg._w = setTimeout(changed, 400); }, { passive: false });
  function setPoti(v) {
    st.inputs.poti = Math.max(0, Math.min(1, v));
    potiCtl.inp.value = String(st.inputs.poti);
    potiCtl.show();
    sendInput('poti', st.inputs.poti);
    paintBoard();
  }
  svg.addEventListener('click', (e) => {
    const j = e.target.closest('[data-jumper]');
    if (j) {
      const name = j.dataset.jumper;
      if (name === 'display') st.board.display = st.board.display === '7seg' ? 'led' : '7seg';
      if (name === 'analog') st.board.analog = st.board.analog === 'ldr' ? 'poti' : 'ldr';
      if (name === 'speaker') st.board.speaker = st.board.speaker === 'off' ? 'on' : 'off';
      if (name === 'backlight') st.board.backlight = { prg: 'pwm', pwm: 'on', on: 'prg' }[st.board.backlight] || 'on';
      sendBoard();
      paintBoard();
      changed();
      say({ display: `Jumper: ${st.board.display === '7seg' ? '7-Segment-Anzeige' : 'LED-Leiste'}`, analog: `Jumper: GPIO 34 an ${st.board.analog === 'ldr' ? 'LDR (Licht)' : 'Poti'}`, backlight: `Jumper Hintergrundlicht: ${{ prg: 'prg/OFF (vom Programm)', pwm: 'PWM an GPIO 2', on: 'ON (immer an)' }[st.board.backlight]}`, speaker: `Jumper Lautsprecher: ${st.board.speaker === 'off' ? 'offen (stumm)' : 'gesteckt'}` }[name]);
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'reset') { if (running) start(false); else say('Reset: Das Programm steht – ▶ Start.'); }
    if (act === 'volume') { volume = volume >= 1 ? 0 : Math.round((volume + 1 / 3) * 100) / 100; soundBox.checked = volume > 0; ensureAudio(); paintBoard(); playTone(); }
    if (act === 'ldr') ldrCtl.inp.focus();
    if (act === 'temp') tempCtl.inp.focus();
  });
  boardBox.addEventListener('keydown', (e) => {
    const k = ['1', '2', '3', '4'].indexOf(e.key);
    if (k < 0 || e.repeat) return;
    e.preventDefault(); e.stopPropagation();
    press(BOARD.buttons[k].id, true);
  });
  boardBox.addEventListener('keyup', (e) => {
    const k = ['1', '2', '3', '4'].indexOf(e.key);
    if (k < 0) return;
    e.preventDefault(); e.stopPropagation();
    if (!latched[BOARD.buttons[k].id]) press(BOARD.buttons[k].id, false);
  });

  // ---------- Ton ----------
  function ensureAudio() {
    if (audio || volume <= 0) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(ctx.destination);
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.connect(gain);
      osc.start();
      audio = { ctx, gain, osc };
    } catch (_) { audio = null; }
  }
  // Ton: Wechsel aus tone()/ledc kommen mit genauer Simulationszeit (m.tones) und werden mit
  // fester Verzögerung (LAT) taktgenau eingeplant – auch Noten und Pausen kürzer als ein Bild.
  // Ohne solche Wechsel (Lautsprecher per digitalWrite) gilt die Frequenz des Bilds.
  const LAT = 0.15;
  let audioBase = null;
  const audible = (f) => f > 20 && f < 20000;
  function playTone(tones) {
    if (!audio) return;
    const now = audio.ctx.currentTime;
    const fr = audio.osc.frequency;
    const gn = audio.gain.gain;
    if (!running || paused || volume <= 0) {
      fr.cancelScheduledValues(now); gn.cancelScheduledValues(now);
      gn.setTargetAtTime(0, now, 0.01);
      audioBase = null;
      return;
    }
    const g = 0.06 * volume;
    if (lastSnap?.toneEv) {
      if (tones?.length) {
        for (const [t, f] of tones) {
          let at = audioBase === null ? -1 : audioBase + t / 1e6 / speed;
          if (at < now + 0.005 || at > now + 1) { audioBase = now + LAT - t / 1e6 / speed; at = now + LAT; }
          if (audible(f)) fr.setValueAtTime(f, at);
          gn.setTargetAtTime(audible(f) ? g : 0, at, 0.002);
        }
      } else if (audioBase === null) {
        const f = lastSnap.speaker || 0;  // nach Weiter/Lautstärke: aktuellen Ton sofort
        if (audible(f)) fr.setValueAtTime(f, now);
        gn.setTargetAtTime(audible(f) ? g : 0, now, 0.01);
      }
      return;
    }
    const f = lastSnap?.speaker || 0;
    if (audible(f)) fr.setTargetAtTime(f, now, 0.005);
    gn.setTargetAtTime(audible(f) ? g : 0, now, 0.01);
  }

  // ---------- Worker ----------
  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(WORKER, { type: 'module' });
    worker.onmessage = (e) => onWorker(e.data || {});
    worker.onerror = (e) => {
      runError = { line: 0, msg: `Die Simulation ließ sich nicht starten: ${e.message || 'unbekannter Fehler'}` };
      running = false;
      worker?.terminate(); worker = null;
      paintAll();
    };
    return worker;
  }
  function start(pauseAtStart) {
    const c = compileSketch(input.value);
    compileMsgs = { errors: c.errors, warnings: c.warnings };
    runError = null;
    hints = [];
    errLine = c.errors[0]?.line || 0;
    if (!c.ok) {
      stop(true);
      paintAll();
      gotoLine(errLine);
      say('⚠ Das Programm hat Fehler – siehe unten.');
      return;
    }
    serialOut.textContent = '';
    baud = 0;
    paused = !!pauseAtStart;
    running = true;
    line = 0;
    simTime = 0;
    ensureWorker().postMessage({ type: 'start', code: input.value, board: st.board, inputs: st.inputs, breaks: [...breaks], pause: !!pauseAtStart, speed, watch, pressed: { ...pressed } });
    paintAll();
  }
  function stop(silent = false) {
    worker?.postMessage({ type: 'stop' });
    running = false;
    paused = false;
    line = 0;
    lastSnap = null;
    vars = null;
    if (!silent) paintAll();
    playTone();
  }
  function togglePause() {
    if (!running) return;
    if (paused) { paused = false; worker.postMessage({ type: 'resume' }); line = 0; paintAll(); } else worker.postMessage({ type: 'pause' });
  }
  function step() {
    if (!running) { start(true); return; }
    if (!paused) return;
    worker.postMessage({ type: 'step' });
  }
  function onWorker(m) {
    if (destroyed) return;
    if (m.type === 'recIn') { recInput(m); return; }
    if (m.type === 'observed') { if (recording) { recording.pick = pickOf(m); paintSetup(); } return; }
    if (m.type === 'compile') {
      compileMsgs = { errors: m.errors || [], warnings: m.warnings || [] };
      if (m.errors?.length) { running = false; errLine = m.errors[0].line; paintAll(); }
      return;
    }
    if (m.type !== 'frame' || !running) return;
    lastSnap = m;
    simTime = m.t;
    if (m.ratio !== undefined && m.status !== 'pause') ratio = ratio * 0.7 + m.ratio * 0.3;
    if (m.serial) appendSerial(m.serial);
    if (m.hints?.length) { hints.push(...m.hints); paintMsgs(); }
    if (m.vars) vars = m.vars;
    if (m.baud !== undefined) baud = m.baud;
    const wasPaused = paused;
    paused = m.status === 'pause' || !!m.paused;
    if (m.error) {
      runError = m.error;
      errLine = m.error.line;
      paused = false;
      say(`⚠ ${m.error.msg}`);
      paintAll();
      gotoLine(errLine);
    } else if (paused) {
      line = m.line;
      paint();
      showLine(line);
    } else if (wasPaused) paint();
    if (m.halted) running = false;
    paintBoard();
    paintBar();
    paintVars();
    playTone(m.tones);
  }
  function appendSerial(bytes) {
    const arr = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i) & 255;
    const txt = decoder.decode(arr, { stream: true }).replace(/\r\n?/g, '\n');
    const atEnd = serialOut.scrollTop + serialOut.clientHeight >= serialOut.scrollHeight - 4;
    serialOut.textContent = (serialOut.textContent + txt).slice(-20000);
    if (recording) recording.serial = (recording.serial + txt).slice(-2000);
    if (atEnd) serialOut.scrollTop = serialOut.scrollHeight;
  }
  function paintAll() { paint(); paintMsgs(); paintBar(); paintBoard(); paintVars(); }

  // ---------- Beispiele ----------
  let pop = null;
  function closePop() { pop?.remove(); pop = null; document.removeEventListener('pointerdown', outside, true); }
  function outside(e) { if (pop && !pop.contains(e.target) && e.target !== exBtn) closePop(); }
  function openExamples() {
    if (pop) { closePop(); return; }
    pop = h('div', { class: 'esp-pop', role: 'menu' },
      h('div', { class: 'lab-label', text: 'Beispiel laden (ersetzt das Programm)' }),
      ...ESP_EXAMPLES.map((ex) => h('button', { type: 'button', class: 'esp-pop-item', role: 'menuitem', onclick: () => {
        closePop();
        if (input.value.trim() && input.value !== ex.code && !confirm(`„${ex.title}“ laden? Das Programm im Editor wird ersetzt.`)) return;
        stop(true);
        Object.assign(st.board, ex.board || {});
        sendBoard();
        setCode(ex.code);
        checkCode();
        paintAll();
        changed();
      } }, ex.title)));
    bar.append(pop);
    const r = exBtn.getBoundingClientRect(); const rb = bar.getBoundingClientRect();
    pop.style.left = `${r.left - rb.left}px`;
    pop.style.top = `${r.bottom - rb.top + 4}px`;
    setTimeout(() => document.addEventListener('pointerdown', outside, true));
  }

  // ---------- Vollbild ----------
  let placeholder = null;
  function setFull(on) {
    // In der Vorgabe (Dialog): Der Dialog wird bildschirmfüllend, das Labor bleibt darin – Übernehmen/Abbrechen sichtbar.
    const dlg = root.closest('.lab-dialog');
    if (dlg) dlg.classList.toggle('lab-dialog-full', on);
    else if (on && !placeholder && root.parentNode) {
      placeholder = document.createComment('esp-full');
      root.parentNode.insertBefore(placeholder, root);
      document.body.appendChild(root);
    } else if (!on && placeholder) {
      placeholder.parentNode?.insertBefore(root, placeholder);
      placeholder.remove();
      placeholder = null;
    }
    root.classList.toggle('sps-full', on);
    document.documentElement.classList.toggle('sps-full-open', on);
    fullBtn.textContent = on ? '✕ Vollbild' : '⛶ Vollbild';
    fullBtn.classList.toggle('lab-on', on);
    paint();
  }
  const onKey = (e) => { if (e.key === 'Escape' && root.classList.contains('sps-full')) setFull(false); };
  document.addEventListener('keydown', onKey);

  // ---------- Schnittstelle ----------
  function getState() {
    const out = { code: st.code, board: { ...st.board }, inputs: { ...st.inputs } };
    if (teacher) {
      out.examples = st.examples !== false;
      if (st.tests.length) out.tests = clone(st.tests);
      if (typeof st.solution === 'string' && st.solution.trim()) out.solution = st.solution;
      if (st.examTests) out.examTests = true;
    }
    return out;
  }
  function setState(s) {
    stop(true);
    const n = clone(s) || {};
    st.code = typeof n.code === 'string' ? n.code : (st.start || ESP_DEFAULT_CODE);
    st.board = { ...BOARD_DEFAULT, ...(n.board || {}) };
    st.inputs = { poti: 0.5, ldr: 0.6, temp: 22.5, ...(n.inputs || {}) };
    if (n.examples !== undefined) st.examples = n.examples;
    st.tests = Array.isArray(n.tests) ? n.tests : [];
    st.solution = typeof n.solution === 'string' ? n.solution : undefined;
    st.examTests = !!n.examTests;
    editing = 'code';
    recording = null;
    testRes = null;
    input.value = st.code;
    for (const c of [potiCtl, ldrCtl, tempCtl]) { c.inp.value = String(st.inputs[c === potiCtl ? 'poti' : c === ldrCtl ? 'ldr' : 'temp']); c.show(); }
    bounceBox.checked = !!st.board.bounce;
    checkCode();
    paintAll();
    paintSetup();
    paintChecks();
    paintSolution();
    scheduleTests(0);
  }
  function destroy() {
    destroyed = true;
    clearTimeout(compileTimer);
    clearTimeout(testTimer);
    worker?.terminate();
    worker = null;
    testWorker?.terminate();
    testWorker = null;
    closePop();
    document.removeEventListener('keydown', onKey);
    if (placeholder) setFull(false);
    try { audio?.ctx.close(); } catch (_) { /* egal */ }
  }

  // ---------- Prüfungen ----------
  /** Prüfungen im eigenen Worker laufen lassen (still); das Ergebnis gehört zum Fingerabdruck des Programms. */
  function runTests(code, { solution = false } = {}) {
    if (!st.tests.length) { testRes = null; paintChecks(); return; }
    if (!testWorker) {
      testWorker = new Worker(WORKER, { type: 'module' });
      testWorker.onmessage = (e) => {
        const m = e.data || {};
        if (destroyed || m.type !== 'tests' || m.seq !== testSeq) return;
        testBusy = false;
        testRes = { hash: fingerprint(m.code ?? pendingCode), ok: !!m.ok, items: m.items || [], score: m.score, solution: pendingSolution, error: m.error };
        paintChecks();
        if (teacher) paintSetup();
      };
      testWorker.onerror = () => { testBusy = false; testWorker?.terminate(); testWorker = null; };
    }
    testSeq++;
    testBusy = true;
    pendingCode = code;
    pendingSolution = solution;
    testWorker.postMessage({ type: 'test', seq: testSeq, code, preset: { tests: st.tests, board: BOARD_DEFAULT } });
    paintChecks();
  }
  let pendingCode = '';
  let pendingSolution = false;
  function scheduleTests(ms = 1200) {
    clearTimeout(testTimer);
    if (!st.tests.length || teacher) return;
    testTimer = setTimeout(() => runTests(st.code), ms);
  }
  const testName = (t, i, reveal) => (t.hidden && !reveal ? `Verdeckte Prüfung ${i + 1}` : t.label || `Ablauf ${i + 1}`);
  function resultList(res, reveal) {
    const by = new Map((res?.items || []).map((x) => [x.id, x]));
    return h('ul', { class: 'code-tests' }, ...st.tests.map((t, i) => {
      const r = by.get(t.id);
      const hidden = t.hidden && !reveal;
      return h('li', { class: `code-test ${r?.ok ? 'code-pass' : 'code-fail'}` },
        h('span', { class: 'code-mark', text: r ? (r.ok ? '✓' : '✗') : '·' }),
        h('span', { class: 'code-test-label', text: testName(t, i, reveal) }),
        pts(t) !== 1 ? h('span', { class: 'code-test-pts', text: `${fmtP(pts(t))} P` }) : null,
        r && !r.ok && r.msg && !hidden ? h('div', { class: 'code-test-msg', text: r.msg }) : null);
    }));
  }
  const summaryText = (res) => {
    const sc = res.score || { passed: 0, count: st.tests.length, earned: 0, total: 0 };
    return `${sc.passed === sc.count ? `✓ Alle ${sc.count} Prüfungen bestanden` : `${sc.passed} von ${sc.count} Prüfungen bestanden`}${sc.total !== sc.count ? ` (${fmtP(sc.earned)} von ${fmtP(sc.total)} Punkten)` : ''}`;
  };
  /** Schüler: ✓ Prüfen und Ergebnis; in der Klassenarbeit ggf. nur der Hinweis. */
  function paintChecks() {
    if (teacher) { checksBox.replaceChildren(); return; }
    if (!st.tests.length) { checksBox.replaceChildren(); return; }
    if (examHidden) {
      checksBox.replaceChildren(h('div', { class: 'lab-hint', text: `Dein Programm wird bei der Abgabe automatisch geprüft (${st.tests.length} ${st.tests.length === 1 ? 'Ablauf' : 'Abläufe'}).` }));
      return;
    }
    const fresh = testRes && testRes.hash === fingerprint(st.code);
    checksBox.replaceChildren(
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', title: 'Das Programm mit den Abläufen der Lehrkraft prüfen', onclick: () => { testShown = true; runTests(st.code); } }, '✓ Prüfen'),
        h('span', { class: 'lab-hint', text: testBusy ? 'prüft …' : testShown && fresh ? summaryText(testRes) : `${st.tests.length} ${st.tests.length === 1 ? 'Ablauf' : 'Abläufe'} der Lehrkraft` })),
      testShown && fresh ? resultList(testRes, false) : null);
  }
  function paintSolution() {
    solBox.replaceChildren();
    if (teacher || exam || typeof st.solution !== 'string' || !st.solution.trim()) return;
    const panel = h('div', { class: 'code-solution-panel', hidden: true },
      h('pre', { class: 'code-view' }, ...highlightCode(st.solution, 'cpp').map((t) => (t.cls ? h('span', { class: `code-${t.cls}` }, t.text) : document.createTextNode(t.text)))));
    solBox.append(h('button', { type: 'button', class: 'lab-btn', onclick: () => { panel.hidden = !panel.hidden; } }, '💡 Musterlösung'), panel);
  }

  // ---------- Lehrkraft: Startcode/Musterlösung, Prüfungen aufzeichnen ----------
  function editField(which) {
    if (which === editing) return;
    if (recording) { say('Erst die Aufzeichnung beenden.'); return; }
    st[editing] = input.value;
    if (which === 'solution' && !(st.solution || '').trim()) st.solution = st.code;
    editing = which;
    stop(true);
    input.value = st[which] || '';
    checkCode();
    paintAll();
    paintSetup();
    changed();
  }
  function recStart() {
    stop(true);
    recording = { steps: [], board: { ...st.board }, inputs: { ...st.inputs }, serial: '', pick: null };
    start(false);
    if (!running) { recording = null; paintSetup(); return; }
    worker.postMessage({ type: 'rec', on: true });
    paintSetup();
  }
  function recInput(m) {
    if (!recording) return;
    const x = m.m || {};
    let set = null;
    if (x.what === 'button') set = { [x.id]: !!x.down };
    else if (x.what === 'poti' || x.what === 'ldr' || x.what === 'temp') set = { [x.what]: Math.round(Number(x.v) * 1000) / 1000 };
    else if (x.what === 'serial') set = { serial: String(x.text ?? '') };
    if (!set) return;
    const key = Object.keys(set)[0];
    const last = recording.steps[recording.steps.length - 1];
    // Regler ziehen: viele Werte hintereinander – nur der letzte zählt
    if (last?.set && ['poti', 'ldr', 'temp'].includes(key) && Object.keys(last.set).length === 1 && key in last.set) { last.t = m.t; last.set = set; }
    else recording.steps.push({ t: m.t, set });
    paintSetup();
  }
  /** Beobachtete Ausgaben → Auswahl, was erwartet wird (Vorgabe: was sich zeigt). */
  function pickOf(m) {
    const o = m.obs || {};
    const serialLines = recording.serial.split('\n').map((x) => x.trim()).filter(Boolean);
    const items = [
      { key: 'bar', label: `LED-Leiste ${o.bar}`, value: o.bar, on: /1/.test(o.bar || '') },
      ...[12, 2].map((pin) => {
        const d = o[`dim${pin}`] ?? o[`led${pin}`];
        const dimmed = d > 0.03 && d < 0.97;
        const v = dimmed ? Math.round(d * 100) / 100 : o[`led${pin}`];
        return { key: `led${pin}`, label: dimmed ? `LED ${pin} gedimmt (${Math.round(d * 100)} %)` : `LED ${pin} ${v ? 'an' : 'aus'}`, value: v, on: !!v };
      }),
      ...(o.lcd || []).map((line, r) => ({ key: `lcd${r}`, label: `LCD Zeile ${r + 1}: „${line}“`, value: line, on: !!line })),
      serialLines.length ? { key: 'serial', label: `Serial: „${serialLines[serialLines.length - 1]}“`, value: serialLines[serialLines.length - 1], on: true } : null,
      lastSnap?.toneEv ? { key: 'tone', label: o.tone ? `Ton ${Math.round(o.tone)} Hz` : 'Lautsprecher still', value: Math.round(o.tone || 0), on: true } : null,
    ].filter(Boolean);
    return { t: m.t, items, within: 300 };
  }
  function recTakePick() {
    const p = recording?.pick;
    if (!p) return;
    const expect = {};
    for (const it of p.items) {
      if (!it.on) continue;
      if (it.key === 'lcd0' || it.key === 'lcd1') { expect.lcd ||= [null, null]; expect.lcd[it.key === 'lcd0' ? 0 : 1] = it.value; } else expect[it.key] = it.value;
    }
    if (!Object.keys(expect).length) { say('Nichts ausgewählt – mindestens eine Ausgabe ankreuzen.'); return; }
    recording.steps.push({ t: p.t, within: Math.max(0, Number(p.within) || 0), expect });
    recording.serial = '';
    recording.pick = null;
    paintSetup();
  }
  function recEnd(keep) {
    if (!recording) return;
    const r = recording;
    recording = null;
    worker?.postMessage({ type: 'rec', on: false });
    stop();
    if (keep) {
      if (!r.steps.some((x) => x.expect)) { say('Die Aufzeichnung enthält keine erwartete Ausgabe – nicht übernommen.'); paintSetup(); return; }
      let n = st.tests.length + 1;
      while (st.tests.some((t) => t.id === `t${n}`)) n++;
      st.tests.push({ id: `t${n}`, label: `Ablauf ${st.tests.length + 1}`, points: 1, board: r.board, inputs: r.inputs, steps: r.steps });
      changed();
      runTests(input.value, { solution: editing === 'solution' });
    }
    paintSetup();
  }
  function paintSetup() {
    if (!setup) return;
    const seg = (which, label, title) => h('button', { type: 'button', class: `lab-btn${editing === which ? ' lab-on' : ''}`, title, onclick: () => editField(which) }, label);
    const solTag = editing === 'solution' ? 'Musterlösung' : 'Startcode';
    const by = new Map((testRes?.items || []).map((x) => [x.id, x]));
    const rows = st.tests.map((t, i) => {
      const r = by.get(t.id);
      const upd = (patch) => { Object.assign(t, patch); changed(); };
      return h('li', { class: `code-test esp-test-row ${r ? (r.ok ? 'code-pass' : 'code-fail') : ''}` },
        h('span', { class: 'code-mark', text: r ? (r.ok ? '✓' : '✗') : '·' }),
        h('input', { type: 'text', class: 'esp-test-label', value: t.label || `Ablauf ${i + 1}`, 'aria-label': 'Name der Prüfung', onchange: (e) => upd({ label: e.target.value.trim() || `Ablauf ${i + 1}` }) }),
        h('label', { class: 'esp-ctl', title: 'Punkte für diese Prüfung' }, h('input', { type: 'number', min: '0', step: '0.5', class: 'esp-test-pts', value: String(pts(t)), onchange: (e) => upd({ points: Math.max(0, Number(e.target.value) || 0) }) }), ' P'),
        h('label', { class: 'esp-ctl esp-chk', title: 'Schüler sehen nur ✓/✗, nicht den Ablauf und die Meldung' }, h('input', { type: 'checkbox', checked: !!t.hidden, onchange: (e) => upd({ hidden: e.target.checked }) }), ' verdeckt'),
        h('button', { type: 'button', class: 'lab-mini', title: 'Prüfung löschen', onclick: () => { if (!confirm(`„${t.label || `Ablauf ${i + 1}`}“ löschen?`)) return; st.tests.splice(i, 1); testRes = null; changed(); paintSetup(); } }, '✕'),
        h('div', { class: 'lab-hint esp-test-sum', text: espTestSummary(t) }),
        r && !r.ok && r.msg ? h('div', { class: 'code-test-msg', text: r.msg }) : null);
    });
    let recBox = null;
    if (recording) {
      const p = recording.pick;
      recBox = h('div', { class: 'esp-rec' },
        h('div', { class: 'lab-row' },
          h('strong', { text: `⏺ Aufzeichnung (${solTag}) · ${recording.steps.filter((x) => x.set).length} Eingaben, ${recording.steps.filter((x) => x.expect).length} Erwartungen` }),
          h('button', { type: 'button', class: 'lab-btn', title: 'Jetzt festhalten, was das Board zeigt (LEDs, LCD, Serial, Ton)', onclick: () => worker?.postMessage({ type: 'observe' }) }, '✓ Ausgaben jetzt festhalten'),
          h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: () => recEnd(true) }, '⏹ Fertig'),
          h('button', { type: 'button', class: 'lab-btn', onclick: () => recEnd(false) }, 'Verwerfen')),
        h('div', { class: 'lab-hint', text: 'Bediene das Board wie ein Schüler (Taster, Regler, Serial). Wenn das Board zeigt, was es soll: „✓ Ausgaben jetzt festhalten“ und ankreuzen, was geprüft wird.' }),
        p ? h('div', { class: 'esp-pick' },
          h('div', { class: 'lab-label', text: `Bei ${fmtP(p.t / 1000)} s erwarten:` }),
          ...p.items.map((it) => h('label', { class: 'esp-ctl esp-chk' }, h('input', { type: 'checkbox', checked: it.on, onchange: (e) => { it.on = e.target.checked; } }), ` ${it.label}`)),
          h('label', { class: 'esp-ctl', title: 'So lange darf es dauern, bis das Programm so weit ist (Entprellen, delay)' }, 'spätestens nach ',
            h('input', { type: 'number', min: '0', step: '50', class: 'esp-test-pts', value: String(p.within), onchange: (e) => { p.within = Number(e.target.value) || 0; } }), ' ms'),
          h('div', { class: 'lab-row' },
            h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: recTakePick }, 'Übernehmen'),
            h('button', { type: 'button', class: 'lab-btn', onclick: () => { recording.pick = null; paintSetup(); } }, 'Abbrechen'))) : null);
    }
    setup.replaceChildren(
      h('div', { class: 'lab-row' },
        h('span', { class: 'lab-label', text: 'Im Editor:' }),
        seg('code', 'Startcode', 'Das Programm, mit dem die Schüler beginnen'),
        seg('solution', 'Musterlösung', 'Lösung der Aufgabe: Schüler sehen sie nur mit 💡; die Prüfungen nimmst du damit auf'),
        h('label', { class: 'esp-ctl esp-chk', title: 'Schüler sehen 📂 Beispiele (in der Klassenarbeit nie)' },
          h('input', { type: 'checkbox', checked: st.examples !== false, onchange: (e) => { st.examples = e.target.checked; changed(); } }), ' Beispiele für Schüler zeigen')),
      h('div', { class: 'lab-hint', text: editing === 'solution'
        ? 'Du bearbeitest die Musterlösung. Schüler sehen sie nur, wenn du Lösungen freigibst (💡).'
        : 'Du bearbeitest den Startcode – damit beginnen die Schüler. Jumper und Regler gelten als Vorgabe.' }),
      h('div', { class: 'esp-tests' },
        h('div', { class: 'lab-label', text: 'Prüfungen – automatisch bewertet (Durchlauf, Klassenarbeit)' }),
        st.tests.length ? h('ul', { class: 'code-tests' }, ...rows) : h('div', { class: 'lab-hint', text: 'Noch keine Prüfung: Ohne Prüfung bewertest du die Abgaben selbst.' }),
        testRes?.solution && st.tests.length ? h('div', { class: `code-summary ${testRes.score?.passed === testRes.score?.count ? 'code-all' : ''}`, text: `Musterlösung: ${summaryText(testRes)}` }) : null,
        recBox || h('div', { class: 'lab-row' },
          h('button', { type: 'button', class: 'lab-btn', title: `Das Programm im Editor (${solTag}) starten und einen Ablauf aufzeichnen`, onclick: recStart }, '⏺ Neue Prüfung aufzeichnen'),
          st.tests.length ? h('button', { type: 'button', class: 'lab-btn', title: 'Alle Prüfungen mit der Musterlösung laufen lassen', onclick: () => runTests(editing === 'solution' ? input.value : (st.solution || input.value), { solution: true }) }, testBusy ? 'prüft …' : '▶ Musterlösung prüfen') : null),
        st.tests.length ? h('label', { class: 'esp-ctl esp-chk', title: 'Sonst sehen Schüler in der Klassenarbeit nur, dass bei der Abgabe geprüft wird' },
          h('input', { type: 'checkbox', checked: !!st.examTests, onchange: (e) => { st.examTests = e.target.checked; changed(); } }), ' In der Klassenarbeit dürfen Schüler selbst prüfen') : null));
  }

  /** Antwort für Durchlauf und Klassenarbeit (views/quiz.js): Programm, Prüfungen, Punkte (Anteil 0–1). */
  function answer(blockId) {
    const code = st.code;
    const base = {
      moduleId: `lab:${blockId}`, moduleTitle: 'ESP32-Programm', moduleType: 'codeLab', codeLang: 'esp32',
      userAnswer: code.trim() ? code : '(leer)', correctAnswer: '', board: { ...st.board },
    };
    if (!st.tests.length) return { ...base, pending: true, isCorrect: false, points: 0, score: 'wird von der Lehrkraft bewertet' };
    if (!testRes || testRes.hash !== fingerprint(code)) return { ...base, pending: true, isCorrect: false, points: 0, score: 'Prüfungen nicht gelaufen – bewertet die Lehrkraft' };
    const sc = testRes.score;
    const by = new Map(testRes.items.map((x) => [x.id, x]));
    return {
      ...base,
      isCorrect: sc.count > 0 && sc.passed === sc.count, points: code.trim() ? sc.fraction : 0,
      score: `${sc.passed} von ${sc.count} Prüfungen bestanden`,
      codeItems: st.tests.map((t, i) => ({ label: testName(t, i, true), ok: !!by.get(t.id)?.ok, msg: by.get(t.id)?.msg || '' })),
    };
  }

  checkCode();
  paintAll();
  paintSetup();
  paintChecks();
  paintSolution();
  scheduleTests(300);
  return { getState, setState, destroy, answer };
}
