// ==================== .NET BinaryFormatter (MS-NRBF) lesen ====================
//
// Reiner Leser ohne DOM (Tests: test/nrbf.test.js). Gebraucht für PLC-Lab-Dateien (.plclab = Zip mit einem
// Eintrag „PLC-Lab Zip-Entry V1.0“, darin eine NRBF-Serialisierung). Liefert die Objekte als einfache
// JavaScript-Werte: Klassen als { $class, ...Felder }, Arrays als Arrays, Bytes als Uint8Array.
// Verweise (MemberReference) werden am Ende aufgelöst; Zyklen bleiben als dasselbe Objekt erhalten.
//
// Spezifikation: [MS-NRBF] .NET Remoting: Binary Format Data Structure.

const PRIM = {
  1: 'Boolean', 2: 'Byte', 3: 'Char', 5: 'Decimal', 6: 'Double', 7: 'Int16', 8: 'Int32', 9: 'Int64',
  10: 'SByte', 11: 'Single', 12: 'TimeSpan', 13: 'DateTime', 14: 'UInt16', 15: 'UInt32', 16: 'UInt64', 17: 'Null', 18: 'String',
};

export class NrbfError extends Error {}

/** Bytes (Uint8Array) → Wurzelobjekt (des ersten Datenstroms). */
export function nrbfParse(bytes) {
  return nrbfParseAt(bytes, 0).root;
}

/**
 * Mehrere Datenströme hintereinander (wie in PLC-Lab: je Gerät, je Ansicht einer) → Liste der Wurzeln.
 * `gap(bytes, pos)`: Was zwischen zwei Strömen steht, überspringen (liefert die neue Stelle); Standard: nichts.
 */
export function nrbfParseAll(bytes, gap = (b, pos) => pos) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const out = [];
  let pos = 0;
  while (pos < u8.length) {
    pos = gap(u8, pos);
    if (pos >= u8.length || u8[pos] !== 0) break;
    const r = nrbfParseAt(u8, pos);
    out.push(r.root);
    pos = r.end;
  }
  return out;
}

/** Ein Datenstrom ab `start` → { root, end }. */
export function nrbfParseAt(bytes, start = 0) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const td = new TextDecoder('utf-8');
  let p = start;
  const objs = new Map(); // id → Wert
  const classes = new Map(); // id → { name, members, types }
  const fixups = []; // [container, key, refId]
  let rootId = null;

  const need = (n) => { if (p + n > u8.length) throw new NrbfError(`Datei endet unerwartet (Stelle ${p})`); };
  const u8r = () => { need(1); return u8[p++]; };
  const i32 = () => { need(4); const v = dv.getInt32(p, true); p += 4; return v; };
  const varLen = () => {
    let v = 0;
    for (let s = 0; s < 35; s += 7) { const b = u8r(); v |= (b & 0x7f) << s; if (!(b & 0x80)) return v >>> 0; }
    throw new NrbfError('Länge unlesbar');
  };
  const str = () => { const n = varLen(); need(n); const s = td.decode(u8.subarray(p, p + n)); p += n; return s; };

  function prim(t) {
    switch (t) {
      case 1: return u8r() !== 0;
      case 2: return u8r();
      case 3: { // UTF-8-Zeichen
        const b = u8[p];
        const n = b < 0x80 ? 1 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4;
        need(n); const s = td.decode(u8.subarray(p, p + n)); p += n; return s;
      }
      case 5: return str();
      case 6: { need(8); const v = dv.getFloat64(p, true); p += 8; return v; }
      case 7: { need(2); const v = dv.getInt16(p, true); p += 2; return v; }
      case 8: return i32();
      case 9: { need(8); const v = dv.getBigInt64(p, true); p += 8; return Number(v); }
      case 10: { need(1); const v = dv.getInt8(p); p += 1; return v; }
      case 11: { need(4); const v = dv.getFloat32(p, true); p += 4; return v; }
      case 12: { need(8); const v = dv.getBigInt64(p, true); p += 8; return Number(v); } // Ticks
      case 13: { need(8); const v = dv.getBigUint64(p, true) & 0x3fffffffffffffffn; p += 8; return { $datetimeTicks: Number(v) }; }
      case 14: { need(2); const v = dv.getUint16(p, true); p += 2; return v; }
      case 15: { need(4); const v = dv.getUint32(p, true); p += 4; return v; }
      case 16: { need(8); const v = dv.getBigUint64(p, true); p += 8; return Number(v); }
      case 18: return str();
      default: throw new NrbfError(`Unbekannter Grundtyp ${t} (Stelle ${p})`);
    }
  }

  // Zusatzangaben zu den Typen der Felder (MemberTypeInfo)
  function typeInfo(n) {
    const bin = [];
    for (let i = 0; i < n; i++) bin.push(u8r());
    return bin.map((b) => {
      switch (b) {
        case 0: return { b, prim: u8r() }; // Primitive
        case 1: case 2: case 5: case 6: return { b }; // String, Object, ObjectArray, StringArray
        case 3: return { b, cls: str() }; // SystemClass
        case 4: { const cls = str(); i32(); return { b, cls }; } // Class + LibraryId
        case 7: return { b, prim: u8r() }; // PrimitiveArray
        default: throw new NrbfError(`Unbekannte Typart ${b}`);
      }
    });
  }

  // Ein Wert (Record) lesen. Liefert den Wert, { $ref } oder { $nulls: n }.
  function record() {
    const rt = u8r();
    switch (rt) {
      case 1: { // ClassWithId: Gestalt wie eine frühere Klasse
        const id = i32();
        const meta = classes.get(i32());
        if (!meta) throw new NrbfError('Klassenvorlage fehlt');
        return classBody(id, meta);
      }
      case 2: case 3: { // ohne Typangaben
        const id = i32(); const name = str(); const n = i32();
        const members = Array.from({ length: n }, () => str());
        if (rt === 3) i32();
        const meta = { name, members, types: null };
        classes.set(id, meta);
        return classBody(id, meta);
      }
      case 4: case 5: {
        const id = i32(); const name = str(); const n = i32();
        const members = Array.from({ length: n }, () => str());
        const types = typeInfo(n);
        if (rt === 5) i32();
        const meta = { name, members, types };
        classes.set(id, meta);
        return classBody(id, meta);
      }
      case 6: { const id = i32(); const s = str(); objs.set(id, s); return s; }
      case 7: { // BinaryArray
        const id = i32(); const kind = u8r(); const rank = i32();
        const lens = Array.from({ length: rank }, () => i32());
        if (kind >= 3) for (let i = 0; i < rank; i++) i32(); // Untergrenzen
        const [t] = typeInfo(1);
        const total = lens.reduce((a, b) => a * b, 1);
        const arr = [];
        objs.set(id, arr);
        if (t.b === 0) for (let i = 0; i < total; i++) arr.push(prim(t.prim));
        else fillObjects(arr, total);
        return arr;
      }
      case 8: { const t = u8r(); return prim(t); }
      case 9: return { $ref: i32() };
      case 10: return null;
      case 11: return { $end: true };
      case 12: { i32(); str(); return { $lib: true }; }
      case 13: return { $nulls: u8r() };
      case 14: return { $nulls: i32() };
      case 15: { // ArraySinglePrimitive
        const id = i32(); const n = i32(); const t = u8r();
        let arr;
        if (t === 2) { need(n); arr = u8.slice(p, p + n); p += n; } else arr = Array.from({ length: n }, () => prim(t));
        objs.set(id, arr);
        return arr;
      }
      case 16: case 17: { const id = i32(); const n = i32(); const arr = []; objs.set(id, arr); fillObjects(arr, n); return arr; }
      default: throw new NrbfError(`Unbekannter Datensatz ${rt} (Stelle ${p - 1})`);
    }
  }
  // Nächsten Wert lesen, Bibliotheksangaben überspringen
  function value() {
    for (;;) { const v = record(); if (v && v.$lib) continue; return v; }
  }
  function fillObjects(arr, n) {
    while (arr.length < n) {
      const v = value();
      if (v && v.$nulls) { for (let k = 0; k < v.$nulls; k++) arr.push(null); continue; }
      if (v && v.$ref !== undefined) { fixups.push([arr, arr.length, v.$ref]); arr.push(null); continue; }
      arr.push(v);
    }
  }
  function classBody(id, meta) {
    const o = { $class: meta.name };
    objs.set(id, o);
    meta.members.forEach((m, i) => {
      const t = meta.types?.[i];
      const v = t && t.b === 0 ? prim(t.prim) : value();
      if (v && v.$ref !== undefined) { fixups.push([o, m, v.$ref]); o[m] = null; } else o[m] = v;
    });
    return o;
  }

  // Kopf
  if (u8r() !== 0) throw new NrbfError('Keine .NET-Serialisierung (Kopf fehlt)');
  rootId = i32(); i32(); i32(); i32();
  for (;;) {
    if (p >= u8.length) break;
    const v = value();
    if (v && v.$end) break;
  }
  for (const [c, k, id] of fixups) c[k] = objs.has(id) ? objs.get(id) : null;
  return { root: objs.get(rootId), end: p };
}

/** Dictionary`2 aus .NET (KeyValuePairs) → Map; sonst null. */
export function nrbfDict(o) {
  const kv = o?.KeyValuePairs;
  if (!Array.isArray(kv)) return null;
  return new Map(kv.filter(Boolean).map((e) => [e.key, e.value]));
}

/** List`1 aus .NET → Array der Einträge (ohne leere Plätze am Ende). */
export function nrbfList(o) {
  const isArr = (x) => Array.isArray(x) || ArrayBuffer.isView(x);
  if (isArr(o)) return [...o];
  if (o && isArr(o._items)) return [...o._items.slice(0, o._size ?? o._items.length)];
  return [];
}
