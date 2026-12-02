// „Wörter ziehen“: Text und Wörter stehen im zweigeteilten Rahmen des Quiz – breit nebeneinander,
// schmal untereinander. Kein Streifen neben dem Blatt (früher im Stift-Editor: dockBank).
// Teil 1 liest nur Quelltext und läuft immer. Teil 2 misst im echten Browser (Chrome + puppeteer-core);
// fehlt eins von beiden, wird er übersprungen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = (p) => readFileSync(join(ROOT, p), 'utf8');

test('Quelltext: Wortablage steht im Quiz neben bzw. unter dem Text', () => {
  const renderer = src('src/modules/h5p-renderer.js');
  const block = renderer.slice(renderer.indexOf("case 'dragTheWords'"));
  assert.match(block, /<div class="dtw-split">\s*<div class="dtw-text-area"[^>]*><\/div>\s*<div class="dtw-word-bank"/,
    'Text und Wortablage gehören gemeinsam in .dtw-split');
  const css = src('src/css/modules.css');
  assert.match(css, /\.dtw-container\s*\{[^}]*container-type:\s*inline-size/, '.dtw-container ist der Container für die Umstellung');
  assert.match(css, /@container\s*\(min-width:[^)]*\)\s*\{[^@]*\.dtw-split\s*\{[^}]*flex-direction:\s*row/, 'breit: nebeneinander');
});

test('Quelltext: Stift-Editor nimmt die Wörter nicht aus dem Quiz heraus', () => {
  const ink = src('src/ink/ink-editor.js');
  assert.doesNotMatch(ink, /dtw-word-bank/, 'ink-editor.js darf die Wortablage nicht anfassen');
  assert.doesNotMatch(ink, /dockBank|ink-bank-side/, 'kein Streifen neben dem Blatt');
  assert.doesNotMatch(src('src/css/ink.css'), /ink-bank-side|ink-has-bank/, 'keine Leiste rechts, kein Rand dafür');
});

// ---------- im Browser ----------

const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', process.env.CHROME_PATH].find((p) => p && existsSync(p));
let puppeteer = null;
try { puppeteer = (await import('puppeteer-core')).default; } catch (_) { /* nicht installiert */ }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const PAGE = `<!DOCTYPE html><html><head><link rel="stylesheet" href="/src/css/modules.css">
<style>body{margin:0;font-family:sans-serif} .box{border:1px solid #ccc;margin:10px}</style></head><body>
<div class="box" id="wide" style="width:760px"></div><div class="box" id="narrow" style="width:380px"></div>
<div class="box" id="doc" style="width:700px"><div class="docspec"><div class="ds-quiz"></div></div></div>
<script type="module">
import { H5pRenderer } from '/src/modules/h5p-renderer.js';
const r = new H5pRenderer({ host: {} });
const c = { taskDescription: 'Ordne die Wörter.', textField: 'Satz: *We* *are* *going* *to* *Spain* *by* *plane*.' };
document.getElementById('wide').appendChild(r.createTypePreview('dragTheWords', c, {}));
document.getElementById('narrow').appendChild(r.createTypePreview('dragTheWords', c, {}));
document.querySelector('#doc .ds-quiz').appendChild(r.createTypePreview('dragTheWords', c, {}));
window.ready = true;
</script></body></html>`;

test('Browser: breit nebeneinander, schmal untereinander, immer im Rahmen des Quiz', { skip: !(CHROME && puppeteer) && 'Chrome oder puppeteer-core fehlt' }, async () => {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE); return; }
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewport({ width: 1000, height: 900 });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.ready, { timeout: 10000 });
    const m = await page.evaluate(() => Object.fromEntries(['wide', 'narrow', 'doc'].map((id) => {
      const box = (sel) => { const r = document.querySelector(`#${id} ${sel}`).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
      return [id, { frame: box('.dtw-container'), text: box('.dtw-text-area'), bank: box('.dtw-word-bank'),
        chips: document.querySelectorAll(`#${id} .dtw-word-bank .dtw-chip`).length }];
    })));
    assert.deepEqual(errors, []);
    const inside = (a, f, name) => assert.ok(a.l >= f.l - 1 && a.r <= f.r + 1 && a.t >= f.t - 1 && a.b <= f.b + 1, `${name}: Wortablage liegt im Rahmen des Quiz`);
    for (const [id, v] of Object.entries(m)) {
      assert.equal(v.chips, 7, `${id}: alle Wörter in der Ablage`);
      inside(v.bank, v.frame, id);
    }
    // breit (auch im Dokument): Wörter rechts neben dem Text, auf gleicher Höhe beginnend
    for (const id of ['wide', 'doc']) {
      assert.ok(m[id].bank.l >= m[id].text.r - 1, `${id}: Wörter stehen rechts vom Text`);
      assert.ok(m[id].bank.t < m[id].text.b, `${id}: Wörter beginnen neben dem Text, nicht darunter`);
    }
    // schmal: Wörter unter dem Text
    assert.ok(m.narrow.bank.t >= m.narrow.text.b - 1, 'schmal: Wörter stehen unter dem Text');
  } finally {
    await browser.close();
    server.close();
  }
});
