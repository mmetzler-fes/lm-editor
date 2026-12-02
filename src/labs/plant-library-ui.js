// ==================== Bibliothek der Anlagen: Ansicht ====================
//
// Die Bibliothek des SPS-Labors als eigener Baustein: im Labor (plant-ui.js, „📚 Anlage aus der Bibliothek“,
// mit „Einsetzen“) und in LearningModules als eigener Menüpunkt „🏭 SPS-Anlagen“ (ohne Labor: Ansehen,
// Ordner pflegen, PLC-Lab-Dateien übernehmen). Ordner-Hilfen und Ablage im Browser: plant-library.js.

import { h } from './labs.js';
import { PLANT_EXAMPLES, plantSvg } from './plant-core.js';
import { plclabUnzip, plclabRead, plclabToSps, tagTableToIo } from '../import/plclab.js';
import { folderChildren, folderOptions, folderPath, folderSubtree, folderCount, localLibrary } from './plant-library.js';

// ---------- Bilder (img/plateImg als data:-URL, siehe plant-core.js) ----------
const IMG_MAX_PX = 800; // längste Seite – reicht für die Anlage und hält das Dokument klein

export const loadImg = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Bild lässt sich nicht lesen')); im.src = src; });
export const readAs = (file, how) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r[how](file); });

/** Rastergrafik neu als PNG (BMP kann der Druck nicht), verkleinert; white: fast weiße Pixel durchsichtig. */
export async function toPng(src, white) {
  const im = await loadImg(src);
  const k = Math.min(1, IMG_MAX_PX / Math.max(im.naturalWidth, im.naturalHeight, 1));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(im.naturalWidth * k));
  cv.height = Math.max(1, Math.round(im.naturalHeight * k));
  const c = cv.getContext('2d');
  c.drawImage(im, 0, 0, cv.width, cv.height);
  if (white) {
    const d = c.getImageData(0, 0, cv.width, cv.height);
    const a = d.data;
    for (let i = 0; i < a.length; i += 4) {
      const m = Math.min(a[i], a[i + 1], a[i + 2]);
      if (m >= 245) a[i + 3] = 0; else if (m > 230) a[i + 3] = Math.round((a[i + 3] * (245 - m)) / 15);
    }
    c.putImageData(d, 0, 0);
  }
  return { src: cv.toDataURL('image/png'), ratio: cv.height / cv.width };
}

// ---------- Ablage ----------

/** In LearningModules der Server (window.lmPlantLibrary, nur angemeldet), sonst dieser Browser. */
export function plantStore(uid) {
  const host = globalThis.lmPlantLibrary;
  if (host && (!host.available || host.available())) return host;
  if (host) return null; // LearningModules ohne Anmeldung (Schüler): keine eigene Bibliothek
  try { return localLibrary(localStorage, uid); } catch (_) { return null; }
}

/** Mitgelieferte Anlagen (PLANT_EXAMPLES) als Einträge der Bibliothek. */
export function builtinEntries() {
  return PLANT_EXAMPLES.map((ex) => ({
    id: `builtin:${ex.key}`, title: ex.label, builtin: true,
    data: { plant: ex.make(), io: ex.io.map(([kind, name, desc, contact, addr]) => ({ kind, name, desc, ...(kind === 'tim' ? {} : { addr: addr || '' }), ...(kind === 'in' ? { contact: contact || 'NO' } : {}) })), ...(ex.init ? { init: ex.init } : {}) },
  }));
}

// ---------- PLC-Lab ----------

/**
 * PLC-Lab-Dateien, Bilder daneben und TIA-Variablentabellen (.xml) auswählen lassen →
 * onPicked({ labs: [File], images: { Name: data-URL }, rows }).
 */
export function pickPlcFiles(say, onPicked) {
  const inp = h('input', { type: 'file', multiple: true, accept: '.plclab,.plclabV4,.xml,.bmp,.png,.jpg,.jpeg,.gif,.svg', style: { display: 'none' } });
  inp.addEventListener('change', async () => {
    const files = [...(inp.files || [])];
    inp.remove();
    if (!files.length) return;
    try {
      const images = {};
      for (const f of files.filter((x) => /\.(bmp|png|jpe?g|gif|svg)$/i.test(x.name))) {
        const url = await readAs(f, 'readAsDataURL');
        images[f.name] = /\.svg$/i.test(f.name) ? url : (await toPng(url, /\.bmp$/i.test(f.name))).src;
      }
      let rows = [];
      for (const f of files.filter((x) => /\.xml$/i.test(x.name))) rows = rows.concat(tagTableToIo(await f.text()));
      await onPicked({ labs: files.filter((f) => /\.plclab(v4)?$/i.test(f.name)), images, rows });
    } catch (err) { say(`⚠️ PLC-Lab: ${err.message || err}`); }
  });
  document.body.appendChild(inp);
  inp.click();
}

/** Eine .plclab-Datei → Eintrag der Bibliothek ({ title, description, data, notes }). */
export async function plcEntry(file, images, rows = []) {
  const r = plclabToSps(plclabRead(await plclabUnzip(new Uint8Array(await file.arrayBuffer()))), { images });
  for (const x of rows) {
    const have = r.io.find((y) => y.name === x.name);
    if (have) { if (x.addr) have.addr = x.addr; if (x.desc) have.desc = x.desc; } else r.io.push(x);
  }
  return { title: file.name.replace(/\.plclab(v4)?$/i, ''), description: r.notes.length ? `Aus PLC-Lab: ${r.notes.join(' · ')}` : 'Aus PLC-Lab', data: { plant: r.plant, io: r.io, ...(r.init ? { init: r.init } : {}) }, notes: r.notes };
}

// ---------- Ansicht ----------

const OPEN_KEY = 'lm_plant_lib_open';
const openSet = (() => { try { return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]')); } catch (_) { return new Set(); } })();
const keepOpen = () => { try { localStorage.setItem(OPEN_KEY, JSON.stringify([...openSet])); } catch (_) { /* egal */ } };

/**
 * Bibliothek in `host`. opts: { lib (Ablage, siehe plantStore), say, uid, onUse?(eintrag) – ohne: „👁 Ansehen“ statt
 * „Einsetzen“ (Bibliothek ohne Labor), wide? (ganze Seite statt Fenster) }. Liefert { refresh }.
 */
export function mountPlantLibrary(host, { lib, say = () => {}, onUse = null, wide = false } = {}) {
  const body = h('div', { class: `plant-lib${wide ? ' plant-lib-wide' : ''}` });
  let query = '';
  let shareImport = false;
  const shown = new Set(); // Einträge mit aufgeklappter Vorschau
  const search = h('input', { type: 'search', placeholder: '🔎 Suchen (Name, Beschreibung, Ordner)', style: { width: '100%' } });
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); paint(); });
  host.replaceChildren(search, body);
  let entries = [];
  let folders = [];
  let error = '';
  async function load() {
    error = '';
    if (lib) {
      try { entries = await lib.list(); } catch (err) { error = err.message || String(err); entries = []; }
      try { folders = lib.folders ? await lib.folders() : []; } catch (_) { folders = []; }
    }
    paint();
  }
  const act = async (fn) => { try { await fn(); } catch (err) { say(`⚠️ ${err.message || err}`); } await load(); };
  const canEdit = !!(lib && lib.update && lib.folders);

  // ---- Ziehen und Ablegen (Maus/Stift; daneben „📁 …“ zum Verschieben auf dem iPad) ----
  const DT = 'text/x-lm-plant';
  const dragFrom = (el, kind, id) => {
    el.draggable = true;
    el.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData(DT, `${kind}:${id}`); ev.dataTransfer.effectAllowed = 'move'; ev.stopPropagation(); });
  };
  const dropOn = (el, folderId) => {
    el.addEventListener('dragover', (ev) => { if ([...ev.dataTransfer.types].includes(DT)) { ev.preventDefault(); el.classList.add('plant-lib-drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('plant-lib-drop'));
    el.addEventListener('drop', (ev) => {
      ev.preventDefault();
      el.classList.remove('plant-lib-drop');
      const [kind, id] = String(ev.dataTransfer.getData(DT)).split(':');
      if (kind === 'e') act(() => lib.update(id, { folderId }));
      else if (kind === 'f' && id !== folderId) {
        if (folderSubtree(folders, id).has(folderId)) { say('Ein Ordner kann nicht in sich selbst liegen.'); return; }
        act(() => lib.updateFolder(id, { parentId: folderId }));
      }
    });
  };
  /** Auswahl „Verschieben nach …“ (für Einträge und Ordner). */
  const moveSel = (current, onPick, exclude = new Set()) => h('select', { class: 'plant-lib-move', title: 'In einen Ordner verschieben', onchange: (ev) => { const v = ev.target.value; if (v !== '__') onPick(v === '__top' ? '' : v); } },
    h('option', { value: '__', selected: true }, '📁 …'),
    h('option', { value: '__top', disabled: !current }, '⤒ ganz oben (ohne Ordner)'),
    ...folderOptions(folders).filter((f) => !exclude.has(f.id)).map((f) => h('option', { value: f.id, disabled: f.id === current }, `${'  '.repeat(f.depth)}${f.name}`)));
  const newFolder = (parentId, key) => {
    const t = prompt(parentId ? 'Name des Unterordners' : 'Name des neuen Ordners');
    if (!t || !t.trim()) return;
    if (key) { openSet.add(key); keepOpen(); }
    act(() => lib.createFolder(t.trim(), parentId));
  };

  const item = (x, { path = false } = {}) => {
    const open = shown.has(x.id);
    const el = h('div', { class: 'plant-lib-item' },
      h('div', {}, h('strong', { text: x.title }),
        x.owner ? h('span', { class: 'lab-hint', text: ` – von ${x.owner}` }) : null,
        path && (x.folderPath || x.folderId) ? h('span', { class: 'lab-hint', text: ` · 📁 ${x.folderPath || folderPath(folders, x.folderId)}` }) : null,
        x.data?.steps ? h('span', { class: 'lab-hint', text: ' · mit Schrittkette' }) : null,
        x.description ? h('div', { class: 'lab-hint', text: x.description }) : null),
      h('div', { class: 'lab-row' },
        onUse ? h('button', { type: 'button', class: 'lab-mini', onclick: () => onUse(x) }, 'Einsetzen') : null,
        h('button', { type: 'button', class: `lab-mini${open ? ' lab-on' : ''}`, title: 'Anlage und Symbole ansehen', onclick: () => { if (open) shown.delete(x.id); else shown.add(x.id); paint(); } }, '👁'),
        x.own && canEdit && !lib.local ? h('button', { type: 'button', class: `lab-mini${x.shared ? ' lab-on' : ''}`, title: x.shared ? 'Für alle Lehrkräfte sichtbar – klicken: nur für mich' : 'Für alle Lehrkräfte dieses Servers sichtbar machen',
          onclick: () => act(() => lib.update(x.id, { shared: !x.shared })) }, x.shared ? '👥 geteilt' : '👤 nur ich') : null,
        x.own && canEdit ? h('button', { type: 'button', class: 'lab-mini', title: 'Umbenennen', onclick: () => { const t = prompt('Neuer Name', x.title); if (t && t.trim()) act(() => lib.update(x.id, { title: t.trim() })); } }, '✎') : null,
        x.own && canEdit ? moveSel(x.folderId || '', (fid) => act(() => lib.update(x.id, { folderId: fid }))) : null,
        x.own ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Aus der Bibliothek löschen', onclick: () => {
          if (!confirm(`„${x.title}“ aus der Bibliothek löschen?`)) return;
          act(() => lib.remove(x.id));
        } }, '✕') : null),
      open ? preview(x) : null);
    if (x.own && canEdit) dragFrom(el, 'e', x.id);
    return el;
  };
  /** Vorschau: Bild der Anlage und die Symbole der Tabelle. */
  function preview(x) {
    const d = x.data || {};
    const box = h('div', { class: 'plant-lib-preview' });
    try { box.innerHTML = d.plant ? plantSvg(d.plant, { io: d.io || [], cls: true }) : ''; } catch (_) { /* ohne Bild */ }
    const io = (d.io || []).filter((r) => r.name);
    if (io.length) box.appendChild(h('div', { class: 'lab-hint', text: io.map((r) => `${r.name}${r.addr ? ` ${r.addr.replace('%', '')}` : ''}${r.desc ? ` – ${r.desc}` : ''}`).join(' · ') }));
    return box;
  }

  /** Ordner (aufklappbar) mit Unterordnern und Einträgen. own: bearbeitbar. */
  const folderNode = (f, kids, list, own, depth) => {
    const key = `${own ? 'm' : 'o'}:${f.id}`;
    const open = openSet.has(key);
    const n = own ? folderCount(folders, list, f.id) : list.filter((x) => (x.folderPath || '').startsWith(f.path)).length;
    const head = h('div', { class: 'plant-lib-folder', style: { paddingLeft: `${depth * 14}px` } },
      h('button', { type: 'button', class: 'plant-lib-twisty', onclick: () => { if (open) openSet.delete(key); else openSet.add(key); keepOpen(); paint(); } }, `${open ? '▾' : '▸'} 📁 ${f.name}`),
      h('span', { class: 'lab-hint', text: ` ${n}` }),
      own ? h('span', { class: 'plant-lib-tools' },
        h('button', { type: 'button', class: 'lab-mini', title: `PLC-Lab-Dateien in „${f.name}“ übernehmen (Bilder und TIA-.xml mit auswählen)`, onclick: () => { openSet.add(key); keepOpen(); bulkPlcLab(f.id, f.name); } }, '📂'),
        h('button', { type: 'button', class: 'lab-mini', title: 'Unterordner anlegen', onclick: () => newFolder(f.id, key) }, '+📁'),
        h('button', { type: 'button', class: 'lab-mini', title: 'Umbenennen', onclick: () => { const t = prompt('Neuer Name des Ordners', f.name); if (t && t.trim()) act(() => lib.updateFolder(f.id, { name: t.trim() })); } }, '✎'),
        moveSel(f.parentId || '', (pid) => act(() => lib.updateFolder(f.id, { parentId: pid })), folderSubtree(folders, f.id)),
        h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Ordner löschen – sein Inhalt rückt eine Ebene nach oben', onclick: () => { if (confirm(`Ordner „${f.name}“ löschen? Der Inhalt rückt eine Ebene nach oben.`)) act(() => lib.removeFolder(f.id)); } }, '✕')) : null);
    if (own) { dragFrom(head, 'f', f.id); dropOn(head, f.id); }
    const wrap = h('div', {}, head);
    if (open) {
      for (const c of kids.get(f.id) || []) wrap.appendChild(folderNode(c, kids, list, own, depth + 1));
      const inHere = list.filter((y) => (own ? (y.folderId || '') === f.id : (y.folderPath || '') === f.path));
      for (const x of inHere) {
        const it = item(x);
        it.style.marginLeft = `${(depth + 1) * 14}px`;
        wrap.appendChild(it);
      }
      if (own && !inHere.length && !(kids.get(f.id) || []).length) wrap.appendChild(h('div', { class: 'lab-hint', style: { marginLeft: `${(depth + 1) * 14}px` }, text: 'leer – Anlagen hierher ziehen, über „📁 …“ verschieben oder mit 📂 PLC-Lab-Dateien übernehmen' }));
    }
    return wrap;
  };

  function paint() {
    const mine = entries.filter((x) => x.own);
    const others = entries.filter((x) => !x.own);
    const hit = (x) => !query || `${x.title} ${x.description || ''} ${x.folderPath || folderPath(folders, x.folderId)}`.toLowerCase().includes(query);
    if (query) {
      const all = [...builtinEntries(), ...mine, ...others].filter(hit);
      body.replaceChildren(h('div', { class: 'lab-label', text: `${all.length} Treffer` }), ...all.map((x) => item(x, { path: true })));
      return;
    }
    const kids = folderChildren(folders);
    const builtinOpen = openSet.has('builtin');
    const parts = [
      h('div', { class: 'plant-lib-folder' }, h('button', { type: 'button', class: 'plant-lib-twisty', onclick: () => { if (builtinOpen) openSet.delete('builtin'); else openSet.add('builtin'); keepOpen(); paint(); } }, `${builtinOpen ? '▾' : '▸'} 📦 Mitgeliefert`), h('span', { class: 'lab-hint', text: ` ${builtinEntries().length}` })),
      ...(builtinOpen ? builtinEntries().map(item) : []),
    ];
    if (lib) {
      const rootHead = h('div', { class: 'plant-lib-folder plant-lib-root' },
        h('strong', { text: lib.local ? '🗂 Meine Anlagen (in diesem Browser)' : '🗂 Meine Anlagen' }),
        canEdit ? h('span', { class: 'plant-lib-tools' },
          h('button', { type: 'button', class: 'lab-mini', title: 'Neuen Ordner anlegen', onclick: () => newFolder('', '') }, '+📁 Ordner'),
          h('button', { type: 'button', class: 'lab-mini', title: 'PLC-Lab-Dateien hier oben übernehmen – in einen Ordner: 📂 am Ordner', onclick: () => bulkPlcLab('', '') }, '📂 PLC-Lab-Dateien…')) : null);
      if (canEdit) dropOn(rootHead, '');
      parts.push(rootHead);
      if (canEdit && !lib.local) parts.push(h('label', { class: 'lab-check', style: { fontSize: '12px' } }, h('input', { type: 'checkbox', checked: shareImport, onchange: (ev) => { shareImport = ev.target.checked; } }), ' PLC-Lab-Dateien beim Übernehmen gleich für alle Lehrkräfte teilen'));
      const tops = kids.get('') || [];
      // Anlagen ohne Ordner stehen oben – „⤒ ganz oben“ bringt eine Anlage dorthin, nicht hinter alle Ordner.
      const loose = mine.filter((x) => !x.folderId || !folders.some((f) => f.id === x.folderId));
      parts.push(...loose.map((x) => item(x)));
      for (const f of tops) parts.push(folderNode(f, kids, mine, true, 0));
      if (!mine.length && !tops.length) parts.push(h('div', { class: 'lab-hint', text: error || 'Noch keine – Ordner anlegen und mit 📂 PLC-Lab-Dateien übernehmen, oder im Labor unter ⚙ Anlage „In der Bibliothek ablegen“.' }));
    } else parts.push(h('div', { class: 'lab-hint', text: 'Eigene Anlagen gibt es für angemeldete Lehrkräfte.' }));
    if (others.length) {
      // Geteilte: je Lehrkraft, darin nach ihren Ordnerpfaden (nur zum Ansehen und Einsetzen)
      parts.push(h('div', { class: 'lab-label', text: '👥 Von Kolleginnen und Kollegen' }));
      const byOwner = new Map();
      for (const x of others) { const k = x.owner || 'Kollegin/Kollege'; if (!byOwner.has(k)) byOwner.set(k, []); byOwner.get(k).push(x); }
      for (const [owner, list] of byOwner) {
        const pseudo = [];
        const idOf = (path) => `p:${owner}:${path}`;
        for (const x of list) {
          const segs = String(x.folderPath || '').split(' / ').filter(Boolean);
          segs.forEach((name, i) => {
            const path = segs.slice(0, i + 1).join(' / ');
            if (!pseudo.some((f) => f.path === path)) pseudo.push({ id: idOf(path), name, path, parentId: i ? idOf(segs.slice(0, i).join(' / ')) : '' });
          });
        }
        const ok = `o:owner:${owner}`;
        const open = openSet.has(ok);
        parts.push(h('div', { class: 'plant-lib-folder' }, h('button', { type: 'button', class: 'plant-lib-twisty', onclick: () => { if (open) openSet.delete(ok); else openSet.add(ok); keepOpen(); paint(); } }, `${open ? '▾' : '▸'} 👤 ${owner}`), h('span', { class: 'lab-hint', text: ` ${list.length}` })));
        if (open) {
          const pk = folderChildren(pseudo);
          for (const x of list.filter((y) => !y.folderPath)) { const it = item(x); it.style.marginLeft = '14px'; parts.push(it); }
          for (const f of pk.get('') || []) parts.push(folderNode(f, pk, list, false, 1));
        }
      }
    }
    body.replaceChildren(...parts);
  }

  /** Viele PLC-Lab-Dateien → Ordner `folderId` ('' = oben); gleichnamige dort werden ersetzt. */
  function bulkPlcLab(folderId, folderName) {
    pickPlcFiles(say, async ({ labs, images, rows }) => {
      if (!labs.length) { say('⚠️ Keine .plclab-Datei ausgewählt.'); return; }
      const known = entries.filter((x) => x.own && (x.folderId || '') === folderId);
      let ok = 0;
      const bad = [];
      const missing = new Set();
      for (const [i, f] of labs.entries()) {
        say(`📂 PLC-Lab: ${i + 1}/${labs.length} – ${f.name}`);
        try {
          const en = await plcEntry(f, images, rows);
          for (const n of en.notes) { const m = /Bilder fehlen[^:]*:\s*(.*)$/.exec(n); if (m) m[1].split(', ').forEach((x) => missing.add(x)); }
          const same = known.find((x) => x.title === en.title);
          await lib.save({ ...(same ? { id: same.id } : {}), title: en.title, description: en.description, data: en.data, folderId, ...(!lib.local && shareImport ? { shared: true } : {}) });
          ok++;
        } catch (err) { bad.push(`${f.name}: ${err.message || err}`); }
      }
      const where = folderName ? `im Ordner „${folderName}“` : 'in der Bibliothek';
      say(`📂 ${ok} von ${labs.length} PLC-Lab-Dateien ${where}${!lib.local && shareImport ? ' (geteilt)' : ''}.${missing.size ? ` Bilder fehlen: ${[...missing].join(', ')}.` : ''}${bad.length ? ` Fehler: ${bad.join(' · ')}` : ''}`);
      await load();
    });
  }

  load();
  return { refresh: load };
}
