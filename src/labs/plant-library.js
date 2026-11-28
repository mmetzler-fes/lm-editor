// ==================== Bibliothek der Anlagen: Ordner ====================
//
// Reine Hilfen ohne DOM (Tests: test/plant-library.test.js) für die Bibliothek des SPS-Labors (plant-ui.js).
// Ordner: [{ id, name, parentId }] ('' = oben), Einträge zeigen mit folderId hinein.
// In LearningModules liegt beides auf dem Server (window.lmPlantLibrary, /api/plant-library);
// im eigenständigen lm-editor im Browser (localLibrary).

/** Unterordner je Eltern-ID, nach Namen sortiert. */
export function folderChildren(folders) {
  const by = new Map();
  for (const f of folders || []) {
    const p = f.parentId || '';
    if (!by.has(p)) by.set(p, []);
    by.get(p).push(f);
  }
  for (const l of by.values()) l.sort((a, b) => String(a.name).localeCompare(String(b.name), 'de', { numeric: true }));
  return by;
}

/** Pfad eines Ordners: „PLC-Lab / Bördel“ ('' = oben). */
export function folderPath(folders, id) {
  const by = new Map((folders || []).map((f) => [f.id, f]));
  const names = [];
  let f = by.get(id);
  for (let i = 0; f && i < 50; i++) { names.unshift(f.name); f = by.get(f.parentId); }
  return names.join(' / ');
}

/** Ordner und alle darunter (IDs) – dorthin darf der Ordner nicht verschoben werden. */
export function folderSubtree(folders, id) {
  const kids = folderChildren(folders);
  const out = new Set();
  const walk = (x) => { out.add(x); for (const c of kids.get(x) || []) walk(c.id); };
  if (id) walk(id);
  return out;
}

/** Alle Ordner in Baumreihenfolge mit Tiefe – für Auswahllisten („Verschieben nach …“). */
export function folderOptions(folders) {
  const kids = folderChildren(folders);
  const out = [];
  const walk = (p, depth) => { for (const f of kids.get(p) || []) { out.push({ id: f.id, name: f.name, depth, path: folderPath(folders, f.id) }); walk(f.id, depth + 1); } };
  walk('', 0);
  return out;
}

/** Ordner mit diesem Namen unter `parentId` (z. B. „PLC-Lab“) – oder null. */
export function findFolder(folders, name, parentId = '') {
  return (folders || []).find((f) => (f.parentId || '') === (parentId || '') && String(f.name).trim().toLowerCase() === String(name).trim().toLowerCase()) || null;
}

/** Anzahl der Einträge in einem Ordner samt Unterordnern. */
export function folderCount(folders, entries, id) {
  const ids = folderSubtree(folders, id);
  return (entries || []).filter((x) => ids.has(x.folderId || '')).length;
}

/**
 * Ablage im Browser (eigenständiger lm-editor): dieselben Aufrufe wie window.lmPlantLibrary.
 * `storage`: localStorage (oder Ersatz im Test), `uid`: ID-Erzeuger.
 */
export function localLibrary(storage, uid) {
  const KEY = 'lm_plant_library';
  const FKEY = 'lm_plant_folders';
  const read = (k) => { try { return JSON.parse(storage.getItem(k) || '[]'); } catch (_) { return []; } };
  const write = (k, l) => { try { storage.setItem(k, JSON.stringify(l)); } catch (_) { throw new Error('Speichern im Browser geht nicht (zu groß?).'); } };
  const name = (v) => { const n = String(v ?? '').trim().replace(/[/\\]/g, '-').slice(0, 80); if (!n) throw new Error('Bitte einen Ordnernamen angeben.'); return n; };
  return {
    local: true,
    list: async () => read(KEY).map((x) => ({ ...x, own: true, folderId: x.folderId || '' })),
    save: async (entry) => {
      const l = read(KEY);
      const old = l.find((x) => x.id === entry.id);
      const id = entry.id || uid('lib');
      write(KEY, [...l.filter((x) => x.id !== id), { ...(old || {}), ...entry, id, folderId: entry.folderId ?? old?.folderId ?? '' }]);
      return { id };
    },
    update: async (id, patch) => { write(KEY, read(KEY).map((x) => (x.id === id ? { ...x, ...patch } : x))); return { success: true }; },
    remove: async (id) => write(KEY, read(KEY).filter((x) => x.id !== id)),
    folders: async () => read(FKEY),
    createFolder: async (n, parentId = '') => { const id = uid('dir'); write(FKEY, [...read(FKEY), { id, name: name(n), parentId: parentId || '' }]); return { id }; },
    updateFolder: async (id, patch) => {
      const all = read(FKEY);
      if (patch.parentId !== undefined && folderSubtree(all, id).has(patch.parentId)) throw new Error('Ein Ordner kann nicht in sich selbst liegen.');
      write(FKEY, all.map((f) => (f.id === id ? { ...f, ...(patch.name !== undefined ? { name: name(patch.name) } : {}), ...(patch.parentId !== undefined ? { parentId: patch.parentId || '' } : {}) } : f)));
      return { success: true };
    },
    removeFolder: async (id) => {
      const all = read(FKEY);
      const f = all.find((x) => x.id === id);
      if (!f) return { success: true };
      write(KEY, read(KEY).map((x) => (x.folderId === id ? { ...x, folderId: f.parentId || '' } : x)));
      write(FKEY, all.filter((x) => x.id !== id).map((x) => (x.parentId === id ? { ...x, parentId: f.parentId || '' } : x)));
      return { success: true };
    },
  };
}
