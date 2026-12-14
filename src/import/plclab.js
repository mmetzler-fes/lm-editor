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
 *
 * Regeln (hergeleitet an „50-CPM_Drilling“ und den Beispielen von PLC-Lab):
 * - Merker des Geräts „IM“ bleiben in der Anlage (plant.internal), nicht in der Zuordnungstabelle;
 *   IM.MB65534 ist das Taktmerkerbyte (Bit 0…7: 10, 5, 2,5, 2, 1,25, 1, 0,625, 0,5 Hz) → plant.clocks.
 * - Rechenobjekte → plant.logic (Codes: 100 UND, 101 ODER, 102 XOR, 103 Addition, 104 Multiplikation,
 *   105/119 Subtraktion, 106 >, 107 ≥, 108 <, 109 =, 110 ≤, 111 im Bereich, 112 außerhalb, 120 UInt32 aus Bytes).
 *   Ein Rechenobjekt, das einen Ausgang der SPS beschreibt, wird nicht übernommen (die SPS schreibt ihn selbst).
 * - Baugruppe = was über feste Verbindungen, Schweiß-Verbindungen oder eine Physik-Gruppe zusammenhängt.
 *   Ein Prismen-Gelenk, dessen bewegter Teil eine Baugruppe ist (oder das auf einer anderen bewegten Baugruppe
 *   sitzt, oder nur mit „zum Minimum“ + Feder arbeitet), wird ein unsichtbarer Zylinder; die Original-Teile
 *   fahren als Objekte mit (mount) – so sieht es aus wie in PLC-Lab.
 *   Hub: Länge des Gelenks; ohne Endlagen-Operanden bis zu den Endschaltern auf dem Weg (die liefern dann die
 *   Endlagen). Mit Feder (nur „zum Minimum“, Geschwindigkeit umkehren): Ruhe am Maximum, die Datei zeigt
 *   die betätigte Lage.
 * - Kollisionskategorien: Ein festes Teil stößt nur dann mit Werkstücken zusammen, wenn seine Kategorie 0 ist
 *   oder zu einem Werkstück passt – sonst ist es Kulisse (z. B. Ständer vor dem Band).
 * - Erzeuger mit Vorlage aus mehreren Teilen: Werkstück mit parts; die Vorlage bleibt als Kulisse sichtbar.
 * - Aussehen: Reihenfolge und Ebene (ZIndex) wie in PLC-Lab, Farben, Randfarbe, Leuchtfarbe (SwitchFillColor).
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
  const used = new Map(); // Name → { kind, sym } (Zuordnungstabelle)
  const words = new Set(); // Signale mit Zahl (Zahlensteller): Datentyp INT
  const internals = new Map(); // Merker der Anlage: Name → Kommentar
  const clocks = new Map(); // Taktmerker: Name → Hz
  const isConst = (s) => /^-?[\d.,]+$/.test(s);
  /** Operand ohne Datentyp und Negation: „Int16 PLCSim.EW256“ → „PLCSim.EW256“. */
  const clean = (str) => String(str ?? '').trim().replace(/^!+/, '').replace(/^(?:Bool|Byte|SInt|USInt|Int|UInt|DInt|UDInt|Int16|UInt16|Int32|UInt32|Word|DWord|Real|Float|Double)\s+/i, '').trim();
  /** Operand „Advanced.L1“ → Symbolname (oder '' bei Konstante); merkt sich, wofür er gebraucht wird. */
  const sym = (str, kind) => {
    const s0 = clean(str);
    if (!s0 || s0 === '0' || isConst(s0)) return '';
    let s = bySym.get(s0) || bySym.get(s0.replace(/^[^.]+\./, ''));
    const bare = s0.replace(/^[A-Za-z]+\.(?=[A-Za-z])/, ''); // „Advanced.M0.1“ → „M0.1“
    // Absolute Adresse statt Symbol (E0.0, A4.1, MW10): Name aus der Adresse, Adresse wie in TIA
    const abs = !s && /^%?([EAIQM])([BWD]?)(\d+)(?:\.(\d))?$/i.exec(bare);
    if (abs) s = { name: bare.replace(/^%/, ''), area: AREA[abs[1].toUpperCase()], byte: Number(abs[3]), bit: Number(abs[4] || 0), bits: abs[2] ? { B: 8, W: 16, D: 32 }[abs[2].toUpperCase()] : 1, comment: '' };
    let name = (s?.name || s0.replace(/^[^.]+\./, '')).replace(/[^A-Za-z0-9_ÄÖÜäöüß]/g, '_');
    if (/^IM\./i.test(s0) || s?.device === 'IM') {
      if (abs) name = `IM_${name}`; // IM.M0.0 → IM_M0_0 (nicht mit M0.0 der SPS verwechseln)
      if (s?.area === 'M' && s.byte === 65534 && (s.bits || 1) === 1) clocks.set(name, [10, 5, 2.5, 2, 1.25, 1, 0.625, 0.5][s.bit ?? 0]);
      else if (!internals.has(name)) internals.set(name, s?.comment || '');
      return name;
    }
    if (!used.has(name)) used.set(name, { kind, sym: s });
    return name;
  };
  const isInternal = (n) => internals.has(n) || clocks.has(n);
  /** Ausgang der SPS (Bereich Q)? Den beschreibt nur die SPS. */
  const isPlcOut = (str) => { const s0 = clean(str); const s = bySym.get(s0) || bySym.get(s0.replace(/^[^.]+\./, '')); return s?.area === 'Q' && s.device !== 'IM'; };
  // ----- Objekte -----
  const objs = model.objects;
  const T = (o) => o.SpsVisuObjType?.value__;
  const box = (o) => ({ x: Number(o.LeftPos) || 0, y: Number(o.TopPos) || 0, w: Number(o.SvoWidth) || 0, h: Number(o.SvoHeight) || 0, rot: ((Math.round(Number(o.RotateAngleDegrees) || 0) % 360) + 360) % 360 });
  // Gedrehte Kästen (90°/270°): Breite und Höhe tauschen, Mitte bleibt
  const turned = (b) => (b.rot === 90 || b.rot === 270 ? { ...b, x: b.x + (b.w - b.h) / 2, y: b.y + (b.h - b.w) / 2, w: b.h, h: b.w } : b);
  const tbox = (o) => turned(box(o));
  const byGuid = new Map(objs.map((o) => [guidKey(o['SpsVisuObjData.ObjectGuid']), o]));
  const members = (o, key) => nrbfList(o[key]).map((g) => byGuid.get(guidKey(g))).filter(Boolean);
  const bodyType = (o) => o.BodyTypeOfObject?.value__ ?? 0;
  const isStatic = (o) => bodyType(o) !== 2; // 0 fest, 1 kinematisch
  const opOf = (str) => { const s0 = clean(str); return !s0 || s0 === '0' || isConst(s0) ? '' : s0; };
  const zOf = (o) => Number(o.ZIndex) || 0;
  // Bereich aller sichtbaren Objekte → Ursprung und Größe der Anlage
  const vis = objs.filter((o) => ![5, 6, 7, 8, 9, 10, 12, 23].includes(T(o)) && Number.isFinite(Number(o.LeftPos)));
  const minX = Math.min(...vis.map((o) => tbox(o).x), Infinity);
  const minY = Math.min(...vis.map((o) => tbox(o).y), Infinity);
  const maxX = Math.max(...vis.map((o) => { const b = tbox(o); return b.x + b.w; }), -Infinity);
  const maxY = Math.max(...vis.map((o) => { const b = tbox(o); return b.y + b.h; }), -Infinity);
  const ox = Number.isFinite(minX) ? minX - PX * 0.5 : 0;
  const oy = Number.isFinite(minY) ? minY - PX * 0.5 : 0;
  const U = (b) => ({ x: r2((b.x - ox) / PX), y: r2((b.y - oy) / PX), w: r2(b.w / PX), h: r2(b.h / PX) });
  const items = [];
  let n = 0;
  const id = (p) => `${p}${++n}`;
  const done = new Set(); // Objekte, die schon in einem Zylinder/Erzeuger/Behälter stecken

  // ----- Baugruppen (feste Verbindung, Schweiß-Verbindung, Physik-Gruppe) -----
  const parent = new Map(objs.map((o) => [o, o]));
  const find = (o) => { let r = o; while (parent.get(r) !== r) r = parent.get(r); return r; };
  const unite = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  for (const j of objs.filter((o) => T(o) === 10 || T(o) === 12)) {
    const m = members(j, T(j) === 10 ? 'SpsVisuSolidJointSpecific.JointMembersGuids' : 'SpsVisuWeldJointSpecific.JointMembersGuids');
    for (let k = 1; k < m.length; k++) unite(m[0], m[k]);
  }
  const membersOf = (d) => nrbfList(d?.GroupMembersGuids).map((x) => byGuid.get(guidKey(x))).filter((o) => o && T(o) !== 5);
  // Physik-Gruppe: Kennzeichen der Gruppe oder ein Mitglied ist „Master der Physik-Gruppe“
  for (const g of objs.filter((o) => T(o) === 5)) {
    const subs = nrbfList(g['groupSpecific.SubGroupsSpecificDatas']);
    // Ist eine Untergruppe als Physik-Gruppe gekennzeichnet, gilt nur sie: Die Gruppe darum kann die ganze Zeichnung
    // umfassen (52-CPM_Drilling_MES) – sie als ein starres Teil zu lesen, nähme den Achsen die Beweglichkeit.
    const phys = g.IsPhysicGroup ? [] : subs.filter((d) => d?.GroupWasPhysicsGroupWhenBecomeSubGroup);
    const sets = phys.length ? phys.map(membersOf) : [[g['groupSpecific.GroupSpecificData'], ...subs].flatMap(membersOf)];
    for (const m of sets) {
      if (!phys.length && !g.IsPhysicGroup && !m.some((o) => o.MasterOfPhysicsGroup)) continue;
      for (let k = 1; k < m.length; k++) unite(m[0], m[k]);
    }
  }
  const comps = new Map();
  for (const o of objs) { const r = find(o); if (!comps.has(r)) comps.set(r, []); comps.get(r).push(o); }
  const compOf = (o) => comps.get(find(o)) || [o];
  const bboxOf = (list) => {
    const bs = list.map(tbox);
    const x0 = Math.min(...bs.map((b) => b.x)); const y0 = Math.min(...bs.map((b) => b.y));
    return { x: x0, y: y0, w: Math.max(...bs.map((b) => b.x + b.w)) - x0, h: Math.max(...bs.map((b) => b.y + b.h)) - y0 };
  };

  // Was Taster und Rechenobjekte schreiben – ein Endschalter mit demselben Operanden ist kein Sensor
  const written = new Set();
  for (const o of objs) {
    if (T(o) === 23) written.add(opOf(o['Calculate.OutputOperandStr']));
    if (T(o) === 3) written.add(opOf(o.ButtonOperandStr));
    if (T(o) === 16) written.add(opOf(o.GraphicButtonOperandStr));
  }
  written.delete('');

  // ----- Werkstücke: Vorlagen der Erzeuger und freie bewegliche Teile → Kollisionskategorien -----
  const tplRoots = new Set();
  for (const c of objs.filter((o) => T(o) === 22)) {
    const tpl = objs.find((o) => o !== c && o.CreatorId === c['Creator.CreatorId'] && T(o) !== 22);
    if (tpl) tplRoots.add(find(tpl));
  }

  // ----- Prismen-Gelenke: tragende und bewegte Seite -----
  const joints = objs.filter((o) => T(o) === 9).map((j) => ({ j, m: members(j, 'SpsVisuPrismaticJointSpecific.JointMembersGuids') }));
  const movingRoot = new Map(); // Wurzel der bewegten Baugruppe → Gelenk-Info
  for (let pass = 0; pass < 4; pass++) {
    for (const ji of joints) {
      if (ji.moving || ji.m.length < 2) continue;
      const [a, b] = ji.m;
      const carries = (x) => compOf(x).some(isStatic) || (movingRoot.has(find(x)) && movingRoot.get(find(x)) !== ji);
      if (carries(a) && !carries(b)) { ji.fixed = a; ji.moving = b; } else if (carries(b) && !carries(a)) { ji.fixed = b; ji.moving = a; } else continue;
      ji.carrier = movingRoot.get(find(ji.fixed)) || null;
      movingRoot.set(find(ji.moving), ji);
    }
  }
  // Werkstück-Kategorien: Vorlagen und freie bewegliche Teile (nicht in einem Gelenk)
  const wpCats = new Set();
  for (const o of objs) {
    if (![1, 2, 4].includes(T(o)) || !o.IsPhysicObject || isStatic(o)) continue;
    const r = find(o);
    if (tplRoots.has(r) || !movingRoot.has(r)) wpCats.add(Number(o.CollisionCategories) || 0);
  }
  const collides = (o) => { const c = Number(o.CollisionCategories) || 0; return !wpCats.size || c === 0 || wpCats.has(0) || wpCats.has(c); };

  // Zylinder: Prismen-Gelenk mit zwei Mitgliedern (Gehäuse fest, Kolbenstange beweglich)
  const cylOf = new Map(); // Objekt (Gehäuse/Stange) → Zylinder-Element
  const mountInfo = new Map(); // Objekt → { id, sx, sy } (Zylinder, Verschiebung in px der Datei)
  const consumedLS = new Set(); // Endschalter, deren Signal ein Zylinder liefert
  const jointMember = new Set(joints.flatMap((ji) => ji.m));
  const DIRS = { right: [1, 0], left: [-1, 0], down: [0, 1], up: [0, -1] };
  const OPP = { right: 'left', left: 'right', up: 'down', down: 'up' };
  // Verschiebung der Datei-Lage gegenüber Hub 0 (über alle Träger); einfache Zylinder beginnen bei 0
  const shiftOf = (ji) => (ji ? [(ji.shift?.[0] || 0) + shiftOf(ji.carrier)[0], (ji.shift?.[1] || 0) + shiftOf(ji.carrier)[1]] : [0, 0]);
  const richJoints = [];
  for (const ji of joints) {
    const j = ji.j;
    const maxOp = opOf(j['PrismaticJoints.MoveToMaximumOperandStr']);
    const minOp = opOf(j['PrismaticJoints.MoveToMinimumOperandStr']);
    const rich = ji.moving && (ji.carrier || compOf(ji.moving).length >= 3 || !maxOp || tplRoots.has(find(ji.moving)));
    if (rich) { richJoints.push(ji); continue; }
    const m = ji.m;
    const body = m.find((o) => bodyType(o) === 0) || m[0];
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
    const mid = (q) => { const t = tbox(q); return [t.x + t.w / 2, t.y + t.h / 2]; };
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
  // Gelenke mit Baugruppe: unsichtbarer Zylinder, die Teile fahren mit (Träger zuerst)
  const order = [];
  const visit = (ji) => { if (order.includes(ji)) return; if (ji.carrier && richJoints.includes(ji.carrier)) visit(ji.carrier); order.push(ji); };
  richJoints.forEach(visit);
  for (const ji of order) {
    const j = ji.j;
    const s = j['PrismaticJoints.StartPointPrismaticJoint'] || { _x: 0, _y: 0 };
    const e = j['PrismaticJoints.EndPointPrismaticJoint'] || { _x: 1, _y: 0 };
    const horiz = Math.abs(e._x - s._x) >= Math.abs(e._y - s._y);
    const dirMax = horiz ? (e._x >= s._x ? 'right' : 'left') : (e._y >= s._y ? 'down' : 'up');
    const lenPx = Number(j['PrismaticJoints.LengthPrismaticJoint']) || Math.hypot(e._x - s._x, e._y - s._y) || PX;
    const maxOp = j['PrismaticJoints.MoveToMaximumOperandStr'];
    const minOp = j['PrismaticJoints.MoveToMinimumOperandStr'];
    const maxS = j['PrismaticJoints.MaximumSensorPropertyOperandStr'];
    const minS = j['PrismaticJoints.MinimumSensorPropertyOperandStr'];
    const spring = !opOf(maxOp) && !!opOf(minOp) && !!j['PrismaticJoints.ReverseVelocityIfMoveOperandsAreZero'];
    const mov = compOf(ji.moving);
    const mb = bboxOf(mov);
    let dir = dirMax;
    let out = sym(maxOp, 'out');
    let ret = sym(minOp, 'out');
    let ext = sym(maxS, 'in');
    let home = sym(minS, 'in');
    let strokePx = lenPx;
    let filePx = 0; // Lage in der Datei, gemessen vom eingefahrenen Ende in Ausfahrrichtung
    if (spring) {
      // Nur „zum Minimum“ mit Feder: ausgefahren = Minimum; in Ruhe am Maximum, die Datei zeigt die betätigte Lage
      dir = OPP[dirMax]; out = ret; ret = ''; [ext, home] = [home, ext]; filePx = strokePx;
    } else if (!opOf(maxS) && !opOf(minS)) {
      // Endlagen über Endschalter auf dem Weg (fest, mit Operand): nächster davor bzw. dahinter
      const [ux, uy] = DIRS[dir];
      const lo = (b) => (ux ? b.y : b.x);
      const hi = (b) => (ux ? b.y + b.h : b.x + b.w);
      const cand = objs.filter((o) => [1, 2, 4].includes(T(o)) && isStatic(o) && !mov.includes(o) && opOf(o.LimitSwitchPropertyOperandStr) && !jointMember.has(o))
        .map((o) => ({ o, b: tbox(o) })).filter(({ b }) => hi(b) > lo(mb) && lo(b) < hi(mb));
      const along = (b) => (ux ? (ux > 0 ? [b.x, b.x + b.w] : [-(b.x + b.w), -b.x]) : (uy > 0 ? [b.y, b.y + b.h] : [-(b.y + b.h), -b.y]));
      const [m0, m1] = along(mb);
      let ahead = null;
      let behind = null;
      let touchAhead = null;
      let touchBehind = null;
      for (const c of cand) {
        const [c0, c1] = along(c.b);
        if (c0 < m1 && c1 > m0) { if ((c0 + c1) / 2 >= (m0 + m1) / 2) touchAhead = c; else touchBehind = c; continue; }
        if (c0 >= m1 && (!ahead || c0 < along(ahead.b)[0])) ahead = c;
        if (c1 <= m0 && (!behind || c1 > along(behind.b)[1])) behind = c;
      }
      if (touchAhead) { // am Maximum: Hub bis zum Endschalter dahinter
        ext = sym(touchAhead.o.LimitSwitchPropertyOperandStr, 'in');
        consumedLS.add(touchAhead.o);
        if (behind) { strokePx = Math.min(lenPx, m0 - along(behind.b)[1]); home = sym(behind.o.LimitSwitchPropertyOperandStr, 'in'); consumedLS.add(behind.o); }
        filePx = strokePx;
      } else {
        if (touchBehind) { home = sym(touchBehind.o.LimitSwitchPropertyOperandStr, 'in'); consumedLS.add(touchBehind.o); }
        if (ahead) { strokePx = Math.min(lenPx, along(ahead.b)[0] - m1); ext = sym(ahead.o.LimitSwitchPropertyOperandStr, 'in'); consumedLS.add(ahead.o); }
      }
    }
    const [ux, uy] = DIRS[dir];
    ji.shift = [ux * filePx, uy * filePx];
    const cs = shiftOf(ji.carrier);
    const stroke = Math.max(0.1, r2(strokePx / PX));
    const cid = id('achse');
    const pos = U({ x: mb.x - cs[0], y: mb.y - cs[1], w: mb.w, h: mb.h });
    const horizC = dir === 'left' || dir === 'right';
    items.push({
      id: cid, type: 'cylinder', look: 'hidden', ghost: true, dir, stroke, speed: 2,
      x: horizC ? pos.x : r2(pos.x + pos.w / 2 - 0.5), y: horizC ? r2(pos.y + pos.h / 2 - 0.5) : pos.y,
      ...(out ? { out } : {}), ...(ret ? { ret } : {}), ...(ext ? { ext } : {}), ...(home ? { home } : {}),
      ...(filePx > 0 && !spring ? { startExt: true } : {}),
      ...(ji.carrier ? ((m) => (m ? { mount: m } : {}))(ji.carrier.cid || cylOf.get(ji.carrier.moving)?.id) : {}),
      label: String(j['Joints.ObjectDescription'] || '').replace(/\s*\(.*$/, '') === 'Prismen-Gelenk' ? (out || 'Achse') : String(j['Joints.ObjectDescription'] || out || 'Achse'),
    });
    ji.cid = cid;
    const total = shiftOf(ji);
    for (const o of mov) mountInfo.set(o, { id: cid, sx: total[0], sy: total[1] });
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

  // Erzeuger: Vorlage (CreatorId) + Erzeuger-Objekt (Creator.CreatorId, Auslöser)
  const tplShown = new Set(); // Vorlagen aus mehreren Teilen: bleiben als Kulisse sichtbar
  for (const c of objs.filter((o) => T(o) === 22)) {
    const cid = c['Creator.CreatorId'];
    const tpl = objs.find((o) => o !== c && o.CreatorId === cid && T(o) !== 22);
    if (!tpl) { skip('Erzeuger ohne Vorlage'); continue; }
    const group = compOf(tpl).filter((o) => [1, 2, 4].includes(T(o)));
    const multi = group.length > 1;
    const tb = U(multi ? bboxOf(group) : tbox(tpl));
    const trig = String(c['Creator.CreatorTriggerOperandStr'] ?? '').trim();
    const out = sym(trig, 'any');
    const img = String(tpl.ImageLowFileStr || '').trim();
    if (img) needImages.add(img);
    const parts = multi ? group.map((o) => {
      const q = U(tbox(o));
      return { x: r2(q.x - tb.x), y: r2(q.y - tb.y), w: q.w, h: q.h, color: hex(argb(o.fillColorBrush_SolidColorBrush)) || '#cbd5e1', ...(T(o) === 2 ? { shape: 'round' } : {}), ...(T(o) === 4 ? { pts: triPts(o) } : {}) };
    }) : null;
    items.push({
      id: id('neu'), type: 'creator', x: r2(tb.x), y: r2(Math.max(0, tb.y - 0.8)), ...(out ? { out } : { manual: true, label: 'Teil einlegen' }),
      ...(multi && out ? { look: 'hidden' } : {}),
      place: { x: tb.x, y: tb.y },
      object: {
        w: tb.w, h: tb.h, material: 'plastic', ...(hex(argb(tpl.fillColorBrush_SolidColorBrush)) ? { color: hex(argb(tpl.fillColorBrush_SolidColorBrush)) } : {}), ...(T(tpl) === 2 ? { shape: 'round' } : {}),
        ...(img && imgs[img] ? { img: imgs[img] } : {}), ...(parts ? { parts, z: zOf(tpl) } : {}), pick: true,
      },
    });
    if (multi) group.forEach((o) => tplShown.add(o)); else done.add(tpl);
  }
  // Abstands-Verbindungen, die nur die Vorlage halten, sind bedeutungslos
  const holdsTemplate = (j) => members(j, 'SpsVisuDistanceJointSpecific.JointMembersGuids').some((o) => tplShown.has(o));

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
    const lb = tbox(liq);
    // Gebiet des Behälters: Flüssigkeit, etwas Rand (Wände, Heizung) und die Rohre seiner Ventile
    const tankOps = new Set([...sup, ...drn].map((x) => x.op));
    const pipes = objs.filter((o) => T(o) === 20 && tankOps.has(String(o.TubeOperandStr ?? '').trim()));
    const area = { x0: lb.x - 1.5 * PX, y0: lb.y - 1.2 * PX, x1: lb.x + lb.w + 1.5 * PX, y1: lb.y + lb.h + 1.2 * PX };
    for (const pp of pipes) { const q = tbox(pp); area.x0 = Math.min(area.x0, q.x); area.y0 = Math.min(area.y0, q.y); area.x1 = Math.max(area.x1, q.x + q.w); area.y1 = Math.max(area.y1, q.y + q.h); }
    const inside = (o) => { const q = tbox(o); const cx = q.x + q.w / 2; const cy = q.y + q.h / 2; return cx >= area.x0 && cx <= area.x1 && cy >= area.y0 && cy <= area.y1; };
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

  // ----- Rechenobjekte → Logik der Anlage -----
  const OPS = { 100: 'and', 101: 'or', 102: 'xor', 103: 'add', 104: 'mul', 105: 'sub', 106: 'gt', 107: 'ge', 108: 'lt', 109: 'eq', 110: 'le', 111: 'inrange', 112: 'outrange', 119: 'sub', 120: 'bytes' };
  const logic = [];
  for (const c of objs.filter((o) => T(o) === 23 && !handled.has(o))) {
    if (c['Calculate.CalculateObjIsActive'] === false) continue;
    const code = c['Calculate.SelectedCalculateType']?.value__;
    const op = OPS[code];
    const outStr = c['Calculate.OutputOperandStr'];
    if (!op) { skip(`Rechenobjekt mit unbekannter Funktion ${code}`); continue; }
    if (isPlcOut(outStr)) { skip(`Rechenobjekt schreibt auf einen Ausgang der SPS (${clean(outStr).replace(/^[^.]+\./, '')})`); continue; }
    const out = sym(outStr, 'in');
    if (!out) { skip('Rechenobjekt ohne Ergebnis'); continue; }
    const ins = [1, 2, 3, 4].map((k) => {
      const raw = String(c[`Calculate.Input${k}OperandStr`] ?? '').trim();
      if (!raw) return '';
      const s0 = clean(raw);
      if (isConst(s0)) return s0;
      return `${raw.startsWith('!') ? '!' : ''}${sym(raw, 'any')}`;
    });
    while (ins.length && ins[ins.length - 1] === '') ins.pop();
    logic.push({ op, in: ins, out, ...(c['Calculate.InvertOutput'] ? { inv: true } : {}), ...(String(c['Calculate.DescriptionText'] || '').trim() ? { label: String(c['Calculate.DescriptionText']).trim() } : {}) });
  }

  // ----- übrige Objekte, in der Reihenfolge von PLC-Lab -----
  const lineOf = (o) => (Number(o.LineThickness) === 0 ? '' : hex(argb(o.lineColorBrush_SolidColorBrush)) || '#000000');
  const place = (o, b) => { const mi = mountInfo.get(o); return mi ? U({ ...b, x: b.x - mi.sx, y: b.y - mi.sy }) : U(b); };
  for (const o of objs) {
    if (done.has(o)) continue;
    const t = T(o);
    const b0 = box(o);
    const u = place(o, turned(b0));
    const fill = argb(o.fillColorBrush_SolidColorBrush);
    const z = zOf(o);
    const mi = mountInfo.get(o);
    const mount = mi?.id || mountOf.get(o);
    switch (t) {
      case 16: case 3: { // Grafischer Schalter, Windows-Button
        const main = t === 16 ? o.GraphicButtonOperandStr : o.ButtonOperandStr;
        const second = o.GraphicButtonContactModule2OperandStr;
        // Interner Merker (IM.…) mit zweitem Kontakt auf die SPS: der zweite zählt
        const name = /^IM\./.test(String(main)) && second && second !== '0' ? sym(second, 'in') : sym(main, 'in');
        if (!name) { skip('Taster ohne Signal'); break; }
        const contact = t === 16
          ? (o.GraphicButtonIsToggleButton === false ? 'latch' : o.GraphicButtonIsOpener ? 'NC' : 'NO')
          : (o.ButtonIsToggleButton ? 'latch' : o.ButtonIsOpener ? 'NC' : 'NO');
        const u2 = used.get(name);
        if (u2) u2.contact = contact;
        const lamp = sym(o.GraphicButtonSwitchFillColorOperandStr, 'out');
        const text = String(t === 16 ? o.GraphicButtonText ?? '' : o.ButtonText ?? '').trim();
        const selector = t === 16 && (opOf(o.GraphicButtonSwitchImageOperandStr) || String(o.GraphicButtonImageLowFileStr || '').trim());
        const high = hex(argb(o.GraphicButtonFillColorBrushHigh_SolidColorBrush));
        items.push({
          id: id('sf'), type: 'button', x: u.x, y: u.y, w: u.w, h: u.h, in: name, label: selector ? '' : text || name,
          look: t === 3 ? 'win' : selector ? 'selector' : 'round', z,
          ...(t === 16 && !selector && hex(fill) ? { color: hex(fill) } : {}), ...(t === 16 && lamp && high ? { litColor: high } : {}),
          ...(t === 16 && !selector && o.GraphicButtonIsOpener && /halt|not/i.test(text) ? { ring: '#facc15' } : {}),
          ...(lamp && lamp !== name ? { lamp } : {}), ...(isInternal(name) ? { contact } : {}),
        });
        break;
      }
      case 17: { // Lampe (auch Endlagenanzeige); ohne Signal: nur Bild (z. B. LED am Ventil)
        const name = sym(o.LampOperandStr, 'out');
        if (!name) { items.push({ id: id('obj'), type: 'object', ...u, fixed: true, deco: true, shape: 'round', color: hex(fill) || '#cbd5e1', line: lineOf(o), z, ...(mount ? { mount } : {}) }); break; }
        // Endlagen eines Zylinders zeigt der Zylinder selbst
        if (items.some((it) => it.type === 'cylinder' && it.look !== 'hidden' && (it.ext === name || it.home === name))) break;
        const high = argb(o.FillColorBrushHigh_SolidColorBrush);
        const text = String(o.LampText ?? '').trim();
        items.push({
          id: id('pf'), type: 'lamp', look: 'plc', x: u.x, y: u.y, w: u.w, h: u.h, out: name, color: lampColor(high), z,
          ...(hex(high) ? { litColor: hex(high) } : {}), ...(hex(fill) ? { color0: hex(fill) } : {}),
          ...(text && text !== 'Lamp' ? { label: text } : {}), ...(u.w < 0.6 ? { shape: 'round' } : {}), ...(mount ? { mount } : {}),
        });
        break;
      }
      case 18: { // Textfeld
        const text = String(o.GraphicLabelHeaderText ?? '').trim();
        const text2 = String(o.GraphicLabelText ?? '').replace(/\{\d+(?::[^}]*)?\}/g, '').trim(); // {0}: Platzhalter der Wertanzeige
        if (!text && !text2) break;
        if (items.some((it) => it.type === 'cylinder' && it.label === text)) break; // schon am Zylinder
        const fc = hex(argb(o.GraphicLabelFontColorBrush_SolidColorBrush));
        items.push({
          id: id('txt'), type: 'object', ...u, fixed: true, deco: true, look: 'text', label: text, z,
          ...(text2 ? { text2 } : {}), ...(hex(fill) ? { color: hex(fill) } : {}), ...(fc && fc !== '#000000' ? { textColor: fc } : {}),
          fontSize: r2(Math.min(0.9, Math.max(0.2, (Number(o.FontSizeGraphicLabel) || 14) / PX))), ...(mount ? { mount } : {}),
          ...(b0.rot === 90 || b0.rot === 270 ? { rot: b0.rot } : {}),
        });
        if (o.GraphicLabelTextOperandStr && o.GraphicLabelTextOperandStr !== '0') skip('Textfeld mit Wertanzeige (nur der Text)');
        break;
      }
      case 19: // Rahmen
        items.push({ id: id('frame'), type: 'object', ...u, fixed: true, deco: true, look: 'panel', z, ...(hex(fill) ? { color: hex(fill) } : {}) });
        break;
      case 1: case 2: case 4: { // Rechteck, Kreis, Dreieck
        const img = String(o.ImageLowFileStr || '').trim();
        if (img) needImages.add(img);
        const lsOp = opOf(o.LimitSwitchPropertyOperandStr);
        const lsSym = bySym.get(lsOp) || bySym.get(lsOp.replace(/^[^.]+\./, ''));
        const swOp = opOf(o.SwitchFillColorOperandStr);
        const litColor = hex(argb(o.fillColorBrushHigh_SolidColorBrush));
        if (o.IsDestroyer && !mount) { items.push({ id: id('ab'), type: 'destroyer', ...u, z, ...(hex(fill) ? { color: hex(fill) } : {}) }); break; }
        // Endschalter, der auf einen Ausgang schreibt (z. B. Hintergrundbild mit „QA1“), ist kein Sensor;
        // ebenso einer, dessen Signal ein Taster oder Rechenobjekt schreibt, einer auf einem bewegten Teil
        // oder an einem Gelenk, und einer, den ein Zylinder als Endlage übernommen hat.
        let sensor = '';
        if (lsOp) {
          if (lsSym?.area === 'Q' && lsSym.device !== 'IM') skip(`Endschalter auf Ausgang ${lsSym.name}`);
          else if (!written.has(lsOp) && !mount && !jointMember.has(o) && !consumedLS.has(o) && !tplShown.has(o)) sensor = sym(lsOp, 'in');
        }
        if (sensor) {
          const solid = swOp && swOp === lsOp;
          items.push({ id: id('bg'), type: 'sensor', ...u, in: sensor, kind: 'prox', z, ...(solid ? { look: 'solid', color: hex(fill) || '#006400', ...(litColor ? { litColor } : {}) } : {}) });
          break;
        }
        if (o.IsSensor && !o.IsPhysicObject) break; // unsichtbare Hilfsfläche
        const dyn = bodyType(o) === 2 && o.IsPhysicObject && !tplShown.has(o) && !mi;
        const color = hex(fill) || (img ? '' : '#cbd5e1');
        const lit = swOp ? sym(swOp, 'any') : '';
        items.push({
          id: id(dyn && !mount ? 'teil' : 'obj'), type: 'object', ...u, z,
          ...(dyn && !mount ? { material: 'plastic', pick: true } : { fixed: true, ...(o.IsPhysicObject && !tplShown.has(o) && collides(o) ? {} : { deco: true }) }),
          ...(color ? { color } : {}), ...(t === 2 ? { shape: 'round' } : {}), ...(t === 4 ? { pts: triPts(o) } : {}),
          line: lineOf(o), ...(lit ? { lit, ...(litColor ? { litColor } : {}) } : {}),
          ...(mount ? { mount } : {}), ...(img && imgs[img] ? { img: imgs[img] } : {}),
        });
        if (b0.rot % 90) skip('schräg gedrehtes Teil (als Kasten)');
        break;
      }
      case 11: { // Förderelement
        const fw = sym(o.ConvBeltMoveRightPropertyOperandStr, 'out');
        const bw = sym(o.ConvBeltMoveLeftPropertyOperandStr, 'out');
        const vStr = clean(o.VelocityConvBeltOperandStr);
        const v = Number(vStr.replace(',', '.'));
        const speedVar = !isConst(vStr) && vStr && vStr !== '0' ? sym(vStr, 'any') : '';
        items.push({
          id: id('band'), type: 'conveyor', x: u.x, y: u.y, w: u.w, h: u.h, look: 'plain', z, ...(hex(fill) ? { color: hex(fill) } : {}),
          ...(fw ? { out: fw } : bw ? { out: bw } : {}), ...(fw && bw ? { rev: bw } : {}),
          ...(speedVar ? { speedVar, speedScale: 0.5, speed: 2 } : { speed: Number.isFinite(v) && v > 0 ? Math.min(6, r2(v / 2)) : 2 }),
        });
        if (!fw && bw) skip('Band nur nach links (läuft jetzt mit dem Signal nach rechts)');
        break;
      }
      case 5: case 10: case 9: case 22: case 23: break; // Gruppe, schon verarbeitet
      case 6: if (!holdsTemplate(o)) skip('Distanz-Verbindung'); break;
      case 7: skip('Gelenk-Verbindung (Drehung)'); break;
      case 8: if (!handled.has(o)) skip('Rad-Verbindung (Drehung)'); break;
      case 12: break; // Schweiß-Verbindung: Baugruppe
      case 14: skip('Tacho-Anzeige'); break;
      case 15: skip('Schieberegler'); break;
      case 20: skip('Rohrleitung'); break;
      case 21: skip('Flüssigkeit (Behälter: im SPS-Labor als 🛢 Behälter neu anlegen)'); break;
      case 24: { // Digital-Anzeige: mit Stellrädern → Zahlensteller, sonst reine Anzeige
        if (!o.IsBcdGaugeWithPushWheelSwitch) { skip('Digital-Anzeige'); break; }
        const name = sym(o.BcdGaugeOperandStr, 'in');
        if (!name) { skip('Zahlensteller ohne Signal'); break; }
        const n = Number(o.CharacterCountBcdGauge) || 2;
        if (n > 4) notes.push(`Zahlensteller ${name}: höchstens 4 Stellen (in PLC-Lab ${n})`);
        words.add(name);
        items.push({ id: id('zs'), type: 'dial', ...u, in: name, digits: Math.min(4, n), value: 0, label: '', z });
        break;
      }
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
  for (const [name, u] of used) {
    if (seen.has(name)) continue;
    seen.add(name);
    const kind = nameKind(name, u);
    io.push({
      id: `io${++k}`, kind, name, desc: u.sym?.comment || '', addr: u.sym ? addrOf(u.sym) : '',
      ...(kind === 'in' ? { contact: u.contact || 'NO' } : {}), ...(words.has(name) ? { type: 'INT' } : {}),
    });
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
  // Klemmung (Arretierung): PLC-Lab kennt sie nicht, die Anlage bildet das Signal nur (z. B. „klemmung“ = Ventil ODER
  // Testtaster). Liest es sonst niemand (außer einer Leuchte) und gibt es genau eine senkrechte Achse mit Auf und Ab, hält es diese fest.
  const readNames = new Set([...logic.flatMap((l) => l.in.map((x) => String(x).replace(/^!+/, ''))), ...items.flatMap((it) => Object.entries(it).filter(([key, v]) => key !== 'lit' && typeof v === 'string').map(([, v]) => v))]);
  const clampSig = [...new Set(logic.map((l) => l.out))].filter((x) => /klemm|clamp/i.test(x) && internals.has(x) && !readNames.has(x));
  const axes = items.filter((it) => it.type === 'cylinder' && /^(up|down)$/.test(it.dir) && it.out && it.ret);
  if (clampSig.length === 1 && axes.length === 1) {
    axes[0].clamp = clampSig[0];
    notes.push(`Klemmung „${clampSig[0]}“ an der senkrechten Achse (${axes[0].out}/${axes[0].ret}) eingetragen: Sie fährt nur, solange die Klemmung gelöst ist (⚙ Zylinder → „Klemmung lösen“)`);
  }
  if (internals.size) notes.push(`Merker der Anlage (PLC-Lab „IM“, nicht in der Zuordnungstabelle): ${[...internals.keys()].join(', ')}`);
  if (logic.length) notes.push(`${logic.length} Rechenobjekt${logic.length === 1 ? '' : 'e'} als Logik der Anlage übernommen`);
  for (const [what, c] of skipped) notes.push(`Nicht übernommen: ${what}${c > 1 ? ` (${c}×)` : ''}`);
  const missing = [...needImages].filter((f) => !imgs[f]);
  if (missing.length) notes.push(`Bilder fehlen (neben der .plclab-Datei mit auswählen): ${missing.join(', ')}`);
  const init = io.find((x) => x.kind === 'in' && /^(x?INIT|RESET)$/i.test(x.name))?.name;
  const plant = {
    v: 2, w: Math.min(60, Math.max(6, W)), h: Math.min(40, Math.max(4, H)), order: 'list', items,
    ...(logic.length ? { logic } : {}), ...(internals.size ? { internal: [...internals.keys()] } : {}),
    ...(clocks.size ? { clocks: [...clocks].map(([name, hz]) => ({ name, hz })) } : {}),
  };
  return { plant, io, ...(init ? { init } : {}), notes, images: [...needImages] };
}

/** Dreieck: Eckpunkte (PointList, Anteile 0…1) gedreht wie das Objekt, als Anteile des gedrehten Kastens. */
function triPts(o) {
  const list = nrbfList(o['SpsVisuTriangleSpecific.PointList']);
  const pts = list.length >= 3 ? list.map((p) => [Number(p._x) || 0, Number(p._y) || 0]) : [[0.5, 0], [0, 1], [1, 1]];
  const w0 = Number(o.SvoWidth) || 1;
  const h0 = Number(o.SvoHeight) || 1;
  const a = ((Number(o.RotateAngleDegrees) || 0) * Math.PI) / 180;
  const rot = pts.map(([fx, fy]) => { const x = (fx - 0.5) * w0; const y = (fy - 0.5) * h0; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; });
  const xs = rot.map((p) => p[0]);
  const ys = rot.map((p) => p[1]);
  const r = Math.round(((Number(o.RotateAngleDegrees) || 0) % 180 + 180) % 180);
  const [w1, h1] = r === 90 ? [h0, w0] : r === 0 ? [w0, h0] : [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  return rot.map(([x, y]) => [r2(x / w1 + 0.5), r2(y / h1 + 0.5)]);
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
