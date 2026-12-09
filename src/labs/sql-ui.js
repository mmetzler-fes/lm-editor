// ==================== SQL-LABOR (Bedienung) ====================
//
// Links der Aufbau der Datenbank (Tabellen, Spalten, Schlüssel – antippen fügt den Namen ein),
// rechts das SQL-Feld (farbig, Strg+Enter = ausführen) und darunter das Ergebnis.
// Die Datenbank läuft im Browser (sql.js, src/vendor/sqljs); jeder Schüler hat seine eigene Kopie.
// Lehrkraft (Vorgabe): Datenbank wählen oder eigenes MySQL-Skript laden, „Datensätze ändern“ erlauben.
// Kern (Übersetzen, Prüfen, Fehlermeldungen): sql-core.js. Druckbild: lab-core.js (sqlSvg).

import { SQL_DATABASES } from './lab-core.js';
import { h } from './labs.js';
import { openDatabase, runQuery, schemaSummary, highlight, SqlLabError, fmtValue, solutionCheck, checkAnswer, fullResult } from './sql-core.js';

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
const MAX_WRITES = 200;
const MAX_HISTORY = 20;
const SHOWN_ROWS = 50; // im Stand (Druck, Stift-Editor) gemerkte Zeilen

let sqlJs = null;
/** sql.js einmal laden (Skript-Tag, WebAssembly neben der Datei). */
export function loadSqlJs() {
  if (sqlJs) return sqlJs;
  const dir = new URL('../vendor/sqljs/', import.meta.url);
  sqlJs = new Promise((resolve, reject) => {
    const ready = () => window.initSqlJs({ locateFile: (f) => new URL(f, dir).href }).then(resolve, reject);
    if (window.initSqlJs) { ready(); return; }
    const tag = document.createElement('script');
    tag.src = new URL('sql-wasm.js', dir).href;
    tag.onload = ready;
    tag.onerror = () => reject(new Error('SQL-Datenbank (sql.js) ließ sich nicht laden.'));
    document.head.append(tag);
  }).catch((e) => { sqlJs = null; throw e; });
  return sqlJs;
}

const scripts = new Map();
/** Skript der Datenbank: eigenes aus der Vorgabe oder eines der mitgelieferten. */
async function scriptOf(st) {
  if (typeof st.script === 'string' && st.script.trim()) return st.script;
  const name = SQL_DATABASES.some((d) => d.name === st.db) ? st.db : 'fahrschule_5';
  if (!scripts.has(name)) {
    scripts.set(name, fetch(new URL(`./sql-db/${name}.sql`, import.meta.url)).then((r) => {
      if (!r.ok) throw new Error(`Datenbank ${name} nicht gefunden (${r.status}).`);
      return r.text();
    }).catch((e) => { scripts.delete(name); throw e; }));
  }
  return scripts.get(name);
}

export function mount(el, { state, mode, onChange, say = () => {}, exam = false }) {
  const teacher = mode === 'teacher';
  let SQLmod = null; // sql.js, sobald geladen
  let scriptText = ''; // Skript der Datenbank (für Prüfen auf frischer Datenbank)
  let st = clone(state) || {};
  let db = null;
  let tables = [];
  let opening = null;
  let shown = null; // angezeigtes Ergebnis (vollständig, nicht nur die gemerkten Zeilen)
  let destroyed = false;

  const dbName = () => st.dbLabel || SQL_DATABASES.find((d) => d.name === st.db)?.label || (st.script ? 'eigene Datenbank' : 'Fahrschule (5 Tabellen)');
  const changed = () => onChange(getState());

  // ---------- Aufbau ----------
  const head = h('div', { class: 'lab-row sql-head' });
  const schemaBox = h('div', { class: 'sql-schema', 'aria-label': 'Aufbau der Datenbank' });
  const pre = h('pre', { class: 'sql-hl', 'aria-hidden': 'true' });
  const input = h('textarea', {
    class: 'sql-input', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', rows: 5,
    placeholder: 'SELECT …\nFROM …\nWHERE …;', 'aria-label': 'SQL-Befehl',
  });
  const editor = h('div', { class: 'sql-editor' }, pre, input);
  const runBtn = h('button', { type: 'button', class: 'lab-btn lab-btn-primary', title: 'Befehl ausführen (Strg + Enter)', onclick: () => run() }, '▶ Ausführen');
  const history = h('select', { class: 'sql-history', title: 'Frühere Befehle', onchange: () => {
    if (history.value === '') return;
    setQuery(st.history?.[Number(history.value)] || '');
    history.value = '';
    input.focus();
  } });
  const resetBtn = h('button', { type: 'button', class: 'lab-btn', title: 'Eingefügte, geänderte und gelöschte Datensätze verwerfen', onclick: () => resetDb() }, '↺ Datenbank zurücksetzen');
  const result = h('div', { class: 'sql-result', role: 'region', 'aria-label': 'Ergebnis', 'aria-live': 'polite' });
  const setup = h('div', { class: 'sql-setup' });
  // Prüfen (Übung): nur mit Musterlösung der Lehrkraft, nie in der Klassenarbeit.
  const checkBtn = h('button', { type: 'button', class: 'lab-btn sql-check-btn', title: 'Mit der Musterlösung vergleichen – die Lösung selbst bleibt verborgen', onclick: () => doCheck() }, '✓ Prüfen');
  const checkOut = h('div', { class: 'sql-check-out', 'aria-live': 'polite' });
  // Musterlösung: Lehrkraft legt sie fest; Schüler sehen sie nur, wenn Lösungen freigegeben sind (💡).
  const solBox = h('div', { class: 'sql-solution' });
  el.append(
    head,
    setup,
    h('div', { class: 'sql-main' },
      schemaBox,
      h('div', { class: 'sql-work' },
        editor,
        h('div', { class: 'lab-row' }, runBtn, checkBtn, history, resetBtn, h('span', { class: 'lab-hint', text: 'Strg + Enter führt aus' })),
        checkOut,
        result,
        solBox)));

  // ---------- Eingabe ----------
  function paintHl() {
    pre.replaceChildren(...highlight(input.value).map((t) => (t.cls ? h('span', { class: `sql-${t.cls}` }, t.text) : document.createTextNode(t.text))), document.createTextNode('\n'));
    pre.scrollTop = input.scrollTop;
    pre.scrollLeft = input.scrollLeft;
    // Feld wächst mit (bis 16 Zeilen), dann Bildlauf.
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight + 2, 16 * 22)}px`;
  }
  function setQuery(q) { input.value = q; paintHl(); }
  function insert(text) {
    const a = input.selectionStart ?? input.value.length;
    const b = input.selectionEnd ?? a;
    const before = input.value.slice(0, a);
    const sep = before && !/[\s(,.]$/.test(before) ? ' ' : '';
    input.setRangeText(sep + text, a, b, 'end');
    paintHl();
    input.focus();
    st.query = input.value;
    changed();
  }
  input.addEventListener('input', () => { paintHl(); st.query = input.value; if (checkOut.firstChild) checkOut.replaceChildren(); clearTimeout(input._t); input._t = setTimeout(changed, 500); });
  input.addEventListener('scroll', () => { pre.scrollTop = input.scrollTop; pre.scrollLeft = input.scrollLeft; });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // Kürzel des Editors/Stift-Editors nicht auslösen
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); return; }
    if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); input.setRangeText('  ', input.selectionStart, input.selectionEnd, 'end'); paintHl(); }
  });
  ['pointerdown', 'touchstart', 'mousedown'].forEach((ev) => input.addEventListener(ev, (e) => e.stopPropagation(), { passive: true }));

  // ---------- Kopf: Datenbank, Rechte ----------
  function paintHead() {
    head.replaceChildren();
    if (teacher) {
      const sel = h('select', { class: 'sql-db', title: 'Datenbank für dieses Labor', onchange: () => {
        if (sel.value === '__own') { showSetup(); return; }
        st.db = sel.value;
        delete st.script;
        delete st.dbLabel;
        setup.replaceChildren();
        void reopen(true);
      } },
      ...SQL_DATABASES.map((d) => h('option', { value: d.name, selected: !st.script && st.db === d.name }, d.label)),
      h('option', { value: '__own', selected: !!st.script }, st.script ? `Eigene: ${st.dbLabel || 'Skript'}` : 'Eigenes MySQL-Skript…'));
      const write = h('input', { type: 'checkbox', checked: !!st.allowWrite, onchange: () => { st.allowWrite = write.checked; paintHead(); changed(); } });
      head.append(
        h('label', { class: 'lab-label' }, 'Datenbank ', sel),
        st.script ? h('button', { type: 'button', class: 'lab-btn', onclick: () => showSetup() }, '✎ Skript') : '',
        h('label', { class: 'lab-check', title: 'Schüler dürfen INSERT, UPDATE und DELETE ausführen (nur in ihrer eigenen Kopie). Tabellen anlegen oder löschen geht nie.' }, write, ' Datensätze ändern erlauben (INSERT, UPDATE, DELETE)'));
    } else {
      head.append(
        h('span', { class: 'sql-dbname', text: `Datenbank: ${dbName()}` }),
        h('span', { class: 'lab-hint', text: st.allowWrite ? 'SELECT, INSERT, UPDATE, DELETE' : 'Abfragen mit SELECT' }));
    }
    resetBtn.hidden = !st.allowWrite && !(st.writes || []).length;
    checkBtn.hidden = teacher || exam || !st.check;
  }

  // ---------- Prüfen und Musterlösung ----------
  function doCheck() {
    if (!SQLmod || !st.check) return;
    st.query = input.value;
    const r = checkAnswer(SQLmod, scriptText, st.check, { query: input.value, writes: st.writes || [], allowWrite: !!st.allowWrite });
    checkOut.replaceChildren(r.ok
      ? h('div', { class: 'sql-ok', text: st.check.table ? '✓ Richtig – die Tabelle sieht aus wie in der Musterlösung.' : '✓ Richtig – das Ergebnis stimmt mit der Musterlösung überein.' })
      : h('div', { class: 'sql-wrong' }, h('strong', { text: '✗ Noch nicht richtig. ' }), r.reason, r.hint ? h('div', { class: 'sql-hint', text: r.hint }) : ''));
    st.checked = r.ok;
    changed();
  }

  /** Antwort für Durchlauf und Klassenarbeit (views/quiz.js): Befehl, Ergebnis und Punkte (0 oder 1). */
  function answer(blockId) {
    if (!st.check || !SQLmod) return null;
    const query = input.value;
    const r = checkAnswer(SQLmod, scriptText, st.check, { query, writes: st.writes || [], allowWrite: !!st.allowWrite });
    const shownRes = st.result && st.result.columns ? `${st.result.total} ${st.result.total === 1 ? 'Zeile' : 'Zeilen'}: ${st.result.columns.join(' | ')}` : st.result?.error ? `Fehler: ${st.result.error}` : '';
    return {
      moduleId: `lab:${blockId}`, moduleTitle: 'SQL-Labor', moduleType: 'sqlLab',
      isCorrect: !!r.ok, points: r.ok ? 1 : 0,
      userAnswer: st.check.table ? (st.writes || []).join(';\n') || '(keine Änderung)' : query.trim() || '(leer)',
      correctAnswer: '', score: r.ok ? 'Ergebnis stimmt' : r.reason,
      sql: { query, writes: st.writes || [], result: st.result || null, summary: shownRes },
    };
  }

  function paintSolution() {
    solBox.replaceChildren();
    if (teacher) {
      const area = h('textarea', { class: 'sql-script sql-solution-input', rows: 3, spellcheck: false, placeholder: 'Musterlösung, z. B. SELECT … FROM … WHERE …;' });
      area.value = st.solution || '';
      area.addEventListener('keydown', (e) => e.stopPropagation());
      const out = h('div', { class: 'lab-hint' });
      const info = () => {
        out.className = 'lab-hint';
        out.textContent = !st.solution ? 'Ohne Musterlösung gibt es kein ✓ Prüfen und keine Punkte in der Klassenarbeit.'
          : st.check ? `Prüfung: ${st.check.table ? `Tabelle ${st.check.table} nach der Änderung` : `${st.check.cols} ${st.check.cols === 1 ? 'Spalte' : 'Spalten'}, ${st.check.rows} ${st.check.rows === 1 ? 'Zeile' : 'Zeilen'}${st.check.ordered ? ', Reihenfolge zählt (ORDER BY)' : ''}`}. Schüler sehen nur ✓/✗ – die Lösung selbst erst mit 💡.`
          : '⚠️ Die Musterlösung lässt sich nicht ausführen.';
      };
      const take = () => {
        const text = area.value.trim();
        if (!text) { delete st.solution; delete st.check; info(); changed(); paintHead(); return; }
        try {
          if (!SQLmod) throw new SqlLabError('Datenbank wird noch geladen …');
          st.check = solutionCheck(SQLmod, scriptText, text);
          st.solution = text;
          info();
          const res = st.check.table ? fullResult(db, `SELECT * FROM \`${st.check.table}\``, tables) : null;
          if (!st.check.table) paintResult(runQuery(db, text, { tables }));
          else if (res) paintResult({ ...res, title: `So sieht ${st.check.table} nach der Musterlösung aus (frische Datenbank).` });
        } catch (e) {
          out.className = 'lab-msg';
          out.textContent = `⚠️ ${e.message}${e.hint ? ` – ${e.hint}` : ''}`;
          return;
        }
        paintHead();
        changed();
      };
      info();
      solBox.append(h('details', { class: 'sql-solution-teacher', open: !!st.solution },
        h('summary', {}, '💡 Musterlösung (für ✓ Prüfen, Punkte und Lösungsblatt)'),
        area,
        h('div', { class: 'lab-row' }, h('button', { type: 'button', class: 'lab-btn', onclick: take }, '▶ Testen und übernehmen'), out)));
      return;
    }
    if (!st.solution || exam) return;
    const panel = h('div', { class: 'sql-solution-panel', hidden: true });
    solBox.append(
      h('button', { type: 'button', class: 'lab-btn', onclick: () => {
        panel.hidden = !panel.hidden;
        if (panel.hidden || panel.childElementCount) return;
        const lines = [h('pre', { class: 'sql-solution-code' }, ...highlight(st.solution).map((t) => (t.cls ? h('span', { class: `sql-${t.cls}` }, t.text) : document.createTextNode(t.text))))];
        if (SQLmod) {
          try {
            const { db: fresh, tables: tt } = openDatabase(SQLmod, scriptText);
            try {
              const r = st.check?.table ? (runQuery(fresh, st.solution, { tables: tt, allowWrite: true }), runQuery(fresh, `SELECT * FROM \`${st.check.table}\``, { tables: tt })) : runQuery(fresh, st.solution, { tables: tt });
              lines.push(resultTable(r));
            } finally { fresh.close(); }
          } catch (_) { /* nur der Befehl */ }
        }
        panel.replaceChildren(...lines);
      } }, '💡 Musterlösung'),
      panel);
  }

  function showSetup() {
    const area = h('textarea', { class: 'sql-script', rows: 10, spellcheck: false, placeholder: 'CREATE TABLE …;\nINSERT INTO … VALUES …;' });
    area.value = st.script || '';
    area.addEventListener('keydown', (e) => e.stopPropagation());
    const name = h('input', { type: 'text', class: 'sql-script-name', value: st.dbLabel || '', placeholder: 'Name, z. B. Bibliothek' });
    name.addEventListener('keydown', (e) => e.stopPropagation());
    const file = h('input', { type: 'file', accept: '.sql,text/plain,application/sql', hidden: true, onchange: async () => {
      const f = file.files?.[0];
      if (!f) return;
      area.value = await f.text();
      if (!name.value) name.value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    } });
    const msg = h('p', { class: 'lab-hint' }, 'MySQL-Skript mit CREATE TABLE und INSERT INTO, z. B. ein Export aus phpMyAdmin oder MySQL Workbench. Es bleibt in diesem Dokument.');
    setup.replaceChildren(h('div', { class: 'sql-setup-box' },
      h('div', { class: 'lab-row' }, h('strong', { text: 'Eigene Datenbank' }), name,
        h('button', { type: 'button', class: 'lab-btn', onclick: () => file.click() }, '📂 .sql-Datei…'), file),
      area, msg,
      h('div', { class: 'lab-row' },
        h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: async () => {
          const prev = { script: st.script, dbLabel: st.dbLabel };
          st.script = area.value;
          st.dbLabel = name.value.trim() || 'eigene Datenbank';
          const ok = await reopen(true, msg);
          if (ok) setup.replaceChildren();
          else Object.assign(st, prev);
        } }, 'Übernehmen'),
        h('button', { type: 'button', class: 'lab-btn', onclick: () => { setup.replaceChildren(); paintHead(); } }, 'Abbrechen'))));
    area.focus();
  }

  // ---------- Datenbank ----------
  /** Öffnen (nach Wechsel neu); Schülerstand: eigene Änderungen wieder einspielen. */
  async function reopen(save = false, errEl = null) {
    const token = {};
    opening = token;
    schemaBox.replaceChildren(h('p', { class: 'lab-hint', text: 'Datenbank wird geladen …' }));
    try {
      const [SQL, script] = await Promise.all([loadSqlJs(), scriptOf(st)]);
      if (opening !== token || destroyed) return false;
      const opened = openDatabase(SQL, script);
      SQLmod = SQL;
      scriptText = script;
      db?.close();
      db = opened.db;
      tables = opened.tables;
      for (const w of st.writes || []) { try { runQuery(db, w, { tables, allowWrite: true }); } catch (_) { /* passt nicht mehr */ } }
      if (opened.warnings.length && teacher) say(`⚠️ ${opened.warnings.length} Teil(e) des Skripts übersprungen: ${opened.warnings[0]}`);
      if (teacher) {
        st.schema = schemaSummary(tables).map((t) => ({ ...t, rows: undefined }));
        if (!st.script) delete st.dbLabel;
      }
      paintSchema();
      paintHead();
      // Musterlösung ohne Fingerabdruck (z. B. über die KI-Schnittstelle angelegt): jetzt nachtragen.
      if (teacher && st.solution && (save || !st.check)) {
        try { st.check = solutionCheck(SQLmod, scriptText, st.solution); } catch (_) { delete st.check; }
        if (!save) changed();
      }
      paintSolution();
      if (save) changed();
      return true;
    } catch (e) {
      const text = e instanceof SqlLabError ? e.message : `Datenbank: ${e?.message || e}`;
      if (errEl) { errEl.textContent = `⚠️ ${text}`; errEl.className = 'lab-msg'; }
      schemaBox.replaceChildren(h('p', { class: 'lab-msg', text: `⚠️ ${text}` }));
      return false;
    }
  }

  function paintSchema() {
    const sum = schemaSummary(tables);
    schemaBox.replaceChildren(
      h('div', { class: 'sql-schema-title', text: `Tabellen (${sum.length})` }),
      ...sum.map((t) => h('details', { class: 'sql-table', open: sum.length <= 3 },
        h('summary', {},
          h('button', { type: 'button', class: 'sql-tname', title: 'Namen einfügen', onclick: (e) => { e.preventDefault(); insert(t.name); } }, t.name),
          h('span', { class: 'sql-rows', text: `${t.rows ?? 0}` , title: 'Datensätze' }),
          h('button', { type: 'button', class: 'lab-mini sql-peek', title: `Inhalt von ${t.name} ansehen`, 'aria-label': `Inhalt von ${t.name} ansehen`, onclick: (e) => { e.preventDefault(); peek(t.name); } }, '👁')),
        h('ul', {}, ...t.columns.map((c) => h('li', {},
          h('button', { type: 'button', class: `sql-col${c.pk ? ' sql-pk' : ''}`, title: `${c.type}${c.pk ? ' · Primärschlüssel' : ''}${c.fk ? ` · Fremdschlüssel → ${c.fk}` : ''} – antippen fügt den Namen ein`, onclick: () => insert(c.name) },
            c.fk ? '↑' : '', c.name),
          h('span', { class: 'sql-type', text: c.type })))))),
      h('p', { class: 'lab-hint sql-legend' }, h('span', { class: 'sql-pk', text: 'unterstrichen' }), ' = Primärschlüssel, ↑ = Fremdschlüssel'));
  }

  function peek(name) {
    if (!db) return;
    try {
      const r = runQuery(db, `SELECT * FROM \`${name}\``, { tables });
      paintResult({ ...r, title: `Inhalt der Tabelle ${name}` });
    } catch (e) { paintResult({ error: e.message, hint: e.hint }); }
  }

  async function resetDb() {
    if ((st.writes || []).length && !confirm('Alle eingefügten, geänderten und gelöschten Datensätze verwerfen?')) return;
    st.writes = [];
    await reopen();
    paintResult(null);
    st.result = null;
    say('↺ Datenbank wie am Anfang');
    changed();
  }

  // ---------- Ausführen ----------
  function run() {
    if (!db) { say('Datenbank wird noch geladen …'); return; }
    const q = input.value.trim();
    st.query = input.value;
    if (!q) { paintResult({ error: 'Noch kein Befehl.', hint: 'Schreibe z. B. SELECT * FROM tabelle;' }); return; }
    remember(q);
    let r;
    try {
      r = runQuery(db, q, { tables, allowWrite: !!st.allowWrite });
    } catch (e) {
      const err = e instanceof SqlLabError ? e : new SqlLabError(String(e?.message || e));
      st.result = { error: err.message, hint: err.hint || '' };
      paintResult(st.result);
      changed();
      return;
    }
    if (r.write && !teacher) {
      st.writes = [...(st.writes || []), q].slice(-MAX_WRITES);
      paintSchema();
    } else if (r.write) paintSchema();
    st.result = r.write ? { message: r.message } : { columns: r.columns, rows: r.rows.slice(0, SHOWN_ROWS).map((row) => row.map((v) => (v === null ? null : typeof v === 'number' ? v : fmtValue(v)))), total: r.total };
    paintResult(r);
    paintHead();
    changed();
  }

  function remember(q) {
    const list = (st.history || []).filter((x) => x !== q);
    list.unshift(q);
    st.history = list.slice(0, MAX_HISTORY);
    paintHistory();
  }
  function paintHistory() {
    const list = st.history || [];
    history.replaceChildren(h('option', { value: '' }, `🕘 Verlauf (${list.length})`), ...list.map((q, i) => h('option', { value: String(i) }, q.replace(/\s+/g, ' ').slice(0, 70))));
    history.disabled = !list.length;
  }

  function paintResult(r) {
    shown = r;
    if (!r) { result.replaceChildren(); return; }
    if (r.error) {
      result.replaceChildren(h('div', { class: 'sql-error' }, h('strong', { text: `⚠️ ${r.error}` }), r.hint ? h('div', { class: 'sql-hint', text: r.hint }) : ''));
      return;
    }
    if (r.message) { result.replaceChildren(h('div', { class: 'sql-ok', text: `✓ ${r.message}` })); return; }
    const rows = r.rows || [];
    const table = resultTable(r, true);
    const total = r.total ?? rows.length;
    result.replaceChildren(...[
      r.title ? h('div', { class: 'sql-result-title', text: r.title }) : null,
      rows.length ? h('div', { class: 'sql-table-wrap' }, table) : h('div', { class: 'lab-hint', text: 'Leeres Ergebnis – keine Zeile erfüllt die Bedingung.' }),
      h('div', { class: 'sql-count', text: `${total} ${total === 1 ? 'Zeile' : 'Zeilen'}${total > rows.length ? ` (die ersten ${rows.length} gezeigt)` : ''}` })].filter(Boolean));
  }

  function resultTable(r, bare = false) {
    const rows = r.rows || [];
    const table = h('table', { class: 'lab-table sql-table-out' },
      h('thead', {}, h('tr', {}, ...r.columns.map((c) => h('th', { text: c })))),
      h('tbody', {}, ...rows.map((row) => h('tr', {}, ...row.map((v) => h('td', { class: v === null ? 'sql-null' : typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v)) ? 'sql-num' : '', text: v === null ? 'NULL' : fmtValue(v) }))))));
    if (bare) return table;
    return h('div', { class: 'sql-table-wrap' }, table);
  }

  // ---------- Stand ----------
  function getState() {
    const out = clone(st);
    if (teacher) { delete out.result; delete out.writes; delete out.history; delete out.checked; }
    return out;
  }
  function setState(next) {
    const before = JSON.stringify([st.db, st.script]);
    const writesBefore = JSON.stringify(st.writes || []);
    st = clone(next) || {};
    setQuery(st.query || '');
    paintHistory();
    paintHead();
    paintResult(st.result || null);
    paintSolution();
    if (before !== JSON.stringify([st.db, st.script]) || writesBefore !== JSON.stringify(st.writes || [])) void reopen();
  }

  setQuery(st.query || '');
  paintHistory();
  paintHead();
  paintResult(teacher ? null : st.result || null);
  void reopen();
  requestAnimationFrame(paintHl);

  return {
    getState,
    setState,
    answer,
    destroy() { destroyed = true; db?.close(); db = null; },
    /** Für Prüfung und Klassenarbeit (Stufe 2/3): angezeigtes Ergebnis und Ausführen von außen. */
    shown: () => shown,
  };
}
