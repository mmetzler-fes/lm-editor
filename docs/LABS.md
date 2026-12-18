# Labore im Dokument

Ein Labor ist ein Baustein im Dokument, in dem Schüler selbst etwas aufbauen:

```json
{ "type": "lab", "lab": "zeiger", "preset": { … } }
```

Ohne `preset` gilt die Grundeinstellung des Labors. Ein Eintrag mit `locked: true` ist für Schüler fest.
Im Druck erscheint das Bild der Vorgabe.

| `lab`       | Was                                   | Vorgabe (Auszug) |
|-------------|---------------------------------------|------------------|
| `zeiger`    | Zeigerdiagramm mit komplexen Zahlen   | `items: [{ id, name, unit, value: [re, im] \| expr, x0, y0 \| anchor, color, width: f\|m\|d, show }]`, `scales: { V: 2 }` (Wert je cm), `xmin … ymax` (cm) |
| `bode`      | Amplituden- und Phasengang            | `params: [{ name, value }]`, `curves: [{ name, expr }]`, `fmin`, `fmax`, `dbmin`, `dbmax`, `phase` |
| `ortskurve` | Ortskurve in der komplexen Ebene      | `params`, `curves`, `var` (Laufparameter), `from`, `to`, `log`, `unit`, `cursor` |
| `logik`     | Logikschaltung nach DIN EN 60617, mit Flipflops, Zeitgliedern, Zählern und Zeitdiagramm | `parts: [{ id, type: in\|out\|and\|or\|not\|nand\|nor\|xor\|xnor\|sr\|rs\|ton\|tof\|tp\|ctu\|ctd\|ctud, x, y, n, label, pt, pv }]` – `sr` rücksetzdominant (Pin 0 = S, 1 = R1), `rs` setzdominant (Pin 0 = R, 1 = S1), Zeitglieder mit `pt` in s (Pin 0 = IN), Zähler nach IEC mit `pv` (zählen bei steigender Flanke; `ctu` CU/R, Q = CV ≥ PV; `ctd` CD/LD, Q = CV ≤ 0; `ctud` CU/CD/R/LD mit QU und QD); `wires: [{ from, to, pin, out, neg }]` (`out: 1` = QD am CTUD, `neg: true` = Negation als Kreis am Eingang – ○ Negation auf den Eingang ziehen oder Draht wählen), Eingänge mit `contact: 'NC'` = Öffner (unbetätigt Signal 1, `on` = betätigt, `logikInLevel`; im Taster „Ö“, betätigt dicker Rand), `desc` an Ein-/Ausgängen = Beschreibung; mit Öffner oder Beschreibung steht unter der Schaltung (und im Druck) die Zuordnungstabelle (`logikIoRows`, `logikIoSvg`); Zeitdiagramm-`signals` sind Signalpegel. `lockAll` (Schüler: Schaltung nur bedienen, ohne Bauteil-Leiste; sonst bauen sie selbst, feste Teile mit `locked`). Soll-Schaltung `goal: { parts, wires }` (🎯 Als Soll merken): Schüler vergleichen mit ✓ Schaltung prüfen – ohne Speicher alle Eingangskombinationen (bis 8 Eingänge), sonst über die Eingänge des Zeitdiagramms und eine feste Prüffolge (`logikGoalCheck`); `goal` und `lockAll` kommen immer aus der Vorgabe. Zeitdiagramm: `timing: true`, `steps` (Rasterschritte, 2–200), `dt` (s je Schritt), `signals: { Eingang-ID: '0011…' }`, Schülerstand `answers: { ID: '01-…' }` (- = leer); Zeilen = Eingänge, darunter Ausgänge und benannte Gatter/Flipflops/Zeitglieder/Zähler (CTUD: `Z1.QU`, `Z1.QD`, Pegel-Schlüssel `ID` und `ID:1`), Zählerstand `Z1.CV` (Schlüssel `ID:cv`) nur in Simulation und Lösung; `freeInputs` (Schüler zeichnen Eingänge, 🎲), `showSim` (Simulation einblenden), `check: false` (kein ✓ Prüfen), `randMin`/`randMax` (Wechsel je Eingang beim 🎲). Punkte (Klassenarbeit, Übung; Aufgabenpunkte an der Aufgabe): `score: 'cells'` (Vorgabe, Anteil richtiger Felder) oder `'rows'` (nur ganz richtige Zeilen) – der Server rechnet bei der Abgabe mit der Schaltung aus dem Dokument nach (`src/results/logik-check.ts` in LearningModules). Bauaufgabe mit `goal` (ohne `lockAll`) zählt auch ohne Zeitdiagramm: gebaute Schaltung gegen das Soll (Anteil richtiger Fälle bzw. Prüfschritte), mit Zeitdiagramm der Vorgabe zusätzlich die gezeichneten Ausgänge gegen die Ausgänge des Solls, beides je zur Hälfte (`logikExamScore`, Ergebnis mit Formel je Ausgang, `logikExprText`); der Server rechnet mit der abgegebenen Schaltung, feste Teile und Soll aus dem Dokument. Ein von Schülern selbst eingeschaltetes Zeitdiagramm (`ownTiming`, Eingänge zeichnen/🎲) zählt nicht. Eingänge ohne Verlauf füllt `logikFillSignals` fest aus den Namen auf (Browser und Server gleich), 🎲 und das Auffüllen sorgen bei 2^Eingänge ≤ Schritte dafür, dass alle Eingangskombinationen vorkommen (`logikCoverSignals`, Gray-Folge); `autoSignals` = erzeugt, nicht gezeichnet. Ansicht: − % + und ⛶ Vollbild für Schaltung und Diagramm zusammen. ⬇/⬆ .ods: erste Zeile Namen, darunter 0/1 je Schritt (`logik-ods.js`). Druck: Schaltung oben, Diagramm darunter, Ausgänge leer bzw. gezeichnet |
| `regelkreis` | Regelungstechnik: Wirkungsplan aus Schaltsymbolen mit Anlage und Zeitdiagramm | `anlage` (`tank`, `ofen`, `motor`, `licht`, `kuehlschrank`, `klima`, `keine`), `glieder: [{ id, type, x, y (Mitte, cm), sig: 'w'\|'e'\|'y'\|'z'\|'x'\|'r', name, dreh, zeig, locked, verdeckt, … }]` – Quellen `soll` (`wert`, `von`, `bis`), `sprung` (`hoehe`, `t0`), `rampe` (`steig`, `t0`); `summe` (`vz: ['+', '-', '']` links, unten, oben); Strecke `P`, `PT1`, `PT2`, `PTn`, `I` (`lo`, `hi`), `Tt` mit `K`, `T`, `D`, `n`, `x0` (Anfangswert); Regler `RP`, `RI`, `RPI`, `RPD`, `RPID` (`KPR`, `TI`, `Ti`, `Td`, `ymin`, `ymax`), `R2P` (`xsd`), `R3P` (`xein`, `xaus`). `leitungen: [{ from, to, pin }]`, `tEnd`, Einheiten `xu`, `yu`, `tu`; `fest` (Schaltung fest, nur Werte änderbar), `erstStart` (Kurve erst nach ▶, im Druck leer); je Glied `zeig` (im Diagramm, sonst: w, x, y und ein angeschlossenes z – z in einem eigenen Feld), `ohneChr`, `ziele: { einf, os, taus, zeinf }` (Höchstwerte). Ohne `glieder` gilt der Regelkreis der Anlage. Kern: `src/labs/regel-core.js` |
| `struktogramm` | Struktogramm (Nassi-Shneiderman) und Programmablaufplan (DIN 66001) aus demselben Baum, auch als Lückenaufgabe | `title`, `view` (`nsd`, `pap`), `views` (Ansichten der Schüler), `fest` (nur Lücken füllen), `tree` (Bausteine `cmd`, `io`, `if`, `case`, `while`, `for`, `repeat`, `sub` (mit `children` = Ablauf des Unterprogramms, eigener ausklappbarer Abschnitt; Aufrufe mit gleichem Namen teilen ihn), `exit`, `slot` = Baulücke; `gap: true` = Textlücke), `solution: { tree }` (nur mit 💡). Rechtsklick oder ⋯: Ansicht in draw.io öffnen (echte Elemente, `struktur-drawio.js`), als SVG, Datei des eigenständigen Struktogramm-Editors (.json) speichern und laden, Mermaid-Code (flowchart). In der Klassenarbeit geht das Bild mit, die Punkte vergibt die Lehrkraft |
| `sps`       | Ablaufkette nach IEC 61131-3 (SPS)    | `io: [{ id, kind: in\|out\|mem\|tim, name, addr, desc, contact }]`, `steps: [Schritt \| { type: 'alt', branches: [{ id, trans, steps, jump? }] } \| { type: 'par', branches: [{ id, steps }], trans }]`, `back` – Schritt `{ id, name, initial, trans, actions: [{ q, time, text, var, cond }] }`; `hmi` wie bei `spspro` (Variablen: Zuordnungstabelle, Merker der Anlage, `S_1.X`, `Schritt`; baut nur die Lehrkraft), `hmiSplit` – Einteilung: `hsplit` (Kette), `hmiSplit` (HMI), `vsplit` (Vollbild: Anteil oben), `mainH` (ohne Vollbild: Höhe des oberen Bereichs in Pixeln) – Zylinder der Anlage mit `clamp: 'Signal'` (Klemmung): fährt nur, solange das Signal 1 ist |
| `sql`       | SQL-Labor: Abfragen an einer Datenbank | `db` (mitgeliefert: `fahrschule_1`, `fahrschule_3`, `fahrschule_5`, `fahrradvermietung_1`, `fahrradvermietung_4`, `fahrradvermietung_7`, `kino_1`, `musikschule_4` – `src/labs/sql-db/`) oder `script` (eigenes MySQL-Skript) mit `dbLabel`, `allowWrite` (INSERT/UPDATE/DELETE erlaubt), `query` (Anfangstext), `schema` (Aufbau, trägt das Labor selbst ein – für den Druck), `solution` (Musterlösung; für Schüler entfernt, außer mit 💡; im Lösungsdruck als Lösungskasten), `check` (Fingerabdruck des Ergebnisses der Musterlösung – damit prüfen Schüler „✓ Prüfen“ und zählen Punkte in Klassenarbeiten, ohne dass die Lösung im Blatt steht). Kern: `src/labs/sql-core.js` (sql.js in `src/vendor/sqljs`) |
| `code`      | Code-Labor: Python oder JavaScript mit Tests | `lang` (`python`\|`javascript`), `code` (Startcode), `tests: [{ id, kind: 'expr', expr, want } \| { id, kind: 'io', input, want, match: 'contains'\|'exact' } \| { id, kind: 'code', code }]` je mit `points`, `hidden`, `label`; `rules: [{ id, kind: 'must'\|'mustNot', word, points }]` (sucht ohne Texte/Kommentare), `solution` (für Schüler entfernt, außer mit 💡), `examTests` (Testergebnisse in der Klassenarbeit zeigen). Schüler: `code`, `result: { hash, items }` (letzter Testlauf), `out` (letzte Ausgabe, für den Druck). Punkte = Anteil der bestandenen Tests/Regeln; ohne Tests bewertet die Lehrkraft. Parsons (Zeilen ordnen): `mode: 'parsons'`, `parsons` (richtiges Programm), `distractors`, `joins` (Zeilennummern, die mit der Zeile davor ein Teil bilden), `indent` (Einrückung zählt; Vorgabe Python ja, JavaScript nein); Schülerstand `arranged: [{ id, indent }]`; ohne Tests Punkte nach längster richtiger Teilfolge. Kern: `src/labs/code-core.js` |
| `spspro`    | SPS-Labor Pro: Bausteine in SCL/FUP   | `io` wie `sps` (plus `type` BOOL\|INT\|DINT\|UINT\|UDINT\|REAL), `consts: [{ id, name, type, value, comment, locked? }]` (Anwenderkonstanten, im Programm `"NAME"`), `mes: { db: 'dbMesUA', par: [4 Beschriftungen], resources: [{ id, name }], rows: [{ id, carrier, step, res, par: [4 Zahlen] }], locked? }` (eingebautes MES, `docs/mes-lab.md` in LearningModules), `blocks: [{ id, type: OB\|FB\|FC\|DB\|UDT, name, no, vars: { input, output, inout, static, temp, const }, nets: [{ id, lang: 'SCL', code } \| { id, lang: 'FUP', rungs: [{ id, src: Pin, coils: [{ op: '='\|'S'\|'R', var }] }] }], ret?, of? (Instanz-DB eines FB oder DB vom PLC-Datentyp), hmi? (HMI-DB), locked?, lockVars? (nur Schnittstelle fest) }]` – Datentypen auch `ARRAY[lo..hi] OF T` und PLC-Datentypen (UDT, `vars.fields`), `hmi: { w, h, locked?, items: [{ id, type: button\|switch\|lamp\|display\|input\|bar\|text\|frame, x, y, w, h, var, label, … }] }` (HMI-Bild, Variablen aus dem HMI-DB, PLC-Eingänge oder Merker der Anlage; `pages: [{ id, name }]` = Reiter wie Main \| MAN, Element mit `page`; Taster auch `latch`, `nc`, `lamp`), `split` (Anteil der Anlage an der Breite neben dem HMI, Trennlinie ziehen), `vsplit` (Vollbild: Anteil der Bausteine oben), `plant` – Pin `{ var, neg? }` oder `{ box: { op, ins, inst?, mem?, cmp?, block?, args?, outs? } }`; Kern: `src/labs/plc-core.js` |

Formeln (alle Labore): `3 + j4`, `5∠30°`, `10k`, `4,7µ`, `R || X` (parallel), `abs`, `arg` (Grad), `conj`,
`re`, `im`, `sqrt`, `exp`, `ln`, `lg`, `sin`/`cos`/`tan` (Grad), `polar(r; φ)`, `par(a; b)`, `db(x)`;
Bode/Ortskurve zusätzlich `f`, `w` (= ω) und `s` (= jω).

## Dateien

- `src/labs/lab-core.js` – Rechnen und Zeichnen (SVG), **ohne import und ohne DOM**: Der Server von
  LearningModules lädt dieselbe Datei für Prüfung und Druck (`src/worksheets/docspec.ts`).
- `src/labs/labs.js` – Anmeldung, Aufbau im Blatt (`mountLabs`), Stand je Gerät, Vorgabe-Dialog (`openLabDialog`).
- `src/labs/sql-core.js` (MySQL-Skripte übernehmen, Befehle prüfen, deutsche Fehlermeldungen, Ergebnisse vergleichen) und `sql-ui.js` – SQL-Labor; SQLite als WebAssembly aus `src/vendor/sqljs`.
- `src/labs/code-core.js` (Farben, Regeln, Ausgabevergleich, Python-Testlauf, Punkte), `code-run.js` (Python in eigenem Worker mit `src/python/py-worker.js`, JavaScript in `js-worker.js`; 5 s je Test, eine Endlosschleife zählt nur diesen Test) und `code-ui.js` – Code-Labor.
- `src/labs/zeiger-ui.js`, `curves-ui.js` (Bode, Ortskurve), `logik-ui.js`, `regel-ui.js` (Regelungstechnik; Kern `regel-core.js`), `sps-ui.js`, `plcpro-ui.js`, `hmi-ui.js` (HMI-Bild, beide SPS-Labore; Kern `hmi-core.js`: Bedienfelder aus der Anlage übernehmen, Variablen) – die Bedienung. `plc-core.js`: SCL-Übersetzer und Laufzeit, FUP → SCL, Zeiten/Zähler (IEC) für das SPS-Labor Pro. `mes-core.js`/`mes-ui.js`: eingebautes MES (Auftragstabelle, Handshake). `pro-examples.js`: Beispielprojekte (CPM-Bohrstation mit MES).
- `src/labs/struktur-core.js` (Baum, Lücken, beide Bilder; ohne import und DOM) und `struktur-ui.js` – Struktogramm / PAP. `full.js`: Vollbild eines Labors.
- `src/labs/register.js` – meldet `lab-core.js` bei `docspec.js` an (wie `src/doc/latex.js`).

## Ein weiteres Labor anmelden

```js
import { registerLab } from './src/labs/labs.js';
registerLab('mein-labor', () => import('./mein-labor.js'));
```

Das Modul exportiert:

```js
export function mount(el, { state, mode, onChange, say }) {
  // state:   wirksamer Stand (Vorgabe + Schülerstand)
  // mode:    'teacher' (Vorgabe bearbeiten, 🔒 festlegen) oder 'student'
  // onChange(state) nach jeder Änderung – gespeichert wird außerhalb
  // say(text): kurze Meldung in der Labor-Leiste
  return { getState() { … }, setState(s) { … }, destroy() { … } };
}
```

Für Druck und Prüfung braucht ein neues Labor außerdem einen Eintrag in `lab-core.js` (`LABS`, `labDefault`,
`labSvg`, `labValidate`). Fremder Code von außen gehört künftig in einen abgeschotteten Rahmen (wie HTML-Apps)
mit derselben Schnittstelle über Nachrichten – noch nicht gebaut.

## Speichern

- Durchlauf, Vorschau, Notizbuch: je Gerät (`localStorage`, Schlüssel `lm_lab:<Modul>:<Block-ID>`).
- Stift-Editor: mit der Beschriftung (`forms["lab:<Schlüssel>"]`, `form-state.js` in LearningModules) – also
  bei der Lehrkraft, wenn der Schüler über seinen Link arbeitet.
- `➕ Aufs Blatt` (nur im Stift-Editor) legt das aktuelle Bild als freies Bild aufs Blatt.
