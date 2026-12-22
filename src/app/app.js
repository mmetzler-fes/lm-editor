// ==================== LM-EDITOR (STANDALONE) ====================
//
// Startseite: .zlm öffnen (oder .odt/.pdf übernehmen), Beispiel oder neues
// Karoblatt, zuletzt geöffnete Entwürfe. Ein Dokument öffnet im Stift-Editor auf dem Hintergrund
// „Dokument“; jede Änderung landet als Entwurf in diesem Browser (IndexedDB),
// „💾 Speichern“ schreibt die .zlm-Datei.
//
// Mit Renderer (docker-compose.yaml, tools/serve.mjs leitet /renderer/ weiter):
// PDF mit Vorlage drucken und Word/PowerPoint übernehmen (LibreOffice).

import { captureForms, restoreForms } from '../ink/form-state.js';
import { studentVersionOf, createZlm, readZlm, writeZlm, editorStateOf, layerOf, specForView, specFromView, templateHeadOf, ZlmError } from '../zlm/zlm.js';
import { findBlock, insertBlocks, removeBlocks, moveBlocks, replaceBlock } from '../doc/block-ops.js';
import { stampBlockIds } from '../doc/ids.js';
import { renderDocSpecHtml } from '../doc/docspec.js';
import '../doc/latex.js'; // LaTeX-Formeln
import '../labs/register.js'; // Labore (Zeiger, Bode, Ortskurve, Logik)
import { openInkEditor } from '../ink/ink-editor.js';
import { H5pRenderer } from '../modules/h5p-renderer.js';
import { sniff, importOdt, importPdfPages } from '../import/import.js';
import { applyInkToSpec } from '../ink/ink-print.js';
import { checkDrawio, loadDrawioOffline } from './drawio-offline.js';
import { renderJob, base64 } from '../print/render-job.js';

const GENERATOR = 'lm-editor 0.1.0';
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- Text bearbeiten (Tiptap, erst bei Bedarf geladen) ----------

/** Text bearbeiten, danach zurück ins Blatt; Datei und Speicherort bleiben. */
async function editText(session) {
  const { openTextEditor } = await import('./text-editor.js');
  $('#start').hidden = true;
  openTextEditor(session.doc, {
    onDone: () => { void openSession(session.doc, { fileName: session.fileName, handle: session.handle }); },
  });
}

// ---------- Entwürfe in diesem Browser ----------

const DB = 'lm-editor';
const DRAFTS = 'drafts';

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DRAFTS, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function drafts(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DRAFTS, mode);
    const req = fn(tx.objectStore(DRAFTS));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
}

const listDrafts = () => drafts('readonly', (s) => s.getAll()).catch(() => []);
const deleteDraft = (id) => drafts('readwrite', (s) => s.delete(id)).catch(() => {});

async function saveDraft(session) {
  try {
    const bytes = writeZlm(session.doc, { generator: GENERATOR });
    await drafts('readwrite', (s) => s.put({ id: session.doc.manifest.id, title: session.doc.manifest.title, fileName: session.fileName, savedAt: Date.now(), bytes }));
    return true;
  } catch (_) { return false; }
}

// ---------- Renderer (nur mit tools/serve.mjs und RENDERER_URL) ----------

let rendererCheck = null;
/** Steht ein Renderer bereit? Einmal gefragt; als Webapp (GitHub Pages) nie. */
function rendererAvailable() {
  rendererCheck ??= fetch('renderer/health', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null)).then((h) => !!h?.ok).catch(() => false);
  return rendererCheck;
}

async function rendererPost(path, body) {
  const res = await fetch(`renderer/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Renderer: HTTP ${res.status}`);
  return data;
}

/** Word und PowerPoint – wandelt LibreOffice im Renderer um. */
const CONVERT = /\.(docx|doc|rtf|pptx|ppt|ppsx|pps)$/i;

/** Word → .odt, PowerPoint → .odg (Renderer); danach liest sie der .odt-Leser. */
async function convertWithRenderer(bytes, fileName) {
  if (!(await rendererAvailable())) {
    throw new Error('Word- und PowerPoint-Dateien wandelt nur der Renderer um (docker-compose.yaml) – oder in LibreOffice als .odt bzw. .odp speichern.');
  }
  const data = await rendererPost('convert-odt', { file: base64(bytes), name: fileName });
  const out = data.odt ?? data.odg;
  if (typeof out !== 'string') throw new Error('Der Renderer hat nichts geliefert.');
  const bin = atob(out);
  const odf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) odf[i] = bin.charCodeAt(i);
  return { bytes: odf, fileName: fileName.replace(/\.[^.]+$/, data.odt ? '.odt' : '.odg') };
}

/** PDF mit Vorlage über den Renderer (wie in LearningModules); liefert die Hinweise. */
async function printPdf(doc, data, { solutions, win }) {
  const spec = applyInkToSpec(doc.spec, data);
  const { job, warnings } = renderJob(spec, {
    title: doc.manifest.title, media: doc.media, modules: doc.modules, outputs: [solutions ? 'loesung_pdf' : 'pdf'],
  });
  const res = await rendererPost('render', job);
  const pdf = res.files?.[solutions ? 'loesung_pdf' : 'pdf'];
  if (!pdf) throw new Error('Der Renderer hat kein PDF geliefert.');
  const bin = atob(pdf);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  if (win) win.location.href = url; else window.open(url, '_blank');
  return [...warnings, ...(res.warnings || [])];
}

// ---------- Dateien ----------

const ZLM_TYPES = [{ description: 'lm-editor-Dokument', accept: { 'application/zip': ['.zlm'] } }];
const OPEN_TYPES = [
  { description: 'lm-editor, Writer, Folien, PDF', accept: { 'application/zip': ['.zlm'], 'application/vnd.oasis.opendocument.text': ['.odt', '.ott'], 'application/vnd.oasis.opendocument.presentation': ['.odp'], 'application/vnd.oasis.opendocument.graphics': ['.odg'], 'application/pdf': ['.pdf'],
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'], 'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'] } },
];
const fileNameOf = (title) => `${String(title || 'Dokument').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Dokument'}.zlm`;

/** Datei wählen – mit File System Access (Chrome/Edge) behält man den Ort zum Speichern. */
async function pickFile() {
  if (window.showOpenFilePicker) {
    try {
      const [handle] = await window.showOpenFilePicker({ types: OPEN_TYPES });
      const file = await handle.getFile();
      return { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name, handle };
    } catch (err) {
      if (err.name === 'AbortError') return null;
      throw err;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zlm,.odt,.ott,.odp,.odg,.pdf,application/zip,application/vnd.oasis.opendocument.text,'
      + 'application/vnd.oasis.opendocument.presentation,application/vnd.oasis.opendocument.graphics,application/pdf,'
      + '.docx,.doc,.rtf,.pptx,.ppt';
    input.onchange = async () => {
      const file = input.files[0];
      resolve(file ? { bytes: new Uint8Array(await file.arrayBuffer()), name: file.name, handle: null } : null);
    };
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/**
 * 🎓 Schülerfassung: eine eigene Datei zum Weitergeben, ohne Lösungen und Beschriftung. Das Original und
 * sein Speicherort bleiben, wie sie sind.
 */
async function saveStudentVersion(session) {
  const copy = studentVersionOf(session.doc);
  const base = (session.fileName || fileNameOf(session.doc.manifest.title)).replace(/\.zlm$/i, '');
  await saveFile({ doc: copy, fileName: `${base} (Schülerfassung).zlm`, handle: null });
  const left = Object.keys(copy.modules).length;
  if (left) notice('Schülerfassung gespeichert', [`${left === 1 ? 'Das Quiz prüft' : `Die ${left} Quizze prüfen`} beim Ausfüllen selbst, die Antworten stehen deshalb weiter in der Datei.`]);
}

/** In die Datei schreiben (gewählter Ort) oder herunterladen. */
async function saveFile(session) {
  const bytes = writeZlm(session.doc, { generator: GENERATOR });
  const name = session.fileName || fileNameOf(session.doc.manifest.title);
  if (window.showSaveFilePicker) {
    try {
      if (!session.handle) session.handle = await window.showSaveFilePicker({ suggestedName: name, types: ZLM_TYPES });
      const w = await session.handle.createWritable();
      await w.write(bytes);
      await w.close();
      session.fileName = session.handle.name;
      toast(`💾 Gespeichert: ${session.fileName}`);
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
      toast(`⚠️ Speichern nicht möglich: ${err.message}`, true);
      return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  session.fileName = name;
  toast(`⬇ Heruntergeladen: ${name}`);
}

function toast(text, error = false) {
  const el = document.createElement('div');
  el.className = `app-toast${error ? ' app-toast-error' : ''}`;
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
  return el;
}

/** Hinweise nach dem Übernehmen – bleiben stehen, bis man sie wegklickt. */
function notice(title, lines) {
  if (!lines.length) return;
  document.querySelector('.app-notice')?.remove();
  const el = document.createElement('div');
  el.className = 'app-notice';
  el.setAttribute('role', 'status');
  el.innerHTML = `<strong>${esc(title)}</strong><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    <button type="button" class="btn btn-secondary btn-sm">Verstanden</button>`;
  el.querySelector('button').addEventListener('click', () => el.remove());
  document.body.appendChild(el);
}

// ---------- Dokument öffnen ----------

/**
 * Bausteine im Stift-Editor ändern (wie in LearningModules): Das Dokument liegt in `doc.spec` mit Bildern
 * unter media/; was der Editor bringt, kommt in Ansichtsform (data:-Bilder) und geht über specFromView zurück.
 */
function documentEditing(session) {
  const { doc } = session;
  const commit = async (change) => {
    change(doc.spec);
    if (!(await saveDraft(session))) throw new Error('Der Entwurf ließ sich nicht speichern.');
  };
  const stored = (blocks) => specFromView(doc, { content: blocks }).content;
  const insert = (after, blocks) => commit((spec) => insertBlocks(spec, after, stored(blocks)));
  return {
    insertBlock: (after, block) => insert(after, [block]),
    insertBlocks: insert,
    blockOps: {
      get: (bid) => {
        const ref = findBlock(doc.spec, bid);
        return ref ? (findBlock(specForView(doc), bid)?.block ?? null) : null;
      },
      snapshot: () => JSON.stringify(doc.spec),
      restore: (json) => commit(() => { doc.spec = JSON.parse(json); }),
      remove: (bids) => commit((spec) => removeBlocks(spec, bids)),
      move: (bids, after) => commit((spec) => moveBlocks(spec, bids, after)),
      replace: (bid, blocks) => commit((spec) => replaceBlock(spec, bid, stored(blocks))),
    },
  };
}

/** Wo etwas nur online läuft: Hinweis mit Link auf das Dokument in LearningModules (manifest.source). */
function onlineNote(el, what, source) {
  el.textContent = '';
  const note = document.createElement('div');
  note.className = 'py-offline';
  const strong = document.createElement('strong');
  strong.textContent = what;
  note.append(strong, document.createElement('br'), 'Läuft nur online in LearningModules.');
  if (/^https?:\/\//i.test(source || '')) {
    const a = document.createElement('a');
    a.href = source;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'Online in LearningModules öffnen';
    note.append(document.createElement('br'), a);
  }
  el.appendChild(note);
}

/**
 * Gastgeber für die Ansicht: Python-Blöcke (Pyodide neben der App, offline nach dem ersten Laden) und
 * HTML-Apps, deren Datei in der .zlm liegt (apps/html-app-offline.js). Was hier nicht laufen kann, zeigt
 * einen Hinweis mit Link (manifest.source) statt Quelltext.
 */
function offlineHost(doc) {
  const source = typeof doc.manifest.source === 'string' ? doc.manifest.source : null;
  return {
    pythonBlocks: (args) => import('../python/python-run.js').then(({ configurePython, mountPythonBlocks }) => {
      configurePython({ source });
      mountPythonBlocks(args);
    }),
    htmlApp: ({ el, moduleId, content, title }) => {
      // Untermodul (ein Schritt): die Datei steht an der App (rootId).
      const root = content?.rootId ? doc.modules[content.rootId] : null;
      const ref = content?.app?.file || root?.content?.app?.file;
      const bytes = typeof ref === 'string' && ref.startsWith('media/') ? doc.media[ref.slice(6)] : null;
      if (!bytes) { onlineNote(el, '🧩 HTML-App', source); return; }
      const html = new TextDecoder().decode(bytes);
      void import('../apps/html-app-offline.js').then(({ mountOfflineApp }) => mountOfflineApp({ el, html, moduleId: root?.id || moduleId, content, title }));
    },
  };
}

const headSetting = {
  get: () => { try { return localStorage.getItem('lm_ink_head') !== '0'; } catch (_) { return true; } },
  set: (on) => { try { localStorage.setItem('lm_ink_head', on ? '1' : '0'); } catch (_) { /* gilt nur jetzt */ } },
};

/** Hat das Dokument Lösungen (Kasten oder Musterlösung eines Labors)? Sonst ist die Beschriftung nur ein Aufschrieb. */
const hasSolutions = (spec) => /"type":"solution"/.test(JSON.stringify(spec || {}))
  || /class="[^"]*\b(ds|sql|ans|drw)-solution\b/.test(renderDocSpecHtml(spec || { content: [] }));

async function openSession(doc, { fileName = null, handle = null } = {}) {
  // Feste IDs, damit die Striche auch nach Änderungen beim richtigen Baustein bleiben
  // (fehlende nach der Position, wie die Striche sie bisher kennen).
  stampBlockIds(doc.spec);
  const session = { doc, fileName, handle };
  const isStudent = doc.manifest.variant === 'student';
  const ownLayer = isStudent ? 'student' : 'teacher';
  const embedModule = (id) => doc.modules[id] || null;
  const renderer = new H5pRenderer({ host: offlineHost(doc) });
  // Mit Renderer zusätzlich „PDF mit Vorlage“ im Druckmenü.
  const withRenderer = await rendererAvailable();
  const templateHead = templateHeadOf(doc);
  $('#start').hidden = true;
  await openInkEditor({
    title: doc.manifest.title,
    key: doc.manifest.id,
    // Eine Schülerfassung hat keine Lösungen, also auch keinen Umschalter – die Beschriftung ist der eigene Aufschrieb.
    solutions: !isStudent,
    // Lehrkraft: öffnet mit allem (nichts scheint verloren), „Blatt“ blendet Lösungen und Beschriftung aus.
    ...(isStudent ? {} : { solutionLayer: true, variant: 'loesung', solutionLabel: hasSolutions(doc.spec) ? 'Lösung' : 'Mit Aufschrieb' }),
    laser: !isStudent,
    paper: {
      landscape: doc.spec.orientation === 'landscape',
      mount(el, { solutions }) {
        el.appendChild(renderer.createTypePreview('document', { spec: specForView(doc), kind: doc.manifest.kind }, {
          // moduleId: Kennung der Datei – damit merkt sich dieses Gerät die Höhe der Simulationen, Labore und
          // Quizze (doc/block-space.js), sonst sprang das Blatt bei jedem Öffnen.
          blockIds: true, quizMode: true, embedModule, moduleId: doc.manifest.id || undefined, title: doc.manifest.title,
        }));
        if (solutions) el.querySelector('.docspec')?.classList.remove('ds-hide-solutions');
      },
      // Kopfzeile der Druckvorlage, wenn LearningModules sie mitgegeben hat – ein/aus merkt sich dieses Gerät.
      ...(templateHead ? { headStrip: async () => templateHead, head: headSetting } : {}),
      ...(withRenderer ? { printPdf: (data, opts) => printPdf(doc, data, opts) } : {}),
      // Eingaben in Quizzen und Laboren: mit der Ebene in der Datei (`forms`).
      capture: (el) => captureForms(el),
      restore: (el, forms) => restoreForms(el, forms),
      // Eine Schülerfassung ändert das Dokument nicht: Dort bleibt alles frei in der Ebene.
      ...(isStudent ? {} : documentEditing(session)),
    },
    store: {
      label: 'im Entwurf',
      // Schülerfassung: die eigene Ebene des Schülers (gespeichert über einen Link in LearningModules).
      load: async () => editorStateOf(doc.layers[ownLayer]),
      async save(state) {
        doc.layers[ownLayer] = layerOf(state, { id: ownLayer, role: ownLayer });
        return saveDraft(session);
      },
    },
    actions: [
      ...(!isStudent ? [{ label: '✏️ Text bearbeiten', title: 'Text, Aufgaben, Tabellen und Bausteine ändern', onClick: async ({ close }) => { session.editText = true; await close(); } }] : []),
      ...(!isStudent ? [{
        label: '📓 In LearningModules öffnen',
        title: 'Das Blatt samt Quizzen und Beschriftung an deinen LearningModules-Server geben: dort ansehen und im Notizbuch ablegen. Die Datei hier bleibt.',
        onClick: async () => {
          const { sendToLearningModules } = await import('./send-to-lm.js');
          const bytes = writeZlm(session.doc, { generator: GENERATOR });
          await sendToLearningModules({ bytes, fileName: session.fileName || fileNameOf(session.doc.manifest.title), toast });
        },
      }] : []),
      { label: '💾 Speichern', title: 'Als .zlm-Datei speichern', onClick: () => saveFile(session) },
      ...(isStudent ? [] : [{ label: '🎓 Schülerfassung', title: 'Eigene Datei zum Weitergeben: ohne Lösungen und ohne deine Beschriftung. Das Original bleibt.', onClick: () => saveStudentVersion(session) }]),
    ],
    onClose: () => {
      if (session.editText) { session.editText = false; void editText(session); } else showStart();
    },
  });
  await saveDraft(session);
}

/**
 * Datei öffnen: .zlm direkt, .odt/.odp/.odg und .pdf als neues Dokument,
 * Word und PowerPoint mit Renderer über LibreOffice. Übernommenes
 * wird als neue .zlm gespeichert – nie über das Original.
 */
async function openBytes(bytes, { fileName = '', handle = null } = {}) {
  const original = fileName;
  try {
    if (CONVERT.test(fileName) && !sniff(bytes)) {
      const busy = toast(`${fileName} wird mit LibreOffice umgewandelt …`);
      try { ({ bytes, fileName } = await convertWithRenderer(bytes, fileName)); } finally { busy.remove(); }
    }
    const kind = sniff(bytes) || (/\.zlm$/i.test(fileName) ? 'zlm' : null);
    if (kind === 'zlm') { await openSession(readZlm(bytes), { fileName, handle }); return; }
    let result;
    if (kind === 'odt') result = importOdt(bytes, fileName);
    else if (kind === 'pdf') {
      const busy = toast('PDF wird übernommen …');
      try {
        result = await importPdfPages(bytes, fileName, { onProgress: (i, n) => { busy.textContent = `PDF wird übernommen: Seite ${i} von ${n} …`; } });
      } finally { busy.remove(); }
    } else throw new Error('Diese Datei kenne ich nicht – geöffnet werden .zlm, .odt, .odp, .odg und .pdf – mit Renderer auch .docx und .pptx.');
    const name = `${(fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') || result.doc.manifest.title)}.zlm`;
    await openSession(result.doc, { fileName: name });
    notice(`Übernommen aus ${original || 'der Datei'}`, result.warnings);
  } catch (err) {
    showStart();
    toast(err instanceof ZlmError ? `⚠️ ${err.message}` : `⚠️ Öffnen nicht möglich: ${err.message}`, true);
  }
}

async function openExample() {
  const ex = await (await fetch(new URL('../../examples/ohm.json', import.meta.url))).json();
  const doc = createZlm({ title: ex.title, kind: ex.kind });
  doc.spec = ex.spec;
  doc.modules = ex.modules;
  await openSession(doc);
}

/**
 * Broschüre zum Ausprobieren (examples/broschuere.zlm, gebaut mit tools/broschuere.mjs). Wer sie schon offen
 * hatte, bekommt seinen Entwurf mit den eigenen Eingaben wieder.
 */
async function openBrochure() {
  const busy = toast('Broschüre wird geladen …');
  try {
    const res = await fetch(new URL('../../examples/broschuere.zlm', import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const { id } = readZlm(bytes).manifest;
    const draft = (await listDrafts()).find((d) => d.id === id);
    await openBytes(draft ? draft.bytes : bytes, { fileName: 'Interaktives Lernen mit LearningModules.zlm' });
  } catch (err) {
    toast(`⚠️ Die Broschüre ließ sich nicht laden: ${err.message}`, true);
  } finally { busy.remove(); }
}

/** Leeres Dokument, gleich im Text. */
function newDocument() {
  const doc = createZlm({ title: 'Neues Dokument' });
  doc.spec.content = [{ type: 'text', text: '' }];
  return editText({ doc, fileName: null, handle: null });
}

function newKaroSheet() {
  const doc = createZlm({ title: 'Karoblatt' });
  doc.spec.content = [{ type: 'heading', level: 1, text: 'Karoblatt' }, { type: 'karo', lines: 50 }];
  return openSession(doc);
}

// ---------- Startseite ----------

async function showStart() {
  $('#start').hidden = false;
  const list = (await listDrafts()).sort((a, b) => b.savedAt - a.savedAt).slice(0, 12);
  const when = (t) => new Date(t).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
  $('#recent').innerHTML = list.length
    ? list.map((d) => `<li><button type="button" class="app-recent-open" data-id="${esc(d.id)}"><strong>${esc(d.title)}</strong>
        <span>${esc(d.fileName || 'noch nicht als Datei gespeichert')} · ${when(d.savedAt)}</span></button>
        <button type="button" class="app-recent-del" data-del="${esc(d.id)}" title="Entwurf löschen" aria-label="Entwurf löschen">✕</button></li>`).join('')
    : '<li class="app-empty">Noch nichts geöffnet.</li>';
}

$('#recent').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { await deleteDraft(del.dataset.del); showStart(); return; }
  const open = e.target.closest('[data-id]');
  if (!open) return;
  const d = (await listDrafts()).find((x) => x.id === open.dataset.id);
  if (d) await openBytes(d.bytes, { fileName: d.fileName });
});
$('#btnOpen').addEventListener('click', async () => {
  const f = await pickFile();
  // Den Ort zum Speichern merken – nur bei einer .zlm, nie bei .odt oder .pdf.
  if (f) await openBytes(f.bytes, { fileName: f.name, handle: sniff(f.bytes) === 'zlm' ? f.handle : null });
});
$('#btnBrochure').addEventListener('click', () => openBrochure());
$('#btnExample').addEventListener('click', () => openExample());
$('#btnKaro').addEventListener('click', () => newKaroSheet());
$('#btnNew').addEventListener('click', () => newDocument());

// Datei auf die Seite ziehen.
document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('app-drop'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('app-drop'); });
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  document.body.classList.remove('app-drop');
  const file = e.dataTransfer.files[0];
  if (file && !$('#start').hidden) await openBytes(new Uint8Array(await file.arrayBuffer()), { fileName: file.name });
});

showStart();
// Link von außen: …/lm-editor/?beispiel=broschuere
if (new URLSearchParams(location.search).get('beispiel') === 'broschuere') void openBrochure();

// ---------- Installieren ----------
//
// Edge/Chrome melden mit „beforeinstallprompt“, dass sich die Seite installieren
// lässt; der Knopf zeigt dann deren Dialog. Sonst (Safari, Firefox, Dialog schon
// abgelehnt) erklärt er, wie es von Hand geht. In der installierten App fehlt er.

let installPrompt = null;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const btnInstall = $('#btnInstall');
btnInstall.hidden = installed() || !window.isSecureContext;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  btnInstall.hidden = false;
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  btnInstall.hidden = true;
  $('#installHint').hidden = true;
});

function installHowTo() {
  const ua = navigator.userAgent;
  if (/iPad|iPhone/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'In Safari auf <strong>Teilen</strong> (□↑) tippen und <strong>Zum Home-Bildschirm</strong> wählen.';
  if (/Firefox/.test(ua)) return 'Firefox kann Web-Apps nicht installieren – bitte die Seite in <strong>Edge</strong> oder <strong>Chrome</strong> öffnen.';
  if (/Safari/.test(ua) && !/Chrome|Edg/.test(ua)) return 'In Safari im Menü <strong>Ablage → Zum Dock hinzufügen</strong> wählen.';
  // Kein Angebot des Browsers: meist schon installiert – oder die Seite liegt im
  // Bereich einer anderen installierten App (LernModule auf demselben Server).
  const already = 'Steht dort „lm-editor öffnen“ oder „In App öffnen“, ist er schon installiert – bzw. die App LernModule dieses Servers fängt die Seite ab.';
  if (/Edg\//.test(ua)) return `Im Menü <strong>…</strong> (oben rechts) <strong>Apps → lm-editor installieren</strong> wählen. ${already} Installierte Apps: <code>edge://apps</code>.`;
  return `Im Menü <strong>⋮</strong> (oben rechts) <strong>Streamen, speichern und teilen → lm-editor installieren</strong> wählen. ${already} Installierte Apps: <code>chrome://apps</code>.`;
}

btnInstall.addEventListener('click', async () => {
  if (installPrompt) {
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    installPrompt = null;
    if (outcome === 'accepted') { btnInstall.hidden = true; return; }
  }
  $('#installHint').innerHTML = installHowTo();
  $('#installHint').hidden = false;
});

// draw.io (app/drawio-offline.js): nur, wenn der Server eines hat – oder wenn es schon auf dem Gerät liegt.
async function showDrawio() {
  const { ready, server, canWork } = await checkDrawio();
  const el = $('#drawioOffline');
  el.hidden = !ready && !(server && canWork);
  if (el.hidden) return;
  if (ready) { el.textContent = '📐 draw.io liegt auf diesem Gerät und geht auch ohne Netz.'; return; }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-secondary';
  btn.textContent = '📐 draw.io für offline laden (rund 40 MB)';
  btn.title = 'Einmal herunterladen – danach lassen sich Zeichnungen auch ohne Netz bearbeiten';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = '📐 draw.io wird geladen … bitte die Seite offen lassen';
    try { await loadDrawioOffline(); } catch (err) { toast(`⚠️ draw.io ließ sich nicht laden: ${err.message}`, true); }
    void showDrawio();
  });
  el.replaceChildren(btn);
}
void showDrawio();
// Netz weg oder wieder da: Ohne Netz gibt es draw.io nur, wenn es auf dem Gerät liegt.
window.addEventListener('offline', () => void checkDrawio());
window.addEventListener('online', () => void checkDrawio());

// Installierte App: Rechte Maustaste → „Öffnen mit“ bzw. Doppelklick (Chrome/Edge,
// manifest.webmanifest: file_handlers). Bei einer .zlm bleibt der Ort zum Speichern.
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    const handle = params.files?.[0];
    const file = await handle?.getFile().catch(() => null);
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    await openBytes(bytes, { fileName: file.name, handle: sniff(bytes) === 'zlm' ? handle : null });
  });
}
