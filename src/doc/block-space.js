// ==================== PLATZ FÜR NACHLADENDE BAUSTEINE ====================
//
// Interaktive Darstellungen (Python), Labore und eingebettete Quizze bekommen ihre Höhe erst, wenn sie
// geladen sind – bis dahin war dort kaum Platz, und danach sprang das Blatt. Darum wird die fertige Höhe
// einmal gemessen und gemerkt: auf diesem Gerät (localStorage) und, wenn der Gastgeber es kann
// (host.blockSizes: load/save, LearningModules), auf dem Server – dann stimmt sie auch im nächsten
// Browser. Beim Öffnen hält der Baustein diese Höhe frei (min-height), bis er fertig ist.
//
// Eine Messung: { w, v, h, s } – Breite des Bausteins, Höhe des Fensters (Bilder sind auf 75vh begrenzt),
// Höhe, Kennung des Inhalts. Je Baustein mehrere, für verschieden breite Anzeigen.

const STORE = 'lm_bs:';
const MAX_PER_KEY = 8;
const NEAR_W = 12;
const NEAR_V = 60;
const TICK = 200;
/** So oft hintereinander dieselbe Höhe = fertig (0,6 s). */
const STABLE = 3;

const signature = (text) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

/**
 * Höhe für diese Breite und Fensterhöhe aus den Messungen – die nächstgelegene; mehr als ein Viertel
 * breiter oder schmaler zählt nicht. `s`: Messungen zum selben Inhalt gehen vor.
 */
export function pickHeight(list, { w, v, s }) {
  let best = null;
  let bestCost = Infinity;
  for (const e of Array.isArray(list) ? list : []) {
    if (!(e?.h > 0) || !(e.w > 0) || Math.abs(e.w - w) > w / 4) continue;
    const cost = (e.s === s ? 0 : 1e6) + Math.abs(e.w - w) * 10 + Math.abs((e.v || v) - v);
    if (cost < bestCost) { best = e; bestCost = cost; }
  }
  return best ? best.h : null;
}

/** Messung in die Liste aufnehmen (neueste vorne). */
export function addSize(list, entry) {
  const rest = (Array.isArray(list) ? list : []).filter((e) => Math.abs(e.w - entry.w) > NEAR_W || Math.abs(e.v - entry.v) > NEAR_V);
  return [entry, ...rest].slice(0, MAX_PER_KEY);
}

function localSizes(moduleId) {
  try { return JSON.parse(localStorage.getItem(STORE + moduleId) || 'null') || {}; } catch (_) { return {}; }
}
function saveLocal(moduleId, key, entry) {
  try {
    const all = localSizes(moduleId);
    all[key] = addSize(all[key], entry);
    localStorage.setItem(STORE + moduleId, JSON.stringify(all));
  } catch (_) { /* privat oder voll */ }
}

/**
 * Höhe des Inhalts ohne den freigehaltenen Platz. Gemessen an den Kindern: min-height kurz wegzunehmen
 * schöbe am Ende des Blatts die Scrollstelle. Das Verhältnis gleicht Zoom und Verkleinerung aus.
 */
function contentHeight(el) {
  const r = el.getBoundingClientRect();
  if (!r.height || !el.offsetHeight) return 0;
  const scale = r.height / el.offsetHeight;
  let bottom = 0;
  for (const c of el.children) {
    const css = getComputedStyle(c);
    if (css.display === 'none' || css.position === 'absolute' || css.position === 'fixed') continue;
    bottom = Math.max(bottom, (c.getBoundingClientRect().bottom - r.top) / scale + (parseFloat(css.marginBottom) || 0));
  }
  const css = getComputedStyle(el);
  return Math.round(bottom + (parseFloat(css.paddingBottom) || 0) + (parseFloat(css.borderBottomWidth) || 0));
}

/** Arten: was ein Baustein ist, sein Inhalt (Kennung) und wann er steht – true, false oder 'failed'. */
const KINDS = [
  {
    kind: 'py', find: 'pre.ds-code-run', text: (el) => `${el.dataset.view || ''}${el.textContent}`,
    // python-run.js meldet sich (block-space: moveTo, ready, failed).
    ready: (el, space) => space.state,
  },
  {
    kind: 'lab', find: '.ds-lab[data-block]', text: (el) => el.dataset.block,
    ready: (el) => (el.querySelector(':scope > .lab-msg') ? 'failed' : !!el._lab),
  },
  {
    kind: 'quiz', find: '.ds-quiz[data-module]', text: (el) => el.dataset.module,
    ready: (el) => {
      if (!el.classList.contains('ds-quiz-live')) return false;
      const app = el.querySelector('[data-html-app]');
      return !app || !!app.querySelector('iframe');
    },
  },
];

/** Ein Baustein, der seinen Platz freihält, bis er steht. */
class Space {
  constructor(el, key, def, ctx) {
    Object.assign(this, { el, key, def, ctx, state: false, sig: signature(def.text(el)), own: false, done: false });
    this.onInput = () => { this.own = true; };
    this.observe();
    this.timer = setInterval(() => this.tick(), TICK);
    this.last = 0;
    this.same = 0;
    this.gone = 0;
    this.waiting = 0;
  }

  observe() {
    this.el.classList.add('lm-space');
    for (const t of ['pointerdown', 'keydown']) this.el.addEventListener(t, this.onInput, true);
    if (typeof ResizeObserver !== 'function') { this.reserve(); return; }
    // Die Breite steht erst im Blatt fest; der Beobachter meldet sie noch vor dem ersten Zeichnen.
    this.ro = new ResizeObserver(() => {
      this.ro.disconnect(); // die eigene Änderung der Höhe soll ihn nicht wieder wecken
      this.reserve();
      if (!this.done) requestAnimationFrame(() => { if (!this.done) this.ro.observe(this.el); });
    });
    this.ro.observe(this.el);
  }

  forget() {
    this.ro?.disconnect();
    this.el.classList.remove('lm-space');
    this.el.style.minHeight = '';
    for (const t of ['pointerdown', 'keydown']) this.el.removeEventListener(t, this.onInput, true);
  }

  /** Der Baustein wurde ersetzt (Python: Code → Block). */
  moveTo(el) {
    this.forget();
    this.el = el;
    if (this.done) return;
    el.style.minHeight = this.css || '';
    this.observe();
  }

  reserve() {
    const w = this.el.offsetWidth;
    if (this.done || !w) return;
    const at = { w, v: window.innerHeight, s: this.sig };
    // Eigener Stand auf diesem Gerät (z. B. ausgebautes Labor) vor dem, was der Server kennt.
    const own = (this.ctx.local[this.key] || []).filter((e) => e.s === this.sig);
    const h = pickHeight(own, at) ?? pickHeight(this.ctx.remote[this.key], at) ?? pickHeight(this.ctx.local[this.key], at);
    const css = h ? `${h}px` : '';
    this.css = css;
    if (this.el.style.minHeight !== css) this.el.style.minHeight = css;
  }

  ready() { if (!this.state) this.state = true; }

  failed() { this.state = 'failed'; }

  /** Hat der Baustein einen eigenen Stand (Schüler hat gearbeitet)? Dann zählt die Höhe nur auf diesem Gerät. */
  personal() { this.own = true; }

  tick() {
    const { el } = this;
    if (!el.isConnected) { if (++this.gone > 150) this.finish(null); return; } // 30 s weg: aufgeben
    this.gone = 0;
    if (!el.offsetWidth || el.classList.contains('py-full')) return; // verborgen (Lösung) bzw. groß (⤢)
    const state = this.def.ready(el, this);
    if (state === 'failed') { this.finish(null); return; }
    if (!state) {
      // Quiz nicht freigegeben, Labor fehlt …: nicht für immer leer halten. Python startet erst beim Hinscrollen.
      if (this.def.kind !== 'py' && ++this.waiting > 100) this.finish(null);
      return;
    }
    if ([...el.querySelectorAll('img')].some((i) => !i.complete && i.loading !== 'lazy')) return;
    const h = contentHeight(el);
    this.same = Math.abs(h - this.last) <= 1 ? this.same + 1 : 0;
    this.last = h;
    if (h >= 20 && this.same >= STABLE) this.finish({ w: el.offsetWidth, v: window.innerHeight, h, s: this.sig });
  }

  finish(entry) {
    if (this.done) return;
    this.done = true;
    clearInterval(this.timer);
    this.forget();
    if (!entry) return;
    saveLocal(this.ctx.moduleId, this.key, entry);
    if (!this.own) this.ctx.report(this.key, entry);
  }
}

/**
 * Für alle nachladenden Bausteine in `root` (gerendertes Dokument, vor dem Beleben aufrufen) Platz
 * freihalten und die fertige Höhe merken. `host.blockSizes`: { load(moduleId) → Sizes|null, save(moduleId, sizes) }.
 */
export function reserveBlockSpace(root, { moduleId, host = {} } = {}) {
  if (!moduleId || typeof window === 'undefined') return;
  const ctx = { moduleId, local: localSizes(moduleId), remote: {}, report: () => {} };
  const spaces = [];
  for (const def of KINDS) {
    const counts = {};
    root.querySelectorAll(def.find).forEach((el) => {
      const bid = (el.closest('[data-bid]')?.dataset.bid || 'n').replace(/[^\w.-]/g, '_').slice(0, 50);
      counts[bid] = (counts[bid] || 0) + 1;
      el._lmSpace = new Space(el, `${def.kind}:${bid}:${counts[bid]}`, def, ctx);
      spaces.push(el._lmSpace);
    });
  }
  const api = host.blockSizes;
  if (!spaces.length || !api) return;
  // Gesammelt melden – die Bausteine werden nacheinander fertig.
  let fresh = {};
  let timer = null;
  ctx.report = (key, entry) => {
    const have = (ctx.remote[key] || []).find((e) => Math.abs(e.w - entry.w) <= NEAR_W && Math.abs(e.v - entry.v) <= NEAR_V);
    if (have && have.s === entry.s && Math.abs(have.h - entry.h) <= 3) return; // bekannt
    fresh[key] = [entry];
    clearTimeout(timer);
    timer = setTimeout(() => { const sizes = fresh; fresh = {}; Promise.resolve(api.save(moduleId, sizes)).catch(() => {}); }, 1000);
  };
  Promise.resolve(api.load(moduleId)).then((sizes) => {
    if (!sizes || typeof sizes !== 'object') return;
    ctx.remote = sizes;
    spaces.forEach((s) => s.reserve());
  }).catch(() => { /* ohne Server: nur dieses Gerät */ });
}
