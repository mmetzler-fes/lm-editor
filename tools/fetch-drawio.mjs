#!/usr/bin/env node
// draw.io (jgraph/drawio, Apache 2.0) für den eigenständigen lm-editor: die Web-App nach vendor/drawio/. GitHub Pages
// liefert sie mit aus, damit „Grafik zeichnen (draw.io)“ auch ohne LearningModules-Server geht. Auf einem
// LearningModules-Server kommt draw.io stattdessen von dort (/drawio/, siehe src/app/drawio-offline.js).
//
// Quelle ist das Paket der Veröffentlichung (draw.war) mit fester Version und Prüfsumme. Alles bleibt im Browser:
// Die Einstellungen unten schalten Export- und Symboldienste ab und verbieten Verbindungen zu fremden Adressen.
//
//   node tools/fetch-drawio.mjs [Zielordner]      # Vorgabe: vendor/drawio
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '32.8.8';
const SHA256 = 'cc6328e611ed6c5ccb9d8573ddbe07c5c3f0b4f6a37dde02eb01ff81e121ef98';
const out = resolve(process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'drawio'));

if (!existsSync(join(out, '.version')) || readFileSync(join(out, '.version'), 'utf8').trim() !== VERSION) {
  const res = await fetch(`https://github.com/jgraph/drawio/releases/download/v${VERSION}/draw.war`);
  if (!res.ok) throw new Error(`draw.io ${VERSION}: HTTP ${res.status}`);
  const war = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(war).digest('hex') !== SHA256) throw new Error('draw.io: Prüfsumme stimmt nicht – verworfen.');
  const tmp = mkdtempSync(join(tmpdir(), 'drawio-'));
  writeFileSync(join(tmp, 'draw.war'), war);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // Ohne den Server-Teil (Java) und ohne Entwicklerdateien.
  execFileSync('unzip', ['-q', join(tmp, 'draw.war'), '-d', out, '-x', 'WEB-INF/*', 'META-INF/*', '*.map']);
  rmSync(tmp, { recursive: true, force: true });
  writeFileSync(join(out, '.version'), VERSION);
}

writeFileSync(join(out, 'js', 'PreConfig.js'), `(function () {
  var s = document.createElement('meta');
  s.setAttribute('http-equiv', 'Content-Security-Policy');
  s.setAttribute('content', "default-src 'self'; script-src 'self' 'unsafe-inline'; connect-src 'self' data: blob:; img-src 'self' data: blob: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'self'");
  var t = document.getElementsByTagName('meta')[0];
  t.parentNode.insertBefore(s, t);
})();
window.DRAWIO_PUBLIC_BUILD = true;
window.EXPORT_URL = null;
window.DRAWIO_SERVER_URL = '';
window.DRAWIO_BASE_URL = location.href.replace(/\\/[^/]*$/, '');
window.DRAWIO_VIEWER_URL = null;
window.DRAWIO_LIGHTBOX_URL = null;
window.DRAW_MATH_URL = 'math4/es5';
window.DRAWIO_CONFIG = null;
urlParams['sync'] = 'manual';
`);
writeFileSync(join(out, 'js', 'PostConfig.js'), 'window.ICONSEARCH_PATH = null;\nwindow.ICON_SERVICE_PATH = null;\n');
// Service Worker für draw.io ohne Netz – wie DRAWIO_OFFLINE_JS in LearningModules (src/drawio-proxy.ts): Die zwei
// Einstellungsdateien stehen nicht in der Liste von draw.io, ohne sie bliebe es offline beim Startbild stehen.
writeFileSync(join(out, 'lm-offline.js'), `const LM_CACHE = 'lm-drawio-config';
const LM_FILES = ['js/PreConfig.js', 'js/PostConfig.js'].map((f) => new URL(f, self.location.href).href);
self.addEventListener('install', (e) => e.waitUntil(caches.open(LM_CACHE).then((c) => c.addAll(LM_FILES))));
self.addEventListener('fetch', (e) => {
  const url = e.request.url.split('?')[0];
  if (e.request.method !== 'GET' || !LM_FILES.includes(url)) return;
  e.respondWith(caches.open(LM_CACHE).then(async (c) => {
    try {
      const res = await fetch(e.request);
      if (res.ok) { await c.put(url, res.clone()); return res; }
      return (await c.match(url)) || res;
    } catch (err) {
      const hit = await c.match(url);
      if (hit) return hit;
      throw err;
    }
  }));
});
importScripts('service-worker.js');
`);
console.log(`draw.io ${VERSION} in ${out}`);
