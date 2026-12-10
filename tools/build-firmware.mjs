#!/usr/bin/env node
// Firmware LM-ESP32 (SPS-Labor ↔ ESP32) bauen:
//   1. firmware/lm-esp32/lm-esp32.ino aus src/labs/hardware-files.js (esp32Firmware) schreiben,
//   2. mit arduino-cli für den ESP32 übersetzen (Core esp32:esp32),
//   3. Bootloader, Partitionen, boot_app0 und Programm samt Manifest für ESP Web Tools nach src/vendor/lm-esp32/ legen.
//
// Aufruf: node tools/build-firmware.mjs   (arduino-cli im PATH oder ARDUINO_CLI=/pfad/zu/arduino-cli)
// Nur den Sketch schreiben (ohne Übersetzen): node tools/build-firmware.mjs --sketch

import { mkdirSync, writeFileSync, copyFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { esp32Firmware, FIRMWARE_VERSION } from '../src/labs/hardware-files.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sketchDir = join(root, 'firmware', 'lm-esp32');
const outDir = join(root, 'src', 'vendor', 'lm-esp32');
const FQBN = 'esp32:esp32:esp32';

mkdirSync(sketchDir, { recursive: true });
writeFileSync(join(sketchDir, 'lm-esp32.ino'), esp32Firmware());
console.log(`Sketch geschrieben: firmware/lm-esp32/lm-esp32.ino (Version ${FIRMWARE_VERSION})`);
if (process.argv.includes('--sketch')) process.exit(0);

const cli = process.env.ARDUINO_CLI || 'arduino-cli';
const build = mkdtempSync(join(tmpdir(), 'lm-esp32-'));
execFileSync(cli, ['compile', '--fqbn', FQBN, '--output-dir', build, sketchDir], { stdio: 'inherit' });
// Einzelteile statt der ganzen Flash-Datei (merged.bin, 4 MB): Der Bereich der Einstellungen (NVS, 0x9000)
// bleibt so beim Aufspielen einer neuen Version stehen – die Pin-Belegung geht nicht verloren.
const out = (suffix) => {
  const f = readdirSync(build).find((x) => x.endsWith(suffix));
  if (!f) throw new Error(`${suffix} fehlt in der Ausgabe von arduino-cli.`);
  return join(build, f);
};
const core = execFileSync(cli, ['compile', '--fqbn', FQBN, '--show-properties', sketchDir], { encoding: 'utf8' })
  .split('\n').find((l) => l.startsWith('runtime.platform.path='))?.slice('runtime.platform.path='.length).trim();
const bootApp0 = core && join(core, 'tools', 'partitions', 'boot_app0.bin');
if (!bootApp0 || !existsSync(bootApp0)) throw new Error('boot_app0.bin im esp32-Core nicht gefunden.');
mkdirSync(outDir, { recursive: true });
const parts = [
  ['bootloader.bin', out('.ino.bootloader.bin'), 0x1000],
  ['partitions.bin', out('.ino.partitions.bin'), 0x8000],
  ['boot_app0.bin', bootApp0, 0xe000],
  ['lm-esp32.bin', out('.ino.bin'), 0x10000],
];
for (const [name, from] of parts) copyFileSync(from, join(outDir, name));
writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify({
  name: 'LM-ESP32 (SPS-Labor)',
  version: String(FIRMWARE_VERSION),
  new_install_prompt_erase: false,
  builds: [{ chipFamily: 'ESP32', parts: parts.map(([path, , offset]) => ({ path, offset })) }],
}, null, 2)}\n`);
console.log('Fertig: src/vendor/lm-esp32/ (4 Teile + manifest.json)');
