// ==================== PLC-Lab-Dateien im Format V4 (.plclabV4) ====================
//
// Seit PLC-Lab 3.5 ist der Inhalt des Zip-Eintrags („PLC-Lab Zip-Entry V1.0“) keine .NET-Serialisierung mehr,
// sondern Protobuf (protobuf-net):
//
//   Kopf:      Länge (1 Byte) + „PLC-Lab-2D“, dann drei Int32 (Version 3, 5, 0|1)
//   Abschnitte: je Int32 Art, Int32 (1), Int32 Länge, dann so viele Bytes Protobuf
//     Art  5 – Projekt (Versionen, Skript)
//     Art 10 – Geräte: wiederholt 1 { 1: Name, 2: { 7: { 1: Art, 2: Name, <n>: { 1: Symbol … } } } }
//              Symbol: 1: Name, 2: { 2: Bit, 3: Byte, 5: Bits, 7: Datentyp, 8: Kommentar, 10: E/A/M…, 11: I/Q/M… }
//     Art 15 – benutzte Symbole (Gerät, Name)
//     Art 20 – je Objekt der Anlage eines (SpsVisuObject)
//
// Die Feldnummern eines Objekts sind fest je Eigenschaft (über alle Objektarten). Hergeleitet durch Abgleich
// derselben Anlage in beiden Formaten und der Reihenfolge der Eigenschaften im alten Format (siehe FIELDS).
// plclabReadV4 liefert dasselbe wie plclabRead für das alte Format, damit plclabToSps unverändert bleibt.

const MAGIC = 'PLC-Lab-2D';

/** Beginnt der (entpackte) Inhalt mit dem Kopf des Formats V4? */
export function isPlclabV4(raw) {
  if (!raw || raw.length < 1 + MAGIC.length || raw[0] !== MAGIC.length) return false;
  for (let i = 0; i < MAGIC.length; i++) if (raw[1 + i] !== MAGIC.charCodeAt(i)) return false;
  return true;
}

// ----- Protobuf ohne Schema -----
function varint(b, st) {
  let lo = 0;
  let hi = 0;
  let shift = 0;
  let x;
  do {
    if (st.p >= b.length) throw new Error('PLC-Lab V4: Daten abgeschnitten');
    x = b[st.p++];
    if (shift < 28) lo |= (x & 0x7f) << shift;
    else if (shift === 28) { lo |= (x & 0x0f) << 28; hi |= (x & 0x7f) >> 4; } else hi |= (x & 0x7f) << (shift - 32);
    shift += 7;
  } while (x & 0x80);
  // Negative Int32/Int64 (z. B. ZIndex −1) stehen als 10-Byte-Varint: als Zahl mit Vorzeichen lesen
  return hi & 0x80000000 ? (hi | 0) * 4294967296 + (lo >>> 0) : hi * 4294967296 + (lo >>> 0);
}

/** Nachricht → Map Feldnummer → [Werte]; Werte: Zahl (varint/double/float) oder Uint8Array (Länge). */
function fields(b) {
  const out = new Map();
  const st = { p: 0 };
  while (st.p < b.length) {
    const key = varint(b, st);
    const f = Math.floor(key / 8);
    const w = key & 7;
    let v;
    if (w === 0) v = varint(b, st);
    else if (w === 1) { v = new DataView(b.buffer, b.byteOffset + st.p, 8).getFloat64(0, true); st.p += 8; } else if (w === 5) { v = new DataView(b.buffer, b.byteOffset + st.p, 4).getFloat32(0, true); st.p += 4; } else if (w === 2) {
      const len = varint(b, st);
      v = b.subarray(st.p, st.p + len);
      st.p += len;
    } else throw new Error(`PLC-Lab V4: unbekannter Feldtyp ${w}`);
    if (st.p > b.length) throw new Error('PLC-Lab V4: Daten abgeschnitten');
    if (!out.has(f)) out.set(f, []);
    out.get(f).push(v);
  }
  return out;
}
const dec = new TextDecoder();
const one = (m, f) => m.get(f)?.[0];
const str = (m, f) => { const v = one(m, f); return v instanceof Uint8Array ? dec.decode(v) : v == null ? '' : String(v); };
const num = (m, f) => { const v = one(m, f); return typeof v === 'number' ? v : 0; };
const msg = (m, f) => { const v = one(m, f); return v instanceof Uint8Array ? fields(v) : new Map(); };

/** Abschnitte des Inhalts: [{ type, bytes }]. */
function sections(raw) {
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let p = 1 + MAGIC.length + 12;
  const out = [];
  while (p + 12 <= raw.length) {
    const type = dv.getInt32(p, true);
    const len = dv.getInt32(p + 8, true);
    p += 12;
    if (len < 0 || p + len > raw.length) throw new Error('PLC-Lab V4: Abschnitt mit falscher Länge');
    out.push({ type, bytes: raw.subarray(p, p + len) });
    p += len;
  }
  return out;
}

// ----- Feldnummern der Objekt-Eigenschaften → Namen wie im alten Format -----
// Art: s = Text, n = Zahl, b = Ja/Nein, e = Aufzählung ({ value__ }), pt = Punkt ({ _x, _y }), g = GUID,
// gl = Liste von GUIDs, brush = einfarbiger Pinsel ({ SerializeColor: { aRgbBytes } })
const FIELDS = {
  1: ['SpsVisuObjType', 'e'],
  26: ['RotateAngleDegrees', 'n'],
  27: ['TopPos', 'n'],
  28: ['LeftPos', 'n'],
  29: ['SvoWidth', 'n'],
  30: ['SvoHeight', 'n'],
  31: ['SizePos.ObjectDescription', 's'],
  34: ['fillColorBrush_SolidColorBrush', 'brush'],
  37: ['fillColorBrushHigh_SolidColorBrush', 'brush'],
  38: ['SwitchFillColorOperandStr', 's'],
  45: ['ImageLowFileStr', 's'],
  46: ['ImageHighFileStr', 's'],
  54: ['lineColorBrush_SolidColorBrush', 'brush'],
  55: ['LineThickness', 'n'],
  56: ['IsPhysicObject', 'b'],
  57: ['IsSensor', 'b'],
  64: ['BodyTypeOfObject', 'e'],
  68: ['MasterOfPhysicsGroup', 'b'],
  69: ['ZIndex', 'n'],
  70: ['CollisionCategories', 'n'],
  75: ['CreatorId', 'n'],
  79: ['IsDestroyer', 'b'],
  90: ['LimitSwitchPropertyOperandStr', 's'],
  93: ['LimitSwitchIsOpener', 'b'],
  // Erzeuger
  102: ['Creator.CreatorId', 'n'],
  103: ['Creator.CreatorTriggerOperandStr', 's'],
  // Rechenobjekt
  114: ['Calculate.Input1OperandStr', 's'],
  116: ['Calculate.Input2OperandStr', 's'],
  118: ['Calculate.Input3OperandStr', 's'],
  120: ['Calculate.Input4OperandStr', 's'],
  122: ['Calculate.OutputOperandStr', 's'],
  124: ['Calculate.InvertOutput', 'b'],
  125: ['Calculate.CalculateObjIsActive', 'b'],
  126: ['Calculate.DescriptionText', 's'],
  127: ['Calculate.SelectedCalculateType', 'e'],
  // Förderelement
  272: ['VelocityConvBeltOperandStr', 's'],
  274: ['ConvBeltMoveRightPropertyOperandStr', 's'],
  276: ['ConvBeltMoveLeftPropertyOperandStr', 's'],
  // Verbindungen
  299: ['SpsVisuDistanceJointSpecific.JointMembersGuids', 'gl'],
  307: ['SpsVisuWeldJointSpecific.JointMembersGuids', 'gl'],
  321: ['WheelJoints.MoveClockwiseOperandStr', 's'],
  335: ['SpsVisuWheelJointSpecific.JointMembersGuids', 'gl'],
  338: ['SpsVisuSolidJointSpecific.JointMembersGuids', 'gl'],
  393: ['SpsVisuRevoluteJointSpecific.JointMembersGuids', 'gl'],
  // Prismen-Gelenk (Zylinder)
  394: ['PrismaticJoints.LengthPrismaticJoint', 'n'],
  395: ['PrismaticJoints.StartPointPrismaticJoint', 'pt'],
  396: ['PrismaticJoints.EndPointPrismaticJoint', 'pt'],
  411: ['PrismaticJoints.MoveToMinimumOperandStr', 's'],
  413: ['PrismaticJoints.MoveToMaximumOperandStr', 's'],
  415: ['PrismaticJoints.MaximumSensorPropertyOperandStr', 's'],
  417: ['PrismaticJoints.MinimumSensorPropertyOperandStr', 's'],
  419: ['PrismaticJoints.MinimumSensorIsOpener', 'b'],
  420: ['PrismaticJoints.MaximumSensorIsOpener', 'b'],
  406: ['PrismaticJoints.ReverseVelocityIfMoveOperandsAreZero', 'b'],
  451: ['SpsVisuPrismaticJointSpecific.JointMembersGuids', 'gl'],
  // Flüssigkeit
  452: ['LiquidObject.WaterSupply01PropertyOperandStr', 's'],
  454: ['LiquidObject.WaterSupply02PropertyOperandStr', 's'],
  456: ['LiquidObject.WaterSupply03PropertyOperandStr', 's'],
  460: ['LiquidObject.WaterDrain01PropertyOperandStr', 's'],
  462: ['LiquidObject.WaterDrain02PropertyOperandStr', 's'],
  464: ['LiquidObject.WaterDrain03PropertyOperandStr', 's'],
  468: ['LiquidObject.StartingFillLevelInPercent', 'n'],
  469: ['LiquidObject.MaxFillLevelIncrements', 'n'],
  471: ['LiquidObject.FillLevelPropertyOperandStr', 's'],
  473: ['LiquidObject.FillLevelAreaBit1PropertyOperandStr', 's'],
  475: ['LiquidObject.FillLevelAreaBit2PropertyOperandStr', 's'],
  477: ['LiquidObject.FillLevelAreaBit1IsOpener', 'b'],
  478: ['LiquidObject.FillLevelAreaBit2IsOpener', 'b'],
  481: ['SpsVisuTriangleSpecific.PointList', 'pts'],
  // Windows-Button
  483: ['ButtonText', 's'],
  484: ['ButtonIsOpener', 'b'],
  485: ['ButtonIsToggleButton', 'b'],
  486: ['ButtonOperandStr', 's'],
  // Grafischer Schalter
  488: ['GraphicButtonText', 's'],
  489: ['GraphicButtonIsOpener', 'b'],
  491: ['GraphicButtonIsToggleButton', 'b'],
  499: ['GraphicButtonContactModule2OperandStr', 's'],
  493: ['GraphicButtonOperandStr', 's'],
  505: ['GraphicButtonSwitchFillColorOperandStr', 's'],
  498: ['FontSizeGraphicButton', 'n'],
  504: ['GraphicButtonFillColorBrushHigh_SolidColorBrush', 'brush'],
  507: ['GraphicButtonSwitchImageOperandStr', 's'],
  509: ['GraphicButtonImageLowFileStr', 's'],
  // Lampe
  543: ['LampText', 's'],
  544: ['LampOperandStr', 's'],
  555: ['FillColorBrushHigh_SolidColorBrush', 'brush'],
  556: ['FontSizeLamp', 'n'],
  // Rohrleitung
  559: ['TubeOperandStr', 's'],
  // Textfeld
  576: ['GraphicLabelHeaderText', 's'],
  577: ['GraphicLabelText', 's'],
  578: ['GraphicLabelTextOperandStr', 's'],
  581: ['GraphicLabelOperandStr', 's'],
  589: ['GraphicLabelFontColorBrush_SolidColorBrush', 'brush'],
  593: ['FontSizeGraphicLabel', 'n'],
  // Gruppe: Mitglieder (GUIDs), Untergruppen, Physik-Gruppe (bewegt sich als ein Körper)
  631: ['groupSpecific.GroupSpecificData', 'grp'],
  632: ['groupSpecific.SubGroupsSpecificDatas', 'grps'],
  633: ['IsPhysicGroup', 'b'],
  636: ['SpsVisuObjData.ObjectGuid', 'g'],
};

/** Pinsel { 1: { 1: Farbe { 1: a, 1: r, 1: g, 1: b } } } → wie im alten Format. Verlauf u. a. → null. */
function brush(m) {
  const solid = msg(m, 1);
  const col = msg(solid, 1);
  const bytes = col.get(1) || [];
  // Bytes stehen einzeln (wiederholtes Feld) oder gepackt
  const list = bytes.length === 1 && bytes[0] instanceof Uint8Array ? [...bytes[0]] : bytes.filter((x) => typeof x === 'number');
  return list.length >= 4 ? { SerializeColor: { aRgbBytes: list.slice(0, 4) } } : null;
}

/** Gruppe { 1: { 1: GUID … } } → { GroupMembersGuids: [GUID] } wie im alten Format. */
function group(m) {
  return { GroupMembersGuids: (msg(m, 1).get(1) || []).map((x) => (x instanceof Uint8Array ? dec.decode(x).toLowerCase() : '')) };
}

function readObject(b) {
  const m = fields(b);
  const o = { $class: 'Mhj.SpsVisu.Ui.SpsVisuObjects.SpsVisuObject' };
  for (const [f, [name, kind]] of Object.entries(FIELDS)) {
    const k = Number(f);
    if (kind === 'b') { o[name] = num(m, k) !== 0; continue; }
    if (!m.has(k)) continue;
    if (kind === 's') o[name] = str(m, k);
    else if (kind === 'n') o[name] = num(m, k);
    else if (kind === 'e') o[name] = { value__: num(m, k) };
    else if (kind === 'g') o[name] = str(m, k).toLowerCase();
    else if (kind === 'pt') { const p = msg(m, k); o[name] = { _x: num(p, 1), _y: num(p, 2) }; } else if (kind === 'gl') o[name] = (msg(m, k).get(1) || []).map((x) => (x instanceof Uint8Array ? dec.decode(x).toLowerCase() : ''));
    else if (kind === 'brush') o[name] = brush(msg(m, k));
    else if (kind === 'pts') o[name] = (msg(m, k).get(1) || []).map((x) => { const q = fields(x); return { _x: num(q, 1), _y: num(q, 2) }; });
    else if (kind === 'grp') o[name] = group(msg(m, k));
    else if (kind === 'grps') o[name] = (m.get(k) || []).flatMap((x) => (x instanceof Uint8Array ? (fields(x).get(1) || []).map((g) => group(fields(g))) : []));
  }
  return o;
}

const AREA = { E: 'I', I: 'I', A: 'Q', Q: 'Q', M: 'M' };

/** Symbole eines Geräts: das Feld der Geräte-Nachricht, das eine Liste { 1: Name, 2: { …, 10, 11 } } ist. */
function deviceSymbols(dev) {
  for (const [, vals] of dev) {
    for (const v of vals) {
      if (!(v instanceof Uint8Array) || !v.length) continue;
      let list;
      try { list = fields(v).get(1); } catch (_) { continue; }
      if (!list?.length || !(list[0] instanceof Uint8Array)) continue;
      let entries;
      try { entries = list.map((e) => fields(e)); } catch (_) { continue; }
      if (!entries.every((e) => e.get(1)?.[0] instanceof Uint8Array && e.get(2)?.[0] instanceof Uint8Array)) continue;
      const syms = entries.map((e) => ({ name: str(e, 1), d: msg(e, 2) }));
      if (syms.some((s) => !s.d.has(11) && !s.d.has(10))) continue;
      return syms;
    }
  }
  return [];
}

/** Inhalt (entpackt) → { symbols, objects } wie plclabRead. */
export function plclabReadV4(raw) {
  if (!isPlclabV4(raw)) throw new Error('Keine PLC-Lab-Datei im Format V4');
  const symbols = [];
  const objects = [];
  for (const s of sections(raw)) {
    if (s.type === 10) {
      for (const d of fields(s.bytes).get(1) || []) {
        const dm = fields(d);
        const device = str(dm, 1);
        const dev = msg(msg(dm, 2), 7);
        for (const { name, d: v } of deviceSymbols(dev)) {
          const area = str(v, 11) || str(v, 10);
          symbols.push({
            device, name,
            area: AREA[area.charAt(0).toUpperCase()] || '',
            byte: num(v, 3), bit: num(v, 2), bits: num(v, 5) || 1,
            type: str(v, 7).split(',')[0].replace(/^System\./, ''),
            comment: str(v, 8),
          });
        }
      }
    } else if (s.type === 20) objects.push(readObject(s.bytes));
  }
  return { symbols, objects };
}
