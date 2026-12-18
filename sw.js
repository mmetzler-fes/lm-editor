// Offline-Betrieb der installierten App: Online kommt immer der aktuelle
// Stand vom Server (und landet im Cache), ohne Netz der aus dem Cache. So
// braucht es keine Versionsnummer – ein Update ist da, sobald man online ist.
// Was nie geladen wurde (z. B. pdf.js vor dem ersten PDF), fehlt offline;
// darum holt `install` die Grundausstattung gleich mit.

const CACHE = 'lm-editor';
// Eigener Cache je Version von Pyodide (tools/fetch-pyodide.mjs): eine neue Version lädt neu.
const PY_CACHE = 'lm-editor-pyodide-314.0.7';
const CORE = [
  './', 'index.html', 'manifest.webmanifest', 'icons/app-192.png',
  'src/app/app.js', 'src/app/app.css', 'src/css/modules.css', 'src/css/ink.css', 'src/css/paper.css', 'src/css/labs.css',
  'src/vendor/pdfjs/pdf.min.mjs', 'src/vendor/pdfjs/pdf.worker.min.mjs', 'examples/ohm.json',
  'src/vendor/temml/temml.mjs', 'src/vendor/temml/temml.css', 'src/vendor/markdown-it/markdown-it.mjs',
  // Text bearbeiten und In LearningModules öffnen (test/sw-core.test.js prüft, dass nichts fehlt).
  'src/app/editor-styles.js',
  'src/app/drawio-offline.js',
  'src/app/send-to-lm.js',
  'src/app/text-editor.js',
  'src/doc/docspec-html.js',
  'src/labs/lab-core.js',
  'src/labs/labs.js',
  'src/labs/register.js',
  'src/labs/zeiger-ui.js',
  'src/labs/curves-ui.js',
  'src/labs/logik-ui.js',
  'src/labs/logik-ods.js',
  'src/labs/regel-core.js', 'src/labs/regel-ui.js',
  'src/labs/struktur-core.js', 'src/labs/struktur-ui.js', 'src/labs/struktur-drawio.js', 'src/labs/full.js',
  'src/labs/sps-ui.js',
  'src/labs/hardware.js', 'src/labs/esp-usb.js', 'src/vendor/esptool-js/esptool.mjs', 'src/labs/tia-export.js', 'src/labs/code-core.js', 'src/labs/code-ui.js', 'src/labs/code-run.js', 'src/labs/js-worker.js',
  'src/labs/hardware-files.js',
  'src/labs/esp-ui.js', 'src/labs/esp-lang.js', 'src/labs/esp-sim.js', 'src/labs/esp-board.js', 'src/labs/esp-worker.js', 'src/labs/esp-examples.js', 'src/labs/esp-test.js',
  'src/labs/mqtt-client.js',
  'src/labs/plc-core.js',
  'src/labs/plcpro-ui.js',
  'src/labs/hmi-core.js',
  'src/labs/mes-core.js', 'src/labs/mes-ui.js',
  'src/labs/pro-examples.js', 'src/labs/pro-example-cpm.js', 'src/labs/pro-example-cpm-plant.js',
  'src/labs/hmi-ui.js',
  'src/labs/plant-core.js',
  'src/labs/plant-images.js',
  'src/labs/plant-library.js',
  'src/labs/plant-library-ui.js',
  'src/import/nrbf.js',
  'src/import/plclab.js',
  'src/import/plclab-v4.js',
  'src/labs/plant-ui.js',
  'src/labs/sql-core.js',
  'src/labs/sql-ui.js',
  'src/labs/answer-ui.js',
  'src/labs/drawing-ui.js',
  // Datenbanken des SQL-Labors (fahrradvermietung_7 mit 1,2 MB erst beim ersten Öffnen).
  'src/labs/sql-db/fahrschule_1.sql',
  'src/labs/sql-db/fahrschule_3.sql',
  'src/labs/sql-db/fahrschule_5.sql',
  'src/labs/sql-db/fahrradvermietung_1.sql',
  'src/labs/sql-db/fahrradvermietung_4.sql',
  'src/labs/sql-db/kino_1.sql',
  'src/labs/sql-db/musikschule_4.sql',
  'src/vendor/sqljs/sql-wasm.js',
  'src/vendor/sqljs/sql-wasm.wasm',
  'src/doc/docspec.js',
  'src/doc/ids.js',
  'src/doc/image-group.js',
  'src/doc/mathml-latex.js',
  'src/doc/md-lenient.js',
  'src/doc/paste.js',
  'src/doc/rtf-images.js',
  'src/doc/pm-convert.js',
  'src/doc/pm-markdown.js',
  'src/doc/pm-schema.js',
  'src/doc/pm-tiptap.js',
  'src/doc/symbol-font.js',
  'src/editor/block-dialog.js',
  'src/editor/paragraph-dialog.js',
  'src/editor/special-chars.js',
  'src/editor/link-dialog.js',
  'src/editor/pm-link.js',
  'src/ink/template-head.js',
  'src/ink/form-state.js',
  // Python-Blöcke: der Teil der App (Pyodide selbst kommt erst beim ersten Lauf, siehe unten).
  'src/python/python-run.js',
  'src/python/py-worker.js',
  'src/python/lm.py',
  // HTML-Apps aus der .zlm
  'src/apps/html-app-offline.js',
  'src/apps/lm-bridge.js',
  'src/editor/pm-editor.js',
  'src/editor/pm-gutter.js',
  'src/editor/pm-block-marks.js',
  'src/editor/pm-ids.js',
  'src/editor/pm-delete.js',
  'src/editor/table-split.js',
  'src/editor/pm-toolbar.js',
  'src/editor/image-crop.js',
  'src/editor/drawio.js',
  'src/editor/table-props.js',
  'src/util/dom.js',
  'src/util/icons.js',
  'src/vendor/fflate/fflate.js',
  'src/vendor/tiptap/tiptap.mjs',
  'src/zlm/zlm.js',
  'src/css/text-editor.css',
  // Alles Übrige der App, damit sie schon nach dem ersten Besuch ohne Netz startet.
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
  'src/doc/block-ops.js', 'src/doc/block-space.js',
  'src/doc/include.js',
  'src/doc/latex.js',
  'src/doc/page-breaks.js',
  'src/doc/page-layout.js',
  'src/doc/page-map.js',
  'src/import/import.js',
  'src/import/odt-core.js',
  'src/import/odt.js',
  'src/ink/ink-editor.js',
  'src/ink/ink-geometry.js',
  'src/ink/ink-print.js',
  'src/ink/ink-rich-editor.js',
  'src/ink/ink-rich.js',
  'src/ink/ink-ruler.js',
  'src/ink/ink-shapes.js',
  'src/ink/ink-view.js',
  'src/modules/answer-eval.js',
  'src/modules/branching.js',
  'src/modules/dictation.js',
  'src/modules/formula.js',
  'src/modules/h5p-renderer.js',
  'src/modules/puzzle-views.js',
  'src/modules/puzzles.js',
  'src/modules/seeded-order.js',
  'src/modules/video.js',
  'src/print/render-job.js',
  'src/vendor/modern-screenshot/index.mjs',
  // Schrift des Blatts, sonst springen offline die Zeilen.
  'src/fonts/LiberationMono-Bold.woff2',
  'src/fonts/LiberationMono-Regular.woff2',
  'src/fonts/LiberationSans-Bold.woff2',
  'src/fonts/LiberationSans-BoldItalic.woff2',
  'src/fonts/LiberationSans-Italic.woff2',
  'src/fonts/LiberationSans-Regular.woff2',
];

self.addEventListener('install', (e) => {
  // Einzeln, damit eine fehlende Datei nicht alles verhindert.
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(CORE.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // Pyodide einer früheren Version wegräumen (25 MB).
  for (const name of await caches.keys()) if (name.startsWith('lm-editor-pyodide-') && name !== PY_CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

// input() im Python-Block (src/python/py-worker.js): Der Worker fragt synchron …/__py-input__?key=… an;
// die Antwort kommt erst, wenn die Seite die Eingabe schickt (wie py-sw.js in LearningModules).
const waiting = new Map();
const answers = new Map();
self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type !== 'py-input-answer' || typeof d.key !== 'string') return;
  const done = waiting.get(d.key);
  if (done) { waiting.delete(d.key); done(String(d.value ?? '')); } else answers.set(d.key, String(d.value ?? ''));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (url.origin === self.location.origin && url.pathname.endsWith('/__py-input__')) {
    const key = url.searchParams.get('key') || '';
    e.respondWith(new Promise((resolve) => {
      const done = (value) => resolve(new Response(value, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } }));
      if (answers.has(key)) { const value = answers.get(key); answers.delete(key); done(value); } else waiting.set(key, done);
    }));
    return;
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // Auskünfte des Servers nie aus dem Cache: ohne Netz soll die Frage danach scheitern.
  if (url.pathname.startsWith('/api/')) return;
  // draw.io neben dem Editor hat seinen eigenen Service Worker (app/drawio-offline.js).
  if (url.pathname.includes('/vendor/drawio/')) return;
  // Python (vendor/pyodide/, gut 25 MB): Dateien mit fester Version – einmal geholt, dann aus dem Cache
  // (auch online, das spart jedes Mal den Abgleich). Geholt wird erst beim ersten Python-Block.
  if (url.pathname.includes('/vendor/pyodide/')) {
    e.respondWith((async () => {
      const cache = await caches.open(PY_CACHE);
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) await cache.put(req, res.clone());
      return res;
    })());
    return;
  }
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) await cache.put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
