// ==================== SPS-LABOR: ANLAGE (Bild und Bedienung) ====================
//
// Die Anlage neben der Ablaufkette (Physik: plant-core.js). Taster drücken geht immer, auch während die
// Steuerung läuft; aufbauen (Elemente aus der Leiste, ziehen, antippen → Eigenschaften) geht, solange
// sie steht. Taster und Sensoren hängen über ihr Symbol an der Zuordnungstabelle.

import { folderOptions } from './plant-library.js';
import { hmiVarsOf, hmiAddVars } from './hmi-core.js';
import { mountPlantLibrary, plantStore, builtinEntries, pickPlcFiles, plcEntry, readAs, loadImg, toPng } from './plant-library-ui.js';
import { dialDigits, dialValue, dialTurn, PLANT_MATERIALS, PLANT_EXAMPLES, MAT_COLOR, imgOk, plantSvg, plantDefault, plantSymbols, plantRename, symbolAlias, cylinderSetStroke, plantSpawn, plantRemoveBody, plantIsInternal, plantSetInternal, plantHoldBody, plantDropBody, plantSize, lcdDims, lcdNames, plantSetPoti, potiMax, ANALOG_MAX, plantHoldTemp } from './plant-core.js';
import { spsWalk, spsIsStep, spsInsertIo, spsNextAddr } from './lab-core.js';
import { h, field, svgPoint, zoomScrollOffset } from './labs.js';

const PALETTE = [
  ['button', '🔘 Taster', 'Taster oder Schalter – Schließer, Öffner oder rastend (Kontaktart in der Zuordnungstabelle), wahlweise beleuchtet'],
  ['lamp', '💡 Lampe', 'Meldeleuchte an einem Ausgang'],
  ['conveyor', '➡ Band', 'Förderband: vorwärts und (wahlweise) rückwärts über Ausgänge'],
  ['cylinder', '⇥ Zylinder', 'Zylinder ein- oder doppeltwirkend, mit Endlagensensoren'],
  ['object', '▣ Objekt', 'Werkstück (beweglich) oder feste Fläche (Tisch, Wand)'],
  ['sensor', '◉ Sensor', 'Lichtschranke oder Näherungsschalter, wahlweise nur für einen Werkstoff'],
  ['creator', '⊕ Erzeuger', 'Legt Werkstücke nach – bei einem Signal oder im Takt'],
  ['destroyer', '⊗ Vernichter', 'Werkstücke verschwinden hier (Behälter, Ende der Anlage)'],
  ['gate', '⇤ Tor', 'Schiebetor mit Motor (auf/zu), Endlagen und Druckleiste'],
  ['tank', '🛢 Behälter', 'Behälter mit Zuläufen, Ablass, Heizung, Rührwerk, Füllstandsmeldern und Füllstand als Analogwert'],
  ['poti', '🎚 Poti', 'Poti / Schieberegler: Analogwert 0 … 27648 (wie %IW4) – im Lauf ziehen; mit 🔌 Hardware das echte Poti am Board'],
  ['dial', '🔢 Zahlensteller', 'Zahl einstellen wie am BCD-Steller, z. B. die Nummer des Werkstückträgers (statt RFID-Chip): Ziffer oben/unten antippen oder ⌨'],
  ['temp', '🌡 Temperatur', 'Temperatursensor (Anzeige, wie der LM75 am Board): im Lauf gedrückt halten = Finger drauf; mit 🔌 Hardware der echte Wert'],
  ['leds', '▮ LEDs / 7-Seg', '8 LEDs Q0.0 … Q0.7 wie am Board – mit dem DIP-Schalter als 7-Segment-Ziffer (a = Q0.0 … g = Q0.6, Punkt = Q0.7)'],
  ['lcd', '📟 LCD', 'LC-Display 16 × 2 wie am ESP32-Board: Text mit Werten aus der Steuerung, z. B. Besucher: {iAnzahl}'],
  ['image', '🖼 Bild', 'Bild (.svg, .png, .bmp, .jpg) als festes Teil, Fläche oder Werkzeug – z. B. aus PLC-Lab'],
];

// ---------- Bilder (img/plateImg als data:-URL, siehe plant-core.js) ----------
const IMG_MAX_LEN = 1_500_000; // Zeichen der data:-URL

/** Datei wählen → { src, ratio: Höhe/Breite } oder null. BMP: Weiß wird durchsichtig (Hintergrund wie in PLC-Lab). */
function chooseImage() {
  return new Promise((resolve, reject) => {
    const inp = h('input', { type: 'file', accept: '.svg,.png,.bmp,.jpg,.jpeg,.gif,.webp,image/*', style: { display: 'none' } });
    inp.onchange = async () => {
      const f = inp.files?.[0];
      inp.remove();
      if (!f) { resolve(null); return; }
      try {
        const svg = /\.svg$/i.test(f.name) || f.type === 'image/svg+xml';
        let out;
        if (svg) {
          const text = await readAs(f, 'readAsText');
          const src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(text)))}`;
          const im = await loadImg(src);
          out = { src, ratio: im.naturalWidth ? im.naturalHeight / im.naturalWidth : 1 };
        } else {
          out = await toPng(await readAs(f, 'readAsDataURL'), /\.bmp$/i.test(f.name) || f.type === 'image/bmp');
        }
        if (out.src.length > IMG_MAX_LEN) throw new Error('Bild zu groß (höchstens etwa 1 MB)');
        resolve(out);
      } catch (err) { reject(err); }
    };
    document.body.append(inp);
    inp.click();
  });
}

const NEW = {
  button: () => ({ in: '' }),
  lamp: () => ({ out: '', color: 'yellow' }),
  conveyor: () => ({ w: 8, out: '', speed: 3 }),
  cylinder: () => ({ dir: 'right', stroke: 4, speed: 4, out: '' }),
  object: () => ({ w: 1.5, h: 1.5, material: 'plastic' }),
  sensor: () => ({ w: 0.3, h: 2, in: '', kind: 'light', material: '' }),
  creator: () => ({ out: '', every: 0, object: { w: 1.5, h: 1.5, material: 'plastic' } }),
  destroyer: () => ({ w: 2, h: 2 }),
  tank: () => ({ w: 11, h: 14, in1: '', in2: '', drain: '', heat: '', stir: '', reset: '', empty: '', mid: '', full: '', temp: '', level: '', levelMax: 27648, rate: 0.05, drainRate: 0.1 }),
  poti: () => ({ w: 5, in: '', value: 0 }),
  dial: () => ({ in: '', digits: 2, value: 1 }),
  temp: () => ({ in: '', ambient: 22, h: 5 }),
  leds: () => ({ byte: 'QB0', mode: 'bar' }),
  lcd: () => ({ cols: 16, rows: 2, lines: ['Hallo!', ''], color: 'green' }),
  gate: () => ({ w: 6, h: 3, travel: 5, speed: 2, open: '', close: '', isOpen: '', isClosed: '', bar: '' }),
};

/**
 * Anlage in `host`. ctx: { getSt, changed, pressed, ioByName, openPop, closePop, teacher, say, running, uid, onPress }.
 * Liefert { render(world, vars) }.
 */
export function mountPlant(host, ctx) {
  const { getSt, changed, pressed, ioByName, openPop, closePop, teacher, say, uid } = ctx;
  const plant = () => getSt().plant;
  // Stift-Editor: Die Anlage wird dort nur bedient (Taster, Werkstücke), mit keinem Werkzeug umgebaut – aufgebaut wird
  // sie im Modul-Editor bzw. in der normalen Ansicht (Feedback 2026-12-07/08: in der Klassenarbeit verschoben Finger
  // und Maus die Teile). Im Vollbild hängt das Labor an der Seite: dann über den Platzhalter im Blatt nachsehen.
  const operateOnly = () => !!(placeholder?.parentNode || host).closest?.('.ink-overlay');
  const canEdit = () => !ctx.running() && (teacher || !plant()?.locked) && !operateOnly();
  let world = null;
  // Zahlensteller: eingestellte Werte – bleiben über ⏹/▶ stehen (nur auf diesem Gerät, nicht im Dokument)
  const dial = {};
  let vars = {};
  let sel = null;       // gewähltes Element (id) – oder mehrere (Array) bei Strg-Klick bzw. Gruppe
  const selList = () => (Array.isArray(sel) ? sel : sel ? [sel] : []);
  /** Mit Gruppe: alle Mitglieder der Gruppen der gewählten Elemente. */
  const withGroups = (ids) => {
    const items = plant()?.items || [];
    const groups = new Set(items.filter((x) => ids.includes(x.id) && x.group).map((x) => x.group));
    return items.filter((x) => ids.includes(x.id) || (x.group && groups.has(x.group))).map((x) => x.id);
  };
  const setSel = (ids) => { const l = withGroups(ids); sel = l.length > 1 ? l : l[0] || null; };

  const bar = h('div', { class: 'lab-row plant-bar' });
  const stage = h('div', { class: 'plant-stage' });
  host.append(bar, stage);
  // Werkzeug im Stift-Editor gewechselt: Leiste und Bild neu (Aufbauen an/aus)
  host.addEventListener('lab-refresh', () => { if (plant()) render(); else renderBar(); });

  // ---------- Zeichnen (plantSvg in plant-core.js – dasselbe Bild wie im Druck) ----------
  function svg() {
    return plantSvg(plant(), { world, vars, io: getSt().io || [], pressed, edit: canEdit(), sel, cls: true, dial, hw: ctx.hwInputs?.() || null });
  }

  // ---------- Zoom (nur Ansicht: nicht im Dokument, nicht im Druck) ----------
  // view.z: Vergrößerung (1 = ganze Anlage eingepasst). Vergrößert wird das Bild selbst größer, die Bühne
  // scrollt (Bildlaufleisten; auf freier Fläche ziehen bzw. zwei Finger verschieben den Ausschnitt).
  const ZMIN = 1;
  const ZMAX = 8;
  const view = { z: 1 };
  let base = null; // Größe des eingepassten Bilds (Layoutpixel), gemessen bei 100 %
  /** Verkleinertes Blatt (Stift-Editor: transform): Bildschirm- in Layoutpixel. */
  const pxScale = () => { const r = stage.getBoundingClientRect(); return (r.width / (stage.offsetWidth || r.width || 1)) || 1; };
  /** Eingepasste Größe messen (Bild kurz ohne Zoom). */
  function measure() {
    const svgEl = stage.querySelector('svg');
    if (!svgEl) return null;
    const keep = [stage.scrollLeft, stage.scrollTop];
    stage.classList.remove('plant-zoomed');
    stage.style.height = '';
    svgEl.style.width = '';
    svgEl.style.height = '';
    const m = { w: svgEl.clientWidth || svgEl.getBoundingClientRect().width / pxScale(), h: svgEl.clientHeight || svgEl.getBoundingClientRect().height / pxScale() };
    applySize();
    [stage.scrollLeft, stage.scrollTop] = keep;
    return m.w > 0 && m.h > 0 ? m : null;
  }
  /** Größe des Bilds nach dem Zoom (nach jedem Neuzeichnen). */
  function applySize() {
    const svgEl = stage.querySelector('svg');
    const zoomed = view.z > 1.001 && !!base;
    stage.classList.toggle('plant-zoomed', zoomed);
    // Im Blatt behält die Bühne die Höhe des eingepassten Bilds (im Vollbild gibt sie das Fenster vor)
    stage.style.height = zoomed && !(isFull() && ctx.fullEl?.classList.contains('sps-root')) ? `${Math.ceil(base.h) + 2}px` : '';
    if (!svgEl) return;
    svgEl.style.width = zoomed ? `${base.w * view.z}px` : '';
    svgEl.style.height = zoomed ? `${base.h * view.z}px` : '';
  }
  /** Zoomen um den Bildschirmpunkt (cx, cy) – sonst um die Mitte der Bühne; er bleibt, wo er ist. */
  function zoomTo(z, cx, cy) {
    const old = view.z;
    const next = Math.max(ZMIN, Math.min(ZMAX, z));
    if (Math.abs(next - old) < 1e-4) return;
    if (old <= 1.001 || !base) base = measure();
    if (!base) return;
    const r = stage.getBoundingClientRect();
    const k = pxScale();
    const x = cx === undefined ? stage.clientWidth / 2 : (cx - r.left) / k;
    const y = cy === undefined ? stage.clientHeight / 2 : (cy - r.top) / k;
    const left = zoomScrollOffset(stage.scrollLeft, x, old, next);
    const top = zoomScrollOffset(stage.scrollTop, y, old, next);
    view.z = next;
    applySize();
    stage.scrollLeft = Math.max(0, left);
    stage.scrollTop = Math.max(0, top);
    renderZoom();
  }
  const fit = () => { view.z = 1; applySize(); stage.scrollLeft = 0; stage.scrollTop = 0; renderZoom(); };
  function paintStage() {
    if (!plant()) return;
    const keep = [stage.scrollLeft, stage.scrollTop];
    stage.innerHTML = svg();
    applySize();
    if (view.z > 1.001) [stage.scrollLeft, stage.scrollTop] = keep;
  }
  // Fenster ändert die Breite (Vollbild, Trennlinie, Drehen): eingepasste Größe neu messen
  let lastW = 0;
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => {
    const w = host.clientWidth;
    if (Math.abs(w - lastW) < 1) return;
    lastW = w;
    if (view.z > 1.001) { base = measure() || base; applySize(); }
  }).observe(host);
  // Knöpfe (in der Anlagenleiste, auch im Lauf und für Schüler)
  const zoomBox = h('span', { class: 'lab-zoom plant-zoom' });
  function renderZoom() {
    zoomBox.replaceChildren(
      h('button', { type: 'button', class: 'lab-mini', title: 'Verkleinern (Strg + Mausrad)', disabled: view.z <= 1.001, onclick: () => zoomTo(view.z / 1.25) }, '−'),
      h('button', { type: 'button', class: 'lab-mini lab-zoom-pct', title: 'Ganze Anlage zeigen (Einpassen)', onclick: fit }, `${Math.round(view.z * 100)} %`),
      h('button', { type: 'button', class: 'lab-mini', title: 'Vergrößern (Strg + Mausrad, zwei Finger auseinander) – Ausschnitt verschieben: auf freier Fläche ziehen bzw. mit zwei Fingern', disabled: view.z >= ZMAX, onclick: () => zoomTo(view.z * 1.25) }, '+'));
  }
  /** ⛶ Vollbild – steht in der Leiste mit ▶ Start des Labors (der Gastgeber holt ihn mit fullButton()). */
  const fullButton = () => (ctx.fullEl ? h('button', { type: 'button', class: `lab-btn${isFull() ? ' lab-on' : ''}`, title: isFull() ? 'Vollbild beenden (Esc)' : 'Vollbild – Labor über den ganzen Bildschirm (Tafel, Beamer)', onclick: toggleFull }, isFull() ? '✕ Vollbild' : '⛶ Vollbild') : null);

  // ---------- Vollbild: das ganze Labor (Kette, Anlage, Tabelle) ----------
  const isFull = () => !!ctx.fullEl?.classList.contains('sps-full');
  let placeholder = null; // Platz im Blatt, solange das Labor im Vollbild direkt an der Seite hängt
  let fullWatch = 0;
  function setFull(on) {
    const el = ctx.fullEl;
    if (!el) return;
    // In der Vorgabe (Dialog): Der Dialog wird bildschirmfüllend, das Labor bleibt darin – Übernehmen/Abbrechen sichtbar.
    const dlg = el.closest('.lab-dialog');
    if (dlg) dlg.classList.toggle('lab-dialog-full', on);
    // Verkleinertes Blatt (Stift-Editor: transform) hielte „position: fixed“ fest – darum an die Seite hängen
    else if (on && !placeholder && el.parentNode) {
      placeholder = document.createComment('sps-full');
      el.parentNode.insertBefore(placeholder, el);
      document.body.appendChild(el);
    } else if (!on && placeholder) {
      placeholder.parentNode?.insertBefore(el, placeholder);
      placeholder.remove();
      placeholder = null;
    }
    el.classList.toggle('sps-full', on);
    if (!on) el.classList.remove('sps-fs-touch');
    // Verschwindet das Blatt (Stift-Editor über die Tab-Leiste geschlossen), darf das Labor nicht als Fläche über
    // allem an der Seite hängen bleiben.
    clearInterval(fullWatch);
    if (on) {
      fullWatch = setInterval(() => {
        if (!placeholder || placeholder.isConnected) return;
        clearInterval(fullWatch);
        placeholder = null;
        el.remove();
        el.classList.remove('sps-full', 'sps-fs-touch');
        document.documentElement.classList.remove('sps-full-open');
      }, 500);
    }
    document.documentElement.classList.toggle('sps-full-open', on);
    renderZoom();
    ctx.onFull?.(on); // Leiste des Labors: Knopf zeigt „✕ Vollbild“
  }
  function toggleFull() {
    const el = ctx.fullEl;
    if (!el) return;
    const doc = document;
    if (isFull()) {
      setFull(false);
      if (doc.fullscreenElement || doc.webkitFullscreenElement) { try { const r = (doc.exitFullscreen || doc.webkitExitFullscreen)?.call(doc); r?.catch?.(() => {}); } catch (_) { /* schon zu */ } }
      return;
    }
    // Echter Vollbildmodus, wo es geht; sonst (iPad) füllt das Labor das Fenster
    setFull(true);
    const fsEl = el.closest('.lab-overlay') || el; // im Vorgabe-Dialog: der ganze Dialog samt Knöpfen
    const req = fsEl.requestFullscreen || fsEl.webkitRequestFullscreen;
    try { const r = req?.call(fsEl); r?.catch?.(() => {}); } catch (_) { /* Fenster füllen reicht */ }
  }
  const onFsChange = () => {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    // iPad: Safari legt im Vollbild sein ✕ oben links über die Seite – dort Platz lassen (Feedback 2026-12-03).
    ctx.fullEl?.classList.toggle('sps-fs-touch', !!fs && fs === ctx.fullEl && navigator.maxTouchPoints > 1);
    if (!fs && isFull()) setFull(false);
  };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isFull()) setFull(false); });
  // Pfeiltasten (Aufbauen): Auswahl um 0,1 cm verschieben, mit Umschalt um 1 cm
  document.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!k || !canEdit() || !selList().length || !stage.isConnected || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable) return;
    e.preventDefault();
    const st = e.shiftKey ? 1 : 0.1;
    for (const x of plant().items || []) if (selList().includes(x.id)) { x.x = Math.round(((x.x || 0) + k[0] * st) * 100) / 100; x.y = Math.round(((x.y || 0) + k[1] * st) * 100) / 100; }
    changed();
  });

  function renderBar() {
    const p = plant();
    if (!p) {
      bar.replaceChildren(
        h('button', { type: 'button', class: 'lab-btn', title: 'Mitgelieferte, eigene und geteilte Anlagen – fehlende Einträge kommen in die Zuordnungstabelle', onclick: (e) => popLibrary(e) }, '📚 Anlage aus der Bibliothek'),
        h('button', { type: 'button', class: 'lab-btn', onclick: () => { getSt().plant = plantDefault(); changed(); } }, '🏭 Leere Anlage'),
        h('button', { type: 'button', class: 'lab-btn', title: 'PLC-Lab-Datei (.plclab, .plclabV4) einlesen – Bilder daneben und TIA-Variablentabelle (.xml) mit auswählen', onclick: importPlcLab }, '📂 PLC-Lab-Datei…'),
        h('span', { class: 'lab-hint', text: 'Anlage neben der Kette: Taster, Lampen, Bänder, Zylinder, Werkstücke, Sensoren (wie in PLC-Lab).' }));
      return;
    }
    const edit = canEdit();
    bar.replaceChildren(...[...(edit ? PALETTE.map(([type, label, title]) => h('button', { type: 'button', class: 'lab-mini', title, onclick: () => add(type) }, label)) : []),
      h('span', { style: { flex: '1' } }),
      zoomBox,
      edit ? h('button', { type: 'button', class: 'lab-mini', title: 'Größe der Anlage, festlegen, entfernen', onclick: (e) => popPlant(e) }, '⚙ Anlage') : null,
      !edit && ctx.running() ? h('span', { class: 'lab-hint', text: 'Aufbauen geht, wenn die Steuerung steht (⏹).' }) : null,
      !teacher && p.locked ? h('span', { title: 'Anlage vorgegeben', text: '🔒' }) : null].filter(Boolean));
  }

  function render(w = world, v = vars) {
    world = w;
    vars = v || {};
    renderBar();
    stage.hidden = !plant();
    renderZoom();
    paintStage();
  }

  /** Beispielanlage einsetzen; fehlende Symbole kommen in die Zuordnungstabelle. */
  // ---------- Bibliothek ----------
  // Eintrag: { title, description, data: { plant, io: [Zeilen der Tabelle], init?, steps?, back? } }.
  // Mitgeliefert (PLANT_EXAMPLES), eigene und geteilte (Gastgeber: window.lmPlantLibrary, sonst Browser).

  const store = () => plantStore(uid);
  const builtins = builtinEntries;

  /** Anlage (und auf Wunsch die Kette) aus dem Labor für die Bibliothek. */
  function entryData(withSteps) {
    const st = getSt();
    const used = new Set([...plantSymbols(st.plant).keys(), ...(st.init ? [st.init] : [])]);
    const rows = (st.io || []).filter((x) => withSteps || used.has(String(x.name ?? '').trim()))
      .map(({ id: _id, locked: _l, ...rest }) => rest);
    const plant = JSON.parse(JSON.stringify(st.plant));
    delete plant.locked;
    // HMI-Bild mit seinen Variablen: im SPS-Labor und im SPS-Labor Pro verwendbar
    const hmi = st.hmi ? JSON.parse(JSON.stringify(st.hmi)) : null;
    if (hmi) delete hmi.locked;
    return { plant, io: rows, ...(hmi ? { hmi, hmiVars: hmiVarsOf(st) } : {}), ...(st.init ? { init: st.init } : {}), ...(withSteps ? { steps: JSON.parse(JSON.stringify(st.steps || [])), back: st.back !== false } : {}) };
  }

  /**
   * Eintrag einsetzen: vorhandene Symbole nutzen (xSF1 für SF1), Fehlendes an seinem Platz in die Tabelle
   * (mit Adresse und Kontaktart aus dem Eintrag, sonst der nächsten freien), Anlage ersetzen.
   */
  function useEntry(entry, withSteps = false) {
    const st = getSt();
    const io = (st.io ||= []);
    const data = entry.data || {};
    const map = {};
    for (const row of data.io || []) {
      const have = symbolAlias(row.name, io.filter((x) => x.kind === row.kind).map((x) => x.name));
      if (have) { map[row.name] = have; continue; }
      const taken = io.some((x) => x.addr && x.addr === row.addr);
      const { addr: _a, ...rest } = row;
      spsInsertIo(io, { ...rest, id: uid('io'), ...(row.kind === 'tim' ? {} : { addr: row.addr && !taken ? row.addr : spsNextAddr(io, row.kind) }) });
    }
    st.plant = JSON.parse(JSON.stringify(data.plant));
    for (const [from, to] of Object.entries(map)) if (from !== to) plantRename(st.plant, from, to);
    if (data.hmi && (!st.hmi?.items?.length || confirm('Zur Anlage gehört ein HMI-Bild. Das jetzige HMI-Bild ersetzen?'))) {
      st.hmi = JSON.parse(JSON.stringify(data.hmi));
      for (const it of st.hmi.items || []) for (const k of ['var', 'lamp']) if (map[it[k]]) it[k] = map[it[k]];
      hmiAddVars(st, (data.hmiVars || []).map((v) => ({ ...v, name: map[v.name] || v.name })), { uid, insertMem: (x) => spsInsertIo(io, { id: uid('io'), addr: spsNextAddr(io, 'mem'), ...x }) });
    }
    if (data.init) st.init = map[data.init] || data.init;
    if (withSteps && Array.isArray(data.steps)) {
      // Namen in der Kette wie in der Tabelle (z. B. SF1 → xSF1)
      const swap = (src) => String(src ?? '').replace(/[A-Za-z_ÄÖÜäöüß][A-Za-z0-9_ÄÖÜäöüß]*/g, (w) => (map[w] && map[w] !== w ? map[w] : w));
      st.steps = JSON.parse(JSON.stringify(data.steps));
      spsWalk(st.steps, (el) => {
        el.trans = swap(el.trans);
        if (spsIsStep(el)) for (const x of el.actions || []) { x.var = swap(x.var); x.cond = swap(x.cond); }
        else for (const br of el.branches || []) br.trans = swap(br.trans);
      });
      if (data.back === false) st.back = false; else delete st.back;
    }
    changed();
    const used = Object.entries(map).filter(([x, y]) => x !== y);
    say(`🏭 „${entry.title}“ eingesetzt${used.length ? ` – vorhandene Symbole verwendet: ${used.map(([x, y]) => `${y} für ${x}`).join(', ')}` : ''}.`);
  }

  /**
   * 📂 PLC-Lab: .plclab-Datei (Anlage + Symbole), dazu wahlweise die Bilder daneben (Boerdel.bmp …) und eine
   * TIA-Variablentabelle (.xml) – alles zusammen auswählen. Nur .xml: Symbole in die Zuordnungstabelle.
   */
  function importPlcLab() {
    pickPlcFiles(say, async ({ labs, images, rows }) => {
      if (!labs.length) {
        if (!rows.length) { say('⚠️ Keine .plclab-Datei und keine Symbole gefunden.'); return; }
        useRows(rows);
        return;
      }
      const en = await plcEntry(labs[0], images, rows);
      if (plant() && !confirm(`Die jetzige Anlage durch „${en.title}“ ersetzen?`)) return;
      useEntry(en);
      if (en.notes.length) say(`🏭 PLC-Lab: ${en.notes.join(' · ')}`);
    });
  }
  /** Nur Symbole (Variablentabelle): fehlende Zeilen in die Zuordnungstabelle, vorhandene behalten. */
  function useRows(rows) {
    const io = (getSt().io ||= []);
    let added = 0;
    for (const row of rows) {
      if (io.some((x) => String(x.name ?? '').trim() === row.name)) continue;
      spsInsertIo(io, { ...row, id: uid('io') });
      added++;
    }
    changed();
    say(`📋 ${added} Symbol${added === 1 ? '' : 'e'} in die Zuordnungstabelle übernommen.`);
  }

  /** 📚 Bibliothek: mitgeliefert, meine Anlagen in Ordnern, geteilte (plant-library-ui.js). */
  function popLibrary(e) {
    let withSteps = false;
    const body = h('div', {});
    openPop(e, '📚 Bibliothek der Anlagen',
      h('label', { class: 'lab-check', title: 'Nur bei Einträgen, die eine Kette enthalten' }, h('input', { type: 'checkbox', onchange: (ev) => { withSteps = ev.target.checked; } }), ' Schrittkette mit übernehmen (falls gespeichert)'),
      body);
    mountPlantLibrary(body, { lib: store(), say, uid, onUse: (x) => {
      if (plant() && !confirm(`Die jetzige Anlage durch „${x.title}“ ersetzen?`)) return;
      useEntry(x, withSteps);
      closePop();
    } });
  }

  /** Die jetzige Anlage in der Bibliothek ablegen (neu oder über eine eigene gleichen Namens). */
  async function popSave(e) {
    const lib = store();
    if (!lib) { say('Die Bibliothek gibt es für Lehrkräfte (angemeldet).'); return; }
    let mine = [];
    try { mine = (await lib.list()).filter((x) => x.own); } catch (_) { /* dann neu */ }
    const title = field('', () => {}, { size: 24, placeholder: 'Name, z. B. Torsteuerung' });
    const desc = h('textarea', { rows: 2, placeholder: 'Kurze Beschreibung (optional)', style: { width: '100%' } });
    const steps = h('input', { type: 'checkbox' });
    const shared = h('input', { type: 'checkbox' });
    let folders = [];
    try { folders = lib.folders ? await lib.folders() : []; } catch (_) { /* oben */ }
    const folderSel = h('select', {}, h('option', { value: '' }, '– oben –'), ...folderOptions(folders).map((f) => h('option', { value: f.id }, `${'  '.repeat(f.depth)}${f.name}`)));
    openPop(e, '📚 In der Bibliothek ablegen',
      row('Name', title), desc, folders.length ? row('Ordner', folderSel) : null,
      h('label', { class: 'lab-check', title: 'z. B. als Lehrerlösung – sonst nur Anlage und ihre Einträge der Zuordnungstabelle' }, steps, ' Schrittkette mitspeichern'),
      lib.share ? h('label', { class: 'lab-check' }, shared, ' für alle Lehrkräfte dieses Servers sichtbar') : null,
      h('div', { class: 'lab-row' }, h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: async () => {
        const t = title.value.trim();
        if (!t) { title.focus(); return; }
        const same = mine.find((x) => x.title === t && (x.folderId || '') === folderSel.value);
        if (same && !confirm(`„${t}“ gibt es schon in deiner Bibliothek – überschreiben?`)) return;
        try {
          await lib.save({ ...(same ? { id: same.id } : {}), title: t, description: desc.value.trim(), data: entryData(steps.checked), folderId: folderSel.value, ...(lib.share ? { shared: shared.checked } : {}) });
          say(`📚 „${t}“ liegt in der Bibliothek.`);
          closePop();
        } catch (err) { say(`⚠️ ${err.message || err}`); }
      } }, 'Ablegen')));
    title.focus();
  }

  // ---------- Aufbauen ----------
  async function addImage() {
    let pic;
    try { pic = await chooseImage(); } catch (err) { say(`⚠️ ${err.message || err}`); return; }
    if (!pic) return;
    const w = 4;
    add('object', { w, h: Math.round(w * pic.ratio * 100) / 100, fixed: true, deco: true, img: pic.src, material: 'metal' });
    say('Bild als Fläche ohne Widerstand eingefügt – antippen: feststehend, Hindernis, Werkstück oder „Fährt mit“ einem Zylinder (Werkzeug).');
  }

  function add(type, init) {
    if (type === 'image' && !init) { addImage(); return; }
    const p = plant();
    const n = p.items.length;
    const it = { id: uid('p'), type, x: 1 + (n % 4) * 5, y: 1 + (Math.floor(n / 4) % 3) * 3.5, ...(init || NEW[type]()) };
    p.items.push(it);
    sel = it.id;
    changed();
    if (!init) say('Neues Element oben links – ziehen zum Platzieren, antippen für die Eigenschaften.');
  }
  const names = (kinds) => (getSt().io || []).filter((x) => kinds.includes(x.kind) && x.name).map((x) => String(x.name).trim());
  const pick = (value, kinds, onSet, none = '–') => h('select', { onchange: (e) => onSet(e.target.value) },
    h('option', { value: '', selected: !value }, none),
    ...names(kinds).map((n) => h('option', { value: n, selected: value === n }, n)),
    ...(value && !names(kinds).includes(value) ? [h('option', { value, selected: true }, `${value} (nicht in der Tabelle)`)] : []));
  /** Wie pick, dazu die Merker der Anlage (z. B. „klemmung“ = Ventil ODER Testtaster). */
  const pickInt = (value, kinds, onSet, none) => {
    const own = [...new Set((plant().internal || []).map((n) => String(n).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
    if (!own.length) return pick(value, kinds, onSet, none);
    const opt = (n) => h('option', { value: n, selected: value === n }, n);
    const known = [...names(kinds), ...own];
    return h('select', { onchange: (e) => onSet(e.target.value) }, h('option', { value: '', selected: !value }, none),
      h('optgroup', { label: 'Zuordnungstabelle' }, ...names(kinds).map(opt)), h('optgroup', { label: 'Merker der Anlage' }, ...own.map(opt)),
      ...(value && !known.includes(value) ? [h('option', { value, selected: true }, `${value} (nicht in der Tabelle)`)] : []));
  };
  const numF = (value, onSet, attrs = {}) => field(String(value ?? ''), (v) => { const n = parseFloat(String(v).replace(',', '.')); if (Number.isFinite(n)) onSet(n); }, { size: 4, inputmode: 'decimal', ...attrs });
  const row = (label, ...kids) => h('div', { class: 'lab-row' }, h('span', { class: 'plant-lbl', text: label }), ...kids);
  const set = (it, key) => (v) => { if (v === '' || v === undefined) delete it[key]; else it[key] = v; changed(); };
  const matSel = (value, onSet, all) => h('select', { onchange: (e) => onSet(e.target.value) },
    ...(all ? [h('option', { value: '', selected: !value }, all)] : []),
    ...PLANT_MATERIALS.map(([k, l]) => h('option', { value: k, selected: value === k }, l)));

  /** Nummer eintippen: große Zifferntasten (Stift, Finger, Maus) und ein Feld für die Tastatur. */
  function popDial(e, it) {
    const n = dialDigits(it);
    let fresh = true; // die erste Ziffer ersetzt die alte Zahl
    const inp = h('input', { type: 'text', inputmode: 'none', autocomplete: 'off', maxlength: String(n), value: String(dialValue(it, dial)), class: 'plant-dial-input', 'aria-label': it.label || it.in || 'Nummer' });
    const ok = () => { const v = parseInt(inp.value, 10); if (Number.isFinite(v)) dial[it.id] = dialValue({ ...it, value: v }); closePop(); render(); };
    const key = (c) => { inp.value = c === '⌫' ? (fresh ? '' : inp.value.slice(0, -1)) : ((fresh ? '' : inp.value) + c).slice(0, n); fresh = false; };
    inp.addEventListener('input', () => { inp.value = inp.value.replace(/\D/g, '').slice(0, n); fresh = false; });
    inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') ok(); });
    openPop(e, it.label || it.in || 'Nummer', inp, h('div', { class: 'plant-dial-keys' },
      ...['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0'].map((c) => h('button', { type: 'button', class: 'lab-btn', title: c === '⌫' ? 'Ziffer löschen' : c, onclick: () => key(c) }, c)),
      h('button', { type: 'button', class: 'lab-btn lab-btn-primary', onclick: ok }, 'OK')));
    inp.select();
  }

  /**
   * Bild-Zeile: wählen, Weiß durchsichtig, Seitenverhältnis, entfernen. key: 'img' bzw. 'plateImg';
   * fit(ratio): Kasten an das Bild anpassen (Höhe/Breite).
   */
  const imgRow = (label, obj, key, fit) => {
    const has = imgOk(obj[key]);
    const redo = () => { changed(); closePop(); };
    const choose = async () => {
      try {
        const pic = await chooseImage();
        if (!pic) return;
        obj[key] = pic.src;
        fit?.(pic.ratio);
        redo();
      } catch (err) { say(`⚠️ ${err.message || err}`); }
    };
    return row(label,
      h('button', { type: 'button', class: 'lab-mini', title: '.svg, .png, .bmp, .jpg – wird ins Dokument eingebettet', onclick: choose }, has ? '🖼 anderes Bild…' : '🖼 Bild wählen…'),
      has && !/^data:image\/svg/.test(obj[key]) ? h('button', { type: 'button', class: 'lab-mini', title: 'Fast weiße Pixel durchsichtig machen (Hintergrund)', onclick: async () => { try { obj[key] = (await toPng(obj[key], true)).src; redo(); } catch (err) { say(`⚠️ ${err.message || err}`); } } }, 'Weiß → durchsichtig') : null,
      has && fit ? h('button', { type: 'button', class: 'lab-mini', title: 'Kasten auf das Seitenverhältnis des Bilds bringen', onclick: async () => { try { const im = await loadImg(obj[key]); fit(im.naturalHeight / (im.naturalWidth || 1)); redo(); } catch (err) { say(`⚠️ ${err.message || err}`); } } }, '⤢ Verhältnis') : null,
      has ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Bild entfernen', onclick: () => { delete obj[key]; redo(); } }, '✕') : null);
  };
  const r2 = (v) => Math.round(v * 100) / 100;

  /** Vom Bauteil zu seinem Zylinder – der ist oft unsichtbar und von Bauteilen verdeckt. */
  function driveBtn(it, e) {
    const d = it.mount ? (plant().items || []).find((x) => x.id === it.mount && x.type === 'cylinder') : null;
    return d ? h('button', { type: 'button', class: 'lab-mini', title: 'Einstellungen dieses Zylinders (Signale, Klemmung, Hub …)', onclick: () => { sel = d.id; render(); popItem(d, e); } }, '⚙ Zylinder') : null;
  }
  function popItem(it, e) {
    const p = plant();
    const title = (PALETTE.find((x) => x[0] === it.type) || [])[1] || it.type;
    const rows = [];
    const sizeRow = () => row('Größe', numF(it.w, set(it, 'w')), ' × ', numF(it.h, set(it, 'h')));
    switch (it.type) {
      case 'button':
        rows.push(row('Eingang', pick(it.in, ['in'], set(it, 'in'))),
          h('div', { class: 'lab-hint', text: 'Schließer, Öffner oder rastend: Kontaktart in der Zuordnungstabelle.' }),
          row('Leuchte', pick(it.lamp, ['out', 'mem'], set(it, 'lamp'), 'ohne')),
          row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 10 })));
        break;
      case 'lamp':
        rows.push(row('Ausgang', pick(it.out, ['out', 'mem'], set(it, 'out'))),
          h('label', { class: 'lab-check', title: 'Helligkeit aus dem Wert des Ausgangs: 0 … 27648 = 0 … 100 % (z. B. PWM %QW4)' },
            h('input', { type: 'checkbox', checked: !!it.dim, onchange: (ev) => set(it, 'dim')(ev.target.checked || '') }), ' dimmbar (Analogwert, z. B. PWM %QW4)'),
          row('Farbe', h('select', { onchange: (ev) => set(it, 'color')(ev.target.value) }, ...[['yellow', 'gelb'], ['red', 'rot'], ['green', 'grün'], ['blue', 'blau'], ['white', 'weiß']].map(([k, l]) => h('option', { value: k, selected: it.color === k }, l)))),
          row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 10 })));
        break;
      case 'conveyor':
        rows.push(row('Vorwärts', pick(it.out, ['out', 'mem'], set(it, 'out'))), row('Rückwärts', pick(it.rev, ['out', 'mem'], set(it, 'rev'), 'ohne')),
          row('Länge', numF(it.w, set(it, 'w'))), row('Tempo', numF(it.speed, set(it, 'speed')), ' E/s'),
          row('Laufrichtung', h('select', { title: 'Draufsicht: Band als Fläche, Teile darauf fahren in diese Richtung', onchange: (ev) => set(it, 'dir')(ev.target.value) },
            ...[['', 'Seitenansicht (Oberkante)'], ['down', '↓ Draufsicht'], ['up', '↑ Draufsicht'], ['right', '→ Draufsicht'], ['left', '← Draufsicht']].map(([k, l]) => h('option', { value: k, selected: (it.dir || '') === k }, l)))),
          it.dir ? row('Breite', numF(it.h ?? 3, set(it, 'h')), ' (quer zur Länge: Höhe im Bild)') : null);
        break;
      case 'cylinder':
        rows.push(row('Richtung', h('select', { onchange: (ev) => set(it, 'dir')(ev.target.value) }, ...[['right', '→ rechts'], ['left', '← links'], ['up', '↑ oben'], ['down', '↓ unten']].map(([k, l]) => h('option', { value: k, selected: (it.dir || 'right') === k }, l)))),
          row('Ausfahren', pick(it.out, ['out', 'mem'], set(it, 'out'))),
          row('Einfahren', pick(it.ret, ['out', 'mem'], set(it, 'ret'), 'Feder (einfachwirkend)')),
          row('Klemmung lösen', pickInt(it.clamp, ['out', 'mem'], set(it, 'clamp'), 'ohne Klemmung')),
          it.clamp ? h('div', { class: 'lab-hint', text: 'Mechanische Arretierung: Der Zylinder fährt nur, solange dieses Signal 1 ist – sonst bleibt er stehen.' }) : null,
          row('Endlage aus', pick(it.ext, ['in'], set(it, 'ext'), 'ohne')), row('Endlage ein', pick(it.home, ['in'], set(it, 'home'), 'ohne')),
          row('Hub', numF(it.stroke, (v) => { cylinderSetStroke(it, v); changed(); }), ' Tempo ', numF(it.speed, set(it, 'speed'))),
          h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!it.startExt, onchange: (ev) => set(it, 'startExt')(ev.target.checked || '') }), ' Grundstellung ausgefahren'),
          h('label', { class: 'lab-check', title: 'Endlagensensoren (Punkte mit Namen) auf der anderen Seite; der Name des Zylinders weicht auf die freie Seite aus' }, h('input', { type: 'checkbox', checked: it.labelSide === 'flip', onchange: (ev) => set(it, 'labelSide')(ev.target.checked ? 'flip' : '') }), ' Endlagensensoren auf der anderen Seite'),
          h('label', { class: 'lab-check', title: 'z. B. Prüf- oder Presszylinder, der von oben wirkt (Draufsicht)' }, h('input', { type: 'checkbox', checked: !!it.ghost, onchange: (ev) => set(it, 'ghost')(ev.target.checked || '') }), ' wirkt nicht auf Teile'),
          row('Druck erreicht', pick(it.press, ['in'], set(it, 'press'), 'ohne'), ' nach ', numF(it.pressDelay ?? 2, set(it, 'pressDelay')), ' s'),
          row('Platte', numF(it.plate ?? 1.6, set(it, 'plate'), { title: 'quer zur Stange' }), ' × ', numF(it.plateThick ?? 0.4, set(it, 'plateThick'), { title: 'längs der Stange' }), ' (quer × längs)'),
          imgRow('Platte als Bild', it, 'plateImg', (ratio) => { const pl = it.plate ?? 1.6; it.plateThick = r2(/^(up|down)$/.test(it.dir) ? pl * ratio : pl / ratio); }),
          row('Fährt mit', h('select', { title: 'Sitzt auf einem anderen Zylinder und fährt mit ihm', onchange: (ev) => set(it, 'mount')(ev.target.value) },
            h('option', { value: '', selected: !it.mount }, '– fest –'),
            ...(plant().items || []).filter((x) => x.type === 'cylinder' && x.id !== it.id).map((x) => h('option', { value: x.id, selected: it.mount === x.id }, x.label || x.out || x.id))), driveBtn(it, e)));
        break;
      case 'gate':
        rows.push(row('Motor auf', pick(it.open, ['out', 'mem'], set(it, 'open'))), row('Motor zu', pick(it.close, ['out', 'mem'], set(it, 'close'))),
          row('Endlage auf', pick(it.isOpen, ['in'], set(it, 'isOpen'), 'ohne')), row('Endlage zu', pick(it.isClosed, ['in'], set(it, 'isClosed'), 'ohne')),
          row('Druckleiste', pick(it.bar, ['in'], set(it, 'bar'), 'ohne')),
          h('div', { class: 'lab-hint', text: 'Öffner (z. B. Endlagen, Druckleiste) stellst du in der Zuordnungstabelle ein.' }),
          sizeRow(), row('Weg', numF(it.travel, set(it, 'travel')), ' Tempo ', numF(it.speed, set(it, 'speed'))),
          h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: it.start === 'open', onchange: (ev) => set(it, 'start')(ev.target.checked ? 'open' : '') }), ' zu Beginn offen'));
        break;
      case 'object':
        rows.push(sizeRow(), h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!it.fixed, onchange: (ev) => set(it, 'fixed')(ev.target.checked || '') }), ' feststehend (Tisch, Wand, Rutsche)'),
          row('Werkstoff', matSel(it.material, set(it, 'material'))),
          row('Form', h('select', { onchange: (ev) => set(it, 'shape')(ev.target.value === 'box' ? '' : ev.target.value) }, h('option', { value: 'box', selected: it.shape !== 'round' }, 'eckig'), h('option', { value: 'round', selected: it.shape === 'round' }, 'rund'))),
          row('Farbe', h('input', { type: 'color', value: it.color || MAT_COLOR[it.material] || '#f59e0b', onchange: (ev) => set(it, 'color')(ev.target.value) })),
          row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 12 })),
          it.fixed ? h('label', { class: 'lab-check', title: 'Teile fahren darüber (z. B. Prüfstation, Bedienfeld)' }, h('input', { type: 'checkbox', checked: !!it.deco, onchange: (ev) => set(it, 'deco')(ev.target.checked || '') }), ' nur Fläche (kein Hindernis)') : null,
          !it.fixed ? h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: it.look === 'rim', onchange: (ev) => set(it, 'look')(ev.target.checked ? 'rim' : '') }), ' als Felge zeichnen') : null,
          it.fixed ? h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: it.look === 'wall', onchange: (ev) => set(it, 'look')(ev.target.checked ? 'wall' : '') }), ' als Mauer zeichnen')
            : h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!it.pick, onchange: (ev) => set(it, 'pick')(ev.target.checked || '') }), ' im Lauf antippen = entnehmen'),
          imgRow('Bild', it, 'img', (ratio) => { it.h = r2((it.w ?? 1.5) * ratio); }),
          it.fixed ? row('Fährt mit', h('select', { title: 'Sitzt an einem Zylinder und fährt mit ihm (z. B. Werkzeug als Bild)', onchange: (ev) => set(it, 'mount')(ev.target.value) },
            h('option', { value: '', selected: !it.mount }, '– fest –'),
            ...(p.items || []).filter((x) => x.type === 'cylinder').map((x) => h('option', { value: x.id, selected: it.mount === x.id }, x.label || x.out || x.id))), driveBtn(it, e)) : null);
        break;
      case 'sensor':
        rows.push(row('Eingang', pick(it.in, ['in'], set(it, 'in'))),
          row('Art', h('select', { onchange: (ev) => set(it, 'kind')(ev.target.value) }, h('option', { value: 'light', selected: it.kind !== 'prox' }, 'Lichtschranke'), h('option', { value: 'prox', selected: it.kind === 'prox' }, 'Näherungsschalter'))),
          row('Erkennt', matSel(it.material, set(it, 'material'), 'alle Werkstoffe')),
          h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!it.nc, onchange: (ev) => set(it, 'nc')(ev.target.checked || '') }), ' Öffner (meldet 1, solange nichts da ist)'),
          sizeRow());
        break;
      case 'creator': {
        const o = (it.object ||= { w: 1.5, h: 1.5, material: 'plastic' });
        const setO = (k) => (v) => { if (v === '') delete o[k]; else o[k] = v; changed(); };
        rows.push(row('Signal', pick(it.out, ['out', 'mem', 'in'], set(it, 'out'), 'keins')),
          row('Takt', numF(it.every || 0, set(it, 'every')), ' s (0 = nur bei Signal)'),
          row('Teil', numF(o.w, setO('w')), ' × ', numF(o.h, setO('h')), ' ', matSel(o.material, setO('material'))),
          row('Farbe', h('input', { type: 'color', value: o.color || MAT_COLOR[o.material] || '#f59e0b', onchange: (ev) => setO('color')(ev.target.value) })),
          imgRow('Teil als Bild', o, 'img', (ratio) => { o.h = r2((o.w ?? 1.5) * ratio); }),
          h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!it.manual, onchange: (ev) => set(it, 'manual')(ev.target.checked || '') }), ' im Lauf antippen = einlegen'),
          h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!o.pick, onchange: (ev) => setO('pick')(ev.target.checked || '') }), ' Teile lassen sich entnehmen'),
          row('Ablegen bei', numF(it.place?.x ?? '', (v) => { it.place = { ...(it.place || { y: it.y || 0 }), x: v }; changed(); }, { placeholder: 'x' }), ' ',
            numF(it.place?.y ?? '', (v) => { it.place = { ...(it.place || { x: it.x || 0 }), y: v }; changed(); }, { placeholder: 'y' }),
            h('button', { type: 'button', class: 'lab-mini', title: 'Wieder unter dem Trichter', onclick: () => { delete it.place; changed(); } }, '↺')));
        break;
      }
      case 'tank':
        rows.push(row('Zulauf 1', pick(it.in1, ['out', 'mem'], set(it, 'in1'), 'ohne')), row('Zulauf 2', pick(it.in2, ['out', 'mem'], set(it, 'in2'), 'ohne')),
          row('Ablass', pick(it.drain, ['out', 'mem'], set(it, 'drain'), 'ohne')), row('Heizung', pick(it.heat, ['out', 'mem'], set(it, 'heat'), 'ohne')),
          row('Rührwerk', pick(it.stir, ['out', 'mem'], set(it, 'stir'), 'ohne')),
          row('Zurücksetzen', pickInt(it.reset, ['in', 'out', 'mem'], set(it, 'reset'), 'ohne'), h('span', { class: 'lab-hint', text: ' sofort wie beim Start, z. B. für einen Taster im HMI' })),
          row('Leer', pick(it.empty, ['in'], set(it, 'empty'), 'ohne')),
          row('Niveau', pick(it.mid, ['in'], set(it, 'mid'), 'ohne'), ' bei ', numF(Math.round((it.midAt ?? 0.5) * 100), (v) => set(it, 'midAt')(Math.max(0, Math.min(100, v)) / 100)), ' %'),
          row('Voll', pick(it.full, ['in'], set(it, 'full'), 'ohne'), ' bei ', numF(Math.round((it.fullAt ?? 0.95) * 100), (v) => set(it, 'fullAt')(Math.max(0, Math.min(100, v)) / 100)), ' %'),
          row('Temperatur', pick(it.temp, ['in'], set(it, 'temp'), 'ohne'), ' ab ', numF(it.tempTarget ?? 60, set(it, 'tempTarget')), ' °C'),
          row('Füllstand', pick(it.level, ['in'], set(it, 'level'), 'ohne'), ' 0 … ', numF(it.levelMax ?? 27648, set(it, 'levelMax')), ' (Analogwert)'),
          row('Zulauf', numF(Math.round((it.rate ?? 0.05) * 1000) / 10, (v) => set(it, 'rate')(Math.max(0, v) / 100)), ' %/s · Ablass ', numF(Math.round((it.drainRate ?? 0.1) * 1000) / 10, (v) => set(it, 'drainRate')(Math.max(0, v) / 100)), ' %/s'),
          row('Heizen', numF(it.heatRate ?? 5, set(it, 'heatRate')), ' K/s'),
          h('div', { class: 'lab-hint', text: 'Voll mit 0 (Öffner) stellst du in der Zuordnungstabelle ein. Der Füllstand kommt als Zahl, z. B. iFuellstand >= 6912 für 25 %.' }),
          sizeRow(), row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 12 })));
        break;
      case 'destroyer':
        rows.push(sizeRow());
        break;
      case 'temp':
        rows.push(row('Eingang', pick(it.in, ['in'], set(it, 'in'))),
          row('Raum', numF(it.ambient ?? 22, set(it, 'ambient')), ' °C · Finger ', numF(it.finger ?? 34, set(it, 'finger')), ' °C'),
          row('Skala', numF(it.min ?? 0, set(it, 'min')), ' … ', numF(it.max ?? 50, set(it, 'max')), ' °C · Höhe ', numF(it.h ?? 5, (v) => set(it, 'h')(Math.max(3, v)))),
          row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 12 })),
          h('div', { class: 'lab-hint', text: 'Ein Messwert, kein Bedienelement: Im Lauf gedrückt halten = Finger drauf (wird langsam wärmer), loslassen = kühlt ab. Mit 🔌 Hardware zeigt er den LM75 am Board (Eingang %IW64, REAL in °C).' }));
        break;
      case 'leds':
        rows.push(row('Ausgänge', h('select', { onchange: (ev) => set(it, 'byte')(ev.target.value) }, ...[0, 1, 2].map((b) => h('option', { value: `QB${b}`, selected: (it.byte || 'QB0') === `QB${b}` }, `Q${b}.0 … Q${b}.7`)))),
          row('Anzeige', h('select', { onchange: (ev) => set(it, 'mode')(ev.target.value) }, h('option', { value: 'bar', selected: it.mode !== 'seg7' }, '8 LEDs'), h('option', { value: 'seg7', selected: it.mode === 'seg7' }, '7-Segment-Ziffer'))),
          row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 12 })),
          h('div', { class: 'lab-hint', text: 'Wie am Board: 8 LEDs (Q0.7 links … Q0.0 rechts) oder – DIP-Schalter, auch im Lauf antippen – eine Ziffer mit a = Q0.0, b = Q0.1 … g = Q0.6, Punkt = Q0.7. Die Ausgänge brauchen diese Adressen in der Zuordnungstabelle.' }));
        break;
      case 'dial':
        rows.push(row('Eingang', pick(it.in, ['in'], set(it, 'in'))),
          row('Stellen', h('select', { onchange: (ev) => { it.digits = Number(ev.target.value); delete it.w; changed(); } }, ...[1, 2, 3, 4].map((k) => h('option', { value: String(k), selected: dialDigits(it) === k }, `${k} (0 … ${10 ** k - 1})`)))),
          row('Start', numF(it.value ?? 0, (v) => { delete dial[it.id]; set(it, 'value')(dialValue({ ...it, value: v })); })),
          row('Größe', numF(plantSize(it).w, set(it, 'w')), ' × ', numF(plantSize(it).h, set(it, 'h'))),
          row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 14, placeholder: it.in || '' })),
          h('div', { class: 'lab-hint', text: 'Liefert die eingestellte Zahl (Datentyp INT, z. B. %IW20 oder %MW32) – etwa die Nummer des Werkstückträgers, die in der echten Anlage der RFID-Leser liest. Bedienen: Ziffer oben antippen = größer, unten = kleiner, Tastenfeld rechts = Nummer eintippen. Die Zahl bleibt bei ⏹ Stopp stehen.' }));
        break;
      case 'poti':
        rows.push(row('Eingang', pick(it.in, ['in'], set(it, 'in'))),
          row('Bereich', '0 … ', numF(it.max ?? ANALOG_MAX, (v) => set(it, 'max')(v > 0 && v !== ANALOG_MAX ? v : '')), ' ', field(it.unit ?? '', set(it, 'unit'), { size: 4, placeholder: 'Einheit' })),
          row('Start', numF(Math.round((it.value ?? 0) * 100 / potiMax(it)), (v) => set(it, 'value')(Math.max(0, Math.min(100, v)) * potiMax(it) / 100)), ' %'),
          row('Länge', numF(it.w ?? 5, (v) => set(it, 'w')(Math.max(2, v)))),
          row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 12 })),
          h('div', { class: 'lab-hint', text: 'Liefert 0 … 27648 (= 100 %, wie eine S7-Analogbaugruppe) – Eingang z. B. %IW4; oder einen eigenen Bereich, z. B. 0 … 50 °C für die Temperatur %IW64. Im Lauf am Regler ziehen; mit 🔌 Hardware gilt der Wert vom Board (Poti GPIO 34, LM75).' }));
        break;
      case 'lcd': {
        const [cols, nrows] = lcdDims(it);
        const known = new Set(names(['in', 'out', 'mem']).map((n) => n.toLowerCase()));
        const setLine = (k) => (v) => { it.lines = Array.from({ length: Math.max(nrows, (it.lines || []).length) }, (_, j) => (j === k ? v : it.lines?.[j] ?? '')); changed(); };
        for (let k = 0; k < nrows; k++) {
          const inp = field(it.lines?.[k] ?? '', setLine(k), { size: 24, placeholder: k ? '' : 'z. B. Besucher: {iAnzahl}' });
          const add = h('select', { title: 'Wert aus der Zuordnungstabelle einsetzen', onchange: (ev) => {
            const n = ev.target.value;
            ev.target.value = '';
            if (!n) return;
            inp.value += `{${n}}`;
            inp.dispatchEvent(new Event('change'));
          } }, h('option', { value: '' }, '+ Wert'), ...names(['in', 'out', 'mem']).map((n) => h('option', { value: n }, n)));
          rows.push(row(`Zeile ${k + 1}`, inp, add));
        }
        const unknown = (it.lines || []).slice(0, nrows).flatMap((l) => lcdNames(l)).filter((n, i, l) => l.indexOf(n) === i && !known.has(n.toLowerCase()) && !plantIsInternal(p, n));
        if (unknown.length) rows.push(h('div', { class: 'lab-hint', style: { color: '#b45309' }, text: `Nicht in der Zuordnungstabelle: ${unknown.join(', ')} – zeigt 0.` }));
        rows.push(h('div', { class: 'lab-hint', text: `{Name} Wert · {Name:4} rechtsbündig in 4 Stellen · {Name:5.1} mit einer Nachkommastelle · {Name?Störung:Betrieb} Text je nach Signal. Höchstens ${cols} Zeichen je Zeile.` }),
          row('Größe', h('select', { onchange: (ev) => { const [c, r] = ev.target.value.split('x').map(Number); it.cols = c; it.rows = r; changed(); closePop(); } },
            ...[[16, 2], [20, 4], [8, 2]].map(([c, r]) => h('option', { value: `${c}x${r}`, selected: cols === c && nrows === r }, `${c} × ${r}${c === 16 && r === 2 ? ' (ESP32-Board)' : ''}`)))),
          row('Farbe', h('select', { onchange: (ev) => set(it, 'color')(ev.target.value) }, h('option', { value: 'green', selected: it.color !== 'blue' }, 'grün, dunkle Schrift'), h('option', { value: 'blue', selected: it.color === 'blue' }, 'blau, helle Schrift'))),
          h('label', { class: 'lab-check', title: 'Mit 🔌 Hardware (Firmware LM-ESP32 ab Version 7) steht derselbe Text auf dem LC-Display am Board – vom ersten LCD der Anlage.' },
            h('input', { type: 'checkbox', checked: !it.noHw, onchange: (ev) => set(it, 'noHw')(ev.target.checked ? '' : true) }), ' auch am ESP32-Board zeigen (🔌 Hardware)'),
          row('Beschriftung', field(it.label ?? '', set(it, 'label'), { size: 12 })));
        break;
      }
      default: break;
    }
    const many = selList().length > 1;
    rows.push(h('div', { class: 'lab-row' },
      many && selList().some((id) => p.items.find((x) => x.id === id && !x.group)) || (many && new Set(p.items.filter((x) => selList().includes(x.id)).map((x) => x.group)).size > 1)
        ? h('button', { type: 'button', class: 'lab-mini', title: 'Die gewählten Elemente werden zusammen gewählt und verschoben', onclick: () => { const g = uid('g'); for (const x of p.items) if (selList().includes(x.id)) x.group = g; changed(); closePop(); say(`🔗 ${selList().length} Elemente gruppiert.`); } }, `🔗 Gruppieren (${selList().length})`) : null,
      it.group ? h('button', { type: 'button', class: 'lab-mini', title: 'Gruppe auflösen', onclick: () => { const g = it.group; for (const x of p.items) if (x.group === g) delete x.group; sel = it.id; changed(); closePop(); } }, '⛓ Gruppe lösen') : null,
      h('button', { type: 'button', class: 'lab-mini', onclick: () => { const c = { ...JSON.parse(JSON.stringify(it)), id: uid('p'), x: (it.x || 0) + 1, y: (it.y || 0) + 1 }; delete c.group; p.items.push(c); sel = c.id; changed(); closePop(); } }, '⧉ Verdoppeln'),
      h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => { p.items = p.items.filter((x) => x !== it); sel = null; changed(); closePop(); } }, '✕ Entfernen')));
    openPop(e, title, ...rows);
  }

  function popPlant(e) {
    popPlant.last = e;
    const p = plant();
    openPop(e, '🏭 Anlage',
      row('Größe', numF(p.w, (v) => { p.w = Math.max(6, Math.min(60, v)); changed(); }), ' × ', numF(p.h, (v) => { p.h = Math.max(4, Math.min(40, v)); changed(); }), ' Einheiten'),
      row('Ansicht', h('select', { title: 'Draufsicht: keine Schwerkraft, Bänder als Flächen mit Laufrichtung', onchange: (ev) => { if (ev.target.value) p.view = ev.target.value; else delete p.view; changed(); } },
        h('option', { value: '', selected: p.view !== 'top' }, 'Seitenansicht (mit Schwerkraft)'), h('option', { value: 'top', selected: p.view === 'top' }, 'Draufsicht'))),
      ...symbolRows(),
      teacher ? h('label', { class: 'lab-check' }, h('input', { type: 'checkbox', checked: !!p.locked, onchange: (ev) => { if (ev.target.checked) p.locked = true; else delete p.locked; changed(); } }), ' 🔒 Für Schüler fest (sie bedienen sie nur)') : null,
      h('div', { class: 'lab-row' },
        store() ? h('button', { type: 'button', class: 'lab-mini', onclick: () => popSave(e) }, '📚 In der Bibliothek ablegen') : null,
        h('button', { type: 'button', class: 'lab-mini', onclick: () => popLibrary(e) }, '📚 Andere Anlage einsetzen'),
        h('button', { type: 'button', class: 'lab-mini', title: 'PLC-Lab-Datei (.plclab, .plclabV4) einlesen – Bilder daneben und TIA-Variablentabelle (.xml) mit auswählen', onclick: () => { closePop(); importPlcLab(); } }, '📂 PLC-Lab-Datei…')),
      h('div', { class: 'lab-row' }, h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => {
        if (!confirm('Die ganze Anlage entfernen?')) return;
        delete getSt().plant;
        changed();
        closePop();
      } }, '✕ Anlage entfernen')));
  }

  /** Namen, die die Ablaufkette verwendet (Transitionen, Bedingungen, Aktorvariablen). */
  function chainNames() {
    const set = new Set();
    const add = (src) => { for (const m of String(src ?? '').matchAll(/[A-Za-z_ÄÖÜäöüß][A-Za-z0-9_ÄÖÜäöüß]*/g)) set.add(m[0]); };
    spsWalk(getSt().steps, (el) => {
      if (spsIsStep(el)) { add(el.trans); for (const a of el.actions || []) { add(a.var); add(a.cond); } } else { add(el.trans); for (const b of el.branches || []) add(b.trans); }
    });
    return set;
  }
  /**
   * Symbole der Anlage mit Auswahl (für alle Elemente zugleich umstellen). ⚠: kommt in der Kette nicht vor –
   * z. B. SF1 in der Anlage, xSF1 in der Kette. „Auf x-Namen umstellen“ macht das für alle passenden.
   */
  function symbolRows() {
    const p = plant();
    const syms = plantSymbols(p);
    if (!syms.size) return [];
    const inChain = chainNames();
    const io = getSt().io || [];
    const kinds = (k) => (k === 'in' ? ['in'] : k === 'out' ? ['out', 'mem'] : ['in', 'out', 'mem']);
    const fixes = [...syms.entries()].map(([n, s]) => [n, symbolAlias(`x${n}`, io.filter((x) => kinds(s.kind).includes(x.kind)).map((x) => x.name))])
      .filter(([n, to]) => to && to !== n && !inChain.has(n) && inChain.has(to));
    return [
      h('div', { class: 'lab-label', text: 'Symbole der Anlage' }),
      ...[...syms.entries()].map(([n, s]) => row(`${inChain.has(n) ? '' : '⚠ '}${n}`,
        pick(n, kinds(s.kind), (v) => { if (v) { plantRename(p, n, v); changed(); popPlant.last && popPlant(popPlant.last); } }),
        h('span', { class: 'lab-hint', text: `${s.uses.length}×${inChain.has(n) ? '' : ' – nicht in der Kette'}` }))),
      fixes.length ? h('button', { type: 'button', class: 'lab-mini', title: fixes.map(([a, b]) => `${a} → ${b}`).join(', '), onclick: () => {
        for (const [a, b] of fixes) plantRename(p, a, b);
        changed();
        say(`Umgestellt: ${fixes.map(([a, b]) => `${a} → ${b}`).join(', ')}. Nicht mehr gebrauchte Zeilen in der Tabelle kannst du löschen (✕).`);
        closePop();
      } }, `Auf Namen der Kette umstellen (${fixes.map(([, b]) => b).join(', ')})`) : null,
    ].filter(Boolean);
  }

  // ---------- Zoomen mit Strg + Mausrad, zwei Fingern; Ausschnitt verschieben ----------
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return; // ohne Strg: Seite scrollt wie gewohnt
    if (!stage.querySelector('svg')) return;
    e.preventDefault();
    zoomTo(view.z * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
  }, { passive: false });
  const touches = new Map(); // pointerId → [clientX, clientY] (Finger)
  let pinch = null; // zwei Finger: Abstand, Mitte, Zoom und Punkt der Anlage beim Aufsetzen
  let pan = null; // Ausschnitt mit Maus/Stift/einem Finger auf freier Fläche verschieben
  function pinchStart() {
    const [a, b] = [...touches.values()];
    if (!stage.querySelector('svg')) return;
    if (view.z <= 1.001 || !base) base = measure();
    if (!base) return;
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const r = stage.getBoundingClientRect();
    const k = pxScale();
    // Punkt des Bilds (bei 100 %) unter der Fingermitte
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, z: view.z, px: (stage.scrollLeft + (mid[0] - r.left) / k) / view.z, py: (stage.scrollTop + (mid[1] - r.top) / k) / view.z };
    if (drag?.moved) changed();
    drag = null; // zweiter Finger: kein Ziehen eines Elements
    pan = null;
  }
  stage.addEventListener('pointerdown', (e) => {
    // Kein Finger mehr auf dem Glas (erster Finger einer neuen Berührung, Stift, Maus): alte Finger vergessen. Kam ein
    // Loslassen nicht an (iPad: Seite scrollte, Bild neu gezeichnet), galt sonst jeder neue Finger als zweiter –
    // Tippen wurde zum Zoomen, und Taster, „Werkstück einlegen“ & Co. reagierten nicht mehr (Feedback 2026-12-08).
    if (e.pointerType !== 'touch' || e.isPrimary) { touches.clear(); pinch = null; }
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    // Finger an der Bühne festhalten: Das Bild wird beim Zoomen neu gezeichnet, der Finger soll weiter ankommen
    try { stage.setPointerCapture?.(e.pointerId); } catch (_) { /* nachgestellte Ereignisse */ }
    if (touches.size === 2) { pinchStart(); e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  stage.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' && touches.has(e.pointerId)) touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && touches.size >= 2 && gesture) { e.preventDefault(); return; } // iPad: den Faktor liefert die Geste
    if (pinch && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      view.z = Math.max(ZMIN, Math.min(ZMAX, (pinch.z * d) / pinch.d));
      applySize();
      // Punkt unter der Fingermitte bleibt – auch wenn die Finger dabei wandern
      const r = stage.getBoundingClientRect();
      const k = pxScale();
      stage.scrollLeft = Math.max(0, pinch.px * view.z - (mid[0] - r.left) / k);
      stage.scrollTop = Math.max(0, pinch.py * view.z - (mid[1] - r.top) / k);
      renderZoom();
      e.preventDefault();
      return;
    }
    if (pan) {
      const k = pxScale();
      stage.scrollLeft = pan.sx - (e.clientX - pan.x) / k;
      stage.scrollTop = pan.sy - (e.clientY - pan.y) / k;
      if (Math.hypot(e.clientX - pan.x, e.clientY - pan.y) > 4) pan.moved = true;
    }
  });
  const touchEnd = (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    if (pan && pan.id === e.pointerId) {
      const p = pan;
      pan = null;
      if (!p.moved && canEdit()) { sel = null; render(); }
    }
  };
  stage.addEventListener('pointerup', touchEnd);
  stage.addEventListener('pointercancel', touchEnd);
  // iPad (Safari): zwei Finger als Geste mit Faktor – auch wenn der erste Finger schon scrollte und die Zeiger-Ereignisse
  // abbrachen (Feedback 2026-12-08: in der Schrittkette zoomte es nicht, nur Verschieben).
  let gesture = null;
  stage.addEventListener('gesturestart', (e) => {
    e.stopPropagation(); // kein preventDefault: Safari blieb sonst in der Geste hängen, ohne Klicks (siehe labs.js)
    if (!stage.querySelector('svg')) return;
    const r = stage.getBoundingClientRect();
    gesture = { z: view.z, x: Number.isFinite(e.clientX) ? e.clientX : r.left + r.width / 2, y: Number.isFinite(e.clientY) ? e.clientY : r.top + r.height / 2 };
    if (drag?.moved) changed();
    drag = null;
    pan = null;
  });
  stage.addEventListener('gesturechange', (e) => {
    e.stopPropagation();
    if (gesture && Number.isFinite(e.scale) && e.scale > 0) zoomTo(gesture.z * e.scale, gesture.x, gesture.y);
  });
  stage.addEventListener('gestureend', (e) => { e.stopPropagation(); gesture = null; });
  stage.addEventListener('lostpointercapture', (e) => { if (e.pointerType === 'touch') touchEnd(e); });

  // ---------- Werkstücke im Lauf: ziehen = verschieben, Kontextmenü (Rechtsklick, lange halten) = entnehmen ----------
  function bodyMenu(e, id) {
    openPop(e, 'Werkstück', h('button', { type: 'button', class: 'lab-mini lab-del', onclick: () => { if (world) plantRemoveBody(world, id); closePop(); render(); } }, '✕ Entnehmen'));
  }
  function startBodyDrag(e, id) {
    const svgEl = stage.querySelector('svg');
    const b = world?.bodies?.find((q) => q.id === id);
    if (!svgEl || !b || e.button === 2) return;
    const [px, py] = svgPoint(svgEl, e);
    const grab = { dx: px - b.x, dy: py - b.y, moved: false, x0: e.clientX, y0: e.clientY };
    // Lange halten ohne Bewegen (Finger): Kontextmenü
    const long = setTimeout(() => { if (!grab.moved) { finish(false); bodyMenu(e, id); } }, 600);
    const move = (ev) => {
      if (!grab.moved && Math.hypot(ev.clientX - grab.x0, ev.clientY - grab.y0) < 6) return;
      grab.moved = true;
      // Das Bild wird bei jedem Zeichnen neu aufgebaut: immer das jetzige SVG nehmen (das alte hängt nicht mehr im Dokument)
      const cur = stage.querySelector('svg');
      if (!cur) return;
      const [qx, qy] = svgPoint(cur, ev);
      if (!Number.isFinite(qx) || !Number.isFinite(qy)) return;
      plantHoldBody(world, id, qx - grab.dx, qy - grab.dy, plant(), vars); // hält an Band, Stopper, Teilen
      render();
    };
    const finish = (drop = true) => {
      clearTimeout(long);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (drop && grab.moved && world) plantDropBody(plant(), world, id, vars);
      render();
    };
    const up = () => finish(true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
  stage.addEventListener('contextmenu', (e) => {
    const body = e.target.closest?.('[data-body]');
    if (body && ctx.running() && world) { e.preventDefault(); bodyMenu(e, body.dataset.body); return; }
    // Aufbauen: Kontextmenü der Auswahl – Gruppieren, Gruppe auflösen, Auswahl aufheben
    if (!canEdit()) return;
    e.preventDefault();
    const g = e.target.closest?.('[data-pit]');
    if (g && !selList().includes(g.dataset.pit)) { setSel([g.dataset.pit]); render(); }
    groupMenu(e);
  });

  /** Kontextmenü (Aufbauen) für die Auswahl. */
  function groupMenu(e) {
    const p = plant();
    const chosen = (p?.items || []).filter((x) => selList().includes(x.id));
    const groups = new Set(chosen.map((x) => x.group).filter(Boolean));
    const canGroup = chosen.length > 1 && !(groups.size === 1 && chosen.every((x) => x.group));
    openPop(e, chosen.length ? `Auswahl (${chosen.length})` : 'Anlage',
      canGroup ? h('button', { type: 'button', class: 'lab-mini', onclick: () => { const id = uid('g'); for (const x of chosen) x.group = id; changed(); closePop(); say(`🔗 ${chosen.length} Elemente gruppiert.`); } }, `🔗 Gruppieren (${chosen.length})`) : null,
      groups.size ? h('button', { type: 'button', class: 'lab-mini', onclick: () => { for (const x of p.items) if (groups.has(x.group)) delete x.group; changed(); closePop(); } }, '⛓ Gruppe auflösen') : null,
      chosen.length ? h('button', { type: 'button', class: 'lab-mini', onclick: () => { sel = null; closePop(); render(); } }, 'Auswahl aufheben') : null,
      h('div', { class: 'lab-hint', text: 'Auswahl: Umschalt + Maus ziehen (Rahmen), Strg/⌘-Klick einzeln. Verschieben: ziehen (Umschalt: nur waagrecht/senkrecht) oder Pfeiltasten.' }));
  }

  // ---------- Aufbauen: Umschalt + ziehen = Auswahlrahmen ----------
  let band = null;
  function startBand(e, svgEl) {
    const [px, py] = svgPoint(svgEl, e);
    band = { x0: px, y0: py, x1: px, y1: py };
    stage.setPointerCapture?.(e.pointerId);
  }
  function paintBand() {
    const svgEl = stage.querySelector('svg');
    if (!svgEl || !band) return;
    svgEl.querySelector('.plant-band')?.remove();
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('class', 'plant-band');
    const x = Math.min(band.x0, band.x1); const y = Math.min(band.y0, band.y1);
    Object.entries({ x, y, width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0), fill: 'rgba(37,99,235,0.08)', stroke: '#2563eb', 'stroke-width': 0.05, 'stroke-dasharray': '0.2 0.12', 'pointer-events': 'none' }).forEach(([k, v]) => r.setAttribute(k, String(v)));
    svgEl.appendChild(r);
  }

  // ---------- Zeiger: Taster drücken, Elemente ziehen oder antippen ----------
  let drag = null;
  // Finger auf einem Werkstück im Lauf: ziehen statt scrollen. touch-action wirkt an SVG-Teilen nicht überall
  // (Chrome, Safari) – die Seite scrollte, das Ziehen brach nach der ersten Bewegung ab (iPad, Feedback 2026-12-08).
  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1 && e.cancelable && ctx.running() && world && e.target.closest?.('[data-body]')) e.preventDefault();
  }, { passive: false });
  /** Hinweis direkt an der Stelle (iPad: die Statuszeile liegt oft außer Sicht) und in der Statuszeile. */
  let tip = null;
  function tell(e, text) {
    say(text);
    tip?.remove();
    const t = document.createElement('div');
    t.className = 'plant-tip';
    t.textContent = text;
    t.style.left = `${Math.max(8, Math.min(window.innerWidth - 268, e.clientX - 130))}px`;
    t.style.top = `${Math.max(8, e.clientY - 64)}px`;
    document.body.appendChild(t);
    tip = t;
    setTimeout(() => { t.remove(); if (tip === t) tip = null; }, 3200);
  }
  stage.addEventListener('pointerdown', (e) => {
    const svgEl = stage.querySelector('svg');
    if (pinch && touches.size < 2) pinch = null; // hängengebliebene Zwei-Finger-Geste
    if (!svgEl || pinch) return;
    // Mittlere Maustaste: Ausschnitt verschieben
    if (e.button === 1 && view.z > 1.001) { e.preventDefault(); pan = { x: e.clientX, y: e.clientY, sx: stage.scrollLeft, sy: stage.scrollTop, id: e.pointerId }; stage.setPointerCapture?.(e.pointerId); return; }
    // Im Lauf: Werkstück einlegen (Erzeuger) oder entnehmen
    if (ctx.running() && world) {
      const cr = e.target.closest?.('[data-pcreate]');
      const body = e.target.closest?.('[data-body]');
      if (cr || body) {
        e.preventDefault();
        if (cr && !plantSpawn(plant(), world, cr.dataset.pcreate, vars)) tell(e, 'Dort liegt schon ein Werkstück – erst entnehmen (wegziehen) oder die Anlage arbeiten lassen.');
        if (body) startBodyDrag(e, body.dataset.body);
        // Beim Greifen nicht neu zeichnen: Das angetippte Element muss im Dokument bleiben, sonst erreicht der Touch
        // die Anlage nicht mehr (kein preventDefault → die Seite scrollt, das Ziehen bricht ab).
        else render();
        return;
      }
    }
    if (!ctx.running() && !canEdit() && e.target.closest?.('[data-pcreate]')) { tell(e, 'Werkstück einlegen geht, wenn die Steuerung läuft (▶ Start).'); return; }
    // DIP-Schalter der LED-Leiste: LEDs ↔ 7-Segment (wie am Board, auch im Lauf)
    const dip = !canEdit() && e.button !== 2 ? e.target.closest?.('[data-pdip]') : null;
    if (dip) {
      const it = (plant().items || []).find((x) => x.id === dip.dataset.pdip);
      if (!it) return;
      e.preventDefault();
      if (it.mode === 'seg7') delete it.mode; else it.mode = 'seg7';
      changed();
      render();
      return;
    }
    // Temperatursensor: gedrückt halten = Finger drauf
    const tmp = !canEdit() && e.button !== 2 ? e.target.closest?.('[data-ptemp]') : null;
    if (tmp) {
      const it = (plant().items || []).find((x) => x.id === tmp.dataset.ptemp);
      if (!it) return;
      if (ctx.hwInputs?.()?.has(String(it.in ?? '').trim())) { tell(e, 'Der Wert kommt vom LM75 am Board – Finger auf den echten Sensor halten.'); return; }
      if (!ctx.running() || !world) { tell(e, 'Finger auf den Sensor: im Lauf (▶ Start) gedrückt halten.'); return; }
      e.preventDefault();
      const w0 = world;
      plantHoldTemp(w0, it.id, true);
      render();
      const up = () => { plantHoldTemp(w0, it.id, false); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); render(); };
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      return;
    }
    // Zahlensteller: Ziffer oben/unten antippen bzw. Zifferntasten – auch bei stehender Steuerung
    const dl = !canEdit() && e.button !== 2 ? e.target.closest?.('[data-pdial]') : null;
    if (dl) {
      const it = (plant().items || []).find((x) => x.id === dl.dataset.pdial);
      if (!it) return;
      e.preventDefault();
      if (dl.dataset.key) { popDial(e, it); return; }
      dial[it.id] = dialTurn(it, dial, Number(dl.dataset.k), Number(dl.dataset.d));
      render();
      return;
    }
    // Poti: im Lauf ziehen – mit 🔌 Hardware zeigt es nur das echte Poti
    const pot = !canEdit() && e.button !== 2 ? e.target.closest?.('[data-ppoti]') : null;
    if (pot) {
      const it = (plant().items || []).find((x) => x.id === pot.dataset.ppoti);
      if (!it) return;
      if (ctx.hwInputs?.()?.has(String(it.in ?? '').trim())) { tell(e, 'Mit 🔌 Hardware gilt das Poti am Board – dort drehen.'); return; }
      if (!ctx.running() || !world) { tell(e, 'Das Poti stellst du im Lauf (▶ Start).'); return; }
      e.preventDefault();
      const w0 = world;
      w0.potiDrag = it.id; // beim Ziehen zeigt der Regler sofort die eigene Stellung (nicht erst nach dem nächsten Zyklus)
      const setFrom = (ev) => {
        const cur = stage.querySelector('svg'); // render() ersetzt das Bild – immer das aktuelle nehmen
        if (!cur) return;
        ev.preventDefault?.();
        const [px] = svgPoint(cur, ev);
        const { w } = plantSize(it);
        plantSetPoti(w0, it.id, (px - (it.x || 0) - 0.5) / Math.max(0.5, w - 1), potiMax(it));
        render();
      };
      setFrom(e);
      const up = () => { delete w0.potiDrag; window.removeEventListener('pointermove', setFrom); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); render(); };
      window.addEventListener('pointermove', setFrom);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      return;
    }
    const btn = e.target.closest?.('[data-pbtn]');
    if (btn && !canEdit()) {
      if (e.button === 2) return; // Rechtsklick: kein Tastendruck
      const it = (plant().items || []).find((x) => x.id === btn.dataset.pbtn);
      const io = ioByName(it?.[btn.dataset.pkey || 'in']);
      // Merker der Anlage (PLC-Lab „IM“, z. B. Jog-Taster): schaltet in der Anlage, nicht in der Tabelle
      if (!io && it && plantIsInternal(plant(), it.in)) {
        if (!ctx.running() || !world) { say('Dieser Taster wirkt im Lauf (▶ Start).'); return; }
        e.preventDefault();
        const nc = it.contact === 'NC';
        if (it.contact === 'latch') plantSetInternal(world, it.in, !(world.im || {})[String(it.in).trim()]);
        else {
          plantSetInternal(world, it.in, !nc);
          const up = () => { plantSetInternal(world, it.in, nc); render(); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
          window.addEventListener('pointerup', up);
          window.addEventListener('pointercancel', up);
        }
        render();
        return;
      }
      if (!io) { say('Dieser Taster hat noch keinen Eingang (antippen, wenn die Steuerung steht).'); return; }
      e.preventDefault();
      if (io.contact === 'latch') ctx.onPress(io, !pressed[io.id]);
      else {
        ctx.onPress(io, true);
        const up = () => { ctx.onPress(io, false); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
      }
      return;
    }
    if (e.button === 2) return; // rechte Maustaste: nur das Kontextmenü
    // Umschalt + ziehen (Aufbauen): Auswahlrahmen – auch über Elementen und Hintergrundbildern
    if (canEdit() && e.shiftKey && e.button === 0) { e.preventDefault(); startBand(e, svgEl); return; }
    const g = canEdit() ? e.target.closest?.('[data-pit]') : null;
    if (!g) {
      // Freie Fläche: vergrößert → Ausschnitt verschieben; sonst (Aufbauen) Auswahl aufheben
      if (view.z > 1.001) { pan = { x: e.clientX, y: e.clientY, sx: stage.scrollLeft, sy: stage.scrollTop, id: e.pointerId }; stage.setPointerCapture?.(e.pointerId); e.preventDefault(); return; }
      if (canEdit()) { sel = null; render(); }
      return;
    }
    const it = (plant().items || []).find((x) => x.id === g.dataset.pit);
    if (!it) return;
    e.preventDefault();
    // Strg/⌘-Klick: zur Auswahl hinzufügen bzw. herausnehmen (mit seiner Gruppe)
    if (e.ctrlKey || e.metaKey) {
      const cur = selList();
      const mine = withGroups([it.id]);
      setSel(cur.includes(it.id) ? cur.filter((id) => !mine.includes(id)) : [...cur, ...mine]);
      render();
      return;
    }
    if (!selList().includes(it.id)) setSel([it.id]);
    const [px, py] = svgPoint(svgEl, e);
    const moving = (plant().items || []).filter((x) => selList().includes(x.id));
    drag = { it, from: [px, py], at: moving.map((x) => [x, x.x || 0, x.y || 0]), moved: false, e };
    stage.setPointerCapture?.(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (band) {
      const [px, py] = svgPoint(stage.querySelector('svg'), e);
      band.x1 = px; band.y1 = py;
      paintBand();
      return;
    }
    if (!drag) return;
    const svgEl = stage.querySelector('svg');
    const [px, py] = svgPoint(svgEl, e);
    let dx = px - drag.from[0];
    let dy = py - drag.from[1];
    if (!drag.moved && Math.hypot(dx, dy) < 0.15) return;
    drag.moved = true;
    // Umschalt: nur waagrecht oder nur senkrecht
    if (e.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
    // Raster 0,1 für die Verschiebung (nicht für die Lage) – Abstände in der Gruppe bleiben
    const snap = (v) => Math.round(v * 10) / 10;
    for (const [x, x0, y0] of drag.at) { x.x = Math.round((x0 + snap(dx)) * 100) / 100; x.y = Math.round((y0 + snap(dy)) * 100) / 100; }
    stage.innerHTML = svg();
  });
  const end = (e) => {
    if (band) {
      const b = band;
      band = null;
      const x0 = Math.min(b.x0, b.x1); const x1 = Math.max(b.x0, b.x1); const y0 = Math.min(b.y0, b.y1); const y1 = Math.max(b.y0, b.y1);
      if (x1 - x0 > 0.1 || y1 - y0 > 0.1) {
        const inside = (plant().items || []).filter((it) => { const s = plantSize(it); return (it.x || 0) >= x0 && (it.y || 0) >= y0 && (it.x || 0) + s.w <= x1 && (it.y || 0) + s.h <= y1; }).map((it) => it.id);
        setSel(e.ctrlKey || e.metaKey ? [...selList(), ...inside] : inside);
        if (inside.length) say(`${selList().length} gewählt – Rechtsklick: Gruppieren.`);
      }
      render();
      return;
    }
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.moved) changed();
    else { render(); popItem(d.it, e); }
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', () => { if (drag?.moved) changed(); drag = null; });

  /** Neue Anlage beim Start: übernimmt die Stellung der Zahlensteller. */
  const attach = (w) => { if (w) w.dial = dial; return w; };
  return { render, fullButton, operateOnly, attach };
}
