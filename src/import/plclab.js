// ==================== PLC-Lab-Dateien (.plclab) ins SPS-Labor ====================
//
// Eine .plclab-Datei ist ein Zip mit einem Eintrag („PLC-Lab Zip-Entry V1.0“). Im Format V4 (.plclabV4, PLC-Lab ab 3.5)
// steht darin Protobuf – das liest plclab-v4.js. Im alten Format stehen darin mehrere
// .NET-Serialisierungen (MS-NRBF, siehe nrbf.js) hintereinander: je PLC-Gerät eines (mit Symboltabelle),
// dann die Ansicht und je Objekt der Anlage eines (SpsVisuObject).
//
// plclabUnzip(bytes)        – Zip → Inhalt (async, DecompressionStream)
// plclabRead(inhalt)        – → { symbols, objects } (roh, nur gelesen)
// plclabToSps(model, opts)  – → { plant, io, init?, notes, images } für das SPS-Labor
// tagTableToIo(xml)         – TIA-Variablentabelle (Export als .xml, <Tagtable>) → Zeilen der Zuordnungstabelle
//
// Übernommen werden: Symbole (Zuordnungstabelle), Grafische Schalter und Windows-Buttons (Taster),
// Lampen, Textfelder, Rahmen, Rechtecke/Kreise/Dreiecke (fest, beweglich, Sensor, Vernichter),
// Zylinder (Prismen-Gelenk mit Gehäuse und Kolbenstange), Förderelemente (Bänder) und Erzeuger.
// Was das SPS-Labor (noch) nicht kann – drehende Teile (Rad-/Gelenkverbindungen), Rechenobjekte,
// Anzeigen, Mehrfachschalter, Rohrleitungen, Flüssigkeiten –, steht in `notes`.

import { nrbfParseAll, nrbfList } from './nrbf.js';
import { isPlclabV4, plclabReadV4 } from './plclab-v4.js';

const PX = 40; // PLC-Lab-Pixel je Einheit des SPS-Labors (≈ 1 cm)
const r2 = (v) => Math.round(v * 100) / 100;

/** Zip mit einem Eintrag → Inhalt (Uint8Array). Auch ohne Zip (schon entpackt) wird der Inhalt geliefert. */
export async function plclabUnzip(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (u8.length < 30 || dv.getUint32(0, true) !== 0x04034b50) return u8;
  const method = dv.getUint16(8, true);
  const start = 30 + dv.getUint16(26, true) + dv.getUint16(28, true);
  const size = zipEntrySize(u8, dv);
  const data = u8.subarray(start, size != null ? start + size : u8.length);
  if (method === 0) return data;
  if (method !== 8) throw new Error('PLC-Lab-Datei: unbekannte Kompression');
  // Größe steht bei PLC-Lab nicht im Kopf (Zip64, Datenbeschreiber) – darum bis zum Ende des Stroms lesen
  const ds = new DecompressionStream('deflate-raw');
  const w = ds.writable.getWriter();
  w.write(data).catch(() => {});
  w.close().catch(() => {});
  const chunks = [];
  const rd = ds.readable.getReader();
  try {
    for (;;) { const { value, done } = await rd.read(); if (done) break; chunks.push(value); }
  } catch (e) {
    // Hinter dem Datenstrom folgen Zip-Verzeichnis und Datenbeschreiber: „junk after end“ ist kein Fehler.
    if (!chunks.length) throw e;
  }
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

/**
 * Gepackte Größe des ersten Eintrags aus dem Zip-Verzeichnis am Ende (auch Zip64) – der Kopf vorn hat sie bei
 * PLC-Lab nicht. Chrome bricht ab, wenn hinter dem Datenstrom noch etwas kommt; darum genau so viel lesen.
 */
function zipEntrySize(u8, dv) {
  try {
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    let cd = dv.getUint32(eocd + 16, true);
    if (cd === 0xffffffff) {
      const loc = eocd - 20;
      if (dv.getUint32(loc, true) !== 0x07064b50) return null;
      const z = Number(dv.getBigUint64(loc + 8, true));
      if (dv.getUint32(z, true) !== 0x06064b50) return null;
      cd = Number(dv.getBigUint64(z + 48, true));
    }
    if (dv.getUint32(cd, true) !== 0x02014b50) return null;
    const csize = dv.getUint32(cd + 20, true);
    if (csize !== 0xffffffff) return csize;
    const usize = dv.getUint32(cd + 24, true);
    const nlen = dv.getUint16(cd + 28, true);
    const xlen = dv.getUint16(cd + 30, true);
    let p = cd + 46 + nlen;
    const end = p + xlen;
    while (p + 4 <= end) {
      const tag = dv.getUint16(p, true);
      const len = dv.getUint16(p + 2, true);
      if (tag === 0x0001) return Number(dv.getBigUint64(p + 4 + (usize === 0xffffffff ? 8 : 0), true));
      p += 4 + len;
    }
  } catch (_) { /* kein lesbares Verzeichnis: bis zum Ende */ }
  return null;
}

const AREA = { E: 'I', I: 'I', A: 'Q', Q: 'Q', M: 'M' };

/** Inhalt → { symbols: [{ device, name, area, byte, bit, bits, type, comment }], objects: [SpsVisuObject] }. */
export function plclabRead(raw) {
  if (isPlclabV4(raw)) return plclabReadV4(raw); // PLC-Lab ab 3.5 (.plclabV4): Protobuf statt .NET-Serialisierung
  const roots = nrbfParseAll(raw);
  const symbols = [];
  for (const d of roots.filter((r) => /DeviceStoreData$/.test(r?.$class || ''))) {
    for (const e of d.SymbolTable?.KeyValuePairs || []) {
      if (!e?.key || !e.value) continue;
      const v = e.value;
      const g = Object.entries(v).find(([k]) => /_opStrGerman$/.test(k))?.[1];
      const en = Object.entries(v).find(([k]) => /_opStrEnglish$/.test(k))?.[1];
      symbols.push({
        device: d.DeviceSymbol || '', name: e.key,
        area: AREA[String(en || g || '').charAt(0).toUpperCase()] || '',
        byte: v['PlcOperandBase+_byteAddress'], bit: v['PlcOperandBase+_bitAddress'], bits: v['PlcOperandBase+_sizeBits'] || 1,
        type: String(v['PlcOperandBase+_dataTypeOfOperand']?.Data || '').replace(/^System\./, ''),
        comment: v['PlcOperandBase+_symbolComment'] || '',
      });
    }
  }
  const objects = roots.filter((r) => /\.SpsVisuObject$/.test(r?.$class || ''));
  return { symbols, objects };
}

/** Adresse wie in TIA: %I0.0, %QW2, %M1.3 (Wort: W, Doppelwort: D). */
function addrOf(s) {
  if (!s.area || s.byte == null) return '';
  if (s.bits > 1) return `%${s.area}${s.bits >= 32 ? 'D' : s.bits >= 16 ? 'W' : 'B'}${s.byte}`;
  return `%${s.area}${s.byte}.${s.bit ?? 0}`;
}

const guidKey = (g) => (typeof g === 'string' ? g : g && typeof g === 'object' ? ['_a', '_b', '_c', '_d', '_e', '_f', '_g', '_h', '_i', '_j', '_k'].map((k) => g[k] ?? 0).join('.') : '');
const argb = (brush) => {
  const b = nrbfList(brush?.SerializeColor?.aRgbBytes);
  return b.length >= 4 ? { a: b[0], r: b[1], g: b[2], b: b[3] } : null;
};
const hex = (c) => (c && c.a > 0 ? `#${[c.r, c.g, c.b].map((x) => x.toString(16).padStart(2, '0')).join('')}` : '');
/** Nächste Lampenfarbe des SPS-Labors. */
function lampColor(c) {
  if (!c) return 'yellow';
  const pal = { yellow: [250, 204, 21], red: [239, 68, 68], green: [34, 197, 94], blue: [59, 130, 246], white: [248, 250, 252] };
  let best = 'yellow';
  let d0 = Infinity;
  for (const [k, [r, g, b]] of Object.entries(pal)) {
    const d = (c.r - r) ** 2 + (c.g - g) ** 2 + (c.b - b) ** 2;
    if (d < d0) { d0 = d; best = k; }
  }
  return best;
}

/**
 * Modell → SPS-Labor. opts.images: Dateiname → data:-URL (Bilder, die neben der .plclab-Datei liegen).
 * Liefert { plant, io, init?, notes: [Text], images: [benötigte Dateinamen] }.
 */
export function plclabToSps(model, opts = {}) {
  const imgs = opts.images || {};
  const notes = [];
  const skipped = new Map();
  const skip = (what) => skipped.set(what, (skipped.get(what) || 0) + 1);
  const needImages = new Set();
  // ----- Symbole -----
  const bySym = new Map(); // "Gerät.Name" und "Name" → Symbol
  for (const s of model.symbols) { bySym.set(`${s.device}.${s.name}`, s); if (!bySym.has(s.name)) bySym.set(s.name, s); }
  const used = new Map(); // Name → { kind, sym }
  /** Operand „Advanced.L1“ → Symbolname (oder '' bei Konstante); merkt sich, wofür er gebraucht wird. */
  const sym = (str, kind) => {
    const s0 = String(str ?? '').trim();
    if (!s0 || s0 === '0' || /^-?[\d.,]+$/.test(s0)) return '';
    let s = bySym.get(s0) || bySym.get(s0.replace(/^[^.]+\./, ''));
    const bare = s0.replace(/^[A-Za-z]+\.(?=[A-Za-z])/, ''); // „Advanced.M0.1“ → „M0.1“
    // Absolute Adresse statt Symbol (E0.0, A4.1, MW10): Name aus der Adresse, Adresse wie in TIA
    const abs = !s && /^%?([EAIQM])([BWD]?)(\d+)(?:\.(\d))?$/i.exec(bare);
    if (abs) s = { name: bare.replace(/^%/, ''), area: AREA[abs[1].toUpperCase()], byte: Number(abs[3]), bit: Number(abs[4] || 0), bits: abs[2] ? { B: 8, W: 16, D: 32 }[abs[2].toUpperCase()] : 1, comment: '' };
    const name = (s?.name || s0.replace(/^[^.]+\./, '')).replace(/[^A-Za-z0-9_ÄÖÜäöüß]/g, '_');
    if (!used.has(name)) used.set(name, { kind, sym: s, internal: /^IM\./.test(s0) || s?.device === 'IM' });
    return name;
  };
  // ----- Objekte -----
  const objs = model.objects;
  const T = (o) => o.SpsVisuObjType?.value__;
  const box = (o) => ({ x: Number(o.LeftPos) || 0, y: Number(o.TopPos) || 0, w: Number(o.SvoWidth) || 0, h: Number(o.SvoHeight) || 0, rot: ((Math.round(Number(o.RotateAngleDegrees) || 0) % 360) + 360) % 360 });
  // Gedrehte Kästen (90°/270°): Breite und Höhe tauschen, Mitte bleibt
  const turned = (b) => (b.rot === 90 || b.rot === 270 ? { ...b, x: b.x + (b.w - b.h) / 2, y: b.y + (b.h - b.w) / 2, w: b.h, h: b.w } : b);
  const byGuid = new Map(objs.map((o) => [guidKey(o['SpsVisuObjData.ObjectGuid']), o]));
  const members = (o, key) => nrbfList(o[key]).map((g) => byGuid.get(guidKey(g))).filter(Boolean);
  // Bereich aller sichtbaren Objekte → Ursprung und Größe der Anlage
  const vis = objs.filter((o) => ![5, 6, 7, 8, 9, 10, 12].includes(T(o)) && Number.isFinite(Number(o.LeftPos)));
  const minX = Math.min(...vis.map((o) => turned(box(o)).x), Infinity);
  const minY = Math.min(...vis.map((o) => turned(box(o)).y), Infinity);
  const maxX = Math.max(...vis.map((o) => { const b = turned(box(o)); return b.x + b.w; }), -Infinity);
  const maxY = Math.max(...vis.map((o) => { const b = turned(box(o)); return b.y + b.h; }), -Infinity);
  const ox = Number.isFinite(minX) ? minX - PX * 0.5 : 0;
  const oy = Number.isFinite(minY) ? minY - PX * 0.5 : 0;
  const U = (b) => ({ x: r2((b.x - ox) / PX), y: r2((b.y - oy) / PX), w: r2(b.w / PX), h: r2(b.h / PX) });
  const items = [];
  let n = 0;
  const id = (p) => `${p}${++n}`;
  const done = new Set(); // Objekte, die schon in einem Zylinder/Erzeuger stecken

  // Zylinder: Prismen-Gelenk mit zwei Mitgliedern (Gehäuse fest, Kolbenstange beweglich)
  const cylOf = new Map(); // Objekt (Gehäuse/Stange) → Zylinder-Element
  for (const j of objs.filter((o) => T(o) === 9)) {
    const m = members(j, 'SpsVisuPrismaticJointSpecific.JointMembersGuids');
    const body = m.find((o) => (o.BodyTypeOfObject?.value__ ?? 0) === 0) || m[0];
    const rod = m.find((o) => o !== body);
    const out = sym(j['PrismaticJoints.MoveToMaximumOperandStr'], 'out');
    if (!body || !out) { skip('Prismen-Gelenk ohne Gehäuse oder Signal'); continue; }
    const b = box(body);
    const s = j['PrismaticJoints.StartPointPrismaticJoint'];
    const e = j['PrismaticJoints.EndPointPrismaticJoint'];
    // Richtung: nach der Drehung des Gehäuses (0° rechts, 90° unten, 180° links, 270° oben)
    const dir = { 0: 'right', 90: 'down', 180: 'left', 270: 'up' }[b.rot]
      || (s && e ? (Math.abs(e._x - s._x) > Math.abs(e._y - s._y) ? (e._x > s._x ? 'left' : 'right') : (e._y > s._y ? 'up' : 'down')) : 'right');
    const stroke = Math.max(0.4, r2((Number(j['PrismaticJoints.LengthPrismaticJoint']) || b.w) / PX * 0.6));
    const tb = turned(b);
    const u = U(tb);
    const len = stroke + 0.8; // Gehäuse des SPS-Labors: Hub + 0,8 (plant-core cylinderLen)
    // Hinteres Ende des Gehäuses bleibt, wo es in PLC-Lab ist
    const cx = u.x + u.w / 2;
    const cy = u.y + u.h / 2;
    let x;
    let y;
    if (dir === 'right') { x = u.x; y = cy - 0.5; } else if (dir === 'left') { x = u.x + u.w - len; y = cy - 0.5; } else if (dir === 'down') { x = cx - 0.5; y = u.y; } else { x = cx - 0.5; y = u.y + u.h - len; }
    const ret = sym(j['PrismaticJoints.MoveToMinimumOperandStr'], 'out');
    // Beschriftung: nächstes kurzes Textfeld wie „MM1“ (höchstens 3 Einheiten von der Gehäusemitte)
    const mid = (q) => { const t = turned(box(q)); return [t.x + t.w / 2, t.y + t.h / 2]; };
    const [bx, by] = mid(body);
    const label = objs.filter((o) => T(o) === 18 && /^[A-Z]{1,3}\s?\d+$/.test(String(o.GraphicLabelHeaderText || '').trim()))
      .map((o) => [o, Math.hypot(mid(o)[0] - bx, mid(o)[1] - by)]).filter(([, d]) => d < 3 * PX).sort((p, q) => p[1] - q[1])[0]?.[0]?.GraphicLabelHeaderText;
    const lid = String(label || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const cyl = {
      id: lid && !items.some((it) => it.id === lid) ? lid : id('mm'), type: 'cylinder', x: r2(x), y: r2(y), dir, stroke, speed: 2, out,
      ...(ret ? { ret } : {}),
      ...(sym(j['PrismaticJoints.MaximumSensorPropertyOperandStr'], 'in') ? { ext: sym(j['PrismaticJoints.MaximumSensorPropertyOperandStr'], 'in') } : {}),
      ...(sym(j['PrismaticJoints.MinimumSensorPropertyOperandStr'], 'in') ? { home: sym(j['PrismaticJoints.MinimumSensorPropertyOperandStr'], 'in') } : {}),
      ...(label ? { label } : {}),
    };
    items.push(cyl);
    done.add(body);
    if (rod) done.add(rod);
    cylOf.set(body, cyl);
    if (rod) cylOf.set(rod, cyl);
  }
  // Feste Verbindungen: Stange eines Zylinders mit Gehäuse eines anderen → „fährt mit“;
  // Stange mit einem Objekt → Objekt fährt mit (Werkzeug)
  const mountOf = new Map(); // Objekt → Zylinder-ID
  for (const j of objs.filter((o) => T(o) === 10)) {
    const m = members(j, 'SpsVisuSolidJointSpecific.JointMembersGuids');
    if (m.length < 2) continue;
    const [a, b] = m;
    const ca = cylOf.get(a);
    const cb = cylOf.get(b);
    if (ca && cb && ca !== cb) {
      // Wer an der Stange des anderen hängt, fährt mit
      const aIsRod = (a.BodyTypeOfObject?.value__ ?? 0) !== 0;
      const [rider, carrier] = aIsRod ? [cb, ca] : [ca, cb];
      if (!rider.mount) rider.mount = carrier.id;
    } else if (ca && !cb) mountOf.set(b, ca.id);
    else if (cb && !ca) mountOf.set(a, cb.id);
  }
  // Zwei Zylinder, die über ein drittes Teil verbunden sind, bleiben unverbunden (Hinweis)

  // Erzeuger: Vorlage (CreatorId) + Erzeuger-Objekt (Creator.CreatorId, Auslöser)
  for (const c of objs.filter((o) => T(o) === 22)) {
    const cid = c['Creator.CreatorId'];
    const tpl = objs.find((o) => o !== c && o.CreatorId === cid && T(o) !== 22);
    if (!tpl) { skip('Erzeuger ohne Vorlage'); continue; }
    const tb = U(turned(box(tpl)));
    const trig = String(c['Creator.CreatorTriggerOperandStr'] ?? '').trim();
    const internal = /^IM\./.test(trig);
    const out = internal ? '' : sym(trig, 'any');
    const img = String(tpl.ImageLowFileStr || '').trim();
    if (img) needImages.add(img);
    items.push({
      id: id('neu'), type: 'creator', x: r2(tb.x), y: r2(Math.max(0, tb.y - 0.8)), ...(out ? { out } : { manual: true, label: 'Teil einlegen' }),
      place: { x: tb.x, y: tb.y },
      object: { w: tb.w, h: tb.h, material: 'plastic', ...(hex(argb(tpl.fillColorBrush_SolidColorBrush)) ? { color: hex(argb(tpl.fillColorBrush_SolidColorBrush)) } : {}), ...(T(tpl) === 2 ? { shape: 'round' } : {}), ...(img && imgs[img] ? { img: imgs[img] } : {}), pick: true },
    });
    done.add(tpl);
  }

  // Flüssigkeit (Behälter wie „Reaktionsbehälter“) → 🛢 Behälter des SPS-Labors. Was in PLC-Lab den Behälter
  // ausmacht – Gefäßwände, Rohre, Heizflächen, Rührwerk (Rad-Verbindung), Rechenobjekt „Füllstand ≥ Wert“ –,
  // geht im Behälter auf und erscheint nicht noch einmal einzeln.
  const handled = new Set(); // Verbindungen/Rechenobjekte, die der Behälter übernommen hat
  for (const liq of objs.filter((o) => T(o) === 21)) {
    // „0-10 bool Advanced.Q1“ → { lo, hi, op }
    const part = (str) => {
      const m = /^\s*(-?[\d.,]+)\s*-\s*(-?[\d.,]+)\s+\S+\s+(.+)$/.exec(String(str ?? ''));
      return m ? { lo: Number(m[1].replace(',', '.')), hi: Number(m[2].replace(',', '.')), op: m[3].trim() } : { op: String(str ?? '').trim() };
    };
    const max = Number(liq['LiquidObject.MaxFillLevelIncrements']) || 1000;
    const sup = [1, 2, 3].map((k) => part(liq[`LiquidObject.WaterSupply0${k}PropertyOperandStr`])).filter((x) => sym(x.op, 'out'));
    const drn = [1, 2, 3].map((k) => part(liq[`LiquidObject.WaterDrain0${k}PropertyOperandStr`])).filter((x) => sym(x.op, 'out'));
    const lb = turned(box(liq));
    // Gebiet des Behälters: Flüssigkeit, etwas Rand (Wände, Heizung) und die Rohre seiner Ventile
    const tankOps = new Set([...sup, ...drn].map((x) => x.op));
    const pipes = objs.filter((o) => T(o) === 20 && tankOps.has(String(o.TubeOperandStr ?? '').trim()));
    const area = { x0: lb.x - 1.5 * PX, y0: lb.y - 1.2 * PX, x1: lb.x + lb.w + 1.5 * PX, y1: lb.y + lb.h + 1.2 * PX };
    for (const pp of pipes) { const q = turned(box(pp)); area.x0 = Math.min(area.x0, q.x); area.y0 = Math.min(area.y0, q.y); area.x1 = Math.max(area.x1, q.x + q.w); area.y1 = Math.max(area.y1, q.y + q.h); }
    const inside = (o) => { const q = turned(box(o)); const cx = q.x + q.w / 2; const cy = q.y + q.h / 2; return cx >= area.x0 && cx <= area.x1 && cy >= area.y0 && cy <= area.y1; };
    // Heizung: Fläche im Gebiet, deren Farbe ein Signal mit „heiz“ umschaltet
    const heatObj = objs.find((o) => [1, 2].includes(T(o)) && inside(o) && /heiz/i.test(String(o.SwitchFillColorOperandStr ?? '')));
    const heat = heatObj ? sym(heatObj.SwitchFillColorOperandStr, 'out') : '';
    // Rührwerk: Rad-Verbindung, deren Teile im Gebiet liegen
    let stir = '';
    for (const j of objs.filter((o) => T(o) === 8)) {
      const m = members(j, 'SpsVisuWheelJointSpecific.JointMembersGuids');
      const op = j['WheelJoints.MoveClockwiseOperandStr'];
      if ((!m.length || m.some(inside)) && sym(op, 'out') && (!m.length ? objs.some((o) => [1, 2].includes(T(o)) && inside(o)) : true)) { stir = sym(op, 'out'); handled.add(j); break; }
    }
    // Füllstandsmeldungen: Bereich unten = leer, oben = voll; Rechenobjekt „Füllstand ≥ Wert“ = Niveau
    const fillOp = String(liq['LiquidObject.FillLevelPropertyOperandStr'] ?? '').trim();
    const bits = [1, 2].map((k) => ({ ...part(liq[`LiquidObject.FillLevelAreaBit${k}PropertyOperandStr`]), nc: !!liq[`LiquidObject.FillLevelAreaBit${k}IsOpener`] })).filter((x) => x.op && x.op !== '0');
    const tank = { id: id('tank'), type: 'tank', in1: sym(sup[0]?.op, 'out'), ...(sup[1] ? { in2: sym(sup[1].op, 'out') } : {}), ...(drn[0] ? { drain: sym(drn[0].op, 'out') } : {}), ...(heat ? { heat } : {}), ...(stir ? { stir } : {}) };
    for (const bt of bits) {
      const name = sym(bt.op, 'in');
      if (!name) continue;
      const u2 = used.get(name);
      if (u2 && bt.nc) u2.contact = 'NC';
      if (bt.lo <= 0) { tank.empty = name; if (bt.hi > 0) tank.emptyAt = r2(bt.hi / max); }
      else if (bt.hi >= max) { tank.full = name; tank.fullAt = r2(bt.lo / max); } else { tank.mid = name; tank.midAt = r2(bt.lo / max); }
    }
    for (const c of objs.filter((o) => T(o) === 23)) {
      const v = Number(String(c['Calculate.Input2OperandStr'] ?? '').replace(',', '.'));
      if (fillOp && String(c['Calculate.Input1OperandStr'] ?? '').trim() === fillOp && Number.isFinite(v) && !tank.mid) {
        const name = sym(c['Calculate.OutputOperandStr'], 'in');
        if (name) { tank.mid = name; tank.midAt = r2(v / max); handled.add(c); }
      }
    }
    if (fillOp && !/^IM\./.test(fillOp)) { tank.level = sym(fillOp, 'in'); tank.levelMax = max; } else if (fillOp) notes.push(`Füllstand ${fillOp} ist ein interner Wert von PLC-Lab – der Behälter meldet ihn nicht an die SPS.`);
    // Mengen: PLC-Lab rechnet je 100 ms in Schritten von MaxFillLevelIncrements
    const per = (x) => r2(Math.max(0.005, ((Number.isFinite(x?.hi) ? x.hi : 10) / max) * 10));
    tank.rate = per(sup[0]);
    if (drn[0]) tank.drainRate = per(drn[0]);
    const start = Number(liq['LiquidObject.StartingFillLevelInPercent']);
    if (start > 0) tank.startLevel = r2(start / 100);
    // Gefäß des SPS-Labors (plant-core tankSvg: innen x+1,2 … x+w−1,8, y+2,4 … y+h−2) genau auf die Flüssigkeit
    const vb = U(lb);
    Object.assign(tank, { x: r2(vb.x - 1.2), y: r2(Math.max(0, vb.y - 2.4)), w: r2(Math.max(5, vb.w + 3)), h: r2(Math.max(7, vb.h + 4.4)) });
    items.push(tank);
    // Was im Gebiet nur Bild war, geht im Behälter auf
    const tankSyms = new Set([tank.in1, tank.in2, tank.drain, tank.heat, tank.stir, tank.empty, tank.mid, tank.full].filter(Boolean));
    for (const o of objs) {
      if (o === liq || done.has(o)) continue;
      if ([1, 2, 4].includes(T(o)) && inside(o) && !sym(o.LimitSwitchPropertyOperandStr, 'in')) done.add(o);
      if (T(o) === 20 && (pipes.includes(o) || inside(o))) done.add(o);
      if (T(o) === 18 && tankSyms.has(String(o.GraphicLabelOperandStr ?? '').replace(/^[^.]+\./, '')) && !String(o.GraphicLabelTextOperandStr ?? '0').replace('0', '')) done.add(o);
    }
    done.add(liq);
  }

  for (const o of objs) {
    if (done.has(o)) continue;
    const t = T(o);
    const b0 = box(o);
    const u = U(turned(b0));
    const fill = argb(o.fillColorBrush_SolidColorBrush);
    switch (t) {
      case 16: case 3: { // Grafischer Schalter, Windows-Button
        const main = t === 16 ? o.GraphicButtonOperandStr : o.ButtonOperandStr;
        const second = o.GraphicButtonContactModule2OperandStr;
        // Interner Merker (IM.…) mit zweitem Kontakt auf die SPS: der zweite zählt
        const name = /^IM\./.test(String(main)) && second && second !== '0' ? sym(second, 'in') : sym(main, 'in');
        if (!name) { skip('Taster ohne Signal'); break; }
        const u2 = used.get(name);
        if (u2) { u2.contact = o.GraphicButtonIsToggleButton === false ? 'latch' : o.GraphicButtonIsOpener ? 'NC' : 'NO'; }
        const lamp = sym(o.GraphicButtonSwitchFillColorOperandStr, 'out');
        items.push({ id: id('sf'), type: 'button', x: r2(u.x + u.w / 2 - 0.7), y: r2(u.y + u.h / 2 - 0.7), in: name, label: String(o.GraphicButtonText || o.ButtonText || name).trim(), ...(lamp && lamp !== name ? { lamp } : {}) });
        break;
      }
      case 17: { // Lampe (auch Endlagenanzeige)
        const name = sym(o.LampOperandStr, 'out');
        if (!name) { skip('Lampe ohne Signal'); break; }
        // Endlagen eines Zylinders zeigt der Zylinder selbst
        if (items.some((it) => it.type === 'cylinder' && (it.ext === name || it.home === name))) break;
        // Steht der Name schon in einem Textfeld daneben, bleibt die Lampe ohne eigene Beschriftung
        const near = objs.some((q) => T(q) === 18 && String(q.GraphicLabelHeaderText || '').trim() === name && Math.hypot(box(q).x - b0.x, box(q).y - b0.y) < 2.5 * PX);
        items.push({ id: id('pf'), type: 'lamp', x: r2(u.x + u.w / 2 - 0.6), y: r2(u.y + u.h / 2 - 0.6), out: name, color: lampColor(argb(o.FillColorBrushHigh_SolidColorBrush)), label: near ? ' ' : name });
        break;
      }
      case 18: { // Textfeld
        const text = String(o.GraphicLabelHeaderText ?? '').trim();
        if (!text) break;
        if (items.some((it) => it.type === 'cylinder' && it.label === text)) break; // schon am Zylinder
        items.push({ id: id('txt'), type: 'object', ...u, fixed: true, deco: true, look: 'text', label: text, ...(hex(fill) ? { color: hex(fill) } : {}), fontSize: r2(Math.min(0.9, Math.max(0.3, (Number(o.FontSizeGraphicLabel) || 14) / PX))) });
        if (o.GraphicLabelTextOperandStr && o.GraphicLabelTextOperandStr !== '0') skip('Textfeld mit Wertanzeige (nur der Text)');
        break;
      }
      case 19: // Rahmen
        items.push({ id: id('frame'), type: 'object', ...u, fixed: true, deco: true, look: 'panel', ...(hex(fill) ? { color: hex(fill) } : {}) });
        break;
      case 1: case 2: case 4: { // Rechteck, Kreis, Dreieck
        const img = String(o.ImageLowFileStr || '').trim();
        if (img) needImages.add(img);
        // Endschalter, der auf einen Ausgang schreibt (z. B. Hintergrundbild mit „QA1“), ist kein Sensor
        const lsOp = String(o.LimitSwitchPropertyOperandStr ?? '').trim();
        const lsSym = bySym.get(lsOp) || bySym.get(lsOp.replace(/^[^.]+\./, ''));
        if (lsSym?.area === 'Q') skip(`Endschalter auf Ausgang ${lsSym.name}`);
        const sensor = lsSym?.area === 'Q' ? '' : sym(lsOp, 'in');
        if (sensor) { items.push({ id: id('bg'), type: 'sensor', ...u, in: sensor, kind: 'prox' }); break; }
        if (o.IsDestroyer) { items.push({ id: id('ab'), type: 'destroyer', ...u }); break; }
        if (o.IsSensor && !o.IsPhysicObject) break; // unsichtbare Hilfsfläche
        const dyn = (o.BodyTypeOfObject?.value__ ?? 0) === 2 && o.IsPhysicObject;
        const mount = mountOf.get(o);
        const color = hex(fill) || (img ? '' : '#cbd5e1');
        items.push({
          id: id(dyn && !mount ? 'teil' : 'obj'), type: 'object', ...u,
          ...(dyn && !mount ? { material: 'plastic', pick: true } : { fixed: true, ...(o.IsPhysicObject ? {} : { deco: true }) }),
          ...(color ? { color } : {}), ...(t === 2 ? { shape: 'round' } : {}),
          ...(mount ? { mount } : {}), ...(img && imgs[img] ? { img: imgs[img] } : {}),
        });
        if (t === 4) skip('Dreieck (als Kasten)');
        if (b0.rot % 90) skip('schräg gedrehtes Teil (als Kasten)');
        break;
      }
      case 11: { // Förderelement
        const fw = sym(o.ConvBeltMoveRightPropertyOperandStr, 'out');
        const bw = sym(o.ConvBeltMoveLeftPropertyOperandStr, 'out');
        const v = Number(String(o.VelocityConvBeltOperandStr ?? '').replace(',', '.'));
        items.push({ id: id('band'), type: 'conveyor', x: u.x, y: u.y, w: u.w, ...(fw ? { out: fw } : bw ? { out: bw } : {}), ...(fw && bw ? { rev: bw } : {}), speed: Number.isFinite(v) && v > 0 ? Math.min(6, r2(v / 2)) : 2 });
        if (!fw && bw) skip('Band nur nach links (läuft jetzt mit dem Signal nach rechts)');
        break;
      }
      case 5: case 10: case 9: case 22: break; // Gruppe, schon verarbeitet
      case 6: skip('Distanz-Verbindung'); break;
      case 7: skip('Gelenk-Verbindung (Drehung)'); break;
      case 8: if (!handled.has(o)) skip('Rad-Verbindung (Drehung)'); break;
      case 12: skip('Schweiß-Verbindung'); break;
      case 14: skip('Tacho-Anzeige'); break;
      case 15: skip('Schieberegler'); break;
      case 20: skip('Rohrleitung'); break;
      case 21: skip('Flüssigkeit (Behälter: im SPS-Labor als 🛢 Behälter neu anlegen)'); break;
      case 23: if (!handled.has(o)) skip('Rechenobjekt (Calculator)'); break;
      case 24: skip('Digital-Anzeige'); break;
      case 25: skip('Mehrfachschalter'); break;
      default: skip(`Objekttyp ${t}`);
    }
  }

  // ----- Zuordnungstabelle -----
  const io = [];
  const nameKind = (name, u) => {
    const s = u.sym;
    if (u.kind === 'in') return 'in'; // Taster/Sensor schreibt (auch einen Merker): im SPS-Labor ein Eingang
    if (s?.area === 'I') return 'in';
    if (s?.area === 'Q') return 'out';
    if (s?.area === 'M') return 'mem';
    return u.kind === 'any' ? 'out' : u.kind;
  };
  let k = 0;
  const seen = new Set();
  const internals = [];
  for (const [name, u] of used) {
    if (seen.has(name)) continue;
    seen.add(name);
    const kind = nameKind(name, u);
    io.push({
      id: `io${++k}`, kind, name, desc: u.sym?.comment || '', addr: u.sym ? addrOf(u.sym) : '',
      ...(kind === 'in' ? { contact: u.contact || 'NO' } : {}),
    });
    if (u.internal) internals.push(name);
  }
  // Symbole der Tabelle, die keine Anlage braucht (z. B. Schrittanzeige), mitnehmen
  for (const s of model.symbols) {
    if (seen.has(s.name) || s.device === 'IM' || !s.area) continue;
    seen.add(s.name);
    const kind = s.area === 'I' ? 'in' : s.area === 'Q' ? 'out' : 'mem';
    io.push({ id: `io${++k}`, kind, name: s.name, desc: s.comment || '', addr: addrOf(s), ...(kind === 'in' ? { contact: 'NO' } : {}) });
  }
  const W = Number.isFinite(maxX) ? r2((maxX - ox) / PX + 0.5) : 24;
  const H = Number.isFinite(maxY) ? r2((maxY - oy) / PX + 0.5) : 12;
  if (internals.length) notes.push(`Interne Merker von PLC-Lab (IM.…) stehen als Ein-/Ausgänge in der Tabelle: ${internals.join(', ')}`);
  for (const [what, c] of skipped) notes.push(`Nicht übernommen: ${what}${c > 1 ? ` (${c}×)` : ''}`);
  const missing = [...needImages].filter((f) => !imgs[f]);
  if (missing.length) notes.push(`Bilder fehlen (neben der .plclab-Datei mit auswählen): ${missing.join(', ')}`);
  const init = io.find((x) => x.kind === 'in' && /^(x?INIT|RESET)$/i.test(x.name))?.name;
  return { plant: { v: 2, w: Math.min(60, Math.max(6, W)), h: Math.min(40, Math.max(4, H)), items }, io, ...(init ? { init } : {}), notes, images: [...needImages] };
}

/** TIA-Variablentabelle (<Tagtable><Tag type addr remark>Name</Tag>) → Zeilen der Zuordnungstabelle. */
export function tagTableToIo(xml) {
  const rows = [];
  const re = /<Tag\b([^>]*)>([^<]*)<\/Tag>/g;
  const attr = (s, n) => (new RegExp(`${n}="([^"]*)"`).exec(s) || [])[1] || '';
  const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  let k = 0;
  for (const m of String(xml).matchAll(re)) {
    const name = unesc(m[2].trim());
    let addr = attr(m[1], 'addr').trim();
    // deutsche Mnemonik: E → I, A → Q
    addr = addr.replace(/^%?([EAIQM])/i, (_, a) => `%${AREA[a.toUpperCase()] || a.toUpperCase()}`);
    const area = addr.charAt(1);
    const kind = area === 'I' ? 'in' : area === 'Q' ? 'out' : 'mem';
    rows.push({ id: `io${++k}`, kind, name, desc: unesc(attr(m[1], 'remark')), addr, ...(kind === 'in' ? { contact: 'NO' } : {}) });
  }
  return rows;
}
