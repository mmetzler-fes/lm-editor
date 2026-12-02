#!/usr/bin/env node
// Python im Browser (Pyodide) für den lm-editor: Python selbst und die Pakete (numpy, matplotlib) nach
// vendor/pyodide/ – GitHub Pages und der Container liefern sie mit aus, kein Browser fragt bei fremden
// Diensten an. Offline gehen die Python-Blöcke, sobald sie einmal geladen waren (sw.js hebt sie auf).
//
// Python kommt als npm-Paket „pyodide“ (Prüfsumme aus dem npm-Verzeichnis), die Pakete aus der
// Veröffentlichung derselben Version (Prüfsumme aus pyodide-lock.json). Die Version ist dieselbe wie in
// LearningModules (dort prüft ein Test, dass beide gleich bleiben).
//
//   node tools/fetch-pyodide.mjs [Zielordner]      # Vorgabe: vendor/pyodide
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PYODIDE_VERSION = '314.0.7';
const PACKAGES = ['numpy', 'matplotlib'];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] || join(root, 'vendor', 'pyodide'));
const hash = (algo, buf, enc = 'hex') => createHash(algo).update(buf).digest(enc);

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// 1. Python selbst aus dem npm-Paket
const marker = join(out, 'pyodide.mjs');
const lockFile = join(out, 'pyodide-lock.json');
const have = existsSync(join(out, '.version')) && readFileSync(join(out, '.version'), 'utf8').trim() === PYODIDE_VERSION;
if (!have || !existsSync(marker) || !existsSync(lockFile)) {
  const meta = JSON.parse((await get(`https://registry.npmjs.org/pyodide/${PYODIDE_VERSION}`)).toString('utf8'));
  const tgz = await get(meta.dist.tarball);
  const [algo, want] = String(meta.dist.integrity).split('-');
  if (hash(algo, tgz, 'base64') !== want) throw new Error('pyodide: Prüfsumme des npm-Pakets stimmt nicht – verworfen.');
  const tmp = mkdtempSync(join(tmpdir(), 'pyodide-'));
  writeFileSync(join(tmp, 'p.tgz'), tgz);
  execFileSync('tar', ['xzf', join(tmp, 'p.tgz'), '-C', tmp]);
  mkdirSync(out, { recursive: true });
  cpSync(join(tmp, 'package'), out, { recursive: true });
  rmSync(tmp, { recursive: true, force: true });
  writeFileSync(join(out, '.version'), PYODIDE_VERSION);
  console.log(`✓ Pyodide ${PYODIDE_VERSION} (${(tgz.length / 1e6).toFixed(1)} MB)`);
}

// 2. Pakete samt Abhängigkeiten, jede Datei gegen ihre Prüfsumme
const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
const wanted = new Set();
const add = (name) => {
  const key = name.toLowerCase();
  if (wanted.has(key)) return;
  const pkg = lock.packages[key];
  if (!pkg) throw new Error(`Paket „${name}“ gibt es in Pyodide ${PYODIDE_VERSION} nicht.`);
  wanted.add(key);
  for (const dep of pkg.depends || []) add(dep);
};
PACKAGES.forEach(add);
const base = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
let fetched = 0;
for (const key of wanted) {
  const { file_name: file, sha256: sum } = lock.packages[key];
  const target = join(out, file);
  if (existsSync(target) && hash('sha256', readFileSync(target)) === sum) continue;
  const buf = await get(base + file);
  if (hash('sha256', buf) !== sum) throw new Error(`${file}: Prüfsumme stimmt nicht – verworfen.`);
  writeFileSync(target, buf);
  fetched++;
}
console.log(`Pyodide ${PYODIDE_VERSION}: ${wanted.size} Pakete in ${out} (${fetched} neu geladen).`);
