// ==================== EINGEBAUTES MES (SPS-Labor Pro): BEDIENUNG ====================
//
// Ansicht „SPS ↔ MES“: Auftragstabelle (welcher Träger, welcher Schritt, welche Station, welche Parameter) mit dem
// Stand der Bearbeitung im Lauf und das Protokoll der Anfragen. Rechnen und Schnittstelle: mes-core.js.

import { h, field } from './labs.js';
import { MES_DB, MES_STATUS_LABEL, MES_SERVICE_LABEL, mesDefault, mesRows, mesResName, mesEnsureBlocks, mesProblem } from './mes-core.js';

const int = (v) => Math.trunc(Number(v) || 0);

/**
 * ctx: { getSt, teacher, uid, run() → Laufzeit des MES oder null, rt() → Laufzeit der SPS oder null,
 *        structure() – Bausteine geändert (neu übersetzen), save() – nur speichern, die Simulation läuft weiter }
 */
export function mountMes(ctx) {
  let host = null;
  let logKey = '';
  const mes = () => ctx.getSt().mes;
  const can = () => ctx.teacher || !mes()?.locked;
  const save = () => { ctx.save(); render(host); };

  function render(el) {
    host = el;
    logKey = '';
    const m = mes();
    const head = h('h4', { class: 'pro-h', text: '🏭 Schnittstelle SPS ↔ MES' });
    if (!m) {
      el.replaceChildren(head,
        h('p', { class: 'lab-hint', text: `Das MES (Fertigungsleitsystem) weiß, was an welchem Werkstückträger zu tun ist. Die SPS fragt es über einen Datenbaustein ("${MES_DB}".Query) – in der echten Anlage über OPC UA. Hier beantwortet das Labor die Anfragen aus einer Auftragstabelle.` }),
        h('button', { type: 'button', class: 'lab-btn', title: `Auftragstabelle anlegen, dazu den Datenbaustein ${MES_DB} mit seinen PLC-Datentypen`, onclick: () => {
          const st = ctx.getSt();
          st.mes = mesDefault();
          mesEnsureBlocks(st);
          ctx.structure();
        } }, '🏭 MES einrichten'));
      return;
    }
    const ok = can();
    const par = [0, 1, 2, 3].map((i) => m.par?.[i] ?? '');
    const num = (r, get, set, title, size = 3) => field(String(get()), (v) => { set(int(v)); save(); }, { size, inputmode: 'numeric', disabled: !ok, title, class: 'mes-num' });
    const resources = m.resources || [];
    const rows = mesRows(m).map((r) => h('tr', { 'data-mes-row': r.id },
      h('td', {}, num(r, () => int(r.carrier), (v) => { r.carrier = v; }, 'Nummer des Werkstückträgers')),
      h('td', {}, num(r, () => int(r.step), (v) => { r.step = v; }, 'Schritt im Auftrag: Es gilt immer der kleinste, der noch nicht fertig ist', 2)),
      h('td', {}, resources.length ? h('select', { disabled: !ok, title: 'Station, die den Schritt ausführt', onchange: (e) => { r.res = int(e.target.value); save(); } },
        ...resources.map((x) => h('option', { value: String(int(x.id)), selected: int(x.id) === int(r.res) }, `${int(x.id)} ${x.name || ''}`)),
        ...(resources.some((x) => int(x.id) === int(r.res)) ? [] : [h('option', { value: String(int(r.res)), selected: true }, String(int(r.res)))]))
        : num(r, () => int(r.res), (v) => { r.res = v; }, 'Nummer der Station')),
      ...par.map((label, i) => h('td', {}, num(r, () => int(r.par?.[i]), (v) => { r.par = [0, 1, 2, 3].map((k) => (k === i ? v : int(r.par?.[k]))); }, label || `Parameter ${i + 1}`))),
      h('td', {}, h('span', { class: 'mes-status', 'data-mes-status': r.id, text: MES_STATUS_LABEL.open })),
      h('td', { class: 'lab-acts' }, ok ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Zeile löschen', onclick: () => { m.rows = mesRows(m).filter((x) => x !== r); save(); } }, '✕') : null)));
    const addRow = () => {
      const last = mesRows(m).at(-1);
      m.rows = [...mesRows(m), { id: ctx.uid('m'), carrier: last ? int(last.carrier) + 1 : 1, step: 1, res: last ? int(last.res) : int(resources[0]?.id) || 1, par: last ? [0, 1, 2, 3].map((i) => int(last.par?.[i])) : [0, 0, 0, 0] }];
      save();
    };
    el.replaceChildren(...[
      head,
      h('p', { class: 'lab-hint', text: `Die SPS fragt über "${m.db || MES_DB}".Query: xStart setzen → das MES antwortet mit xQryBusy → xStart zurücknehmen → die Antwort steht da, sobald xQryBusy zurückgeht. Aufträge lassen sich auch im Lauf ändern.` }),
      h('div', { class: 'lab-err', 'data-mes-problem': '1' }),
      h('div', { class: 'mes-scroll' }, h('table', { class: 'lab-table mes-table' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Träger-Nr.' }), h('th', { text: 'Schritt' }), h('th', { text: 'Station' }),
          ...par.map((label, i) => h('th', {}, ctx.teacher ? field(label, (v) => { m.par = par.map((p, k) => (k === i ? v.trim() : p)); save(); }, { size: 9, title: `Beschriftung von Parameter ${i + 1}`, placeholder: `Parameter ${i + 1}` }) : h('span', { text: label || `Parameter ${i + 1}` }))),
          h('th', { text: 'Stand' }), h('th', {}))),
        h('tbody', {}, ...rows))),
      !rows.length ? h('p', { class: 'lab-hint', text: 'Noch keine Aufträge: Das MES lässt alle Träger durch.' }) : null,
      h('div', { class: 'lab-row' },
        ok ? h('button', { type: 'button', class: 'lab-btn', onclick: addRow, disabled: rows.length >= 100 }, '+ Auftrag') : null,
        h('button', { type: 'button', class: 'lab-btn', 'data-mes-reset': '1', title: 'Alle Aufträge wieder auf „offen“ setzen (im Lauf)', onclick: () => { const r = ctx.run(); if (r) { r.status = {}; live(); } } }, '↺ Alle wieder offen'),
        ctx.teacher ? h('button', { type: 'button', class: `lab-mini${m.locked ? ' lab-on' : ''}`, title: m.locked ? 'Für Schüler fest (nur ansehen) – klicken: freigeben' : 'Auftragstabelle für Schüler festlegen', onclick: () => { if (m.locked) delete m.locked; else m.locked = true; save(); } }, m.locked ? '🔒 fest' : '🔓') : m.locked ? h('span', { title: 'vorgegeben', text: '🔒' }) : null,
        ctx.teacher ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'MES entfernen (die Bausteine bleiben)', onclick: () => { if (!confirm('Auftragstabelle entfernen?')) return; delete ctx.getSt().mes; save(); } }, '✕ MES') : null),
      ok ? h('div', { class: 'lab-row' }, h('span', { class: 'lab-label', text: 'Stationen:' }),
        ...resources.map((x) => h('span', { class: 'mes-res' },
          field(String(int(x.id)), (v) => { x.id = int(v); save(); }, { size: 2, title: 'Nummer der Station (Ressource)', class: 'mes-num' }),
          field(x.name ?? '', (v) => { x.name = v.trim(); save(); }, { size: 8, title: 'Name der Station' }),
          resources.length > 1 ? h('button', { type: 'button', class: 'lab-mini lab-del', title: 'Station löschen', onclick: () => { m.resources = resources.filter((y) => y !== x); save(); } }, '✕') : null)),
        h('button', { type: 'button', class: 'lab-mini', title: 'Station ergänzen', onclick: () => { m.resources = [...resources, { id: Math.max(0, ...resources.map((x) => int(x.id))) + 1, name: '' }]; save(); } }, '+')) : null,
      h('div', { class: 'lab-label', text: 'Protokoll' }),
      h('ol', { class: 'mes-log', 'data-mes-log': '1' }),
    ].filter(Boolean));
    live();
  }

  /** Im Lauf: Stand je Zeile und Protokoll nachführen. */
  function live() {
    const m = mes();
    if (!host || !m) return;
    const r = ctx.run();
    const prob = host.querySelector('[data-mes-problem]');
    if (prob) { const t = mesProblem(ctx.getSt(), ctx.rt()); if (prob.textContent !== (t ? `⚠ ${t}` : '')) prob.textContent = t ? `⚠ ${t}` : ''; }
    const reset = host.querySelector('[data-mes-reset]');
    if (reset) reset.disabled = !r;
    host.querySelectorAll('[data-mes-status]').forEach((s) => {
      const v = r?.status[s.dataset.mesStatus] || 'open';
      if (s.dataset.v === v) return;
      s.dataset.v = v;
      s.textContent = MES_STATUS_LABEL[v];
    });
    const ol = host.querySelector('[data-mes-log]');
    const last = r?.log.at(-1);
    const key = `${r?.log.length || 0}|${last?.t ?? ''}`;
    if (!ol || (key === logKey && ol.childElementCount)) return;
    logKey = key;
    ol.replaceChildren(...(r?.log.length ? [...r.log].reverse().slice(0, 40).map((l) => h('li', { class: l.level === 'warn' ? 'mes-warn' : '' },
      h('span', { class: 'mes-time', text: `${(l.t / 1000).toFixed(1)} s` }), ` Träger ${l.carrier}, ${mesResName(m, l.res)} – ${MES_SERVICE_LABEL[l.service] || 'Unbekannt'}: ${l.message}`))
      : [h('li', { class: 'lab-hint', text: r ? 'Noch keine Anfrage.' : 'Erscheint im Lauf (▶ Start).' })]));
  }

  return { render, live };
}
