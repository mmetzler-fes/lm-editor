// ==================== SQL-LABOR (Kern, ohne DOM) ====================
//
// SQLite (sql.js) im Browser, so eingestellt, dass es sich für den Unterricht wie MySQL/MariaDB anfühlt:
//  - MySQL-Skripte (phpMyAdmin, MariaDB-Dump, MySQL Workbench) werden übernommen (convertScript).
//  - Texte vergleichen ohne Rücksicht auf Groß-/Kleinschreibung (auch Umlaute), 5 / 2 = 2.5,
//    MySQL-Funktionen (FORMAT, CONCAT, YEAR, DATE_FORMAT …), SHOW TABLES, DESCRIBE.
//  - Erlaubt: SELECT; INSERT, UPDATE, DELETE nur mit Schalter; nie CREATE, DROP, ALTER.
//  - && und || gibt es in SQL nicht (nur beim Programmieren) – das Labor sagt das deutlich.
// Fehlermeldungen auf Deutsch mit Hinweisen. Wird auch von den Tests (Node) genutzt.

export class SqlLabError extends Error {
  constructor(message, hint = '') { super(message); this.hint = hint; }
}

// ---------- Zerlegen ----------

/**
 * Tokens: { t: 'ws'|'comment'|'str'|'qid'|'num'|'word'|'op'|'punct', v (Text im Original), s (Wert) }.
 * Strings nach MySQL: '…' und "…" mit \-Escapes und verdoppelten Anführungszeichen; `…` = Name.
 */
export function tokenize(src) {
  const s = String(src ?? '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const start = i;
    if (/\s/.test(c)) { while (i < s.length && /\s/.test(s[i])) i++; out.push({ t: 'ws', v: s.slice(start, i) }); continue; }
    if ((c === '-' && s[i + 1] === '-' && (i + 2 >= s.length || /\s/.test(s[i + 2]))) || c === '#') {
      while (i < s.length && s[i] !== '\n') i++;
      out.push({ t: 'comment', v: s.slice(start, i) });
      continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2);
      i = end < 0 ? s.length : end + 2;
      out.push({ t: 'comment', v: s.slice(start, i) });
      continue;
    }
    if (c === "'" || c === '"') {
      let val = '';
      i++;
      let closed = false;
      while (i < s.length) {
        const d = s[i];
        if (d === '\\' && i + 1 < s.length) {
          const e = s[i + 1];
          val += { n: '\n', t: '\t', r: '\r', 0: '\0', Z: '\x1a' }[e] ?? e;
          i += 2;
          continue;
        }
        if (d === c) {
          if (s[i + 1] === c) { val += c; i += 2; continue; }
          i++; closed = true; break;
        }
        val += d; i++;
      }
      out.push({ t: 'str', v: s.slice(start, i), s: val, q: c, open: !closed });
      continue;
    }
    if (c === '`') {
      const end = s.indexOf('`', i + 1);
      i = end < 0 ? s.length : end + 1;
      out.push({ t: 'qid', v: s.slice(start, i), s: s.slice(start + 1, end < 0 ? s.length : end) });
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(s[i + 1] || ''))) {
      while (i < s.length && /[0-9.eE]/.test(s[i])) {
        if ((s[i] === 'e' || s[i] === 'E') && /[+-]/.test(s[i + 1] || '')) i++;
        i++;
      }
      // 12abc ist in MySQL ein Name
      if (i < s.length && /[A-Za-z_]/.test(s[i])) { while (i < s.length && /[\wÀ-ɏ$]/.test(s[i])) i++; out.push({ t: 'word', v: s.slice(start, i) }); continue; }
      out.push({ t: 'num', v: s.slice(start, i) });
      continue;
    }
    if (/[A-Za-z_À-ɏ$@]/.test(c)) {
      while (i < s.length && /[\wÀ-ɏ$@]/.test(s[i])) i++;
      out.push({ t: 'word', v: s.slice(start, i) });
      continue;
    }
    const two = s.slice(i, i + 3);
    const op = ['<=>'].find((o) => two.startsWith(o)) || ['<=', '>=', '<>', '!=', '&&', '||', ':='].find((o) => s.startsWith(o, i));
    if (op) { i += op.length; out.push({ t: 'op', v: op }); continue; }
    i++;
    out.push({ t: /[(),;.]/.test(c) ? 'punct' : 'op', v: c });
  }
  return out;
}

const up = (tok) => (tok && tok.t === 'word' ? tok.v.toUpperCase() : '');
const solid = (toks) => toks.filter((t) => t.t !== 'ws' && t.t !== 'comment');
const nameOf = (tok) => (tok?.t === 'qid' || tok?.t === 'str' ? tok.s : tok?.v ?? '');
const sqliteStr = (v) => `'${String(v).replace(/'/g, "''")}'`;
const sqliteId = (v) => `"${String(v).replace(/"/g, '""')}"`;

/** Skript in Befehle teilen (Semikolon außerhalb von Texten und Kommentaren). Liefert Token-Listen. */
export function splitStatements(src) {
  const stmts = [];
  let cur = [];
  for (const tok of tokenize(src)) {
    if (tok.t === 'punct' && tok.v === ';') { if (solid(cur).length) stmts.push(cur); cur = []; continue; }
    cur.push(tok);
  }
  if (solid(cur).length) stmts.push(cur);
  return stmts;
}

/** Tokens zurück zu SQLite-Text: Texte in '…', Namen in "…", Kommentare weg. */
function emit(toks) {
  let out = '';
  for (const t of toks) {
    if (t.t === 'comment') { out += ' '; continue; }
    if (t.t === 'str') out += sqliteStr(t.s);
    else if (t.t === 'qid') out += sqliteId(t.s);
    else out += t.v;
  }
  return out.trim();
}

// ---------- MySQL-Skript → SQLite ----------

const TEXT_TYPES = /^(char|varchar|tinytext|text|mediumtext|longtext|enum|set|nchar|nvarchar)$/i;

/** Liste bis zur passenden schließenden Klammer; liefert [Inhalt-Tokens, Index nach der Klammer]. */
function inParens(toks, open) {
  let depth = 0;
  for (let k = open; k < toks.length; k++) {
    if (toks[k].v === '(') depth++;
    else if (toks[k].v === ')') { depth--; if (depth === 0) return [toks.slice(open + 1, k), k + 1]; }
  }
  return [toks.slice(open + 1), toks.length];
}

/** An Kommas der obersten Ebene teilen. */
function splitTop(toks) {
  const parts = [];
  let cur = [];
  let depth = 0;
  for (const t of toks) {
    if (t.v === '(') depth++;
    if (t.v === ')') depth--;
    if (t.v === ',' && depth === 0) { parts.push(cur); cur = []; continue; }
    cur.push(t);
  }
  if (cur.length) parts.push(cur);
  return parts;
}

/** `schema`.`tabelle` → tabelle (Index nach dem Namen). */
function readName(toks, k) {
  let name = nameOf(toks[k]);
  let next = k + 1;
  if (toks[next]?.v === '.' && toks[next + 1]) { name = nameOf(toks[next + 1]); next += 2; }
  return [name, next];
}

const colList = (toks) => splitTop(toks).map((p) => nameOf(solid(p)[0])).filter(Boolean);

/** Spalte aus MySQL-Tokens: { name, type, scale, text, notNull, def, auto, pk, unique, values }. */
function parseColumn(toks) {
  const s = solid(toks);
  const col = { name: nameOf(s[0]), type: '', scale: null, text: false, notNull: false, def: null, auto: false, pk: false, unique: false };
  let k = 1;
  const typeWord = s[k]?.v || '';
  col.base = typeWord.toLowerCase();
  let type = typeWord;
  k++;
  if (s[k]?.v === '(') {
    const [inner, next] = inParens(s, k);
    type += `(${inner.map((t) => t.v).join('')})`;
    if (/^(enum|set)$/i.test(typeWord)) col.values = inner.filter((t) => t.t === 'str').map((t) => t.s);
    const nums = inner.filter((t) => t.t === 'num').map((t) => Number(t.v));
    if (nums.length === 2 && /^(decimal|numeric|double|float|real)$/i.test(typeWord)) col.scale = nums[1];
    k = next;
  }
  col.type = type.toLowerCase();
  col.text = TEXT_TYPES.test(typeWord);
  while (k < s.length) {
    const w = up(s[k]);
    if (w === 'UNSIGNED' || w === 'ZEROFILL' || w === 'SIGNED' || w === 'BINARY') { k++; continue; }
    if (w === 'NOT' && up(s[k + 1]) === 'NULL') { col.notNull = true; k += 2; continue; }
    if (w === 'NULL') { k++; continue; }
    if (w === 'AUTO_INCREMENT' || w === 'AUTOINCREMENT') { col.auto = true; k++; continue; }
    if (w === 'PRIMARY' && up(s[k + 1]) === 'KEY') { col.pk = true; k += 2; continue; }
    if (w === 'UNIQUE') { col.unique = true; k += up(s[k + 1]) === 'KEY' ? 2 : 1; continue; }
    if (w === 'KEY') { col.pk = true; k++; continue; }
    if ((w === 'CHARACTER' && up(s[k + 1]) === 'SET') || w === 'CHARSET') { k += w === 'CHARSET' ? 2 : 3; continue; }
    if (w === 'COLLATE' || w === 'COMMENT') { k += 2; continue; }
    if (w === 'ON' && up(s[k + 1]) === 'UPDATE') { k += 3; if (s[k]?.v === '(') k = inParens(s, k)[1]; continue; }
    if (w === 'DEFAULT') {
      const v = s[k + 1];
      k += 2;
      if (!v) break;
      if (v.v === '(') { const [inner, next] = inParens(s, k - 1); col.def = `(${emit(inner)})`; k = next; continue; }
      if (/^(CURRENT_TIMESTAMP|NOW|LOCALTIMESTAMP)$/i.test(v.v)) { col.def = 'CURRENT_TIMESTAMP'; if (s[k]?.v === '(') k = inParens(s, k)[1]; continue; }
      if (v.v === '-' && s[k]?.t === 'num') { col.def = `-${s[k].v}`; k++; continue; }
      col.def = v.t === 'str' ? sqliteStr(v.s) : v.t === 'num' ? v.v : up(v) === 'NULL' ? 'NULL' : sqliteStr(nameOf(v));
      continue;
    }
    if (w === 'REFERENCES') { // Fremdschlüssel direkt an der Spalte
      const [table, next] = readName(s, k + 1);
      let refCol = '';
      k = next;
      if (s[k]?.v === '(') { const [inner, after] = inParens(s, k); refCol = colList(inner)[0] || ''; k = after; }
      col.ref = { table, column: refCol };
      while (k < s.length && /^(ON|DELETE|UPDATE|CASCADE|RESTRICT|SET|NULL|NO|ACTION|DEFAULT)$/.test(up(s[k]))) k++;
      continue;
    }
    if (w === 'CHECK' || w === 'GENERATED' || w === 'AS') break;
    k++;
  }
  return col;
}

function tableOf(tables, name) {
  const key = String(name).toLowerCase();
  return tables.find((t) => t.name.toLowerCase() === key);
}

/** Tabelleneintrag (Spalten, Schlüssel) aus CREATE TABLE. */
function parseCreateTable(s) {
  let k = 2; // CREATE TABLE
  if (up(s[1]) === 'TEMPORARY') k = 3;
  if (up(s[k]) === 'IF') k += 3; // IF NOT EXISTS
  const [name, next] = readName(s, k);
  const table = { name, columns: [], pk: [], fks: [], uniques: [] };
  if (s[next]?.v !== '(') {
    if (up(s[next]) === 'LIKE' || up(s[next]) === 'AS' || up(s[next]) === 'SELECT') throw new SqlLabError(`CREATE TABLE ${name} … ${s[next].v} wird nicht übernommen.`);
    return table;
  }
  const [body] = inParens(s, next);
  for (const part of splitTop(body)) {
    const p = solid(part);
    if (!p.length) continue;
    const w = up(p[0]);
    let j = 0;
    if (w === 'CONSTRAINT') j = p[1] && up(p[1]) !== 'PRIMARY' && up(p[1]) !== 'FOREIGN' && up(p[1]) !== 'UNIQUE' && up(p[1]) !== 'CHECK' ? 2 : 1;
    const w2 = up(p[j]);
    if (w2 === 'PRIMARY') { const open = p.findIndex((t) => t.v === '('); table.pk = colList(inParens(p, open)[0]); continue; }
    if (w2 === 'FOREIGN') {
      const open = p.findIndex((t) => t.v === '(');
      const [cols, after] = inParens(p, open);
      const r = p.findIndex((t, x) => x >= after && up(t) === 'REFERENCES');
      const [refTable, n2] = readName(p, r + 1);
      const refCols = p[n2]?.v === '(' ? colList(inParens(p, n2)[0]) : [];
      table.fks.push({ columns: colList(cols), table: refTable, refColumns: refCols });
      continue;
    }
    if (w2 === 'UNIQUE') { const open = p.findIndex((t) => t.v === '('); if (open > 0) table.uniques.push(colList(inParens(p, open)[0])); continue; }
    if (w2 === 'KEY' || w2 === 'INDEX' || w2 === 'FULLTEXT' || w2 === 'SPATIAL' || w2 === 'CHECK') continue;
    const col = parseColumn(part);
    if (col.name) table.columns.push(col);
  }
  for (const c of table.columns) {
    if (c.pk && !table.pk.length) table.pk = [c.name];
    if (c.ref) table.fks.push({ columns: [c.name], table: c.ref.table, refColumns: c.ref.column ? [c.ref.column] : [] });
  }
  return table;
}

/** ALTER TABLE (phpMyAdmin legt Schlüssel und AUTO_INCREMENT so nachträglich an). */
function applyAlter(tables, s, warn) {
  const [name, next] = readName(s, 2);
  const table = tableOf(tables, name);
  if (!table) { warn(`ALTER TABLE ${name}: Tabelle unbekannt – übersprungen.`); return; }
  for (const part of splitTop(s.slice(next))) {
    const p = solid(part);
    const w = up(p[0]);
    if (w === 'ADD') {
      let j = 1;
      if (up(p[j]) === 'CONSTRAINT') j += up(p[j + 1]) === 'PRIMARY' || up(p[j + 1]) === 'FOREIGN' || up(p[j + 1]) === 'UNIQUE' ? 1 : 2;
      const kind = up(p[j]);
      if (kind === 'PRIMARY') { const open = p.findIndex((t) => t.v === '('); table.pk = colList(inParens(p, open)[0]); }
      else if (kind === 'FOREIGN') {
        const open = p.findIndex((t) => t.v === '(');
        const [cols, after] = inParens(p, open);
        const r = p.findIndex((t, x) => x >= after && up(t) === 'REFERENCES');
        const [refTable, n2] = readName(p, r + 1);
        table.fks.push({ columns: colList(cols), table: refTable, refColumns: p[n2]?.v === '(' ? colList(inParens(p, n2)[0]) : [] });
      } else if (kind === 'UNIQUE') { const open = p.findIndex((t) => t.v === '('); if (open > 0) table.uniques.push(colList(inParens(p, open)[0])); }
      else if (kind === 'COLUMN' || (kind && kind !== 'KEY' && kind !== 'INDEX' && kind !== 'FULLTEXT')) {
        const col = parseColumn(p.slice(kind === 'COLUMN' ? j + 1 : j));
        if (col.name && !table.columns.some((c) => c.name.toLowerCase() === col.name.toLowerCase())) table.columns.push(col);
      }
    } else if (w === 'MODIFY' || w === 'CHANGE') {
      const rest = p.slice(up(p[1]) === 'COLUMN' ? 2 : 1);
      const col = parseColumn(w === 'CHANGE' ? rest.slice(1) : rest);
      const oldName = nameOf(rest[0]);
      const idx = table.columns.findIndex((c) => c.name.toLowerCase() === oldName.toLowerCase());
      if (idx >= 0) table.columns[idx] = { ...table.columns[idx], ...col, pk: table.columns[idx].pk || col.pk };
    }
  }
}

function columnSql(col, inlinePk) {
  if (inlinePk) return `${sqliteId(col.name)} INTEGER PRIMARY KEY${col.auto ? ' AUTOINCREMENT' : ''}`;
  const type = (col.base === 'enum' || col.base === 'set') ? 'TEXT' : col.type.replace(/[^a-z0-9(),]/g, '') || 'TEXT';
  let out = `${sqliteId(col.name)} ${type}`;
  if (col.notNull) out += ' NOT NULL';
  if (col.def !== null && col.def !== undefined) out += ` DEFAULT ${col.def}`;
  if (col.unique) out += ' UNIQUE';
  if (col.text) out += ' COLLATE NOCASE';
  return out;
}

function createSql(t) {
  const single = t.pk.length === 1 ? t.columns.find((c) => c.name.toLowerCase() === t.pk[0].toLowerCase()) : null;
  const inline = single && /int/.test(single.base) ? single : null;
  const parts = t.columns.map((c) => columnSql(c, c === inline));
  if (t.pk.length && !inline) parts.push(`PRIMARY KEY (${t.pk.map(sqliteId).join(', ')})`);
  for (const u of t.uniques) parts.push(`UNIQUE (${u.map(sqliteId).join(', ')})`);
  for (const f of t.fks) parts.push(`FOREIGN KEY (${f.columns.map(sqliteId).join(', ')}) REFERENCES ${sqliteId(f.table)}${f.refColumns.length ? ` (${f.refColumns.map(sqliteId).join(', ')})` : ''}`);
  return `CREATE TABLE ${sqliteId(t.name)} (${parts.join(', ')})`;
}

const SKIP = new Set(['SET', 'USE', 'LOCK', 'UNLOCK', 'START', 'COMMIT', 'BEGIN', 'ROLLBACK', 'DELIMITER', 'FLUSH', 'GRANT', 'ANALYZE', 'OPTIMIZE']);

/**
 * MySQL-Skript (CREATE TABLE + INSERT, auch Dumps) → { tables, inserts: [SQLite], warnings }.
 * Tabellen: [{ name, columns: [{ name, type, scale, text, auto }], pk: [..], fks: [{ columns, table, refColumns }] }].
 */
export function convertScript(script) {
  const tables = [];
  const inserts = [];
  const warnings = [];
  const warn = (m) => { if (warnings.length < 20) warnings.push(m); };
  for (const toks of splitStatements(script)) {
    const s = solid(toks).filter((t) => !(t.t === 'comment'));
    const w0 = up(s[0]);
    const w1 = up(s[1]);
    if (!w0 || SKIP.has(w0)) continue;
    if (w0 === 'CREATE' && (w1 === 'DATABASE' || w1 === 'SCHEMA')) continue;
    if (w0 === 'DROP') continue;
    if (w0 === 'CREATE' && (w1 === 'TABLE' || (w1 === 'TEMPORARY' && up(s[2]) === 'TABLE'))) {
      const t = parseCreateTable(s);
      const old = tableOf(tables, t.name);
      if (old) tables.splice(tables.indexOf(old), 1);
      tables.push(t);
      continue;
    }
    if (w0 === 'ALTER' && w1 === 'TABLE') { applyAlter(tables, s, warn); continue; }
    if (w0 === 'CREATE' && (w1 === 'INDEX' || w1 === 'UNIQUE' || w1 === 'FULLTEXT')) continue;
    if (w0 === 'INSERT' || w0 === 'REPLACE') {
      // INSERT [IGNORE] [INTO] `schema`.`t` … → SQLite
      const body = toks.filter((t) => t.t !== 'comment');
      const firstWord = body.findIndex((t) => t.t === 'word');
      let k = firstWord + 1;
      let ignore = false;
      while (body[k] && (body[k].t === 'ws' || /^(IGNORE|INTO|LOW_PRIORITY|DELAYED|HIGH_PRIORITY)$/i.test(body[k].v))) { if (/^IGNORE$/i.test(body[k].v)) ignore = true; k++; }
      const [name, next] = readName(body, k);
      const head = w0 === 'REPLACE' ? 'INSERT OR REPLACE INTO' : ignore ? 'INSERT OR IGNORE INTO' : 'INSERT INTO';
      inserts.push(`${head} ${sqliteId(name)} ${emit(body.slice(next))}`);
      continue;
    }
    warn(`„${emit(s).slice(0, 60)}…“ wird nicht übernommen.`);
  }
  if (!tables.length) throw new SqlLabError('Im Skript steht keine Tabelle (CREATE TABLE).');
  return { tables, inserts, warnings };
}

// ---------- Funktionen wie in MySQL ----------

const lowerDe = (v) => String(v).toLocaleLowerCase('de-DE');
const likeCache = new Map();
function likeRegex(pattern, escape = '\\') {
  const key = `${pattern}\u0000${escape}`;
  let re = likeCache.get(key);
  if (re) return re;
  let src = '';
  const p = String(pattern);
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === escape && i + 1 < p.length) { src += p[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
    src += c === '%' ? '[\\s\\S]*' : c === '_' ? '[\\s\\S]' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  re = new RegExp(`^${src}$`, 'iu');
  if (likeCache.size > 500) likeCache.clear();
  likeCache.set(key, re);
  return re;
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
function parseDate(v) {
  if (v === null || v === undefined) return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(String(v));
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
}
const dayMs = (d) => Date.UTC(d.y, d.mo - 1, d.d);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const TAGE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

/** MySQL FORMAT(x, d[, 'de_DE']): Tausenderpunkte; ohne Gebietsschema 1,234.50 wie MySQL. */
export function mysqlFormat(x, d = 0, locale = 'en_US') {
  if (x === null || x === undefined || x === '') return null;
  const n = Number(x);
  if (!Number.isFinite(n)) return null;
  const digits = Math.max(0, Math.min(30, Math.trunc(Number(d) || 0)));
  const fixed = Math.abs(n).toFixed(digits);
  const [int, frac] = fixed.split('.');
  const de = /^de/i.test(String(locale || ''));
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, de ? '.' : ',');
  return `${n < 0 && Number(fixed) !== 0 ? '-' : ''}${grouped}${frac ? (de ? ',' : '.') + frac : ''}`;
}

function dateFormat(v, fmt, de = false) {
  const d = parseDate(v);
  if (!d || fmt === null || fmt === undefined) return null;
  const wd = new Date(dayMs(d)).getUTCDay();
  return String(fmt).replace(/%([a-zA-Z%])/g, (_, c) => ({
    Y: d.y, y: pad(d.y % 100), m: pad(d.mo), c: d.mo, d: pad(d.d), e: d.d, H: pad(d.h), k: d.h, i: pad(d.mi), s: pad(d.s), S: pad(d.s),
    M: (de ? MONATE : MONTHS)[d.mo - 1], b: (de ? MONATE : MONTHS)[d.mo - 1].slice(0, 3), W: (de ? TAGE : DAYS)[wd], a: (de ? TAGE : DAYS)[wd].slice(0, 3),
    j: pad(Math.round((dayMs(d) - Date.UTC(d.y, 0, 1)) / 864e5) + 1, 3), w: wd, '%': '%',
  })[c] ?? c);
}

const today = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; };
const nowText = () => { const n = new Date(); return `${today()} ${pad(n.getHours())}:${pad(n.getMinutes())}:${pad(n.getSeconds())}`; };

/** MySQL-Funktionen anmelden (sql.js: db.create_function). */
export function installFunctions(db) {
  const fn = (name, f) => db.create_function(name, f);
  // LIKE ohne Groß-/Kleinschreibung, auch ä/Ä (SQLite kann das nur für A–Z).
  fn('like', (pattern, value, escape) => (pattern === null || value === null ? null : likeRegex(pattern, escape ?? '\\').test(String(value)) ? 1 : 0));
  fn('regexp', (pattern, value) => { if (pattern === null || value === null) return null; try { return new RegExp(String(pattern), 'iu').test(String(value)) ? 1 : 0; } catch (_) { return null; } });
  fn('lower', (v) => (v === null ? null : lowerDe(v)));
  fn('lcase', (v) => (v === null ? null : lowerDe(v)));
  fn('upper', (v) => (v === null ? null : String(v).toLocaleUpperCase('de-DE')));
  fn('ucase', (v) => (v === null ? null : String(v).toLocaleUpperCase('de-DE')));
  fn('format', mysqlFormat);
  fn('concat', (...a) => (a.some((x) => x === null) ? null : a.map((x) => fmtValue(x)).join('')));
  fn('concat_ws', (sep, ...a) => (sep === null ? null : a.filter((x) => x !== null).map((x) => fmtValue(x)).join(sep)));
  fn('left', (s, n) => (s === null || n === null ? null : [...String(s)].slice(0, Math.max(0, n)).join('')));
  fn('right', (s, n) => (s === null || n === null ? null : n <= 0 ? '' : [...String(s)].slice(-n).join('')));
  fn('locate', (sub, s, pos = 1) => (sub === null || s === null ? null : String(s).toLowerCase().indexOf(String(sub).toLowerCase(), Math.max(0, pos - 1)) + 1));
  fn('char_length', (s) => (s === null ? null : [...String(s)].length));
  fn('if', (c, a, b) => (c ? a : b));
  fn('truncate', (x, d) => (x === null ? null : Math.trunc(x * 10 ** d) / 10 ** d));
  fn('mod', (a, b) => (a === null || b === null || b === 0 ? null : a % b));
  fn('ceiling', (x) => (x === null ? null : Math.ceil(x)));
  fn('ceil', (x) => (x === null ? null : Math.ceil(x)));
  fn('floor', (x) => (x === null ? null : Math.floor(x)));
  fn('pow', (a, b) => (a === null || b === null ? null : a ** b));
  fn('power', (a, b) => (a === null || b === null ? null : a ** b));
  fn('sqrt', (a) => (a === null || a < 0 ? null : Math.sqrt(a)));
  fn('rand', () => Math.random());
  fn('year', (v) => parseDate(v)?.y ?? null);
  fn('month', (v) => parseDate(v)?.mo ?? null);
  fn('day', (v) => parseDate(v)?.d ?? null);
  fn('dayofmonth', (v) => parseDate(v)?.d ?? null);
  fn('hour', (v) => parseDate(v)?.h ?? null);
  fn('minute', (v) => parseDate(v)?.mi ?? null);
  fn('dayofweek', (v) => { const d = parseDate(v); return d ? new Date(dayMs(d)).getUTCDay() + 1 : null; });
  fn('monthname', (v) => { const d = parseDate(v); return d ? MONTHS[d.mo - 1] : null; });
  fn('dayname', (v) => { const d = parseDate(v); return d ? DAYS[new Date(dayMs(d)).getUTCDay()] : null; });
  fn('now', () => nowText());
  fn('curdate', () => today());
  fn('curtime', () => nowText().slice(11));
  fn('date_format', (v, f) => dateFormat(v, f));
  fn('datediff', (a, b) => { const x = parseDate(a); const y = parseDate(b); return x && y ? Math.round((dayMs(x) - dayMs(y)) / 864e5) : null; });
  fn('to_days', (v) => { const d = parseDate(v); return d ? Math.round(dayMs(d) / 864e5) + 719528 : null; });
  fn('timestampdiff_years', (a, b) => { const x = parseDate(a); const y = parseDate(b); if (!x || !y) return null; let n = y.y - x.y; if (y.mo < x.mo || (y.mo === x.mo && y.d < x.d)) n--; return n; });
}

/** Wert für Anzeige und CONCAT: Zahlen ohne „.0“. */
export function fmtValue(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
  if (v instanceof Uint8Array) return `[${v.length} Byte]`;
  return String(v);
}

// ---------- Befehl der Schüler prüfen und anpassen ----------

const WRITE = new Set(['INSERT', 'UPDATE', 'DELETE', 'REPLACE']);
const DDL = new Set(['CREATE', 'DROP', 'ALTER', 'TRUNCATE', 'RENAME']);

/**
 * Prüft einen Befehl und macht ihn MySQL-gleich: { kind, sql, table? }.
 * kind: select | write | show-tables | describe. Wirft SqlLabError mit Hinweis.
 */
export function prepareQuery(src, { allowWrite = false } = {}) {
  const stmts = splitStatements(src);
  if (!stmts.length) throw new SqlLabError('Noch kein Befehl.', 'Schreibe z. B. SELECT * FROM tabelle;');
  if (stmts.length > 1) throw new SqlLabError('Bitte immer nur einen Befehl auf einmal ausführen.', 'Ein Semikolon ; beendet den Befehl – danach darf nichts mehr kommen.');
  const toks = stmts[0].filter((t) => t.t !== 'comment');
  const s = solid(toks);
  const open = s.find((t) => t.t === 'str' && t.open);
  if (open) throw new SqlLabError('Ein Text ist nicht geschlossen.', `Prüfe die Hochkommas: ${open.v.slice(0, 20)}…`);
  const op = s.find((t) => t.t === 'op' && (t.v === '&&' || t.v === '||'));
  if (op) throw new SqlLabError(`„${op.v}“ gibt es in SQL nicht.`, `In SQL schreibt man ${op.v === '&&' ? 'AND' : 'OR'}. ${op.v} benutzt man nur beim Programmieren (z. B. JavaScript).`);
  const w0 = up(s[0]);
  if (w0 === 'SHOW') {
    const w1 = up(s[1]);
    if (w1 === 'TABLES') return { kind: 'show-tables' };
    if (w1 === 'COLUMNS' || w1 === 'FIELDS') { const at = s.findIndex((t) => up(t) === 'FROM' || up(t) === 'IN'); if (at > 0 && s[at + 1]) return { kind: 'describe', table: readName(s, at + 1)[0] }; }
    throw new SqlLabError('Dieser SHOW-Befehl geht hier nicht.', 'Möglich: SHOW TABLES; und SHOW COLUMNS FROM tabelle;');
  }
  if ((w0 === 'DESCRIBE' || w0 === 'DESC' || w0 === 'EXPLAIN') && s[1] && up(s[1]) !== 'SELECT') return { kind: 'describe', table: readName(s, 1)[0] };
  if (DDL.has(w0)) throw new SqlLabError('Tabellen anlegen, ändern oder löschen geht im SQL-Labor nicht.', 'Die Datenbank ist vorgegeben – hier übst du Abfragen.');
  let kind;
  if (w0 === 'SELECT' || w0 === 'WITH' || w0 === '(') kind = 'select';
  else if (WRITE.has(w0)) kind = 'write';
  else throw new SqlLabError(`Den Befehl ${s[0].v} gibt es hier nicht.`, allowWrite ? 'Erlaubt sind SELECT, INSERT, UPDATE und DELETE.' : 'Erlaubt sind Abfragen mit SELECT.');
  if (kind === 'select' && s.some((t) => WRITE.has(up(t)) || DDL.has(up(t)))) kind = 'write';
  if (kind === 'write' && !allowWrite) {
    throw new SqlLabError('Datensätze ändern ist in diesem Labor ausgeschaltet.', 'Hier sind nur Abfragen mit SELECT erlaubt.');
  }
  // MySQL-gleich machen: 5 / 2 = 2.5, DIV ganzzahlig, "Text" ist ein Text, <=> ist IS.
  const out = [];
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.t === 'op' && t.v === '/') { out.push({ t: 'op', v: '* 1.0 /' }); continue; }
    if (t.t === 'op' && t.v === '<=>') { out.push({ t: 'word', v: 'IS' }); continue; }
    if (t.t === 'word' && /^DIV$/i.test(t.v)) { out.push({ t: 'op', v: '/' }); continue; }
    if (kind === 'write' && t.t === 'word' && /^IGNORE$/i.test(t.v) && up(solid(out)[0]) === 'INSERT') { out.push({ t: 'word', v: 'OR IGNORE' }); continue; }
    out.push(t);
  }
  // Spaltennamen wie geschrieben (ohne das eingefügte „* 1.0“).
  const names = toks.map((t) => (t.t === 'op' && t.v === '<=>' ? { t: 'word', v: 'IS' } : t));
  return { kind, sql: emit(out), namesSql: emit(names), verb: w0 };
}

// ---------- Fehlermeldungen ----------

function closest(word, list) {
  const w = String(word).toLowerCase();
  let best = null;
  let bestD = 3;
  for (const cand of list) {
    const c = String(cand).toLowerCase();
    const d = editDistance(w, c);
    if (d < bestD || (d === bestD && best && c.length < best.length)) { best = cand; bestD = d; }
  }
  return bestD <= 2 ? best : null;
}
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 9;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

/** SQLite-Meldung → deutsche Meldung mit Hinweis (Tabellen und Spalten für Vorschläge). */
export function germanError(err, tables = []) {
  const msg = String(err?.message || err || '');
  const tableNames = tables.map((t) => t.name);
  const colNames = [...new Set(tables.flatMap((t) => t.columns.map((c) => c.name)))];
  let m;
  if ((m = /no such table: (?:main\.)?(.+)$/i.exec(msg))) {
    const near = closest(m[1], tableNames);
    return new SqlLabError(`Die Tabelle „${m[1]}“ gibt es nicht.`, near ? `Meintest du „${near}“?` : `Vorhanden: ${tableNames.join(', ')}.`);
  }
  if ((m = /no such column: (.+)$/i.exec(msg))) {
    const name = m[1].replace(/^.*\./, '');
    const near = closest(name, colNames);
    const prefix = m[1].includes('.') ? m[1].split('.')[0] : '';
    const hint = near && near.toLowerCase() !== name.toLowerCase() ? `Meintest du „${near}“?`
      : prefix && !tableNames.some((t) => t.toLowerCase() === prefix.toLowerCase()) ? `Steht die Tabelle „${prefix}“ im FROM-Teil (oder ihr Kurzname)?`
      : prefix ? `Die Tabelle „${prefix}“ hat keine Spalte „${name}“.`
      : `Ist „${name}“ ein Text? Dann in Hochkomma: '${name}'.`;
    return new SqlLabError(`Die Spalte „${m[1]}“ gibt es nicht.`, hint);
  }
  if ((m = /ambiguous column name: (.+)$/i.exec(msg))) return new SqlLabError(`Die Spalte „${m[1]}“ gibt es in mehreren Tabellen.`, `Schreibe den Tabellennamen davor, z. B. tabelle.${m[1]}.`);
  if ((m = /near "(.+?)": syntax error/i.exec(msg))) {
    const w = m[1];
    const hint = /^(FROM|WHERE|GROUP|ORDER|HAVING|ON|AND|OR)$/i.test(w) ? `Prüfe, was direkt vor ${w.toUpperCase()} steht – ein Komma zu viel oder fehlt etwas?`
      : /^(SELECT|FROM)$/i.test(w) ? 'Vielleicht fehlt ein Komma oder eine Klammer.'
      : 'Prüfe Kommas, Klammern und Hochkommas an dieser Stelle.';
    return new SqlLabError(`Fehler in der Schreibweise bei „${w}“.`, hint);
  }
  if (/incomplete input/i.test(msg)) return new SqlLabError('Der Befehl ist unvollständig.', 'Fehlt eine Klammer, ein Hochkomma oder der Teil nach WHERE?');
  if (/misuse of aggregate/i.test(msg)) return new SqlLabError('COUNT, SUM, AVG, MIN und MAX dürfen nicht in WHERE stehen.', 'Bedingungen für Gruppen schreibt man mit HAVING nach GROUP BY.');
  if (/GROUP BY clause is required before HAVING|HAVING clause on a non-aggregate/i.test(msg)) return new SqlLabError('HAVING braucht vorher GROUP BY.', 'Einzelne Zeilen filtert man mit WHERE.');
  if ((m = /no such function: (\w+)/i.exec(msg))) return new SqlLabError(`Die Funktion ${m[1].toUpperCase()} kennt das SQL-Labor nicht.`, 'Prüfe die Schreibweise.');
  if ((m = /wrong number of arguments to function (\w+)/i.exec(msg))) return new SqlLabError(`${m[1].toUpperCase()} hat die falsche Anzahl Angaben in den Klammern.`, '');
  if ((m = /table (\S+) has (\d+) columns but (\d+) values were supplied/i.exec(msg))) return new SqlLabError(`Die Tabelle ${m[1]} hat ${m[2]} Spalten, angegeben sind ${m[3]} Werte.`, 'Gib alle Werte an oder nenne die Spalten: INSERT INTO t (spalte1, spalte2) VALUES (…);');
  if ((m = /(\d+) values for (\d+) columns/i.exec(msg))) return new SqlLabError(`${m[1]} Werte für ${m[2]} Spalten.`, 'Anzahl der Werte und der Spalten muss gleich sein.');
  if ((m = /UNIQUE constraint failed: (.+)$/i.exec(msg))) return new SqlLabError(`Diesen Wert gibt es in ${m[1]} schon.`, 'Primärschlüssel und eindeutige Spalten dürfen keinen Wert doppelt haben.');
  if ((m = /NOT NULL constraint failed: (.+)$/i.exec(msg))) return new SqlLabError(`${m[1]} darf nicht leer sein.`, 'Gib für diese Spalte einen Wert an.');
  if (/FOREIGN KEY constraint failed/i.test(msg)) return new SqlLabError('Fremdschlüssel verletzt (referentielle Integrität).', 'Der Wert muss in der verknüpften Tabelle vorkommen – oder es hängen noch Datensätze an diesem.');
  if (/datatype mismatch/i.test(msg)) return new SqlLabError('Der Wert passt nicht zum Datentyp der Spalte.', '');
  if ((m = /(\d+)(?:st|nd|rd|th) ORDER BY term out of range/i.exec(msg))) return new SqlLabError(`ORDER BY ${m[1]}: So viele Spalten hat das Ergebnis nicht.`, '');
  if (/SELECTs to the left and right of UNION do not have the same number/i.test(msg)) return new SqlLabError('Bei UNION brauchen beide Abfragen gleich viele Spalten.', '');
  if (/sub-select returns \d+ columns - expected 1|row value misused/i.test(msg)) return new SqlLabError('Die Unterabfrage liefert zu viele Spalten.', 'Bei IN (SELECT …) darf die Unterabfrage nur eine Spalte haben.');
  if (/interrupted|too many/i.test(msg)) return new SqlLabError('Die Abfrage dauert zu lange.', 'Fehlt eine Bedingung bei der Verknüpfung zweier Tabellen?');
  return new SqlLabError(`SQL-Fehler: ${msg.replace(/^Error:\s*/, '')}`, '');
}

// ---------- Datenbank ----------

/**
 * Datenbank aus einem MySQL-Skript in sql.js öffnen: { db, tables, warnings }.
 * `SQL` ist das geladene sql.js-Modul (initSqlJs()).
 */
export function openDatabase(SQL, script) {
  const conv = convertScript(script);
  const db = new SQL.Database();
  installFunctions(db);
  db.run('PRAGMA foreign_keys = OFF');
  for (const t of conv.tables) {
    try { db.run(createSql(t)); } catch (e) { db.close(); throw new SqlLabError(`Tabelle ${t.name} ließ sich nicht anlegen: ${e.message}`); }
  }
  let failed = 0;
  for (const ins of conv.inserts) {
    try { db.run(ins); } catch (e) { failed++; if (conv.warnings.length < 20) conv.warnings.push(`INSERT übersprungen: ${germanError(e, conv.tables).message}`); }
  }
  if (failed && failed === conv.inserts.length) conv.warnings.unshift('Keine Datensätze übernommen.');
  db.run('PRAGMA foreign_keys = ON');
  for (const t of conv.tables) {
    try { t.rows = db.exec(`SELECT COUNT(*) FROM ${sqliteId(t.name)}`)[0].values[0][0]; } catch (_) { t.rows = 0; }
  }
  return { db, tables: conv.tables, warnings: conv.warnings };
}

/** Aufbau zum Anzeigen und für den Druck (ohne Interna). */
export function schemaSummary(tables) {
  return tables.map((t) => ({
    name: t.name,
    rows: t.rows ?? null,
    columns: t.columns.map((c) => {
      const fk = t.fks.find((f) => f.columns.some((x) => x.toLowerCase() === c.name.toLowerCase()));
      const fkCol = fk ? fk.refColumns[fk.columns.findIndex((x) => x.toLowerCase() === c.name.toLowerCase())] || c.name : null;
      return { name: c.name, type: c.type, pk: t.pk.some((p) => p.toLowerCase() === c.name.toLowerCase()) || undefined, fk: fk ? `${fk.table}.${fkCol}` : undefined, scale: c.scale ?? undefined };
    }),
  }));
}

export const MAX_ROWS = 1000;

/**
 * Befehl ausführen: { columns, rows, total, changes, message }. Zahlen mit festen Nachkommastellen
 * (DECIMAL(6,2)) erscheinen wie in MySQL mit diesen Stellen.
 */
export function runQuery(db, src, { tables = [], allowWrite = false, maxRows = MAX_ROWS } = {}) {
  const q = prepareQuery(src, { allowWrite });
  if (q.kind === 'show-tables') return { columns: ['Tables'], rows: tables.map((t) => [t.name]), total: tables.length };
  if (q.kind === 'describe') {
    const t = tables.find((x) => x.name.toLowerCase() === String(q.table).toLowerCase());
    if (!t) throw germanError({ message: `no such table: ${q.table}` }, tables);
    const sum = schemaSummary([t])[0];
    return { columns: ['Field', 'Type', 'Null', 'Key', 'Default'], rows: t.columns.map((c, i) => [c.name, c.type, c.notNull || sum.columns[i].pk ? 'NO' : 'YES', sum.columns[i].pk ? 'PRI' : sum.columns[i].fk ? 'MUL' : '', c.def === null || c.def === undefined ? 'NULL' : String(c.def).replace(/^'|'$/g, '')]), total: t.columns.length };
  }
  if (q.kind === 'write') {
    try { db.run(q.sql); } catch (e) { throw germanError(e, tables); }
    const changes = db.getRowsModified();
    const what = { INSERT: 'eingefügt', REPLACE: 'eingefügt', UPDATE: 'geändert', DELETE: 'gelöscht' }[q.verb] || 'geändert';
    for (const t of tables) { try { t.rows = db.exec(`SELECT COUNT(*) FROM ${sqliteId(t.name)}`)[0].values[0][0]; } catch (_) { /* egal */ } }
    return { columns: [], rows: [], total: 0, changes, message: `${changes} ${changes === 1 ? 'Datensatz' : 'Datensätze'} ${what}.`, write: true };
  }
  let stmt;
  try { stmt = db.prepare(q.sql); } catch (e) { throw germanError(e, tables); }
  try {
    let columns = stmt.getColumnNames();
    if (q.namesSql !== q.sql) {
      try { const n = db.prepare(q.namesSql); const names = n.getColumnNames(); n.free(); if (names.length === columns.length) columns = names; } catch (_) { /* Namen wie umgeschrieben */ }
    }
    const scales = columns.map((name) => scaleOf(tables, name));
    const rows = [];
    let total = 0;
    const started = Date.now();
    while (stmt.step()) {
      total++;
      if (rows.length < maxRows) rows.push(stmt.get().map((v, i) => (typeof v === 'number' && scales[i] !== null ? v.toFixed(scales[i]) : v)));
      if (total > 200000 || Date.now() - started > 4000) throw new SqlLabError('Die Abfrage liefert zu viele Zeilen oder dauert zu lange.', 'Fehlt eine Bedingung bei der Verknüpfung zweier Tabellen (WHERE a.id = b.id)?');
    }
    return { columns, rows, total };
  } catch (e) {
    throw e instanceof SqlLabError ? e : germanError(e, tables);
  } finally {
    stmt.free();
  }
}

/** Nachkommastellen einer Ergebnisspalte, wenn sie eindeutig zu einer DECIMAL-Spalte gehört. */
function scaleOf(tables, name) {
  const key = String(name).replace(/^.*\./, '').toLowerCase();
  const found = new Set();
  for (const t of tables) for (const c of t.columns) if (c.name.toLowerCase() === key) found.add(c.scale ?? null);
  return found.size === 1 ? [...found][0] : null;
}

// ---------- Ergebnisse vergleichen (Prüfung gegen die Musterlösung) ----------

const norm = (v) => {
  if (v === null || v === undefined) return '\u0000';
  const n = typeof v === 'number' ? v : (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN);
  return Number.isFinite(n) ? `#${Math.round(n * 1e6) / 1e6}` : lowerDe(String(v)).trim();
};

/**
 * Ergebnis gegen Musterlösung: { ok, reason }. Spaltennamen zählen nicht, Spaltenreihenfolge schon;
 * die Zeilenreihenfolge nur, wenn `ordered` (Musterlösung mit ORDER BY).
 */
export function compareResults(got, want, { ordered = false } = {}) {
  if (!got || !want) return { ok: false, reason: 'Kein Ergebnis.' };
  const gc = got.columns.length;
  const wc = want.columns.length;
  if (gc !== wc) return { ok: false, reason: gc < wc ? `Es fehlen Spalten (${gc} statt ${wc}).` : `Zu viele Spalten (${gc} statt ${wc}).` };
  const key = (r) => r.map(norm).join('\u0001');
  const g = got.rows.map(key);
  const w = want.rows.map(key);
  if (got.total !== want.total) return { ok: false, reason: got.total < want.total ? `${want.total - got.total} Zeile(n) zu wenig.` : `${got.total - want.total} Zeile(n) zu viel.` };
  const gs = [...g].sort();
  const ws = [...w].sort();
  if (gs.join('\n') !== ws.join('\n')) return { ok: false, reason: 'Die Zeilen stimmen nicht – prüfe Bedingungen und Spalten.' };
  if (ordered && g.join('\n') !== w.join('\n')) return { ok: false, reason: 'Richtige Zeilen, aber die Reihenfolge stimmt nicht (ORDER BY).' };
  return { ok: true, reason: '' };
}

/**
 * Unterschied zweier Ergebnisse für die Anzeige (Lehrkraft, freigegebene Lösung): gleiche Zeilen
 * zuerst (als Menge), dann je übrige Zeile die ähnlichste der anderen Seite (mindestens ein gleicher
 * Wert) – dort sind nur die abweichenden Zellen markiert. Rest: zu viel (got) bzw. fehlt (want).
 * → { got: [{ status: 'ok'|'changed'|'extra', diff: [Spalte…], pair }], want: [{ status: 'ok'|'changed'|'missing', diff, pair }],
 *     cols: { got, want }, orderWrong }
 */
export function diffResults(got, want, { ordered = false } = {}) {
  const g = (got?.rows || []).map((r) => r.map(norm));
  const w = (want?.rows || []).map((r) => r.map(norm));
  const gOut = g.map(() => ({ status: 'extra', diff: [], pair: -1 }));
  const wOut = w.map(() => ({ status: 'missing', diff: [], pair: -1 }));
  const width = Math.max(got?.columns?.length || 0, want?.columns?.length || 0);
  // 1. gleiche Zeilen (Menge, jede nur einmal)
  const free = new Map();
  w.forEach((r, j) => { const k = r.join('\u0001'); if (!free.has(k)) free.set(k, []); free.get(k).push(j); });
  g.forEach((r, i) => {
    const list = free.get(r.join('\u0001'));
    if (list?.length) { const j = list.shift(); gOut[i] = { status: 'ok', diff: [], pair: j }; wOut[j] = { status: 'ok', diff: [], pair: i }; }
  });
  // 2. ähnlichste übrige Zeile: meiste gleiche Werte an gleicher Stelle, mindestens einer
  const restW = () => w.map((_, j) => j).filter((j) => wOut[j].status === 'missing');
  g.forEach((r, i) => {
    if (gOut[i].status !== 'extra') return;
    let best = -1;
    let bestN = 0;
    for (const j of restW()) {
      let n = 0;
      for (let c = 0; c < Math.min(r.length, w[j].length); c++) if (r[c] === w[j][c]) n++;
      if (n > bestN) { best = j; bestN = n; }
    }
    if (best < 0) return;
    const diff = [];
    for (let c = 0; c < width; c++) if (r[c] !== w[best][c]) diff.push(c);
    gOut[i] = { status: 'changed', diff, pair: best };
    wOut[best] = { status: 'changed', diff, pair: i };
  });
  const allOk = gOut.every((x) => x.status === 'ok') && wOut.every((x) => x.status === 'ok');
  const orderWrong = ordered && allOk && gOut.some((x, i) => x.pair !== i);
  return { got: gOut, want: wOut, cols: { got: got?.columns?.length || 0, want: want?.columns?.length || 0 }, orderWrong };
}

/** Hat der Befehl ein ORDER BY auf oberster Ebene? */
export function hasOrderBy(src) {
  let depth = 0;
  const s = solid(tokenize(src));
  for (let k = 0; k < s.length; k++) {
    if (s[k].v === '(') depth++;
    else if (s[k].v === ')') depth--;
    else if (depth === 0 && up(s[k]) === 'ORDER' && up(s[k + 1]) === 'BY') return true;
  }
  return false;
}

// ---------- Hervorheben (Anzeige im Eingabefeld) ----------

export const SQL_KEYWORDS = new Set(('SELECT FROM WHERE AND OR NOT AS ORDER BY GROUP HAVING ASC DESC DISTINCT INNER LEFT RIGHT OUTER FULL CROSS JOIN ON USING '
  + 'IN BETWEEN LIKE IS NULL INSERT INTO VALUES UPDATE SET DELETE LIMIT OFFSET UNION ALL EXISTS CASE WHEN THEN ELSE END WITH DIV REGEXP TRUE FALSE '
  + 'SHOW TABLES COLUMNS DESCRIBE CREATE DROP ALTER TABLE').split(' '));
export const SQL_FUNCTIONS = new Set(('COUNT SUM AVG MIN MAX ROUND FORMAT CONCAT CONCAT_WS UPPER LOWER UCASE LCASE LENGTH CHAR_LENGTH SUBSTRING SUBSTR LEFT RIGHT TRIM '
  + 'REPLACE YEAR MONTH DAY DAYOFMONTH HOUR MINUTE NOW CURDATE CURTIME DATE_FORMAT DATEDIFF IFNULL COALESCE IF ABS CEIL CEILING FLOOR MOD POW POWER SQRT TRUNCATE LOCATE MONTHNAME DAYNAME DAYOFWEEK RAND').split(' '));

/** Tokens mit Klasse für die Anzeige: [{ text, cls }]. */
export function highlight(src) {
  return tokenize(src).map((t) => {
    const U = t.t === 'word' ? t.v.toUpperCase() : '';
    const cls = t.t === 'str' ? 'str' : t.t === 'num' ? 'num' : t.t === 'comment' ? 'com' : t.t === 'qid' ? 'id'
      : SQL_KEYWORDS.has(U) ? 'kw' : SQL_FUNCTIONS.has(U) ? 'fn' : (t.v === '&&' || t.v === '||') ? 'bad' : '';
    return { text: t.v, cls };
  });
}

// ---------- Fingerabdruck (Prüfen, ohne die Musterlösung mitzugeben) ----------
//
// Die Lehrkraft legt eine Musterlösung fest; ins Blatt der Schüler kommt nur der Fingerabdruck ihres
// Ergebnisses: Spalten- und Zeilenzahl und Prüfsummen (Zeilen als Menge, in Reihenfolge, je Spalte).
// Damit lässt sich sagen „2 Zeilen zu viel“ oder „Spalte 3 stimmt nicht“, ohne die Lösung zu verraten.
// Bei INSERT/UPDATE/DELETE zählt der Inhalt der geänderten Tabelle (`table`) danach.

function fnv(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/** Fingerabdruck eines vollständigen Ergebnisses { columns, rows }. */
export function fingerprint(res, extra = {}) {
  const rows = (res.rows || []).map((r) => r.map(norm));
  const keys = rows.map((r) => r.join('\u0001'));
  const cols = (res.columns || []).length;
  return {
    v: 1,
    cols,
    rows: rows.length,
    set: fnv([...keys].sort().join('\n')),
    seq: fnv(keys.join('\n')),
    colSets: Array.from({ length: cols }, (_, i) => fnv(rows.map((r) => r[i]).sort().join('\u0001'))),
    ...extra,
  };
}

/** Ergebnis ohne Zeilen-Grenze (für den Fingerabdruck). */
export function fullResult(db, src, tables, opts = {}) {
  return runQuery(db, src, { tables, maxRows: Infinity, ...opts });
}

/** Tabelle, die ein INSERT/UPDATE/DELETE ändert (für die Prüfung danach). */
export function writeTarget(src) {
  const s = solid(tokenize(src));
  const w = up(s[0]);
  const skip = /^(INTO|IGNORE|LOW_PRIORITY|DELAYED|HIGH_PRIORITY|OR|REPLACE|FROM|QUICK)$/i;
  let k = -1;
  if (w === 'INSERT' || w === 'REPLACE' || w === 'UPDATE' || w === 'DELETE') k = s.findIndex((t, i) => i > 0 && !(t.t === 'word' && skip.test(t.v)));
  return k > 0 && s[k] ? readName(s, k)[0] : null;
}

/** Vergleich mit dem Fingerabdruck der Musterlösung: { ok, reason }. */
export function compareFingerprint(got, want) {
  if (!got || !want) return { ok: false, reason: 'Kein Ergebnis.' };
  if (got.cols !== want.cols) return { ok: false, reason: got.cols < want.cols ? `Es fehlen Spalten (${got.cols} statt ${want.cols}).` : `Zu viele Spalten (${got.cols} statt ${want.cols}).` };
  if (got.rows !== want.rows) return { ok: false, reason: got.rows < want.rows ? `${want.rows - got.rows} ${want.rows - got.rows === 1 ? 'Zeile' : 'Zeilen'} zu wenig – prüfe die Bedingung.` : `${got.rows - want.rows} ${got.rows - want.rows === 1 ? 'Zeile' : 'Zeilen'} zu viel – prüfe die Bedingung.` };
  if (got.set !== want.set) {
    const bad = (want.colSets || []).map((h, i) => (got.colSets?.[i] === h ? null : i + 1)).filter(Boolean);
    const which = bad.length && bad.length < want.cols ? ` In Spalte ${bad.join(', ')} stimmen die Werte nicht.` : '';
    return { ok: false, reason: `Gleich viele Zeilen, aber nicht die richtigen.${which} Prüfe Bedingungen und Spalten (auch ihre Reihenfolge).` };
  }
  if (want.ordered && got.seq !== want.seq) return { ok: false, reason: 'Richtige Zeilen, aber die Reihenfolge stimmt nicht (ORDER BY).' };
  return { ok: true, reason: '' };
}

/**
 * Fingerabdruck der Musterlösung auf einer frischen Datenbank (Lehrkraft). SELECT: das Ergebnis;
 * INSERT/UPDATE/DELETE: die geänderte Tabelle danach.
 */
export function solutionCheck(SQL, script, solution) {
  const { db, tables } = openDatabase(SQL, script);
  try {
    const q = prepareQuery(solution, { allowWrite: true });
    if (q.kind === 'write') {
      const table = writeTarget(solution);
      if (!table) throw new SqlLabError('Die geänderte Tabelle ist nicht zu erkennen.');
      runQuery(db, solution, { tables, allowWrite: true });
      return fingerprint(fullResult(db, `SELECT * FROM \`${table}\``, tables), { table, ordered: false });
    }
    return fingerprint(fullResult(db, solution, tables), { ordered: hasOrderBy(solution) });
  } finally { db.close(); }
}

/**
 * Antwort eines Schülers prüfen – immer auf einer frischen Datenbank: SELECT-Aufgabe mit dem Befehl
 * `query`; Änderungs-Aufgabe (check.table) mit allen ausgeführten Änderungen `writes`.
 */
export function checkAnswer(SQL, script, check, { query = '', writes = [], allowWrite = false } = {}) {
  const { db, tables } = openDatabase(SQL, script);
  try {
    if (check.table) {
      for (const w of writes) { try { runQuery(db, w, { tables, allowWrite: true }); } catch (_) { /* zählt nicht */ } }
      if (!writes.length) return { ok: false, reason: 'Noch keine Änderung ausgeführt – erst ▶ Ausführen, dann prüfen.' };
      return compareFingerprint(fingerprint(fullResult(db, `SELECT * FROM \`${check.table}\``, tables)), check);
    }
    if (!String(query).trim()) return { ok: false, reason: 'Noch kein Befehl.' };
    let res;
    try { res = fullResult(db, query, tables, { allowWrite }); } catch (e) { return { ok: false, reason: e.message, hint: e.hint }; }
    if (res.write) return { ok: false, reason: 'Gefragt ist eine Abfrage mit SELECT.' };
    return compareFingerprint(fingerprint(res), check);
  } finally { db.close(); }
}
