// ==================== .zlm LESEN UND SCHREIBEN ====================
//
// Eine .zlm ist ein ZIP: mimetype, manifest.json, document.json,
// modules/, media/, layers/ (docs/FORMAT.md). Hier wird nur ein- und
// ausgepackt und geprüft – was im Dokument steht, prüft docspec.
//
// Im Speicher sieht ein Dokument so aus:
//   { manifest, spec, modules: { id: modul }, media: { name: Uint8Array },
//     layers: { id: ebene }, preview: Uint8Array | null }

import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate/fflate.js';
import { newBlockId } from '../doc/ids.js';

export const ZLM_MIME = 'application/vnd.lm-editor.zlm+zip';
export const FORMAT_VERSION = 1;
export const KINDS = ['worksheet', 'exam', 'text', 'module'];

const LIMITS = { entries: 2000, entryBytes: 50e6, totalBytes: 200e6 };
// Name einer Datei in modules/, media/, layers/: keine Unterordner, kein „..“.
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// Schon komprimiert – nochmal packen kostet nur Zeit.
const STORED_RE = /\.(png|jpe?g|gif|webp|mp3|m4a|ogg|webm|mp4)$/i;

export class ZlmError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ZlmError';
  }
}

/** Ein leeres Dokument. */
export function createZlm({ title = 'Neues Dokument', kind = 'worksheet', lang = 'de', now = new Date() } = {}) {
  const stamp = now.toISOString();
  return {
    manifest: { format: 'zlm', version: FORMAT_VERSION, id: newBlockId() + newBlockId(), title, kind, lang, created: stamp, modified: stamp },
    spec: { titel: title, content: [] },
    modules: {},
    media: {},
    layers: {},
    preview: null,
  };
}

/**
 * Ein Lernmodul ohne Dokument (Quiz, HTML-App) als .zlm: Art `module`, `manifest.module` nennt es.
 * `document.json` enthält nur seinen Quiz-Baustein – ältere Programme zeigen es so als Dokument mit Quiz.
 * `children`: Untermodule (`parentId` = das Modul). Bilder bleiben, wie in modules/ üblich, im Modul.
 */
export function createModuleZlm({ module, children = [], media = {}, lang = 'de', now = new Date() }) {
  if (!module || typeof module !== 'object' || !NAME_RE.test(String(module.id || ''))) throw new ZlmError('Modul ohne gültige Kennung.');
  const stamp = now.toISOString();
  const title = String(module.title || 'Lernmodul');
  const modules = { [module.id]: module };
  for (const c of children) if (c && NAME_RE.test(String(c.id || ''))) modules[c.id] = c;
  return {
    manifest: { format: 'zlm', version: FORMAT_VERSION, id: newBlockId() + newBlockId(), title, kind: 'module', module: String(module.id), lang, created: stamp, modified: stamp },
    spec: { titel: title, content: [{ id: newBlockId(), type: 'quiz', module: String(module.id) }] },
    modules,
    media: { ...media },
    layers: {},
    preview: null,
  };
}

/** Das Lernmodul einer .zlm der Art `module` (sonst null). */
export function mainModuleOf(doc) {
  if (doc?.manifest?.kind !== 'module') return null;
  return doc.modules?.[doc.manifest.module] || null;
}

function checkModuleKind(manifest, modules) {
  if (manifest.kind !== 'module') return;
  if (typeof manifest.module !== 'string' || !modules?.[manifest.module]) throw new ZlmError('Art „module“: manifest.module nennt kein Modul in modules/.');
}

/** Lösungsblöcke entfernen, wo immer sie stehen (Aufgaben, Kästen, Tabellenzellen). */
function withoutSolutions(v) {
  if (Array.isArray(v)) return v.filter((x) => !(x && typeof x === 'object' && x.type === 'solution')).map(withoutSolutions);
  if (v && typeof v === 'object') {
    // SQL-Labor: Musterlösung weg, der Fingerabdruck (preset.check) zum Prüfen bleibt.
    if (v.type === 'lab' && v.preset && typeof v.preset === 'object' && 'solution' in v.preset) {
      const { solution: _s, ...preset } = v.preset;
      return { ...v, preset };
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withoutSolutions(x)]));
  }
  return v;
}

/**
 * Schülerfassung zum Weitergeben: ohne Lösungen und ohne Beschriftung. Bilder und Quizze, die nur noch
 * dort vorkamen, fallen mit heraus, ebenso das Vorschaubild, auf dem Lösungen zu sehen sein könnten.
 * Quizze bleiben: Sie prüfen beim Ausfüllen selbst und haben ihre Antworten deshalb in der Datei.
 * Eine neue Kennung sorgt dafür, dass der Entwurf des Originals nicht überschrieben wird.
 */
export function studentVersionOf(doc) {
  const spec = withoutSolutions(doc.spec);
  const quizIds = new Set();
  const visit = (v) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') {
      if (v.type === 'quiz' && typeof v.module === 'string') quizIds.add(v.module);
      Object.values(v).forEach(visit);
    }
  };
  visit(spec);
  const modules = Object.fromEntries(Object.entries(doc.modules || {}).filter(([id]) => quizIds.has(id)));
  const used = JSON.stringify([spec, modules]);
  const mentioned = (name) => new RegExp(`media/${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`).test(used);
  const head = doc.manifest?.templateHead?.src; // Kopfzeile der Vorlage: bleibt auch in der Schülerfassung
  const media = Object.fromEntries(Object.entries(doc.media || {}).filter(([name]) => mentioned(name) || head === `media/${name}`));
  const { preview: _preview, ...rest } = doc;
  return {
    ...rest,
    manifest: { ...doc.manifest, id: newBlockId() + newBlockId(), variant: 'student' },
    spec,
    modules,
    media,
    layers: {},
  };
}

/** Dokument → Bytes der .zlm. `generator`: Name und Version des Programms. */
export function writeZlm(doc, { generator = 'lm-editor', now = new Date() } = {}) {
  const manifest = { ...doc.manifest, format: 'zlm', version: FORMAT_VERSION, modified: now.toISOString(), generator };
  if (!KINDS.includes(manifest.kind)) throw new ZlmError(`Unbekannte Art „${manifest.kind}“.`);
  checkModuleKind(manifest, doc.modules);
  const json = (v) => strToU8(JSON.stringify(v, null, 1));
  // mimetype zuerst und unkomprimiert (wie ODF) – fflate hält die Reihenfolge der Schlüssel ein.
  const files = { mimetype: [strToU8(ZLM_MIME), { level: 0 }] };
  files['manifest.json'] = json(manifest);
  files['document.json'] = json({ spec: doc.spec });
  for (const [id, mod] of Object.entries(doc.modules || {})) files[`modules/${checkName(id, 'Modul')}.json`] = json(mod);
  for (const [name, bytes] of Object.entries(doc.media || {})) {
    files[`media/${checkName(name, 'Mediendatei')}`] = [bytes, { level: STORED_RE.test(name) ? 0 : 6 }];
  }
  for (const [id, layer] of Object.entries(doc.layers || {})) files[`layers/${checkName(id, 'Ebene')}.json`] = json(layer);
  if (doc.preview) files['preview.png'] = [doc.preview, { level: 0 }];
  return zipSync(files, { level: 6 });
}

/** Bytes einer .zlm → Dokument. Wirft ZlmError mit einem lesbaren Satz. */
export function readZlm(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let count = 0;
  let total = 0;
  let entries;
  try {
    entries = unzipSync(data, {
      // Vor dem Auspacken: Anzahl und Größe begrenzen (ZIP-Bomben).
      filter(file) {
        count += 1;
        total += file.originalSize;
        if (count > LIMITS.entries) throw new ZlmError('Die Datei enthält zu viele Einträge.');
        if (file.originalSize > LIMITS.entryBytes) throw new ZlmError(`„${file.name}“ ist zu groß.`);
        if (total > LIMITS.totalBytes) throw new ZlmError('Die Datei ist ausgepackt zu groß.');
        return !file.name.endsWith('/');
      },
    });
  } catch (e) {
    if (e instanceof ZlmError) throw e;
    throw new ZlmError('Die Datei ist keine gültige .zlm (kein lesbares ZIP).');
  }

  const text = (name) => (entries[name] ? strFromU8(entries[name]) : null);
  const parse = (name) => {
    const raw = text(name);
    if (raw === null) return null;
    try { return JSON.parse(raw); } catch (_) { throw new ZlmError(`${name} ist kein gültiges JSON.`); }
  };

  if (text('mimetype')?.trim() !== ZLM_MIME) throw new ZlmError('Die Datei ist keine .zlm (mimetype fehlt oder stimmt nicht).');
  const manifest = parse('manifest.json');
  if (!manifest || manifest.format !== 'zlm') throw new ZlmError('manifest.json fehlt oder ist keine .zlm-Beschreibung.');
  if (!Number.isInteger(manifest.version) || manifest.version < 1) throw new ZlmError('manifest.json: version fehlt.');
  if (manifest.version > FORMAT_VERSION) {
    throw new ZlmError(`Die Datei hat Formatversion ${manifest.version}, dieses Programm kennt nur bis ${FORMAT_VERSION}. Bitte das Programm aktualisieren.`);
  }
  if (!KINDS.includes(manifest.kind)) manifest.kind = 'worksheet';
  // Ältere oder fremde Dateien ohne ID: eine neue (zum Wiedererkennen des Entwurfs).
  if (typeof manifest.id !== 'string' || !/^[a-z0-9]{8,64}$/.test(manifest.id)) manifest.id = newBlockId() + newBlockId();
  const document = parse('document.json');
  if (!document || typeof document.spec !== 'object' || document.spec === null || Array.isArray(document.spec)) {
    throw new ZlmError('document.json fehlt oder enthält kein Dokument.');
  }

  const doc = { manifest, spec: document.spec, modules: {}, media: {}, layers: {}, preview: entries['preview.png'] || null };
  for (const path of Object.keys(entries)) {
    if (path.includes('\\') || path.startsWith('/') || path.split('/').includes('..')) {
      throw new ZlmError(`Unzulässiger Pfad in der Datei: „${path}“.`);
    }
    const [dir, name, ...rest] = path.split('/');
    if (rest.length || !name) continue;
    if (!NAME_RE.test(name)) throw new ZlmError(`Unzulässiger Dateiname: „${path}“.`);
    if (dir === 'modules' && name.endsWith('.json')) doc.modules[name.slice(0, -5)] = parse(path);
    else if (dir === 'layers' && name.endsWith('.json')) doc.layers[name.slice(0, -5)] = parse(path);
    else if (dir === 'media') doc.media[name] = entries[path];
  }
  checkModuleKind(manifest, doc.modules);
  return doc;
}

// ---------- Anzeige ----------

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

function dataUrl(bytes, name) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream'};base64,${btoa(bin)}`;
}

/**
 * Jedes Bild im Dokument (`src`, wo immer es steht: Bild, Bildgruppe, Tabellenzelle, Vorlage und Musterlösung
 * der Zeichnung in einem Labor) – dieselben Stellen, die der Export von LearningModules nach media/ legt.
 */
function eachSrc(v, fn) {
  if (Array.isArray(v)) { v.forEach((x) => eachSrc(x, fn)); return; }
  if (!v || typeof v !== 'object') return;
  if (typeof v.src === 'string') fn(v);
  Object.values(v).forEach((x) => eachSrc(x, fn));
}

/** Spec zum Anzeigen: Bilder aus media/ als data:-Adresse (die Anzeige nimmt nur data: und https). */
export function specForView(doc) {
  const spec = structuredClone(doc.spec);
  eachSrc(spec.content, (it) => {
    if (it.src.startsWith('media/') && doc.media[it.src.slice(6)]) it.src = dataUrl(doc.media[it.src.slice(6)], it.src);
  });
  return spec;
}

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };

/**
 * Kopfzeile der Druckvorlage (Logo, Titel, Punkte) als Bild über die ganze Blattbreite, so wie LearningModules
 * sie beim Herunterladen mitgibt: { src: data:…, cm } – cm ist die Höhe ab der Blattkante. Ohne: null.
 */
export function templateHeadOf(doc) {
  const head = doc?.manifest?.templateHead;
  const name = typeof head?.src === 'string' && head.src.startsWith('media/') ? head.src.slice(6) : '';
  const cm = Number(head?.cm);
  if (!doc?.media?.[name] || !/\.png$/i.test(name) || !(cm > 0 && cm < 20)) return null;
  return { src: dataUrl(doc.media[name], name), cm };
}

/** Kopfzeile ({ src: data:image/png…, cm }) in die Datei legen. */
export function setTemplateHead(doc, { src, cm }) {
  const m = /^data:image\/png;base64,(.+)$/.exec(String(src));
  if (!m) throw new ZlmError('Die Kopfzeile ist kein PNG.');
  doc.media['vorlage-kopfzeile.png'] = Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0));
  doc.manifest.templateHead = { src: 'media/vorlage-kopfzeile.png', cm: Math.round(cm * 1000) / 1000 };
  return doc;
}

/**
 * Gegenstück zu specForView nach dem Bearbeiten: data:-Bilder wieder nach media/. Was es dort schon gibt,
 * bekommt seinen Namen zurück; ein neues Bild wird abgelegt. Gleiche Bilder liegen so nur einmal in der Datei.
 */
export function specFromView(doc, spec) {
  const out = structuredClone(spec);
  const known = new Map(Object.entries(doc.media).map(([name, bytes]) => [dataUrl(bytes, name), name]));
  const store = (src) => {
    if (known.has(src)) return known.get(src);
    const m = /^data:([\w/+.-]+);base64,(.+)$/.exec(src);
    if (!m || !EXT[m[1]]) return null; // anderes bleibt, wie es ist
    const bin = atob(m[2]);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    let hash = 0x811c9dc5;
    for (const b of bytes) hash = Math.imul(hash ^ b, 0x01000193);
    const stem = `bild-${(hash >>> 0).toString(36)}`;
    let name = `${stem}.${EXT[m[1]]}`;
    for (let i = 2; doc.media[name]; i++) name = `${stem}-${i}.${EXT[m[1]]}`;
    doc.media[name] = bytes;
    known.set(src, name);
    return name;
  };
  eachSrc(out.content, (it) => {
    if (!it.src.startsWith('data:')) return;
    const name = store(it.src);
    if (name) it.src = `media/${name}`;
  });
  return out;
}

// ---------- Stift-Ebene ↔ Stand des Stift-Editors ----------
//
// In der Datei liegt die Ebene je Baustein (layers/<id>.json); der Editor
// arbeitet mit seinem Stand { v, bg, pages, layer, ruler }. Hintergrund,
// Geodreieck und die Seiten der übrigen Hintergründe (Karo, …) stehen in
// der Ebene unter `editor`.

/** Ebene aus der Datei → Stand für openInkEditor (null: noch nichts geschrieben). */
export function editorStateOf(layer) {
  if (!layer) return null;
  const e = layer.editor || {};
  const inserts = Array.isArray(layer.inserts) && layer.inserts.length ? { inserts: layer.inserts } : {};
  const forms = layer.forms && typeof layer.forms === 'object' ? { forms: layer.forms } : {};
  return { v: 1, bg: e.bg || 'paper', ruler: e.ruler, pages: e.pages || [{ items: [] }], layer: { blocks: layer.blocks || {}, ...inserts }, ...forms };
}

/** Stand des Editors → Ebene für die Datei – mit den selbst eingefügten Schreibfeldern (⊕) und den Eingaben in Quizzen und Laboren (`forms`). */
export function layerOf(state, { id = 'teacher', role = 'teacher' } = {}) {
  const inserts = state.layer?.inserts?.length ? { inserts: state.layer.inserts } : {};
  const forms = state.forms && Object.keys(state.forms).length ? { forms: state.forms } : {};
  return { id, role, blocks: state.layer?.blocks || {}, ...inserts, ...forms, editor: { bg: state.bg, ruler: state.ruler, pages: state.pages } };
}

function checkName(name, what) {
  if (!NAME_RE.test(String(name))) throw new ZlmError(`${what}: unzulässiger Name „${name}“.`);
  return String(name);
}
