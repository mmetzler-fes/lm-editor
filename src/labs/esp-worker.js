/* ESP32-Labor: Programm im eigenen Thread (esp-ui.js startet ihn) – übersetzt mit esp-lang.js, rechnet mit esp-sim.js.
 * Die Seite selbst darf kein eval (CSP); ein Worker darf es, und eine Endlosschleife friert so nichts ein.
 *
 * Herein: { type: 'start', code, board, inputs, breaks, pause, speed } · { type: 'stop' } · { type: 'pause' } · { type: 'resume' }
 *         { type: 'step' } · { type: 'input', what, … } (Taster, Poti, LDR, Temperatur, Jumper, Serial) · { type: 'breaks', lines }
 *         { type: 'speed', v } · { type: 'watch', on }
 * Hinaus: { type: 'started' } · { type: 'compile', errors, warnings } · { type: 'frame', …Bild, status, ratio }
 */
import { compileSketch } from './esp-lang.js';
import { EspSim } from './esp-sim.js';

let sim = null;
let timer = 0;
let speed = 1;
let last = 0;
let watch = false;
let frameNo = 0;

const now = () => performance.now();
const post = (m) => postMessage(m);

function frame(status, ratio, withVars = false) {
  if (!sim) return;
  post({ type: 'frame', status, ratio, ...sim.snapshot({ vars: withVars }) });
}

function tick() {
  if (!sim) return;
  if (sim.paused || sim.error || sim.halted) return;
  const t = now();
  const dt = Math.min(100, t - last);
  last = t;
  const want = dt * 1000 * speed;
  const from = sim.now;
  const status = sim.run(from + want, 14);
  const ratio = want > 0 ? Math.min(1, (sim.now - from) / want) : 1;
  frameNo++;
  frame(status, ratio, status === 'pause' || status === 'error' || (watch && frameNo % 6 === 0));
}

onmessage = (e) => {
  const m = e.data || {};
  switch (m.type) {
    case 'start': {
      clearInterval(timer);
      sim = null;
      const c = compileSketch(m.code || '');
      post({ type: 'compile', errors: c.errors, warnings: c.warnings });
      if (!c.ok) return;
      try {
        sim = new EspSim(c, { board: m.board, inputs: m.inputs || {} });
      } catch (err) {
        post({ type: 'compile', errors: [{ line: 0, col: 0, msg: `Das Programm ließ sich nicht starten: ${err?.message || err}` }], warnings: [] });
        return;
      }
      sim.breaks = new Set(m.breaks || []);
      speed = m.speed || 1;
      watch = !!m.watch;
      for (const [id, down] of Object.entries(m.pressed || {})) if (down) sim.input({ what: 'button', id, down: true });
      post({ type: 'started' });
      last = now();
      if (m.pause) { sim.stepping = true; sim.run(Infinity, 100); frame('pause', 1, true); }
      timer = setInterval(tick, 33);
      break;
    }
    case 'stop': clearInterval(timer); sim = null; break;
    case 'pause': if (sim) { sim.paused = true; frame('pause', 1, true); } break;
    case 'resume': if (sim) { sim.paused = false; last = now(); } break;
    case 'step': if (sim && !sim.error && !sim.halted) { const r = sim.step(); frame(r === 'pause' ? 'pause' : r, 1, true); } break;
    case 'input': if (sim) { sim.input(m); if (sim.paused) frame('pause', 1, watch); } break;
    case 'breaks': if (sim) sim.breaks = new Set(m.lines || []); break;
    case 'speed': speed = m.v || 1; break;
    case 'watch': watch = !!m.on; if (sim && m.on) frame(sim.paused ? 'pause' : 'time', 1, true); break;
    default: break;
  }
};
