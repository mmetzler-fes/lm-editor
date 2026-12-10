// ==================== CODE-LABOR (Bedienung) ====================
//
// Oben das Programm (farbig, Zeilennummern, Strg+Enter = ausführen), darunter die Ausgabe mit Eingabefeld
// für input()/prompt() und die Ergebnisse der Tests. Lehrkraft: Sprache, Startcode (im Editor), Tests,
// Regeln, Musterlösung. Schüler: ▶ Ausführen, ✓ Testen, ↺ Startcode, 💡 Musterlösung (nur freigegeben).
// Bewertung (Durchlauf, Klassenarbeit): answer() – die Tests laufen nach jeder Änderung still im Hintergrund.
// Parsons (mode 'parsons'): Schüler ordnen die gemischten Zeilen (ziehen oder antippen, ← → rückt ein);
// die Lehrkraft schreibt das richtige Programm in den Editor. Ohne Tests zählt die Reihenfolge.
// Kern: code-core.js; Ausführen: code-run.js; Druckbild: lab-core.js (codeSvg).

import { h, field } from './labs.js';
import { CODE_LANGS, codeLangLabel, highlightCode, checkRules, ruleLabel, testLabel, codeScore, codeHash, codeWithIds,
  parsonsPieces, parsonsShuffled, parsonsCode, parsonsCheck, parsonsIndentMode } from './code-core.js';
import { runProgram, runTests } from './code-run.js';

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
const MAX_OUT = 20000; // Zeichen in der Ausgabe (danach abgeschnitten)
const KEEP_OUT = 3000; // im Stand gemerkt (Druck, Stift-Editor)
const AUTO_TEST_MS = 1800;
const fmtP = (x) => String(Math.round(x * 100) / 100).replace('.', ',');
const KIND_LABEL = { expr: 'Ausdruck → Wert', io: 'Eingabe → Ausgabe', code: 'Prüfcode' };
const INDENT_PX = 28; // eine Einrückstufe beim Ziehen

export function mount(el, { state, mode, onChange, say = () => {}, exam = false }) {
  const teacher = mode === 'teacher';
  let st = codeWithIds(clone(state) || {});
  if (!CODE_LANGS.some((l) => l.name === st.lang)) st.lang = 'python';
  let run = null; // laufendes Programm (▶)
  let testRun = 0; // Nummer des letzten Testlaufs
  let shownRun = 0; // Nummer des letzten sichtbaren Testlaufs (✓ Testen) – nur dessen Ergebnis wird gezeigt
  let autoTimer = null;
  let shownResult = false; // Testergebnisse sichtbar (nach ✓ Testen)
  let destroyed = false;

  const changed = () => onChange(getState());
  const checks = () => (st.tests?.length || 0) + (st.rules?.length || 0);
  const testsVisible = () => teacher || !exam || !!st.examTests;
  const fingerprint = (code) => codeHash(`${st.lang}\n${code}\n${JSON.stringify(st.tests || [])}`);
  const indentUnit = () => (st.lang === 'python' ? '    ' : '  ');
  const isParsons = () => st.mode === 'parsons';
  const pupil = () => isParsons() && !teacher; // Schüler ordnen Zeilen statt zu schreiben
  /** Das Programm, um das es geht: Editor bzw. (Parsons, Schüler) die geordneten Zeilen. */
  const currentCode = () => (pupil() ? parsonsCode(st, st.arranged || []) : input.value);
  let selected = null; // gewähltes Teil im Programm (Parsons)
  let marks = null; // Prüfergebnis der Reihenfolge: { wrong: Set }

  // ---------- Aufbau ----------
  const head = h('div', { class: 'lab-row code-head' });
  const gutter = h('pre', { class: 'code-gutter', 'aria-hidden': 'true' });
  const hl = h('pre', { class: 'code-hl', 'aria-hidden': 'true' });
  const input = h('textarea', { class: 'code-input', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', wrap: 'off', rows: 8, 'aria-label': 'Programm' });
  const editor = h('div', { class: 'code-editor' }, gutter, h('div', { class: 'code-area' }, hl, input));
  const status = h('span', { class: 'lab-hint code-status', 'aria-live': 'polite' });
  const runBtn = h('button', { type: 'button', class: 'lab-btn lab-btn-primary', title: 'Programm ausführen (Strg + Enter)', onclick: () => start() }, '▶ Ausführen');
  const stopBtn = h('button', { type: 'button', class: 'lab-btn', hidden: true, title: 'Anhalten – z. B. bei einer Endlosschleife', onclick: () => run?.stop() }, '⏹ Stopp');
  const testBtn = h('button', { type: 'button', class: 'lab-btn code-test-btn', title: 'Das Programm mit den Testfällen prüfen', onclick: () => void doTests(true) }, '✓ Testen');
  const resetBtn = h('button', { type: 'button', class: 'lab-btn', title: 'Den Startcode der Lehrkraft wiederherstellen', onclick: () => {
    if (pupil()) {
      if (!confirm('Alle Zeilen zurücklegen und neu beginnen?')) return;
      arrange([]);
      return;
    }
    if (!confirm('Dein Programm durch den Startcode ersetzen?')) return;
    setCode(st.start || '');
    onEdit();
  } }, '↺ Startcode');
  const out = h('pre', { class: 'code-out', hidden: true, 'aria-live': 'polite', 'aria-label': 'Ausgabe' });
  const ask = h('div', { class: 'code-ask', hidden: true });
  const results = h('div', { class: 'code-results', 'aria-live': 'polite' });
  const solBox = h('div', { class: 'code-solution' });
  const setup = h('div', { class: 'code-setup' });
  const board = h('div', { class: 'code-parsons' });
  el.append(head, editor, board, h('div', { class: 'lab-row code-bar' }, runBtn, stopBtn, testBtn, resetBtn, status), out, ask, results, solBox, setup);

  // ---------- Editor ----------
  function paint() {
    hl.replaceChildren(...highlightCode(input.value, st.lang).map((t) => (t.cls ? h('span', { class: `code-${t.cls}` }, t.text) : document.createTextNode(t.text))), document.createTextNode('\n'));
    const n = input.value.split('\n').length;
    gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
    input.style.height = 'auto';
    input.style.height = `${Math.min(Math.max(input.scrollHeight + 2, 8 * 21), 30 * 21)}px`;
    sync();
  }
  function sync() {
    hl.style.transform = `translate(${-input.scrollLeft}px, ${-input.scrollTop}px)`;
    gutter.style.transform = `translateY(${-input.scrollTop}px)`;
  }
  function setCode(code) { input.value = code; if (teacher && isParsons()) st.parsons = code; else st.code = code; paint(); }
  function onEdit() {
    if (teacher && isParsons()) st.parsons = input.value; else st.code = input.value;
    paint();
    if (shownResult && !teacher) { results.replaceChildren(); shownResult = false; }
    paintButtons();
    clearTimeout(input._t);
    input._t = setTimeout(changed, 500);
    scheduleAuto();
  }
  input.addEventListener('input', onEdit);
  input.addEventListener('scroll', sync);
  // Parsons (Lehrkraft): Liste der Zeilen für „Block“ nach dem Bearbeiten neu
  input.addEventListener('change', () => { if (teacher && isParsons()) paintSetup(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // Kürzel des Editors/Stift-Editors nicht auslösen
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); start(); return; }
    const a = input.selectionStart;
    const b = input.selectionEnd;
    const v = input.value;
    if (e.key === 'Tab') {
      e.preventDefault();
      const lineStart = v.lastIndexOf('\n', a - 1) + 1;
      if (e.shiftKey || a !== b) {
        // Zeilen ein- bzw. ausrücken
        const end = v.indexOf('\n', b - (b > a && v[b - 1] === '\n' ? 1 : 0));
        const stop = end < 0 ? v.length : end;
        const block = v.slice(lineStart, stop);
        const unit = indentUnit();
        const next = block.split('\n').map((l) => (e.shiftKey ? l.replace(new RegExp(`^ {1,${unit.length}}`), '') : unit + l)).join('\n');
        input.setRangeText(next, lineStart, stop, 'select');
      } else {
        input.setRangeText(indentUnit(), a, b, 'end');
      }
      onEdit();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      // Einrückung der Zeile übernehmen, nach „:“ (Python) bzw. „{“ (JavaScript) eine Stufe mehr
      e.preventDefault();
      const lineStart = v.lastIndexOf('\n', a - 1) + 1;
      const line = v.slice(lineStart, a);
      let ind = /^[ \t]*/.exec(line)[0];
      if ((st.lang === 'python' && /:\s*(#.*)?$/.test(line)) || (st.lang === 'javascript' && /[{[(]\s*$/.test(line))) ind += indentUnit();
      input.setRangeText(`\n${ind}`, a, b, 'end');
      onEdit();
    }
  });
  ['pointerdown', 'touchstart', 'mousedown'].forEach((ev) => input.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));

  // ---------- Kopf ----------
  function paintHead() {
    head.replaceChildren();
    const icon = st.lang === 'javascript' ? 'JS' : '🐍';
    if (teacher) {
      const sel = h('select', { title: 'Programmiersprache', onchange: () => { st.lang = sel.value; delete st.result; paint(); paintHead(); paintSetup(); changed(); } },
        ...CODE_LANGS.map((l) => h('option', { value: l.name, selected: l.name === st.lang }, l.label)));
      const kind = h('select', { title: 'Art der Aufgabe', onchange: () => {
        if (kind.value === 'parsons') {
          st.code = input.value;
          st.mode = 'parsons';
          if (!st.parsons) st.parsons = st.solution || input.value;
          setCode(st.parsons);
        } else {
          st.parsons = input.value;
          delete st.mode;
          setCode(st.code || '');
        }
        paintHead();
        paintSetup();
        changed();
      } }, h('option', { value: 'code', selected: !isParsons() }, 'Programm schreiben'), h('option', { value: 'parsons', selected: isParsons() }, 'Zeilen ordnen (Parsons)'));
      head.append(h('label', { class: 'lab-label' }, 'Sprache ', sel), h('label', { class: 'lab-label' }, 'Aufgabe ', kind),
        h('span', { class: 'lab-hint', text: isParsons() ? 'Im Editor steht das richtige Programm – die Schüler bekommen seine Zeilen gemischt.' : 'Im Editor steht der Startcode, mit dem die Schüler beginnen (darf leer sein).' }));
    } else {
      head.append(...[h('span', { class: 'code-lang', text: `${icon} ${codeLangLabel(st.lang)}` }),
        pupil() ? h('span', { class: 'lab-hint', text: `Ordne die Zeilen zu einem Programm: ziehen oder antippen${parsonsIndentMode(st) ? ', ← → rückt ein' : ''}.` }) : null,
        !pupil() && checks() && testsVisible() ? h('span', { class: 'lab-hint', text: `${st.tests?.length || 0} ${st.tests?.length === 1 ? 'Test' : 'Tests'}${st.rules?.length ? `, ${st.rules.length} ${st.rules.length === 1 ? 'Regel' : 'Regeln'}` : ''} – ✓ Testen prüft dein Programm` }) : null].filter(Boolean));
    }
    input.placeholder = st.lang === 'javascript' ? '// Dein Programm, z. B.\nconsole.log("Hallo");' : '# Dein Programm, z. B.\nprint("Hallo")';
  }
  function paintButtons() {
    testBtn.hidden = !(checks() || pupil()) || !testsVisible();
    testBtn.textContent = pupil() && !st.tests?.length ? '✓ Prüfen' : '✓ Testen';
    editor.hidden = pupil();
    board.hidden = !pupil();
    if (pupil()) {
      resetBtn.textContent = '↺ Neu beginnen';
      resetBtn.title = 'Alle Zeilen zurück und neu anfangen';
      resetBtn.hidden = !(st.arranged || []).length;
    } else resetBtn.hidden = teacher || (st.start || '') === input.value;
  }

  // ---------- Ausführen ----------
  function start() {
    if (run) return;
    out.textContent = '';
    out.hidden = false;
    out.classList.remove('code-failed');
    runBtn.disabled = true;
    stopBtn.hidden = false;
    const code = currentCode();
    let size = 0;
    const view = {
      write(text, err) {
        if (size > MAX_OUT) return;
        size += text.length;
        const t = size > MAX_OUT ? `${text}\n… (Ausgabe gekürzt)\n` : text;
        if (err) out.append(h('span', { class: 'code-err', text: t })); else out.append(document.createTextNode(t));
        out.scrollTop = out.scrollHeight;
      },
      status(text) { status.textContent = text; },
      ask(prompt, answer) {
        const field2 = h('input', { type: 'text', class: 'code-ask-input', autocomplete: 'off', spellcheck: false });
        const send = () => { ask.hidden = true; ask.replaceChildren(); answer(field2.value); };
        field2.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); send(); } });
        ask.replaceChildren(h('span', { class: 'code-ask-prompt', text: prompt || 'Eingabe:' }), field2, h('button', { type: 'button', class: 'lab-btn', onclick: send }, '⏎'));
        ask.hidden = false;
        field2.focus({ preventScroll: false });
      },
      done(ok, error) {
        if (error) view.write(`${error}\n`, true);
        if (!ok) out.classList.add('code-failed');
        if (!out.textContent) out.append(h('span', { class: 'code-quiet', text: ok ? '(keine Ausgabe)' : '' }));
        ask.hidden = true;
        ask.replaceChildren();
        runBtn.disabled = false;
        stopBtn.hidden = true;
        status.textContent = '';
        run = null;
        st.out = out.textContent.slice(0, KEEP_OUT);
        if (!destroyed) changed();
      },
    };
    run = runProgram(st.lang, code, view);
  }

  // ---------- Tests ----------
  function scheduleAuto() {
    clearTimeout(autoTimer);
    if (teacher || !st.tests?.length) return;
    autoTimer = setTimeout(() => void doTests(false), AUTO_TEST_MS);
  }
  /** Tests laufen lassen; `show`: Ergebnis zeigen (✓ Testen), sonst nur für die Bewertung merken. */
  async function doTests(show, code = currentCode(), { solution = false } = {}) {
    // Parsons ohne Tests: Reihenfolge prüfen
    if (pupil() && !st.tests?.length && !solution) {
      if (show) paintParsonsCheck();
      return;
    }
    const nr = ++testRun;
    if (show) {
      shownRun = nr;
      clearTimeout(autoTimer);
      testBtn.disabled = true;
      results.replaceChildren(h('div', { class: 'lab-hint', text: 'Tests laufen …' }));
    }
    const hash = fingerprint(code);
    let items;
    if (!solution && st.result?.hash === hash && Array.isArray(st.result.items) && st.result.items.length === (st.tests?.length || 0)) items = st.result.items;
    else {
      try {
        items = await runTests(st.lang, code, st.tests || [], { onStatus: (t) => { if (show) status.textContent = t; } });
      } catch (e) {
        items = (st.tests || []).map((t) => ({ id: t.id, ok: false, msg: `Testlauf nicht möglich: ${e?.message || e}` }));
      }
    }
    if (destroyed) return;
    // Merken nur, wenn der Code inzwischen nicht geändert wurde (sonst gehört das Ergebnis zu altem Code).
    if (!solution && !teacher && code === currentCode()) {
      st.result = { hash, items: items.map(({ id, ok, msg, out: o }) => ({ id, ok, msg, ...(o ? { out: String(o).slice(0, 800) } : {}) })) };
      changed();
    }
    if (show && nr === shownRun) {
      testBtn.disabled = false;
      status.textContent = '';
      paintResults(items, code, solution);
    }
  }

  function paintResults(items, code, solution = false) {
    const rules = checkRules(code, st.rules || [], st.lang);
    const all = [...items, ...rules];
    const score = codeScore(st, all);
    const by = new Map(all.map((x) => [x.id, x]));
    const row = (label, r, hidden, points) => h('li', { class: `code-test ${r?.ok ? 'code-pass' : 'code-fail'}` },
      h('span', { class: 'code-mark', text: r?.ok ? '✓' : '✗' }),
      h('span', { class: 'code-test-label', text: label }),
      points !== 1 ? h('span', { class: 'code-test-pts', text: `${fmtP(points)} P` }) : null,
      !r?.ok && r?.msg && !hidden ? h('div', { class: 'code-test-msg', text: r.msg }) : null,
      !r?.ok && r?.out && !hidden ? h('details', { class: 'code-test-out' }, h('summary', {}, 'Ausgabe des Programms'), h('pre', { text: r.out })) : null);
    const pts = (x) => (typeof x?.points === 'number' ? x.points : 1);
    results.replaceChildren(
      h('div', { class: `code-summary ${score.passed === score.count ? 'code-all' : ''}` },
        solution ? 'Musterlösung: ' : '',
        score.passed === score.count ? `✓ Alle ${score.count} Prüfungen bestanden` : `${score.passed} von ${score.count} Prüfungen bestanden`,
        score.total !== score.count ? ` (${fmtP(score.earned)} von ${fmtP(score.total)} Punkten)` : ''),
      h('ul', { class: 'code-tests' },
        ...(st.tests || []).map((t, i) => row(testLabel(t, i, { reveal: teacher }), by.get(t.id), t.hidden && !teacher, pts(t))),
        ...(st.rules || []).map((r) => row(`Regel: ${ruleLabel(r)}`, by.get(r.id), false, pts(r)))));
    shownResult = true;
  }

  /** Antwort für Durchlauf und Klassenarbeit (views/quiz.js): Programm, Ergebnisse, Punkte (Anteil 0–1). */
  function answer(blockId) {
    const code = currentCode();
    const base = {
      moduleId: `lab:${blockId}`, moduleTitle: `${codeLangLabel(st.lang)}-Programm`, moduleType: 'codeLab',
      userAnswer: code.trim() ? code : '(leer)', correctAnswer: '', codeLang: st.lang,
    };
    if (pupil() && !st.tests?.length) {
      const c = parsonsCheck(st, st.arranged || []);
      const rules = checkRules(code, st.rules || [], st.lang);
      const ruleSc = codeScore({ rules: st.rules }, rules);
      const fraction = rules.length ? (c.fraction + ruleSc.earned) / (1 + ruleSc.total) : c.fraction;
      return { ...base, moduleTitle: `${codeLangLabel(st.lang)}: Zeilen ordnen`, isCorrect: c.ok && ruleSc.passed === ruleSc.count, points: fraction, score: c.msg,
        codeItems: [{ label: 'Reihenfolge', ok: c.ok, msg: c.ok ? '' : c.msg }, ...(st.rules || []).map((r, i) => ({ label: `Regel: ${ruleLabel(r)}`, ok: rules[i].ok, msg: rules[i].msg }))] };
    }
    if (!checks()) return { ...base, pending: true, isCorrect: false, points: 0, score: 'wird von der Lehrkraft bewertet' };
    const fresh = !st.tests?.length || st.result?.hash === fingerprint(code);
    if (!fresh) return { ...base, pending: true, isCorrect: false, points: 0, score: 'Tests nicht gelaufen – bewertet die Lehrkraft' };
    const rules = checkRules(code, st.rules || [], st.lang);
    const items = [...(st.tests?.length ? st.result.items : []), ...rules];
    const sc = codeScore(st, items);
    const by = new Map(items.map((x) => [x.id, x]));
    return {
      ...base,
      isCorrect: sc.count > 0 && sc.passed === sc.count, points: code.trim() ? sc.fraction : 0,
      score: `${sc.passed} von ${sc.count} Prüfungen bestanden`,
      codeItems: [...(st.tests || []).map((t, i) => ({ label: testLabel(t, i, { reveal: true }), ok: !!by.get(t.id)?.ok, msg: by.get(t.id)?.msg || '' })),
        ...(st.rules || []).map((r) => ({ label: `Regel: ${ruleLabel(r)}`, ok: !!by.get(r.id)?.ok, msg: by.get(r.id)?.msg || '' }))],
    };
  }

  // ---------- Musterlösung ----------
  function paintSolution() {
    solBox.replaceChildren();
    if (teacher || !st.solution || exam) return;
    const panel = h('div', { class: 'code-solution-panel', hidden: true });
    solBox.append(h('button', { type: 'button', class: 'lab-btn', onclick: () => {
      panel.hidden = !panel.hidden;
      if (!panel.childElementCount) {
        panel.append(codeView(st.solution, st.lang),
          pupil() ? null : h('button', { type: 'button', class: 'lab-btn', title: 'Musterlösung in den Editor übernehmen (dein Programm wird ersetzt)', onclick: () => {
            if (!confirm('Dein Programm durch die Musterlösung ersetzen?')) return;
            setCode(st.solution);
            onEdit();
          } }, '⇩ In den Editor'));
      }
    } }, '💡 Musterlösung'), panel);
  }

  // ---------- Einstellungen der Lehrkraft ----------
  function paintSetup() {
    setup.replaceChildren();
    if (!teacher) return;
    const total = codeScore(st, []).total;
    const testList = h('ol', { class: 'code-setup-list' }, ...(st.tests || []).map((t, i) => testEditor(t, i)));
    const ruleList = h('ul', { class: 'code-setup-list' }, ...(st.rules || []).map((r, i) => ruleEditor(r, i)));
    const add = (kind) => {
      st.tests = [...(st.tests || []), kind === 'expr' ? { kind, expr: '', want: '' } : kind === 'io' ? { kind, input: '', want: '', match: 'contains' } : { kind, code: '' }];
      st = codeWithIds(st);
      paintSetup();
      setup.querySelector('.code-setup-list li:last-child input, .code-setup-list li:last-child textarea')?.focus();
    };
    const exTest = h('input', { type: 'checkbox', checked: !!st.examTests, onchange: () => { st.examTests = exTest.checked; changed(); } });
    const solArea = h('textarea', { class: 'code-solution-input', rows: 6, spellcheck: false, wrap: 'off', placeholder: 'Musterlösung (für 💡 und das Lösungsblatt)' });
    solArea.value = st.solution || '';
    solArea.addEventListener('keydown', (e) => e.stopPropagation());
    solArea.addEventListener('change', () => { if (solArea.value.trim()) st.solution = solArea.value; else delete st.solution; changed(); });
    if (isParsons()) setup.append(parsonsSetup());
    setup.append(h('details', { class: 'code-setup-box', open: !isParsons() || checks() > 0 },
      h('summary', {}, `⚙ Tests und Regeln (${checks()} – zusammen ${fmtP(total)} ${total === 1 ? 'Punkt' : 'Punkte'})`),
      h('p', { class: 'lab-hint', text: st.lang === 'python'
        ? 'Ausdruck → Wert: z. B. fahrenheit(100) → 212 (Kommazahlen mit Toleranz). Eingabe → Ausgabe: Eingaben für input(), je Zeile eine; die erwarteten Zeilen müssen in der Ausgabe vorkommen. Prüfcode: z. B. assert summe([]) == 0.'
        : 'Ausdruck → Wert: z. B. fahrenheit(100) → 212 (Kommazahlen mit Toleranz). Eingabe → Ausgabe: Eingaben für prompt(), je Zeile eine; die erwarteten Zeilen müssen in der Ausgabe (console.log) vorkommen. Prüfcode: z. B. assert(summe([]) === 0).' }),
      testList,
      h('div', { class: 'lab-row' }, '+ Test: ',
        ...['expr', 'io', 'code'].map((k) => h('button', { type: 'button', class: 'lab-btn', onclick: () => add(k) }, KIND_LABEL[k]))),
      h('div', { class: 'code-setup-sub', text: 'Regeln (sucht im Programm ohne Texte und Kommentare)' }),
      ruleList,
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', onclick: () => { st.rules = [...(st.rules || []), { kind: 'must', word: st.lang === 'python' ? 'for' : 'for' }]; st = codeWithIds(st); paintSetup(); changed(); } }, '+ Regel'),
        h('span', { class: 'lab-hint', text: 'z. B. muss „for“ enthalten, darf „max(“ nicht enthalten, muss „def summe“ enthalten' })),
      h('label', { class: 'lab-check', title: 'Sonst laufen die Tests in der Klassenarbeit nur für die Bewertung (unsichtbar)' }, exTest, ' Testergebnisse in der Klassenarbeit anzeigen'),
      h('div', { class: 'code-setup-sub', text: '💡 Musterlösung (Schüler sehen sie erst mit 💡, nie in der Klassenarbeit)' }),
      solArea,
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn', onclick: () => { solArea.dispatchEvent(new Event('change')); if (!st.solution) { say('Erst eine Musterlösung eintragen.'); return; } void doTests(true, st.solution, { solution: true }); } }, '✓ Tests mit der Musterlösung'),
        h('span', { class: 'lab-hint', text: 'Alle Tests sollten mit der Musterlösung bestehen. ✓ Testen oben prüft den Startcode.' }))));
  }

  function numField(value, onSet) {
    const f = h('input', { type: 'number', class: 'code-pts', min: 0, max: 100, step: 0.5, value: value ?? 1, title: 'Punkte' });
    f.addEventListener('keydown', (e) => e.stopPropagation());
    f.addEventListener('change', () => { const n = Number(String(f.value).replace(',', '.')); onSet(Number.isFinite(n) && n >= 0 ? n : 1); });
    return f;
  }
  function area(value, onSet, attrs) {
    const a = h('textarea', { rows: 2, spellcheck: false, wrap: 'off', ...attrs });
    a.value = value || '';
    a.addEventListener('keydown', (e) => e.stopPropagation());
    a.addEventListener('change', () => onSet(a.value));
    return a;
  }
  function testEditor(t, i) {
    const set = (k, v) => { st.tests[i] = { ...st.tests[i], [k]: v }; if (v === '' || v === false) delete st.tests[i][k]; changed(); };
    const parts = [];
    if (t.kind === 'expr') {
      parts.push(field(t.expr, (v) => set('expr', v), { size: 22, class: 'code-mono', placeholder: 'fahrenheit(100)' }), ' → ',
        field(t.want, (v) => set('want', v), { size: 14, class: 'code-mono', placeholder: '212 (leer: muss wahr sein)' }));
    } else if (t.kind === 'io') {
      const match = h('select', { title: 'Vergleich', onchange: () => set('match', match.value) },
        h('option', { value: 'contains', selected: t.match !== 'exact' }, 'kommt vor'), h('option', { value: 'exact', selected: t.match === 'exact' }, 'genau gleich'));
      parts.push(area(t.input, (v) => set('input', v), { class: 'code-mono', placeholder: 'Eingaben, je Zeile eine' }), ' → ',
        area(t.want, (v) => set('want', v), { class: 'code-mono', placeholder: 'erwartete Ausgabe' }), match);
    } else {
      parts.push(area(t.code, (v) => set('code', v), { class: 'code-mono code-wide', rows: 2, placeholder: st.lang === 'python' ? 'assert summe([1, 2]) == 3' : 'assert(summe([1, 2]) === 3)' }));
    }
    const hid = h('input', { type: 'checkbox', checked: !!t.hidden, onchange: () => set('hidden', hid.checked) });
    return h('li', { class: 'code-setup-item' },
      h('span', { class: 'code-kind', text: KIND_LABEL[t.kind] }), ...parts,
      numField(t.points, (n) => { st.tests[i] = { ...st.tests[i], points: n }; if (n === 1) delete st.tests[i].points; changed(); paintSetup(); }), 'P',
      h('label', { class: 'lab-check', title: 'Schüler sehen nur ✓ oder ✗, nicht was geprüft wird' }, hid, ' verdeckt'),
      h('button', { type: 'button', class: 'lab-mini', title: 'Test löschen', onclick: () => { st.tests.splice(i, 1); paintSetup(); changed(); } }, '✕'));
  }
  function ruleEditor(r, i) {
    const kind = h('select', { onchange: () => { st.rules[i] = { ...st.rules[i], kind: kind.value }; changed(); } },
      h('option', { value: 'must', selected: r.kind !== 'mustNot' }, 'muss enthalten'), h('option', { value: 'mustNot', selected: r.kind === 'mustNot' }, 'darf nicht enthalten'));
    return h('li', { class: 'code-setup-item' }, kind,
      field(r.word, (v) => { st.rules[i] = { ...st.rules[i], word: v.trim() }; changed(); }, { size: 16, class: 'code-mono', placeholder: 'for / max( / def summe' }),
      numField(r.points, (n) => { st.rules[i] = { ...st.rules[i], points: n }; if (n === 1) delete st.rules[i].points; changed(); paintSetup(); }), 'P',
      h('button', { type: 'button', class: 'lab-mini', title: 'Regel löschen', onclick: () => { st.rules.splice(i, 1); paintSetup(); changed(); } }, '✕'));
  }

  // ---------- Parsons: Zeilen ordnen ----------
  function pieceEl(pc, { inProg, indent }) {
    const lines = pc.lines.map((l) => h('div', { class: 'code-piece-line', style: { paddingLeft: `${Math.max(0, l.rel) * 2}ch` } },
      ...highlightCode(l.text, st.lang).map((t) => (t.cls ? h('span', { class: `code-${t.cls}` }, t.text) : document.createTextNode(t.text)))));
    const mark = marks ? (marks.wrong.has(pc.id) ? ' code-piece-wrong' : ' code-piece-ok') : '';
    const node = h('div', {
      class: `code-piece${selected === pc.id && inProg ? ' code-piece-sel' : ''}${inProg ? mark : ''}`, tabindex: 0, 'data-id': pc.id, role: 'button',
      'aria-label': `${pc.lines.map((l) => l.text).join(' / ')}${inProg ? ` – Einrückung ${indent}` : ''}`,
      style: inProg ? { marginLeft: `${indent * INDENT_PX}px` } : {},
    }, ...lines);
    node.addEventListener('pointerdown', (e) => drag(e, pc.id, inProg));
    node.addEventListener('keydown', (e) => keyOn(e, pc.id, inProg));
    return node;
  }
  function paintBoard() {
    board.replaceChildren();
    if (!pupil()) return;
    const { pieces } = parsonsPieces(st);
    const by = new Map(pieces.map((x) => [x.id, x]));
    const arranged = (st.arranged || []).filter((a) => by.has(a.id));
    const used = new Set(arranged.map((a) => a.id));
    const mode = parsonsIndentMode(st);
    const pool = parsonsShuffled(pieces, st.lang).filter((id) => !used.has(id));
    const prog = h('div', { class: 'code-pp-list code-pp-prog' }, ...arranged.map((a) => pieceEl(by.get(a.id), { inProg: true, indent: mode ? a.indent || 0 : by.get(a.id).indent })));
    if (!arranged.length) prog.append(h('div', { class: 'code-pp-empty', text: 'Zeilen hierher ziehen oder links antippen' }));
    const poolList = h('div', { class: 'code-pp-list code-pp-pool' }, ...pool.map((id) => pieceEl(by.get(id), { inProg: false, indent: 0 })));
    if (!pool.length) poolList.append(h('div', { class: 'code-pp-empty', text: 'Alle Zeilen verwendet' }));
    const tools = selected && used.has(selected) ? h('div', { class: 'code-pp-tools' },
      mode ? h('button', { type: 'button', class: 'lab-mini', title: 'Weniger einrücken (←)', onclick: () => shift(selected, 0, -1) }, '←') : null,
      mode ? h('button', { type: 'button', class: 'lab-mini', title: 'Mehr einrücken (→)', onclick: () => shift(selected, 0, 1) }, '→') : null,
      h('button', { type: 'button', class: 'lab-mini', title: 'Nach oben (↑)', onclick: () => shift(selected, -1, 0) }, '↑'),
      h('button', { type: 'button', class: 'lab-mini', title: 'Nach unten (↓)', onclick: () => shift(selected, 1, 0) }, '↓'),
      h('button', { type: 'button', class: 'lab-mini', title: 'Zurück zu den Zeilen (Entf)', onclick: () => { const id = selected; selected = null; arrange((st.arranged || []).filter((a) => a.id !== id)); } }, '✕')) : null;
    board.append(
      h('div', { class: 'code-pp-col' }, h('div', { class: 'code-pp-title', text: 'Zeilen' }), poolList),
      h('div', { class: 'code-pp-col code-pp-col-prog' }, h('div', { class: 'code-pp-title' }, 'Dein Programm', tools), prog));
    board._prog = prog;
    board._pool = poolList;
  }
  /** Neue Anordnung übernehmen: Programm, Stand, stille Tests. */
  function arrange(list) {
    st.arranged = list;
    st.code = currentCode();
    marks = null;
    if (shownResult) { results.replaceChildren(); shownResult = false; }
    paintBoard();
    paintButtons();
    changed();
    scheduleAuto();
  }
  function place(id, at, indent) {
    const list = (st.arranged || []).filter((a) => a.id !== id);
    list.splice(Math.max(0, Math.min(at, list.length)), 0, { id, indent: Math.max(0, Math.min(8, indent)) });
    arrange(list);
  }
  function shift(id, dy, dx) {
    const list = [...(st.arranged || [])];
    const i = list.findIndex((a) => a.id === id);
    if (i < 0) return;
    const a = { ...list[i], indent: Math.max(0, Math.min(8, (list[i].indent || 0) + dx)) };
    list.splice(i, 1);
    list.splice(Math.max(0, Math.min(list.length, i + dy)), 0, a);
    arrange(list);
    board.querySelector(`.code-pp-prog [data-id="${id}"]`)?.focus({ preventScroll: true });
  }
  function tap(id, inProg) {
    if (inProg) { selected = selected === id ? null : id; paintBoard(); board.querySelector(`.code-pp-prog [data-id="${id}"]`)?.focus({ preventScroll: true }); return; }
    // Antippen links: ans Ende, mit der Einrückung des letzten Teils
    const list = st.arranged || [];
    selected = id;
    place(id, list.length, list.length ? list[list.length - 1].indent || 0 : 0);
  }
  function keyOn(e, id, inProg) {
    e.stopPropagation();
    if (!inProg) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap(id, false); } return; }
    const k = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (k) { e.preventDefault(); selected = id; if (k[1] && !parsonsIndentMode(st)) return; shift(id, k[0], k[1]); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); selected = null; arrange((st.arranged || []).filter((a) => a.id !== id)); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap(id, true); }
  }
  /** Ziehen mit Maus, Finger oder Stift; ohne Bewegung = antippen. */
  function drag(e, id, inProg) {
    if (e.button !== undefined && e.button !== 0) return;
    e.stopPropagation();
    const node = e.currentTarget;
    const r0 = node.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    const offX = sx - r0.left;
    const offY = sy - r0.top;
    const mode = parsonsIndentMode(st);
    let d = null;
    try { node.setPointerCapture(e.pointerId); } catch (_) { /* egal */ }
    const move = (ev) => {
      if (!d) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        const ghost = node.cloneNode(true);
        ghost.classList.add('code-ghost');
        Object.assign(ghost.style, { position: 'fixed', width: `${r0.width}px`, margin: '0', pointerEvents: 'none', zIndex: 10000 });
        document.body.append(ghost);
        node.classList.add('code-dragging');
        d = { ghost, ph: h('div', { class: 'code-piece-ph' }), target: null };
      }
      ev.preventDefault();
      d.ghost.style.left = `${ev.clientX - offX}px`;
      d.ghost.style.top = `${ev.clientY - offY}px`;
      const prog = board._prog;
      const pr = prog.getBoundingClientRect();
      const over = ev.clientX >= pr.left - 24 && ev.clientX <= pr.right + 24 && ev.clientY >= pr.top - 30 && ev.clientY <= pr.bottom + 60;
      if (!over) { d.target = null; d.ph.remove(); return; }
      const kids = [...prog.querySelectorAll(':scope > .code-piece')].filter((k) => k.dataset.id !== id);
      let at = kids.length;
      for (let i = 0; i < kids.length; i++) { const kr = kids[i].getBoundingClientRect(); if (ev.clientY < kr.top + kr.height / 2) { at = i; break; } }
      const indent = mode ? Math.max(0, Math.min(8, Math.round((ev.clientX - offX - pr.left - 4) / INDENT_PX))) : 0;
      d.target = { at, indent };
      d.ph.style.marginLeft = `${indent * INDENT_PX}px`;
      d.ph.style.height = `${r0.height}px`;
      prog.querySelector('.code-pp-empty')?.remove();
      if (kids[at]) prog.insertBefore(d.ph, kids[at]); else prog.append(d.ph);
    };
    const end = (ev, cancel) => {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', no);
      if (!d) { if (!cancel) tap(id, inProg); return; }
      d.ghost.remove();
      d.ph.remove();
      node.classList.remove('code-dragging');
      if (cancel) { paintBoard(); return; }
      if (d.target) { selected = id; place(id, d.target.at, d.target.indent); } else if (inProg) { if (selected === id) selected = null; arrange((st.arranged || []).filter((a) => a.id !== id)); } else paintBoard();
    };
    const up = (ev) => end(ev, false);
    const no = (ev) => end(ev, true);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', no);
  }
  function paintParsonsCheck() {
    const c = parsonsCheck(st, st.arranged || []);
    marks = { wrong: new Set(c.wrong) };
    paintBoard();
    const rules = checkRules(currentCode(), st.rules || [], st.lang);
    results.replaceChildren(
      h('div', { class: `code-summary ${c.ok ? 'code-all' : ''}`, text: c.ok ? '✓ Richtig geordnet' : c.msg }),
      !c.ok && c.wrong.length ? h('div', { class: 'lab-hint', text: 'Rot markierte Teile stehen nicht an ihrem Platz (oder sind falsch eingerückt bzw. gehören nicht hinein).' }) : null,
      rules.length ? h('ul', { class: 'code-tests' }, ...(st.rules || []).map((r, i) => h('li', { class: `code-test ${rules[i].ok ? 'code-pass' : 'code-fail'}` },
        h('span', { class: 'code-mark', text: rules[i].ok ? '✓' : '✗' }), h('span', { class: 'code-test-label', text: `Regel: ${ruleLabel(r)}` })))) : null);
    shownResult = true;
  }
  /** Lehrkraft: Ablenker, Einrückung, Blöcke, Vorschau. */
  function parsonsSetup() {
    const mode = parsonsIndentMode(st);
    const ind = h('input', { type: 'checkbox', checked: mode, onchange: () => { st.indent = ind.checked; if (st.indent === (st.lang !== 'javascript')) delete st.indent; changed(); paintSetup(); } });
    const dist = h('textarea', { rows: 3, spellcheck: false, wrap: 'off', class: 'code-solution-input', placeholder: 'Ablenkerzeilen, je Zeile eine, z. B.\nfor x in range(liste):' });
    dist.value = (st.distractors || []).join('\n');
    dist.addEventListener('keydown', (e) => e.stopPropagation());
    dist.addEventListener('change', () => { const list = dist.value.split('\n').map((x) => x.trim()).filter(Boolean); if (list.length) st.distractors = list; else delete st.distractors; changed(); paintSetup(); });
    const rows = String(input.value).replace(/\r/g, '').split('\n').map((text, i) => ({ n: i + 1, text })).filter((r) => r.text.trim());
    const joins = new Set(st.joins || []);
    const joinList = h('ol', { class: 'code-join-list' }, ...rows.map((r, k) => {
      const box = k ? h('input', { type: 'checkbox', checked: joins.has(r.n), title: 'Mit der Zeile davor als ein Teil (wandert zusammen)', onchange: () => {
        const set = new Set(st.joins || []);
        if (box.checked) set.add(r.n); else set.delete(r.n);
        st.joins = [...set].sort((a, b) => a - b);
        if (!st.joins.length) delete st.joins;
        changed();
        paintSetup();
      } }) : h('span', { class: 'code-join-none' });
      return h('li', { class: joins.has(r.n) ? 'code-joined' : '' }, box, h('code', { text: r.text }));
    }));
    const { pieces } = parsonsPieces({ ...st, parsons: input.value });
    return h('details', { class: 'code-setup-box', open: true },
      h('summary', {}, `🧩 Zeilen ordnen (${pieces.filter((x) => !x.distractor).length} Teile${st.distractors?.length ? `, ${st.distractors.length} Ablenker` : ''})`),
      h('p', { class: 'lab-hint', text: 'Ohne Tests zählt die Reihenfolge wie im Editor (Teilpunkte nach richtig platzierten Teilen). Mit Tests wird das geordnete Programm getestet – dann zählt auch eine andere richtige Reihenfolge.' }),
      h('label', { class: 'lab-check' }, ind, ' Einrückung gehört zur Aufgabe (Schüler rücken mit ← → bzw. durch Ziehen ein)'),
      h('div', { class: 'code-setup-sub', text: 'Blöcke: angehakte Zeilen bilden mit der Zeile davor ein Teil' }),
      joinList,
      h('div', { class: 'code-setup-sub', text: 'Ablenker (gehören nicht ins Programm)' }),
      dist);
  }

  // ---------- Stand ----------
  function getState() {
    if (teacher) {
      const out2 = clone(st);
      for (const k of ['result', 'out', 'start']) delete out2[k];
      if (isParsons()) { out2.parsons = input.value; if (!out2.distractors?.length) delete out2.distractors; if (!out2.joins?.length) delete out2.joins; delete out2.arranged; } else out2.code = input.value;
      out2.tests = (out2.tests || []).filter((t) => (t.kind === 'expr' ? t.expr?.trim() : t.kind === 'code' ? t.code?.trim() : true));
      out2.rules = (out2.rules || []).filter((r) => r.word?.trim());
      if (!out2.tests.length) delete out2.tests;
      if (!out2.rules.length) delete out2.rules;
      return out2;
    }
    const s = { code: currentCode() };
    if (pupil()) s.arranged = clone(st.arranged || []);
    if (st.result) s.result = st.result;
    if (st.out) s.out = st.out;
    return s;
  }
  function setState(next) {
    const keepCode = input.value;
    st = codeWithIds(clone(next) || {});
    if (!CODE_LANGS.some((l) => l.name === st.lang)) st.lang = 'python';
    setCode((teacher && isParsons() ? st.parsons : st.code) ?? keepCode ?? '');
    marks = null;
    selected = null;
    paintBoard();
    paintHead();
    paintButtons();
    paintSolution();
    paintSetup();
    results.replaceChildren();
    shownResult = false;
  }

  setCode((teacher && isParsons() ? st.parsons : st.code) || '');
  paintBoard();
  if (!teacher && st.out) { out.textContent = st.out; out.hidden = false; }
  paintHead();
  paintButtons();
  paintSolution();
  paintSetup();
  requestAnimationFrame(paint);
  // Gespeicherter Stand ohne passendes Testergebnis (z. B. nach dem Laden): Tests still nachholen.
  if (!teacher && st.tests?.length && currentCode() && st.result?.hash !== fingerprint(currentCode())) scheduleAuto();

  return {
    getState,
    setState,
    answer,
    destroy() { destroyed = true; clearTimeout(autoTimer); clearTimeout(input._t); run?.stop(); },
  };
}

/** Code farbig als <pre> (Musterlösung, Ergebnisse). */
export function codeView(src, lang) {
  return h('pre', { class: 'code-view' }, ...highlightCode(src || '', lang).map((t) => (t.cls ? h('span', { class: `code-${t.cls}` }, t.text) : document.createTextNode(t.text))));
}
