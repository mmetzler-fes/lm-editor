// ==================== ESP32-LABOR: PLATINE (Bild) ====================
//
// Das Carrier-Board von AS-Elektronik als SVG, der echten Platine nachempfunden: LED-Leiste und 7-Segment-
// Anzeige (Jumper), Lautsprecher mit Lautstärke, LCD 16×2 mit Jumper fürs Hintergrundlicht, Taster S1–S4,
// LM75, Analog-Teil mit Poti/LDR (Jumper), ESP32-Modul mit LED an GPIO 12, Reset, DAC-Pins, Steckbrett.
// boardSvg() baut das Bild einmal; updateBoard() setzt bei jedem Bild der Simulation nur Farben und Texte.

import { BOARD } from './esp-sim.js';

const NS = 'http://www.w3.org/2000/svg';
export const BOARD_W = 620;
export const BOARD_H = 380;
const LCD = { x: 338, y: 34, w: 250, h: 72, cols: 16, rows: 2 };
const CELL_W = LCD.w / 16;
const CELL_H = LCD.h / 2;
const SEG_PINS = BOARD.ledPins; // a b c d e f g dp
const LED_X = 150;
const LED_Y0 = 22; // oberste LED (Pin 32 = h)
const LED_DY = 13;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const t = (x, y, s, o = {}) => `<text x="${x}" y="${y}" font-size="${o.size || 8}" fill="${o.fill || '#e8eefc'}" ${o.anchor ? `text-anchor="${o.anchor}"` : ''} ${o.bold ? 'font-weight="700"' : ''} font-family="DejaVu Sans, Arial, sans-serif"${o.id ? ` data-id="${o.id}"` : ''}>${esc(s)}</text>`;

/** 7-Segment: Polygone der Segmente a–g im Kasten (x, y), Ziffer 38×56. */
function segPolys(x, y) {
  const w = 30; const hh = 26; const k = 4; // Breite, halbe Höhe, Dicke
  const X = x + 6; const Y = y + 4;
  const hor = (yy) => `${X + k},${yy} ${X + w - k},${yy} ${X + w - k / 2},${yy + k / 2} ${X + w - k},${yy + k} ${X + k},${yy + k} ${X + k / 2},${yy + k / 2}`;
  const ver = (xx, yy) => `${xx},${yy + k} ${xx + k / 2},${yy + k / 2} ${xx + k},${yy + k} ${xx + k},${yy + hh - k / 2} ${xx + k / 2},${yy + hh} ${xx},${yy + hh - k / 2}`;
  return {
    a: hor(Y - k / 2 + 1), g: hor(Y + hh - k / 2), d: hor(Y + 2 * hh - k / 2 - 1),
    f: ver(X - 1, Y), b: ver(X + w - k + 1, Y), e: ver(X - 1, Y + hh), c: ver(X + w - k + 1, Y + hh),
  };
}

let boards = 0;
/** Das ganze Bild als SVG-Text. */
export function boardSvg() {
  // Eigene Kennungen je Platine: Steht das Labor zweimal in der Seite und ist das erste ausgeblendet, zeichnet der
  // Browser Muster und Filter mit gleicher Kennung gar nicht – Steckbrett und leuchtende LEDs verschwanden.
  boards += 1;
  const uid = `-${boards}`;
  // Löcher des Steckbretts als gestrichelte Linien (ohne Muster, also ohne Kennung)
  const holes = Array.from({ length: 18 }, (_, i) => `M219.2 ${(199.5 + i * 7).toFixed(1)}H404`).join('');
  const p = [];
  p.push(`<svg xmlns="${NS}" viewBox="0 0 ${BOARD_W} ${BOARD_H}" class="esp-board-svg" data-uid="${uid}" role="img" aria-label="ESP32-Carrier-Board">`);
  p.push(`<defs><filter id="espGlow${uid}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="espLcdInk${uid}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.1" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <radialGradient id="espLcdLight${uid}" cx="50%" cy="50%" r="65%"><stop offset="0" stop-color="#bcd0ff" stop-opacity="0.55"/><stop offset="0.7" stop-color="#7f9cff" stop-opacity="0.2"/><stop offset="1" stop-color="#5a78ff" stop-opacity="0"/></radialGradient></defs>`);
  // Platine
  p.push(`<rect x="1" y="1" width="${BOARD_W - 2}" height="${BOARD_H - 2}" rx="10" fill="#1c4d9c" stroke="#123a78" stroke-width="2"/>`);
  for (const [cx, cy] of [[12, 12], [BOARD_W - 12, 12], [12, BOARD_H - 12], [BOARD_W - 12, BOARD_H - 12]]) p.push(`<circle cx="${cx}" cy="${cy}" r="5.5" fill="#d9dde3" stroke="#9aa3ad"/>`);
  // Netzteil
  p.push(`<rect x="22" y="18" width="46" height="38" rx="3" fill="#161616"/><circle cx="45" cy="37" r="9" fill="#2b2b2b" stroke="#555"/>`);
  p.push(t(80, 26, 'Netz', { size: 7 }), t(80, 35, '9…12 V', { size: 7 }));
  p.push(`<rect x="24" y="70" width="34" height="30" rx="3" fill="#202020"/><rect x="66" y="70" width="34" height="30" rx="3" fill="#202020"/>`);
  // LED-Leiste (oben Pin 32 = h, unten Pin 9 = a)
  p.push(`<g data-part="leds">`);
  [...SEG_PINS].reverse().forEach((pin, i) => {
    const y = LED_Y0 + i * LED_DY;
    p.push(t(LED_X - 6, y + 7, String(pin), { size: 7, anchor: 'end' }));
    p.push(`<rect data-led="${pin}" x="${LED_X}" y="${y}" width="16" height="8" rx="1.5" fill="#d8dccf" stroke="#9aa08e" stroke-width="0.6"/>`);
  });
  p.push(`</g>`);
  // 7-Segment
  p.push(`<g data-part="seg"><rect x="180" y="16" width="44" height="66" rx="3" fill="#2f2f2f" stroke="#111"/>`);
  const sp = segPolys(183, 20);
  ['a', 'b', 'c', 'd', 'e', 'f', 'g'].forEach((s, i) => p.push(`<polygon data-seg="${SEG_PINS[i]}" points="${sp[s]}" fill="#4a4646"/>`));
  p.push(`<circle data-seg="${SEG_PINS[7]}" cx="218" cy="74" r="2.6" fill="#4a4646"/></g>`);
  // Jumper LED | 7-Segment
  p.push(jumper3('display', 160, 130, ['LED', '', '7-Seg.'], 'Jumper: LED-Leiste oder 7-Segment-Anzeige (beide an GPIO 9, 10, 14, 4, 33, 15, 13, 32)'));
  // Lautsprecher + Lautstärke
  p.push(`<g data-part="speaker"><circle cx="252" cy="140" r="21" fill="#151515" stroke="#000"/><circle cx="252" cy="140" r="13" fill="#202020" stroke="#333"/><circle cx="252" cy="140" r="3" fill="#0d0d0d"/>`);
  p.push(`<g data-id="sound" opacity="0"><path d="M276 128 q8 12 0 24 M282 122 q13 18 0 36" stroke="#ffd34d" stroke-width="2.2" fill="none"/></g>`);
  p.push(t(252, 174, 'Speaker 27', { size: 7, anchor: 'middle' }), t(252, 183, '', { size: 7, anchor: 'middle', id: 'freq', fill: '#ffd34d' }), `</g>`);
  p.push(`<g data-jumper="speaker" class="esp-click" role="button" aria-label="Jumper Lautsprecher"><title>Jumper Lautsprecher: gesteckt = GPIO 27 am Lautsprecher, offen = stumm</title><rect x="284" y="116" width="12" height="26" rx="2" fill="#111"/><rect x="288" y="120" width="4" height="4" fill="#d6c27a"/><rect x="288" y="133" width="4" height="4" fill="#d6c27a"/><rect data-cap="speaker" x="284" y="117" width="12" height="22" rx="2" fill="#d22" stroke="#7a0b0b"/></g>`);
  p.push(t(290, 152, '', { size: 6.5, anchor: 'middle', id: 'spkJ' }));
  p.push(`<g data-act="volume" class="esp-click" role="button" aria-label="Lautstärke"><title>Lautstärke des Lautsprechers (klicken)</title><rect x="288" y="160" width="20" height="20" rx="2" fill="#2c6fd6" stroke="#0e3d86"/><circle cx="298" cy="170" r="6.5" fill="#f1f1f1"/><line data-id="volKnob" x1="298" y1="170" x2="298" y2="164" stroke="#333" stroke-width="2"/></g>`);
  p.push(t(298, 190, 'Lautst.', { size: 6.5, anchor: 'middle' }));
  // Kontrast + Jumper Hintergrundlicht
  p.push(`<rect x="250" y="10" width="18" height="18" rx="2" fill="#2c6fd6" stroke="#0e3d86"/><circle cx="259" cy="19" r="5.5" fill="#f1f1f1"/>`);
  p.push(t(273, 18, 'LCD', { size: 6.5 }), t(273, 26, 'Kontrast', { size: 6.5 }));
  p.push(jumperV('backlight', 268, 54, ['prg/OFF', 'pwm', 'ON'], 'Jumper Hintergrundlicht: prg/OFF = vom Programm (lcd.backlight()), pwm = GPIO 2 (z. B. ledcWrite), ON = immer an'));
  p.push(t(268, 45, 'Backlight', { size: 6.5, anchor: 'middle' }));
  // LCD
  p.push(`<rect x="316" y="6" width="296" height="134" rx="4" fill="#1f7f3c" stroke="#145a29"/>`);
  for (let i = 0; i < 16; i++) p.push(`<circle cx="${352 + i * 9}" cy="13" r="2" fill="#c9a640"/>`);
  p.push(`<rect x="328" y="24" width="270" height="92" rx="3" fill="#1b1b1b"/>`);
  p.push(`<rect data-id="lcdScreen" x="${LCD.x - 4}" y="${LCD.y - 4}" width="${LCD.w + 8}" height="${LCD.h + 8}" rx="2" fill="#141c5a"/>`);
  // Lichtschein des Hintergrundlichts (Deckkraft = empfundene Helligkeit)
  p.push(`<rect data-id="lcdHalo" x="${LCD.x - 4}" y="${LCD.y - 4}" width="${LCD.w + 8}" height="${LCD.h + 8}" rx="2" fill="url(#espLcdLight${uid})" opacity="0" pointer-events="none"/>`);
  p.push(`<g data-id="lcdCells" font-family="DejaVu Sans Mono, Menlo, Consolas, monospace">`);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 16; c++) {
      const x = LCD.x + c * CELL_W;
      const y = LCD.y + r * CELL_H;
      p.push(`<rect data-lcdbg="${r * 16 + c}" x="${(x + 0.6).toFixed(2)}" y="${(y + 1).toFixed(2)}" width="${(CELL_W - 1.2).toFixed(2)}" height="${(CELL_H - 2).toFixed(2)}" fill="#ffffff" opacity="0.05"/>`);
      p.push(`<text data-lcd="${r * 16 + c}" x="${(x + CELL_W / 2).toFixed(2)}" y="${(y + CELL_H * 0.74).toFixed(2)}" font-size="22" text-anchor="middle" fill="#eef2ff" xml:space="preserve"></text>`);
      p.push(`<g data-lcdcg="${r * 16 + c}" transform="translate(${(x + 1.6).toFixed(2)} ${(y + 3).toFixed(2)})"></g>`);
    }
  }
  p.push(`<rect data-id="lcdCursor" x="0" y="0" width="${(CELL_W - 1.2).toFixed(2)}" height="3" fill="#eef2ff" opacity="0"/>`);
  p.push(`</g>`);
  // Steckbrett (noch nicht im Labor)
  p.push(`<g><title>Steckbrett – im Labor noch nicht nutzbar</title><rect x="212" y="196" width="196" height="124" rx="4" fill="#f4cf12" stroke="#c9a800"/><path d="${holes}" stroke="#6b5a08" stroke-width="2.6" stroke-dasharray="2.6 4.4"/><rect x="214" y="252" width="192" height="10" fill="#f4cf12"/></g>`);
  p.push(`<rect x="206" y="182" width="208" height="8" rx="2" fill="#111"/><rect x="206" y="326" width="208" height="8" rx="2" fill="#111"/>`);
  // ESP32-Modul
  p.push(`<rect x="14" y="206" width="186" height="104" rx="4" fill="#161616" stroke="#000"/>`);
  p.push(`<rect x="4" y="244" width="22" height="26" rx="2" fill="#b7bcc3" stroke="#7d838b"/>`);
  p.push(`<rect x="118" y="226" width="64" height="64" rx="2" fill="#2a2a2a" stroke="#444"/>`);
  p.push(t(150, 256, 'ESP32', { size: 10, anchor: 'middle', bold: true }), t(150, 268, 'PICO-D4', { size: 7, anchor: 'middle', fill: '#aab' }));
  for (let i = 0; i < 18; i++) p.push(`<rect x="${30 + i * 9.4}" y="208" width="5" height="5" fill="#c9a640"/><rect x="${30 + i * 9.4}" y="303" width="5" height="5" fill="#c9a640"/>`);
  for (const [pin, x] of [[12, 34], [2, 56]]) p.push(`<circle data-led="${pin}" cx="${x}" cy="236" r="5" fill="#5a2a2a" stroke="#2a0d0d"><title>LED an GPIO ${pin} (leuchtet bei HIGH)</title></circle>`, t(x, 252, `LED ${pin}`, { size: 6.5, anchor: 'middle' }));
  p.push(`<circle cx="80" cy="236" r="3" fill="#ff3030" filter="url(#espGlow${uid})"/>`);
  p.push(t(80, 252, 'PWR', { size: 6.5, anchor: 'middle' }));
  p.push(t(20, 324, 'ESP32 Carrier Board V1.51', { size: 7.5 }), t(20, 334, 'AS-Elektronik GmbH', { size: 7 }));
  // DAC, Reset
  [25, 26].forEach((pin, i) => {
    const x = 110 + i * 34;
    p.push(`<circle cx="${x}" cy="352" r="6" fill="#c9a640" stroke="#7b6220"/>`, t(x, 368, `DAC${i + 1}`, { size: 6.5, anchor: 'middle' }), t(x, 341, '', { size: 7, anchor: 'middle', id: `dac${pin}`, fill: '#ffd34d' }));
  });
  p.push(`<g data-act="reset" class="esp-click" role="button" aria-label="Reset"><title>Reset: Programm neu starten</title><rect x="176" y="340" width="24" height="24" rx="3" fill="#2a2a2a" stroke="#000"/><circle cx="188" cy="352" r="7.5" fill="#111" stroke="#555"/></g>`);
  p.push(t(188, 375, 'Reset', { size: 7, anchor: 'middle' }));
  // Taster S1–S4
  BOARD.buttons.forEach((b, i) => {
    const x = 470 + i * 34;
    p.push(`<g data-btn="${b.id}" class="esp-click esp-btn" role="button" aria-label="Taster ${b.id} (GPIO ${b.pin})"><title>Taster ${b.id} an GPIO ${b.pin} – drücken (gedrückt = LOW). Alt+Klick: festhalten</title>`);
    p.push(`<rect x="${x}" y="156" width="26" height="26" rx="3" fill="#cfd3d8" stroke="#6e757d"/><circle data-cap="${b.id}" cx="${x + 13}" cy="169" r="8" fill="#2b2b2b" stroke="#000"/></g>`);
    p.push(t(x + 13, 194, b.id, { size: 8, anchor: 'middle', bold: true }), t(x + 13, 203, String(b.pin), { size: 6.5, anchor: 'middle', fill: '#c9d5f0' }));
  });
  // LM75
  p.push(`<g data-act="temp" class="esp-click"><title>Temperatursensor LM75 (I²C 0x48) – Temperatur unten einstellen</title><rect x="470" y="218" width="22" height="16" rx="1" fill="#111"/>`);
  for (let i = 0; i < 4; i++) p.push(`<rect x="${472 + i * 5}" y="214" width="2" height="4" fill="#bbb"/><rect x="${472 + i * 5}" y="234" width="2" height="4" fill="#bbb"/>`);
  p.push(`</g>`, t(500, 225, 'LM75', { size: 7, bold: true }), t(500, 234, '', { size: 7, id: 'temp', fill: '#ffd34d' }));
  // 8×8-Sockel (Deko)
  p.push(`<rect x="540" y="212" width="58" height="58" rx="2" fill="#0f4f3a" stroke="#0a3326"/>`);
  for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) p.push(`<circle cx="${548 + c * 8.5}" cy="${220 + r * 8.5}" r="2.4" fill="#0a2c22"/>`);
  // Analog: LDR, Poti, Jumper
  p.push(t(470, 268, 'Analog', { size: 8, bold: true }), t(470, 278, 'GPIO 34 (A3)', { size: 6.5, fill: '#c9d5f0' }));
  p.push(jumper3('analog', 470, 296, ['Poti', '', 'LDR'], 'Jumper Analogeingang GPIO 34: Poti oder Fotowiderstand (LDR)'));
  p.push(`<g data-act="ldr" class="esp-click"><title>Fotowiderstand (LDR) – Helligkeit unten einstellen</title><circle cx="500" cy="345" r="11" fill="#d98a3a" stroke="#8a4d12"/><path d="M493 340 h4 v5 h4 v-5 h4 v5 h3" stroke="#5a2e06" stroke-width="1.4" fill="none"/></g>`);
  p.push(t(500, 368, 'LDR', { size: 7, anchor: 'middle' }));
  p.push(`<g data-act="poti" class="esp-click esp-poti" style="touch-action:none"><title>Poti – drehen: Knopf im Kreis ziehen oder Mausrad</title><rect x="540" y="318" width="54" height="54" rx="4" fill="#2c6fd6" stroke="#0e3d86"/><circle cx="567" cy="345" r="20" fill="#f6f6f6" stroke="#bbb"/><line data-id="potiKnob" x1="567" y1="345" x2="567" y2="328" stroke="#333" stroke-width="3" stroke-linecap="round"/></g>`);
  p.push(t(604, 330, '', { size: 7, anchor: 'end', id: 'adc', fill: '#ffd34d' }));
  p.push('</svg>');
  return p.join('');
}

/** Jumper mit drei Stiften waagrecht: Stellung links (opts[0]) oder rechts (opts[2]). */
function jumper3(name, x, y, labels, title) {
  return `<g data-jumper="${name}" class="esp-click" role="button" aria-label="${esc(title)}"><title>${esc(title)}</title>
    <rect x="${x - 3}" y="${y - 3}" width="40" height="12" rx="2" fill="#111"/>
    ${[0, 1, 2].map((i) => `<rect x="${x + 2 + i * 12}" y="${y + 1}" width="4" height="4" fill="#d6c27a"/>`).join('')}
    <rect data-cap="${name}" x="${x - 1}" y="${y - 2}" width="22" height="10" rx="2" fill="#d22" stroke="#7a0b0b"/></g>
    ${t(x - 7, y + 6, labels[0], { size: 6.5, anchor: 'end' })}${t(x + 41, y + 6, labels[2], { size: 6.5 })}`;
}
/** Jumper senkrecht mit drei Stellungen (Hintergrundlicht). */
function jumperV(name, x, y, labels, title) {
  return `<g data-jumper="${name}" class="esp-click" role="button" aria-label="${esc(title)}"><title>${esc(title)}</title>
    <rect x="${x - 7}" y="${y - 4}" width="14" height="${16 * 3 + 6}" rx="2" fill="#111"/>
    ${[0, 1, 2, 3].map((i) => `<rect x="${x - 2}" y="${y + i * 15}" width="4" height="4" fill="#d6c27a"/>`).join('')}
    <rect data-cap="${name}" x="${x - 6}" y="${y - 3}" width="12" height="22" rx="2" fill="#d22" stroke="#7a0b0b"/></g>
    ${labels.map((l, i) => t(x + 11, y + 9 + i * 15, l, { size: 6.5 })).join('')}`;
}

// ---------- LCD-Zeichensatz (HD44780, ROM A00) ----------
const E0 = ['α', 'ä', 'β', 'ε', 'μ', 'σ', 'ρ', 'g', '√', '⁻¹', 'j', 'ˣ', '¢', '£', 'ñ', 'ö', 'p', 'q', 'θ', '∞', 'Ω', 'ü', 'Σ', 'π', 'x̄', 'y', '千', '万', '円', '÷', ' ', '█'];
/** Zeichen des Displays → Text (null: eigenes Zeichen aus dem CGRAM, Nummer 0–7). */
export function lcdGlyph(code) {
  const c = code & 255;
  if (c < 16) return null;
  if (c < 32) return ' ';
  if (c === 0x5c) return '¥';
  if (c === 0x7e) return '→';
  if (c === 0x7f) return '←';
  if (c < 128) return String.fromCharCode(c);
  if (c < 0xa1) return ' ';
  if (c === 0xdf) return '°';
  if (c < 0xe0) return String.fromCharCode(0xff61 + (c - 0xa1));
  return E0[c - 0xe0];
}

/** Zustand der Platine ins Bild übernehmen (snap: Bild der Simulation oder null = aus). */
export function updateBoard(svg, snap, board, extra = {}) {
  const q = (sel) => svg.querySelector(sel);
  const uid = svg.dataset?.uid || '';
  const leds = snap?.leds || {};
  const display = board.display === '7seg' ? '7seg' : 'led';
  // LED-Leiste
  svg.querySelectorAll('[data-part="leds"] [data-led]').forEach((el) => {
    const v = display === 'led' ? (leds[el.dataset.led] || 0) : 0;
    el.setAttribute('fill', v > 0.02 ? mix('#d8dccf', '#a8ff2a', Math.min(1, v * 1.2)) : '#d8dccf');
    if (v > 0.3) el.setAttribute('filter', `url(#espGlow${uid})`); else el.removeAttribute('filter');
  });
  svg.querySelectorAll('[data-seg]').forEach((el) => {
    const v = display === '7seg' ? (leds[el.dataset.seg] || 0) : 0;
    el.setAttribute('fill', v > 0.02 ? mix('#4a4646', '#ff3a26', Math.min(1, v * 1.2)) : '#4a4646');
    if (v > 0.3) el.setAttribute('filter', `url(#espGlow${uid})`); else el.removeAttribute('filter');
  });
  for (const pin of BOARD.boardLeds) {
    const lb = q(`circle[data-led="${pin}"]`);
    if (!lb) continue;
    const v = leds[pin] || 0;
    lb.setAttribute('fill', v > 0.02 ? mix('#5a2a2a', '#ff2a2a', v) : '#5a2a2a');
    if (v > 0.3) lb.setAttribute('filter', `url(#espGlow${uid})`); else lb.removeAttribute('filter');
  }
  // Jumper
  const cap = (name) => q(`[data-cap="${name}"]`);
  cap('display')?.setAttribute('x', display === 'led' ? 159 : 171);
  cap('analog')?.setAttribute('x', board.analog === 'ldr' ? 481 : 469);
  const blPos = { prg: 0, pwm: 1, on: 2 }[board.backlight] ?? 2;
  cap('backlight')?.setAttribute('y', 54 - 3 + blPos * 15);
  const spkOn = board.speaker !== 'off';
  cap('speaker')?.setAttribute('y', spkOn ? 117 : 108);
  cap('speaker')?.setAttribute('height', spkOn ? 22 : 13);
  setText(q('[data-id="spkJ"]'), spkOn ? '' : 'stumm');
  // Taster
  for (const b of BOARD.buttons) {
    const c = q(`[data-cap="${b.id}"]`);
    if (!c) continue;
    const down = !!extra.pressed?.[b.id];
    c.setAttribute('fill', down ? '#0d0d0d' : '#2b2b2b');
    c.setAttribute('r', down ? 7 : 8);
    c.setAttribute('stroke', extra.latched?.[b.id] ? '#ffd34d' : '#000');
  }
  // Lautsprecher
  const f = snap?.speaker || 0;
  q('[data-id="sound"]')?.setAttribute('opacity', f > 0 ? 1 : 0);
  setText(q('[data-id="freq"]'), f > 0 ? `${f} Hz` : '');
  const vol = extra.volume ?? 0;
  const ang = (-135 + vol * 270) * (Math.PI / 180);
  const vk = q('[data-id="volKnob"]');
  if (vk) { vk.setAttribute('x2', (298 + Math.sin(ang) * 6).toFixed(2)); vk.setAttribute('y2', (170 - Math.cos(ang) * 6).toFixed(2)); }
  // DAC
  for (const pin of [25, 26]) { const v = snap?.dac?.[pin]; setText(q(`[data-id="dac${pin}"]`), v == null ? '' : `${((v / 255) * 3.3).toFixed(2)} V`); }
  // Analog, Temperatur
  const pv = extra.poti ?? 0.5;
  const pa = (-135 + pv * 270) * (Math.PI / 180);
  const pk = q('[data-id="potiKnob"]');
  if (pk) { pk.setAttribute('x2', (567 + Math.sin(pa) * 17).toFixed(2)); pk.setAttribute('y2', (345 - Math.cos(pa) * 17).toFixed(2)); }
  setText(q('[data-id="temp"]'), extra.temp != null ? `${Number(extra.temp).toFixed(1).replace('.', ',')} °C` : '');
  // LCD
  const lcd = snap?.lcd;
  const light = lcd ? lcd.light : (board.backlight === 'prg' ? 0 : 1);
  // Das Auge empfindet PWM-Licht nicht linear: 25 % Tastgrad wirken etwa halb so hell (Gamma ≈ 2,2).
  const seen = light > 0 ? Math.pow(Math.min(1, light), 1 / 2.2) : 0;
  q('[data-id="lcdScreen"]')?.setAttribute('fill', mix('#070a22', '#3552ff', seen));
  q('[data-id="lcdHalo"]')?.setAttribute('opacity', seen.toFixed(3));
  // ohne Licht sind die Zeichen nur schwach zu erahnen
  const ink = mix('#1d2766', '#ffffff', seen);
  const cells = q('[data-id="lcdCells"]');
  if (cells) { if (seen > 0.55) cells.setAttribute('filter', `url(#espLcdInk${uid})`); else cells.removeAttribute('filter'); }
  const showText = lcd && lcd.ready && lcd.on;
  for (let i = 0; i < 32; i++) {
    const r = i >> 4; const c = i & 15;
    const code = showText ? lcd.lines[r][c] : 32;
    const g = lcdGlyph(code);
    const te = q(`[data-lcd="${i}"]`);
    const ce = q(`[data-lcdcg="${i}"]`);
    const bg = q(`[data-lcdbg="${i}"]`);
    // ohne init(): obere Zeile voller Kästchen wie beim echten Display
    if (bg) bg.setAttribute('opacity', lcd && !lcd.ready && r === 0 && snap ? '0.35' : '0.05');
    if (te) { setText(te, g === null ? '' : g); te.setAttribute('fill', ink); }
    if (ce) {
      const key = g === null ? `${code & 7}:${(lcd.cg || []).slice((code & 7) * 8, (code & 7) * 8 + 8).join(',')}:${ink}` : '';
      if (ce.dataset.key !== key) {
        ce.dataset.key = key;
        ce.innerHTML = g === null ? cgRects(lcd.cg, code & 7, ink) : '';
      }
    }
  }
  const cur = q('[data-id="lcdCursor"]');
  if (cur) {
    const cc = showText && lcd.cursor;
    cur.setAttribute('opacity', cc ? 1 : 0);
    cur.classList.toggle('esp-blink', !!(cc && lcd.cursor.blink));
    if (cc) {
      cur.setAttribute('x', (LCD.x + lcd.cursor.col * CELL_W + 0.6).toFixed(2));
      cur.setAttribute('y', (LCD.y + lcd.cursor.row * CELL_H + (lcd.cursor.blink && !lcd.cursor.line ? 1 : CELL_H - 5)).toFixed(2));
      cur.setAttribute('height', lcd.cursor.blink && !lcd.cursor.line ? (CELL_H - 2).toFixed(2) : '3');
      cur.setAttribute('fill', ink);
    }
  }
}

function cgRects(cg, n, ink) {
  const pw = (CELL_W - 3.2) / 5;
  const ph = (CELL_H - 6) / 8;
  let s = '';
  for (let row = 0; row < 8; row++) {
    const bits = (cg || [])[n * 8 + row] || 0;
    for (let col = 0; col < 5; col++) if (bits & (16 >> col)) s += `<rect x="${(col * pw).toFixed(2)}" y="${(row * ph).toFixed(2)}" width="${(pw - 0.4).toFixed(2)}" height="${(ph - 0.4).toFixed(2)}" fill="${ink}"/>`;
  }
  return s;
}
function setText(el, s) { if (el && el.textContent !== s) el.textContent = s; }
function mix(a, b, f) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a); const y = p(b);
  const k = Math.max(0, Math.min(1, f));
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}
