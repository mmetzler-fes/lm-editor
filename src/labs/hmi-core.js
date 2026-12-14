// ==================== HMI: GEMEINSAMES FÜR SPS-LABOR UND SPS-LABOR PRO (ohne DOM) ====================
//
// Das HMI-Bild (st.hmi, gezeichnet von hmiSvg in plc-core.js) ist in beiden Laboren dasselbe. Seine Elemente hängen an
// einem Namen. Wofür er steht, entscheidet das Labor, in dieser Reihenfolge:
//   SPS-Labor Pro: Variable des HMI-Datenbausteins → PLC-Variable → Merker der Anlage (plant.internal, z. B. Jog_…)
//   SPS-Labor:     Zuordnungstabelle (Merker mit „HMI“, Eingang, Ausgang) → Merker der Anlage; dazu S_1.X und Schritt
// Merker der Anlage wirken nur in der Anlage – Testtaster brauchen darum nichts im Programm.

import { HMI_TYPES, hmiPages, plcHmiDb, plcVars, plcNewBlock } from './plc-core.js';
import { plantSize, plantIsInternal, plantSetInternal } from './plant-core.js';

const lc = (s) => String(s ?? '').trim().toLowerCase();
const trim = (s) => String(s ?? '').trim();
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** Alle Variablen, die das HMI-Bild schreibt: { var: Art } (button/switch/input). */
export function hmiWrites(hmi) {
  const out = {};
  for (const it of hmi?.items || []) if (HMI_TYPES[it.type]?.write && trim(it.var)) out[trim(it.var)] = it.type;
  return out;
}

/** Taster und Schalter an Merkern der Anlage: merkt sich den Stand auch vor ▶ Start und setzt ihn in die Anlage. */
export function hmiInternals(getSt) {
  const on = {};
  return {
    has: (n) => plantIsInternal(getSt().plant, n),
    on: (n, world, it) => (world && trim(n) in (world.im || {}) ? !!world.im[trim(n)] !== !!it?.nc : !!on[trim(n)]),
    set(n, v, world, it) { on[trim(n)] = !!v; plantSetInternal(world, n, !!v !== !!it?.nc); },
    /** Nach dem Anlegen der Anlage (▶ Start): eingeschaltete Schalter und Öffner wirken sofort. */
    apply(world) {
      for (const it of getSt().hmi?.items || []) {
        if (!HMI_TYPES[it.type]?.bool || !HMI_TYPES[it.type].write || !this.has(it.var)) continue;
        if (on[trim(it.var)] || it.nc) plantSetInternal(world, it.var, !!on[trim(it.var)] !== !!it.nc);
      }
      return world;
    },
    clear() { for (const k of Object.keys(on)) delete on[k]; },
  };
}

// ---------- Bedienfelder aus der Anlage übernehmen ----------

const inside = (f, it) => {
  const s = plantSize(it);
  const x = num(it.x) + s.w / 2;
  const y = num(it.y) + s.h / 2;
  return x >= num(f.x) && x <= num(f.x) + num(f.w, 1.5) && y >= num(f.y) && y <= num(f.y) + num(f.h, 1.5);
};

/**
 * Bedienfelder der Anlage: Flächen (deco), auf denen Taster liegen – jeder Taster zählt zur kleinsten Fläche um ihn.
 * [{ id, title, buttons, lamps, texts, test }] – test: alle Taster sind Merker der Anlage (Testbetrieb, kein Pult).
 */
export function hmiPlantPanels(plant) {
  const items = plant?.items || [];
  const frames = items.filter((x) => x.type === 'object' && x.deco && x.look !== 'text')
    .sort((a, b) => num(a.w) * num(a.h) - num(b.w) * num(b.h));
  const map = new Map();
  for (const it of items) {
    const isText = it.type === 'object' && it.look === 'text';
    if (it.type !== 'button' && it.type !== 'lamp' && !isText) continue;
    const f = frames.find((x) => inside(x, it));
    if (!f) continue;
    const g = map.get(f.id) || { id: f.id, frame: f, buttons: [], lamps: [], texts: [] };
    g[it.type === 'button' ? 'buttons' : isText ? 'texts' : 'lamps'].push(it);
    map.set(f.id, g);
  }
  return [...map.values()].filter((g) => g.buttons.length).map((g) => {
    const top = Math.min(...g.buttons.map((b) => num(b.y)));
    const head = g.texts.find((t) => trim(t.label) && num(t.w) > num(g.frame.w) / 2 && num(t.y) < top);
    return { ...g, title: trim(head?.label) || trim(g.frame.label) || 'Bedienfeld', head: head || null, test: g.buttons.every((b) => plantIsInternal(plant, b.in)) };
  }).sort((a, b) => num(a.frame.y) - num(b.frame.y) || num(a.frame.x) - num(b.frame.x));
}

/** Beschriftung am HMI: „Jog_Hubzylinder_rechts“ → „Hubzylinder rechts“. */
const niceLabel = (s) => trim(trim(s).replace(/^jog[_ ]/i, '').replace(/_/g, ' '));

/**
 * Gewählte Bedienfelder (`ids` aus hmiPlantPanels) auf die HMI-Seite `page` legen – je Feld ein Rahmen, die Taster
 * darin untereinander – und aus der Anlage nehmen. crop: Anlage rechts zuschneiden, wenn dort Platz frei wird.
 */
export function hmiTakePanels(st, ids, { page = 'MAN', crop = true, uid, contactOf = () => '' }) {
  const panels = hmiPlantPanels(st.plant).filter((g) => ids.includes(g.id));
  if (!panels.length) return 0;
  const hmi = (st.hmi ||= { w: 11, h: 7.5, items: [] });
  hmi.items ||= [];
  if (!hmi.pages?.length) hmi.pages = [{ id: uid('p'), name: 'Main' }];
  let pg = hmi.pages.find((p) => lc(p.name) === lc(page));
  if (!pg) { pg = { id: uid('p'), name: trim(page) || 'MAN' }; hmi.pages.push(pg); }
  // Seite schon belegt: rechts daneben weiter
  const old = hmi.items.filter((x) => hmiPages(hmi).find((p) => p.id === x.page)?.id === pg.id);
  let x = old.length ? Math.max(...old.map((o) => num(o.x) + num(o.w, 1))) + 0.3 : 0.3;
  let bottom = 0;
  const add = (it) => hmi.items.push({ id: uid('h'), page: pg.id, ...it });
  let count = 0;
  for (const g of panels) {
    const els = [...g.buttons, ...g.lamps].sort((a, b) => num(a.y) - num(b.y) || num(a.x) - num(b.x));
    // Texte auf dem Feld (z. B. „Man/Auto“) gehören zum nächsten Element ohne eigene Beschriftung
    const extra = new Map();
    for (const t of g.texts) {
      if (trim(t.label) === g.title) continue;
      const near = els.filter((e) => !trim(e.label)).sort((a, b) => Math.hypot(num(a.x) - num(t.x), num(a.y) - num(t.y)) - Math.hypot(num(b.x) - num(t.x), num(b.y) - num(t.y)))[0];
      if (near) extra.set(near.id, trim(t.label));
    }
    const label = (e) => niceLabel(e.label || extra.get(e.id) || e.in || e.out);
    const w = Math.min(7, Math.max(3.6, ...els.map((e) => label(e).length * 0.21 + (e.look === 'selector' || e.type === 'lamp' ? 2 : 0.5))));
    const X = Math.round(x * 4) / 4;
    const h = 0.8 + els.length * 0.95;
    add({ type: 'frame', x: X, y: 0.3, w: w + 0.5, h, label: g.title });
    els.forEach((e, i) => {
      const y = 1 + i * 0.95;
      if (e.type === 'lamp') { add({ type: 'lamp', x: X + 0.25, y, w: 0.7, h: 0.7, var: trim(e.out), label: label(e), color: ['red', 'yellow', 'green', 'blue', 'white'].includes(e.color) ? e.color : 'yellow' }); return; }
      const internal = plantIsInternal(st.plant, e.in);
      const contact = internal ? e.contact : contactOf(trim(e.in)) || e.contact;
      if (e.look === 'selector') { add({ type: 'switch', x: X + 0.25, y, w: 1.4, h: 0.7, var: trim(e.in), label: label(e) }); return; }
      add({ type: 'button', x: X + 0.25, y, w, h: 0.75, var: trim(e.in), label: label(e),
        ...(contact === 'latch' ? { latch: true } : {}), ...(internal && contact === 'NC' ? { nc: true } : {}), ...(trim(e.lamp) ? { lamp: trim(e.lamp) } : {}) });
      count++;
    });
    x = X + w + 0.8;
    bottom = Math.max(bottom, 0.3 + h);
  }
  hmi.w = Math.max(num(hmi.w, 11), Math.ceil(x * 2) / 2);
  hmi.h = Math.max(num(hmi.h, 7.5), Math.ceil((bottom + 0.3) * 2) / 2);
  // Anlage vorgegeben (🔒): dann auch das HMI – sonst fehlten Schülern mit eigenem Stand die Taster ganz
  if (st.plant.locked) hmi.locked = true;
  const gone = new Set(panels.flatMap((g) => [g.id, ...g.buttons, ...g.lamps, ...g.texts].map((i) => i.id ?? i)));
  st.plant.items = st.plant.items.filter((i) => !gone.has(i.id));
  if (crop) plantCropRight(st.plant);
  return count;
}

/** Leeren Streifen am rechten Rand der Anlage wegschneiden. */
export function plantCropRight(plant) {
  const right = Math.max(0, ...(plant.items || []).map((it) => num(it.x) + plantSize(it).w + (it.type === 'cylinder' && it.dir === 'right' ? num(it.stroke) : 0)));
  const w = Math.ceil((right + 0.6) * 2) / 2;
  if (right && w < num(plant.w, 24)) plant.w = w;
}

// ---------- Variablen des HMI (Bibliothek: HMI zwischen den Laboren mitnehmen) ----------

/** Eigene Variablen des HMI-Bilds (HMI-DB bzw. HMI-Merker, ohne Merker der Anlage): [{ name, type, init?, comment? }]. */
export function hmiVarsOf(st) {
  const used = new Set((st.hmi?.items || []).flatMap((it) => [it.var, it.lamp]).map(lc).filter(Boolean));
  if (Array.isArray(st.blocks)) {
    return plcVars(plcHmiDb(st), 'static').filter((v) => used.has(lc(v.name)))
      .map((v) => ({ name: trim(v.name), type: trim(v.type) || 'BOOL', ...(trim(v.init) ? { init: v.init } : {}), ...(v.comment ? { comment: v.comment } : {}) }));
  }
  return (st.io || []).filter((x) => x.kind === 'mem' && x.hmi && used.has(lc(x.name))).map((x) => ({ name: trim(x.name), type: 'BOOL', ...(x.desc ? { comment: x.desc } : {}) }));
}

/**
 * Fehlende Variablen anlegen: im SPS-Labor Pro im HMI-Datenbaustein, im SPS-Labor als HMI-Merker (nur BOOL – Zahlen
 * kennt die Schrittkette nicht). `insertMem(zeile)` fügt dort die Zeile an ihrem Platz ein.
 */
export function hmiAddVars(st, vars, { uid, insertMem }) {
  for (const v of vars || []) {
    if (!trim(v.name) || plantIsInternal(st.plant, v.name)) continue;
    if (Array.isArray(st.blocks)) {
      const db = hmiEnsureDb(st);
      const list = ((db.vars ||= {}).static ||= []);
      if (!list.some((x) => lc(x.name) === lc(v.name))) list.push({ id: uid('v'), name: trim(v.name), type: v.type || 'BOOL', init: v.init ?? '', comment: v.comment || '' });
    } else if (String(v.type || 'BOOL').toUpperCase() === 'BOOL') {
      const have = (st.io || []).find((x) => trim(x.name) === trim(v.name));
      if (have) { if (have.kind === 'mem') have.hmi = true; } else insertMem({ kind: 'mem', name: trim(v.name), desc: v.comment || '', hmi: true });
    }
  }
}

/** HMI-Datenbaustein (legt ihn an, wenn es keinen gibt). */
export function hmiEnsureDb(st) {
  let db = plcHmiDb(st);
  if (!db) {
    const used = new Set((st.blocks || []).map((b) => lc(b.name)));
    let name = 'HMI';
    for (let k = 2; used.has(lc(name)); k++) name = `HMI${k}`;
    db = plcNewBlock(st, 'DB', { name, hmi: true, comment: 'Schnittstelle SPS–HMI', vars: { static: [] } });
    (st.blocks ||= []).push(db);
  }
  return db;
}

/** Erstes HMI im SPS-Labor: Seite Main mit einem Schalter je HMI-Merker (z. B. xAPP_EN). */
export function hmiFromIo(io, uid) {
  const items = (io || []).filter((x) => x.kind === 'mem' && x.hmi && trim(x.name))
    .map((x, i) => ({ id: uid('h'), type: 'switch', x: 0.75, y: 0.75 + i * 1.4, w: 1.8, h: 1, var: trim(x.name), label: trim(trim(x.desc).replace(/\s*\(.*$/, '')).slice(0, 32) || trim(x.name) }));
  return { w: 11, h: Math.max(7.5, Math.ceil(1 + items.length * 1.4)), pages: [{ id: 'main', name: 'Main' }], items };
}
