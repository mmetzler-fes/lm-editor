import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, runQuery, prepareQuery, convertScript, compareResults, hasOrderBy, mysqlFormat, SqlLabError } from '../src/labs/sql-core.js';
import { labSvg, labValidate, labMerge, LABS } from '../src/labs/lab-core.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = join(root, 'src/vendor/sqljs');
// sql-wasm.js ist CommonJS/UMD – das Paket hier ist "type": "module".
const mod = { exports: {} };
new Function('module', 'exports', 'require', '__dirname', '__filename', readFileSync(join(vendor, 'sql-wasm.js'), 'utf8'))(mod, mod.exports, createRequire(import.meta.url), vendor, join(vendor, 'sql-wasm.js'));
const SQL = await mod.exports();
const open = (name) => openDatabase(SQL, readFileSync(join(root, `src/labs/sql-db/${name}.sql`), 'utf8'));
const run = (o, q, opts = {}) => runQuery(o.db, q, { tables: o.tables, ...opts });

test('Alle mitgelieferten Datenbanken lassen sich öffnen – mit Schlüsseln', () => {
  const fs = open('fahrschule_5');
  assert.deepEqual(fs.tables.map((t) => t.name), ['fahrlehrer', 'fahrschueler', 'fahrstunden', 'kfz', 'orte']);
  assert.equal(fs.warnings.length, 0);
  assert.deepEqual(fs.tables.find((t) => t.name === 'fahrstunden').fks.map((f) => f.table).sort(), ['fahrlehrer', 'fahrschueler', 'kfz']);
  for (const n of ['fahrschule_1', 'fahrschule_3', 'fahrradvermietung_1', 'fahrradvermietung_4', 'fahrradvermietung_7', 'kino_1', 'musikschule_4']) {
    const o = open(n);
    assert.ok(o.tables.every((t) => t.rows > 0), n);
  }
});

test('Abfragen wie in den Arbeitsblättern und der Klassenarbeit', () => {
  const m = open('musikschule_4');
  const r = run(m, "SELECT bezeichnung, gebuehr FROM kurs WHERE bezeichnung LIKE '%anfänger%' AND gebuehr BETWEEN 40 AND 50;");
  assert.deepEqual(r.rows, [['Klavier Anfänger', '45.00'], ['Gitarre Anfänger', '40.00'], ['Geige Anfänger', '48.00']]);
  const g = run(m, 'SELECT lehrer.nachname, SUM(kurs.gebuehr) AS einnahmen FROM lehrer INNER JOIN kurs ON lehrer.lehrer_id = kurs.lehrer_id INNER JOIN anmeldung ON kurs.kurs_id = anmeldung.kurs_id GROUP BY lehrer.lehrer_id, lehrer.nachname HAVING SUM(kurs.gebuehr) > 150');
  assert.deepEqual(g.rows.map((x) => x[0]), ['Kern', 'Haas']);
  assert.equal(run(m, "SELECT * FROM schueler WHERE ort = 'ulm'").total, 4, '= ohne Groß-/Kleinschreibung wie MySQL');
  assert.deepEqual(run(m, 'SELECT 5/2, 7 DIV 2').rows, [[2.5, 3]]);
  assert.deepEqual(run(m, 'SELECT 5/2').columns, ['5/2']);
  assert.deepEqual(run(m, "SELECT YEAR(datum), DATE_FORMAT(datum, '%d.%m.%Y'), CONCAT(vorname, ' ', nachname) FROM anmeldung JOIN schueler USING (schueler_id) WHERE anmelde_id = 1").rows, [[2025, '01.09.2025', 'Mia Schmidt']]);
  assert.equal(run(m, 'SHOW TABLES').total, 4);
  assert.equal(run(m, 'DESCRIBE kurs').rows[0][3], 'PRI');
});

test('&& und || gibt es in SQL nicht; Tabellen bleiben, Ändern nur mit Schalter', () => {
  assert.throws(() => prepareQuery("SELECT * FROM t WHERE a = 1 && b = 2"), (e) => e instanceof SqlLabError && /AND/.test(e.hint));
  assert.throws(() => prepareQuery("SELECT * FROM t WHERE a = 1 || b = 2"), (e) => /OR/.test(e.hint));
  assert.doesNotThrow(() => prepareQuery("SELECT * FROM t WHERE a = '&&'"), 'in Texten erlaubt');
  for (const q of ['DROP TABLE kurs', 'CREATE TABLE x (a int)', 'ALTER TABLE kurs ADD x int', 'TRUNCATE kurs']) assert.throws(() => prepareQuery(q, { allowWrite: true }), /Tabellen anlegen/);
  assert.throws(() => prepareQuery('DELETE FROM kurs'), /ausgeschaltet/);
  assert.throws(() => prepareQuery('SELECT 1; DELETE FROM kurs', { allowWrite: true }), /nur einen Befehl/);
  assert.throws(() => prepareQuery('PRAGMA foreign_keys = OFF', { allowWrite: true }), /gibt es hier nicht/);
  const m = open('musikschule_4');
  assert.equal(run(m, "INSERT INTO lehrer VALUES (5, 'Eva', 'Roth', 'Flöte')", { allowWrite: true }).changes, 1);
  assert.throws(() => run(m, "INSERT INTO anmeldung VALUES (13, '2026-01-01', 99, 101)", { allowWrite: true }), /Fremdschlüssel/);
  assert.throws(() => run(m, 'DELETE FROM lehrer WHERE lehrer_id = 1', { allowWrite: true }), /Fremdschlüssel/);
});

test('Deutsche Fehlermeldungen mit Hinweis', () => {
  const m = open('musikschule_4');
  const err = (q) => { try { run(m, q); } catch (e) { return `${e.message} ${e.hint}`; } return ''; };
  assert.match(err('SELECT * FROM kurse'), /„kurse“ gibt es nicht.*„kurs“/);
  assert.match(err('SELECT nachnme FROM lehrer'), /Meintest du „nachname“/);
  assert.match(err("SELECT * FROM schueler WHERE ort = Ulm"), /Hochkomma: 'Ulm'/);
  assert.match(err('SELECT vorname, nachname, FROM lehrer'), /vor FROM/);
  assert.match(err('SELECT vorname FROM lehrer, schueler'), /mehreren Tabellen/);
  assert.match(err('SELECT * FROM kurs WHERE SUM(gebuehr) > 10'), /HAVING/);
  assert.match(err("SELECT * FROM kurs WHERE bezeichnung = 'abc"), /nicht geschlossen/);
});

test('MySQL-Skripte: phpMyAdmin mit ALTER TABLE, AUTO_INCREMENT, ENUM, Escapes', () => {
  const script = `
CREATE TABLE \`buch\` (
  \`id\` int(11) UNSIGNED NOT NULL,
  \`titel\` varchar(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_german2_ci NOT NULL COMMENT 'Titel',
  \`art\` enum('Roman','Sachbuch') DEFAULT 'Roman',
  \`preis\` decimal(6,2) DEFAULT NULL,
  \`angelegt\` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp()
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO \`buch\` (\`id\`, \`titel\`, \`art\`, \`preis\`) VALUES (1, 'Rock\\'n\\'Roll', 'Roman', 9.9), (2, "Zwei", 'Sachbuch', 12);
ALTER TABLE \`buch\` ADD PRIMARY KEY (\`id\`);
ALTER TABLE \`buch\` MODIFY \`id\` int(11) UNSIGNED NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=3;
COMMIT;`;
  const conv = convertScript(script);
  assert.deepEqual(conv.tables[0].pk, ['id']);
  const o = openDatabase(SQL, script);
  assert.deepEqual(runQuery(o.db, 'SELECT titel, preis FROM buch ORDER BY id', { tables: o.tables }).rows, [["Rock'n'Roll", '9.90'], ['Zwei', '12.00']]);
  runQuery(o.db, "INSERT INTO buch (titel) VALUES ('Drei')", { tables: o.tables, allowWrite: true });
  assert.deepEqual(runQuery(o.db, "SELECT id FROM buch WHERE titel = 'drei'", { tables: o.tables }).rows, [[3]], 'AUTO_INCREMENT');
});

test('Ergebnisse vergleichen (für die Prüfung gegen die Musterlösung)', () => {
  const m = open('musikschule_4');
  const want = run(m, "SELECT * FROM schueler WHERE geburtsjahr BETWEEN 2008 AND 2010");
  assert.ok(compareResults(run(m, 'SELECT * FROM schueler WHERE geburtsjahr >= 2008 AND geburtsjahr <= 2010 ORDER BY nachname'), want).ok);
  assert.match(compareResults(run(m, 'SELECT vorname FROM schueler WHERE geburtsjahr >= 2008 AND geburtsjahr <= 2010'), want).reason, /fehlen Spalten/);
  const sorted = 'SELECT vorname FROM schueler ORDER BY vorname';
  assert.ok(hasOrderBy(sorted) && !hasOrderBy('SELECT * FROM (SELECT a FROM t ORDER BY a)'));
  assert.match(compareResults(run(m, 'SELECT vorname FROM schueler ORDER BY vorname DESC'), run(m, sorted), { ordered: true }).reason, /Reihenfolge/);
  assert.equal(mysqlFormat(1234.5, 2), '1,234.50');
  assert.equal(mysqlFormat(1234.5, 2, 'de_DE'), '1.234,50');
});

test('Labor-Baustein: Prüfung, Druckbild, Datenbank und Rechte aus der Vorgabe', () => {
  assert.ok(LABS.some((l) => l.name === 'sql' && l.group === 'it'));
  assert.deepEqual(labValidate({ lab: 'sql', preset: { db: 'kino_1', allowWrite: false } }), []);
  assert.equal(labValidate({ lab: 'sql', preset: { db: 'gibtsnicht' } }).length, 1);
  const merged = labMerge('sql', { db: 'kino_1', allowWrite: false }, { db: 'fahrschule_5', allowWrite: true, query: 'SELECT 1' });
  assert.equal(merged.db, 'kino_1');
  assert.equal(merged.allowWrite, false);
  assert.equal(merged.query, 'SELECT 1');
  const svg = labSvg({ lab: 'sql', preset: { db: 'musikschule_4', schema: [{ name: 'kurs', columns: [{ name: 'kurs_id', pk: true }, { name: 'lehrer_id', fk: 'lehrer.lehrer_id' }] }] } }, { query: 'SELECT * FROM kurs', result: { columns: ['a'], rows: [['x']], total: 1 } });
  assert.match(svg, /^<svg/);
  assert.match(svg, /SQL-Labor – Datenbank Musikschule/);
  assert.match(svg, /↑lehrer_id/);
});
