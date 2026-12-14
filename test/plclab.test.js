import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { nrbfParse, nrbfParseAll, nrbfList } from '../src/import/nrbf.js';
import { plclabUnzip, plclabRead, plclabToSps, tagTableToIo } from '../src/import/plclab.js';

// ---------- kleiner NRBF-Schreiber für die Tests ----------
const enc = new TextEncoder();
function w() {
  const b = [];
  const o = {
    u8: (v) => { b.push(v & 0xff); return o; },
    i32: (v) => { const x = new DataView(new ArrayBuffer(4)); x.setInt32(0, v, true); b.push(...new Uint8Array(x.buffer)); return o; },
    f64: (v) => { const x = new DataView(new ArrayBuffer(8)); x.setFloat64(0, v, true); b.push(...new Uint8Array(x.buffer)); return o; },
    str: (s) => { const e = enc.encode(s); let n = e.length; do { let c = n & 0x7f; n >>= 7; if (n) c |= 0x80; b.push(c); } while (n); b.push(...e); return o; },
    bytes: () => new Uint8Array(b),
  };
  return o;
}
/** Ein Datenstrom: Kopf, Bibliothek, Klasse { Name: String, X: Double, Liste: Byte[] , Selbst: Verweis }, Ende. */
function stream(name, x) {
  return w().u8(0).i32(1).i32(-1).i32(1).i32(0) // Kopf, Wurzel = 1
    .u8(12).i32(2).str('Lib, Version=1.0')
    .u8(5).i32(1).str('My.Thing').i32(4).str('Name').str('X').str('Liste').str('Selbst')
    .u8(1).u8(0).u8(7).u8(2) // String, Primitive, PrimitiveArray, Object
    .u8(6).u8(2) // Double, Byte
    .i32(2)
    .u8(6).i32(3).str(name) // Name
    .f64(x) // X
    .u8(9).i32(4) // Liste → Verweis 4
    .u8(9).i32(1) // Selbst → Verweis auf sich
    .u8(15).i32(4).i32(3).u8(2).u8(255).u8(1).u8(2) // Byte[] {255,1,2}
    .u8(11)
    .bytes();
}

test('NRBF: Klasse mit Typen, Verweisen und Byte-Array; mehrere Ströme hintereinander', () => {
  const a = stream('Lüfter', 1.5);
  const o = nrbfParse(a);
  assert.equal(o.$class, 'My.Thing');
  assert.equal(o.Name, 'Lüfter');
  assert.equal(o.X, 1.5);
  assert.deepEqual([...o.Liste], [255, 1, 2]);
  assert.equal(o.Selbst, o, 'Verweis aufgelöst');
  const both = new Uint8Array([...a, ...stream('B', 2)]);
  assert.deepEqual(nrbfParseAll(both).map((x) => x.Name), ['Lüfter', 'B']);
  assert.deepEqual(nrbfList({ _items: new Uint8Array([1, 2, 3]), _size: 2 }), [1, 2]);
});

test('PLC-Lab: Zip entpacken (deflate) und Inhalt lesen', async () => {
  const raw = stream('X', 3);
  const data = deflateRawSync(raw);
  const name = enc.encode('PLC-Lab Zip-Entry V1.0');
  const head = new Uint8Array(30);
  const dv = new DataView(head.buffer);
  dv.setUint32(0, 0x04034b50, true); dv.setUint16(8, 8, true); dv.setUint16(26, name.length, true);
  const zip = new Uint8Array([...head, ...name, ...data, ...new Uint8Array(40)]); // dahinter: Verzeichnis (hier Nullen)
  assert.deepEqual([...(await plclabUnzip(zip))], [...raw]);
  assert.equal(plclabRead(raw).objects.length, 0);
});

// ---------- Umsetzung (Modell wie aus plclabRead) ----------
const guid = (n) => ({ $class: 'System.Guid', _a: n, _b: 0, _c: 0, _d: 0, _e: 0, _f: 0, _g: 0, _h: 0, _i: 0, _j: 0, _k: 0 });
const color = (a, r, g, b) => ({ SerializeColor: { aRgbBytes: { _items: new Uint8Array([a, r, g, b]), _size: 4 } } });
const obj = (type, desc, x, y, w, h, extra = {}) => ({ $class: 'Mhj.SpsVisu.Ui.SpsVisuObjects.SpsVisuObject', SpsVisuObjType: { value__: type }, 'SizePos.ObjectDescription': desc, LeftPos: x, TopPos: y, SvoWidth: w, SvoHeight: h, RotateAngleDegrees: 0, ...extra });
const symbols = [
  { device: 'Advanced', name: 'S1', area: 'I', byte: 0, bit: 0, bits: 1, type: 'Boolean', comment: 'Start' },
  { device: 'Advanced', name: 'H1', area: 'Q', byte: 0, bit: 1, bits: 1, type: 'Boolean', comment: '' },
  { device: 'Advanced', name: 'Y1', area: 'Q', byte: 0, bit: 0, bits: 1, type: 'Boolean', comment: '' },
  { device: 'Advanced', name: 'B0', area: 'I', byte: 0, bit: 1, bits: 1, type: 'Boolean', comment: '' },
  { device: 'Advanced', name: 'B1', area: 'I', byte: 0, bit: 2, bits: 1, type: 'Boolean', comment: '' },
  { device: 'Advanced', name: 'Anzeige', area: 'Q', byte: 100, bit: 0, bits: 16, type: 'UInt16', comment: '' },
];

test('PLC-Lab → SPS-Labor: Taster, Lampe, Text, Zylinder mit Endlagen, Symbole mit Adressen', () => {
  const body = obj(1, 'Zylinder', 400, 200, 100, 40, { RotateAngleDegrees: 180, BodyTypeOfObject: { value__: 0 }, IsPhysicObject: true, 'SpsVisuObjData.ObjectGuid': guid(1) });
  const rod = obj(1, 'Rechteck', 390, 210, 110, 20, { RotateAngleDegrees: 180, BodyTypeOfObject: { value__: 2 }, IsPhysicObject: true, 'SpsVisuObjData.ObjectGuid': guid(2) });
  const model = {
    symbols,
    objects: [
      obj(16, 'Grafischer Schalter', 40, 40, 60, 60, { GraphicButtonOperandStr: 'Advanced.S1', GraphicButtonText: 'Start', GraphicButtonIsToggleButton: true, GraphicButtonIsOpener: false }),
      obj(17, 'Lampe', 140, 40, 40, 40, { LampOperandStr: 'Advanced.H1', FillColorBrushHigh_SolidColorBrush: color(255, 255, 27, 32) }),
      obj(18, 'Grafisches Textfeld', 40, 120, 200, 30, { GraphicLabelHeaderText: 'Presse', fillColorBrush_SolidColorBrush: color(255, 255, 253, 140), FontSizeGraphicLabel: 20 }),
      obj(18, 'Grafisches Textfeld', 420, 160, 60, 30, { GraphicLabelHeaderText: 'MM1' }),
      body, rod,
      { ...obj(9, undefined, undefined, undefined, undefined, undefined), 'Joints.ObjectDescription': 'Prismen-Gelenk', 'PrismaticJoints.LengthPrismaticJoint': 100,
        'PrismaticJoints.MoveToMaximumOperandStr': 'Advanced.Y1', 'PrismaticJoints.MoveToMinimumOperandStr': '0',
        'PrismaticJoints.MaximumSensorPropertyOperandStr': 'Advanced.B1', 'PrismaticJoints.MinimumSensorPropertyOperandStr': 'Advanced.B0',
        'SpsVisuPrismaticJointSpecific.JointMembersGuids': { _items: [guid(1), guid(2)], _size: 2 } },
      obj(8, undefined, undefined, undefined, undefined, undefined, { 'Joints.ObjectDescription': 'Rad-Verbindung' }),
    ],
  };
  const r = plclabToSps(model);
  const by = (t) => r.plant.items.filter((x) => x.type === t);
  assert.equal(by('button')[0].in, 'S1');
  assert.equal(by('button')[0].label, 'Start');
  assert.equal(by('lamp')[0].color, 'red');
  const text = r.plant.items.find((x) => x.look === 'text');
  assert.equal(text.label, 'Presse');
  assert.equal(text.color, '#fffd8c');
  const [cyl] = by('cylinder');
  assert.deepEqual([cyl.id, cyl.dir, cyl.out, cyl.ret, cyl.ext, cyl.home, cyl.label], ['mm1', 'left', 'Y1', undefined, 'B1', 'B0', 'MM1']);
  assert.ok(!r.plant.items.some((x) => x.type === 'object' && x.look === 'text' && x.label === 'MM1'), 'Beschriftung am Zylinder, nicht doppelt');
  assert.ok(!r.plant.items.some((x) => x.type === 'object' && !x.look), 'Gehäuse und Stange stecken im Zylinder');
  const row = (n) => r.io.find((x) => x.name === n);
  assert.deepEqual([row('S1').kind, row('S1').addr, row('S1').contact, row('S1').desc], ['in', '%I0.0', 'NO', 'Start']);
  assert.deepEqual([row('Y1').kind, row('Y1').addr], ['out', '%Q0.0']);
  assert.equal(row('Anzeige').addr, '%QW100', 'Symbol ohne Anlage kommt mit');
  assert.match(r.notes.join(' '), /Rad-Verbindung/);
});

test('TIA-Variablentabelle (.xml) → Zuordnungstabelle (E/A → I/Q)', () => {
  const rows = tagTableToIo('<?xml version="1.0"?><Tagtable name="x"><Tag type="BOOL" remark="Lüfter 1" addr="%E0.0">L1</Tag><Tag type="BOOL" remark="" addr="%A0.2">Grün</Tag></Tagtable>');
  assert.deepEqual(rows.map((x) => [x.kind, x.name, x.addr, x.desc]), [['in', 'L1', '%I0.0', 'Lüfter 1'], ['out', 'Grün', '%Q0.2', '']]);
});

test('PLC-Lab → SPS-Labor: Flüssigkeit wird zum Behälter (Zuläufe, Ablass, Bereiche, Rechenobjekt, Heizung, Rührwerk)', () => {
  const sy = (n, area, byte, bit) => ({ device: 'Advanced', name: n, area, byte, bit, bits: 1, type: 'Boolean', comment: '' });
  const model = {
    symbols: [sy('Q1', 'Q', 0, 1), sy('Q2', 'Q', 0, 2), sy('Q3', 'Q', 0, 3), sy('Heizung', 'Q', 0, 5), sy('M1', 'Q', 0, 6), sy('B1', 'I', 0, 1), sy('B2', 'I', 0, 2), sy('B3', 'I', 0, 3)],
    objects: [
      obj(21, 'Flüssigkeits-Objekt', 400, 300, 160, 280, {
        'LiquidObject.WaterSupply01PropertyOperandStr': '0-10 bool Advanced.Q1', 'LiquidObject.WaterSupply02PropertyOperandStr': '0-10 bool Advanced.Q2',
        'LiquidObject.WaterDrain01PropertyOperandStr': '0-20 bool Advanced.Q3', 'LiquidObject.MaxFillLevelIncrements': 1000,
        'LiquidObject.FillLevelPropertyOperandStr': 'IM.MW5', 'LiquidObject.FillLevelAreaBit1PropertyOperandStr': '0-10 bool Advanced.B1',
        'LiquidObject.FillLevelAreaBit2PropertyOperandStr': '980-1000 bool Advanced.B3', 'LiquidObject.StartingFillLevelInPercent': 5 }),
      obj(1, 'Rechteck', 380, 280, 200, 320), // Gefäßwand
      obj(1, 'Rechteck', 380, 450, 20, 90, { SwitchFillColorOperandStr: 'Advanced.Heizung' }),
      obj(20, 'Rohrleitung', 300, 200, 100, 50, { TubeOperandStr: 'Advanced.Q1' }),
      obj(18, 'Grafisches Textfeld', 600, 300, 40, 25, { GraphicLabelHeaderText: 'B3', GraphicLabelOperandStr: 'Advanced.B3' }),
      obj(8, undefined, undefined, undefined, undefined, undefined, { 'WheelJoints.MoveClockwiseOperandStr': 'Advanced.M1' }),
      obj(23, 'Calculator-Objekt', 700, 400, 100, 20, { 'Calculate.Input1OperandStr': 'IM.MW5', 'Calculate.Input2OperandStr': '500', 'Calculate.OutputOperandStr': 'Advanced.B2' }),
    ],
  };
  const r = plclabToSps(model);
  const tank = r.plant.items.find((x) => x.type === 'tank');
  assert.deepEqual([tank.in1, tank.in2, tank.drain, tank.heat, tank.stir, tank.empty, tank.mid, tank.full], ['Q1', 'Q2', 'Q3', 'Heizung', 'M1', 'B1', 'B2', 'B3']);
  assert.deepEqual([tank.emptyAt, tank.midAt, tank.fullAt, tank.rate, tank.drainRate, tank.startLevel], [0.01, 0.5, 0.98, 0.1, 0.2, 0.05]);
  assert.equal(r.plant.items.length, 1, 'Wand, Heizfläche, Rohr und Beschriftung B3 gehen im Behälter auf');
  assert.ok(!r.notes.some((n) => /Rad-Verbindung|Rechenobjekt|Rohrleitung|Flüssigkeit/.test(n)), r.notes.join(' | '));
  assert.match(r.notes.join(' '), /IM\.MW5/);
});

// ---------- Format V4 (.plclabV4, Protobuf) ----------
function pb() {
  const b = [];
  const vint = (n) => { let v = BigInt.asUintN(64, BigInt(n)); do { let c = Number(v & 0x7fn); v >>= 7n; if (v) c |= 0x80; b.push(c); } while (v); };
  const o = {
    v: (f, n) => { vint(f * 8); vint(n); return o; },
    d: (f, x) => { vint(f * 8 + 1); const a = new DataView(new ArrayBuffer(8)); a.setFloat64(0, x, true); b.push(...new Uint8Array(a.buffer)); return o; },
    s: (f, x) => { const e = typeof x === 'string' ? enc.encode(x) : x; vint(f * 8 + 2); vint(e.length); b.push(...e); return o; },
    bytes: () => new Uint8Array(b),
  };
  return o;
}
function v4File(sections) {
  const out = [10, ...enc.encode('PLC-Lab-2D')];
  const i32 = (n) => { const a = new DataView(new ArrayBuffer(4)); a.setInt32(0, n, true); out.push(...new Uint8Array(a.buffer)); };
  i32(3); i32(5); i32(1);
  for (const [t, bytes] of sections) { i32(t); i32(1); i32(bytes.length); out.push(...bytes); }
  return new Uint8Array(out);
}
const brushV4 = (a, r, g, bl) => pb().s(1, pb().s(1, pb().v(1, a).v(1, r).v(1, g).v(1, bl).bytes()).bytes()).bytes();

test('PLC-Lab V4: Symbole und Objekte aus Protobuf wie im alten Format', () => {
  const symV4 = (name, bit, byte, de, en) => pb().s(1, name).s(2, pb().v(1, 17).v(2, bit).v(3, byte).v(5, 1).v(6, 1).s(7, 'System.Boolean, mscorlib').s(8, 'Kommentar').s(10, de).s(11, en).bytes()).bytes();
  const device = pb().s(1, 'Advanced').s(2, pb().v(1, 8).s(7, pb().v(1, 8).s(2, 'Advanced').s(15, pb().s(1, symV4('S1', 3, 2, 'E', 'I')).s(1, symV4('H1', 0, 4, 'A', 'Q')).bytes()).bytes()).bytes()).bytes();
  const devices = pb().s(1, pb().s(1, 'IM').s(2, pb().s(7, pb().v(1, 1).s(2, 'IM').bytes()).bytes()).bytes()).s(1, device).bytes();
  const lamp = pb().v(1, 17).d(26, 0).d(27, 40).d(28, 140).d(29, 40).d(30, 40).s(31, 'Lampe').v(64, 0).v(69, -1)
    .s(544, 'Advanced.H1').s(555, brushV4(255, 255, 27, 32)).s(636, '24FCDA48-4fba-432e-a43b-8bd6feb192da').bytes();
  const button = pb().v(1, 16).d(27, 40).d(28, 40).d(29, 60).d(30, 60).s(488, 'Start').v(489, 0).v(491, 1).s(493, 'Advanced.S1').bytes();
  const label = pb().v(1, 18).d(27, 120).d(28, 40).d(29, 200).d(30, 30).s(34, brushV4(255, 255, 253, 140)).s(576, 'Presse').d(593, 20).bytes();
  const raw = v4File([[5, pb().s(12, '1.5.4.0').bytes()], [10, devices], [15, new Uint8Array()], [20, lamp], [20, button], [20, label]]);
  const m = plclabRead(raw);
  assert.deepEqual(m.symbols, [
    { device: 'Advanced', name: 'S1', area: 'I', byte: 2, bit: 3, bits: 1, type: 'Boolean', comment: 'Kommentar' },
    { device: 'Advanced', name: 'H1', area: 'Q', byte: 4, bit: 0, bits: 1, type: 'Boolean', comment: 'Kommentar' },
  ]);
  assert.equal(m.objects.length, 3);
  assert.equal(m.objects[0]['SpsVisuObjData.ObjectGuid'], '24fcda48-4fba-432e-a43b-8bd6feb192da');
  assert.equal(m.objects[0].GraphicButtonIsToggleButton, false);
  const r = plclabToSps(m);
  const by = (t) => r.plant.items.filter((x) => x.type === t);
  assert.equal(by('lamp')[0].out, 'H1');
  assert.equal(by('lamp')[0].color, 'red');
  assert.deepEqual([by('button')[0].in, by('button')[0].label], ['S1', 'Start']);
  const text = r.plant.items.find((x) => x.look === 'text');
  assert.deepEqual([text.label, text.color], ['Presse', '#fffd8c']);
  assert.deepEqual(r.io.find((x) => x.name === 'S1').addr, '%I2.3');
});

test('PLC-Lab: Endschalter auf einen Ausgang wird kein Sensor (Ausgang bleibt Ausgang)', () => {
  const r = plclabToSps({ symbols, objects: [obj(1, 'Rechteck', 0, 0, 400, 200, { LimitSwitchPropertyOperandStr: 'Advanced.H1', ImageLowFileStr: 'Bild.png' }), obj(17, 'Lampe', 40, 40, 40, 40, { LampOperandStr: 'Advanced.H1' })] });
  assert.ok(!r.plant.items.some((x) => x.type === 'sensor'));
  assert.equal(r.io.find((x) => x.name === 'H1').kind, 'out');
  assert.match(r.notes.join(' '), /Endschalter auf Ausgang H1/);
});

test('PLC-Lab → SPS-Labor: Baugruppe am Gelenk fährt mit, Rechenobjekte als Logik, IM-Merker in der Anlage', () => {
  const sy = (device, n, area, byte, bit) => ({ device, name: n, area, byte, bit, bits: 1, type: 'Boolean', comment: '' });
  const syms = [sy('Advanced', 'xQA1', 'Q', 0, 0), sy('Advanced', 'xBG1', 'I', 0, 1), sy('IM', 'jog', 'M', 0, 0), sy('IM', 'right', 'M', 0, 1), sy('IM', 'is_right', 'M', 0, 2), sy('IM', 'takt', 'M', 65534, 2)];
  const g = (k, extra = {}) => ({ 'SpsVisuObjData.ObjectGuid': guid(k), BodyTypeOfObject: { value__: 2 }, IsPhysicObject: true, ...extra });
  const rail = obj(1, 'Schiene', 0, 100, 400, 10, g(1, { BodyTypeOfObject: { value__: 0 } }));
  const sled = obj(1, 'Schlitten', 40, 60, 80, 40, g(2));
  const arm = obj(1, 'Arm', 60, 20, 20, 40, g(3));
  const tip = obj(4, 'Dreieck', 60, 0, 20, 20, g(4));
  const sw = obj(1, 'Endschalter', 220, 70, 6, 6, g(5, { BodyTypeOfObject: { value__: 0 }, IsSensor: true, LimitSwitchPropertyOperandStr: 'IM.is_right', SwitchFillColorOperandStr: 'IM.is_right' }));
  const joint = (k, a, b) => ({ ...obj(10, undefined, undefined, undefined, undefined, undefined), 'SpsVisuObjData.ObjectGuid': guid(k), 'SpsVisuSolidJointSpecific.JointMembersGuids': { _items: [guid(a), guid(b)], _size: 2 } });
  const prism = { ...obj(9, undefined, undefined, undefined, undefined, undefined), 'PrismaticJoints.LengthPrismaticJoint': 300, 'PrismaticJoints.StartPointPrismaticJoint': { _x: 80, _y: 80 }, 'PrismaticJoints.EndPointPrismaticJoint': { _x: 380, _y: 80 },
    'PrismaticJoints.MoveToMaximumOperandStr': 'IM.right', 'SpsVisuPrismaticJointSpecific.JointMembersGuids': { _items: [guid(1), guid(2)], _size: 2 } };
  const calc = (code, i1, i2, out) => obj(23, 'Calculator-Objekt', 500, 0, 60, 15, { 'Calculate.SelectedCalculateType': { value__: code }, 'Calculate.Input1OperandStr': i1, 'Calculate.Input2OperandStr': i2, 'Calculate.Input3OperandStr': '0', 'Calculate.Input4OperandStr': '0', 'Calculate.OutputOperandStr': out, 'Calculate.CalculateObjIsActive': true });
  const model = {
    symbols: syms,
    objects: [rail, sled, arm, tip, sw, joint(6, 2, 3), joint(7, 3, 4), prism,
      calc(101, 'Advanced.xQA1', 'IM.jog', 'IM.right'), calc(100, 'IM.is_right', 'IM.takt', 'Advanced.xBG1'), calc(101, 'IM.jog', '0', 'Advanced.xQA1'),
      obj(3, 'Windows-Button', 500, 100, 150, 27, { ButtonText: 'Jog', ButtonOperandStr: 'IM.jog', ButtonIsToggleButton: true })],
  };
  const r = plclabToSps(model);
  const cyl = r.plant.items.find((x) => x.type === 'cylinder');
  assert.deepEqual([cyl.look, cyl.dir, cyl.out, cyl.ext, cyl.stroke], ['hidden', 'right', 'right', 'is_right', 2.5], 'Hub bis zum Endschalter (100 px)');
  const mounted = r.plant.items.filter((x) => x.mount === cyl.id);
  assert.equal(mounted.length, 3, 'Schlitten, Arm und Spitze fahren mit');
  assert.ok(mounted.some((x) => x.pts?.length === 3), 'Dreieck als Vieleck');
  assert.ok(!r.plant.items.some((x) => x.type === 'sensor'), 'Endschalter liefert der Zylinder');
  assert.ok(r.plant.items.some((x) => x.lit === 'is_right'), 'Endschalter bleibt als Leuchtfläche');
  assert.deepEqual(r.plant.logic.map((b) => [b.op, b.in.filter((x) => x !== '0'), b.out]), [['or', ['xQA1', 'jog'], 'right'], ['and', ['is_right', 'takt'], 'xBG1']]);
  assert.match(r.notes.join(' '), /Ausgang der SPS \(xQA1\)/);
  assert.deepEqual(r.plant.clocks, [{ name: 'takt', hz: 2.5 }]);
  assert.deepEqual([...r.plant.internal].sort(), ['is_right', 'jog', 'right']);
  assert.ok(!r.io.some((x) => x.name === 'jog'), 'IM-Merker nicht in der Tabelle');
  const btn = r.plant.items.find((x) => x.type === 'button');
  assert.deepEqual([btn.look, btn.in, btn.contact, btn.label], ['win', 'jog', 'latch', 'Jog']);
  assert.equal(r.plant.order, 'list');
});

test('PLC-Lab: ganze Zeichnung als Gruppe – nur die gekennzeichnete Untergruppe ist starr; Klemmung hält die senkrechte Achse', () => {
  const sy = (device, n, area, byte, bit) => ({ device, name: n, area, byte, bit, bits: 1, type: 'Boolean', comment: '' });
  const g = (k, extra = {}) => ({ 'SpsVisuObjData.ObjectGuid': guid(k), BodyTypeOfObject: { value__: 2 }, IsPhysicObject: true, ...extra });
  const fixed = { BodyTypeOfObject: { value__: 0 } };
  const list = (...ks) => ({ _items: ks.map(guid), _size: ks.length });
  const prism = { ...obj(9, undefined, undefined, undefined, undefined, undefined), 'PrismaticJoints.LengthPrismaticJoint': 100, 'PrismaticJoints.StartPointPrismaticJoint': { _x: 50, _y: 50 }, 'PrismaticJoints.EndPointPrismaticJoint': { _x: 50, _y: 150 },
    'PrismaticJoints.MoveToMaximumOperandStr': 'IM.ab', 'PrismaticJoints.MoveToMinimumOperandStr': 'IM.auf', 'SpsVisuPrismaticJointSpecific.JointMembersGuids': list(1, 2) };
  const calc = (i1, i2, out) => obj(23, 'Calculator-Objekt', 500, 0, 60, 15, { 'Calculate.SelectedCalculateType': { value__: 101 }, 'Calculate.Input1OperandStr': i1, 'Calculate.Input2OperandStr': i2, 'Calculate.Input3OperandStr': '0', 'Calculate.Input4OperandStr': '0', 'Calculate.OutputOperandStr': out, 'Calculate.CalculateObjIsActive': true });
  const group = { ...obj(5, undefined, undefined, undefined, undefined, undefined), IsPhysicGroup: false, 'groupSpecific.GroupSpecificData': { GroupMembersGuids: list(1, 2, 3, 4, 5) },
    'groupSpecific.SubGroupsSpecificDatas': { _items: [{ GroupWasPhysicsGroupWhenBecomeSubGroup: true, GroupMembersGuids: list(2, 3, 4) }], _size: 1 } };
  const model = (extra = []) => ({
    symbols: [sy('Advanced', 'MB5', 'Q', 0, 4), sy('Advanced', 'MB6', 'Q', 0, 5), sy('Advanced', 'MB7', 'Q', 0, 6), ...['auf', 'ab', 'klemmung'].map((n, k) => sy('IM', n, 'M', 0, k))],
    objects: [obj(1, 'Ständer', 40, 0, 20, 200, g(1, fixed)), obj(1, 'Schlitten', 60, 40, 40, 20, g(2, { MasterOfPhysicsGroup: true })), obj(1, 'Motor', 70, 20, 20, 20, g(3)), obj(1, 'Bohrer', 78, 60, 4, 30, g(4)),
      obj(1, 'Tisch', 0, 200, 200, 10, g(5, fixed)), prism, group, calc('Advanced.MB5', '0', 'IM.auf'), calc('Advanced.MB6', '0', 'IM.ab'), calc('Advanced.MB7', '0', 'IM.klemmung'), ...extra],
  });
  const r = plclabToSps(model());
  const cyl = r.plant.items.find((x) => x.type === 'cylinder');
  assert.deepEqual([cyl.look, cyl.dir, cyl.out, cyl.ret, cyl.clamp], ['hidden', 'down', 'ab', 'auf', 'klemmung']);
  assert.equal(r.plant.items.filter((x) => x.mount === cyl.id).length, 3, 'Schlitten, Motor und Bohrer fahren mit – Ständer und Tisch nicht');
  assert.match(r.notes.join(' '), /Klemmung „klemmung“/);
  // Liest die Logik das Signal schon, bleibt es dabei
  const r2 = plclabToSps(model([calc('IM.klemmung', '0', 'IM.auf')]));
  assert.ok(!r2.plant.items.some((x) => x.clamp));
});

test('PLC-Lab: Digital-Anzeige mit Stellrädern → Zahlensteller (INT), ohne Stellräder nur Anzeige', () => {
  const dig = (name, wheel) => obj(24, 'Digital-Anzeige', 400, 40, 120, 80, { BcdGaugeOperandStr: `Advanced.${name}`, IsBcdGaugeWithPushWheelSwitch: wheel, CharacterCountBcdGauge: 4 });
  const syms = [...symbols, { device: 'Advanced', name: 'Identnr', area: 'M', byte: 32, bit: 0, bits: 16, type: 'Int16', comment: 'Identnummer des WST' }];
  const r = plclabToSps({ symbols: syms, objects: [dig('Identnr', true), dig('Anzeige', false)] });
  const dials = r.plant.items.filter((x) => x.type === 'dial');
  assert.deepEqual(dials.map((x) => [x.in, x.digits]), [['Identnr', 4]]);
  const row = r.io.find((x) => x.name === 'Identnr');
  assert.deepEqual([row.kind, row.type, row.addr], ['in', 'INT', '%MW32']);
  assert.equal(r.io.find((x) => x.name === 'Anzeige').kind, 'out');
  assert.ok(r.notes.some((x) => /Digital-Anzeige/.test(x)));
});
