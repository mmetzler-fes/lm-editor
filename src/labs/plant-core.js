// ==================== SPS-LABOR: ANLAGE (Physik) ====================
//
// Die Anlage neben der Ablaufkette – angelehnt an PLC-Lab: Taster, Lampen, Förderbänder, Zylinder,
// Objekte, Sensoren, Erzeuger und Vernichter. Reine Rechnung ohne DOM (Tests: test/plant-core.test.js);
// Bedienung und Bild: plant-ui.js.
//
// Bewusst eine kleine eigene Physik statt einer allgemeinen Engine: Alle Körper sind achsparallele
// Kästen (auch „runde“ Objekte rechnen als Kasten). Sie fallen, liegen aufeinander, fahren auf einem
// laufenden Band mit und werden vom Zylinder geschoben – aber sie kippen und rollen nicht. So verhält
// sich die Anlage vorhersehbar: Ein Schülerprogramm scheitert nicht an einer umgefallenen Kiste.
//
// Einheiten: Länge in Rastereinheiten (1 E ≈ 1 cm im Bild), Zeit in Sekunden, y zeigt nach unten.
//
// plant: { w, h, items: [Element] } mit Element (x, y = linke obere Ecke):
//   { type: 'button', x, y, in: 'S1', lamp?: 'H1', label? }        – Kontaktart (Schließer, Öffner,
//                                                                      rastend) steht in der Zuordnungstabelle
//   { type: 'lamp', x, y, out: 'H1', color: 'yellow'|'red'|'green'|'blue'|'white', label? }
//   { type: 'conveyor', x, y, w, out: 'M1', rev?: 'M2', speed: 3 } – Band, Oberkante bei y
//   { type: 'cylinder', x, y, dir: 'right'|'left'|'up'|'down', stroke: 4, speed: 4,   – Gehäuse = Hub + 0,8
//     out: 'Y1', ret?: 'Y2', ext?: 'B1', home?: 'B0' }             – ohne ret: einfachwirkend (Feder)
//   { type: 'object', x, y, w, h, fixed?: true, material: 'metal'|'plastic'|'wood', color?, shape?: 'box'|'round',
//     bendable?: true }                                              – Blech: biegt über einer Kante ab
//   { type: 'sensor', x, y, w, h, in: 'B2', kind: 'light'|'prox', material?: ''|'metal'|…, nc?: true }
//   { type: 'creator', x, y, out?: 'Y3', every?: 0, object: { w, h, material, color, shape } }
//   { type: 'destroyer', x, y, w, h }
// plant.view: 'top' – Draufsicht: keine Schwerkraft; ein Band mit dir ('up'|'down'|'left'|'right', Maß w × h)
//   nimmt mit, was mit der Mitte darauf liegt; daneben bleibt ein Teil liegen.
// Objekte: deco (Fläche ohne Widerstand, z. B. Prüfstation, Bedienfeld), label, look: 'rim' (Felge),
//   'text' (Textfeld: Text mittig, fontSize) bzw. 'panel' (Rahmen) – so kommen PLC-Lab-Anlagen herein.
// Zylinder: magnet: 'Q1' – Elektromagnet an der Kolbenplatte: Bei 1 hält er ein Teil, das die Platte vorn berührt,
//   und nimmt es mit (auch mit einem Zylinder, auf dem er sitzt); bei 0 lässt er es los (es fällt).
// Zylinder: clamp: 'MB7' – Klemmung (mechanische Arretierung): Nur bei 1 ist sie gelöst; sonst bleibt der Zylinder stehen,
//   auch mitten im Hub. Soll er trotzdem fahren, zeigt die Anlage „Klemmung zu“ (world.clamped).
// Zylinder: ghost (wirkt nicht auf Teile – z. B. Prüfzylinder von oben), press: 'BG10' mit pressDelay (s):
//   meldet nach dieser Zeit in der vorderen Endlage (bei anliegendem Signal) „Druck erreicht“.
//   { type: 'gate', x, y, w, h, travel: 8, speed: 2, open: 'QM1', close: 'QM2', isOpen: 'BG1', isClosed: 'BG2',
//     bar?: 'BG3', start?: 'closed'|'open' }                       – Schiebetor mit Motor, Druckleiste vorn
// Gruppen (Aufbauen): group – gleiche Kennung = werden zusammen gewählt und verschoben.
// Zylinder zusätzlich: labelSide 'flip' (Name und Endlagen auf der anderen Seite), startExt (Grundstellung ausgefahren), plate/plateThick (Kolbenplatte quer/längs),
// mount: ID eines Zylinders, auf dem er mitfährt. Objekte: pick (im Lauf antippen = entnehmen),
// look: 'wall' (Mauer). Erzeuger: manual (im Lauf antippen = einlegen), place: { x, y } (wohin).
// Bilder (wie in PLC-Lab): img – data:-URL (PNG, JPEG, GIF, WebP, SVG; BMP wird beim Laden zu PNG) – zeichnet
//   ein Objekt (auch Werkstück des Erzeugers, auch mit mount an einem Zylinder) bzw. – plateImg – die
//   Kolbenplatte eines Zylinders als Bild, auf die Größe des Kastens gezogen. Physik unverändert (Kasten).
//
// Behälter (Seitenansicht, wie „Mischbehälter“ in PLC-Lab): Flüssigkeit statt Körper.
//   { type: 'tank', x, y, w, h, in1: 'Q1', in2?: 'Q2', drain: 'Q3', heat?: 'Q4', stir?: 'Q5', reset?: 'Q6',
//     empty?: 'B1', mid?: 'B2', full?: 'B3', temp?: 'xTemp', level?: 'iFuellstand', levelMax?: 27648,
//     rate?: 0.05, drainRate?: 0.1, emptyAt?: 0.005, midAt?: 0.5, fullAt?: 0.95, startLevel?: 0, tempTarget?: 60, heatRate?: 5, label? }
//   reset: solange das Signal ansteht, springt der Behälter sofort auf startLevel/Umgebungstemperatur zurück
//   (anders als drain: kein Abfließen über Zeit, sondern ein harter Rücksprung – für eine eigene RESET-Taste).
//   Zuläufe und Ablass ändern den Füllstand (Anteil 0…1 je Sekunde), die Heizung die Temperatur (K/s,
//   nur mit Flüssigkeit; ohne Heizung kühlt sie langsam ab). Eingänge: empty (leer), mid (Niveau midAt
//   erreicht), full (fullAt erreicht – „voll = 0“ als Öffner in der Zuordnungstabelle), temp (tempTarget
//   erreicht) und level – ein Analogwert 0…levelMax (wie ein Analogeingang, IW), für Vergleiche wie
//   iFuellstand >= 6912.
//
// Logik in der Anlage (wie die Rechenobjekte in PLC-Lab – z. B. Handbetrieb-Taster ODER Ausgang der SPS):
//   plant.logic: [{ op, in: [a, b, c, d], out, inv? }] – je Zyklus der Reihe nach (vor der Physik).
//     op: and, or, xor, add, sub, mul, gt, ge, lt, le, eq, inrange (a ≤ b ≤ c), outrange, mov (a=1: out = b),
//     bytes (a·2²⁴ + b·2¹⁶ + c·2⁸ + d). Eingänge: Signalname, Zahl (auch „0,5“), „!Name“ = negiert.
//   plant.internal: [Name] – Merker der Anlage (PLC-Lab „IM“): nicht in der Zuordnungstabelle, nur hier.
//     Taster, Lampen, Bänder, Zylinder … dürfen sie benutzen; Taster mit internem Signal: contact 'NO'|'NC'|'latch'.
//   plant.clocks: [{ name, hz }] – Taktmerker (PLC-Lab IM.MB65534): 1 für die halbe Periode, dann 0.
//   Ausgang der Logik auf einen Eingang der SPS (z. B. xBG5): kommt über plantInputs in die Steuerung.
// Aussehen wie in PLC-Lab (Import): plant.order 'list' – Reihenfolge der Liste (z: Ebene) statt nach Art;
//   Objekte: lit (Signal) + litColor (Farbe bei 1), pts ([[fx, fy] …] Vieleck im Kasten, z. B. Dreieck),
//   line (Randfarbe, durchgezogen), text2 (zweite Zeile), textColor; Zylinder look 'hidden' (unsichtbar – seine
//   Teile hängen als Objekte mit mount daran); Band look 'plain' + color, speedVar (Tempo = Wert · speedScale);
//   Taster look 'win' (Windows-Button w × h) | 'round' (Pilz mit color/litColor) | 'selector' (Wahlschalter);
//   Lampe look 'plc' (w × h, color/litColor, Text darin); Sensor look 'solid' (color/litColor statt Strahl);
//   Erzeuger: object.parts [{ x, y, w, h, color, shape?, pts? }] – Werkstück aus mehreren Teilen (Physik: Kasten).
//
// LC-Display (wie am ESP32-Schulboard: 16 × 2 Zeichen, HD44780 an I²C):
//   { type: 'lcd', x, y, cols: 16, rows: 2, lines: ['Besucher: {iAnzahl}', ''], color: 'green'|'blue', noHw?: true, label? }
//   Jede Zeile ist Text mit Platzhaltern (lcdText): {Name} Wert, {Name:4} rechtsbündig in 4 Stellen,
//   {Name:5.1} mit einer Nachkommastelle, {Name?Ein:Aus} Text je nach Signal. Das erste LCD ohne noHw
//   zeigt dasselbe auf dem echten Display am ESP32 (🔌 Hardware, Zeilen LCD0=… / Thema <Bereich>/sps/LCD0).
//
// Poti / Schieberegler: { type: 'poti', x, y, w: 5, in: 'iwPoti', value: 0, max?: 27648, unit?, label? } – liefert
//   einen Analogwert 0 … max (Vorgabe 27648 wie eine S7-Analogbaugruppe, z. B. %IW4; oder z. B. max 50, unit '°C'
//   für eine simulierte Temperatur %IW64); im Lauf am Regler ziehen. Mit 🔌 Hardware gilt das
//   echte Poti am Board – der Regler zeigt dann dessen Wert.
// Temperatursensor (Anzeige, wie der LM75 am Board): { type: 'temp', x, y, h: 5, in: 'rTemp', ambient: 22, finger: 34,
//   min: 0, max: 50, label? } – liefert °C (0,1 genau). Im Lauf: gedrückt halten = Finger drauf (wird langsam
//   wärmer), loslassen = kühlt auf ambient ab. Mit 🔌 Hardware zeigt er den Wert vom Board.
// Zahlensteller (BCD-Steller, z. B. Werkstückträgernummer statt RFID-Chip): { type: 'dial', x, y, w?, h?, in: 'iWstNr',
//   digits: 2 (1 … 4), value: 0, label? } – liefert die eingestellte Zahl (INT). Antippen oben/unten an der Ziffer: +1/−1,
//   ⌨ öffnet die Zifferntasten. Bleibt wie ein echter Steller auch bei ⏹ Stopp und neuem ▶ Start stehen (world.dial).
// LED-Leiste / 7-Segment (wie am Board, umschaltbar mit dem DIP-Schalter): { type: 'leds', x, y, byte: 'QB0',
//   mode: 'bar'|'seg7', label? } – zeigt die Ausgänge Q0.0 … Q0.7 (Adressen aus der Zuordnungstabelle):
//   als 8 LEDs (Q0.7 links … Q0.0 rechts) bzw. als Ziffer mit Segment a = Q0.0 … g = Q0.6, Punkt = Q0.7.
// Lampe dim: true – dimmbar: Helligkeit aus dem Wert des Ausgangs (0 … 27648, z. B. PWM %QW4); 1/0 = hell/aus.
//
// Ablauf: world = plantInit(plant); je Zyklus plantStep(plant, world, ausgänge, dt) und
// plantInputs(plant, world) → Eingänge (Sensoren, Endlagen der Zylinder, Ausgänge der Logik).

import { IMG_FLANGING_TOOL } from './plant-images.js';

export const PLANT_TYPES = ['button', 'lamp', 'conveyor', 'cylinder', 'object', 'sensor', 'creator', 'destroyer', 'gate', 'tank', 'lcd', 'poti', 'dial', 'temp', 'leds'];
/** Vollausschlag eines Analogwerts (S7: 0 … 27648 = 0 … 100 %). */
export const ANALOG_MAX = 27648;
export const PLANT_MATERIALS = [['metal', 'Metall'], ['plastic', 'Kunststoff'], ['wood', 'Holz']];
export const GRAVITY = 40;
const BELT_H = 0.8;
const CYL = { thick: 1, head: 0.4, plate: 1.6, extra: 0.8 };

/** Gehäuselänge eines Zylinders: Hub plus Kolben und Deckel – die Stange kann nie länger ausfahren. */
export function cylinderLen(it) {
  return Math.max(0.2, num(it?.stroke, 4)) + CYL.extra;
}

/**
 * Hub ändern, ohne dass die Kolbenplatte (eingefahren) wandert: Das Gehäuse wächst nach hinten.
 * Für Bedienung und KI – setzt it.stroke und verschiebt x bzw. y.
 */
export function cylinderSetStroke(it, stroke) {
  const before = cylinderLen(it);
  it.stroke = Math.max(0.2, Math.round(stroke * 100) / 100);
  const d = cylinderLen(it) - before;
  if (it.dir === 'down') it.y = Math.round((num(it.y, 0) - d) * 100) / 100;
  else if (it.dir !== 'up' && it.dir !== 'left') it.x = Math.round((num(it.x, 0) - d) * 100) / 100;
}
const EPS = 1e-6;
const SUB = 1 / 120;

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const sig = (out, name) => !!(name && out && out[String(name).trim()]);
/** Tempo eines Bandes: fest (speed) oder aus einem Wert (speedVar · speedScale, z. B. PLC-Lab „IM.c_speed“). */
const beltSpeed = (it, out) => (it.speedVar ? Math.abs(Number(out?.[String(it.speedVar).trim()]) || 0) * num(it.speedScale, 0.5) : Math.abs(num(it.speed, 3)));

/** Leere Anlage (v: 2 – Zylindergehäuse so lang wie der Hub). */
export function plantDefault() {
  return { v: 2, w: 24, h: 12, items: [] };
}

/**
 * Anlage aus der ersten Fassung (ohne v): Zylinder hatten ein Gehäuse von 3 E. Das Gehäuse wächst
 * auf Hub + 0,8 nach hinten, die Kolbenplatte bleibt, wo sie war. Ändert `plant`; true = umgestellt.
 */
export function plantUpgrade(plant) {
  if (!plant || typeof plant !== 'object' || plant.v >= 2) return false;
  for (const it of plant.items || []) {
    if (it.type !== 'cylinder') continue;
    const d = cylinderLen(it) - 3;
    if (it.dir === 'down') it.y = Math.round((num(it.y, 0) - d) * 100) / 100;
    else if (it.dir !== 'up' && it.dir !== 'left') it.x = Math.round((num(it.x, 0) - d) * 100) / 100;
  }
  plant.v = 2;
  return true;
}

/** Größe eines Elements (für Bild, Treffer, Ziehen). */
export function plantSize(it) {
  switch (it?.type) {
    case 'button': return it.look ? { w: num(it.w, 1.4), h: num(it.h, 1.4) } : { w: 1.4, h: 1.4 };
    case 'lamp': return it.look ? { w: num(it.w, 1.2), h: num(it.h, 1.2) } : { w: 1.2, h: 1.2 };
    case 'conveyor': if (it.look === 'plain') return { w: num(it.w, 8), h: BELT_H }; // Physik: Bandhöhe; Bild: it.h
    case 'conveyor': return { w: num(it.w, 8), h: it.dir ? num(it.h, 3) : BELT_H };
    case 'cylinder': return /^(up|down)$/.test(it.dir) ? { w: CYL.thick, h: cylinderLen(it) } : { w: cylinderLen(it), h: CYL.thick };
    case 'creator': return { w: num(it.object?.w, 1.5) + 0.6, h: 0.6 };
    case 'gate': return { w: num(it.w, 6), h: num(it.h, 3) };
    case 'poti': return { w: Math.max(2, num(it.w, 5)), h: 1.2 };
    case 'dial': return { w: Math.max(1, num(it.w, dialDigits(it) * 1.1 + 1.1)), h: Math.max(0.8, num(it.h, 2.2)) };
    case 'temp': return { w: 2.2, h: Math.max(3, num(it.h, 5)) };
    case 'leds': return { w: 7.6, h: 4.2 };
    case 'lcd': { const [c, r] = lcdDims(it); return { w: r3(2 * LCD.frame + c * LCD.cw - LCD.gap), h: r3(2 * LCD.frame + r * LCD.ch - LCD.gap) }; }
    default: return { w: num(it?.w, 1.5), h: num(it?.h, 1.5) };
  }
}

// ---------- LC-Display ----------
const LCD = { cw: 0.48, ch: 0.76, gap: 0.06, frame: 0.65 }; // Zelle (mit Abstand), Rand aus Platine + Fassung
/** Zeichen × Zeilen eines LCD: 16 × 2 (Schulboard), 20 × 4 oder 8 × 2. */
export function lcdDims(it) {
  const c = Math.round(num(it?.cols, 16));
  const r = Math.round(num(it?.rows, 2));
  return [Math.max(4, Math.min(40, c)), Math.max(1, Math.min(4, r))];
}

/** Wert eines Signals: genau so geschrieben, sonst ohne Rücksicht auf Groß-/Kleinschreibung (fehlt: 0). */
function envValue(env, name) {
  if (!env) return 0;
  if (name in env) return env[name];
  const low = name.toLowerCase();
  const k = Object.keys(env).find((x) => x.toLowerCase() === low);
  return k === undefined ? 0 : env[k];
}

/** Zahl für das Display: ganze Zahlen ohne Komma, sonst höchstens 2 Nachkommastellen; Komma statt Punkt. */
function lcdNumber(v, dec) {
  if (typeof v === 'boolean') v = v ? 1 : 0;
  if (typeof v === 'string') return v;
  const n = Number(v);
  if (!Number.isFinite(n)) return '?';
  const s = dec !== undefined ? n.toFixed(dec) : Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  return s.replace('.', ',');
}

/** Platzhalter einer Zeile: {Name}, {Name:4}, {Name:5.1}, {Name:3%} (Analogwert in Prozent), {Name?Text bei 1:Text bei 0}. */
const LCD_SLOT = /\{([^{}]*)\}/g;
function lcdSlot(inner) {
  const q = inner.indexOf('?');
  if (q >= 0) {
    const rest = inner.slice(q + 1);
    const c = rest.indexOf(':');
    return { name: inner.slice(0, q).trim(), yes: c < 0 ? rest : rest.slice(0, c), no: c < 0 ? '' : rest.slice(c + 1) };
  }
  const m = /^(.*?)(?::(\d{1,2})?(?:\.(\d))?(%)?)?$/.exec(inner);
  return { name: m[1].trim(), width: m[2] ? Number(m[2]) : 0, dec: m[3] !== undefined ? Number(m[3]) : m[4] ? 0 : undefined, pct: !!m[4] };
}

/** Eine Zeile des Displays: Platzhalter einsetzen, auf `cols` Zeichen kürzen bzw. mit Leerzeichen auffüllen. */
export function lcdText(tpl, env, cols = 16) {
  const s = String(tpl ?? '').replace(/[\r\n\t]+/g, ' ').replace(LCD_SLOT, (all, inner) => {
    const sl = lcdSlot(inner);
    if (!sl.name) return all;
    const v = envValue(env, sl.name);
    if ('yes' in sl) return (typeof v === 'string' ? v !== '' : Number(v)) ? sl.yes : sl.no;
    return lcdNumber(sl.pct ? (Number(v) || 0) * 100 / ANALOG_MAX : v, sl.dec).padStart(sl.width, ' ');
  });
  return [...s].slice(0, cols).join('').padEnd(cols, ' ');
}

/** Namen in den Platzhaltern einer Zeile. */
export function lcdNames(tpl) {
  const out = [];
  for (const m of String(tpl ?? '').matchAll(LCD_SLOT)) { const n = lcdSlot(m[1]).name; if (n && !out.includes(n)) out.push(n); }
  return out;
}

/** Zeilen für das echte Display am ESP32: das erste LCD der Anlage ohne noHw – oder null. */
export function plantLcd(plant, world, out) {
  const it = (plant?.items || []).find((x) => x.type === 'lcd' && !x.noHw);
  if (!it) return null;
  const env = world ? plantEnv(plant, world, out) : out || {};
  const [c, r] = lcdDims(it);
  return Array.from({ length: r }, (_, k) => lcdText(it.lines?.[k], env, c));
}

const unit = (dir) => ({ right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] }[dir] || [1, 0]);

/** Kolbenplatte des Zylinders bei Hub `pos` (als Kasten). */
export function cylinderHead(it, pos) {
  const [ux, uy] = unit(it.dir);
  const { w, h } = plantSize(it);
  const x = num(it.x, 0);
  const y = num(it.y, 0);
  const pl = Math.max(0.1, num(it.plate, CYL.plate)); // quer zur Stange
  const pt = Math.max(0.1, num(it.plateThick, CYL.head)); // längs der Stange
  if (ux) {
    const px = ux > 0 ? x + w + pos : x - pt - pos;
    return { x: px, y: y + h / 2 - pl / 2, w: pt, h: pl };
  }
  const py = uy > 0 ? y + h + pos : y - pt - pos;
  return { x: x + w / 2 - pl / 2, y: py, w: pl, h: pt };
}

/** Grundstellung des Zylinders: eingefahren (0) oder – startExt – ausgefahren. */
export function cylinderStart(it) {
  return it?.startExt ? Math.max(0.2, num(it.stroke, 4)) : 0;
}
const cylPos = (it, world) => (world ? world.cyl?.[it.id] ?? cylinderStart(it) : cylinderStart(it));
const gateStart = (it) => (it?.start === 'open' ? Math.max(0, num(it.travel, 8)) : 0);
const gatePos = (it, world) => (world ? world.gate?.[it.id] ?? gateStart(it) : gateStart(it));

/**
 * Elemente an ihrem jetzigen Ort: Wer auf einem Zylinder sitzt (mount), fährt mit dessen Hub mit –
 * auch über mehrere Stufen. Liefert Kopien (gleiche id) nur für bewegte Elemente.
 */
export function plantPlaced(plant, world) {
  const items = plant?.items || [];
  if (!items.some((it) => it.mount)) return items;
  const byId = new Map(items.map((it) => [it.id, it]));
  const off = (it, depth) => {
    const m = it.mount ? byId.get(it.mount) : null;
    if (!m || m.type !== 'cylinder' || depth > 5) return [0, 0];
    const [ux, uy] = unit(m.dir);
    const pos = cylPos(m, world);
    const [ox, oy] = off(m, depth + 1);
    return [ox + ux * pos, oy + uy * pos];
  };
  return items.map((it) => {
    if (!it.mount) return it;
    const [dx, dy] = off(it, 0);
    return { ...it, x: num(it.x, 0) + dx, y: num(it.y, 0) + dy };
  });
}

/** Nur eingebettete Bilder (data:image/…;base64) – keine Adressen nach außen, läuft offline und im Druck. */
// Auch Bilder aus der eigenen Ablage: Der Server legt eingebettete Bilder beim Speichern in der Nextcloud ab
// und ersetzt sie durch …/api/nextcloud/files/… – so wie bei Bildblöcken im Blatt. Fremde Adressen nicht.
export const imgOk = (src) => typeof src === 'string' && (/^data:image\/(png|jpeg|gif|webp|bmp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(src)
  || /^(?:https?:\/\/[^/\s"'<>]+)?\/api\/nextcloud\/(?:files|school)\/[^\s"'<>]+$/.test(src));

/** Bild im Kasten (gestreckt wie in PLC-Lab); href und xlink:href, damit auch LibreOffice es im Druck zeigt. */
function imgSvg(src, x, y, w, h, extra = '') {
  return `<image x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" preserveAspectRatio="none" href="${src}" xlink:href="${src}"${extra}/>`;
}

const overlap = (a, b, eps = EPS) => a.x < b.x + b.w - eps && a.x + a.w > b.x + eps && a.y < b.y + b.h - eps && a.y + a.h > b.y + eps;

// ---------- Behälter ----------
const TANK_AMBIENT = 20;
const tankStart = (it) => ({ level: Math.max(0, Math.min(1, num(it.startLevel, 0))), temp: TANK_AMBIENT });
const tankState = (it, world) => (world ? (world.tank ||= {})[it.id] ||= tankStart(it) : tankStart(it));

/** Füllstand und Temperatur eines Behälters über `h` Sekunden. */
function tankStep(it, st, out, h) {
  if (sig(out, it.reset)) { const s0 = tankStart(it); st.level = s0.level; st.temp = s0.temp; return; }
  const rate = Math.max(0, num(it.rate, 0.05));
  let d = (sig(out, it.in1) ? rate : 0) + (sig(out, it.in2) ? rate : 0);
  if (sig(out, it.drain)) d -= Math.max(0, num(it.drainRate, 0.1));
  st.level = Math.max(0, Math.min(1, st.level + d * h));
  if (st.level <= 0.005) st.temp = TANK_AMBIENT; // leer (B1): wieder kalt
  else if (sig(out, it.heat)) st.temp = Math.min(120, st.temp + Math.max(0, num(it.heatRate, 5)) * h);
  else st.temp = Math.max(TANK_AMBIENT, st.temp - 0.5 * h);
}

/** Signale eines Behälters (Rohwerte, vor der Kontaktart der Tabelle). */
function tankSignals(it, st) {
  const lv = st.level;
  return [
    [it.empty, lv <= Math.max(0.005, num(it.emptyAt, 0.005)) + 1e-9 ? 1 : 0],
    [it.mid, lv >= num(it.midAt, 0.5) - 1e-9 ? 1 : 0],
    [it.full, lv >= num(it.fullAt, 0.95) - 1e-9 ? 1 : 0],
    [it.temp, st.temp >= num(it.tempTarget, 60) - 1e-9 ? 1 : 0],
  ];
}
const tankAnalog = (it, st) => Math.round(st.level * Math.max(1, num(it.levelMax, 27648)));

/** Laufzeit neu: bewegliche Objekte als Körper, Zylinder eingefahren. */
export function plantInit(plant) {
  const world = { t: 0, bodies: [], cyl: {}, gate: {}, tank: {}, press: {}, prev: {}, spawnAt: {}, next: 1, im: {}, poti: {} };
  for (const it of plant?.items || []) {
    if (it.type === 'cylinder') world.cyl[it.id] = cylinderStart(it);
    if (it.type === 'gate') world.gate[it.id] = gateStart(it);
    if (it.type === 'tank') world.tank[it.id] = tankStart(it);
  }
  for (const it of plantPlaced(plant, world)) {
    if (it.type === 'object' && !it.fixed) world.bodies.push(newBody(world, it, num(it.x, 0), num(it.y, 0)));
    if (it.type === 'creator') world.spawnAt[it.id] = num(it.every, 0) > 0 ? 0 : Infinity;
  }
  return world;
}

function newBody(world, o, x, y) {
  return {
    id: `b${world.next++}`, x, y, w: Math.max(0.2, num(o.w, 1.5)), h: Math.max(0.2, num(o.h, 1.5)), vx: 0, vy: 0,
    material: o.material || 'plastic', color: o.color || '', shape: o.shape || 'box', on: null,
    ...(o.bendable ? { bendable: true } : {}),
    ...(o.pick ? { pick: true } : {}),
    ...(o.look ? { look: o.look } : {}),
    ...(imgOk(o.img) ? { img: o.img } : {}),
    ...(Array.isArray(o.parts) && o.parts.length ? { parts: o.parts } : {}),
    ...(o.z !== undefined ? { z: o.z } : {}),
  };
}

/**
 * Werkstück im Lauf festhalten und verschieben (Maus/Finger): hängt in der Luft, bis es losgelassen wird.
 * Mit `plant`: Es fährt in kleinen Schritten zum Ziel und bleibt an Festem hängen (Band, Stopper, Zylinder,
 * andere Teile) – waagrecht und senkrecht getrennt, also gleitet es an einer Kante entlang.
 */
export function plantHoldBody(world, bodyId, x, y, plant = null, out = {}) {
  const b = world?.bodies?.find((q) => q.id === bodyId);
  if (!b || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  Object.assign(b, { vx: 0, vy: 0, held: true, on: null });
  if (!plant) { b.x = x; b.y = y; return true; }
  const env = plantEnv(plant, world, out);
  // Was schon jetzt überlappt (z. B. beim Anfassen), hält nicht fest – sonst klebte das Teil
  const block = [...solids(plant, world, env), ...world.bodies.filter((q) => q !== b)].filter((q) => !overlap(b, q));
  const hit = () => block.find((q) => overlap(b, q));
  // In Schritten von höchstens 0,1 zum Ziel; stößt es an, bleibt es an der Kante und versucht es im nächsten
  // Schritt wieder (schräg über einen Stopper hinweg kommt es, sobald es hoch genug ist) – bis es am Ziel ist
  // oder nicht mehr vorankommt.
  const step = (from, to) => Math.max(-0.1, Math.min(0.1, to - from));
  for (let i = 0; i < 2000; i++) {
    const x0 = b.x;
    const y0 = b.y;
    const sx = step(b.x, x);
    const sy = step(b.y, y);
    if (sx) {
      b.x += sx;
      const q = hit();
      if (q) b.x = sx > 0 ? Math.max(x0, q.x - b.w) : Math.min(x0, q.x + q.w);
    }
    if (sy) {
      b.y += sy;
      const q = hit();
      if (q) b.y = sy > 0 ? Math.max(y0, q.y - b.h) : Math.min(y0, q.y + q.h);
    }
    if (Math.abs(b.x - x0) < 1e-9 && Math.abs(b.y - y0) < 1e-9) break; // am Ziel oder fest
  }
  return true;
}

/** Werkstück loslassen: aus Festem und anderen Teilen nach oben heraus, dann fällt es wie gewohnt. */
export function plantDropBody(plant, world, bodyId, out = {}) {
  const b = world?.bodies?.find((q) => q.id === bodyId);
  if (!b) return false;
  delete b.held;
  const env = plantEnv(plant, world, out);
  const blockers = () => [...solids(plant, world, env).filter((x) => x.kind !== 'head'), ...world.bodies.filter((q) => q !== b)];
  for (let k = 0; k < 400 && blockers().some((q) => overlap(b, q)); k++) b.y -= 0.05;
  return true;
}

/** Werkstück entnehmen (Kontextmenü im Lauf). */
export function plantRemoveBody(world, bodyId) {
  const n = world.bodies.length;
  world.bodies = world.bodies.filter((b) => b.id !== bodyId);
  return world.bodies.length < n;
}

/** Feste Kästen dieses Augenblicks: Objekte (fest), Bänder, Zylinder (Gehäuse und Kolbenplatte). */
function solids(plant, world, out, placed = plantPlaced(plant, world)) {
  const list = [];
  for (const it of placed) {
    const x = num(it.x, 0);
    const y = num(it.y, 0);
    if (it.type === 'object' && it.fixed) { if (!it.deco) list.push({ x, y, w: num(it.w, 1.5), h: num(it.h, 1.5), vx: 0, kind: 'fixed' }); }
    else if (it.type === 'conveyor' && it.dir) continue; // Band in der Draufsicht: Fläche, kein Hindernis
    else if (it.type === 'conveyor') {
      const s = beltSpeed(it, out);
      const v = sig(out, it.out) ? s : sig(out, it.rev) ? -s : 0;
      list.push({ x, y, w: num(it.w, 8), h: BELT_H, vx: 0, belt: v, kind: 'conveyor' });
    } else if (it.type === 'cylinder') {
      const { w, h } = plantSize(it);
      if (it.ghost) continue;
      list.push({ x, y, w, h, vx: 0, kind: 'cylinder' });
      list.push({ ...cylinderHead(it, cylPos(it, world)), vx: 0, kind: 'head', cyl: it.id });
    }
  }
  return list;
}

/**
 * Was trägt den Körper (direkt darunter, Kanten berühren sich)? Ragt seine Mitte über alle Kanten
 * hinaus, fällt er (statt Kippen): Er rutscht über die Kante, bis seine Mitte frei ist.
 */
function supportOf(b, list) {
  let best = null;
  let edge = null;
  const cx = b.x + b.w / 2;
  for (const s of list) {
    if (s === b) continue;
    const hx = Math.min(b.x + b.w, s.x + s.w) - Math.max(b.x, s.x);
    if (hx <= 0.05 || Math.abs(b.y + b.h - s.y) >= 0.02) continue;
    if (cx >= s.x - EPS && cx <= s.x + s.w + EPS) { if (!best || hx > best.hx) best = { s, hx }; } else edge = s;
  }
  // Mitte über der Kante: abrutschen (zur freien Seite), bis er frei ist und fällt.
  if (!best && edge) { const dir = cx < edge.x + edge.w / 2 ? -1 : 1; if (b.vx * dir < 3) b.vx = 3 * dir; }
  return best?.s || null;
}

/** Körper `b` aus `s` herausschieben, entlang (dx, dy); stößt er an andere Körper, schiebt er sie mit. */
function shove(b, s, dx, dy, bodies, depth = 0) {
  if (dx > 0) b.x = Math.max(b.x, s.x + s.w);
  else if (dx < 0) b.x = Math.min(b.x, s.x - b.w);
  if (dy > 0) b.y = Math.max(b.y, s.y + s.h);
  else if (dy < 0) b.y = Math.min(b.y, s.y - b.h);
  if (depth > 8) return;
  for (const o of bodies) if (o !== b && overlap(o, b)) shove(o, b, dx, dy, bodies, depth + 1);
}

/**
 * Kolbenplatte drückt von oben auf ein biegbares Teil. Liegt die Platte über der Auflage: Spannen
 * ('clamp', der Zylinder steht). Liegt sie neben der Kante: Das überstehende Stück biegt ab (b.bend:
 * Tiefe, b.bendEdge: x der Kante, b.bendSide: -1 links, 1 rechts); true = gebogen.
 */
function bendAt(b, head, ground) {
  const sup = ground.find((g) => Math.abs(b.y + b.h - g.y) < 0.02 && Math.min(b.x + b.w, g.x + g.w) - Math.max(b.x, g.x) > 0.05);
  if (!sup) return false;
  const hc = head.x + head.w / 2;
  if (hc >= sup.x && hc <= sup.x + sup.w) return 'clamp';
  const side = hc < sup.x ? -1 : 1;
  const edge = side < 0 ? sup.x : sup.x + sup.w;
  const len = side < 0 ? edge - b.x : b.x + b.w - edge; // überstehende Länge
  if (len <= 0.05) return false;
  const depth = Math.min(len, Math.max(0, head.y + head.h - b.y));
  if (b.bendEdge !== undefined && b.bendEdge !== edge) return 'clamp';
  b.bendEdge = edge;
  b.bendSide = side;
  b.bendLen = len;
  b.bend = Math.max(b.bend || 0, depth);
  return depth >= len - 0.01 && head.y + head.h - b.y > len + 0.01 ? 'clamp' : true; // ganz gebogen: Anschlag
}

/** Ein Zeitschritt der Anlage. `out`: Name → 0/1 (Ausgänge, Merker der SPS). */
export function plantStep(plant, world, out0, dt) {
  plantLogic(plant, world, out0);
  const out = plantEnv(plant, world, out0);
  for (const it of plant?.items || []) {
    if (it.type === 'tank') tankStep(it, tankState(it, world), out, Math.max(0, dt));
    if (it.type === 'temp') tempStep(it, world, Math.max(0, dt));
  }
  let left = Math.max(0, dt);
  while (left > EPS) {
    const h = Math.min(SUB, left);
    substep(plant, world, out, h);
    left -= h;
  }
  // Erzeuger: steigende Flanke des Signals oder alle `every` Sekunden
  const placed = plantPlaced(plant, world);
  for (const it of placed) {
    if (it.type !== 'creator') continue;
    const on = sig(out, it.out);
    const edge = on && !world.prev[it.id];
    world.prev[it.id] = on;
    const every = num(it.every, 0);
    const due = every > 0 && world.t >= (world.spawnAt[it.id] ?? 0);
    if (!edge && !due) continue;
    if (due) world.spawnAt[it.id] = world.t + every;
    plantSpawn(plant, world, it.id, out);
  }
  // Vernichter: Mitte des Körpers im Bereich; aus der Anlage gefallen
  const bottom = num(plant?.h, 12) + 4;
  const killers = placed.filter((it) => it.type === 'destroyer');
  world.bodies = world.bodies.filter((b) => {
    if (b.y > bottom || b.x + b.w < -6 || b.x > num(plant?.w, 24) + 6) return false;
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    return !killers.some((k) => cx >= k.x && cx <= k.x + num(k.w, 2) && cy >= k.y && cy <= k.y + num(k.h, 2));
  });
  return world;
}

/**
 * Erzeuger legt ein Werkstück nach (Signal, Takt oder angetippt) – an place bzw. unter dem Trichter,
 * nur wenn dort Platz ist. true = gelegt.
 */
export function plantSpawn(plant, world, creatorId, out = {}) {
  const it = plantPlaced(plant, world).find((x) => x.id === creatorId && x.type === 'creator');
  if (!it) return false;
  const o = it.object || {};
  const at = it.place && typeof it.place === 'object' ? [num(it.place.x, 0), num(it.place.y, 0)] : [num(it.x, 0) + 0.3, num(it.y, 0) + 0.6];
  const cand = newBody(world, o, at[0], at[1]);
  // Nur, wenn dort Platz ist (sonst stapelten sich Objekte ineinander)
  const blocked = world.bodies.some((b) => overlap(b, cand)) || solids(plant, world, out).some((s) => s.kind !== 'head' && overlap(s, cand));
  if (blocked) { world.next--; return false; }
  world.bodies.push(cand);
  return true;
}

function substep(plant, world, out, h) {
  world.t += h;
  // 0. Tore: Motor auf/zu (beide oder keins: steht)
  for (const it of plant?.items || []) {
    if (it.type !== 'gate') continue;
    const o = sig(out, it.open);
    const c = sig(out, it.close);
    const v = Math.abs(num(it.speed, 2)) * h;
    let pos = world.gate[it.id] ?? gateStart(it);
    if (o && !c) pos += v; else if (c && !o) pos -= v;
    world.gate[it.id] = Math.max(0, Math.min(Math.max(0, num(it.travel, 8)), pos));
  }
  // 1. Zylinder: Hub ändern, die Kolbenplatte schiebt, was ihr im Weg liegt
  for (const it of plantPlaced(plant, world)) {
    if (it.type !== 'cylinder') continue;
    const stroke = Math.max(0.2, num(it.stroke, 4));
    const ext = sig(out, it.out);
    const ret = it.ret ? sig(out, it.ret) && !ext : !ext; // einfachwirkend: Feder zieht zurück
    const before = world.cyl[it.id] ?? cylinderStart(it);
    let pos = before;
    // Klemmung zu: hält in jeder Lage; merken, ob er gerade dagegen fährt (Anzeige)
    if (String(it.clamp ?? '').trim()) {
      const shut = !sig(out, it.clamp);
      const push = ext && !(it.ret && sig(out, it.ret)) ? before < stroke - EPS : ret && before > EPS;
      (world.clamped ||= {})[it.id] = shut && push;
      if (shut) { if (it.press) world.press[it.id] = 0; continue; }
    }
    if (ext && !(it.ret && sig(out, it.ret))) pos = Math.min(stroke, pos + num(it.speed, 4) * h);
    else if (ret) pos = Math.max(0, pos - num(it.speed, 4) * h);
    world.cyl[it.id] = pos;
    // Druck: Zeit in der vorderen Endlage bei anliegendem Signal
    if (it.press) world.press[it.id] = ext && pos >= stroke - 0.02 ? (world.press[it.id] || 0) + h : 0;
    const d = pos - before;
    if (Math.abs(d) < EPS || it.ghost) continue;
    const [ux, uy] = unit(it.dir);
    const head = cylinderHead(it, pos);
    const keep = world.bodies.map((b) => [b.x, b.y]);
    let stall = false;
    const ground = solids(plant, world, out).filter((x) => x.kind !== 'head');
    for (const b of world.bodies) {
      // Schon gebogenes Blech: Die Platte drückt weiter auf das abgeknickte Stück (unter der Blechebene).
      const onBent = b.bendable && b.bendEdge !== undefined && uy > 0 && head.y + head.h > b.y
        && Math.min(head.x + head.w, b.x + b.w) - Math.max(head.x, b.x) > 0.05;
      if (!overlap(b, head) && !onBent) continue;
      // Einfahren über einem gebogenen Blech: Die Platte löst sich, die Biegung bleibt (nicht mitziehen).
      if (b.bendable && b.bendEdge !== undefined && d < 0) continue;
      // Biegbares Teil (Blech), von oben gedrückt: Was über die Kante ragt, biegt nach unten ab.
      if (b.bendable && uy > 0 && d > 0) {
        const bent = bendAt(b, head, ground);
        if (bent === 'clamp') { stall = true; break; }
        if (bent) continue;
      }
      shove(b, head, ux * Math.sign(d), uy * Math.sign(d), world.bodies);
    }
    // Drückt der Zylinder ein Teil gegen etwas Festes, bleibt er stehen (Spannen, Anschlag).
    // (nur Teile, die er gerade bewegt hat)
    if (!stall) stall = world.bodies.some((b, i) => (b.x !== keep[i][0] || b.y !== keep[i][1]) && ground.some((g) => overlap(b, g, 0.01)));
    if (stall) {
      world.cyl[it.id] = before;
      world.bodies.forEach((b, i) => { [b.x, b.y] = keep[i]; });
    }
  }
  magnetStep(plant, world, out);
  const fixed = solids(plant, world, out);
  if (plant?.view === 'top') { topStep(plant, world, out, h, fixed); return; }
  // 2. Körper, von unten nach oben (wer oben liegt, fährt mit dem darunter mit)
  const bodies = [...world.bodies].sort((a, b) => b.y + b.h - (a.y + a.h));
  for (const b of bodies) {
    if (b.held || b.mag) { b.vx = 0; b.vy = 0; continue; } // wird gerade gezogen bzw. hängt am Magneten
    const others = [...fixed, ...world.bodies.filter((o) => o !== b)];
    const sup = supportOf(b, others);
    b.on = sup ? (sup.kind || 'body') : null;
    if (sup) {
      const carry = sup.belt ?? sup.vx ?? 0;
      // Haftreibung: auf dem Band dessen Tempo, auf festem Grund schnell zum Stillstand
      b.vx = carry !== 0 || sup.kind === 'conveyor' || sup.kind === undefined ? carry : b.vx * Math.max(0, 1 - 12 * h);
      if (Math.abs(b.vx) < 0.01) b.vx = 0;
    }
    // Was schon vor dem Schritt im Körper steckt (z. B. ein Stopper, der von unten hochfährt, während das Teil
    // darüber steht), ist kein Hindernis – sonst würde das Teil hinter den Stopper versetzt.
    const inside = new Set(others.filter((s) => overlap(b, s)));
    // waagrecht
    if (b.vx) {
      b.x += b.vx * h;
      for (const s of others) {
        if (inside.has(s) || !overlap(b, s)) continue;
        if (b.vx > 0) b.x = s.x - b.w; else b.x = s.x + s.w;
        b.vx = s.vx ?? 0;
      }
    }
    // senkrecht
    b.vy = sup && b.vy >= 0 ? 0 : b.vy + GRAVITY * h;
    if (b.vy) {
      b.y += b.vy * h;
      for (const s of others) {
        if (inside.has(s) || !overlap(b, s)) continue;
        if (b.vy > 0) { b.y = s.y - b.h; b.vy = 0; } else { b.y = s.y + s.h; b.vy = 0; }
      }
    }
  }
}

/**
 * Elektromagnete (Zylinder mit magnet): Signal 1 → das Teil, das die Kolbenplatte vorn berührt, haftet
 * (b.mag = Zylinder, Versatz zur Platte) und fährt mit; Signal 0 → loslassen.
 */
function magnetStep(plant, world, out) {
  const placed = plantPlaced(plant, world);
  for (const it of placed) {
    if (it.type !== 'cylinder' || !it.magnet) continue;
    const head = cylinderHead(it, cylPos(it, world));
    const held = world.bodies.find((b) => b.mag === it.id);
    if (!sig(out, it.magnet)) { if (held) { delete held.mag; delete held.magOff; } continue; }
    if (held) { held.x = head.x + held.magOff[0]; held.y = head.y + held.magOff[1]; continue; }
    const [ux, uy] = unit(it.dir);
    // Vorn an der Platte (in Fahrtrichtung), mit Überdeckung quer dazu
    const touch = world.bodies.find((b) => {
      if (b.held || b.mag) return false;
      if (uy) {
        const gap = uy > 0 ? b.y - (head.y + head.h) : head.y - (b.y + b.h);
        return gap > -0.15 && gap < 0.08 && Math.min(b.x + b.w, head.x + head.w) - Math.max(b.x, head.x) > 0.05;
      }
      const gap = ux > 0 ? b.x - (head.x + head.w) : head.x - (b.x + b.w);
      return gap > -0.15 && gap < 0.08 && Math.min(b.y + b.h, head.y + head.h) - Math.max(b.y, head.y) > 0.05;
    });
    if (touch) { touch.mag = it.id; touch.magOff = [touch.x - head.x, touch.y - head.y]; touch.vx = 0; touch.vy = 0; }
  }
}

/** Draufsicht: Bänder schieben, was mit der Mitte auf ihnen liegt; sonst Stillstand; nichts fällt. */
function topStep(plant, world, out, h, fixed) {
  const belts = plantPlaced(plant, world).filter((it) => it.type === 'conveyor' && it.dir);
  for (const b of world.bodies) {
    if (b.held) continue;
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const belt = belts.find((c) => cx >= c.x && cx <= c.x + num(c.w, 8) && cy >= c.y && cy <= c.y + num(c.h, 3));
    let vx = 0;
    let vy = 0;
    if (belt) {
      const s = beltSpeed(belt, out);
      const v = sig(out, belt.out) ? s : sig(out, belt.rev) ? -s : 0;
      const [ux, uy] = unit(belt.dir);
      vx = ux * v;
      vy = uy * v;
    }
    b.vx = vx;
    b.vy = vy;
    const others = [...fixed, ...world.bodies.filter((o) => o !== b)];
    if (vx) {
      b.x += vx * h;
      for (const s of others) if (overlap(b, s)) b.x = vx > 0 ? s.x - b.w : s.x + s.w;
    }
    if (vy) {
      b.y += vy * h;
      for (const s of others) if (overlap(b, s)) b.y = vy > 0 ? s.y - b.h : s.y + s.h;
    }
  }
}

/** Eingänge aus der Anlage: Sensoren (mit Werkstoff, Öffner), Endlagen der Zylinder und Ausgänge der Logik. */
export function plantInputs(plant, world) {
  const inp = sensorInputs(plant, world);
  if (world?.im) for (const n of logicOutputs(plant)) if (n in world.im) inp[n] = world.im[n];
  return inp;
}

function sensorInputs(plant, world) {
  const inp = {};
  const set = (name, v) => {
    const n = String(name ?? '').trim();
    if (n) inp[n] = inp[n] || v ? 1 : 0;
  };
  for (const it of plantPlaced(plant, world)) {
    if (it.type === 'sensor') {
      const area = { x: num(it.x, 0), y: num(it.y, 0), w: num(it.w, 1), h: num(it.h, 1) };
      const hit = (world?.bodies || []).some((b) => overlap(b, area) && (!it.material || it.material === b.material));
      set(it.in, it.nc ? !hit : hit);
    } else if (it.type === 'cylinder') {
      const pos = cylPos(it, world);
      const stroke = Math.max(0.2, num(it.stroke, 4));
      if (it.home) set(it.home, pos <= 0.02);
      if (it.ext) set(it.ext, pos >= stroke - 0.02);
      if (it.press) set(it.press, (world?.press?.[it.id] || 0) >= Math.max(0, num(it.pressDelay, 2)) - 1e-9);
    } else if (it.type === 'gate') {
      const pos = gatePos(it, world);
      if (it.isClosed) set(it.isClosed, pos <= 0.02);
      if (it.isOpen) set(it.isOpen, pos >= Math.max(0, num(it.travel, 8)) - 0.02);
    } else if (it.type === 'poti') {
      const n = String(it.in ?? '').trim();
      if (n) inp[n] = potiValue(it, world);
    } else if (it.type === 'dial') {
      const n = String(it.in ?? '').trim();
      if (n) inp[n] = dialValue(it, world?.dial);
    } else if (it.type === 'temp') {
      const n = String(it.in ?? '').trim();
      if (n) inp[n] = tempValue(it, world);
    } else if (it.type === 'tank') {
      const st = tankState(it, world);
      for (const [n, v] of tankSignals(it, st)) if (n) set(n, v);
      const ln = String(it.level ?? '').trim();
      if (ln) inp[ln] = tankAnalog(it, st); // Analogwert: Zahl, nicht 0/1
    }
  }
  return inp;
}

/** Namen der Eingänge, die die Anlage selbst liefert (nicht über Taster der Tabelle). */
export function plantInputNames(plant) {
  const names = new Set();
  for (const it of plant?.items || []) {
    if (it.type === 'sensor' && it.in) names.add(String(it.in).trim());
    if (it.type === 'cylinder') { for (const k of ['home', 'ext', 'press']) if (it[k]) names.add(String(it[k]).trim()); }
    if (it.type === 'gate') { if (it.isOpen) names.add(String(it.isOpen).trim()); if (it.isClosed) names.add(String(it.isClosed).trim()); }
    if (it.type === 'tank') { for (const k of ['empty', 'mid', 'full', 'temp', 'level']) if (it[k]) names.add(String(it[k]).trim()); }
    if ((it.type === 'poti' || it.type === 'dial' || it.type === 'temp') && it.in) names.add(String(it.in).trim());
  }
  for (const n of logicOutputs(plant)) names.add(n);
  return names;
}

// ---------- Logik der Anlage (Rechenobjekte wie in PLC-Lab) ----------
export const LOGIC_OPS = ['and', 'or', 'xor', 'add', 'sub', 'mul', 'gt', 'ge', 'lt', 'le', 'eq', 'inrange', 'outrange', 'mov', 'bytes'];
const logicOutputs = (plant) => (plant?.logic || []).map((b) => String(b?.out ?? '').trim()).filter(Boolean);
const internalSet = (plant) => new Set((plant?.internal || []).map((n) => String(n).trim()));

/** Taktmerker: 1 in der ersten Hälfte jeder Periode (1/hz). */
function clockVal(c, t) {
  const hz = num(c?.hz, 1);
  return hz > 0 && ((t * hz) % 1) < 0.5 ? 1 : 0;
}

/**
 * Alle Signale für die Anlage: Ausgänge der SPS, Sensoren, Merker der Anlage (world.im) und Takte.
 * Ohne Logik, interne Merker und Takte bleibt es bei `out`.
 */
export function plantEnv(plant, world, out) {
  if (!plant?.logic?.length && !plant?.internal?.length && !plant?.clocks?.length) return out || {};
  const env = { ...(out || {}), ...(world ? sensorInputs(plant, world) : {}), ...(world?.im || {}) };
  for (const c of plant.clocks || []) if (c?.name) env[String(c.name).trim()] = clockVal(c, world?.t || 0);
  return env;
}

/** Ein Eingang eines Logikbausteins: Zahl, Signal oder „!Signal“. */
function logicIn(src, get) {
  let s = String(src ?? '').trim();
  if (!s) return null;
  let neg = false;
  while (s.startsWith('!')) { neg = !neg; s = s.slice(1).trim(); }
  const v = /^-?\d+(?:[.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : Number(get(s)) || 0;
  return neg ? (v ? 0 : 1) : v;
}

/** Wert eines Bausteins (vor dem Invertieren); undefined = nichts schreiben. */
export function logicEval(op, ins, prev) {
  const v = ins.filter((x) => x !== null);
  const [a = 0, b = 0, c = 0, d = 0] = ins.map((x) => x ?? 0);
  switch (op) {
    case 'and': return v.length && v.every((x) => x) ? 1 : 0;
    case 'or': return v.some((x) => x) ? 1 : 0;
    case 'xor': return v.filter((x) => x).length % 2;
    case 'add': return v.reduce((s, x) => s + x, 0);
    case 'sub': return v.length ? v.slice(1).reduce((s, x) => s - x, v[0]) : 0;
    case 'mul': return v.length ? v.reduce((s, x) => s * x, 1) : 0;
    case 'gt': return a > b ? 1 : 0;
    case 'ge': return a >= b ? 1 : 0;
    case 'lt': return a < b ? 1 : 0;
    case 'le': return a <= b ? 1 : 0;
    case 'eq': return a === b ? 1 : 0;
    case 'inrange': return a <= b && b <= c ? 1 : 0;
    case 'outrange': return a > b || b > c ? 1 : 0;
    case 'mov': return a ? b : prev;
    case 'bytes': return (((a & 255) << 24) | ((b & 255) << 16) | ((c & 255) << 8) | (d & 255)) >>> 0;
    default: return undefined;
  }
}

/** Logik der Anlage einmal durchrechnen (der Reihe nach – wie PLC-Lab je Zyklus). Schreibt world.im. */
export function plantLogic(plant, world, out) {
  if (!world || !plant?.logic?.length) return;
  world.im ||= {};
  const env = plantEnv(plant, world, out);
  const get = (n) => (n in world.im ? world.im[n] : env[n]);
  for (const blk of plant.logic) {
    const o = String(blk?.out ?? '').trim();
    if (!o || blk.off) continue;
    const ins = [0, 1, 2, 3].map((k) => logicIn(blk.in?.[k], get));
    let r = logicEval(blk.op, ins, world.im[o]);
    if (r === undefined) continue;
    if (blk.inv) r = r ? 0 : 1;
    world.im[o] = r;
  }
}

/** Interner Merker der Anlage (Taster mit internem Signal): setzen. */
export function plantSetInternal(world, name, v) {
  if (!world) return;
  (world.im ||= {})[String(name).trim()] = v ? 1 : 0;
}

/** Ist `name` ein Merker der Anlage (nicht in der Zuordnungstabelle)? */
export function plantIsInternal(plant, name) {
  return internalSet(plant).has(String(name ?? '').trim());
}

/** Eingänge der Anlage, die Zahlen liefern (Analogwerte, z. B. Füllstand eines Behälters). */
export function plantAnalogNames(plant) {
  const names = new Set();
  for (const it of plant?.items || []) {
    if (it.type === 'tank' && it.level) names.add(String(it.level).trim());
    if ((it.type === 'poti' || it.type === 'dial' || it.type === 'temp') && it.in) names.add(String(it.in).trim());
  }
  return names;
}

// ---------- Temperatursensor (Finger drauf) ----------
const tempAmbient = (it) => num(it.ambient, 22);
/** Temperatur des Sensors in °C (0,1 genau). */
export function tempValue(it, world) {
  const t = world?.temp2?.[it.id] ?? tempAmbient(it);
  return Math.round(t * 10) / 10;
}
/** Finger auf den Sensor (true) bzw. weg (false). */
export function plantHoldTemp(world, id, on) {
  if (!world) return;
  (world.tempHold ||= {})[id] = !!on;
}
/** Erwärmen (Finger, Zeitkonstante 6 s) bzw. Abkühlen auf die Raumtemperatur (15 s). */
function tempStep(it, world, h) {
  const map = (world.temp2 ||= {});
  const hold = !!world.tempHold?.[it.id];
  const t = map[it.id] ?? tempAmbient(it);
  const target = hold ? num(it.finger, 34) : tempAmbient(it);
  map[it.id] = t + (target - t) * (1 - Math.exp(-h / (hold ? 6 : 15)));
}

/** Vollausschlag eines Potis: max (Vorgabe 27648). */
export const potiMax = (it) => Math.max(1, num(it?.max, ANALOG_MAX));
/** Stellung eines Potis (0 … max): im Lauf world.poti, sonst der Startwert; ganze Zahlen, bei kleinem max 0,1 genau. */
export function potiValue(it, world) {
  const max = potiMax(it);
  const v = Math.max(0, Math.min(max, world?.poti?.[it.id] ?? num(it.value, 0)));
  return max >= 1000 ? Math.round(v) : Math.round(v * 10) / 10;
}
/** Poti im Lauf verstellen (Ziehen am Regler): Anteil 0 … 1. */
export function plantSetPoti(world, id, f, max = ANALOG_MAX) {
  if (!world) return;
  (world.poti ||= {})[id] = Math.max(0, Math.min(1, Number(f) || 0)) * max;
}

// ---------- Zahlensteller ----------
/** Stellen eines Zahlenstellers: 1 … 4 (höchstens 9999, passt in INT). */
export const dialDigits = (it) => Math.max(1, Math.min(4, Math.round(num(it?.digits, 2))));
/** Eingestellte Zahl; dial: { id: Wert } aus der Bedienung, sonst der Startwert. */
export function dialValue(it, dial) {
  return Math.max(0, Math.min(10 ** dialDigits(it) - 1, Math.round(num(dial?.[it.id], num(it.value, 0)))));
}
/** Eine Ziffer weiterdrehen (k = 0: Einer): 9 → 0 ohne Übertrag wie am echten Steller. */
export function dialTurn(it, dial, k, d) {
  const v = dialValue(it, dial);
  const p = 10 ** k;
  const z = Math.floor(v / p) % 10;
  return v + (((z + d + 10) % 10) - z) * p;
}

/**
 * Beispielanlage zur Grundeinstellung des SPS-Labors (S1, B0, B1, Y1, H1; Lichtschranke B2): Start legt
 * ein Teil vor den Zylinder, der schiebt es vom Tisch in den Behälter (Vernichter); ist er wieder
 * eingefahren (B0), legt der Erzeuger das nächste Teil nach.
 */
export function plantExample() {
  return {
    v: 2, w: 24, h: 12,
    items: [
      { id: 'p1', type: 'button', x: 1, y: 1, in: 'S1', label: 'Start' },
      { id: 'p2', type: 'lamp', x: 3.4, y: 1.1, out: 'H1', color: 'yellow', label: 'H1' },
      { id: 'p3', type: 'object', x: 1, y: 8, w: 9, h: 0.6, fixed: true, material: 'metal', color: '#94a3b8' },
      { id: 'p4', type: 'cylinder', x: 1, y: 6.4, dir: 'right', stroke: 4, speed: 4, out: 'Y1', ext: 'B1', home: 'B0' },
      { id: 'p5', type: 'object', x: 6.4, y: 6.2, w: 1.6, h: 1.8, material: 'plastic', color: '#f59e0b' },
      { id: 'p6', type: 'sensor', x: 6.2, y: 6.6, w: 2.5, h: 0.3, in: 'B2', kind: 'light' },
      { id: 'p7', type: 'destroyer', x: 9.6, y: 9.4, w: 3.4, h: 2.4 },
      { id: 'p8', type: 'creator', x: 6.1, y: 3.2, out: 'B0', object: { w: 1.6, h: 1.8, material: 'plastic', color: '#f59e0b' } },
    ],
  };
}

/**
 * Biegewerkzeug (Arbeitsblatt „Bending Machine“): MM1 spannt das Blech auf dem Tisch (doppeltwirkend,
 * QM11 aus / QM12 ein, BG11 oben / BG12 unten), MM2 biegt das überstehende Stück an der Tischkante ab
 * (einfachwirkend mit Feder, QM21, BG21 oben / BG22 unten). SF1 Start.
 */
export function plantBending() {
  return {
    v: 2, w: 18, h: 14,
    items: [
      { id: 'tisch', type: 'object', x: 4, y: 10, w: 11, h: 3, fixed: true, material: 'metal', color: '#9590c8' },
      { id: 'blech', type: 'object', x: 2.4, y: 9.8, w: 12, h: 0.2, material: 'metal', color: '#475569', bendable: true },
      { id: 'mm1', type: 'cylinder', x: 10, y: 4.6, dir: 'down', stroke: 2, speed: 3, out: 'QM11', ret: 'QM12', home: 'BG11', ext: 'BG12', label: 'MM1' },
      { id: 'mm2', type: 'cylinder', x: 2.6, y: 3, dir: 'down', stroke: 3.6, speed: 3, out: 'QM21', home: 'BG21', ext: 'BG22', label: 'MM2' },
      { id: 'sf1', type: 'button', x: 15.5, y: 1, in: 'SF1', label: 'SF1 Start' },
    ],
  };
}

/**
 * Torsteuerung (Arbeitsblatt „Gate Control“): Schiebetor mit Motor (QM1 auf, QM2 zu), Endlagen BG1 (auf)
 * und BG2 (zu) als Öffner, Druckleiste BG3 (Öffner) an der Vorderkante; Steuerpult mit SF1 Auf,
 * SF0 Stopp (Öffner), SF2 Zu, Wahlschalter SF3 (Tippen/Automatik, rastend) und Meldeleuchte PF1.
 */
export function plantGate() {
  return {
    v: 2, w: 26, h: 14,
    items: [
      { id: 'tor', type: 'gate', x: 11, y: 2.5, w: 9, h: 4.3, travel: 8.5, speed: 2.5, open: 'QM1', close: 'QM2', isOpen: 'BG1', isClosed: 'BG2', bar: 'BG3' },
      { id: 'wl', type: 'object', x: 0.5, y: 1.5, w: 4.5, h: 5.3, fixed: true, look: 'wall', color: '#f3dcc8' },
      { id: 'wr', type: 'object', x: 21, y: 1.5, w: 4.5, h: 5.3, fixed: true, look: 'wall', color: '#f3dcc8' },
      { id: 'pult', type: 'object', x: 9, y: 9.4, w: 11, h: 4, fixed: true, color: '#e5e7eb' },
      { id: 'sf3', type: 'button', x: 9.6, y: 10.2, in: 'SF3', label: 'SF3 Tipp/Auto' },
      { id: 'sf1', type: 'button', x: 13.2, y: 10.2, in: 'SF1', label: 'SF1 Auf' },
      { id: 'sf0', type: 'button', x: 15.6, y: 10.2, in: 'SF0', label: 'SF0 Stopp' },
      { id: 'sf2', type: 'button', x: 18, y: 10.2, in: 'SF2', label: 'SF2 Zu' },
      { id: 'pf1', type: 'lamp', x: 22, y: 10.3, out: 'PF1', color: 'yellow', label: 'PF1' },
    ],
  };
}

/**
 * Bördelvorrichtung (Arbeitsblatt „Flanging Device“): Rohr zwischen Spannbacke und MM1 (spannen),
 * MM2 trägt den Anschlag (Grundstellung ausgefahren), MM3 drückt die Bördelformen herab, MM4 sitzt auf
 * MM3 und wechselt die Form. BG1 meldet das Rohr; Rohr einlegen (Erzeuger) und entnehmen durch Antippen.
 */
export function plantFlanging() {
  const tube = { w: 1.2, h: 8.3, material: 'metal', color: '#64748b', pick: true };
  return {
    v: 2, w: 19, h: 15.5,
    items: [
      { id: 'sf1', type: 'button', x: 1, y: 1, in: 'SF1', label: 'SF1' },
      { id: 'init', type: 'button', x: 3, y: 1, in: 'INIT', label: 'INIT' },
      { id: 'pf1', type: 'lamp', x: 5.4, y: 1, out: 'PF1', color: 'yellow', label: 'PF1' },
      { id: 'basis', type: 'object', x: 6, y: 14, w: 9, h: 0.8, fixed: true, color: '#94a3b8' },
      { id: 'backe', type: 'object', x: 8.4, y: 9.5, w: 1, h: 4.5, fixed: true, color: '#1f2937' },
      { id: 'rohr', type: 'object', x: 9.4, y: 5.7, ...tube },
      { id: 'bg1', type: 'sensor', x: 10.4, y: 12.8, w: 0.6, h: 0.8, in: 'BG1', kind: 'prox' },
      { id: 'mm1', type: 'cylinder', x: 12.5, y: 11.25, dir: 'left', stroke: 1.5, speed: 2, out: 'QM11', ret: 'QM12', home: 'BG11', ext: 'BG12', label: 'MM1' },
      { id: 'mm2', type: 'cylinder', x: 2.4, y: 5, dir: 'right', stroke: 3, speed: 2, startExt: true, plate: 0.4, plateThick: 1.5, out: 'QM22', ret: 'QM21', home: 'BG21', ext: 'BG22', label: 'MM2 Anschlag' },
      { id: 'mm3', type: 'cylinder', x: 9.5, y: 1.7, dir: 'down', stroke: 1.2, speed: 1.5, out: 'QM31', home: 'BG31', ext: 'BG32', label: 'MM3' },
      // Werkzeugbild als Kolbenplatte: Stempel 1 in Grundstellung, Stempel 2 ausgefahren über der Rohrmitte.
      { id: 'mm4', type: 'cylinder', x: 12.752, y: 3.8, dir: 'left', stroke: 1.4, speed: 1.5, mount: 'mm3', plate: 0.8, plateThick: 3.3, out: 'QM41', ret: 'QM42', home: 'BG41', ext: 'BG42', label: 'MM4 Bördelformen', plateImg: IMG_FLANGING_TOOL },
      { id: 'neu', type: 'creator', x: 15.5, y: 9, manual: true, label: 'Rohr einlegen', place: { x: 9.4, y: 5.7 }, object: tube },
    ],
  };
}

/**
 * Härteprüfanlage für Felgen (Abitur Mechatronik 2021/22, Aufgabe 3) in der Draufsicht: Band MA1 (QA1)
 * bringt Felgen von oben; Lichtschranke BG7 (Öffner, 0 = Felge auf Höhe der Prüfstation); MM1 schiebt die
 * Felge auf die Prüfstation (BG1/BG2, MB1/MB2), Stifte BG8/BG9 erkennen sie dort; Prüfzylinder MM2
 * (BG3/BG4, MB3/MB4) drückt von oben, BG10 meldet nach 2 s den Prüfdruck; MM3 schiebt zurück (BG5/BG6,
 * MB5 mit Feder). Bedienfeld: SF0 Hauptschalter (rastend), SF1 Start, Ampel PF1 rot, PF2 gelb, PF3 grün.
 */
export function plantRimTest() {
  const rim = { w: 3.6, h: 3.6, material: 'metal', look: 'rim', color: '#cbd5e1', pick: true };
  return {
    v: 2, view: 'top', w: 24, h: 18,
    items: [
      { id: 'station', type: 'object', x: 5.4, y: 6.8, w: 5.4, h: 5.4, fixed: true, deco: true, color: '#e2e8f0', label: 'Prüfstation' },
      { id: 'pult', type: 'object', x: 17.4, y: 0.6, w: 6.2, h: 6.6, fixed: true, deco: true, color: '#f1f5f9', label: 'Bedienfeld' },
      { id: 'band', type: 'conveyor', dir: 'down', x: 11, y: 0.4, w: 4, h: 17.2, out: 'QA1', speed: 2, label: 'MA1' },
      { id: 'felge', type: 'object', x: 11.2, y: 0.8, ...rim },
      { id: 'bg7', type: 'sensor', kind: 'light', x: 10.8, y: 11.25, w: 4.4, h: 0.15, in: 'BG7' },
      { id: 'bg8', type: 'sensor', kind: 'prox', x: 6.5, y: 8.1, w: 0.5, h: 0.5, in: 'BG8' },
      { id: 'bg9', type: 'sensor', kind: 'prox', x: 6.5, y: 10.4, w: 0.5, h: 0.5, in: 'BG9' },
      { id: 'mm1', type: 'cylinder', x: 15.6, y: 9, dir: 'left', stroke: 5, speed: 3, out: 'MB1', ret: 'MB2', home: 'BG1', ext: 'BG2', label: 'MM1' },
      { id: 'mm3', type: 'cylinder', x: 0.4, y: 9, dir: 'right', stroke: 4.8, speed: 3, out: 'MB5', home: 'BG5', ext: 'BG6', label: 'MM3' },
      { id: 'mm2', type: 'cylinder', x: 4.4, y: 1.4, dir: 'down', stroke: 2, speed: 1.5, ghost: true, out: 'MB3', ret: 'MB4', home: 'BG3', ext: 'BG4', press: 'BG10', pressDelay: 2, label: 'MM2 Prüfzylinder' },
      { id: 'sf0', type: 'button', x: 17.9, y: 1.6, in: 'SF0', label: 'SF0 EIN' },
      { id: 'sf1', type: 'button', x: 20, y: 1.6, in: 'SF1', label: 'SF1 Start' },
      { id: 'pf1', type: 'lamp', x: 22.1, y: 1.2, out: 'PF1', color: 'red', label: 'PF1' },
      { id: 'pf2', type: 'lamp', x: 22.1, y: 3, out: 'PF2', color: 'yellow', label: 'PF2' },
      { id: 'pf3', type: 'lamp', x: 22.1, y: 4.8, out: 'PF3', color: 'green', label: 'PF3' },
      { id: 'auflegen', type: 'creator', x: 6.8, y: 2.4, manual: true, label: 'Felge auflegen', place: { x: 11.2, y: 0.8 }, object: rim },
      { id: 'ab', type: 'destroyer', x: 11, y: 16.2, w: 4, h: 1.4 },
    ],
  };
}

/**
 * Mischbehälter (Arbeitsblatt „Mischbehälter“, PLC-Lab): Zulauf Q1 bis 25 %, Zulauf Q2 bis 50 %, dann
 * Heizung Q4 und Rührwerk Q5 bis xTemp, Rührwerk noch 10 s, Ablass Q3 bis B1 leer. Füllstand analog
 * iFuellstand (0 … 27648 wie IW200), B3 meldet voll mit 0 (Öffner). RESET initialisiert die Kette.
 */
export function plantMixer() {
  return {
    v: 2, w: 17, h: 15,
    items: [
      { id: 'pult', type: 'object', x: 0.4, y: 4.4, w: 3.6, h: 6.2, fixed: true, deco: true, color: '#f1f5f9', label: 'Bedienfeld' },
      { id: 's1', type: 'button', x: 1.5, y: 5.6, in: 'S1', label: 'S1 Start' },
      { id: 'reset', type: 'button', x: 1.5, y: 8.2, in: 'RESET', label: 'RESET' },
      { id: 'tank', type: 'tank', x: 4.6, y: 0.4, w: 11, h: 14.2, in1: 'Q1', in2: 'Q2', drain: 'Q3', heat: 'Q4', stir: 'Q5',
        empty: 'B1', mid: 'B2', full: 'B3', temp: 'xTemp', level: 'iFuellstand', levelMax: 27648,
        rate: 0.05, drainRate: 0.1, midAt: 0.5, fullAt: 0.95, tempTarget: 60, heatRate: 5, label: 'Mischbehälter' },
    ],
  };
}

/**
 * Beispielanlagen mit den Einträgen der Zuordnungstabelle, die sie brauchen:
 * [Art, Symbol, Beschreibung, Kontakt (NO/NC/latch), Adresse].
 */
export const PLANT_EXAMPLES = [
  { key: 'press', label: 'Zylinder schiebt Teile', make: plantExample, io: [
    ['in', 'S1', 'Start-Taster'], ['in', 'B0', 'Zylinder eingefahren'], ['in', 'B1', 'Zylinder ausgefahren'], ['in', 'B2', 'Lichtschranke Teil da'],
    ['out', 'Y1', 'Zylinder ausfahren'], ['out', 'H1', 'Meldeleuchte']] },
  { key: 'bend', label: 'Biegewerkzeug', make: plantBending, io: [
    ['in', 'SF1', 'Start-Taster'], ['in', 'BG11', 'MM1 eingefahren (oben)'], ['in', 'BG12', 'MM1 ausgefahren (Blech gespannt)'],
    ['in', 'BG21', 'MM2 eingefahren (oben)'], ['in', 'BG22', 'MM2 ausgefahren (Blech gebogen)'],
    ['out', 'QM11', 'MM1 ausfahren (Ventil 1 Spule 1)'], ['out', 'QM12', 'MM1 einfahren (Ventil 1 Spule 2)'], ['out', 'QM21', 'MM2 ausfahren (Ventil 2 Spule 1)']] },
  { key: 'gate', label: 'Torsteuerung', make: plantGate, io: [
    ['in', 'SF0', 'Taster Stopp', 'NC', '%I0.0'], ['in', 'SF1', 'Taster Tor auf', 'NO', '%I0.1'], ['in', 'SF2', 'Taster Tor zu', 'NO', '%I0.2'],
    ['in', 'BG1', 'Tor ist offen (0 = offen)', 'NC', '%I0.3'], ['in', 'BG2', 'Tor ist zu (0 = zu)', 'NC', '%I0.4'],
    ['in', 'SF3', 'Wahlschalter Tippen/Automatik (1 = Automatik)', 'latch', '%I0.5'], ['in', 'BG3', 'Druckleiste (0 = betätigt)', 'NC', '%I0.6'],
    ['out', 'QM1', 'Schütz Tor auf (Rechtslauf)', '', '%Q0.0'], ['out', 'QM2', 'Schütz Tor zu (Linkslauf)', '', '%Q0.1'], ['out', 'PF1', 'Meldeleuchte Tor fährt', '', '%Q0.2']] },
  { key: 'flange', label: 'Bördelvorrichtung', make: plantFlanging, io: [
    ['in', 'INIT', 'Kette initialisieren', 'NO', '%I0.0'], ['in', 'SF1', 'Start', 'NO', '%I0.1'], ['in', 'BG1', 'Rohr vorhanden', 'NO', '%I0.2'],
    ['in', 'BG11', 'MM1 eingefahren (Grundstellung)', 'NO', '%I0.3'], ['in', 'BG12', 'MM1 ausgefahren (Rohr gespannt)', 'NO', '%I0.4'],
    ['in', 'BG21', 'MM2 eingefahren (Arbeitsstellung)', 'NO', '%I0.5'], ['in', 'BG22', 'MM2 ausgefahren (Grundstellung)', 'NO', '%I0.6'],
    ['in', 'BG31', 'MM3 eingefahren (Grundstellung)', 'NO', '%I0.7'], ['in', 'BG32', 'MM3 ausgefahren (Arbeitsstellung)', 'NO', '%I1.0'],
    ['in', 'BG41', 'MM4 eingefahren (Grundstellung)', 'NO', '%I1.1'], ['in', 'BG42', 'MM4 ausgefahren (Arbeitsstellung)', 'NO', '%I1.2'],
    ['out', 'PF1', 'Meldeleuchte Bördelvorgang aktiv', '', '%Q0.0'], ['out', 'QM11', 'MM1 vor (spannen)', '', '%Q0.1'], ['out', 'QM12', 'MM1 zurück', '', '%Q0.2'],
    ['out', 'QM21', 'MM2 zurück (Anschlag weg)', '', '%Q0.3'], ['out', 'QM22', 'MM2 vor (Anschlag)', '', '%Q0.4'], ['out', 'QM31', 'MM3 vor (bördeln)', '', '%Q0.5'],
    ['out', 'QM41', 'MM4 vor (Formwechsel)', '', '%Q0.6'], ['out', 'QM42', 'MM4 zurück', '', '%Q0.7'],
    ['tim', 'tonT1', 'Bördelzeit 1 (T#3s)'], ['tim', 'tonT2', 'Bördelzeit 2 (T#5s)']], init: 'INIT' },
  { key: 'mixer', label: 'Mischbehälter', make: plantMixer, io: [
    ['in', 'S1', 'Start-Taste (S1 = 1)', 'NO', '%I0.0'], ['in', 'B1', 'Leermeldung Behälter (B1 = 1: leer)', 'NO', '%I0.1'],
    ['in', 'B2', 'Behälter Niveau 2 (B2 = 1: 50 % erreicht)', 'NO', '%I0.2'], ['in', 'B3', 'Vollmeldung Behälter (B3 = 0: voll)', 'NC', '%I0.3'],
    ['in', 'xTemp', 'Mischtemperatur erreicht (xTemp = 1)', 'NO', '%I0.4'], ['in', 'RESET', 'RESET (RESET = 1: rücksetzen)', 'NO', '%I0.7'],
    ['in', 'iFuellstand', 'Füllstand INT: 0 (leer) … 27648 (voll)', 'NO', '%IW200'],
    ['out', 'Q1', 'Ventil 1 (Q1 = 1: offen)', '', '%Q0.1'], ['out', 'Q2', 'Ventil 2 (Q2 = 1: offen)', '', '%Q0.2'],
    ['out', 'Q3', 'Ablassventil Mischprodukt (Q3 = 1: offen)', '', '%Q0.3'], ['out', 'Q4', 'Heizung (Q4 = 1: ein)', '', '%Q0.5'],
    ['out', 'Q5', 'Rührwerk (Q5 = 1: Motor läuft)', '', '%Q0.6'],
    ['tim', 'tonT1', 'Nachlaufzeit Rührwerk (T#10s)']], init: 'RESET' },
  { key: 'rimtest', label: 'Härteprüfanlage für Felgen', make: plantRimTest, io: [
    ['in', 'SF0', 'Hauptschalter EIN (SF0 = 1)', 'latch', '%I0.0'], ['in', 'SF1', 'Startschalter Felgenhärteprüfung (SF1 = 1)', 'NO', '%I0.1'],
    ['in', 'BG1', 'MM1 ist eingefahren (BG1 = 1)', 'NO', '%I0.2'], ['in', 'BG2', 'MM1 ist ausgefahren (BG2 = 1)', 'NO', '%I0.3'],
    ['in', 'BG3', 'Prüfzylinder MM2 ist eingefahren (BG3 = 1)', 'NO', '%I0.4'], ['in', 'BG4', 'Prüfzylinder MM2 ist ausgefahren (BG4 = 1)', 'NO', '%I0.5'],
    ['in', 'BG5', 'MM3 ist eingefahren (BG5 = 1)', 'NO', '%I0.6'], ['in', 'BG6', 'MM3 ist ausgefahren (BG6 = 1)', 'NO', '%I0.7'],
    ['in', 'BG7', 'Felge auf Höhe der Prüfstation (BG7 = 0)', 'NC', '%I1.0'], ['in', 'BG8', 'Stift 1 erkennt Felge auf Prüfposition (BG8 = 1)', 'NO', '%I1.1'],
    ['in', 'BG9', 'Stift 2 erkennt Felge auf Prüfposition (BG9 = 1)', 'NO', '%I1.2'], ['in', 'BG10', 'Prüfdruck erreicht (BG10 = 1)', 'NO', '%I1.3'],
    ['out', 'PF1', 'Meldeleuchte ROT', '', '%Q0.0'], ['out', 'PF2', 'Meldeleuchte GELB', '', '%Q0.1'], ['out', 'PF3', 'Meldeleuchte GRÜN', '', '%Q0.2'],
    ['out', 'QA1', 'Schütz Förderband MA1 ein', '', '%Q0.3'], ['out', 'MB1', 'MM1 fährt aus', '', '%Q0.4'], ['out', 'MB2', 'MM1 fährt ein', '', '%Q0.5'],
    ['out', 'MB3', 'Prüfzylinder MM2 fährt aus', '', '%Q0.6'], ['out', 'MB4', 'Prüfzylinder MM2 fährt ein', '', '%Q0.7'],
    ['out', 'MB5', 'MM3 fährt aus (Federrückstellung)', '', '%Q1.0'],
    ['tim', 'tonT1', 'Prüfzeit (T#30s)']] },
];

/** Welche Felder eines Elements Symbole der Zuordnungstabelle tragen (und welcher Art). */
export const PLANT_SIGNALS = {
  button: [['in', 'in'], ['lamp', 'out']],
  lamp: [['out', 'out']],
  conveyor: [['out', 'out'], ['rev', 'out'], ['speedVar', 'any']],
  object: [['lit', 'any']],
  cylinder: [['out', 'out'], ['ret', 'out'], ['ext', 'in'], ['home', 'in'], ['press', 'in'], ['clamp', 'out']],
  sensor: [['in', 'in']],
  creator: [['out', 'any']],
  gate: [['open', 'out'], ['close', 'out'], ['isOpen', 'in'], ['isClosed', 'in'], ['bar', 'in']],
  tank: [['in1', 'out'], ['in2', 'out'], ['drain', 'out'], ['heat', 'out'], ['stir', 'out'], ['reset', 'any'], ['empty', 'in'], ['mid', 'in'], ['full', 'in'], ['temp', 'in'], ['level', 'in']],
  poti: [['in', 'in']],
  dial: [['in', 'in']],
  temp: [['in', 'in']],
  leds: [], // Ausgänge über ihre Adressen (Q0.0 … Q0.7)
  lcd: [], // Namen stecken in den Platzhaltern der Zeilen (lcdNames)
};

/** Symbole, die die Anlage verwendet: Name → { kind: 'in'|'out'|'any', uses: [{ it, key }] }. */
export function plantSymbols(plant) {
  const out = new Map();
  const internal = internalSet(plant);
  const clocks = new Set((plant?.clocks || []).map((c) => String(c?.name ?? '').trim()));
  for (const it of plant?.items || []) {
    for (const [key, kind] of PLANT_SIGNALS[it.type] || []) {
      const n = String(it[key] ?? '').trim();
      if (!n) continue;
      if (internal.has(n)) continue; // Merker der Anlage: nicht in der Tabelle
      if (!out.has(n)) out.set(n, { kind, uses: [] });
      out.get(n).uses.push({ it, key });
    }
    if (it.type === 'lcd') {
      (it.lines || []).forEach((line, k) => {
        for (const n of lcdNames(line)) {
          if (internal.has(n) || clocks.has(n)) continue;
          if (!out.has(n)) out.set(n, { kind: 'any', uses: [] });
          out.get(n).uses.push({ it, key: `line${k}`, lcd: true });
        }
      });
    }
  }
  // Logik: Eingänge lesen Ausgänge/Eingänge der SPS, Ausgänge schreiben Eingänge der SPS
  for (const blk of plant?.logic || []) {
    for (const [n0, kind, key] of [...(blk.in || []).map((x, k) => [x, 'any', `in${k}`]), [blk.out, 'in', 'out']]) {
      const n = String(n0 ?? '').trim().replace(/^!+/, '');
      if (!n || /^-?\d+(?:[.,]\d+)?$/.test(n) || internal.has(n) || clocks.has(n)) continue;
      if (!out.has(n)) out.set(n, { kind, uses: [] });
      out.get(n).uses.push({ it: blk, key, logic: true });
    }
  }
  return out;
}

/** Ein Symbol in der ganzen Anlage umbenennen (z. B. SF1 → xSF1). */
export function plantRename(plant, from, to) {
  const f = String(from).trim();
  for (const { it, key, logic, lcd } of plantSymbols(plant).get(f)?.uses || []) {
    if (lcd) {
      const k = Number(key.slice(4));
      it.lines[k] = String(it.lines[k] ?? '').replace(LCD_SLOT, (all, inner) => (lcdSlot(inner).name === f ? `{${inner.replace(/^(\s*)[^?:]*?(\s*)(?=[?:]|$)/, `$1${to}$2`)}}` : all));
      continue;
    }
    if (!logic) { it[key] = to; continue; }
    if (key === 'out') it.out = to;
    else { const k = Number(key.slice(2)); it.in[k] = String(it.in[k]).replace(/^(!*).*$/, `$1${to}`); }
  }
}

/**
 * Vorhandener Name in der Tabelle, der zu `name` passt: gleich, mit vorangestelltem x (xSF1 für SF1,
 * wie in TIA/IEC üblich für BOOL) oder ohne es; Groß-/Kleinschreibung egal. Sonst null.
 */
export function symbolAlias(name, names) {
  const n = String(name ?? '').trim();
  if (!n) return null;
  const low = n.toLowerCase();
  const list = [...names].map((x) => String(x ?? '').trim()).filter(Boolean);
  return list.find((x) => x === n)
    || list.find((x) => x.toLowerCase() === low)
    || list.find((x) => x.toLowerCase() === `x${low}`)
    || (low.startsWith('x') ? list.find((x) => x.toLowerCase() === low.slice(1)) : null)
    || null;
}

// ==================== Bild der Anlage ====================

const r3 = (v) => Math.round(v * 1000) / 1000;
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = 'font-family="Liberation Sans, Arial, sans-serif"';
export const MAT_COLOR = { metal: '#9ca3af', plastic: '#f59e0b', wood: '#b7791f' };
const LAMP_COLOR = { yellow: '#facc15', red: '#ef4444', green: '#22c55e', blue: '#3b82f6', white: '#f8fafc' };

/**
 * Bild der Anlage (Bildschirm und Druck): { w, h, defs, body } in Rastereinheiten.
 * opts: world (Lauf) oder null (Stand), vars (Ausgänge), io (Zuordnungstabelle), pressed (Taster je io.id),
 * edit (Aufbauen: Auswahl), sel, print (ohne Raster, Schraffur und gestrichelte Endlagen).
 */
export function plantSvgParts(p, { world = null, vars = {}, io = [], pressed = {}, edit = false, sel = null, print = false, hw = null, dial = world?.dial } = {}) {
  const fromHw = (n) => !!(n && hw && hw.has(String(n).trim())); // Wert kommt von der Hardware (🔌)
  /** Zahl vom Board (hw: Map Name → Wert) – sonst der Wert der Steuerung; auch im Stopp. undefined = keiner. */
  const hwNum = (n) => {
    const k = String(n ?? '').trim();
    const a = hw?.get?.(k);
    if (typeof a === 'number' && Number.isFinite(a)) return a;
    return typeof env[k] === 'number' && Number.isFinite(env[k]) ? env[k] : undefined;
  };
  const ioByName = (n) => io.find((x) => n && String(x.name ?? '').trim() === String(n).trim()) || null;
  const W = p.w || 24;
  const H = p.h || 12;
  const inp = world ? plantInputs(p, world) : {};
  const env = world ? plantEnv(p, world, vars) : vars;
  const on = (n) => !!(n && env[String(n).trim()]);
  const listMode = p.order === 'list';
  const defs = print ? '' : `<pattern id="pg" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#e5e7eb" stroke-width="0.02"/></pattern>`
    + '<pattern id="ph" width="0.4" height="0.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="0.4" stroke="#64748b" stroke-width="0.08"/></pattern>';
  let o = `<rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>`;
  o += print ? `<rect x="0.02" y="0.02" width="${W - 0.04}" height="${H - 0.04}" fill="none" stroke="#94a3b8" stroke-width="0.04"/>` : `<rect x="0" y="0" width="${W}" height="${H}" fill="url(#pg)"/>`;
  const txt = (x, y, s, size = 0.4, fill = '#334155', anchor = 'middle') => `<text x="${r3(x)}" y="${r3(y)}" font-size="${size}" ${FONT} fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`;
  const items = plantPlaced(p, world);
  // Zuerst Flächen und Geräte, dann Werkstücke, dann Sensoren (Strahl über allem)
  const order = { destroyer: 0, creator: 1, gate: 1.5, tank: 1.8, object: 2, conveyor: 3, cylinder: 4, lamp: 5, lcd: 5, leds: 5, temp: 5, poti: 6, dial: 6, button: 6, sensor: 8 };
  const rank = (it) => (it.type === 'object' && it.mount ? 4.5 : it.type === 'object' && it.deco ? -1 : it.type === 'conveyor' && it.dir ? -0.5 : order[it.type] ?? 5);
  const parts = []; // [Ebene, Reihenfolge, SVG]
  const clampNotes = []; // Zylinder, die gegen ihre Klemmung fahren sollen
  const sorted = listMode ? items.map((it, k) => [it, k]).sort((a, b) => num(a[0].z, 0) - num(b[0].z, 0) || a[1] - b[1]).map(([it]) => it)
    : [...items].sort((a, b) => rank(a) - rank(b));
  for (const it of sorted) {
    if (it.type === 'object' && !it.fixed && world) continue; // beweglich: während des Laufs aus der Physik
    if (it.type === 'sensor' && !(listMode && it.look === 'solid')) continue;
    if (it.type === 'cylinder' && world?.clamped?.[it.id]) clampNotes.push(it);
    if (it.type === 'cylinder' && it.look === 'hidden' && (print || !edit)) continue; // Teile hängen daran
    const { w, h: hh } = plantSize(it);
    const x = it.x || 0;
    const y = it.y || 0;
    let g = '';
    switch (it.type) {
      case 'button': {
        const io = ioByName(it.in);
        const lit = on(it.lamp);
        const down = !!(io && pressed[io.id]) || (!io && on(it.in));
        if (it.look === 'win') {
          g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="0.04" fill="${down ? '#bfdbfe' : '#e1f0ef'}" stroke="${down ? '#2563eb' : '#7a9a99'}" stroke-width="0.04"/>`;
          g += txt(x + w / 2, y + hh / 2 + 0.11, it.label || it.in || 'Taster', Math.min(0.32, hh * 0.5), '#1e293b');
          break;
        }
        if (it.look === 'round' || it.look === 'selector') {
          const r = Math.min(w, hh) / 2;
          const cx = x + w / 2;
          const cy = y + hh / 2;
          if (it.look === 'selector') {
            g += `<circle cx="${r3(cx)}" cy="${r3(cy)}" r="${r3(r * 0.9)}" fill="#f1f5f9" stroke="#64748b" stroke-width="0.04"/>`;
            const a = down ? Math.PI / 4 : -Math.PI / 4;
            g += `<line x1="${r3(cx - Math.sin(a) * r * 0.7)}" y1="${r3(cy + Math.cos(a) * r * 0.7)}" x2="${r3(cx + Math.sin(a) * r * 0.7)}" y2="${r3(cy - Math.cos(a) * r * 0.7)}" stroke="#334155" stroke-width="${r3(r * 0.25)}" stroke-linecap="round"/>`;
            break;
          }
          const fill = lit && it.litColor ? it.litColor : it.color || '#94a3b8';
          g += `<circle cx="${r3(cx)}" cy="${r3(cy)}" r="${r3(r)}" fill="#cbd5e1" stroke="#64748b" stroke-width="0.04"/>`;
          if (it.ring) g += `<circle cx="${r3(cx)}" cy="${r3(cy)}" r="${r3(r * 0.92)}" fill="${it.ring}"/>`;
          g += `<circle cx="${r3(cx)}" cy="${r3(cy)}" r="${r3(r * (down ? 0.66 : 0.72))}" fill="${fill}" stroke="#334155" stroke-width="0.03"${lit ? ' filter="drop-shadow(0 0 0.15px #ffffff)"' : ''}/>`;
          g += txt(cx, cy + 0.1, it.label || '', Math.min(0.3, r * 0.5), '#1e293b');
          break;
        }
        const ring = io?.contact === 'NC' ? '#dc2626' : io?.contact === 'latch' ? '#2563eb' : '#16a34a';
        g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="0.15" fill="#e2e8f0" stroke="#475569" stroke-width="0.04"/>`;
        g += `<circle cx="${r3(x + w / 2)}" cy="${r3(y + hh / 2)}" r="${down ? 0.45 : 0.5}" fill="${lit ? '#fde047' : down ? '#94a3b8' : '#f8fafc'}" stroke="${ring}" stroke-width="0.12"${lit ? ' filter="drop-shadow(0 0 0.2px #facc15)"' : ''}/>`;
        g += txt(x + w / 2, y + hh + 0.45, it.label || it.in || 'Taster', 0.36);
        break;
      }
      case 'lamp': {
        const b = lampLevel(it, env);
        const lit = b > 0;
        if (it.look === 'plc') {
          const fill = it.dim ? mixHex(it.color0 || '#d5d5d5', it.litColor || LAMP_COLOR[it.color] || '#facc15', b) : lit ? it.litColor || LAMP_COLOR[it.color] || '#facc15' : it.color0 || '#d5d5d5';
          g += it.shape === 'round'
            ? `<circle cx="${r3(x + w / 2)}" cy="${r3(y + hh / 2)}" r="${r3(Math.min(w, hh) / 2)}" fill="${fill}" stroke="#475569" stroke-width="0.03"/>`
            : `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="0.06" fill="${fill}" stroke="#94a3b8" stroke-width="0.04"/>`;
          // Leuchtet: heller Kern und Schein (wie die Meldeleuchte in PLC-Lab)
          if (lit) {
            g += `<rect x="${r3(x - 0.12)}" y="${r3(y - 0.12)}" width="${r3(w + 0.24)}" height="${r3(hh + 0.24)}" rx="0.15" fill="none" stroke="${fill}" stroke-width="0.1" opacity="0.5"/>`;
            g += `<ellipse cx="${r3(x + w / 2)}" cy="${r3(y + hh / 2)}" rx="${r3(w * 0.3)}" ry="${r3(hh * 0.3)}" fill="#ffffff" opacity="0.55"/>`;
          }
          if (it.label) g += txt(x + w / 2, y + hh / 2 + 0.1, it.label, Math.min(0.3, hh * 0.4), '#1e293b');
          break;
        }
        const col = LAMP_COLOR[it.color] || '#facc15';
        g += `<circle cx="${r3(x + w / 2)}" cy="${r3(y + hh / 2)}" r="0.55" fill="${mixHex('#cbd5e1', col, b)}" stroke="#334155" stroke-width="0.05"/>`;
        if (lit) g += `<circle cx="${r3(x + w / 2)}" cy="${r3(y + hh / 2)}" r="0.8" fill="none" stroke="${col}" stroke-width="0.08" opacity="${r3(0.6 * b)}"/>`;
        if (it.dim && b > 0) g += `<circle cx="${r3(x + w / 2)}" cy="${r3(y + hh / 2)}" r="${r3(0.6 + 0.5 * b)}" fill="${col}" opacity="${r3(0.25 * b)}"/>`;
        g += `<path d="M${r3(x + w / 2 - 0.3)} ${r3(y + hh / 2 - 0.3)}l0.6 0.6M${r3(x + w / 2 + 0.3)} ${r3(y + hh / 2 - 0.3)}l-0.6 0.6" stroke="#334155" stroke-width="0.05"/>`;
        g += txt(x + w / 2, y + hh + 0.45, it.label || it.out || 'Lampe', 0.36);
        break;
      }
      case 'conveyor': {
        const v = on(it.out) ? 1 : on(it.rev) ? -1 : 0;
        if (it.look === 'plain') {
          g += `<rect x="${x}" y="${y}" width="${w}" height="${r3(num(it.h, hh))}" fill="${it.color || '#808080'}"/>`;
          break;
        }
        const shift = world ? -(world.t * Math.abs(it.speed || 3) * v) % 0.8 : 0;
        if (it.dir) {
          // Draufsicht: Bandfläche mit Querleisten, die in Laufrichtung wandern
          const vert = it.dir === 'up' || it.dir === 'down';
          const sgn = it.dir === 'up' || it.dir === 'left' ? -1 : 1;
          const off = world ? ((world.t * Math.abs(it.speed || 3) * v * sgn) % 1 + 1) % 1 : 0;
          g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="#64748b" stroke="#334155" stroke-width="0.05"/>`;
          const len = vert ? hh : w;
          for (let k = off; k < len; k += 1) {
            g += vert ? `<line x1="${r3(x + 0.1)}" y1="${r3(y + k)}" x2="${r3(x + w - 0.1)}" y2="${r3(y + k)}" stroke="${v ? '#86efac' : '#94a3b8'}" stroke-width="0.06"/>`
              : `<line x1="${r3(x + k)}" y1="${r3(y + 0.1)}" x2="${r3(x + k)}" y2="${r3(y + hh - 0.1)}" stroke="${v ? '#86efac' : '#94a3b8'}" stroke-width="0.06"/>`;
          }
          const ar = { down: '↓', up: '↑', left: '←', right: '→' }[it.dir];
          g += txt(vert ? x + w + 0.2 : x + w / 2, vert ? y + 0.6 : y - 0.2, `${it.label || it.out || 'Band'} ${ar}`, 0.36, v ? '#15803d' : '#334155', vert ? 'start' : 'middle');
          break;
        }
        g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="${hh / 2}" fill="#475569"/>`;
        g += `<line x1="${r3(x + hh / 2)}" y1="${r3(y + 0.06)}" x2="${r3(x + w - hh / 2)}" y2="${r3(y + 0.06)}" stroke="${v ? '#22c55e' : '#cbd5e1'}" stroke-width="0.1" stroke-dasharray="0.4 0.4" stroke-dashoffset="${r3(shift)}"/>`;
        for (const cx of [x + hh / 2, x + w - hh / 2]) g += `<circle cx="${r3(cx)}" cy="${r3(y + hh / 2)}" r="${r3(hh / 2 - 0.1)}" fill="#94a3b8"/>`;
        g += txt(x + w / 2, y + hh + 0.45, [it.out, it.rev].filter(Boolean).join(' / ') || 'Band', 0.34);
        break;
      }
      case 'cylinder': {
        if (it.look === 'hidden') {
          g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="none" stroke="#2563eb" stroke-width="0.04" stroke-dasharray="0.15 0.1"/>`;
          g += txt(x + w / 2, y - 0.15, `↔ ${it.label || it.out || 'Zylinder'}`, 0.3, '#2563eb');
          break;
        }
        const pos = cylPos(it, world);
        const stroke = Math.max(0.2, it.stroke ?? 4);
        const horiz = !/^(up|down)$/.test(it.dir);
        const sgn = it.dir === 'left' || it.dir === 'up' ? -1 : 1; // Richtung des Ausfahrens
        const cx = x + w / 2;
        const cy = y + hh / 2;
        // Längs der Achse: hinteres Ende des Gehäuses, Kolben bei Hub `q`
        const back = horiz ? (sgn > 0 ? x : x + w) : (sgn > 0 ? y : y + hh);
        const pist = (q) => back + sgn * (0.3 + q);
        const at = (a, d = 0) => (horiz ? [a, cy + d] : [cx + d, a]);
        const ln = (a1, a2, sw, extra = '') => { const [x1, y1] = at(a1); const [x2, y2] = at(a2); return `<line x1="${r3(x1)}" y1="${r3(y1)}" x2="${r3(x2)}" y2="${r3(y2)}" stroke="#334155" stroke-width="${sw}"${extra}/>`; };
        const plate = (head, extra) => `<rect x="${r3(head.x)}" y="${r3(head.y)}" width="${r3(head.w)}" height="${r3(head.h)}" ${extra}/>`;
        // Eingestellt (Simulation steht): Endlage gestrichelt – so weit reicht der Hub.
        // (Grundstellung ausgefahren: die eingefahrene Lage gestrichelt)
        if (!world && !print) {
          const end = cylinderHead(it, it.startExt ? 0 : stroke);
          const endMid = horiz ? end.x + end.w / 2 : end.y + end.h / 2;
          if (!it.startExt) g += ln(back + sgn * (horiz ? w : hh), endMid, 0.08, ' stroke-dasharray="0.15 0.12" opacity="0.6"');
          g += plate(end, 'fill="none" stroke="#2563eb" stroke-width="0.05" stroke-dasharray="0.2 0.12"');
        }
        g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="0.1" fill="#e2e8f0" stroke="#334155" stroke-width="0.05"/>`;
        // Kolben im Gehäuse, Stange vom Kolben zur Platte
        const head = cylinderHead(it, pos);
        const headMid = horiz ? head.x + head.w / 2 : head.y + head.h / 2;
        g += ln(pist(pos), headMid, 0.2);
        const pk = pist(pos);
        g += horiz ? `<rect x="${r3(pk - 0.1)}" y="${r3(y + 0.08)}" width="0.2" height="${r3(hh - 0.16)}" fill="#94a3b8"/>`
          : `<rect x="${r3(x + 0.08)}" y="${r3(pk - 0.1)}" width="${r3(w - 0.16)}" height="0.2" fill="#94a3b8"/>`;
        g += imgOk(it.plateImg) ? imgSvg(it.plateImg, head.x, head.y, head.w, head.h) : plate(head, 'fill="#1e293b"');
        // Beschriftung neben dem Gehäuse (innen läuft der Kolben)
        // labelSide 'flip': Name und Endlagen auf der anderen Seite (z. B. wenn dort Platz ist)
        const flip = it.labelSide === 'flip';
        const nm = it.label || it.out || 'Zylinder';
        g += horiz ? txt(cx, flip ? y + hh + 0.45 : y - 0.2, nm, 0.3, '#1e293b') : (flip ? txt(cx, y - 0.2, nm, 0.3, '#1e293b') : txt(x - 0.15, cy + 0.1, nm, 0.3, '#1e293b', 'end'));
        // Endlagensensoren als grüne Punkte (leuchten, wenn erreicht): eingefahren hinten, ausgefahren vorn
        const inp2 = world ? plantInputs(p, world) : {};
        const dot = (name, a) => {
          if (!name) return '';
          const [px, py] = horiz ? [a, flip ? y - 0.3 : y + hh + 0.3] : [flip ? x - 0.25 : x + w + 0.25, a];
          const on2 = inp2[String(name).trim()];
          return `<circle cx="${r3(px)}" cy="${r3(py)}" r="0.18" fill="${on2 ? '#22c55e' : '#e2e8f0'}" stroke="#15803d" stroke-width="0.04"/>`
            + (horiz ? txt(px, flip ? py - 0.3 : py + 0.55, name, 0.3) : flip ? txt(px - 0.3, py + 0.11, name, 0.3, '#334155', 'end') : txt(px + 0.3, py + 0.11, name, 0.3, '#334155', 'start'));
        };
        g += dot(it.home, pist(0)) + dot(it.ext, pist(stroke));
        // Druck (z. B. Prüfdruck erreicht): Anzeige am Gehäuse
        if (it.press) {
          const okP = !!inp2[String(it.press).trim()];
          // Manometer: waagrecht über dem Gehäuse, senkrecht links oben (Beschriftung links daneben)
          const [gx, gy] = horiz ? [cx, y - 0.9] : [x - 0.45, y + 0.35];
          g += `<circle cx="${r3(gx)}" cy="${r3(gy)}" r="0.32" fill="${okP ? '#22c55e' : '#f8fafc'}" stroke="#334155" stroke-width="0.04"/>`;
          g += `<line x1="${r3(gx)}" y1="${r3(gy)}" x2="${r3(gx + (okP ? 0.22 : -0.18))}" y2="${r3(gy - 0.18)}" stroke="#334155" stroke-width="0.05"/>`;
          g += horiz ? txt(gx, gy - 0.45, `${it.press} p`, 0.28) : txt(gx - 0.42, gy + 0.1, `${it.press} p`, 0.28, '#334155', 'end');
        }
        break;
      }
      case 'object':
        if (it.look === 'rim') { g += rimSvg(x, y, w, hh, it.color); break; }
        // Textfeld und Rahmen (z. B. aus PLC-Lab): Fläche ohne Schraffur, Text mittig
        if (it.look === 'text' || it.look === 'panel') {
          const fillT = it.lit && on(it.lit) && it.litColor ? it.litColor : it.color;
          if (fillT || it.look === 'panel') g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="0.08" fill="${fillT || 'none'}" stroke="${it.look === 'panel' ? '#64748b' : fillT ? '#94a3b8' : 'none'}" stroke-width="${it.look === 'panel' ? 0.08 : 0.03}"/>`;
          if (it.label || it.text2) {
            const fs = Math.max(0.2, Math.min(Number(it.fontSize) || 0.4, (it.rot === 90 || it.rot === 270 ? w : hh) * 0.8));
            const lines = [it.label, it.text2].filter(Boolean);
            const gap = lines.length > 1 ? Math.min(hh / 2, fs * 2.2) : 0;
            let tg = '';
            lines.forEach((t, k) => { tg += txt(x + w / 2, y + hh / 2 + fs * 0.35 + (k - (lines.length - 1) / 2) * gap, t, fs, it.textColor || '#1e293b'); });
            // Senkrechter Text (in PLC-Lab um 90°/270° gedreht)
            g += it.rot === 90 || it.rot === 270 ? `<g transform="rotate(${it.rot === 90 ? 90 : -90} ${r3(x + w / 2)} ${r3(y + hh / 2)})">${tg}</g>` : tg;
          }
          break;
        }
        if (imgOk(it.img)) {
          g += imgSvg(it.img, x, y, w, hh);
          if (it.label) g += txt(x + w / 2, y + 0.5, it.label, 0.36, '#334155');
          break;
        }
        {
          const fillO = it.lit && on(it.lit) && it.litColor ? it.litColor : it.color || (it.fixed ? '#cbd5e1' : MAT_COLOR[it.material] || '#f59e0b');
          const strokeO = it.line !== undefined ? `stroke="${it.line || 'none'}" stroke-width="0.03"` : `stroke="#334155" stroke-width="0.04"${it.deco ? ' stroke-dasharray="0.2 0.1"' : ''}`;
          g += shapeSvg(it, x, y, w, hh, fillO, strokeO);
        }
        if (it.fixed && !it.color && !print && it.look !== 'wall' && !it.deco) g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="url(#ph)" opacity="0.5"/>`;
        if (it.look === 'wall') g += brickLines(x, y, w, hh);
        if (it.label) g += txt(x + w / 2, y + 0.5, it.label, 0.36, '#334155');
        break;
      case 'gate': {
        // Schiebetor: Platte fährt zum Öffnen nach links (pos = wie weit offen), Motor links an der Schiene
        const travel = Math.max(0, it.travel ?? 8);
        const pos = gatePos(it, world);
        const gx = x - pos;
        const ry = y + hh + 0.15;
        g += `<line x1="${r3(x - travel - 0.6)}" y1="${r3(ry)}" x2="${r3(x + w)}" y2="${r3(ry)}" stroke="#475569" stroke-width="0.18"/>`;
        g += `<circle cx="${r3(x - travel - 0.9)}" cy="${r3(ry)}" r="0.45" fill="#f8fafc" stroke="#334155" stroke-width="0.05"/>${txt(x - travel - 0.9, ry + 0.14, 'M', 0.4, '#334155')}`;
        const mv = on(it.open) && !on(it.close) ? '◀' : on(it.close) && !on(it.open) ? '▶' : '';
        if (mv) g += txt(x - travel - 0.9, ry - 0.6, mv, 0.4, '#16a34a');
        g += `<rect x="${r3(gx)}" y="${r3(y)}" width="${r3(w)}" height="${r3(hh)}" fill="#d1d5db" stroke="#334155" stroke-width="0.05"/>`;
        for (let k = 1; k < 6; k++) g += `<line x1="${r3(gx + (w * k) / 6)}" y1="${r3(y + 0.15)}" x2="${r3(gx + (w * k) / 6)}" y2="${r3(y + hh - 0.15)}" stroke="#9ca3af" stroke-width="0.05"/>`;
        // Druckleiste an der Vorderkante (zum Schließen vorn) – antippen = betätigen
        if (it.bar) {
          const io = ioByName(it.bar);
          const down = !!(io && pressed[io.id]);
          g += `<g data-pbtn="${esc(it.id)}" data-pkey="bar"><rect x="${r3(gx + w - 0.45)}" y="${r3(y)}" width="0.45" height="${r3(hh)}" fill="${down ? '#f59e0b' : '#fde68a'}" stroke="#b45309" stroke-width="0.04"/></g>`;
          g += txt(gx + w + 0.15, y + 0.4, it.bar, 0.3, '#92400e', 'start');
        }
        // Endlagen: auf (links) und zu (rechts)
        const dot = (name, px, reached) => (name ? `<circle cx="${r3(px)}" cy="${r3(ry + 0.55)}" r="0.2" fill="${world && reached ? '#22c55e' : '#e2e8f0'}" stroke="#15803d" stroke-width="0.04"/>${txt(px, ry + 1.15, name, 0.32)}` : '');
        g += dot(it.isOpen, x - travel + 0.2, pos >= travel - 0.02) + dot(it.isClosed, x + w - 0.2, pos <= 0.02);
        break;
      }
      case 'creator':
        if (it.look === 'hidden') { if (edit && !print) g += txt(x + w / 2, y - 0.15, `⊕ ${it.out || 'Erzeuger'}`, 0.3, '#2563eb'); break; }
        g += `<path d="M${r3(x)} ${r3(y)}h${r3(w)}l-0.3 ${r3(hh)}h${r3(-(w - 0.6))}z" fill="#dbeafe" stroke="#2563eb" stroke-width="0.05"/>`;
        g += txt(x + w / 2, y - 0.15, `⊕ ${it.manual ? (it.label || 'einlegen') : it.out || (it.every ? `${it.every} s` : 'Erzeuger')}`, 0.32, '#2563eb');
        // Auch ohne Lauf markiert: Antippen sagt dann, dass erst ▶ Start nötig ist (sonst passierte gar nichts).
        if (it.manual && !print) g = `<g data-pcreate="${esc(it.id)}"${world ? ' style="cursor:pointer"' : ''}>${g}</g>`;
        break;
      case 'lcd':
        g += lcdSvg(it, env, x, y, w, hh, txt);
        break;
      case 'dial':
        g += dialSvg(it, dialValue(it, dial), x, y, w, hh, txt, print);
        break;
      case 'poti': {
        // Wert: was die Steuerung sieht (mit 🔌 Hardware das echte Poti), sonst die eigene Stellung
        const n = String(it.in ?? '').trim();
        const max = potiMax(it);
        const board = fromHw(n);
        const ext = board ? hwNum(n) : world?.potiDrag === it.id ? undefined : n && typeof env[n] === 'number' && Number.isFinite(env[n]) ? env[n] : undefined;
        const raw = ext ?? potiValue(it, world);
        const v = Number.isFinite(raw) ? Math.max(0, Math.min(max, raw)) : 0; // nie NaN: sonst landet der Knopf links außerhalb
        const f = v / max;
        const x0 = x + 0.5;
        const x1 = x + w - 0.5;
        const cy = y + 0.75;
        g += `<rect x="${r3(x)}" y="${r3(y + 0.25)}" width="${r3(w)}" height="0.95" rx="0.2" fill="#f1f5f9" stroke="#94a3b8" stroke-width="0.04"/>`;
        g += `<line x1="${r3(x0)}" y1="${r3(cy)}" x2="${r3(x1)}" y2="${r3(cy)}" stroke="#cbd5e1" stroke-width="0.18" stroke-linecap="round"/>`;
        g += `<line x1="${r3(x0)}" y1="${r3(cy)}" x2="${r3(x0 + (x1 - x0) * f)}" y2="${r3(cy)}" stroke="#2563eb" stroke-width="0.18" stroke-linecap="round"/>`;
        g += `<circle cx="${r3(x0 + (x1 - x0) * f)}" cy="${r3(cy)}" r="0.32" fill="#ffffff" stroke="#1d4ed8" stroke-width="0.08"/>`;
        const shown = it.unit ? `${String(Math.round(v * 10) / 10).replace('.', ',')} ${it.unit}` : `${Math.round(f * 100)} %`;
        g += txt(x, y + 0.05, `${it.label || n || 'Poti'}: ${shown}${board ? ' · 🔌 Board' : ''}`, 0.34, board ? '#15803d' : '#334155', 'start');
        g = `<g data-ppoti="${esc(it.id)}" style="${board ? 'cursor:default' : 'cursor:ew-resize'};touch-action:none">${g}</g>`;
        break;
      }
      case 'temp': {
        const n = String(it.in ?? '').trim();
        const board = fromHw(n);
        const t = (board ? hwNum(n) : undefined) ?? tempValue(it, world);
        const lo = num(it.min, 0);
        const hi = num(it.max, 50);
        const f = Math.max(0, Math.min(1, (t - lo) / Math.max(1, hi - lo)));
        const cx = x + 0.75;
        const top = y + 0.9;
        const bottom = y + hh - 1.05;
        const held = !!world?.tempHold?.[it.id];
        g += `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(hh)}" rx="0.15" fill="${held ? '#fef3c7' : '#f8fafc'}" stroke="#94a3b8" stroke-width="0.04"/>`;
        g += `<rect x="${r3(cx - 0.2)}" y="${r3(top)}" width="0.4" height="${r3(bottom - top + 0.2)}" rx="0.2" fill="#ffffff" stroke="#64748b" stroke-width="0.05"/>`;
        g += `<rect x="${r3(cx - 0.12)}" y="${r3(bottom - (bottom - top) * f)}" width="0.24" height="${r3((bottom - top) * f + 0.2)}" fill="#dc2626"/>`;
        g += `<circle cx="${r3(cx)}" cy="${r3(bottom + 0.35)}" r="0.38" fill="#dc2626" stroke="#64748b" stroke-width="0.05"/>`;
        for (let k = 0; k <= 5; k++) { const ty = bottom - (bottom - top) * (k / 5); g += `<line x1="${r3(cx + 0.25)}" y1="${r3(ty)}" x2="${r3(cx + 0.45)}" y2="${r3(ty)}" stroke="#64748b" stroke-width="0.03"/>${txt(cx + 0.55, ty + 0.1, String(Math.round(lo + (hi - lo) * k / 5)), 0.26, '#64748b', 'start')}`; }
        g += txt(x + w / 2, y + 0.55, `${String(t.toFixed(1)).replace('.', ',')} °C`, 0.4, '#b91c1c');
        g += txt(x + w / 2, y + hh + 0.45, `${it.label || n || 'Temperatur'}${board ? ' · 🔌 Board' : ''}`, 0.32, board ? '#15803d' : '#334155');
        g = `<g data-ptemp="${esc(it.id)}" style="cursor:${board ? 'default' : 'pointer'};touch-action:none">${g}</g>`;
        break;
      }
      case 'leds':
        g += ledsSvg(it, x, y, w, hh, txt, (k) => {
          const b = Number(String(it.byte || 'QB0').replace(/\D/g, '')) || 0;
          const row = io.find((r) => new RegExp(`^%?[QA]${b}\\.${k}$`, 'i').test(String(r.addr ?? '').replace(/\s/g, '')));
          return !!(row && on(row.name));
        }, print);
        break;
      case 'tank':
        g += tankSvg(it, tankState(it, world), { on, inp, world, x, y, w, h: hh, txt });
        break;
      case 'destroyer':
        if (it.color) { g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${it.color}" stroke="#334155" stroke-width="0.03"/>`; break; } // wie in PLC-Lab: nur die Fläche
        g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="#fee2e2" stroke="#dc2626" stroke-width="0.05" stroke-dasharray="0.2 0.12"/>`;
        g += txt(x + w / 2, y + hh / 2 + 0.15, '⊗', 0.5, '#dc2626');
        break;
      case 'sensor': { // nur look 'solid' (PLC-Lab): Fläche, die bei Betätigung die Farbe wechselt
        const hit = world ? !!inp[String(it.in ?? '').trim()] : false;
        g += `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="${hit && it.litColor ? it.litColor : it.color || '#006400'}" stroke="${it.line || '#334155'}" stroke-width="0.03"/>`;
        break;
      }
      default: break;
    }
    const gi = `<g data-pit="${esc(it.id)}"${it.type === 'button' ? ` data-pbtn="${esc(it.id)}" data-pkey="in"` : ''}>${g}</g>`;
    if (listMode) parts.push([num(it.z, 0), parts.length, gi]); else o += gi;
  }
  // Werkstücke aus der Physik (pick: antippen = entnehmen)
  for (const b of world?.bodies || []) {
    let gb;
    const pick = ` data-body="${esc(b.id)}" style="cursor:grab"`; // im Lauf: ziehen = verschieben, Kontextmenü = entnehmen
    if (b.bend > 0.01) gb = bentSheet(b);
    else if (imgOk(b.img)) gb = imgSvg(b.img, b.x, b.y, b.w, b.h, pick);
    else if (b.look === 'rim') gb = `<g${pick}>${rimSvg(b.x, b.y, b.w, b.h, b.color)}</g>`;
    else if (b.parts) gb = `<g${pick}>${b.parts.map((q) => shapeSvg(q, b.x + num(q.x, 0), b.y + num(q.y, 0), num(q.w, 1), num(q.h, 1), q.color || '#cbd5e1', `stroke="${q.line ?? '#000000'}" stroke-width="0.03"`)).join('')}</g>`;
    else gb = `<rect${pick} x="${r3(b.x)}" y="${r3(b.y)}" width="${r3(b.w)}" height="${r3(b.h)}" rx="${b.shape === 'round' ? r3(Math.min(b.w, b.h) / 2) : 0.08}" fill="${b.color || MAT_COLOR[b.material] || '#f59e0b'}" stroke="#334155" stroke-width="0.04"/>`;
    if (listMode) parts.push([num(b.z, 0), 1e6 + parts.length, gb]); else o += gb;
  }
  if (listMode) for (const [, , gi] of parts.sort((a, b) => a[0] - b[0] || a[1] - b[1])) o += gi;
  for (const it of items.filter((x) => x.type === 'sensor' && !(listMode && x.look === 'solid'))) {
    const { w, h: hh } = plantSize(it);
    const hit = world ? !!inp[String(it.in ?? '').trim()] : false;
    const c = hit ? '#16a34a' : '#dc2626';
    let g = it.kind === 'prox'
      ? `<rect x="${it.x}" y="${it.y}" width="${w}" height="${hh}" fill="${c}" fill-opacity="0.15" stroke="${c}" stroke-width="0.04" stroke-dasharray="0.12 0.08"/>`
      : `<rect x="${it.x}" y="${it.y}" width="${w}" height="${hh}" fill="${c}" fill-opacity="0.35"/>`;
    g += `<circle cx="${r3(it.x + w / 2)}" cy="${r3(it.y - 0.3)}" r="0.22" fill="${c}"/>`;
    g += `<text x="${r3(it.x + w / 2 + 0.35)}" y="${r3(it.y - 0.2)}" font-size="0.34" ${FONT} fill="#334155">${esc(`${it.in || 'Sensor'}${it.material ? ` (${(PLANT_MATERIALS.find((m) => m[0] === it.material) || [])[1] || it.material})` : ''}${it.nc ? ' Ö' : ''}`)}</text>`;
    // Im Lauf liegt der Sensor über den Werkstücken: Finger und Maus greifen durch ihn hindurch das Werkstück
    // (sonst ließ sich ein Werkstück auf dem Sensor nicht ziehen, am iPad scrollte die Seite).
    o += `<g data-pit="${esc(it.id)}"${world && !edit ? ' pointer-events="none"' : ''}>${g}</g>`;
  }
  // Auswahl (beim Aufbauen): gestricheltes Rechteck um das Element
  // Auswahl (eine id oder mehrere): je Element ein gestrichelter Rahmen; Gruppen orange
  const selIds = edit ? (Array.isArray(sel) ? sel : sel ? [sel] : []) : [];
  for (const chosen of items.filter((x) => selIds.includes(x.id))) {
    const { w, h: hh } = plantSize(chosen);
    o += `<rect x="${r3((chosen.x || 0) - 0.15)}" y="${r3((chosen.y || 0) - 0.15)}" width="${r3(w + 0.3)}" height="${r3(hh + 0.3)}" fill="none" stroke="${chosen.group ? '#ea580c' : '#2563eb'}" stroke-width="0.05" stroke-dasharray="0.2 0.12" pointer-events="none"/>`;
  }
  // „Klemmung zu“ am Zylinder, der fahren soll und nicht kann (auch am unsichtbaren Antrieb)
  for (const it of clampNotes) {
    const { w, h: hh } = plantSize(it);
    const bw = 3.1;
    const x = Math.max(0.1, Math.min(W - bw - 0.1, it.x + w / 2 - bw / 2));
    const y = Math.max(0.1, Math.min(H - 0.8, it.y + hh / 2 - 0.35));
    o += `<g class="plant-clamped" pointer-events="none"><rect x="${r3(x)}" y="${r3(y)}" width="${bw}" height="0.7" rx="0.15" fill="#fef2f2" stroke="#dc2626" stroke-width="0.06"/>`
      + `<path d="M${r3(x + 0.27)} ${r3(y + 0.34)}v-0.1a0.11 0.11 0 0 1 0.22 0v0.1" fill="none" stroke="#dc2626" stroke-width="0.06"/><rect x="${r3(x + 0.2)}" y="${r3(y + 0.33)}" width="0.36" height="0.24" rx="0.04" fill="#dc2626"/>`
      + `${txt(x + 0.68, y + 0.48, 'Klemmung zu', 0.38, '#b91c1c', 'start')}</g>`;
  }
  return { w: W, h: H, defs, body: o };
}

/** Zahlensteller: je Ziffer ein Rad mit ▲ oben und ▼ unten (Trefferflächen: halbe Höhe), rechts ⌨. */
function dialSvg(it, value, x, y, w, h, txt, print) {
  const n = dialDigits(it);
  const key = Math.min(1.1, w * 0.25); // Breite der Taste ⌨
  const cw = (w - key - 0.1) / n;
  const arrow = Math.min(0.5, h * 0.24);
  const s = String(value).padStart(n, '0');
  let g = `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="0.15" fill="#334155" stroke="#0f172a" stroke-width="0.05"/>`;
  const tri = (cx, cy, up) => { const a = arrow * 0.36; return `<path d="M${r3(cx - a * 1.4)} ${r3(cy + (up ? a : -a))}h${r3(a * 2.8)}l${r3(-a * 1.4)} ${r3(up ? -2 * a : 2 * a)}z" fill="#e2e8f0"/>`; };
  for (let i = 0; i < n; i++) {
    const cx0 = x + 0.1 + i * cw;
    const cw1 = cw - 0.1;
    const mid = cx0 + cw1 / 2;
    const fs = Math.min((h - 2 * arrow) * 0.95, cw1 * 1.35);
    g += `<rect x="${r3(cx0)}" y="${r3(y + arrow)}" width="${r3(cw1)}" height="${r3(h - 2 * arrow)}" rx="0.08" fill="#f8fafc"/>`;
    g += tri(mid, y + arrow / 2, true) + tri(mid, y + h - arrow / 2, false);
    g += txt(mid, y + h / 2 + fs * 0.36, s[i], r3(fs), '#0f172a');
    if (!print) {
      for (const [d, yy, t] of [[1, y, 'größer'], [-1, y + h / 2, 'kleiner']]) {
        g += `<rect data-pdial="${esc(it.id)}" data-k="${n - 1 - i}" data-d="${d}" x="${r3(cx0 - 0.05)}" y="${r3(yy)}" width="${r3(cw)}" height="${r3(h / 2)}" fill="transparent" style="cursor:pointer;touch-action:manipulation"><title>Ziffer ${t}</title></rect>`;
      }
    }
  }
  // Taste ⌨: Ziffernblock (gezeichnet, damit es überall gleich aussieht)
  const kx = x + w - key;
  const b = key * 0.17;
  let pad = '';
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) pad += `<rect x="${r3(kx + key / 2 - b * 2.3 + c * b * 1.7)}" y="${r3(y + h / 2 - b * 2.3 + r * b * 1.7)}" width="${r3(b * 1.2)}" height="${r3(b * 1.2)}" rx="0.03" fill="#93c5fd"/>`;
  if (!print) pad += `<rect data-pdial="${esc(it.id)}" data-key="1" x="${r3(kx)}" y="${r3(y)}" width="${r3(key)}" height="${r3(h)}" fill="transparent" style="cursor:pointer;touch-action:manipulation"><title>Nummer eingeben</title></rect>`;
  g += pad;
  const name = it.label ?? it.in;
  if (name) g += txt(x + w / 2, y - 0.15, name, 0.34);
  return g;
}

/** LED-Leiste (8 LEDs, Q0.7 links) bzw. 7-Segment-Ziffer (a = Bit 0 … g = Bit 6, Punkt = Bit 7) mit DIP-Schalter. */
function ledsSvg(it, x, y, w, h, txt, bit, print) {
  const seg = it.mode === 'seg7';
  const red = '#ef4444';
  const dark = '#3f1d1d';
  let g = `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="0.15" fill="#166534" stroke="#14532d" stroke-width="0.04"/>`;
  // DIP-Schalter oben rechts: links = LEDs, rechts = 7-Segment
  const dx = x + w - 2.3;
  const dy = y + 0.25;
  let dip = `<rect x="${r3(dx)}" y="${r3(dy)}" width="2" height="0.7" rx="0.08" fill="#1d4ed8"/><rect x="${r3(dx + 0.15)}" y="${r3(dy + 0.18)}" width="1.7" height="0.34" rx="0.06" fill="#e2e8f0"/>`;
  dip += `<rect x="${r3(dx + (seg ? 1.0 : 0.2))}" y="${r3(dy + 0.12)}" width="0.8" height="0.46" rx="0.06" fill="#f8fafc" stroke="#334155" stroke-width="0.03"/>`;
  g += `<g data-pdip="${esc(it.id)}" style="cursor:pointer">${dip}${txt(dx - 0.15, dy + 0.5, seg ? '7-Seg' : 'LED', 0.3, '#f0fdf4', 'end')}</g>`;
  if (!seg) {
    for (let k = 7; k >= 0; k--) {
      const cx = x + 0.75 + (7 - k) * 0.87;
      const cy = y + 2.2;
      const lit = bit(k);
      g += `<rect x="${r3(cx - 0.28)}" y="${r3(cy - 0.5)}" width="0.56" height="1" rx="0.12" fill="${lit ? red : dark}" stroke="#111827" stroke-width="0.04"/>`;
      if (lit && !print) g += `<rect x="${r3(cx - 0.4)}" y="${r3(cy - 0.62)}" width="0.8" height="1.24" rx="0.2" fill="${red}" opacity="0.3"/>`;
      g += txt(cx, cy + 1.05, String(k), 0.3, '#f0fdf4');
    }
  } else {
    // Ziffer: a oben, b rechts oben, c rechts unten, d unten, e links unten, f links oben, g Mitte
    const L = 1.05;
    const t = 0.26;
    const ox = x + w / 2 - (L + 0.5) / 2;
    const oy = y + 1.4;
    const hz = (sx, sy) => `${r3(ox + sx)},${r3(oy + sy)} ${r3(ox + sx + t / 2)},${r3(oy + sy - t / 2)} ${r3(ox + sx + L - t / 2)},${r3(oy + sy - t / 2)} ${r3(ox + sx + L)},${r3(oy + sy)} ${r3(ox + sx + L - t / 2)},${r3(oy + sy + t / 2)} ${r3(ox + sx + t / 2)},${r3(oy + sy + t / 2)}`;
    const vt = (sx, sy) => `${r3(ox + sx)},${r3(oy + sy)} ${r3(ox + sx + t / 2)},${r3(oy + sy + t / 2)} ${r3(ox + sx + t / 2)},${r3(oy + sy + L - t / 2)} ${r3(ox + sx)},${r3(oy + sy + L)} ${r3(ox + sx - t / 2)},${r3(oy + sy + L - t / 2)} ${r3(ox + sx - t / 2)},${r3(oy + sy + t / 2)}`;
    const segs = [hz(0.25, 0), vt(0.25 + L, 0.05), vt(0.25 + L, L + 0.15), hz(0.25, 2 * L + 0.2), vt(0.25, L + 0.15), vt(0.25, 0.05), hz(0.25, L + 0.1)];
    g += `<rect x="${r3(ox - 0.35)}" y="${r3(oy - 0.45)}" width="${r3(L + 1.35)}" height="${r3(2 * L + 1.05)}" rx="0.1" fill="#111827"/>`;
    segs.forEach((pts, k) => { g += `<polygon points="${pts}" fill="${bit(k) ? red : dark}"/>`; });
    g += `<circle cx="${r3(ox + L + 0.7)}" cy="${r3(oy + 2 * L + 0.25)}" r="0.17" fill="${bit(7) ? red : dark}"/>`;
  }
  if (it.label) g += txt(x + w / 2, y + h + 0.45, it.label, 0.34);
  return g;
}

/** Helligkeit einer Lampe 0 … 1: dimmbar aus dem Analogwert des Ausgangs, sonst an/aus. */
function lampLevel(it, env) {
  const v = env?.[String(it.out ?? '').trim()];
  if (!it.dim) return v ? 1 : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v) || 0;
  return n === 1 ? 1 : Math.max(0, Math.min(1, n / ANALOG_MAX)); // 1 aus dem einfachen SPS-Labor = ganz hell
}
/** Zwischenfarbe zweier #rrggbb-Farben (t = 0 … 1). */
function mixHex(a, b, t) {
  const p = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null);
  const A = p(a);
  const B = p(b);
  if (!A || !B) return t >= 0.5 ? b : a;
  return `#${A.map((x, i) => Math.round(x + (B[i] - x) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** LC-Display: grüne Platine, schwarze Fassung, Zeichenfeld mit 5×8-Zellen (grün/dunkel oder blau/weiß). */
function lcdSvg(it, env, x, y, w, h, txt) {
  const [c, r] = lcdDims(it);
  const blue = it.color === 'blue';
  const bg = blue ? '#1d4ed8' : '#9ccc3c';
  const fg = blue ? '#eef2ff' : '#1a2e05';
  let g = `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="0.12" fill="#166534" stroke="#14532d" stroke-width="0.04"/>`;
  for (const [hx, hy] of [[0.22, 0.22], [w - 0.22, 0.22], [0.22, h - 0.22], [w - 0.22, h - 0.22]]) g += `<circle cx="${r3(x + hx)}" cy="${r3(y + hy)}" r="0.11" fill="#ffffff" stroke="#a3a3a3" stroke-width="0.03"/>`;
  const f = LCD.frame;
  g += `<rect x="${r3(x + f - 0.28)}" y="${r3(y + f - 0.28)}" width="${r3(w - 2 * f + 0.56)}" height="${r3(h - 2 * f + 0.56)}" fill="#111827"/>`;
  g += `<rect x="${r3(x + f - 0.14)}" y="${r3(y + f - 0.14)}" width="${r3(w - 2 * f + 0.28)}" height="${r3(h - 2 * f + 0.28)}" fill="${bg}"/>`;
  for (let k = 0; k < r; k++) {
    const line = [...lcdText(it.lines?.[k], env, c)];
    for (let j = 0; j < c; j++) {
      const cx = x + f + j * LCD.cw;
      const cy = y + f + k * LCD.ch;
      g += `<rect x="${r3(cx)}" y="${r3(cy)}" width="${r3(LCD.cw - LCD.gap)}" height="${r3(LCD.ch - LCD.gap)}" fill="${fg}" opacity="0.07"/>`;
      if (line[j] && line[j] !== ' ') g += `<text x="${r3(cx + (LCD.cw - LCD.gap) / 2)}" y="${r3(cy + LCD.ch * 0.72)}" font-size="0.62" font-family="DejaVu Sans Mono, Liberation Mono, Consolas, monospace" fill="${fg}" text-anchor="middle">${esc(line[j])}</text>`;
    }
  }
  if (it.label) g += txt(x + w / 2, y + h + 0.45, it.label, 0.36);
  return g;
}

/** Die Anlage als ganzes SVG (Bildschirm: cls = Klassen für die Bedienung). */
export function plantSvg(p, opts = {}) {
  const { w, h, defs, body } = plantSvgParts(p, opts);
  const cls = opts.cls ? ` class="plant-svg${opts.edit ? ' plant-edit' : ''}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}"${opts.cls ? '' : ` width="${w}cm" height="${h}cm"`}${cls}>${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>`;
}

/** Kasten, Kreis (shape 'round') oder Vieleck (pts: Anteile des Kastens, z. B. Dreieck aus PLC-Lab). */
function shapeSvg(it, x, y, w, h, fill, strokeAttr) {
  if (Array.isArray(it.pts) && it.pts.length >= 3) {
    const pts = it.pts.map(([fx, fy]) => `${r3(x + num(fx, 0) * w)},${r3(y + num(fy, 0) * h)}`).join(' ');
    return `<polygon points="${pts}" fill="${fill}" ${strokeAttr}/>`;
  }
  if (it.shape === 'round') return `<ellipse cx="${r3(x + w / 2)}" cy="${r3(y + h / 2)}" rx="${r3(w / 2)}" ry="${r3(h / 2)}" fill="${fill}" ${strokeAttr}/>`;
  return `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" rx="${it.line !== undefined ? 0 : 0.08}" fill="${fill}" ${strokeAttr}/>`;
}

/** Felge von oben: Reifenring, Felgenbett, fünf Speichen. */
function rimSvg(x, y, w, h, color) {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = Math.min(w, h) / 2;
  let o = `<circle cx="${r3(cx)}" cy="${r3(cy)}" r="${r3(r)}" fill="${color || '#cbd5e1'}" stroke="#334155" stroke-width="0.05"/>`;
  o += `<circle cx="${r3(cx)}" cy="${r3(cy)}" r="${r3(r * 0.78)}" fill="#f1f5f9" stroke="#334155" stroke-width="0.04"/>`;
  for (let k = 0; k < 5; k++) {
    const a = (k * 2 * Math.PI) / 5 - Math.PI / 2;
    o += `<line x1="${r3(cx + Math.cos(a) * r * 0.18)}" y1="${r3(cy + Math.sin(a) * r * 0.18)}" x2="${r3(cx + Math.cos(a) * r * 0.76)}" y2="${r3(cy + Math.sin(a) * r * 0.76)}" stroke="#475569" stroke-width="${r3(r * 0.12)}" stroke-linecap="round"/>`;
  }
  o += `<circle cx="${r3(cx)}" cy="${r3(cy)}" r="${r3(r * 0.16)}" fill="#e2e8f0" stroke="#334155" stroke-width="0.04"/>`;
  return o;
}

/** Mauerwerk: Fugen im Verband (Objekt mit look: 'wall'). */
function brickLines(x, y, w, h) {
  const bh = 0.45;
  const bw = 0.9;
  let o = '';
  for (let r = 0, yy = y + bh; yy < y + h - 0.01; r++, yy += bh) o += `<line x1="${r3(x)}" y1="${r3(yy)}" x2="${r3(x + w)}" y2="${r3(yy)}" stroke="#9a3412" stroke-width="0.03" opacity="0.6"/>`;
  for (let r = 0, yy = y; yy < y + h - 0.01; r++, yy += bh) {
    for (let xx = x + (r % 2 ? bw / 2 : bw); xx < x + w - 0.01; xx += bw) o += `<line x1="${r3(xx)}" y1="${r3(yy)}" x2="${r3(xx)}" y2="${r3(Math.min(y + h, yy + bh))}" stroke="#9a3412" stroke-width="0.03" opacity="0.6"/>`;
  }
  return o;
}

/** Gebogenes Blech: gerades Stück auf der Auflage, abgeknicktes Stück über der Kante. */
function bentSheet(b) {
  const fill = b.color || MAT_COLOR[b.material] || '#475569';
  const L = b.bendLen;
  const d = Math.min(L, b.bend);
  const run = Math.sqrt(Math.max(0, L * L - d * d)); // waagrechter Rest des Stücks
  const e = b.bendEdge;
  const s = b.bendSide;
  const flatA = s < 0 ? e : b.x;
  const flatB = s < 0 ? b.x + b.w : e;
  let o = `<rect x="${r3(flatA)}" y="${r3(b.y)}" width="${r3(flatB - flatA)}" height="${r3(b.h)}" fill="${fill}" stroke="#334155" stroke-width="0.03"/>`;
  const ex = e + s * run;
  const ey = b.y + d;
  // Abgeknicktes Stück als Streifen der Blechdicke von der Kante zum Ende
  o += `<line x1="${r3(e)}" y1="${r3(b.y + b.h / 2)}" x2="${r3(ex)}" y2="${r3(ey + b.h / 2)}" stroke="#334155" stroke-width="${r3(b.h + 0.06)}"/>`;
  o += `<line x1="${r3(e)}" y1="${r3(b.y + b.h / 2)}" x2="${r3(ex)}" y2="${r3(ey + b.h / 2)}" stroke="${fill}" stroke-width="${r3(b.h)}"/>`;
  return o;
}

/**
 * Behälter: Gefäß mit Flüssigkeit (Farbe nach Temperatur), Zuläufe oben links/rechts mit Ventil,
 * Rührwerk (Motor oben, Flügel dreht sich), Heizwendel unten an den Wänden, Ablass unten mit Ventil,
 * Füllstandsmelder rechts außen, Anzeige von Füllstand und Temperatur.
 */
function tankSvg(it, st, { on, inp, world, x, y, w, h, txt }) {
  let g = '';
  const X0 = x + 1.2;
  const W0 = Math.max(2, w - 3);
  const Y0 = y + 2.4;
  const H0 = Math.max(2, h - 2.4 - 2);
  const cx = X0 + W0 / 2;
  const valve = (vx, vy, open, vertical = false) => {
    const c = open ? '#22c55e' : '#f8fafc';
    const d = vertical
      ? `M${r3(vx - 0.35)} ${r3(vy - 0.35)}h0.7l-0.7 0.7h0.7z`
      : `M${r3(vx - 0.35)} ${r3(vy - 0.35)}v0.7l0.7 -0.7v0.7z`;
    return `<path d="${d}" fill="${c}" stroke="#334155" stroke-width="0.05" stroke-linejoin="round"/>`;
  };
  const pipe = (pts, flow) => `<polyline points="${pts.map(([a, b]) => `${r3(a)},${r3(b)}`).join(' ')}" fill="none" stroke="${flow ? '#60a5fa' : '#cbd5e1'}" stroke-width="0.35" stroke-linejoin="round"/>`
    + `<polyline points="${pts.map(([a, b]) => `${r3(a)},${r3(b)}`).join(' ')}" fill="none" stroke="#64748b" stroke-width="0.05" stroke-dasharray="${flow ? '0.25 0.2' : 'none'}"/>`;
  // Flüssigkeit: kalt blau, heiß rot
  const k = Math.max(0, Math.min(1, (st.temp - TANK_AMBIENT) / Math.max(1, num(it.tempTarget, 60) - TANK_AMBIENT)));
  const mix = (a, b) => Math.round(a + (b - a) * k);
  const liquid = `rgb(${mix(96, 239)},${mix(165, 68)},${mix(250, 68)})`;
  const lh = H0 * st.level;
  g += `<rect x="${r3(X0)}" y="${r3(Y0)}" width="${r3(W0)}" height="${r3(H0)}" fill="#f1f5f9"/>`;
  if (lh > 0.001) g += `<rect x="${r3(X0)}" y="${r3(Y0 + H0 - lh)}" width="${r3(W0)}" height="${r3(lh)}" fill="${liquid}" opacity="0.85"/>`;
  // Heizwendel unten an beiden Wänden
  if (it.heat) {
    const hot = on(it.heat);
    for (const sx of [X0 + 0.15, X0 + W0 - 0.55]) {
      let d = `M${r3(sx)} ${r3(Y0 + H0 - 0.2)}`;
      for (let i = 0; i < 6; i++) d += `l0.4 -0.25l-0.4 -0.25`;
      g += `<path d="${d}" fill="none" stroke="${hot ? '#dc2626' : '#94a3b8'}" stroke-width="0.08"/>`;
    }
    g += txt(X0 - 0.15, Y0 + H0 - 1.2, it.heat, 0.32, hot ? '#dc2626' : '#334155', 'end');
    g += txt(X0 - 0.15, Y0 + H0 - 0.8, 'Heizung', 0.26, '#64748b', 'end');
  }
  // Gefäß
  g += `<path d="M${r3(X0)} ${r3(Y0)}V${r3(Y0 + H0)}H${r3(X0 + W0)}V${r3(Y0)}" fill="none" stroke="#334155" stroke-width="0.12"/>`;
  g += `<line x1="${r3(X0 - 0.2)}" y1="${r3(Y0)}" x2="${r3(X0 + W0 + 0.2)}" y2="${r3(Y0)}" stroke="#334155" stroke-width="0.08"/>`;
  // Rührwerk
  if (it.stir) {
    const run = on(it.stir);
    const mx = cx;
    g += `<rect x="${r3(mx - 0.55)}" y="${r3(y + 0.9)}" width="1.1" height="1.3" rx="0.1" fill="#e2e8f0" stroke="#334155" stroke-width="0.05"/>`;
    g += `<circle cx="${r3(mx)}" cy="${r3(y + 1.55)}" r="0.4" fill="${run ? '#bbf7d0' : '#f8fafc'}" stroke="#334155" stroke-width="0.04"/>${txt(mx, y + 1.68, 'M', 0.36, '#334155')}`;
    g += txt(mx, y + 0.7, `${it.stir} Rührwerk`, 0.3, run ? '#15803d' : '#334155');
    const sy = Y0 + H0 - 1;
    g += `<line x1="${r3(mx)}" y1="${r3(y + 2.2)}" x2="${r3(mx)}" y2="${r3(sy)}" stroke="#334155" stroke-width="0.1"/>`;
    const a = run && world ? Math.abs(Math.cos(world.t * 6)) : 1;
    const pw = 0.3 + 0.9 * a;
    g += `<ellipse cx="${r3(mx - pw / 2)}" cy="${r3(sy)}" rx="${r3(pw / 2)}" ry="0.16" fill="#94a3b8" stroke="#334155" stroke-width="0.04"/>`;
    g += `<ellipse cx="${r3(mx + pw / 2)}" cy="${r3(sy)}" rx="${r3(pw / 2)}" ry="0.16" fill="#94a3b8" stroke="#334155" stroke-width="0.04"/>`;
  }
  // Zuläufe: links Q1, rechts Q2 – Rohr von außen über dem Gefäß nach unten
  const inlet = (name, left) => {
    if (!name) return '';
    const open = on(name);
    const ex = left ? x + 0.1 : X0 + W0 + 1.6;
    const ix = left ? X0 + 0.9 : X0 + W0 - 0.9;
    const py = y + 1.1;
    let s = pipe([[ex, py], [ix, py], [ix, Y0 + 0.4]], open);
    const vx = left ? x + 0.75 : X0 + W0 + 0.95;
    s += valve(vx, py, open);
    s += txt(vx, py - 0.55, name, 0.32, open ? '#15803d' : '#334155');
    if (open) s += `<line x1="${r3(ix)}" y1="${r3(Y0 + 0.4)}" x2="${r3(ix)}" y2="${r3(Y0 + H0 - lh)}" stroke="#60a5fa" stroke-width="0.12" stroke-dasharray="0.2 0.15"/>`;
    return s;
  };
  g += inlet(it.in1, true) + inlet(it.in2, false);
  // Ablass unten mittig
  if (it.drain) {
    const open = on(it.drain);
    const by = Y0 + H0;
    g += pipe([[cx, by], [cx, by + 1.3], [cx + 1.6, by + 1.3]], open && st.level > 0);
    g += valve(cx, by + 0.75, open, true);
    g += txt(cx + 0.55, by + 0.85, `${it.drain} Ablass`, 0.3, open ? '#15803d' : '#334155', 'start');
  }
  // Füllstandsmelder rechts außen
  const raw = tankSignals(it, st);
  const mark = (name, frac, val) => {
    if (!name) return '';
    const my = Y0 + H0 - H0 * frac;
    const lit = world ? val : 0;
    return `<line x1="${r3(X0 + W0)}" y1="${r3(my)}" x2="${r3(X0 + W0 + 0.35)}" y2="${r3(my)}" stroke="#334155" stroke-width="0.05"/>`
      + `<circle cx="${r3(X0 + W0 + 0.55)}" cy="${r3(my)}" r="0.2" fill="${lit ? '#22c55e' : '#e2e8f0'}" stroke="#15803d" stroke-width="0.04"/>`
      + txt(X0 + W0 + 0.85, my + 0.11, name, 0.3, '#334155', 'start');
  };
  g += mark(it.full, num(it.fullAt, 0.95), raw[2][1]) + mark(it.mid, num(it.midAt, 0.5), raw[1][1]) + mark(it.empty, 0.02, raw[0][1]);
  // Anzeige: Füllstand (Analogwert) und Temperatur
  const pct = Math.round(st.level * 100);
  const info = [`${pct} %${it.level ? ` · ${it.level} = ${tankAnalog(it, st)}` : ''}`, `${Math.round(st.temp)} °C${it.temp ? ` (${it.temp} ab ${num(it.tempTarget, 60)} °C)` : ''}`];
  g += txt(cx, Y0 + 0.75, info[0], 0.3, '#1e293b');
  g += txt(cx, Y0 + 1.2, info[1], 0.3, raw[3][1] && world ? '#15803d' : '#1e293b');
  if (it.label) g += txt(x + 0.1, y + h - 0.2, it.label, 0.36, '#334155', 'start');
  return g;
}
