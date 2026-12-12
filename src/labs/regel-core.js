// ==================== REGELUNGSTECHNIK-LABOR: KERN ====================
//
// Wirkungsplan aus Schaltsymbolen: Quellen (Sollwerteinsteller, Sprung-, Anstiegsfunktion), Summierglied, Regler
// (P … PID, Zwei-, Dreipunkt), Streckenglieder (P, PT1, PT2, PTn, I, Tt) – frei mit Leitungen verbunden. Dazu
// rechnen, auswerten, zeichnen (Wirkungsplan, Anlage, Zeitdiagramm).
// Ohne import und ohne DOM – der Server lädt die Datei für den Druck (lab-core.js bindet sie ein).
// Bezeichnungen nach DIN IEC 60050-351: Tt, Te (Verzugszeit), Tb (Ausgleichszeit), Ti, Td, K_PR, K_PS.
//
// Stand: { anlage, glieder: [{ id, type, x, y (Mitte in cm), sig, name, dreh, zeig, locked, verdeckt, … }],
//          leitungen: [{ from, to, pin }], tEnd, xu, yu, tu, … }. `sig` = Name des Ausgangssignals; w, y, z, x
// kennen Anlage und Auswertung.
//
// Rechnen: fester Schritt h = tEnd / RK_N, rückwärts (implizit). Jedes Glied ist je Schritt linear: v = a + b·u.
// Alle zusammen ergeben ein kleines Gleichungssystem – Rückführungen ohne Verzögerung (P-Strecke mit P-Regler)
// stimmen dadurch genau, nichts schwingt nur wegen der Rechnung. Schaltende Regler schalten im nächsten Schritt.

export const RK_N = 6000;

/** Alle Schaltsymbole. kind: quelle | summe | regler | strecke; params in der Reihenfolge der Anzeige. */
export const RK_TYPES = {
  soll: { kind: 'quelle', label: 'Sollwert', name: 'Sollwerteinsteller', params: ['wert', 'von', 'bis'], init: { wert: 1, von: 0, bis: 10 } },
  sprung: { kind: 'quelle', label: 'Sprung', name: 'Sprungfunktion', params: ['hoehe', 't0'], init: { hoehe: 1, t0: 0 } },
  rampe: { kind: 'quelle', label: 'Anstieg', name: 'Anstiegsfunktion', params: ['steig', 't0'], init: { steig: 1, t0: 0 } },
  summe: { kind: 'summe', label: 'Summierglied', name: 'Summierglied', params: [], init: { vz: ['+', '-', ''] } },
  P: { kind: 'strecke', label: 'P', name: 'P-Glied (ohne Verzögerung)', params: ['K', 'x0'], init: { K: 1 } },
  PT1: { kind: 'strecke', label: 'PT1', name: 'PT1-Glied (ein Speicher)', params: ['K', 'T', 'x0'], init: { K: 1, T: 1 } },
  PT2: { kind: 'strecke', label: 'PT2', name: 'PT2-Glied mit Dämpfung D (schwingt bei D < 1)', params: ['K', 'T', 'D', 'x0'], init: { K: 1, T: 1, D: 0.5 } },
  PTn: { kind: 'strecke', label: 'PTn', name: 'PTn-Glied (n gleiche Speicher)', params: ['K', 'T', 'n', 'x0'], init: { K: 1, T: 1, n: 3 } },
  I: { kind: 'strecke', label: 'I', name: 'I-Glied (ohne Ausgleich)', params: ['K', 'x0', 'lo', 'hi'], init: { K: 1 } },
  Tt: { kind: 'strecke', label: 'Tt', name: 'Totzeitglied', params: ['T'], init: { T: 0.5 } },
  RP: { kind: 'regler', label: 'P', name: 'P-Regler', params: ['KPR', 'ymin', 'ymax'] },
  RI: { kind: 'regler', label: 'I', name: 'I-Regler', params: ['TI', 'ymin', 'ymax'] },
  RPI: { kind: 'regler', label: 'PI', name: 'PI-Regler', params: ['KPR', 'Ti', 'ymin', 'ymax'] },
  RPD: { kind: 'regler', label: 'PD', name: 'PD-Regler', params: ['KPR', 'Td', 'ymin', 'ymax'] },
  RPID: { kind: 'regler', label: 'PID', name: 'PID-Regler', params: ['KPR', 'Ti', 'Td', 'ymin', 'ymax'] },
  R2P: { kind: 'regler', label: '2P', name: 'Zweipunktregler', params: ['xsd', 'ymin', 'ymax'] },
  R3P: { kind: 'regler', label: '3P', name: 'Dreipunktregler', params: ['xein', 'xaus', 'ymin', 'ymax'] },
};
const REG_INIT = { KPR: 1, TI: 1, Ti: 1, Td: 0.1, xsd: 1, xein: 2, xaus: 1 };
export const rkKind = (g) => RK_TYPES[g?.type]?.kind;
const art = (g) => String(g?.type ?? '').replace(/^R/, ''); // 'RPI' → 'PI' (Regler)
export const rkSwitching = (type) => type === 'R2P' || type === 'R3P';
export const RK_PARAM = {
  K: ['K', 'Beiwert (Verstärkung)'], T: ['T', 'Zeitkonstante bzw. Totzeit'], D: ['D', 'Dämpfung'], n: ['n', 'Anzahl der Speicher (2 … 10)'],
  x0: ['Anfang', 'Anfangswert am Ausgang, z. B. 20 °C Umgebung'], lo: ['min', 'Untere Grenze, z. B. Behälter leer (leer lassen: keine)'], hi: ['max', 'Obere Grenze, z. B. Behälter voll (leer lassen: keine)'],
  KPR: ['K_PR', 'Proportionalbeiwert des Reglers'], TI: ['T_I', 'Integrierzeit'], Ti: ['T_i', 'Nachstellzeit: je kleiner, desto stärker der I-Anteil'], Td: ['T_d', 'Vorhaltezeit: je größer, desto stärker der D-Anteil'],
  xsd: ['x_SD', 'Schaltdifferenz (Hysterese) x_o − x_u'], xein: ['e_ein', 'Einschalten, sobald die Regeldifferenz so groß ist'], xaus: ['e_aus', 'Ausschalten, sobald die Regeldifferenz so klein ist'],
  ymin: ['y_min', 'kleinste Stellgröße'], ymax: ['y_max', 'größte Stellgröße'],
  wert: ['Wert', 'eingestellter Wert'], von: ['von', 'Anfang des Einstellbereichs'], bis: ['bis', 'Ende des Einstellbereichs'],
  hoehe: ['Höhe', 'Sprunghöhe'], t0: ['ab t', 'Zeitpunkt'], steig: ['Steigung', 'Anstieg je Zeiteinheit'],
};

/** Einstellregeln nach Chien, Hrones und Reswick: [K, Ti-Faktor, Ti bezogen auf, Td-Faktor (· Te)]. */
export const RK_CHR = {
  fuehrung: {
    aper: { P: [0.3], PI: [0.35, 1.2, 'Tb'], PID: [0.6, 1, 'Tb', 0.5] },
    os20: { P: [0.7], PI: [0.6, 1, 'Tb'], PID: [0.95, 1.35, 'Tb', 0.47] },
  },
  stoerung: {
    aper: { P: [0.3], PI: [0.6, 4, 'Te'], PID: [0.95, 2.4, 'Te', 0.42] },
    os20: { P: [0.7], PI: [0.7, 2.3, 'Te'], PID: [1.2, 2, 'Te', 0.42] },
  },
};

/**
 * Anlagen rechts im Labor: Bezeichnungen der Größen und eine stimmige Grundeinstellung (`set`).
 * xr: Bereich von x für die Darstellung der Anlage; zu: Einheit der Störgröße z, wenn sie nicht die von y oder x ist.
 */
export const RK_ANLAGEN = {
  ofen: {
    label: 'Ofen (Temperatur)', xr: [0, 220], x: 'Ofentemperatur', y: 'Heizleistung', z: 'Ofentür offen',
    set: {
      xu: '°C', yu: '%', tu: 'min', x0: 20, w: 120, wr: [20, 220], dy: 50, z: -15, zAt: 0, tz: 40, tEnd: 70,
      strecke: [{ id: 's1', type: 'PT1', K: 2, T: 10, name: 'Heizung + Ofen' }, { id: 's2', type: 'PT1', K: 1, T: 2, name: 'Fühler' }],
      regler: { type: 'PI', KPR: 2, Ti: 12, ymin: 0, ymax: 100 },
    },
  },
  motor: {
    label: 'Gleichstrommotor (Drehzahl)', xr: [0, 3000], x: 'Drehzahl', y: 'Ankerspannung', z: 'Belastung',
    set: {
      xu: '1/min', yu: 'V', tu: 's', x0: 0, w: 2000, wr: [0, 3000], dy: 12, z: -4, zAt: 0, tz: 3, tEnd: 5,
      strecke: [{ id: 's1', type: 'PT1', K: 125, T: 0.5, name: 'Motor' }, { id: 's2', type: 'PT1', K: 1, T: 0.05, name: 'Tacho' }],
      regler: { type: 'P', KPR: 0.03, ymin: 0, ymax: 24 },
    },
  },
  tank: {
    label: 'Behälter (Füllstand)', xr: [0, 10], zu: 'l/s', x: 'Füllstand (Sensor 0–10 V)', y: 'Zulaufventil', z: 'Ablauf offen',
    // Grundfläche 1000 cm²: 1 l = 1 cm; Sensor 0,1 V/cm; Ventil bei 24 V: 0,6 l/s
    set: {
      xu: 'V', yu: 'V', tu: 's', x0: 0, w: 5, wr: [0, 10], dy: 24, z: -0.3, zAt: 1, tz: 120, tEnd: 300,
      strecke: [{ id: 's1', type: 'P', K: 0.025, name: 'Ventil' }, { id: 's2', type: 'I', K: 0.1, name: 'Behälter + Sensor', lo: 0, hi: 10 }],
      regler: { type: '2P', xsd: 1, ymin: 0, ymax: 24 },
    },
  },
  licht: {
    label: 'Beleuchtung (Helligkeit)', xr: [0, 800], x: 'Beleuchtungsstärke', y: 'Lampenleistung', z: 'Tageslicht',
    set: {
      xu: 'lx', yu: '%', tu: 's', x0: 0, w: 500, wr: [0, 800], dy: 50, z: 150, zAt: 1, tz: 3, tEnd: 5,
      strecke: [{ id: 's1', type: 'P', K: 8, name: 'Lampe' }],
      regler: { type: 'I', TI: 3, ymin: 0, ymax: 100 },
    },
  },
  kuehlschrank: {
    label: 'Kühlschrank (Zweipunkt)', xr: [-5, 25], x: 'Innentemperatur', y: 'Kompressor', z: 'Tür offen',
    set: {
      xu: '°C', yu: '', tu: 'min', x0: 20, w: 4, wr: [0, 15], dy: 1, z: -0.15, zAt: 0, tz: 70, tEnd: 120,
      strecke: [{ id: 's1', type: 'PT1', K: -90, T: 120, name: 'Innenraum' }, { id: 's2', type: 'PT1', K: 1, T: 2, name: 'Fühler' }],
      regler: { type: '2P', xsd: 2, ymin: 0, ymax: 1, invert: true },
    },
  },
  klima: {
    label: 'Klimaanlage (Dreipunkt)', xr: [5, 40], x: 'Raumtemperatur', y: 'Heizen / Kühlen', z: 'Sonne',
    set: {
      xu: '°C', yu: '', tu: 'min', x0: 15, w: 23, wr: [15, 30], dy: 1, z: 1.25, zAt: 0, tz: 120, tEnd: 240,
      strecke: [{ id: 's1', type: 'PT1', K: 12, T: 30, name: 'Raum' }, { id: 's2', type: 'PT1', K: 1, T: 2, name: 'Fühler' }],
      regler: { type: '3P', xein: 4, xaus: 2, ymin: -1, ymax: 1 },
    },
  },
  keine: {
    label: 'ohne Anlage (nur Blöcke)', xr: [0, 1], x: 'Regelgröße', y: 'Stellgröße', z: 'Störgröße',
    set: {
      xu: '', yu: '', tu: 's', x0: 0, w: 1, wr: [0, 2], dy: 1, z: -0.3, zAt: 0, tz: 25, tEnd: 40,
      strecke: [{ id: 's1', type: 'PT1', K: 1, T: 2 }, { id: 's2', type: 'PT1', K: 1, T: 2 }],
      regler: { type: 'PI', KPR: 1, Ti: 4, ymin: -10, ymax: 10 },
    },
  },
};

const copy = (v) => JSON.parse(JSON.stringify(v));
const fin = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const pos = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d);

export const RK_SCHALTUNGEN = { kreis: 'Regelkreis', strecke: 'Sprungantwort der Strecke', regler: 'Sprungantwort des Reglers', leer: 'leere Fläche' };

/**
 * Fertige Schaltung zu einer Anlage: 'kreis' (geschlossen), 'strecke' (Sprungfunktion auf die Strecke),
 * 'regler' (Sprungfunktion auf den Regler) oder 'leer'.
 */
export function rkExample(name, schaltung = 'kreis') {
  const anlage = RK_ANLAGEN[name] ? name : 'tank';
  const a = copy(RK_ANLAGEN[anlage].set);
  const { invert, type, ...rp } = a.regler;
  const regler = { id: 'r', type: `R${type}`, sig: 'y', ...rp };
  const strecke = a.strecke.map((b, i) => ({ ...b, ...(i === a.strecke.length - 1 ? { sig: 'x', ...(a.x0 ? { x0: a.x0 } : {}) } : {}) }));
  const glieder = [];
  const leitungen = [];
  const Y = schaltung === 'kreis' ? 4 : 1.75;
  let x = 1.5;
  let prev = null;
  const put = (g, gap = 3) => {
    glieder.push({ ...g, x, y: Y });
    if (prev) leitungen.push({ from: prev, to: g.id, pin: 0 });
    prev = g.id;
    x += gap;
  };
  let tEnd = a.tEnd;
  if (schaltung === 'kreis') {
    put({ id: 'w', type: 'soll', sig: 'w', wert: a.w, von: a.wr[0], bis: a.wr[1] }, 2.5);
    put({ id: 'sum', type: 'summe', sig: 'e', vz: invert ? ['-', '+', ''] : ['+', '-', ''] }, 2.5);
    put(regler, 3);
    const z = () => {
      x -= 0.5;
      glieder.push({ id: 'z', type: 'sprung', sig: 'z', hoehe: a.z, t0: a.tz, x: x - 2, y: 1.25 });
      put({ id: 'sz', type: 'summe', vz: ['+', '', '+'] }, 2.5);
      leitungen.push({ from: 'z', to: 'sz', pin: 2 });
    };
    strecke.forEach((b, i) => { if (i === a.zAt) z(); put(b); });
    if (a.zAt >= strecke.length) { z(); glieder.find((g) => g.id === 'sz').sig = 'x'; delete glieder.find((g) => g.id === strecke[strecke.length - 1].id).sig; }
    leitungen.push({ from: prev, to: 'sum', pin: 1 });
  } else if (schaltung === 'strecke') {
    put({ id: 'y', type: 'sprung', sig: 'y', hoehe: a.dy, t0: 0 });
    strecke.forEach((b) => put(b));
  } else if (schaltung === 'regler') {
    put({ id: 'e', type: 'sprung', sig: 'e', hoehe: 1, t0: 0 });
    put({ ...regler, ymin: -1000, ymax: 1000, ...(rkSwitching(regler.type) ? { ymin: regler.ymin, ymax: regler.ymax } : {}) });
    tEnd = regler.Ti ? Number((2 * regler.Ti).toPrecision(2)) : regler.TI ? 2 * regler.TI : tEnd;
  }
  return { anlage: schaltung === 'regler' ? 'keine' : anlage, glieder, leitungen, tEnd, xu: a.xu, yu: a.yu, tu: a.tu };
}
export function rkDefault() {
  return rkExample('tank');
}

/** Stand mit allen Feldern; unbekannte Glieder und lose Leitungen fallen weg. */
export function rkFull(state) {
  const s = state && typeof state === 'object' ? state : {};
  const st = { ...(Array.isArray(s.glieder) ? { xu: '', yu: '', tu: 's', leitungen: [] } : rkExample(s.anlage)), ...copy(s) };
  if (!RK_ANLAGEN[st.anlage]) st.anlage = 'keine';
  const seen = new Set();
  st.glieder = st.glieder.filter((g) => g && RK_TYPES[g.type] && typeof g.id === 'string' && !seen.has(g.id) && seen.add(g.id)).map((g) => {
    const t = RK_TYPES[g.type];
    const o = { x: 2, y: 2, ...(t.init ? copy(t.init) : {}), ...g };
    if (t.kind === 'regler') {
      for (const k of t.params) if (REG_INIT[k] !== undefined) o[k] = fin(o[k], REG_INIT[k]);
      o.ymin = fin(o.ymin, g.type === 'R3P' ? -1 : 0);
      o.ymax = fin(o.ymax, rkSwitching(g.type) ? 1 : 100);
      if (!(o.ymax > o.ymin)) o.ymax = o.ymin + 1;
    }
    o.x = fin(o.x, 2);
    o.y = fin(o.y, 2);
    if (t.kind === 'summe') o.vz = [0, 1, 2].map((i) => (['+', '-'].includes(o.vz?.[i]) ? o.vz[i] : ''));
    return o;
  });
  const kind = new Map(st.glieder.map((g) => [g.id, rkKind(g)]));
  const taken = new Set();
  st.leitungen = (Array.isArray(st.leitungen) ? st.leitungen : []).filter((w) => {
    const pin = w?.pin ?? 0;
    if (!w || !kind.has(w.from) || !kind.has(w.to) || kind.get(w.to) === 'quelle' || (pin && kind.get(w.to) !== 'summe') || pin > 2) return false;
    const key = `${w.to}:${pin}`;
    return !taken.has(key) && !!taken.add(key);
  }).map((w) => ({ from: w.from, to: w.to, pin: w.pin ?? 0 }));
  st.tEnd = pos(st.tEnd, 10);
  return st;
}

/** Glied mit diesem Signalnamen (w, e, y, z, x …) – das erste. */
export const rkSig = (st, name) => st.glieder.find((g) => g.sig === name) || null;
const inputOf = (st, id, pin = 0) => st.leitungen.find((w) => w.to === id && w.pin === pin)?.from ?? null;
/** Ist `id` über Leitungen Teil einer Schleife? */
export function rkInLoop(st, id) {
  const seen = new Set();
  const todo = st.leitungen.filter((w) => w.from === id).map((w) => w.to);
  while (todo.length) {
    const n = todo.pop();
    if (n === id) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    todo.push(...st.leitungen.filter((w) => w.from === n).map((w) => w.to));
  }
  return false;
}

// ==================== Rechnen ====================

/** Schaltung für das Rechnen vorbereiten (nach jeder Änderung neu). */
export function rkCompile(st, h) {
  const g = st.glieder;
  const at = new Map(g.map((x, i) => [x.id, i]));
  const ins = g.map((x) => st.leitungen.filter((w) => w.to === x.id)
    .map((w) => [at.get(w.from), x.type === 'summe' ? (x.vz[w.pin] === '-' ? -1 : x.vz[w.pin] === '+' ? 1 : 0) : 1]).filter(([, s]) => s));
  const limits = g.map((x) => (rkKind(x) === 'regler' && !rkSwitching(x.type) ? [x.ymin, x.ymax]
    : x.type === 'I' && (Number.isFinite(x.lo) || Number.isFinite(x.hi)) ? [fin(x.lo, -Infinity), fin(x.hi, Infinity)] : null));
  return { st, h, g, ins, limits, inv: new Map() };
}
export function rkInit() {
  return { k: 0, t: 0, s: {}, src: {}, first: true, v: [], u: [] };
}

/** Wert einer Quelle zur Zeit t; rt.src[id] = true/false schaltet einen Sprung von Hand. */
export function rkSource(g, t, hand) {
  if (g.type === 'soll') return fin(g.wert, 0);
  if (g.type === 'sprung') return (hand ?? t >= fin(g.t0, 0) - 1e-9) ? fin(g.hoehe, 0) : 0;
  return Math.max(0, t - fin(g.t0, 0)) * fin(g.steig, 0);
}

/** v = a + b·u für ein Streckenglied in diesem Schritt. Zustand in m. */
function streckeAB(g, m, k, h) {
  const K = fin(g.K, 1);
  const o = fin(g.x0, 0);
  if (g.type === 'P') return [o, K];
  if (g.type === 'I') return [o + (m.x ?? 0), h * K];
  if (g.type === 'Tt') {
    const d = h > 0 ? Math.round(pos(g.T, 0) / h) : pos(g.T, 0) > 0 ? 1 : 0;
    return d === 0 ? [0, 1] : [k - d >= 0 ? m.u?.[k - d] ?? 0 : 0, 0];
  }
  const T = pos(g.T, 0);
  if (!T) return [o, K];
  if (g.type === 'PT2') {
    const q = h / (T * T);
    const den = 1 + (2 * Math.max(0, fin(g.D, 1)) * h) / T + h * q;
    const x = m.x ?? 0;
    return [o + x + (h * ((m.v ?? 0) - q * x)) / den, (h * q * K) / den];
  }
  const r = h / T;
  const n = order(g);
  let a = 0;
  let b = K;
  for (let i = 0; i < n; i++) { a = ((m.l?.[i] ?? 0) + r * a) / (1 + r); b = (r * b) / (1 + r); }
  return [o + a, b];
}
const order = (g) => (g.type === 'PTn' ? Math.max(1, Math.min(10, Math.round(fin(g.n, 2)))) : 1);
function streckeCommit(g, m, k, h, u, v) {
  const K = fin(g.K, 1);
  if (g.type === 'I') m.x = v - fin(g.x0, 0);
  else if (g.type === 'Tt') (m.u ||= [])[k] = u;
  else if (g.type === 'P' || !pos(g.T, 0)) return;
  else if (g.type === 'PT2') {
    const q = h / (g.T * g.T);
    const den = 1 + (2 * Math.max(0, fin(g.D, 1)) * h) / g.T + h * q;
    const vel = ((m.v ?? 0) + q * (K * u - (m.x ?? 0))) / den;
    m.x = (m.x ?? 0) + h * vel;
    m.v = vel;
  } else {
    const r = h / g.T;
    let a = K * u;
    const n = order(g);
    m.l ||= [];
    for (let i = 0; i < n; i++) { a = ((m.l[i] ?? 0) + r * a) / (1 + r); m.l[i] = a; }
  }
}

/** Stetiger Regler: y = a + b·e. D-Anteil mit Verzögerung Td/10. */
function reglerAB(g, m, h) {
  const t = art(g);
  const K = t === 'I' ? 0 : g.KPR;
  const ki = t === 'I' ? 1 / pos(g.TI, 1) : t === 'PI' || t === 'PID' ? K / pos(g.Ti, 1) : 0;
  const Td = t === 'PD' || t === 'PID' ? Math.max(0, g.Td) : 0;
  let a = m.I ?? 0;
  let b = K + ki * h;
  if (Td > 0) {
    const Tf = Td / 10;
    a += (Tf * (m.D ?? 0) - K * Td * (m.e ?? 0)) / (Tf + h);
    b += (K * Td) / (Tf + h);
  }
  return [a, b, ki, K, Td];
}
function reglerCommit(m, h, e, y, [a, b, ki, K, Td]) {
  const raw = a + b * e;
  const hold = Math.abs(raw - y) > 1e-9 * (1 + Math.abs(y)) && (raw - y) * ki * e > 0; // am Anschlag: I-Anteil läuft nicht weiter
  if (Td > 0) m.D = ((Td / 10) * (m.D ?? 0) + K * Td * (e - (m.e ?? 0))) / (Td / 10 + h);
  if (!hold) m.I = (m.I ?? 0) + ki * h * e;
  m.e = e;
}
/** Schaltende Regler: Ausgang aus der Regeldifferenz e (mit Gedächtnis rt.sw: −1, 0, 1). */
export function rkSwitch(r, sw, e) {
  if (r.type === 'R2P') {
    const half = Math.abs(fin(r.xsd, 0)) / 2;
    if (e >= half && !(half === 0 && e === 0)) return 1;
    return e <= -half ? 0 : sw === 1 ? 1 : 0;
  }
  const on = Math.abs(fin(r.xein, 1));
  const off = Math.min(on, Math.abs(fin(r.xaus, 0)));
  if (e >= on) return 1;
  if (e <= -on) return -1;
  if (sw === 1 && e > off) return 1;
  if (sw === -1 && e < -off) return -1;
  return 0;
}
const swValue = (r, sw) => (r.type === 'R2P' ? (sw === 1 ? r.ymax : r.ymin) : sw === 1 ? r.ymax : sw === -1 ? r.ymin : 0);

function invert(M) {
  const n = M.length;
  const A = M.map((r, i) => [...r, ...r.map((_v, j) => (i === j ? 1 : 0))]);
  let det = 1; // Vorzeichen: ≤ 0 nur bei einer Mitkopplung, die sich sofort aufschaukelt
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) throw new Error('Diese Schleife lässt sich nicht berechnen: Ihr fehlt ein Glied mit Verzögerung oder das Vorzeichen stimmt nicht.');
    if (p !== c) { [A[c], A[p]] = [A[p], A[c]]; det = -det; }
    if (A[c][c] < 0) det = -det;
    const q = A[c][c];
    for (let j = c; j < 2 * n; j++) A[c][j] /= q;
    for (let r = 0; r < n; r++) {
      const f = A[r][c];
      if (r !== c && f) for (let j = c; j < 2 * n; j++) A[r][j] -= f * A[c][j];
    }
  }
  if (det < 0) throw new Error('Der Kreis ist instabil (Mitkopplung) – Vorzeichen am Summierglied prüfen.');
  return A.map((r) => r.slice(n));
}

/** Alle Ausgänge aus v = a + b·Σ±v; Glieder in `fix` geben fest a aus. */
function solve(c, h, a, b, fix) {
  const n = c.g.length;
  const key = `${h ? 1 : 0}|${fix.map((f) => (f ? 1 : 0)).join('')}`;
  let inv = c.inv.get(key);
  if (!inv) {
    const M = c.g.map((_x, i) => { const row = new Array(n).fill(0); row[i] = 1; if (!fix[i]) for (const [j, s] of c.ins[i]) row[j] -= b[i] * s; return row; });
    inv = invert(M);
    c.inv.set(key, inv);
  }
  const v = new Array(n);
  for (let i = 0; i < n; i++) { let q = 0; const r = inv[i]; for (let j = 0; j < n; j++) q += r[j] * a[j]; v[i] = q; }
  return v;
}

/** Einen Schritt weiter; der erste Aufruf liefert die Werte gleich nach t = 0. Ausgänge in rt.v. */
export function rkStep(c, rt) {
  const h = rt.first ? 0 : c.h;
  if (!rt.first) { rt.k++; rt.t = rt.k * c.h; }
  const n = c.g.length;
  const a = new Array(n);
  const b = new Array(n);
  const reg = [];
  const inOf = (v, i) => c.ins[i].reduce((q, [j, s]) => q + s * v[j], 0);
  c.g.forEach((g, i) => {
    const m = (rt.s[g.id] ||= {});
    const kind = rkKind(g);
    if (kind === 'quelle') { a[i] = rkSource(g, rt.t, rt.src[g.id]); b[i] = 0; } else if (kind === 'summe') { a[i] = 0; b[i] = 1; } else if (kind === 'strecke') [a[i], b[i]] = streckeAB(g, m, rt.k, h);
    else if (rkSwitching(g.type)) {
      if (!rt.first) m.sw = rkSwitch(g, m.sw ?? 0, rt.u[i] ?? 0);
      a[i] = swValue(g, m.sw ?? 0);
      b[i] = 0;
    } else { reg[i] = reglerAB(g, m, h); [a[i], b[i]] = reg[i]; }
  });
  const fix = new Array(n).fill(false);
  const A = a.slice();
  const run = () => {
    let v = solve(c, h, A, b, fix);
    for (let round = 0; round < 6; round++) {
      let more = false;
      c.limits.forEach((l, i) => {
        if (!l || fix[i] || (v[i] <= l[1] && v[i] >= l[0])) return;
        fix[i] = true;
        A[i] = v[i] > l[1] ? l[1] : l[0];
        more = true;
      });
      if (!more) break;
      v = solve(c, h, A, b, fix);
    }
    return v;
  };
  let v = run();
  if (rt.first && c.g.some((g) => rkSwitching(g.type))) {
    // Schaltende Regler entscheiden bei t = 0 nach der Regeldifferenz gleich nach dem Sprung.
    c.g.forEach((g, i) => { if (rkSwitching(g.type)) { const m = rt.s[g.id]; m.sw = rkSwitch(g, 0, inOf(v, i)); A[i] = swValue(g, m.sw); } });
    v = run();
  }
  rt.u = c.g.map((_g, i) => inOf(v, i));
  c.g.forEach((g, i) => {
    const m = rt.s[g.id];
    if (rkKind(g) === 'strecke') streckeCommit(g, m, rt.k, h, rt.u[i], v[i]);
    else if (reg[i]) reglerCommit(m, h, rt.u[i], v[i], reg[i]);
  });
  rt.v = v;
  rt.first = false;
  return rt;
}

/** Ganzer Versuch: { h, n, t: [], o: { <Glied-id>: [] }, err }. */
export function rkSim(state) {
  const st = rkFull(state);
  const h = st.tEnd / RK_N;
  const d = { h, t: [], o: Object.fromEntries(st.glieder.map((g) => [g.id, []])), err: null };
  const c = rkCompile(st, h);
  const rt = rkInit();
  const lists = st.glieder.map((g) => d.o[g.id]);
  try {
    for (let k = 0; k <= RK_N; k++) {
      rkStep(c, rt);
      if (rt.v.some((q) => !Number.isFinite(q) || Math.abs(q) > 1e12)) { d.err = 'Der Kreis ist instabil – die Werte wachsen über alle Grenzen.'; break; }
      d.t.push(rt.t);
      for (let i = 0; i < lists.length; i++) lists[i].push(rt.v[i]);
    }
  } catch (e) { d.err = e.message; }
  return d;
}

// ==================== Auswerten ====================

/**
 * Regelstrecke: Streckenglieder vor dem Signal x, rückwärts bis zum Regler bzw. zur Quelle.
 * { glieder, start (Quelle oder Regler) } – ohne x: null.
 */
export function rkStrecke(st) {
  let id = rkSig(st, 'x')?.id;
  if (!id) return null;
  const list = [];
  const seen = new Set();
  while (id && !seen.has(id)) {
    seen.add(id);
    const g = st.glieder.find((q) => q.id === id);
    const kind = rkKind(g);
    if (kind === 'strecke') { list.unshift(g); id = inputOf(st, id); } else if (kind === 'summe') {
      const froms = st.leitungen.filter((w) => w.to === id).sort((p, q) => p.pin - q.pin).map((w) => w.from);
      id = froms.find((f) => rkKind(st.glieder.find((q) => q.id === f)) !== 'quelle') ?? froms[0] ?? null;
    } else return { glieder: list, start: g };
  }
  return { glieder: list, start: null };
}

/** Kennwerte der Strecke: { art, K, Tt, T1 | Te, Tb, ratio, urteil }. Mit I-Anteil: K = K_IS, ohne Te/Tb. */
export function rkStreckenwerte(state) {
  const st = rkFull(state);
  const blocks = rkStrecke(st)?.glieder || [];
  if (!blocks.length) return null;
  let K = 1;
  let Tt = 0;
  let ints = 0;
  let ord = 0;
  let T1 = 0;
  for (const b of blocks) {
    if (b.type === 'Tt') { Tt += pos(b.T, 0); continue; }
    K *= fin(b.K, 1);
    if (b.type === 'I') { ints++; continue; }
    if (b.type === 'P' || !pos(b.T, 0)) continue;
    ord += b.type === 'PT2' ? 2 : order(b);
    T1 = b.T;
  }
  const out = { art: `${ints ? `I${ints > 1 ? ints : ''}` : 'P'}${ord ? `T${ord}` : ''}${Tt ? '-Tt' : ''}`, K, Tt, ints, order: ord, verdeckt: blocks.some((b) => b.verdeckt) };
  if (ints || !ord) return out;
  if (ord === 1) Object.assign(out, { T1, Te: 0, Tb: T1 });
  else {
    const lags = blocks.filter((b) => !['Tt', 'P'].includes(b.type) && pos(b.T, 0));
    const span = lags.reduce((q, b) => q + b.T * (b.type === 'PT2' ? Math.max(8, 5 / Math.max(0.05, fin(b.D, 1))) : 3 * order(b) + 5), 0);
    const glieder = [{ id: '0', type: 'sprung', hoehe: 1, t0: 0 }, ...lags.map((b, i) => ({ ...b, id: String(i + 1), K: 1, x0: 0 }))];
    const d = rkSim({ glieder, leitungen: lags.map((_b, i) => ({ from: String(i), to: String(i + 1) })), tEnd: span });
    const x = d.o[String(lags.length)];
    let best = 1;
    for (let k = 1; k < x.length; k++) if (x[k] - x[k - 1] > x[best] - x[best - 1]) best = k;
    const slope = (x[best] - x[best - 1]) / d.h;
    Object.assign(out, { Te: Math.max(0, d.t[best] - d.h / 2 - (x[best] + x[best - 1]) / 2 / slope), Tb: 1 / slope });
  }
  const TtE = Tt + out.Te;
  out.ratio = TtE > 0 ? out.Tb / TtE : Infinity;
  out.urteil = rkUrteil(out.ratio);
  return out;
}
/** Regelbarkeit Tb/TtE: über 10 gut, 4 … 10 mäßig, unter 3 schlecht (dazwischen: Grenzfall). */
export function rkUrteil(ratio) {
  return ratio > 10 ? 'gut regelbar' : ratio >= 4 ? 'mäßig regelbar' : ratio >= 3 ? 'Grenzfall mäßig/schlecht' : 'schlecht regelbar';
}

/** Reglerparameter nach CHR; null, wenn es für diesen Regler keine gibt oder Werte fehlen. */
export function rkChr(type, { ziel = 'fuehrung', os = 'aper', K, Te, Tb }) {
  const f = RK_CHR[ziel]?.[os]?.[type];
  if (!f || !Number.isFinite(K) || K === 0 || !(Te > 0) || !(Tb > 0)) return null;
  const out = { KPR: (f[0] / Math.abs(K)) * (Tb / Te) };
  if (f[1]) out.Ti = f[1] * (f[2] === 'Tb' ? Tb : Te);
  if (f[3]) out.Td = f[3] * Te;
  return out;
}

const maxOf = (a, i, j) => { let m = -Infinity; for (let k = i; k < j; k++) if (a[k] > m) m = a[k]; return m; };
const minOf = (a, i, j) => { let m = Infinity; for (let k = i; k < j; k++) if (a[k] < m) m = a[k]; return m; };
const meanOf = (a, i, j) => { let m = 0; for (let k = i; k < j; k++) m += a[k]; return m / Math.max(1, j - i); };

/** Wie ist x am Ende des Abschnitts [i, j)? 'ruhig' | 'schwingt' (klingt nicht ab) | 'unterwegs'. */
function settle(x, i, j, scale) {
  const n = j - i;
  const a = Math.floor(j - n * 0.15);
  if (maxOf(x, a, j) - minOf(x, a, j) < 0.02 * scale) return 'ruhig';
  const m1 = Math.floor(i + n * 0.5);
  const m2 = Math.floor(i + n * 0.75);
  const mean = meanOf(x, m1, j);
  let cross = 0;
  for (let k = m1 + 1; k < j; k++) if ((x[k] - mean) * (x[k - 1] - mean) < 0) cross++;
  const amp1 = maxOf(x, m1, m2) - minOf(x, m1, m2);
  const amp2 = maxOf(x, m2, j) - minOf(x, m2, j);
  return cross >= 3 && amp2 > 0.85 * amp1 ? 'schwingt' : 'unterwegs';
}

/** Was ist aufgebaut? 'kreis' (Regler in geschlossener Schleife mit w und x), 'strecke', 'regler' oder 'frei'. */
export function rkAufbau(st) {
  const reg = st.glieder.find((g) => rkKind(g) === 'regler');
  const x = rkSig(st, 'x');
  if (reg && rkInLoop(st, reg.id)) return x && rkSig(st, 'w') ? 'kreis' : 'frei';
  if (!reg && x && rkStrecke(st)?.start?.type === 'sprung') return 'strecke';
  return reg ? 'regler' : 'frei';
}

/**
 * Kennwerte des geschlossenen Kreises aus dem Verlauf (sonst null). Stetig: { zustand, xend, einf, os, tan, taus, z? };
 * schaltend: { schaltend, tan, tein, taus, TZ, fZ, xmax, xmin }. Band für An-/Ausregelzeit: ±5 %.
 */
export function rkKreiswerte(state, d) {
  const st = rkFull(state);
  const reg = st.glieder.find((g) => rkKind(g) === 'regler');
  if (rkAufbau(st) !== 'kreis' || d.t.length < 100) return null;
  const x = d.o[rkSig(st, 'x').id];
  const y = d.o[reg.id];
  const wg = rkSig(st, 'w');
  const wv = d.o[wg.id];
  const n = x.length;
  const k0 = wg.type === 'sprung' ? Math.min(n - 2, Math.max(0, Math.round(fin(wg.t0, 0) / d.h))) : 0;
  const xs = k0 > 0 ? x[k0 - 1] : anfang(st);
  const zg = rkSig(st, 'z');
  const zt = zg?.type === 'sprung' && zg.hoehe && st.leitungen.some((l) => l.from === zg.id) ? fin(zg.t0, 0) : Infinity;
  const iz = zt > k0 * d.h && zt < st.tEnd ? Math.max(k0 + 2, Math.min(n, Math.ceil(zt / d.h))) : n;
  if (rkSwitching(reg.type)) {
    const out = { schaltend: true };
    const off = reg.type === 'R2P' ? reg.ymin : 0;
    const edges = [];
    for (let k = 1; k < n; k++) if (y[k] !== y[k - 1]) edges.push({ k, t: d.t[k], on: y[k] !== off });
    const first = edges.find((e) => !e.on);
    if (first && y[0] !== off) out.tan = first.t;
    // letzter vollständiger Zyklus (Ein und Aus hintereinander), ganz vor oder ganz nach der Störung
    for (let i = edges.length - 1; i >= 2; i--) {
      const [a, b, c] = [edges[i - 2], edges[i - 1], edges[i]];
      if (a.on !== c.on || a.on === b.on || (a.t < zt && c.t > zt)) continue;
      const [first, second] = [b.t - a.t, c.t - b.t];
      out.tein = a.on ? first : second;
      out.taus = a.on ? second : first;
      out.TZ = first + second;
      out.fZ = 1 / out.TZ;
      out.xmax = maxOf(x, a.k, c.k + 1);
      out.xmin = minOf(x, a.k, c.k + 1);
      break;
    }
    return out;
  }
  const w = wv[iz - 1];
  const step = w - xs;
  const scale = Math.abs(step) || 1;
  const out = { step: scale, zustand: settle(x, k0, iz, scale) };
  if (out.zustand === 'ruhig') {
    const end = meanOf(x, Math.floor(iz - (iz - k0) * 0.05), iz);
    out.xend = end;
    out.einf = w - end;
    const way = end - xs;
    if (Math.abs(way) > 1e-9) {
      const peak = way > 0 ? maxOf(x, k0, iz) : minOf(x, k0, iz);
      out.os = Math.max(0, ((peak - end) / way) * 100);
      if (out.os < 0.5) out.os = 0;
      const band = 0.05 * Math.abs(way);
      let first = -1;
      let last = k0 - 1;
      for (let k = k0; k < iz; k++) {
        if (Math.abs(x[k] - end) <= band) { if (first < 0) first = k; } else last = k;
      }
      if (first >= 0) out.tan = d.t[first] - d.t[k0];
      out.taus = d.t[Math.min(last + 1, n - 1)] - d.t[k0];
    }
  }
  if (iz < n) {
    const before = x[iz - 1];
    const hi = maxOf(x, iz, n) - before;
    const lo = minOf(x, iz, n) - before;
    const zs = settle(x, iz, n, scale);
    out.z = { dx: Math.abs(hi) > Math.abs(lo) ? hi : lo, zustand: zs };
    if (zs === 'ruhig') out.z.einf = wv[n - 1] - meanOf(x, Math.floor(n - (n - iz) * 0.05), n);
  }
  return out;
}
/** Regelgröße vor dem Versuch: Anfangswert des letzten Streckenglieds. */
function anfang(st) {
  const l = rkStrecke(st)?.glieder || [];
  return fin(l[l.length - 1]?.x0, 0);
}

/** Ziele der Lehrkraft prüfen: ziele = { os, einf, taus, zeinf } → [{ text, ok }]. */
export function rkZiele(state, werte) {
  const st = rkFull(state);
  const z = st.ziele || {};
  const out = [];
  const add = (k, label, val) => {
    if (typeof z[k] !== 'number' || !Number.isFinite(z[k])) return;
    out.push({ key: k, text: label, ok: !!werte && !werte.schaltend && Number.isFinite(val) && Math.abs(val) <= z[k] + 1e-9 });
  };
  add('os', `Überschwingen höchstens ${rkFmt(z.os)} %`, werte?.os);
  add('einf', `Bleibende Regeldifferenz höchstens ${rkUnit(z.einf, rkDiffUnit(st.xu))}`, snap(werte?.einf, z.einf, werte));
  add('taus', `Ausregelzeit höchstens ${rkUnit(z.taus, st.tu)}`, werte?.taus);
  add('zeinf', `Regeldifferenz nach der Störung höchstens ${rkUnit(z.zeinf, rkDiffUnit(st.xu))}`, snap(werte?.z?.einf, z.zeinf, werte));
  return out;
}
/** Ziel „0“: unter 0,5 % des Sollwertsprungs gilt als null. */
function snap(v, goal, werte) {
  if (!Number.isFinite(v)) return v;
  return goal === 0 && Math.abs(v) < 0.005 * (werte?.step || 1) ? 0 : v;
}

/** Eigene Kennwerte der Schüler (K, Te, Tb) gegen die Strecke: { K: true|false|null, … } (±10 %). Te = Ersatztotzeit Tt + Te. */
export function rkPruefeKennwerte(state, mein) {
  const k = rkStreckenwerte(state);
  if (!k) return {};
  const ok = (v, soll, tol) => (typeof v !== 'number' || !Number.isFinite(v) ? null : Math.abs(v - soll) <= tol + 1e-12);
  const out = { K: ok(mein?.K, k.K, Math.abs(k.K) * 0.1) };
  if (k.Tb) {
    const TtE = k.Tt + k.Te;
    out.Te = ok(mein?.Te, TtE, Math.max(TtE * 0.15, k.Tb * 0.02));
    out.Tb = ok(mein?.Tb, k.Tb, k.Tb * 0.1);
  }
  return out;
}

// ==================== Prüfen der Vorgabe, Vorgabe + Schülerstand ====================

export function rkValidate(p) {
  const errors = [];
  if (p.anlage !== undefined && !Object.prototype.hasOwnProperty.call(RK_ANLAGEN, p.anlage)) errors.push(`preset.anlage: ${Object.keys(RK_ANLAGEN).join(', ')}.`);
  if (p.glieder !== undefined) {
    if (!Array.isArray(p.glieder) || p.glieder.length > 30) errors.push('preset.glieder: Liste mit höchstens 30 Gliedern { id, type, x, y, … }.');
    else {
      const bad = p.glieder.find((b) => !b || !Object.prototype.hasOwnProperty.call(RK_TYPES, b.type));
      if (bad !== undefined) errors.push(`preset.glieder: unbekannter Typ „${bad?.type}“ (${Object.keys(RK_TYPES).join(', ')}).`);
      else {
        if (p.glieder.some((b) => typeof b.id !== 'string' || !b.id) || new Set(p.glieder.map((b) => b.id)).size !== p.glieder.length) errors.push('preset.glieder: jedes Glied braucht eine eigene id (Text).');
        for (const b of p.glieder) {
          const k = ['x', 'y', ...RK_TYPES[b.type].params].find((q) => b[q] !== undefined && b[q] !== null && !Number.isFinite(b[q]));
          if (k) { errors.push(`preset.glieder (${b.id}): ${k} ist eine Zahl.`); break; }
        }
      }
      const ids = new Set(p.glieder.map((b) => b?.id));
      if (p.leitungen !== undefined && (!Array.isArray(p.leitungen) || p.leitungen.length > 60 || p.leitungen.some((w) => !w || !ids.has(w.from) || !ids.has(w.to)))) errors.push('preset.leitungen: [{ from, to, pin }] zwischen vorhandenen Gliedern (pin nur am Summierglied: 0 links, 1 unten, 2 oben).');
    }
  }
  if (p.tEnd !== undefined && !(Number.isFinite(p.tEnd) && p.tEnd > 0)) errors.push('preset.tEnd: Zahl größer als 0.');
  if (p.pins !== undefined && (!Array.isArray(p.pins) || p.pins.length > 3)) errors.push('preset.pins: höchstens 3 Vergleichskurven.');
  if (p.ziele !== undefined && (!p.ziele || typeof p.ziele !== 'object' || Array.isArray(p.ziele))) errors.push('preset.ziele: { os, einf, taus, zeinf } (Höchstwerte).');
  return errors;
}

/**
 * Vorgabe und Schülerstand: Ziele und Freigaben bestimmt immer die Vorgabe. Glieder mit 🔒 (oder verdeckt) gelten wie
 * vorgegeben. Mit `fest` bleibt die ganze Schaltung; Schüler ändern nur Werte der Glieder ohne 🔒.
 */
export function rkMerge(base, out) {
  const take = (k) => { if (base[k] === undefined) delete out[k]; else out[k] = copy(base[k]); };
  for (const k of ['fest', 'ziele', 'ohneChr', 'erstStart']) take(k);
  if (!Array.isArray(base.glieder)) return out;
  const mine = Array.isArray(out.glieder) ? out.glieder.filter((g) => g && typeof g.id === 'string') : [];
  const isFix = (g) => g.locked || g.verdeckt;
  const known = new Map(base.glieder.map((g) => [g.id, g]));
  if (base.fest) {
    const own = new Map(mine.map((g) => [g.id, g]));
    out.glieder = base.glieder.map((g) => {
      const m = own.get(g.id);
      if (isFix(g) || !m || rkKind(m) !== rkKind(g)) return copy(g);
      return { ...copy(m), x: g.x, y: g.y, dreh: g.dreh, sig: g.sig, name: g.name };
    });
    for (const k of ['leitungen', 'anlage', 'xu', 'yu', 'tu']) take(k);
    return out;
  }
  // 🔒 aus einer früheren Vorgabe gilt nicht mehr; feste Glieder behalten nur die Lage des Schülers.
  out.glieder = mine.map((g) => {
    const b = known.get(g.id);
    if (b && isFix(b)) return { ...copy(b), x: g.x, y: g.y };
    const { locked: _l, verdeckt: _v, ...rest } = g;
    return rest;
  });
  for (const g of base.glieder) if (isFix(g) && !out.glieder.some((q) => q.id === g.id)) out.glieder.push(copy(g));
  // Jeden Signalnamen gibt es einmal – der des festen Glieds gilt
  const fixSig = new Set(base.glieder.filter((g) => isFix(g) && g.sig).map((g) => g.sig));
  for (const g of out.glieder) if (fixSig.has(g.sig) && !isFix(known.get(g.id) || {})) delete g.sig;
  // Leitungen zwischen festen Gliedern gehören zur Vorgabe; an einem festen Glied führt sonst nichts auf denselben Eingang.
  const fixId = (id) => isFix(known.get(id) || {});
  const fixed = (base.leitungen || []).filter((w) => fixId(w.from) && fixId(w.to));
  out.leitungen = [...copy(fixed), ...(Array.isArray(out.leitungen) ? out.leitungen : []).filter((w) => w && !fixed.some((f) => f.to === w.to && (f.pin ?? 0) === (w.pin ?? 0)))];
  return out;
}

// ==================== Zeichnen ====================

const FONT = 'font-family="Liberation Sans, Arial, sans-serif"';
const r3 = (v) => Math.round(v * 1000) / 1000;
const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const C = { x: '#d62728', y: '#1f77b4', w: '#2a7a2a', z: '#9467bd', e: '#b8620a', ink: '#223', grid: '#dbe6ef' };
export const RK_PIN_COLORS = ['#7f7f7f', '#e08a1e', '#17a2b8'];

/** Deutsche Zahl mit höchstens `n` gültigen Stellen. */
export function rkFmt(v, n = 3) {
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '–';
  if (Math.abs(v) < 1e-9) return '0';
  const a = Math.abs(v);
  const s = a >= 10 ** n ? String(Math.round(v)) : a < 1e-4 ? v.toExponential(1) : String(Number(v.toPrecision(n)));
  return s.replace('.', ',').replace(/^-/, '−');
}
/** Einheit einer Differenz: °C → K. */
export const rkDiffUnit = (u) => (u === '°C' ? 'K' : u);
export const rkUnit = (v, u, n = 3) => `${rkFmt(v, n)}${u ? ` ${u}` : ''}`;

function svgOpen(w, h) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${r3(w)}cm" height="${r3(h)}cm" viewBox="0 0 ${r3(w)} ${r3(h)}"><rect x="0" y="0" width="${r3(w)}" height="${r3(h)}" fill="#ffffff"/>`;
}
const text = (x, y, s, { size = 0.34, fill = C.ink, anchor = 'start', bold = false } = {}) => `<text x="${r3(x)}" y="${r3(y)}" font-size="${size}" ${FONT} fill="${fill}" text-anchor="${anchor}"${bold ? ' font-weight="bold"' : ''}>${esc(s)}</text>`;
const line = (x1, y1, x2, y2, c = C.ink, w = 0.03, extra = '') => `<line x1="${r3(x1)}" y1="${r3(y1)}" x2="${r3(x2)}" y2="${r3(y2)}" stroke="${c}" stroke-width="${w}"${extra}/>`;
const rect = (x, y, w, h, fill = '#fff', stroke = C.ink, sw = 0.03, extra = '') => `<rect x="${r3(x)}" y="${r3(y)}" width="${r3(Math.max(0, w))}" height="${r3(Math.max(0, h))}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${extra}/>`;
const circle = (x, y, r, fill = '#fff', stroke = C.ink, sw = 0.03, extra = '') => `<circle cx="${r3(x)}" cy="${r3(y)}" r="${r3(r)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${extra}/>`;
const poly = (pts, c = C.ink, w = 0.03, extra = '') => `<polyline points="${pts.map(([x, y]) => `${r3(x)},${r3(y)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round"${extra}/>`;
const area = (pts, fill, c = 'none', w = 0.02) => `<polygon points="${pts.map(([x, y]) => `${r3(x)},${r3(y)}`).join(' ')}" fill="${fill}" stroke="${c}" stroke-width="${w}"/>`;
function arrow(x1, y1, x2, y2, c = C.ink, w = 0.035) {
  const L = Math.hypot(x2 - x1, y2 - y1);
  if (L < 1e-6) return '';
  const ux = (x2 - x1) / L;
  const uy = (y2 - y1) / L;
  const hl = Math.min(0.22, L * 0.7);
  const bx = x2 - ux * hl;
  const by = y2 - uy * hl;
  return line(x1, y1, bx, by, c, w) + area([[x2, y2], [bx - uy * 0.09, by + ux * 0.09], [bx + uy * 0.09, by - ux * 0.09]], c);
}

/** Kurve im Symbol: Punkte 0…1 (x nach rechts, y nach oben). */
function symbolPts(kind, b = {}) {
  const f = (fn) => Array.from({ length: 25 }, (_v, i) => [i / 24, fn(i / 24)]);
  switch (kind) {
    case 'P': return [[0, 0], [0, 0.7], [1, 0.7]];
    case 'PT1': return f((t) => 0.85 * (1 - Math.exp(-4 * t)));
    case 'PT2': return fin(b.D, 1) < 1
      ? f((t) => { const D = Math.max(0.12, fin(b.D, 0.5)); const w = Math.sqrt(1 - D * D); const q = 13 * t; return 0.58 * (1 - Math.exp(-D * q) * (Math.cos(w * q) + (D / w) * Math.sin(w * q))); })
      : f((t) => 0.85 * (1 - Math.exp(-7 * t) * (1 + 7 * t)));
    case 'PTn': return f((t) => { const q = 9 * t; return 0.85 * (1 - Math.exp(-q) * (1 + q + (q * q) / 2)); });
    case 'I': return [[0, 0], [1, 0.9]];
    case 'Tt': return [[0, 0], [0.4, 0], [0.4, 0.7], [1, 0.7]];
    case 'PI': return [[0, 0], [0, 0.4], [1, 0.9]];
    case 'PD': return [[0, 0], [0, 1], [0.1, 0.45], [1, 0.45]];
    case 'PID': return [[0, 0], [0, 1], [0.1, 0.38], [1, 0.85]];
    default: return [];
  }
}
/** Symbol im Blockschaltbild: halbe Breite/Höhe je Art (cm). */
export function rkShape(g) {
  return rkKind(g) === 'summe' ? { w: 0.28, h: 0.28 } : { w: 1, h: 0.68 };
}
/** Anschlüsse: { out: [x, y, dx], ins: [[x, y, dx, dy]] } – Richtung, aus der die Leitung kommt. */
export function rkPins(g) {
  const { w, h } = rkShape(g);
  const d = g.dreh ? -1 : 1;
  const ins = rkKind(g) === 'quelle' ? [] : rkKind(g) === 'summe' ? [[g.x - d * w, g.y, -d, 0], [g.x, g.y + h, 0, 1], [g.x, g.y - h, 0, -1]] : [[g.x - d * w, g.y, -d, 0]];
  return { out: [g.x + d * w, g.y, d], ins };
}
/** Leitungsverlauf (rechtwinklig) vom Ausgang zum Eingang `pin`. */
export function rkPath(st, a, b, pin) {
  const [x1, y1, dx] = rkPins(a).out;
  const [x2, y2, ix, iy] = rkPins(b).ins[pin];
  const under = (sgn) => {
    // Höhe einer Umleitung: unter (bzw. über) allem, was dazwischen liegt
    const lo = Math.min(x1, x2) - 0.6;
    const hi = Math.max(x1, x2) + 0.6;
    let y = sgn > 0 ? Math.max(y1, y2) : Math.min(y1, y2);
    for (const g of st.glieder) {
      const s = rkShape(g);
      if (g.x + s.w < lo || g.x - s.w > hi) continue;
      // nur die Reihe von Anfang und Ende – weiter entfernte Glieder stören die Leitung nicht
      if (Math.abs(g.y - y1) > 1.2 && Math.abs(g.y - y2) > 1.2) continue;
      y = sgn > 0 ? Math.max(y, g.y + s.h) : Math.min(y, g.y - s.h);
    }
    return y + sgn * 0.95;
  };
  const xa = x1 + dx * 0.4;
  if (iy) {
    const ahead = (x2 - x1) * dx > 0.2;
    if (ahead && (y1 - y2) * iy > 0.2) return [[x1, y1], [x2, y1], [x2, y2]];
    const ym = under(iy);
    return [[x1, y1], [xa, y1], [xa, ym], [x2, ym], [x2, y2]];
  }
  const xb = x2 + ix * 0.4;
  if (dx !== ix) { // beide in dieselbe Laufrichtung
    if ((x2 - x1) * dx > 0.15) {
      if (Math.abs(y1 - y2) < 0.01) return [[x1, y1], [x2, y2]];
      const xm = (x1 + x2) / 2;
      return [[x1, y1], [xm, y1], [xm, y2], [x2, y2]];
    }
    const ym = under(1);
    return [[x1, y1], [xa, y1], [xa, ym], [xb, ym], [xb, y2], [x2, y2]];
  }
  const xv = dx > 0 ? Math.max(xa, xb) : Math.min(xa, xb);
  return [[x1, y1], [xv, y1], [xv, y2], [x2, y2]];
}

const SIG_COLOR = { x: C.x, y: C.y, w: C.w, z: C.z, e: C.e };
const FREE_COLORS = ['#8c564b', '#0f8f8f', '#e377c2', '#a08a00', '#6b8e23', '#555555'];
/** Farbe und Name des Ausgangssignals; `null`, wenn es keinen Namen hat. */
export function rkSigInfo(st, g) {
  const i = st.glieder.filter((q) => !SIG_COLOR[q.sig]).indexOf(g);
  return { name: g.sig || `nach ${g.name || RK_TYPES[g.type].label}`, color: SIG_COLOR[g.sig] || FREE_COLORS[Math.max(0, i) % FREE_COLORS.length] };
}
const plainName = (k) => RK_PARAM[k][0].replace('_', '');
const TIMES = ['T', 'TI', 'Ti', 'Td', 't0'];
/** Beiwerte über dem Symbol. */
function topOf(st, g) {
  const u = (k) => (TIMES.includes(k) && st.tu ? ` ${st.tu}` : '');
  if (g.type === 'soll') return rkUnit(g.wert, st.xu);
  if (g.type === 'sprung') return `${rkFmt(g.hoehe)}${g.t0 ? ` ab ${rkFmt(g.t0)}${u('t0')}` : ''}`;
  if (g.type === 'rampe') return `${rkFmt(g.steig)}${st.tu ? ` je ${st.tu}` : ''}`;
  return RK_TYPES[g.type].params.filter((k) => !['ymin', 'ymax', 'lo', 'hi', 'x0'].includes(k)).map((k) => `${g.type === 'Tt' ? 'Tt' : plainName(k)}=${rkFmt(g[k])}${u(k)}`).join(' ');
}

function drawGlied(st, g, { sel, v }) {
  const { w, h } = rkShape(g);
  const x = g.x - w;
  const y = g.y - h;
  const kind = rkKind(g);
  const color = kind === 'regler' ? '#1b4f8a' : kind === 'quelle' ? '#2a7a2a' : C.ink;
  const frame = sel ? '#c98a00' : color;
  const fill = sel ? '#fff3cd' : '#fff';
  let s = `<g data-rk="${esc(g.id)}" style="cursor:pointer">`;
  if (kind === 'summe') {
    s += circle(g.x, g.y, w, fill, frame, sel ? 0.06 : 0.04);
    const used = (p) => st.leitungen.some((l) => l.to === g.id && l.pin === p);
    const d = g.dreh ? -1 : 1;
    const at = [[g.x - d * 0.52, g.y + 0.42], [g.x + 0.24, g.y + 0.62], [g.x + 0.24, g.y - 0.38]];
    at.forEach(([tx, ty], p) => { if (g.vz[p] && (st._edit || used(p) || p === 0)) s += text(tx, ty, g.vz[p] === '-' ? '−' : '+', { size: 0.36, bold: true, anchor: p ? 'start' : 'middle' }); });
    return `${s}</g>`;
  }
  s += rect(x, y, 2 * w, 2 * h, fill, frame, sel ? 0.06 : 0.04);
  const gx = x + 0.3;
  const gy = y + 2 * h - 0.25;
  const gw = 2 * w - 0.55;
  const gh = 2 * h - 0.45;
  const t = art(g);
  if (g.verdeckt) s += text(g.x, g.y + 0.28, '?', { size: 0.8, anchor: 'middle', bold: true });
  else if (t === '2P') {
    s += poly([[gx, gy], [gx + gw * 0.66, gy], [gx + gw * 0.66, gy - gh * 0.85]], color, 0.045) + poly([[gx + gw * 0.34, gy], [gx + gw * 0.34, gy - gh * 0.85], [gx + gw, gy - gh * 0.85]], color, 0.045);
  } else if (t === '3P') {
    const m = gy - gh / 2;
    s += line(gx, m, gx + gw, m, '#9ab', 0.018);
    s += poly([[gx, gy], [gx + gw * 0.3, gy], [gx + gw * 0.3, m], [gx + gw * 0.7, m], [gx + gw * 0.7, gy - gh], [gx + gw, gy - gh]], color, 0.045);
  } else if (g.type === 'soll') {
    s += line(g.x - 0.55, g.y, g.x + 0.55, g.y, color, 0.05) + rect(g.x - 0.4, g.y - 0.16, 0.8, 0.32, '#fff', color, 0.04) + arrow(g.x - 0.5, g.y + 0.5, g.x + 0.5, g.y - 0.5, color, 0.035);
  } else {
    s += line(gx, gy, gx + gw, gy, '#9ab', 0.018) + line(gx, gy, gx, gy - gh, '#9ab', 0.018);
    const pts = g.type === 'sprung' ? [[0, 0], [0.3, 0], [0.3, 0.75], [1, 0.75]] : g.type === 'rampe' ? [[0, 0], [0.25, 0], [1, 0.9]] : symbolPts(t, g);
    s += poly(pts.map(([p, q]) => [gx + p * gw, gy - q * gh]), color, 0.05);
  }
  if (!g.verdeckt) s += text(g.x, y - 0.14, topOf(st, g), { size: 0.27, anchor: 'middle', fill: '#445' });
  s += text(g.x, y + 2 * h + 0.32, g.name || (g.verdeckt ? 'unbekannt' : RK_TYPES[g.type].kind === 'strecke' ? (g.type === 'Tt' ? 'Totzeit' : g.type) : RK_TYPES[g.type].name), { size: 0.28, anchor: 'middle', fill: color });
  if (g.locked && st._edit) s += text(x + 2 * w - 0.06, y + 0.28, '🔒', { size: 0.24, anchor: 'end' });
  void v;
  return `${s}</g>`;
}

/**
 * Wirkungsplan. opts: { sel: Glied-id | 'l<Index>' (Leitung), now: { id: Wert } (laufende Werte), pending: [[x,y],[x,y]],
 * edit (Anschlüsse hervorheben), minW, minH }.
 */
export function rkPlanSvg(state, { sel = null, now = null, pending = null, edit = false, minW = 0, minH = 0 } = {}) {
  const st = rkFull(state);
  st._edit = edit;
  const by = new Map(st.glieder.map((g) => [g.id, g]));
  let W = Math.max(minW, 8);
  let H = Math.max(minH, 3);
  for (const g of st.glieder) { const q = rkShape(g); W = Math.max(W, g.x + q.w + 1.6); H = Math.max(H, g.y + q.h + 0.6); }
  let s = '';
  const outs = new Map();
  st.leitungen.forEach((l, i) => {
    const p = rkPath(st, by.get(l.from), by.get(l.to), l.pin);
    for (const [px, py] of p) { W = Math.max(W, px + 0.3); H = Math.max(H, py + 0.3); }
    const c = sel === `l${i}` ? '#c98a00' : C.ink;
    s += poly(p.slice(0, -1), c, sel === `l${i}` ? 0.07 : 0.035) + arrow(...p[p.length - 2], ...p[p.length - 1], c, sel === `l${i}` ? 0.07 : 0.035);
    outs.set(l.from, [...(outs.get(l.from) || []), p]);
  });
  // Verzweigung: Punkt, wo sich zwei Leitungen eines Ausgangs trennen
  for (const list of outs.values()) if (list.length > 1) { const p = list[0][1]; const q = list[1][1]; const x = Math.abs(p[0] - list[0][0][0]) < Math.abs(q[0] - list[1][0][0]) ? p[0] : q[0]; s += circle(x, list[0][0][1], 0.07, C.ink); }
  for (const g of st.glieder) {
    const [x, y, dx] = rkPins(g).out;
    if (!outs.has(g.id) && (g.sig || edit)) s += arrow(x, y, x + dx * 0.95, y);
    else if (g.sig === 'x') s += arrow(x, y, x + dx * 1.15, y); // Regelgröße: Pfeil nach außen neben der Rückführung
    if (g.sig) {
      const info = rkSigInfo(st, g);
      s += text(x + dx * 0.5, y - 0.15, info.name, { size: 0.4, fill: info.color, anchor: 'middle', bold: true });
      if (now && Number.isFinite(now[g.id])) s += text(x + dx * (g.sig === 'x' ? 0.95 : 0.55), y + 0.36, rkFmt(now[g.id]), { size: 0.26, fill: info.color, anchor: 'middle' });
    }
    s += drawGlied(st, g, { sel: sel === g.id, v: now?.[g.id] });
    if (edit) {
      s += circle(x, y, 0.1, '#fff', '#1b7a3a', 0.035);
      rkPins(g).ins.forEach(([px, py], pin) => { if ((rkKind(g) !== 'summe' || g.vz[pin]) && !st.leitungen.some((l) => l.to === g.id && l.pin === pin)) s += pending ? circle(px, py, 0.17, '#ffd9d3', '#c0392b', 0.05) : circle(px, py, 0.1, '#fff', '#c0392b', 0.035); });
    }
  }
  if (pending) s += line(...pending[0], ...pending[1], '#c90', 0.05, ' stroke-dasharray="0.12,0.08"');
  if (!st.glieder.length) s += text(W / 2, H / 2, edit ? 'Symbole oben antippen und verbinden' : '', { size: 0.4, anchor: 'middle', fill: '#889' });
  return `${svgOpen(W, H)}${s}</svg>`;
}

// ---------- Anlage ----------

const mix = (a, b, t) => {
  const q = Math.max(0, Math.min(1, t));
  const p = (c, i) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * q).toString(16).padStart(2, '0')).join('')}`;
};
/** Anzeige „x 118 °C“ als kleines Messgerät. */
const meter = (x, y, name, value, color) => rect(x, y, 2.5, 0.62, '#f6fafd', color, 0.03, ' rx="0.08"') + text(x + 0.14, y + 0.44, name, { size: 0.36, fill: color, bold: true }) + text(x + 2.38, y + 0.43, value, { size: 0.32, anchor: 'end' });

/** Anlage als Bild (Signale x, y, z, w der Schaltung). now: { x, y, z, w, ang } – ang: Drehwinkel des Motors (0 … 1). */
export function rkAnlageSvg(state, now = {}) {
  const st = rkFull(state);
  const a = RK_ANLAGEN[st.anlage];
  const W = 8;
  const H = 6;
  const reg = st.glieder.find((g) => rkKind(g) === 'regler');
  const yg = rkSig(st, 'y');
  const x = fin(now.x, anfang(st));
  const y = fin(now.y, 0);
  const z = fin(now.z, 0);
  const w = fin(now.w, null);
  const set = a.set.regler;
  const yMax = (reg && !rkInLoop(st, reg.id) ? 0 : reg ? Math.max(Math.abs(reg.ymax), Math.abs(reg.ymin)) : yg?.type === 'soll' ? Math.abs(yg.bis) : 0) || Math.max(Math.abs(set.ymax), Math.abs(set.ymin)) || 1;
  const yn = Math.max(-1, Math.min(1, y / yMax));
  const frac = (v) => Math.max(0, Math.min(1, (v - a.xr[0]) / (a.xr[1] - a.xr[0])));
  const xn = frac(x);
  let s = svgOpen(W, H);
  const thermo = (tx, ty, th) => {
    const lv = (v) => ty + th - frac(v) * th;
    return rect(tx, ty - 0.1, 0.3, th + 0.1, '#fff', C.ink, 0.03, ' rx="0.15"') + rect(tx + 0.07, lv(x), 0.16, ty + th - lv(x) + 0.1, C.x, 'none', 0) + circle(tx + 0.15, ty + th + 0.2, 0.25, C.x)
      + (w === null ? '' : line(tx - 0.12, lv(w), tx + 0.42, lv(w), C.w, 0.05) + text(tx + 0.5, lv(w) + 0.11, 'w', { size: 0.32, fill: C.w, bold: true }));
  };
  if (st.anlage === 'ofen') {
    s += rect(0.6, 0.7, 4.4, 3.6, '#b9c0c7', C.ink, 0.04, ' rx="0.15"') + rect(0.95, 1.05, 3.7, 2.9, mix('#f4f4f2', '#ffb45c', xn), C.ink, 0.03);
    s += rect(1.9, 2.5, 1.8, 0.5, '#8a5a35') + line(1.2, 3, 4.4, 3, '#667', 0.04);
    const col = mix('#7a7f85', '#ff2a00', yn);
    s += poly(Array.from({ length: 13 }, (_v, i) => [1.25 + i * 0.26, i % 2 ? 3.3 : 3.7]), col, 0.09);
    if (z) s += area([[0.95, 1.05], [0.15, 1.45], [0.15, 4.35], [0.95, 3.95]], '#dfe6ec', C.ink, 0.04) + text(0.12, 4.75, a.z, { size: 0.3, fill: C.z });
    s += thermo(5.5, 0.9, 2.9);
  } else if (st.anlage === 'motor') {
    s += rect(0.7, 1.5, 2.7, 1.9, '#7d93a8', C.ink, 0.04, ' rx="0.2"');
    for (let i = 0; i < 5; i++) s += line(1.05 + i * 0.35, 1.65, 1.05 + i * 0.35, 3.25, '#5c7084', 0.06);
    s += text(2.05, 3.8, 'M', { size: 0.4, anchor: 'middle', bold: true }) + rect(1, 3.4, 0.4, 0.3, '#5c7084') + rect(2.7, 3.4, 0.4, 0.3, '#5c7084');
    s += rect(3.4, 2.3, 0.9, 0.3, '#c9d2da');
    const ang = fin(now.ang, 0.08) * 2 * Math.PI;
    s += circle(5.2, 2.45, 1.1, '#dce4ea', C.ink, 0.04);
    for (let i = 0; i < 3; i++) { const q = ang + (i * 2 * Math.PI) / 3; s += line(5.2, 2.45, 5.2 + 1 * Math.cos(q), 2.45 + 1 * Math.sin(q), i ? '#556' : C.x, 0.1); }
    s += circle(5.2, 2.45, 0.16, '#556');
    if (z) s += rect(4.5, 3.55, 1.4, 0.35, '#9467bd', C.ink, 0.03, ' rx="0.08"') + text(6.02, 3.83, a.z, { size: 0.3, fill: C.z });
    s += rect(6.7, 1.1, 0.25, 2.9, '#fff') + rect(6.7, 4 - 2.9 * xn, 0.25, 2.9 * xn, C.x, 'none', 0) + (w === null ? '' : line(6.6, 4 - 2.9 * frac(w), 7.1, 4 - 2.9 * frac(w), C.w, 0.05) + text(7.16, 4.1 - 2.9 * frac(w), 'w', { size: 0.32, fill: C.w, bold: true }));
  } else if (st.anlage === 'tank') {
    const top = 1.3;
    const th = 2.9;
    const lv = top + th * (1 - xn);
    s += rect(1.7, lv, 3.4, top + th - lv, '#8ec5ea', 'none', 0);
    if (y > 0.001) s += rect(2.35 - 0.1 * yn, 0.75, 0.04 + 0.2 * yn, Math.max(0, lv - 0.75), '#5aa7dc', 'none', 0);
    s += poly([[1.7, top - 0.2], [1.7, top + th], [5.1, top + th], [5.1, top - 0.2]], C.ink, 0.06);
    s += rect(0.2, 0.45, 2.3, 0.3, '#c9d2da') + area([[1, 0.3], [1, 0.9], [1.6, 0.3], [1.6, 0.9]], mix('#ffffff', C.y, yn), C.ink, 0.03);
    s += rect(5.1, 3.75, 1.5, 0.25, '#c9d2da') + area([[5.6, 3.6], [5.6, 4.15], [6.1, 3.6], [6.1, 4.15]], z ? C.z : '#fff', C.ink, 0.03);
    if (z) s += rect(6.5, 3.95, 0.12, 0.7, '#5aa7dc', 'none', 0);
    s += text(5.3, 3.4, z ? a.z : 'Ablauf zu', { size: 0.3, fill: z ? C.z : '#667' });
    if (w !== null) s += line(1.5, top + th * (1 - frac(w)), 5.3, top + th * (1 - frac(w)), C.w, 0.04, ' stroke-dasharray="0.15,0.1"') + text(5.38, top + th * (1 - frac(w)) + 0.11, 'w', { size: 0.34, fill: C.w, bold: true });
    if (x > a.xr[1]) s += text(3.4, top - 0.35, 'läuft über!', { size: 0.34, fill: C.x, anchor: 'middle', bold: true });
  } else if (st.anlage === 'licht') {
    s += rect(0.4, 0.5, 5.6, 3.9, mix('#39404a', '#fff8d8', xn), C.ink, 0.04);
    if (yn > 0.01) s += `<polygon points="3,1.5 1.2,3.9 5,3.9" fill="#ffe36a" opacity="${r3(0.15 + 0.6 * yn)}"/>`;
    s += line(3.05, 0.5, 3.05, 1, C.ink, 0.04) + area([[2.6, 1.3], [2.85, 0.95], [3.25, 0.95], [3.5, 1.3]], '#556', C.ink) + circle(3.05, 1.4, 0.22, mix('#ddd8c0', '#ffe000', yn));
    s += rect(2.2, 3.9, 1.7, 0.14, '#8a5a35') + circle(4.3, 3.82, 0.16, C.x) + text(4.55, 3.75, 'Sensor', { size: 0.26, fill: mix('#ffffff', '#222233', xn) });
    s += rect(0.4, 1.1, 0.16, 1.6, z ? '#ffe36a' : '#22303c');
    if (z) s += area([[0.56, 1.1], [0.56, 2.7], [2.4, 3.9], [1.6, 3.9]], '#fff2a8') + text(0.5, 4.8, a.z, { size: 0.3, fill: C.z });
  } else if (st.anlage === 'kuehlschrank') {
    s += rect(1, 0.4, 2.9, 4.3, '#e4eaf0', C.ink, 0.04, ' rx="0.15"') + rect(1.25, 0.65, 2.4, 3, mix('#bfe3ff', '#ffe6cc', xn), C.ink, 0.03);
    s += line(1.25, 1.65, 3.65, 1.65, '#8aa', 0.04) + line(1.25, 2.65, 3.65, 2.65, '#8aa', 0.04) + rect(1.6, 1.05, 0.35, 0.6, '#fff') + circle(2.8, 1.45, 0.2, '#e8a33a') + rect(2.1, 2.25, 0.9, 0.4, '#a34');
    s += circle(2.45, 4.17, 0.34, y ? '#3aa0e8' : '#aab3bb') + text(2.95, 4.28, y ? 'läuft' : 'aus', { size: 0.28 });
    if (z) s += area([[3.9, 0.4], [4.8, 0.8], [4.8, 5.1], [3.9, 4.7]], '#dfe6ec', C.ink, 0.04) + text(4.1, 0.35, a.z, { size: 0.3, fill: C.z });
    s += thermo(5.6, 0.9, 2.9);
  } else if (st.anlage === 'klima') {
    s += area([[0.4, 1.5], [2.8, 0.3], [5.2, 1.5]], '#a8584a', C.ink, 0.04) + rect(0.6, 1.5, 4.4, 2.9, mix('#cfe6ff', '#ffd9b8', xn), C.ink, 0.04);
    s += rect(1.2, 1.8, 1.6, 0.5, '#fff') + text(2, 2.17, yn > 0 ? 'Heizen' : yn < 0 ? 'Kühlen' : 'Aus', { size: 0.3, anchor: 'middle', fill: yn > 0 ? C.x : yn < 0 ? C.y : '#667', bold: true });
    if (yn) for (let i = 0; i < 4; i++) s += arrow(1.35 + i * 0.42, 2.4, 1.2 + i * 0.5, 3.1, yn > 0 ? '#e2603a' : '#3aa0e8', 0.05);
    s += rect(3.5, 2.2, 1, 1, z ? '#fff2a8' : '#dff0fb') + line(4, 2.2, 4, 3.2) + line(3.5, 2.7, 4.5, 2.7);
    if (z) s += circle(6.6, 0.6, 0.32, '#ffd400', '#c98a00') + text(5.3, 0.72, a.z, { size: 0.3, fill: C.z });
    s += thermo(5.8, 1.3, 2.6);
  } else {
    s += rect(1.2, 1.4, 5.6, 2, '#f3f6f9', C.ink, 0.04, ' rx="0.15"') + text(4, 2.55, 'Regelstrecke', { size: 0.5, anchor: 'middle', fill: '#667' });
  }
  const yTxt = rkUnit(y, st.yu);
  s += meter(1.2, 5.1, 'y', yTxt, C.y) + meter(4.3, 5.1, 'x', rkUnit(x, st.xu), C.x);
  s += text(2.45, 5.94, a.y, { size: 0.22, anchor: 'middle', fill: '#556' }) + text(5.55, 5.94, a.x, { size: 0.22, anchor: 'middle', fill: '#556' });
  return `${s}</svg>`;
}

// ---------- Diagramm ----------

function nice(range, n) {
  const raw = Math.abs(range) / n || 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}
const ticks = (lo, hi, st) => { const o = []; for (let i = Math.ceil(lo / st - 1e-9); i * st <= hi + st * 1e-6; i++) o.push(Math.abs(i * st) < st * 1e-9 ? 0 : i * st); return o; };
function range(vals, n) {
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = 0; hi = 1; }
  if (hi - lo < 1e-9) { lo -= lo ? Math.abs(lo) * 0.5 : 0; hi += hi ? Math.abs(hi) * 0.5 : 1; }
  const st = nice((hi - lo) * 1.1, n);
  const pad = (hi - lo) * 0.03;
  return { lo: Math.floor((lo - (lo === 0 ? 0 : pad)) / st + 1e-9) * st, hi: Math.ceil((hi + pad) / st - 1e-9) * st, st };
}
/** Kurve ausdünnen – Sprünge und Nadeln bleiben; Werte außerhalb enden am Rand. */
function curve(t, v, tx, vy, span, lo, hi, n = v.length) {
  const pts = [];
  let last = null;
  const clip = (q) => Math.max(lo, Math.min(hi, q));
  for (let k = 0; k < n; k++) {
    const q = clip(v[k]);
    const jump = last !== null && Math.abs(q - last) > 0.01 * span;
    if (k % 12 && !jump && k !== n - 1) continue;
    if (jump && k % 12 && pts.length) pts.push([tx(t[k - 1]), vy(clip(v[k - 1]))]);
    pts.push([tx(t[k]), vy(q)]);
    last = q;
  }
  return pts;
}

/** Steht das Ausgangssignal im Diagramm? Ohne Wahl der Lehrkraft (👁): x, w, y und eine angeschlossene Störgröße z. */
export const rkZeigt = (st, g) => g.zeig ?? (['x', 'w', 'y'].includes(g.sig) || (g.sig === 'z' && st.leitungen.some((l) => l.from === g.id)));

/**
 * Zeitdiagramm: oben x, w und gezeigte Signale, darunter y (Ausgänge der Regler bzw. Signal y); ohne x nur ein Feld.
 * Ganz unten in einem eigenen Feld die Störgröße z.
 * opts: { data, live, cursor, leer, W }. `live` = laufender Verlauf (dann nur dieser).
 * Liefert { svg, geom: { tOf(px), tx(t), ay(v), top, bottom, xEnd, t0 } }.
 */
export function rkDiagram(state, { data = null, live = null, cursor = null, leer = false, W = 17 } = {}) {
  const st = rkFull(state);
  const d = data || rkSim(st);
  const src = live || d;
  const L = 1.75;
  const R = 0.45;
  const pw = W - L - R;
  const top = 0.95;
  const aufbau = rkAufbau(st);
  const isY = (g) => rkKind(g) === 'regler' || g.sig === 'y';
  const all = st.glieder.filter((g) => rkZeigt(st, g) && d.o[g.id]);
  const zs = all.length > 1 ? all.filter((g) => g.sig === 'z' && !isY(g)) : []; // eigenes Feld, sonst geht z neben x unter
  const shown = all.filter((g) => !zs.includes(g));
  const up = shown.filter((g) => !isY(g));
  const low = shown.filter(isY);
  const solo = !up.length || !low.length; // nur ein Feld
  const A0 = solo ? (up.length ? up : low) : up;
  const pins = leer ? [] : (Array.isArray(st.pins) ? st.pins : []).slice(0, 3).map((p, i) => {
    const q = rkFull({ ...st, glieder: p.glieder, leitungen: p.leitungen, pins: [] });
    const pd = rkSim(q);
    return { label: p.label, color: RK_PIN_COLORS[i], t: pd.t, x: pd.o[rkSig(q, 'x')?.id], y: pd.o[q.glieder.find(isY)?.id] };
  });
  const ext = (a) => (a?.length ? [minOf(a, 0, a.length), maxOf(a, 0, a.length)] : []);
  const kw = aufbau === 'strecke' ? rkStreckenwerte(st) : null;
  const stepG = aufbau === 'strecke' ? rkStrecke(st).start : null;
  const xs = anfang(st);
  const t0 = stepG ? fin(stepG.t0, 0) : 0;
  const xEnd = kw && !kw.ints ? xs + kw.K * stepG.hoehe : null;
  const reg = st.glieder.find((g) => rkKind(g) === 'regler');
  const wg = rkSig(st, 'w');
  const bands = !leer && aufbau === 'kreis' && wg?.type !== 'rampe' && rkSwitching(reg.type) && up.includes(wg)
    ? (reg.type === 'R2P' ? [['xo', reg.xsd / 2], ['xu', -reg.xsd / 2]] : [['', reg.xein], ['', reg.xaus], ['', -reg.xaus], ['', -reg.xein]]) : [];
  const wNow = wg ? (wg.type === 'soll' ? wg.wert : wg.hoehe ?? 0) : 0;
  // Spitzen des D-Anteils dürfen aus dem Feld laufen: der Bereich richtet sich nach dem übrigen Verlauf.
  const extY = (g, a) => (['RPD', 'RPID'].includes(g.type) && aufbau === 'regler' && a.length > 100 ? ext(a.slice(Math.floor(a.length * 0.12))).map((v) => v * 1.15) : ext(a));
  const valsOf = (list, withPins) => [
    ...list.flatMap((g) => [...extY(g, d.o[g.id]), ...(live ? ext(live.o[g.id]) : [])]),
    ...(withPins ? pins.flatMap((p) => ext(p[withPins])) : []),
  ];
  const vA = valsOf(A0, A0 === low || !up.length ? 'y' : 'x');
  if (up.length) { if (rkSig(st, 'x')) vA.push(xs); if (xEnd !== null) vA.push(xEnd); for (const [, dv] of bands) vA.push(wNow + dv); } else vA.push(0);
  const A = range(vA.length ? vA : [0, 1], 6);
  const H1 = 5.4;
  const H2 = solo ? 0 : 2.3;
  const tx = (t) => L + (t / st.tEnd) * pw;
  const ay = (v) => top + ((A.hi - v) / (A.hi - A.lo)) * H1;
  const p2 = top + H1 + 0.5;
  const p3 = (solo ? top + H1 : p2 + H2) + 0.5;
  const H3 = 1.2;
  const bottom = zs.length ? p3 + H3 : p3 - 0.5;
  const H = bottom + 0.95;
  let s = svgOpen(W, H);
  const tst = nice(st.tEnd, 10);
  const tt = ticks(0, st.tEnd, tst);
  const panel = (y0, h, R0, fy, unit, name, color) => {
    let g = '';
    for (const t of tt) g += line(tx(t), y0, tx(t), y0 + h, C.grid, 0.016);
    for (const v of ticks(R0.lo, R0.hi, R0.st)) {
      g += line(L, fy(v), L + pw, fy(v), v === 0 ? '#8a9aa8' : C.grid, v === 0 ? 0.022 : 0.016);
      g += text(L - 0.12, fy(v) + 0.1, rkFmt(v, 5), { size: 0.28, anchor: 'end', fill: '#445' });
    }
    return g + rect(L, y0, pw, h, 'none', '#556', 0.022) + text(0.12, y0 + 0.28, name, { size: 0.4, fill: color, bold: true }) + (unit ? text(0.12, y0 + 0.66, unit, { size: 0.26, fill: '#556' }) : '');
  };
  const nameOf = (list, dflt) => (list.some((g) => g.sig === dflt) ? dflt : list.length === 1 ? rkSigInfo(st, list[0]).name.slice(0, 6) : '');
  s += panel(top, H1, A, ay, up.length ? st.xu : st.yu, up.length ? nameOf(up, 'x') : 'y', up.length ? SIG_COLOR[nameOf(up, 'x')] || C.x : C.y);
  const legend = [];
  for (const [lab, dv] of bands) s += line(L, ay(wNow + dv), L + pw, ay(wNow + dv), '#8a6', 0.018, ' stroke-dasharray="0.08,0.1"') + (lab ? text(L + pw - 0.06, ay(wNow + dv) + (dv > 0 ? -0.08 : 0.28), lab, { size: 0.28, anchor: 'end', fill: '#683' }) : '');
  if (xEnd !== null && !leer && (st.hilfe === 'tangente' || st.hilfe === 't63')) {
    s += line(L, ay(xEnd), L + pw, ay(xEnd), '#667', 0.02, ' stroke-dasharray="0.2,0.12"') + text(L + pw - 0.06, ay(xEnd) - 0.08, 'Endwert', { size: 0.27, anchor: 'end', fill: '#667' });
    if (st.hilfe === 't63') {
      const v = xs + 0.632 * (xEnd - xs);
      s += line(L, ay(v), L + pw, ay(v), C.z, 0.025, ' stroke-dasharray="0.12,0.1"') + text(L + pw - 0.06, ay(v) - 0.08, '63 % des Anstiegs', { size: 0.27, anchor: 'end', fill: C.z });
    }
  }
  const draw = (g, vy, Q) => {
    const info = rkSigInfo(st, g);
    const main = g.sig === 'x' || (solo && isY(g));
    if (!leer || rkKind(g) === 'quelle') s += poly(curve(src.t, src.o[g.id] || [], tx, vy, Q.hi - Q.lo, Q.lo, Q.hi), info.color, main ? 0.055 : g.sig === 'w' ? 0.035 : 0.04, g.sig === 'w' ? ' stroke-dasharray="0.22,0.12"' : '');
    legend.push([info.name, info.color]);
  };
  const pinLines = (key, vy, Q) => pins.forEach((p) => { if (p[key]) s += poly(curve(p.t, p[key], tx, vy, Q.hi - Q.lo, Q.lo, Q.hi), p.color, 0.035, ' stroke-dasharray="0.1,0.07"'); });
  pinLines(up.length ? 'x' : 'y', ay, A);
  A0.forEach((g) => draw(g, ay, A));
  if (!solo) {
    const B = range([0, ...valsOf(low, 'y')], 3);
    const by = (v) => p2 + ((B.hi - v) / (B.hi - B.lo)) * H2;
    s += panel(p2, H2, B, by, st.yu, nameOf(low, 'y'), C.y);
    pinLines('y', by, B);
    low.forEach((g) => draw(g, by, B));
  }
  if (zs.length) {
    const Z = range([0, ...valsOf(zs), ...zs.map((g) => (g.type === 'sprung' ? g.hoehe : 0))], 2);
    const zy = (v) => p3 + ((Z.hi - v) / (Z.hi - Z.lo)) * H3;
    s += panel(p3, H3, Z, zy, RK_ANLAGEN[st.anlage].zu || '', 'z', C.z);
    zs.forEach((g) => draw(g, zy, Z));
  }
  pins.forEach((p) => legend.push([p.label || 'Vergleich', p.color]));
  // Störgröße: senkrechte Linie, wo sie sich ändert
  const zg = rkSig(st, 'z');
  if (zg && src.o[zg.id] && zg.type !== 'rampe' && st.leitungen.some((l) => l.from === zg.id)) {
    const zv = src.o[zg.id];
    const marks = zv[0] ? [0] : [];
    for (let k = 1; k < zv.length; k++) if (zv[k] !== zv[k - 1]) marks.push(k);
    if (marks.length <= 40) for (const k of marks) s += line(tx(src.t[k]), top, tx(src.t[k]), bottom, C.z, 0.025, ' stroke-dasharray="0.12,0.1"') + text(tx(src.t[k]) + 0.08, top + 0.32, zv[k] ? 'z' : 'z aus', { size: 0.34, fill: C.z, bold: true });
  }
  for (const t of tt) s += text(tx(t), bottom + 0.38, rkFmt(t, 5), { size: 0.28, anchor: 'middle', fill: '#445' });
  s += text(L + pw, bottom + 0.78, `t${st.tu ? ` in ${st.tu}` : ''}`, { size: 0.32, anchor: 'end' });
  // Wendetangente des Schülers: a auf der Anfangs-, b auf der Endwertlinie
  if (xEnd !== null && !leer && st.hilfe === 'tangente' && st.tan && Number.isFinite(st.tan.a) && Number.isFinite(st.tan.b)) {
    const pa = [tx(st.tan.a), ay(xs)];
    const pb = [tx(st.tan.b), ay(xEnd)];
    s += line(L, ay(xs), L + pw, ay(xs), '#667', 0.02, ' stroke-dasharray="0.2,0.12"') + line(pa[0], pa[1], pb[0], pb[1], '#111', 0.035);
    for (const p of [pa, pb]) s += line(p[0], p[1], p[0], bottom, '#111', 0.016, ' stroke-dasharray="0.08,0.08"') + circle(p[0], p[1], 0.17, '#ffe08a', '#111', 0.03);
    const one = kw.order === 1 && !kw.verdeckt;
    if (st.tan.a > t0 && !(one && !kw.Tt)) s += text((tx(t0) + pa[0]) / 2, bottom + 0.78, one ? 'Tt' : 'Te', { size: 0.34, anchor: 'middle', bold: true });
    s += text((pa[0] + pb[0]) / 2, bottom + 0.78, one ? 'T1' : 'Tb', { size: 0.34, anchor: 'middle', bold: true });
  }
  if (cursor !== null && cursor >= 0 && cursor <= st.tEnd) s += line(tx(cursor), top, tx(cursor), bottom, '#333', 0.02);
  let lx = L + 0.1;
  for (const [name, c] of legend) { s += line(lx, 0.52, lx + 0.45, 0.52, c, 0.07) + text(lx + 0.55, 0.64, name, { size: 0.32, fill: c, bold: true }); lx += 1.05 + 0.185 * String(name).length; }
  return { svg: `${s}</svg>`, geom: { tOf: (px) => ((px - L) / pw) * st.tEnd, tx, ay, top, bottom, xEnd, xs, t0 } };
}

// ---------- alles zusammen (Druck, „Bild“) ----------

/** Wirkungsplan links, Anlage rechts, Diagramm darunter – wie auf dem Bildschirm. */
export function rkSvg(state) {
  const st = rkFull(state);
  const W = 17;
  const size = (svg) => { const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg); return [Number(m[1]), Number(m[2])]; };
  const parts = [];
  // Verschachtelte <svg> kennt LibreOffice nicht sicher: Inhalt als Gruppe, verschoben und verkleinert.
  const put = (svg, x, y, k) => parts.push(`<g transform="translate(${r3(x)},${r3(y)}) scale(${r3(k)})">${svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</g>`);
  const plan = rkPlanSvg(st);
  const [pw, ph] = size(plan);
  const withPlant = st.anlage !== 'keine';
  // Breiter Plan: Anlage nicht daneben zwängen, sonst wird die Schrift zu klein
  const beside = withPlant && pw <= 16;
  const k = Math.min(1, (beside ? 11.6 : W) / pw);
  let top = ph * k;
  if (beside) {
    top = Math.max(top, 6 * 0.65);
    put(plan, 0, (top - ph * k) / 2, k);
    put(rkAnlageSvg(st, { w: startOf(st, 'w') }), 11.75, (top - 6 * 0.65) / 2, 0.65);
  } else {
    put(plan, 0, 0, k);
    if (withPlant) { put(rkAnlageSvg(st, { w: startOf(st, 'w') }), (W - 8 * 0.7) / 2, top + 0.1, 0.7); top += 4.3; }
  }
  const leer = !!st.erstStart;
  const dia = st.glieder.length ? rkDiagram(st, { leer, W }).svg : null;
  if (dia) put(dia, 0, top + 0.1, 1);
  return `${svgOpen(W, top + (dia ? 0.1 + size(dia)[1] : 0))}${parts.join('')}</svg>`;
}
const startOf = (st, sig) => { const g = rkSig(st, sig); return g && rkKind(g) === 'quelle' ? rkSource(g, fin(g.t0, 0)) : null; };
