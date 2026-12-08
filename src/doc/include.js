// ==================== DOKUMENT EINBINDEN (Baustein include) ====================
//
// { type: 'include', id, topicId, title, blocks, sourceOrientation?, changed?, at? }
// Bindet das Dokument eines anderen Lernthemas ein (docs/plan-links-zusammenstellen.md, Stufe C).
// `blocks` ist eine Abschrift der Quelle: Gepflegt wird an der Quelle, der Server zieht die Abschrift
// nach jedem Speichern der Quelle nach (links/include-sync) – so sehen Druck, Schüler, OneNote, .zlm …
// immer fertige Bausteine. Klassenarbeiten, die schon zugewiesen sind, frieren ein: dort setzt der
// Server nur `changed: true` („Quelle geändert – übernehmen?“).
// Eine Ebene: Ein eingebundenes Dokument bringt selbst kein `include` mit (dessen Abschrift wird aufgelöst).
// IDs der Abschrift: ID des include + ID in der Quelle – eindeutig im Dokument und gleich bei jeder
// neuen Abschrift (Stift-Striche und Antworten bleiben am Baustein).
//
// Ohne DOM und ohne weitere Importe außer ids.js – läuft im Browser, unter Node und im Server (browser-module.ts).

import { isBlockId } from './ids.js';

export const INCLUDE_TYPE = 'include';

/** ID eines Bausteins der Abschrift: include-ID + Quell-ID (höchstens 32 Zeichen, nur a–z0–9). */
export function includedId(includeId, sourceId) {
  const a = String(includeId || '').replace(/[^a-z0-9]/g, '');
  const b = String(sourceId || '').replace(/[^a-z0-9]/g, '');
  const id = `${a}${b}`.slice(0, 32);
  return isBlockId(id) ? id : undefined;
}

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/** Bausteine der Quelle ohne eigene include (deren Abschrift tritt an ihre Stelle – nur eine Ebene). */
function withoutIncludes(blocks) {
  const out = [];
  for (const b of Array.isArray(blocks) ? blocks : []) {
    if (b && typeof b === 'object' && b.type === INCLUDE_TYPE) out.push(...withoutIncludes(b.blocks));
    else out.push(b);
  }
  return out;
}

/** IDs aller Bausteine (auch in Kästen, Lösungen, Spalten, Tabellenzellen) mit dem Präfix versehen. */
function prefixIds(blocks, includeId) {
  const walk = (list) => {
    for (const b of Array.isArray(list) ? list : []) {
      if (!b || typeof b !== 'object') continue;
      if (typeof b.id === 'string' && b.id) {
        const id = includedId(includeId, b.id);
        if (id) b.id = id; else delete b.id;
      }
      walk(b.blocks);
      if (b.type === 'table') for (const row of [b.header, ...(b.rows || [])]) if (Array.isArray(row)) row.forEach((c) => walk(c?.blocks));
    }
  };
  walk(blocks);
  return blocks;
}

/**
 * Abschrift der Quelle für den Baustein `include`: tiefe Kopie, ohne include, IDs mit Präfix.
 * `source`: DocSpec der Quelle ({ content }) – oder ihre Bausteine.
 */
export function includeSnapshot(include, source) {
  const content = Array.isArray(source) ? source : source?.content;
  return prefixIds(clone(withoutIncludes(content || [])), include?.id || '');
}

/**
 * Den Baustein mit neuer Abschrift: Titel, Ausrichtung der Quelle, Zeitpunkt; `changed` entfällt.
 * Ändert `include` nicht, liefert einen neuen Baustein.
 */
export function refreshInclude(include, source, { title, sourceOrientation, at } = {}) {
  const next = { ...include, blocks: includeSnapshot(include, source) };
  if (title !== undefined) next.title = String(title || '');
  if (sourceOrientation === 'landscape' || sourceOrientation === 'portrait') next.sourceOrientation = sourceOrientation;
  else if (sourceOrientation === null) delete next.sourceOrientation;
  next.at = at || new Date().toISOString();
  delete next.changed;
  return next;
}

/** Gleicher Inhalt? (Abschrift gegen frische Abschrift – nur die Bausteine) */
export function sameSnapshot(a, b) {
  return JSON.stringify(a || []) === JSON.stringify(b || []);
}

/** Alle include-Bausteine der obersten Ebene (nur dort stehen sie). */
export function includesOf(spec) {
  return (Array.isArray(spec?.content) ? spec.content : []).filter((b) => b && typeof b === 'object' && b.type === INCLUDE_TYPE);
}

/** Lernthemen, die `spec` einbindet. */
export function includedTopicIds(spec) {
  return [...new Set(includesOf(spec).map((b) => b.topicId).filter((x) => typeof x === 'string' && x))];
}

/**
 * Für Druck und Seitenrechnung: include in der obersten Ebene auflösen. Hat die Quelle die andere
 * Ausrichtung als das Dokument (`docOrientation`), wird ihre Abschrift ein Hoch-/Querformat-Bereich
 * (Stufe B) – Bereiche in der Abschrift gehen dann in ihm auf (Bereiche lassen sich nicht schachteln).
 */
export function expandIncludes(content, docOrientation = 'portrait') {
  const out = [];
  for (const b of Array.isArray(content) ? content : []) {
    if (!b || typeof b !== 'object' || b.type !== INCLUDE_TYPE) { out.push(b); continue; }
    const inner = Array.isArray(b.blocks) ? b.blocks : [];
    const turn = (b.sourceOrientation === 'landscape' || b.sourceOrientation === 'portrait') && b.sourceOrientation !== (docOrientation === 'landscape' ? 'landscape' : 'portrait');
    if (turn) {
      const flat = inner.flatMap((x) => (x && typeof x === 'object' && x.type === 'orientation' ? (x.blocks || []) : [x]));
      out.push({ type: 'orientation', ...(b.id ? { id: b.id } : {}), orientation: b.sourceOrientation, blocks: flat });
    } else out.push(...inner);
  }
  return out;
}

/** Spec mit aufgelösten include (neues Objekt, `content` ersetzt). */
export function expandSpecIncludes(spec, docOrientation = 'portrait') {
  if (!spec || !Array.isArray(spec.content) || !spec.content.some((b) => b && b.type === INCLUDE_TYPE)) return spec;
  return { ...spec, content: expandIncludes(spec.content, docOrientation) };
}

/** Verbindung lösen: die Bausteine der Abschrift an Stelle des include (IDs bleiben – Striche auch). */
export function unlinkInclude(include) {
  return clone(Array.isArray(include?.blocks) ? include.blocks : []);
}
