// Broschüre für die Startseite (examples/broschuere.zlm) aus einer Schülerfassung bauen, die über den Link
// in LearningModules gespeichert wurde (💾 → Als .zlm-Datei speichern):
//   node tools/broschuere.mjs "Interaktives Lernen mit LearningModules.zlm"
// Entfernt die Serveradresse und die Eingaben und verkleinert große JPEGs (braucht ImageMagick, `convert`).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { readZlm, writeZlm } from '../src/zlm/zlm.js';
import { newBlockId } from '../src/doc/ids.js';

const src = process.argv[2];
if (!src) { console.error('Aufruf: node tools/broschuere.mjs datei.zlm'); process.exit(1); }
const doc = readZlm(readFileSync(src));
if (doc.manifest.variant !== 'student') { console.error('Bitte die Schülerfassung nehmen – sie enthält keine Lösungen.'); process.exit(1); }
const host = doc.manifest.source ? new URL(doc.manifest.source).host : null;
delete doc.manifest.source;
// Neue Kennung je Stand: Ein Entwurf der alten Broschüre im Browser verdeckt die neue nicht.
doc.manifest.id = newBlockId() + newBlockId();
doc.layers = {};
const small = (b64) => {
  const out = execFileSync('convert', ['jpeg:-', '-resize', '640x640>', '-strip', '-quality', '82', 'jpeg:-'], { input: Buffer.from(b64, 'base64'), maxBuffer: 1 << 26 }).toString('base64');
  return out.length < b64.length ? out : b64;
};
doc.modules = JSON.parse(JSON.stringify(doc.modules).replace(/data:image\/jpeg;base64,([A-Za-z0-9+/=]{100000,})/g, (_, b) => `data:image/jpeg;base64,${small(b)}`));
if (host && JSON.stringify([doc.manifest, doc.spec, doc.modules]).includes(host)) { console.error(`Im Dokument steht noch ${host}.`); process.exit(1); }
const bytes = writeZlm(doc);
writeFileSync(new URL('../examples/broschuere.zlm', import.meta.url), bytes);
console.log(`examples/broschuere.zlm: ${(bytes.length / 1e6).toFixed(1)} MB, Kennung ${doc.manifest.id}`);
