// ==================== STRUKTOGRAMM / PAP: KERN ====================
//
// Ein Programm als Baum (Folge, Verzweigung, Schleife …) – daraus entstehen zwei Bilder: Struktogramm
// (Nassi-Shneiderman, DIN 66261) und Programmablaufplan (PAP, DIN 66001). Beide passen deshalb immer zusammen.
// Ohne import und ohne DOM – der Server lädt die Datei für den Druck (lab-core.js bindet sie ein).
//
// Stand: { title, view: 'nsd'|'pap', views: 'beide'|'nsd'|'pap', fest, tree: [Baustein], solution: { tree } }
// Baustein: { id, type, text, children?, branches?: [{ label, children }], gap? }
// sub: children = Ablauf des Unterprogramms. Er steht beim ersten Aufruf; weitere Aufrufe mit gleichem Namen zeigen ihn.
// gap: Textlücke (Schüler füllen den Text aus). type 'slot': Baulücke (Schüler setzen dort Bausteine ein).
// fest: Vorgegebenes ist fest, Schüler füllen nur Lücken; sonst dürfen sie alles ändern.
// Maße in cm.

/** Alle Bausteine: Name, Anfangstext; kids = enthält eine Folge, cases = mehrere Zweige. */
export const ST_TYPES = {
  cmd: { label: 'Anweisung', icon: '▭', text: 'Anweisung' },
  io: { label: 'Ein-/Ausgabe', icon: '▱', text: 'Ausgabe: ' },
  if: { label: 'Verzweigung', icon: '◇', text: 'Bedingung?', cases: true },
  case: { label: 'Fallauswahl', icon: '⋔', text: 'Variable', cases: true },
  while: { label: 'Schleife, kopfgesteuert', icon: '↻', text: 'solange Bedingung', kids: true },
  for: { label: 'Zählschleife', icon: '#', text: 'für i = 1 bis 10', kids: true },
  repeat: { label: 'Schleife, fußgesteuert', icon: '↺', text: 'solange Bedingung', kids: true },
  sub: { label: 'Unterprogramm', icon: '‖', text: 'Unterprogramm()', body: true },
  exit: { label: 'Aussprung', icon: '⤶', text: 'Schleife verlassen' },
  slot: { label: 'Baulücke', icon: '⬚', text: '', kids: true },
};
export const ST_MAX_NODES = 300;
const MAX_DEPTH = 20;
const PAGE_W = 16.5;
const PAGE_H = 22;

const copy = (v) => JSON.parse(JSON.stringify(v));
const r3 = (v) => Math.round(v * 1000) / 1000;
const str = (v) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

export function strukturDefault() {
  return { title: '', view: 'nsd', tree: [] };
}

// ==================== Baum ====================

/** Baum in Ordnung bringen: bekannte Typen, jede id einmal, Zweige vollständig. */
export function stNormalize(tree) {
  const used = new Set();
  let count = 0;
  const idFor = (n, path) => {
    let id = typeof n.id === 'string' && /^[\w-]{1,40}$/.test(n.id) ? n.id : `s${path}`;
    const base = id;
    for (let k = 2; used.has(id); k++) id = `${base}-${k}`;
    used.add(id);
    return id;
  };
  const seq = (list, path, depth) => {
    const out = [];
    if (depth > MAX_DEPTH) return out;
    (Array.isArray(list) ? list : []).forEach((n, i) => {
      if (!n || typeof n !== 'object' || !Object.hasOwn(ST_TYPES, n.type) || ++count > ST_MAX_NODES) return;
      const p = `${path}${path ? '-' : ''}${i + 1}`;
      const t = ST_TYPES[n.type];
      const node = { id: idFor(n, p), type: n.type };
      if (n.type !== 'slot') node.text = str(n.text).slice(0, 500);
      if (n.gap === true && n.type !== 'slot') node.gap = true;
      if (t.kids || t.body) node.children = seq(n.children, p, depth + 1);
      if (t.cases) {
        const labels = n.type === 'if' ? ['ja', 'nein'] : ['1', '2', 'sonst'];
        let br = Array.isArray(n.branches) ? n.branches.slice(0, n.type === 'if' ? 2 : 12) : [];
        if (n.type === 'if') br = [br[0] || {}, br[1] || {}];
        else if (!br.length) br = labels.map((label) => ({ label }));
        node.branches = br.map((b, k) => ({ label: b?.label === undefined ? (labels[k] ?? String(k + 1)) : str(b.label).slice(0, 80), children: seq(b?.children, `${p}${String.fromCharCode(97 + k)}`, depth + 1) }));
      }
      out.push(node);
    });
    return out;
  };
  return seq(tree, '', 0);
}

/** Alle Bausteine der Reihe nach: fn(node, list, index, { c: Behälter-ID, b: Zweig, parents }). */
export function stWalk(tree, fn) {
  const go = (list, c, b, parents) => (list || []).forEach((n, i) => {
    fn(n, list, i, { c, b, parents });
    const next = [...parents, n];
    if (n.children) go(n.children, n.id, -1, next);
    (n.branches || []).forEach((br, k) => go(br.children, n.id, k, next));
  });
  go(tree, '', -1, []);
}
export function stFind(tree, id) {
  let hit = null;
  stWalk(tree, (node, list, index, at) => { if (!hit && node.id === id) hit = { node, list, index, ...at }; });
  return hit;
}
/** Folge zu einer Stelle { c: Behälter-ID ('' = ganz außen), b: Zweig oder -1 }. */
export function stSeq(tree, at) {
  if (!at?.c) return tree;
  const n = stFind(tree, at.c)?.node;
  return (at.b >= 0 ? n?.branches?.[at.b]?.children : n?.children) || null;
}
/** Neuer Baustein mit freier id; `own`: Vorsatz (Schüler 'u', Lehrkraft 'b'). */
export function stNew(tree, type, own = 'b') {
  const ids = new Set();
  stWalk(tree, (n) => ids.add(n.id));
  let k = 1;
  while (ids.has(`${own}${k}`)) k++;
  return stNormalize([{ id: `${own}${k}`, type, text: ST_TYPES[type].text }])[0];
}
export function stInsert(tree, at, node) {
  const list = stSeq(tree, at);
  if (!list) return false;
  list.splice(Math.max(0, Math.min(list.length, at.i)), 0, node);
  return true;
}
export function stRemove(tree, id) {
  const f = stFind(tree, id);
  if (f) f.list.splice(f.index, 1);
  return f?.node || null;
}
/** Verschieben; nicht in sich selbst. Liefert true, wenn sich etwas geändert hat. */
export function stMove(tree, id, at) {
  const f = stFind(tree, id);
  const list = stSeq(tree, at);
  if (!f || !list) return false;
  if (at.c && (at.c === id || stFind(tree, at.c)?.parents.some((p) => p.id === id))) return false;
  let i = at.i;
  if (list === f.list) {
    if (i === f.index || i === f.index + 1) return false;
    if (i > f.index) i--;
  }
  f.list.splice(f.index, 1);
  list.splice(i, 0, f.node);
  return true;
}
/** Name eines Unterprogramms ohne Klammern: zeige(a) und zeige(b) rufen dasselbe auf. Ohne eigenen Namen: nur es selbst. */
function subKey(n) {
  const name = str(n.text).split('(')[0].trim().toLowerCase();
  return !name || str(n.text).trim() === ST_TYPES.sub.text ? `#${n.id}` : name;
}
const stSubTitle = (n) => `Unterprogramm: ${str(n.text).trim().replace(/\s*\n\s*/g, ' ') || '…'}`;
/** Unterprogramme: `list` = Aufrufe, die einen eigenen Abschnitt haben; `of` = Aufruf-id → Aufruf mit dem Ablauf. */
export function stSubs(tree) {
  const calls = [];
  stWalk(tree, (n) => { if (n.type === 'sub') calls.push(n); });
  const main = new Map();
  for (const n of calls) { const k = subKey(n); if (!main.has(k) || (!main.get(k).children.length && n.children.length)) main.set(k, n); }
  const of = new Map(calls.map((n) => [n.id, n.children.length ? n : main.get(subKey(n))]));
  return { list: calls.filter((n) => of.get(n.id) === n), of };
}
/** Vor dem Löschen: Den Ablauf eines Unterprogramms bekommt ein anderer Aufruf mit gleichem Namen, falls es einen gibt. */
export function stHandOver(tree, node) {
  const gone = new Set();
  stWalk([node], (n) => gone.add(n.id));
  const left = [];
  stWalk(tree, (n) => { if (n.type === 'sub' && !gone.has(n.id)) left.push(n); });
  stWalk([node], (n) => {
    if (n.type !== 'sub' || !n.children.length) return;
    const same = left.filter((x) => subKey(x) === subKey(n));
    if (same.length && same.every((x) => !x.children.length)) same[0].children = copy(n.children);
  });
}

/** Kopie eines Bausteins mit neuen ids; Aufrufe eines benannten Unterprogramms teilen sich weiter denselben Ablauf. */
export function stClone(tree, node, own = 'b') {
  const ids = new Set();
  stWalk(tree, (n) => ids.add(n.id));
  const out = copy(node);
  stWalk([out], (n) => { if (n.type === 'sub' && !subKey(n).startsWith('#')) n.children = []; });
  let k = 1;
  stWalk([out], (n) => { while (ids.has(`${own}${k}`)) k++; n.id = `${own}${k}`; ids.add(n.id); });
  return out;
}

// ==================== Vorgabe + Schülerstand ====================

const unmark = (list) => {
  const t = stNormalize(list);
  stWalk(t, (n) => { delete n.gap; });
  const flat = (l) => l.flatMap((n) => {
    if (n.type === 'slot') return flat(n.children);
    if (n.children) n.children = flat(n.children);
    (n.branches || []).forEach((b) => { b.children = flat(b.children); });
    return [n];
  });
  return flat(t);
};

/**
 * Für labMerge: Lösung, Ansichten und „Vorgabe fest“ kommen immer aus der Vorgabe. Ist sie fest, gilt ihr Baum;
 * vom Schüler kommen die Texte der Lücken und der Inhalt der Baulücken.
 */
export function strukturMerge(base, out) {
  for (const k of ['solution', 'views', 'fest']) { if (base[k] === undefined) delete out[k]; else out[k] = copy(base[k]); }
  const mine = stNormalize(out.tree);
  if (!base.fest) { out.tree = mine; return out; }
  if (base.title === undefined) delete out.title; else out.title = base.title;
  const own = new Map();
  stWalk(mine, (n) => own.set(n.id, n));
  const tree = stNormalize(base.tree);
  const fill = (list) => list.forEach((n) => {
    const m = own.get(n.id);
    if (n.gap && m && m.type === n.type) n.text = m.text;
    if (n.type === 'slot') { n.children = m?.type === 'slot' ? unmark(m.children) : []; return; }
    if (n.children) fill(n.children);
    (n.branches || []).forEach((b) => fill(b.children));
  });
  fill(tree);
  out.tree = stNormalize(tree);
  return out;
}

/** Stand in Ordnung: Ansicht passend zu den erlaubten, Baum normalisiert. */
export function stState(state) {
  const st = { ...strukturDefault(), ...(state || {}) };
  st.tree = stNormalize(st.tree);
  if (st.views === 'nsd' || st.views === 'pap') st.view = st.views;
  if (st.view !== 'pap') st.view = 'nsd';
  return st;
}

export function strukturValidate(p) {
  const errors = [];
  if (p.title !== undefined && typeof p.title !== 'string') errors.push('preset.title: Name des Programms als Text.');
  if (p.view !== undefined && !['nsd', 'pap'].includes(p.view)) errors.push('preset.view: "nsd" (Struktogramm) oder "pap" (Programmablaufplan).');
  if (p.views !== undefined && !['beide', 'nsd', 'pap'].includes(p.views)) errors.push('preset.views: "beide", "nsd" oder "pap" – welche Ansichten Schüler wählen können.');
  if (p.fest !== undefined && typeof p.fest !== 'boolean') errors.push('preset.fest: true (Schüler füllen nur Lücken) oder false.');
  const check = (tree, where) => {
    if (!Array.isArray(tree)) { errors.push(`${where}: Liste von Bausteinen.`); return; }
    const ids = new Set();
    let n = 0;
    let bad = '';
    const go = (list, depth) => {
      if (depth > MAX_DEPTH) { bad ||= `höchstens ${MAX_DEPTH} Ebenen`; return; }
      for (const x of list) {
        if (bad) return;
        if (!x || typeof x !== 'object' || !Object.hasOwn(ST_TYPES, x.type)) { bad = `unbekannter Baustein „${x?.type}“ (${Object.keys(ST_TYPES).join(', ')})`; return; }
        n++;
        if (x.text !== undefined && typeof x.text !== 'string') bad = 'text ist ein Text';
        if (x.id !== undefined) { if (ids.has(x.id)) bad = `id „${x.id}“ kommt doppelt vor`; ids.add(x.id); }
        if (x.children !== undefined) { if (!Array.isArray(x.children) || !(ST_TYPES[x.type].kids || ST_TYPES[x.type].body)) bad ||= `children gibt es nur als Liste bei ${Object.keys(ST_TYPES).filter((t) => ST_TYPES[t].kids || ST_TYPES[t].body).join(', ')}`; else go(x.children, depth + 1); }
        if (x.branches !== undefined) {
          if (!Array.isArray(x.branches) || !ST_TYPES[x.type].cases || x.branches.length > (x.type === 'if' ? 2 : 12)) bad ||= 'branches: [{ label, children }] nur bei if (zwei: ja, nein) und case (höchstens 12)';
          else for (const b of x.branches) { if (b && b.children !== undefined && !Array.isArray(b.children)) bad ||= 'branches[].children ist eine Liste'; else go(b?.children || [], depth + 1); }
        }
      }
    };
    go(tree, 0);
    if (!bad && n > ST_MAX_NODES) bad = `höchstens ${ST_MAX_NODES} Bausteine`;
    if (bad) errors.push(`${where}: ${bad}.`);
  };
  if (p.tree !== undefined) check(p.tree, 'preset.tree');
  if (p.solution !== undefined) {
    if (!p.solution || typeof p.solution !== 'object' || !Array.isArray(p.solution.tree)) errors.push('preset.solution: { tree: [Bausteine] } – Musterlösung, Schüler sehen sie nur mit 💡.');
    else check(p.solution.tree, 'preset.solution.tree');
  }
  return errors;
}

// ==================== Zeichnen: Grundlagen ====================

const FONT = 'font-family="Liberation Sans, Arial, sans-serif"';
const SIZE = 0.37;
const LH = 0.47;
const INK = '#111';
const BLUE = '#2563eb';
const escX = (s) => str(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Ungefähre Textbreite in cm (Liberation Sans, etwas großzügig – ohne DOM gibt es kein genaues Maß). */
export function stTextW(s, size = SIZE) {
  let w = 0;
  for (const ch of str(s)) {
    w += /[iljtfrI.,:;|!'()[\]{} ]/.test(ch) ? 0.32 : /[mwMW%@]/.test(ch) ? 0.88 : /[A-ZÄÖÜ&→←≤≥≠=+<>~]/.test(ch) ? 0.69 : 0.56;
  }
  return w * size;
}
/** Umbrechen auf `max` cm; zu lange Wörter werden geteilt. */
export function stWrap(s, max) {
  const lines = [];
  for (const para of str(s).split('\n')) {
    let cur = '';
    for (let word of para.split(/\s+/).filter(Boolean)) {
      if (cur && stTextW(`${cur} ${word}`) <= max) { cur += ` ${word}`; continue; }
      if (cur) { lines.push(cur); cur = ''; }
      while (stTextW(word) > max && word.length > 1) {
        let k = word.length - 1;
        while (k > 1 && stTextW(word.slice(0, k)) > max) k--;
        lines.push(word.slice(0, k));
        word = word.slice(k);
      }
      cur = word;
    }
    lines.push(cur);
  }
  return lines;
}
const textW = (s) => Math.max(0, ...str(s).split('\n').map((l) => stTextW(l)));

function txt(x, y, s, { size = SIZE, anchor = 'middle', fill = INK, bold = false } = {}) {
  return s === '' ? '' : `<text x="${r3(x)}" y="${r3(y)}" font-size="${size}" ${FONT} fill="${fill}" text-anchor="${anchor}"${bold ? ' font-weight="bold"' : ''}>${escX(s)}</text>`;
}
/** Zeilen um die Mitte y. */
const lines = (x, y, ls, o) => ls.map((l, i) => txt(x, y + (i - (ls.length - 1) / 2) * LH + SIZE * 0.35, l, o)).join('');
const line = (x1, y1, x2, y2, w = 0.035, stroke = INK, extra = '') => `<line x1="${r3(x1)}" y1="${r3(y1)}" x2="${r3(x2)}" y2="${r3(y2)}" stroke="${stroke}" stroke-width="${w}"${extra}/>`;
const rect = (x, y, w, h, fill = '#fff', stroke = INK, extra = '') => `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(w)}" height="${r3(h)}" fill="${fill}" stroke="${stroke}" stroke-width="0.035"${extra}/>`;
const poly = (pts, fill = '#fff') => `<polygon points="${pts.map(([x, y]) => `${r3(x)},${r3(y)}`).join(' ')}" fill="${fill}" stroke="${INK}" stroke-width="0.035"/>`;
const DASH = ' stroke-dasharray="0.14 0.1"';
/** Pfeilspitze bei (x, y), Richtung 'd' | 'l' | 'r'. */
function head(x, y, dir) {
  const [a, b] = [0.24, 0.1];
  const p = dir === 'd' ? [[x, y], [x - b, y - a], [x + b, y - a]] : dir === 'l' ? [[x, y], [x + a, y - b], [x + a, y + b]] : [[x, y], [x - a, y - b], [x - a, y + b]];
  return `<polygon points="${p.map(([u, v]) => `${r3(u)},${r3(v)}`).join(' ')}" fill="${INK}"/>`;
}

/** Text eines Bausteins; leere Lücke: im Bild bleibt Platz zum Hineinschreiben. */
const emptyGap = (n) => !!n.gap && !str(n.text).trim();
const GAP_TEXT_W = 4.5;
const fillOf = (n, ctx) => (n.gap && ctx.edit ? '#fff7d6' : '#fff');
const shownW = (n) => (emptyGap(n) ? GAP_TEXT_W : textW(n.text));
function textAt(n, x, y, ls, w) {
  if (!emptyGap(n)) return lines(x, y, ls);
  return line(x - w / 2, y + 0.18, x + w / 2, y + 0.18, 0.025, '#777', ' stroke-dasharray="0.04 0.08"');
}

/** Zeichenumgebung: merkt sich Kästen (Auswahl, Textfeld) und Einfügestellen. */
function context(opts) {
  const ctx = { edit: !!opts.edit, can: opts.canInsert || null, boxes: {}, marks: [], lab: opts.canInsert ? 0.35 : 0.15, over: '', letters: 0 };
  // Für draw.io (struktur-drawio.js): Struktogramm als verschachtelte Kästen und Linien, PAP als Lage der Symbole
  ctx.cells = [];
  ctx.geo = {};
  ctx.stack = [];
  ctx.rec = (o) => { ctx.cells.push({ ...o, id: `c${ctx.cells.length + 1}`, parent: ctx.stack[ctx.stack.length - 1] || null }); return ''; };
  ctx.open = (o) => { ctx.rec(o); ctx.stack.push(ctx.cells[ctx.cells.length - 1]); return ''; };
  ctx.close = () => { ctx.stack.pop(); return ''; };
  ctx.allowed = (c, b) => !!ctx.can && ctx.can(c, b);
  ctx.box = (key, x, y, w, h, t) => { ctx.boxes[key] = { x, y, w, h, t: t || { x, y, w, h } }; };
  /** Schalter ▸/▾ eines Unterprogramms bei (x, y); Fläche zum Antippen ab (ax, ay). */
  ctx.toggle = (id, x, y, ax, ay, w, h, isHead = false) => {
    const p = ctx.isOpen(id) ? [[-0.13, -0.07], [0.13, -0.07], [0, 0.12]] : [[-0.07, -0.13], [-0.07, 0.13], [0.12, 0]];
    ctx.over += `<g class="st-sub${isHead ? ' st-subhead' : ''}" data-sub="${escX(id)}"><rect x="${r3(ax)}" y="${r3(ay)}" width="${r3(w)}" height="${r3(h)}" fill="#000" fill-opacity="0"/>`
      + `<polygon points="${p.map(([u, v]) => `${r3(x + u)},${r3(y + v)}`).join(' ')}" fill="${BLUE}"/></g>`;
  };
  ctx.mark = (c, b, i, x, y, w) => {
    ctx.marks.push({ c, b, i, x, y });
    const g = w ? line(x - w / 2, y, x + w / 2, y, 0.05, BLUE, DASH) : '';
    ctx.over += `<g class="st-ins" data-ins="${escX(c)}|${b}|${i}">${g}<circle cx="${r3(x)}" cy="${r3(y)}" r="0.24" fill="${BLUE}"/>`
      + `${line(x - 0.13, y, x + 0.13, y, 0.05, '#fff')}${line(x, y - 0.13, x, y + 0.13, 0.05, '#fff')}<circle cx="${r3(x)}" cy="${r3(y)}" r="0.42" fill="#000" fill-opacity="0"/></g>`;
  };
  return ctx;
}

// ==================== Struktogramm (Nassi-Shneiderman) ====================

const BAR = 0.75; // linker Balken der Schleifen
const PAD = 0.3;
const INS_H = 0.56; // Zeile für eine Einfügestelle
const sum = (a) => a.reduce((x, y) => x + y, 0);

/** Wunschbreite (full) bzw. Mindestbreite eines Bausteins. */
function nsdWidth(n, full) {
  const own = full ? shownW(n) : Math.min(shownW(n), 1.6);
  const kids = (list) => Math.max(full ? 2.4 : 1.8, ...list.map((k) => nsdWidth(k, full)));
  if (n.type === 'slot') return Math.max(full ? 4 : 1.8, kids(n.children));
  if (ST_TYPES[n.type].kids) return Math.max(own + 2 * PAD, BAR + kids(n.children));
  if (ST_TYPES[n.type].cases) return Math.max(own / 0.54 + PAD, sum(n.branches.map((b) => Math.max(kids(b.children), Math.min(textW(b.label), full ? 5 : 1.6) + 2 * PAD))));
  return Math.max(full ? 2.4 : 1.8, own + 2 * PAD + (n.type === 'sub' ? 0.8 : n.type === 'exit' ? 0.6 : 0));
}

function nsdSeq(list, c, b, w, ctx, none = '∅') {
  const items = list.map((n) => ({ n, l: nsdNode(n, w, ctx) }));
  const ins = ctx.allowed(c, b);
  const h0 = sum(items.map((i) => i.l.h)) + (ins ? INS_H * (items.length + 1) : 0);
  const empty = !items.length;
  return {
    h: Math.max(h0, empty ? 0.8 : 0),
    draw(x, y, h) {
      let out = '';
      let at = y;
      const mark = (i) => { if (!ins) return; out += rect(x, at, w, INS_H, '#eef4ff', '#b8cdf5'); ctx.mark(c, b, i, x + w / 2, at + INS_H / 2, w - 0.4); at += INS_H; };
      mark(0);
      items.forEach(({ n, l }, i) => { out += l.draw(x, at, l.h); ctx.box(n.id, x, at, w, l.h, l.text?.(x, at)); at += l.h; mark(i + 1); });
      // Kürzerer Zweig: Rest bis unten als leeres Feld
      if (y + h - at > 0.01) ctx.rec({ x, y: at, w, h: y + h - at });
      if (y + h - at > 0.01) out += rect(x, at, w, y + h - at) + (empty && !ins ? txt(x + w / 2, y + h / 2 + 0.13, none, { fill: '#888' }) : '');
      return out;
    },
  };
}

function nsdNode(n, w, ctx) {
  const fill = fillOf(n, ctx);
  const plain = (padL, padR) => {
    const tw = w - padL - padR;
    const ls = stWrap(n.text, tw);
    const h = Math.max(0.85, ls.length * LH + 0.36);
    return { tw, ls, h: emptyGap(n) ? Math.max(h, 1) : h };
  };
  if (n.type === 'slot') {
    const s = nsdSeq(n.children, n.id, -1, w, ctx);
    const empty = !n.children.length;
    return { h: empty ? Math.max(ctx.edit ? 1.4 : 3, s.h) : s.h, draw: (x, y, h) => (empty
      ? ctx.rec({ x, y, w, h, dash: true }) + rect(x, y, w, h, ctx.edit ? '#fff7d6' : '#fff', '#777', DASH) + (ctx.allowed(n.id, -1) ? (ctx.mark(n.id, -1, 0, x + w / 2, y + h / 2, w - 0.4), '') : ctx.edit ? txt(x + w / 2, y + h / 2 + 0.13, 'Hier fehlen Bausteine', { fill: '#8a6d00' }) : '')
      : s.draw(x, y, h)) };
  }
  if (ST_TYPES[n.type].kids) {
    const { tw, ls, h: hh } = plain(PAD, PAD);
    const body = nsdSeq(n.children, n.id, -1, w - BAR, ctx);
    const foot = n.type === 'repeat';
    return {
      h: hh + body.h,
      text: (x, y) => ({ x, y: foot ? y + body.h : y, w, h: hh }),
      draw(x, y) {
        const ty = foot ? y + body.h : y;
        return rect(x, y, w, hh + body.h, fill) + textAt(n, x + w / 2, ty + hh / 2, ls, Math.min(tw, GAP_TEXT_W))
          + ctx.open({ x, y, w, h: hh + body.h, text: n.text, valign: foot ? 'bottom' : 'top', box: true })
          + body.draw(x + BAR, foot ? y : y + hh, body.h) + ctx.close();
      },
    };
  }
  if (ST_TYPES[n.type].cases) {
    const want = n.branches.map((b) => Math.max(2.4, Math.min(textW(b.label), 5) + 2 * PAD, ...b.children.map((k) => nsdWidth(k, true))));
    const least = n.branches.map((b) => Math.max(1.8, Math.min(textW(b.label), 1.6) + 2 * PAD, ...b.children.map((k) => nsdWidth(k, false))));
    const spare = w - sum(least);
    const more = want.map((v, i) => Math.max(0.2, v - least[i]));
    const ws = spare <= 0 ? least.map((v) => (v * w) / sum(least)) : least.map((v, i) => v + (spare * more[i]) / sum(more));
    const ls = stWrap(n.text, w * 0.54);
    const isIf = n.type === 'if';
    const lab = n.branches.map((b, i) => stWrap(b.label, isIf ? Math.max(1.2, ws[i] * 0.5) : ws[i] - 0.3));
    const hLab = Math.max(...lab.map((l) => l.length)) * LH + (isIf ? 0 : 0.3);
    const hTop = Math.max(ls.length * 2 * LH + 0.45, isIf ? hLab + 0.75 : 0);
    const hh = isIf ? hTop : hTop + hLab;
    const seqs = n.branches.map((b, i) => nsdSeq(b.children, n.id, i, ws[i], ctx));
    const hb = Math.max(...seqs.map((s) => s.h));
    const xs = ws.map((_, i) => sum(ws.slice(0, i)));
    const split = xs[xs.length - 1]; // Spitze: zwischen „ja“ und „nein“ bzw. vor „sonst“
    return {
      h: hh + hb,
      text: (x, y) => ({ x: x + w * 0.2, y, w: w * 0.6, h: Math.min(hTop, ls.length * LH + 0.4) }),
      draw(x, y) {
        const t = (0.12 + (ls.length * LH) / 2) / hTop;
        ctx.open({ x, y, w, h: hh + hb, box: true });
        ctx.rec({ x1: x, y1: y, x2: x + split, y2: y + hTop });
        ctx.rec({ x1: x + w, y1: y, x2: x + split, y2: y + hTop });
        ctx.rec({ x1: x, y1: y + hh, x2: x + w, y2: y + hh });
        if (!isIf) ctx.rec({ x1: x, y1: y + hTop, x2: x + w, y2: y + hTop });
        const mid = x + (w * (1 + ((2 * split) / w - 1) * t)) / 2;
        let out = rect(x, y, w, hh, fill) + line(x, y, x + split, y + hTop) + line(x + w, y, x + split, y + hTop)
          + textAt(n, mid, y + 0.12 + (ls.length * LH) / 2, ls, Math.min(w * 0.5, GAP_TEXT_W));
        ctx.rec({ x: mid - w * 0.29, y: y + 0.05, w: w * 0.58, h: ls.length * LH + 0.15, text: n.text, plain: true });
        n.branches.forEach((b, i) => {
          const bx = x + xs[i];
          if (isIf) ctx.rec({ x: i ? x + w - ws[i] * 0.5 - 0.1 : x + 0.1, y: y + hh - hLab - 0.12, w: ws[i] * 0.5, h: hLab + 0.1, text: b.label, plain: true, align: i ? 'right' : 'left' });
          else ctx.rec({ x: bx, y: y + hTop, w: ws[i], h: hLab, text: b.label });
          if (isIf) {
            out += lines(i ? x + w - 0.2 : x + 0.2, y + hh - 0.1 - (lab[i].length * LH) / 2, lab[i], { anchor: i ? 'end' : 'start' });
            ctx.box(`${n.id}:${i}`, i ? bx + ws[i] / 2 : bx, y + hh - hLab - 0.2, ws[i] / 2, hLab + 0.2);
          } else {
            out += line(bx, y + hTop, bx + ws[i], y + hTop) + (i ? line(bx, y + hTop, bx, y + hh) : '') + lines(bx + ws[i] / 2, y + hTop + hLab / 2, lab[i]);
            ctx.box(`${n.id}:${i}`, bx, y + hTop, ws[i], hLab);
          }
          out += seqs[i].draw(bx, y + hh, hb);
        });
        // Trennung der Zweige, auch wo Einfügezeilen stehen
        ctx.close();
        return out + xs.slice(1).map((v) => line(x + v, y + hh, x + v, y + hh + hb)).join('');
      },
    };
  }
  const pl = n.type === 'exit' ? 0.75 : n.type === 'sub' ? (ctx.edit ? 0.8 : 0.5) : PAD;
  const pr = n.type === 'sub' ? 0.5 : PAD;
  const { tw, ls, h } = plain(pl, pr);
  return {
    h,
    draw(x, y) {
      ctx.rec({ x, y, w, h, text: n.text, type: n.type });
      let out = rect(x, y, w, h, fill);
      if (n.type === 'sub') out += line(x + 0.25, y, x + 0.25, y + h) + line(x + w - 0.25, y, x + w - 0.25, y + h);
      if (ctx.edit && n.type === 'sub' && ctx.shown(n)) ctx.toggle(ctx.shown(n).id, x + 0.5, y + h / 2, x, y, 0.8, h);
      if (n.type === 'exit') out += line(x + 0.5, y, x, y + h / 2) + line(x, y + h / 2, x + 0.5, y + h);
      return out + textAt(n, x + pl + tw / 2, y + h / 2, ls, Math.min(tw, GAP_TEXT_W));
    },
  };
}

/** `c`: Unterprogramm, dessen Ablauf gezeichnet wird ('' = Hauptprogramm). */
function nsdDraw(st, ctx, c = '') {
  const want = Math.max(6, textW(st.title) * 1.2 + 0.5, ...st.tree.map((n) => nsdWidth(n, true)));
  const least = Math.max(0, ...st.tree.map((n) => nsdWidth(n, false)));
  const w = Math.max(Math.min(PAGE_W - 0.2, want), least);
  const seq = nsdSeq(st.tree, c, -1, w, ctx, ctx.edit ? 'Noch leer' : '∅');
  const top = st.title ? 0.75 : 0.1;
  const h = Math.max(seq.h, st.tree.length ? 0 : 1.4);
  return { w: w + 0.2, h: top + h + 0.1, draw: (ox, oy) => `${seq.draw(ox + 0.1, oy + top, h)}<rect x="${r3(ox + 0.1)}" y="${r3(oy + top)}" width="${r3(w)}" height="${r3(h)}" fill="none" stroke="${INK}" stroke-width="0.06"/>` };
}

// ==================== Programmablaufplan (PAP) ====================
//
// Jedes Teil hat eine senkrechte Achse (cx) und braucht l cm links und r cm rechts davon. `open`: Der Ablauf geht
// unten weiter. Ein Aussprung endet in einem Kreis mit Buchstaben (Übergangsstelle); derselbe Kreis steht hinter
// der verlassenen Schleife – so kreuzen sich keine Linien.

const STEP = 0.75; // senkrechter Abstand (Pfeil)
const TAIL = 0.75; // Linie hinter dem letzten Baustein bis zur Zusammenführung

function papSeq(list, c, b, ctx, loops) {
  const items = list.map((n) => ({ n, l: papNode(n, ctx, loops) }));
  const ins = ctx.allowed(c, b);
  const open = items.every((i) => i.l.open);
  return {
    l: Math.max(0.5, ...items.map((i) => i.l.l)),
    r: Math.max(0.5, ...items.map((i) => i.l.r)),
    h: sum(items.map((i) => i.l.h + STEP)),
    open,
    draw(cx, y) {
      let out = '';
      let at = y;
      let flow = true;
      items.forEach(({ n, l }, i) => {
        if (flow) out += line(cx, at, cx, at + STEP) + (l.join ? '' : head(cx, at + STEP, 'd'));
        if (ins) ctx.mark(c, b, i, cx, at + STEP * 0.42);
        at += STEP;
        out += l.draw(cx, at);
        ctx.box(n.id, cx - l.l, at, l.l + l.r, l.h, l.text?.(cx, at));
        at += l.h;
        if (!l.open) flow = false;
      });
      if (ins) ctx.mark(c, b, items.length, cx, at + TAIL * 0.42);
      return out;
    },
  };
}

/** Kreis mit Buchstaben (Übergangsstelle). */
const spot = (x, y, letter) => `<circle cx="${r3(x)}" cy="${r3(y)}" r="0.3" fill="#fff" stroke="${INK}" stroke-width="0.035"/>${txt(x, y + 0.13, letter)}`;

function diamond(n, max = 3.4) {
  const ls = stWrap(n.text, max);
  const tw = emptyGap(n) ? 2.6 : Math.max(...ls.map((l) => stTextW(l)));
  return { ls, tw, w: Math.max(3, tw * 1.5 + 0.9), h: Math.max(1.5, ls.length * LH * 2 + 0.6) };
}
const drawDiamond = (n, d, cx, y, ctx) => poly([[cx, y], [cx + d.w / 2, y + d.h / 2], [cx, y + d.h], [cx - d.w / 2, y + d.h / 2]], fillOf(n, ctx)) + textAt(n, cx, y + d.h / 2, d.ls, d.tw);

/** Fußgesteuert: „bis …“ verlässt die Schleife bei ja, „solange …“ wiederholt bei ja. */
export function stUntil(text) {
  return /(^|\s)(bis|until)(\s|$)/i.test(str(text)) && !/(^|\s)(solange|while)(\s|$)/i.test(str(text));
}

function papNode(n, ctx, loops) {
  if (n.type === 'slot') {
    const s = papSeq(n.children, n.id, -1, ctx, loops);
    if (n.children.length) return { ...s, h: s.h + (ctx.allowed(n.id, -1) ? TAIL : 0), join: true, draw: (cx, y) => s.draw(cx, y) + (ctx.allowed(n.id, -1) && s.open ? line(cx, y + s.h, cx, y + s.h + TAIL) : '') };
    return { l: 2, r: 2, h: ctx.edit ? 1.4 : 3, open: true, draw(cx, y) {
      const ok = ctx.allowed(n.id, -1);
      if (ok) ctx.mark(n.id, -1, 0, cx, y + 0.7);
      ctx.geo[n.id] = { cx, x: cx - 2, y, w: 4, h: ctx.edit ? 1.4 : 3 };
      return rect(cx - 2, y, 4, ctx.edit ? 1.4 : 3, ctx.edit ? '#fff7d6' : '#fff', '#777', DASH) + (ctx.edit && !ok ? txt(cx, y + 0.83, 'Hier fehlen Bausteine', { fill: '#8a6d00', size: 0.33 }) : '');
    } };
  }
  if (n.type === 'exit') {
    const loop = loops[loops.length - 1];
    if (loop) {
      loop.letter ||= String.fromCharCode(65 + (ctx.letters++ % 26));
      const ls = stWrap(n.text, 3.6);
      const tw = emptyGap(n) ? 2.6 : Math.max(...ls.map((l) => stTextW(l)));
      const h = Math.max(0.6, ls.length * LH);
      return { l: 0.4, r: 0.5 + tw, h, open: false, text: (cx, y) => ({ x: cx + 0.35, y: y - 0.1, w: tw + 0.3, h: h + 0.2 }),
        draw: (cx, y) => ((ctx.geo[n.id] = { cx, x: cx - 0.3, y, w: 0.6, h: 0.6, spot: loop.letter, noteW: tw + 0.4, noteH: h }), '') + spot(cx, y + 0.3, loop.letter) + (emptyGap(n) ? textAt(n, cx + 0.45 + tw / 2, y + 0.3, ls, tw) : lines(cx + 0.45, y + 0.3 + ((ls.length - 1) * LH) / 2, ls, { anchor: 'start', fill: '#444' })) };
    }
    const ls = stWrap(n.text, 4);
    const w = Math.max(2.2, (emptyGap(n) ? 2.6 : Math.max(...ls.map((l) => stTextW(l)))) + 0.9);
    const h = Math.max(0.8, ls.length * LH + 0.35);
    return { l: w / 2, r: w / 2, h, open: false, draw: (cx, y) => ((ctx.geo[n.id] = { cx, x: cx - w / 2, y, w, h }), '') + rect(cx - w / 2, y, w, h, fillOf(n, ctx), INK, ` rx="${r3(Math.min(0.45, h / 2))}"`) + textAt(n, cx, y + h / 2, ls, w - 1) };
  }
  if (n.type === 'if') {
    const d = diamond(n);
    const [A, B] = n.branches.map((b, i) => papSeq(b.children, n.id, i, ctx, loops));
    const lw = n.branches.map((b) => Math.min(textW(b.label), 3) + 0.4);
    const offL = Math.max(d.w / 2 + lw[0], A.r + 0.4);
    const offR = Math.max(d.w / 2 + lw[1], B.l + 0.4);
    const y0 = Math.max(d.h / 2 + 0.2, d.h - STEP + 0.25);
    const yEnd = y0 + Math.max(A.h, B.h) + TAIL;
    return { l: offL + A.l, r: offR + B.r, h: yEnd, open: A.open || B.open,
      text: (cx, y) => ({ x: cx - d.w / 2, y, w: d.w, h: d.h }),
      draw(cx, y) {
        const ym = y + d.h / 2;
        ctx.geo[n.id] = { cx, x: cx - d.w / 2, y, w: d.w, h: d.h, xs: [cx - offL, cx + offR], yEnd: y + yEnd };
        const side = (S, x, sx) => line(sx, ym, x, ym) + line(x, ym, x, y + y0) + S.draw(x, y + y0)
          + (S.open ? line(x, y + y0 + S.h, x, y + yEnd) + line(x, y + yEnd, cx, y + yEnd) : '');
        n.branches.forEach((b, i) => ctx.box(`${n.id}:${i}`, i ? cx + d.w / 2 : cx - d.w / 2 - lw[0], ym - 0.6, lw[i], 0.55));
        return side(A, cx - offL, cx - d.w / 2) + side(B, cx + offR, cx + d.w / 2) + drawDiamond(n, d, cx, y, ctx)
          + txt(cx - d.w / 2 - 0.1, ym - 0.13, n.branches[0].label, { anchor: 'end' }) + txt(cx + d.w / 2 + 0.1, ym - 0.13, n.branches[1].label, { anchor: 'start' });
      } };
  }
  if (n.type === 'case') {
    const d = diamond(n);
    const S = n.branches.map((b, i) => papSeq(b.children, n.id, i, ctx, loops));
    const R = S.map((s, i) => Math.max(s.r, Math.min(textW(n.branches[i].label), 5) + 0.3));
    const total = sum(S.map((s, i) => s.l + R[i])) + 0.5 * (S.length - 1);
    const xs = [];
    let at = -total / 2;
    S.forEach((s, i) => { xs.push(at + s.l); at += s.l + R[i] + 0.5; });
    const y0 = d.h + 0.35;
    const yS = y0 + 0.5;
    const yEnd = yS + Math.max(...S.map((s) => s.h)) + TAIL;
    const open = S.some((s) => s.open);
    return { l: Math.max(d.w / 2, total / 2), r: Math.max(d.w / 2, total / 2), h: yEnd, open,
      text: (cx, y) => ({ x: cx - d.w / 2, y, w: d.w, h: d.h }),
      draw(cx, y) {
        ctx.geo[n.id] = { cx, x: cx - d.w / 2, y, w: d.w, h: d.h, xs: xs.map((v) => cx + v), y0: y + y0, yEnd: y + yEnd };
        let out = line(cx, y + d.h, cx, y + y0) + line(cx + Math.min(0, xs[0]), y + y0, cx + Math.max(0, xs[xs.length - 1]), y + y0) + drawDiamond(n, d, cx, y, ctx);
        S.forEach((s, i) => {
          const x = cx + xs[i];
          out += line(x, y + y0, x, y + yS) + txt(x + 0.12, y + y0 + 0.42, n.branches[i].label, { anchor: 'start' }) + s.draw(x, y + yS);
          ctx.box(`${n.id}:${i}`, x, y + y0, R[i], 0.55);
          if (s.open) out += line(x, y + yS + s.h, x, y + yEnd);
        });
        const ends = xs.filter((_, i) => S[i].open);
        if (open) out += line(cx + Math.min(0, ...ends), y + yEnd, cx + Math.max(0, ...ends), y + yEnd);
        return out;
      } };
  }
  if (ST_TYPES[n.type].kids) {
    const loop = { letter: '' };
    const body = papSeq(n.children, n.id, -1, ctx, [...loops, loop]);
    const hex = n.type === 'for';
    const d = hex ? (() => { const ls = stWrap(n.text, 5); const tw = emptyGap(n) ? GAP_TEXT_W : Math.max(...ls.map((l) => stTextW(l))); return { ls, tw, w: tw + 1.5, h: Math.max(1, ls.length * LH + 0.45) }; })() : diamond(n);
    const shape = (cx, y) => (hex
      ? poly([[cx - d.w / 2, y + d.h / 2], [cx - d.w / 2 + 0.45, y], [cx + d.w / 2 - 0.45, y], [cx + d.w / 2, y + d.h / 2], [cx + d.w / 2 - 0.45, y + d.h], [cx - d.w / 2 + 0.45, y + d.h]], fillOf(n, ctx)) + textAt(n, cx, y + d.h / 2, d.ls, d.tw)
      : drawDiamond(n, d, cx, y, ctx));
    const out1 = loop.letter ? 0.75 : 0.3; // Platz für die Übergangsstelle
    // Fußgesteuert: neben der Raute steht „nein“ bzw. „ja“ – es muss vor die Rückführung passen.
    const back = Math.max(body.l + 0.45, d.w / 2 + (n.type === 'repeat' ? textW('nein') + 0.2 : 0.45));
    const exitAt = (cx, y) => (loop.letter ? spot(cx - 1.1, y, loop.letter) + line(cx - 0.8, y, cx, y) + head(cx, y, 'r') : '');
    if (n.type === 'repeat') {
      const until = stUntil(n.text);
      const yB = 0.3;
      const yD = yB + body.h + TAIL;
      return { l: Math.max(back, 1.5), r: Math.max(body.r, d.w / 2), h: yD + d.h + (loop.letter ? out1 : 0), open: true, join: true,
        text: (cx, y) => ({ x: cx - d.w / 2, y: y + yD, w: d.w, h: d.h }),
        draw(cx, y) {
          const ym = y + yD + d.h / 2;
          ctx.geo[n.id] = { cx, x: cx - d.w / 2, y: y + yD, w: d.w, h: d.h, back: cx - back, yBack: y + 0.15, letter: loop.letter, yE: y + yD + d.h + 0.55 };
          return line(cx, y, cx, y + yB) + body.draw(cx, y + yB)
            + (body.open ? line(cx, y + yB + body.h, cx, y + yD) + head(cx, y + yD, 'd') : '') + shape(cx, y + yD)
            + line(cx - d.w / 2, ym, cx - back, ym) + line(cx - back, ym, cx - back, y + 0.15) + line(cx - back, y + 0.15, cx, y + 0.15) + head(cx, y + 0.15, 'r')
            + txt(cx - d.w / 2 - 0.05, ym - 0.13, until ? 'nein' : 'ja', { anchor: 'end' }) + txt(cx + ctx.lab, y + yD + d.h + 0.32, until ? 'ja' : 'nein', { anchor: 'start' })
            + (loop.letter ? line(cx, y + yD + d.h, cx, y + yD + d.h + out1) + exitAt(cx, y + yD + d.h + 0.55) : '');
        } };
    }
    const yH = 0.6;
    const yB = yH + d.h;
    const yK = yB + body.h + TAIL;
    const right = Math.max(body.r, d.w / 2 + 0.6) + 0.45;
    const yE = yK + out1;
    return { l: Math.max(back, 1.5), r: right, h: yE, open: true, join: true,
      text: (cx, y) => ({ x: cx - d.w / 2, y: y + yH, w: d.w, h: d.h }),
      draw(cx, y) {
        const ym = y + yH + d.h / 2;
        ctx.geo[n.id] = { cx, x: cx - d.w / 2, y: y + yH, w: d.w, h: d.h, back: cx - back, yBack: y + 0.15, yK: y + yK, right: cx + right, yE: y + yE, letter: loop.letter };
        return line(cx, y, cx, y + yH) + head(cx, y + yH, 'd') + shape(cx, y + yH) + body.draw(cx, y + yB)
          + (body.open ? line(cx, y + yB + body.h, cx, y + yK) + line(cx, y + yK, cx - back, y + yK) + line(cx - back, y + yK, cx - back, y + 0.15) + line(cx - back, y + 0.15, cx, y + 0.15) + head(cx, y + 0.15, 'r') : '')
          + line(cx + d.w / 2, ym, cx + right, ym) + line(cx + right, ym, cx + right, y + yE) + line(cx + right, y + yE, cx, y + yE)
          + txt(cx + ctx.lab, y + yB + 0.36, hex ? 'weiter' : 'ja', { anchor: 'start' }) + txt(cx + d.w / 2 + 0.05, ym - 0.13, hex ? 'fertig' : 'nein', { anchor: 'start' })
          + exitAt(cx, y + yE);
      } };
  }
  const ls = stWrap(n.text, 5.2);
  const slant = n.type === 'io' ? 0.45 : 0;
  const tw = emptyGap(n) ? GAP_TEXT_W : Math.max(...ls.map((l) => stTextW(l)));
  const w = Math.max(2.8, tw + 0.7 + 2 * slant + (n.type === 'sub' ? (ctx.edit ? 1.1 : 0.5) : 0));
  const h = Math.max(0.9, ls.length * LH + 0.4);
  return { l: w / 2, r: w / 2, h, open: true, draw(cx, y) {
    const x = cx - w / 2;
    ctx.geo[n.id] = { cx, x, y, w, h, slant };
    let out = slant ? poly([[x + slant, y], [x + w, y], [x + w - slant, y + h], [x, y + h]], fillOf(n, ctx)) : rect(x, y, w, h, fillOf(n, ctx));
    if (n.type === 'sub') out += line(x + 0.22, y, x + 0.22, y + h) + line(x + w - 0.22, y, x + w - 0.22, y + h);
    if (ctx.edit && n.type === 'sub' && ctx.shown(n)) ctx.toggle(ctx.shown(n).id, x + 0.45, y + h / 2, x, y, 0.75, h);
    return out + textAt(n, cx, y + h / 2, ls, tw);
  } };
}

/** `c`: Unterprogramm, dessen Ablauf gezeichnet wird ('' = Hauptprogramm). */
function papDraw(st, ctx, c = '') {
  const seq = papSeq(st.tree, c, -1, ctx, []);
  const l = Math.max(seq.l, 1.2) + 0.15;
  const w = Math.max(l + Math.max(seq.r, 1.2) + 0.15, textW(st.title) * 1.2 + 0.8);
  const top = st.title ? 0.75 : 0.1;
  const h = top + 0.8 + seq.h + TAIL + (seq.open ? 0.9 : 0.1);
  return { w, h, draw(ox, oy) {
    const x = ox + l;
    const y0 = oy + top + 0.8;
    const y1 = y0 + seq.h;
    const pill = (y, s) => `<rect x="${r3(x - 1.1)}" y="${r3(y)}" width="2.2" height="0.8" rx="0.4" fill="#fff" stroke="${INK}" stroke-width="0.035"/>${txt(x, y + 0.53, s)}`;
    ctx.geo[`${c}#start`] = { cx: x, x: x - 1.1, y: oy + top, w: 2.2, h: 0.8 };
    ctx.geo[`${c}#end`] = { cx: x, x: x - 1.1, y: y1 + TAIL, w: 2.2, h: 0.8 };
    return pill(oy + top, 'Start') + seq.draw(x, y0) + (seq.open ? line(x, y1, x, y1 + TAIL) + head(x, y1 + TAIL, 'd') + pill(y1 + TAIL, 'Ende') : '');
  } };
}

// ==================== Bild ====================

const GAP = 0.5; // Abstand zwischen Hauptprogramm und Unterprogrammen

/**
 * Hauptprogramm und darunter je Unterprogramm ein Abschnitt. Beim Bearbeiten sind die Abschnitte einklappbar
 * (`opts.open`: Menge der offenen), im fertigen Bild stehen alle mit Inhalt offen da. PAPs stehen im fertigen
 * Bild nebeneinander, soweit die Breite reicht.
 */
function compose(st, ctx, opts) {
  ctx.subs = stSubs(st.tree);
  ctx.shown = (n) => { const d = ctx.subs.of.get(n.id); return d && (d.children.length || (ctx.edit && opts.emptySubs)) ? d : null; };
  ctx.isOpen = (id) => !ctx.edit || !!opts.open?.has(id);
  const draw = st.view === 'pap' ? papDraw : nsdDraw;
  const parts = [{ id: '', title: st.title, tree: st.tree }, ...ctx.subs.list.filter((n) => ctx.shown(n)).map((n) => ({ id: n.id, title: stSubTitle(n), tree: n.children }))];
  // Druck: je Ablauf ein eigenes Bild (opts.part = Nummer), sonst würde alles zusammen zu klein
  if (opts.part !== undefined) parts.splice(0, parts.length, ...parts.slice(opts.part, opts.part + 1));
  ctx.titles = [];
  let body = '';
  let W = 0;
  let H = 0;
  let x = 0;
  let y = 0;
  for (const p of parts) {
    const closed = p.id && !ctx.isOpen(p.id);
    const arrow = p.id && ctx.edit ? 0.4 : 0;
    const d = closed ? { w: textW(p.title) * 1.2 + 0.9, h: 0.7, draw: () => '' } : draw(p, ctx, p.id);
    d.w += arrow;
    if (p.id && H) {
      if (st.view === 'pap' && !ctx.edit && x + GAP + d.w <= PAGE_W) x += GAP; else { x = 0; y = H + GAP; }
    }
    body += d.draw(x, y);
    if (p.title) {
      ctx.titles.push({ text: p.title, x, y });
      body += txt(x + 0.15 + arrow, y + 0.48, p.title, { anchor: 'start', bold: true, size: 0.42 });
    }
    if (arrow) ctx.toggle(p.id, x + 0.3, y + 0.34, x, y, d.w, 0.7, true);
    x += d.w;
    W = Math.max(W, x);
    H = Math.max(H, y + d.h);
  }
  return { w: W, h: H, body };
}

/**
 * Bild mit allem, was die Bedienung braucht: { svg, w, h, boxes, marks }. `edit`: Lücken farbig;
 * `canInsert(c, b)`: wo Einfügestellen erscheinen; `sel`: Auswahl (Baustein-id oder „id:Zweig“);
 * `open`: ausgeklappte Unterprogramme (Set), `emptySubs`: auch leere zeigen. Schalter tragen data-sub.
 */
export function strukturLayout(state, opts = {}) {
  const st = stState(state);
  const ctx = context(opts);
  const d = compose(st, ctx, opts);
  let body = d.body;
  const s = opts.sel ? ctx.boxes[opts.sel] : null;
  if (s) body += `<rect x="${r3(s.x)}" y="${r3(s.y)}" width="${r3(s.w)}" height="${r3(s.h)}" fill="${BLUE}" fill-opacity="0.07" stroke="${BLUE}" stroke-width="0.07"/>`;
  // Hohe Bilder (PAP) auf eine Druckseite verkleinern – breite verkleinert der Druck selbst.
  const k = opts.edit ? 1 : Math.min(1, PAGE_H / d.h);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${r3(d.w * k)}cm" height="${r3(d.h * k)}cm" viewBox="0 0 ${r3(d.w)} ${r3(d.h)}">`
    + `<rect x="0" y="0" width="${r3(d.w)}" height="${r3(d.h)}" fill="#ffffff"/>${body}${ctx.over}</svg>`;
  return { svg, w: d.w, h: d.h, boxes: ctx.boxes, marks: ctx.marks };
}

/**
 * Lage aller Teile in cm für draw.io: cells (Struktogramm) bzw. geo (PAP), titles (Überschriften) und
 * parts (Abläufe: Hauptprogramm '' und Unterprogramme mit Inhalt).
 */
export function strukturParts(state) {
  const st = stState(state);
  const ctx = context({});
  compose(st, ctx, {});
  return { st, cells: ctx.cells, geo: ctx.geo, titles: ctx.titles, parts: [{ id: '', tree: st.tree }, ...ctx.subs.list.filter((n) => ctx.shown(n)).map((n) => ({ id: n.id, tree: n.children }))] };
}

export function strukturSvg(state, opts = {}) {
  return strukturLayout(state, opts.part === undefined ? {} : { part: opts.part }).svg;
}
/** Anzahl der Bilder im Druck: Hauptprogramm und Unterprogramme mit Inhalt. */
export function strukturPartCount(state) {
  return 1 + stSubs(stState(state).tree).list.filter((n) => n.children.length).length;
}

// ==================== Mermaid ====================

/** Text für Mermaid: Sonderzeichen als Entitäten (#…;), Zeilen mit <br/>. */
const mmText = (s) => (str(s).trim() || '…').replace(/[#"&<>`\\]/g, (c) => `#${c.charCodeAt(0)};`)
  // „1. …“ und „- …“ läse Mermaid als Liste
  .replace(/^(\d+)\. /gm, '$1#46; ').replace(/^([-*+]) /gm, (_m, c) => `#${c.charCodeAt(0)}; `).replace(/\n/g, '<br/>');
const MM_SHAPE = { cmd: ['[', ']'], io: ['[/', '/]'], sub: ['[[', ']]'], if: ['{', '}'], case: ['{', '}'], while: ['{', '}'], repeat: ['{', '}'], for: ['{{', '}}'], slot: ['[', ']'], end: ['([', '])'] };

/**
 * Programmablaufplan als Mermaid-Code (flowchart), z. B. für Markdown oder draw.io. Ein Struktogramm kennt
 * Mermaid nicht. Ein Aussprung wird zur Linie hinter die Schleife.
 */
export function strukturMermaid(state) {
  const st = stState(state);
  const out = ['flowchart TD'];
  if (st.title) out.push(`  %% ${st.title.replace(/[\r\n{}]+/g, ' ')}`);
  let k = 0;
  const link = (from, id) => from.forEach((f) => out.push(`  ${f.id} -->${f.label ? `|"${mmText(f.label)}"|` : ''} ${id}`));
  const node = (type, text, from) => {
    const id = `n${++k}`;
    const [a, b] = MM_SHAPE[type];
    out.push(`  ${id}${a}"${mmText(text)}"${b}`);
    link(from, id);
    return id;
  };
  // `from`: offene Enden davor [{ id, label }]. Liefert { first: erster Knoten, ends: offene Enden danach }.
  const seq = (list, from, loops) => {
    let first = null;
    let ends = from;
    for (const n of list) {
      const r = one(n, ends, loops);
      first ||= r.first;
      ends = r.ends;
    }
    return { first, ends };
  };
  const one = (n, from, loops) => {
    if (n.type === 'slot' && n.children.length) return seq(n.children, from, loops);
    if (n.type === 'exit') {
      if (loops.length) { loops[loops.length - 1].push(...from); return { first: null, ends: [] }; }
      return { first: node('end', n.text, from), ends: [] };
    }
    if (ST_TYPES[n.type].cases) {
      const id = node(n.type, n.text, from);
      return { first: id, ends: n.branches.flatMap((b) => seq(b.children, [{ id, label: b.label }], loops).ends) };
    }
    const exits = [];
    if (n.type === 'repeat') {
      const body = seq(n.children, from, [...loops, exits]);
      const id = node('repeat', n.text, body.ends);
      const first = body.first || id;
      const until = stUntil(n.text);
      link([{ id, label: until ? 'nein' : 'ja' }], first);
      return { first, ends: [{ id, label: until ? 'ja' : 'nein' }, ...exits] };
    }
    const id = node(n.type, n.text, from);
    if (n.type === 'while' || n.type === 'for') {
      const [go, done] = n.type === 'while' ? ['ja', 'nein'] : ['weiter', 'fertig'];
      link(seq(n.children, [{ id, label: go }], [...loops, exits]).ends, id);
      return { first: id, ends: [{ id, label: done }, ...exits] };
    }
    return { first: id, ends: [{ id }] };
  };
  const run = (tree) => {
    const { ends } = seq(tree, [{ id: node('end', 'Start', []) }], []);
    if (ends.length) node('end', 'Ende', ends);
  };
  run(st.tree);
  stSubs(st.tree).list.filter((n) => n.children.length).forEach((n, i) => {
    out.push(`  subgraph up${i + 1}["${mmText(stSubTitle(n))}"]`);
    run(n.children);
    out.push('  end');
  });
  return `${out.join('\n')}\n`;
}

// ==================== Datei für den eigenständigen Struktogramm-Editor ====================

const SE_TYPE = { cmd: 'command', io: 'command', if: 'if_else', case: 'case', while: 'while_loop', for: 'for_loop', repeat: 'repeat_loop', sub: 'subprogram', exit: 'exit', slot: 'command' };
const SE_LOOPS = ['for_loop', 'while_loop', 'repeat_loop'];

/**
 * Stand als Objekt für die .json-Datei des Struktogramm-Editors: { programName, nodes, edges, subprograms }.
 * Kanten und Hilfsknoten wie in dessen TreeState.toGraphFormat(). Verzweigungen heißen dort immer Ja/Nein,
 * eine Fallauswahl braucht mindestens zwei Fälle; Ein-/Ausgaben werden Anweisungen, Lücken „…“.
 */
export function strukturEditorJson(state) {
  const st = stState(state);
  let nodes;
  let edges;
  const { list: defs, of } = stSubs(st.tree);
  const refs = new Map(defs.map((n, i) => [n.id, `up${i + 1}`])); // jedes Unterprogramm nur einmal
  let k = 0;
  const flat = (list) => list.flatMap((n) => (n.type === 'slot' && n.children.length ? flat(n.children) : [n]));
  const join = (id) => nodes.push({ id, type: 'join', text: ' ' });
  const seq = (list, from, to, back = false) => {
    let prev = from;
    let loop = false;
    const edge = (target, label) => edges.push({ from: prev, to: target, ...(label ? { label: 'Exit' } : {}) });
    for (const n of flat(list)) {
      const r = one(n);
      edge(r.id, loop);
      prev = r.end;
      loop = r.loop;
    }
    edge(to, loop && !back);
  };
  const one = (n) => {
    const id = `lm${++k}`;
    const type = SE_TYPE[n.type];
    const text = str(n.text).trim() || '…';
    const node = { id, type, text };
    if (type === 'subprogram') node.subRef = refs.get(of.get(n.id).id);
    nodes.push(node);
    if (SE_LOOPS.includes(type)) {
      join(`${id}_body_dummy`);
      edges.push({ from: id, to: `${id}_body_dummy` });
      seq(n.children, `${id}_body_dummy`, id, true);
      return { id, end: id, loop: true };
    }
    if (!n.branches) return { id, end: id, loop: false };
    const end = `${id}_merge`;
    join(end);
    let list;
    if (type === 'if_else') {
      // Steht „nein“ links, den Ja-Zweig trotzdem als Ja schreiben
      const [a, b] = n.branches;
      const no = (x) => /^(nein|no|false|falsch|n)$/i.test(x.label.trim());
      const [y, f] = no(a) && !no(b) ? [b, a] : [a, b];
      list = [[`${id}_true_dummy`, 'Ja', y], [`${id}_false_dummy`, 'Nein', f]];
    } else {
      const all = n.branches.length > 1 ? n.branches : [...n.branches, { label: 'sonst', children: [] }];
      list = all.map((b, i) => [`${id}_case_${i}`, b.label, b]);
    }
    for (const [dummy, label, b] of list) {
      join(dummy);
      edges.push({ from: id, to: dummy, label });
      seq(b.children, dummy, end);
    }
    return { id, end, loop: false };
  };
  const graph = (tree) => {
    nodes = [{ id: 'start_node_id', type: 'start', text: 'Start' }, { id: 'end_node_id', type: 'end', text: 'End' }];
    edges = [];
    seq(tree, 'start_node_id', 'end_node_id');
    return { nodes, edges };
  };
  return { programName: st.title, ...graph(st.tree), subprograms: Object.fromEntries(defs.map((n) => [refs.get(n.id), graph(n.children)])) };
}

const SE_FROM = { command: 'cmd', if_else: 'if', case: 'case', for_loop: 'for', while_loop: 'while', repeat_loop: 'repeat', subprogram: 'sub', exit: 'exit' };

/**
 * Datei des Struktogramm-Editors lesen. Liefert { title, tree }; der Ablauf eines
 * Unterprogramms steht danach beim ersten Aufruf. Anweisungen, die mit „Eingabe“ oder
 * „Ausgabe“ beginnen, werden Ein-/Ausgaben. Wirft einen Fehler, wenn die Datei nicht passt.
 */
export function strukturFromEditorJson(data0) {
  let count = 0;
  const done = new Set(); // schon gelesene Unterprogramme
  const read = (data, depth0) => {
    if (!Array.isArray(data?.nodes) || !Array.isArray(data?.edges)) throw new Error('Das ist keine Datei des Struktogramm-Editors.');
    const nodes = new Map(data.nodes.filter((n) => n && n.id !== undefined).map((n) => [String(n.id), n]));
    const next = new Map();
    for (const e of data.edges) {
      if (!e) continue;
      const from = String(e.from);
      if (!next.has(from)) next.set(from, []);
      next.get(from).push({ to: String(e.to), label: str(e.label) });
    }
    if (!nodes.has('start_node_id')) throw new Error('In der Datei fehlt der Start des Programms.');
    const after = (id) => next.get(id) || [];
    const seq = (start, stop, depth) => {
      const out = [];
      const seen = new Set();
      if (depth > MAX_DEPTH) throw new Error(`Das Programm ist tiefer als ${MAX_DEPTH} Ebenen verschachtelt.`);
      for (let cur = start; cur && !stop.has(cur) && !seen.has(cur);) {
        seen.add(cur);
        const n = nodes.get(cur);
        if (!n || n.type === 'end') break;
        const outs = after(cur);
        if (n.type === 'start' || n.type === 'join') { cur = outs[0]?.to; continue; }
        let type = Object.hasOwn(SE_FROM, n.type) ? SE_FROM[n.type] : null;
        if (!type) throw new Error(`Unbekannter Baustein „${n.type}“ in der Datei.`);
        if (++count > ST_MAX_NODES) throw new Error(`Das Programm hat mehr als ${ST_MAX_NODES} Bausteine.`);
        const text = str(n.text).trim();
        if (type === 'cmd' && /^(eingabe|ausgabe)(?![\p{L}\d_(])/iu.test(text)) type = 'io';
        const node = { id: cur, type, text };
        out.push(node);
        const inner = (to, end) => seq(to, new Set([...stop, end]), depth + 1);
        if (ST_TYPES[type].kids) {
          const exit = outs.find((e) => /exit/i.test(e.label));
          const body = outs.find((e) => e !== exit);
          node.children = body ? inner(body.to, cur) : [];
          cur = exit?.to;
        } else if (ST_TYPES[type].cases) {
          const merge = `${cur}_merge`;
          let list = outs;
          if (type === 'if') {
            const yes = outs.find((e) => /^(ja|yes|true)$/i.test(e.label.trim())) || outs[0];
            list = [yes, outs.find((e) => e !== yes)];
          }
          node.branches = list.map((e, i) => ({ label: type === 'if' ? ['ja', 'nein'][i] : /^default$/i.test(e.label.trim()) ? 'sonst' : e.label, children: e ? inner(e.to, merge) : [] }));
          if (node.branches.length > 12) throw new Error('Eine Fallauswahl hat mehr als 12 Fälle.');
          cur = merge;
        } else {
          if (type === 'sub') {
            const ref = str(n.subRef || n.id);
            const sub = Object.hasOwn(data0.subprograms || {}, ref) ? data0.subprograms[ref] : null;
            if (sub && !done.has(ref)) { done.add(ref); node.children = read(sub, depth + 1); }
          }
          cur = outs[0]?.to;
        }
      }
      return out;
    };
    return seq('start_node_id', new Set(['end_node_id']), depth0);
  };
  return { title: str(data0?.programName).trim().slice(0, 200), tree: stNormalize(read(data0, 0)) };
}
