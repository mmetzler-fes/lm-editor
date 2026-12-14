// ==================== EINGEBAUTES MES (SPS-Labor Pro): KERN ====================
//
// Das MES weiß, was mit welchem Werkstückträger zu tun ist. Die SPS fragt es über einen Datenbaustein
// (vorgegeben: "dbMesUA".Query) – dieselbe Schnittstelle, die in der echten Anlage über OPC UA gelesen und
// geschrieben wird. Ohne DOM: Der Server lädt die Datei für den Druck mit; Importe nur einzeilig aus
// Geschwisterdateien, "export" nur vor function/const/class am Zeilenanfang.
//
// Stand des Labors (st.mes):
//   { db, par: [Beschriftung der 4 Parameter], resources: [{ id, name }],
//     rows: [{ id, carrier, step, res, par: [p1, p2, p3, p4] }], locked }
// Der Stand der Bearbeitung (offen → aktiv → fertig) und das Protokoll gehören zum Lauf, nicht ins Dokument.
//
// Handshake: SPS setzt xStart → MES setzt xQryBusy → SPS nimmt xStart zurück → MES schreibt die Antwort
// und nimmt xQryBusy zurück.
//   uiMClass/uiMNo  100/3  GetOp: Was ist mit dem Träger zu tun?   101/10 OpStart   101/20 OpEnd
// Keine Operation: udiONo = uiOPos = uiOpNo = 0.

import { plcBlocks, plcBlockByName, plcNewBlock, plcNextNo } from './plc-core.js';

export const MES_DB = 'dbMesUA';
export const MES_SERVICES = { '100/3': 'GET_OP', '101/10': 'OP_START', '101/20': 'OP_END' };
export const MES_SERVICE_LABEL = { GET_OP: 'Anfrage', OP_START: 'Bearbeitung beginnt', OP_END: 'Bearbeitung fertig' };
export const MES_STATUS_LABEL = { open: 'offen', active: 'in Arbeit', done: 'fertig' };
/** So lange lässt das MES die SPS warten (ms) – damit man xQryBusy sieht und die Schritte zu ihrem Recht kommen. */
const ANSWER_MS = 300;
const MAX_LOG = 100;
/** Felder von "dbMesUA".Query. */
const QUERY = [
  ['uiMClass', 'UINT', 'Nachrichtenklasse'], ['uiMNo', 'UINT', 'Nachrichtennummer'], ['uiResourceId', 'UINT', 'Station (Ressource)'],
  ['udiONo', 'UDINT', 'Auftragsnummer, 0 = keine Operation'], ['uiOPos', 'UINT', 'Auftragsposition'], ['uiOpNo', 'UINT', 'Nummer der Operation'],
  ['uiCarrierId', 'UINT', 'Nummer des Werkstückträgers'], ['adiPar', 'ARRAY[1..16] OF DINT', 'Parameter der Operation'],
  ['xStart', 'BOOL', 'SPS: Anfrage starten'], ['xQryBusy', 'BOOL', 'MES: Anfrage in Arbeit'],
];
const lc = (s) => String(s ?? '').trim().toLowerCase();
const int = (v) => Math.trunc(Number(v) || 0);

export function mesDefault() {
  return { db: MES_DB, par: ['Parameter 1', 'Parameter 2', 'Parameter 3', 'Parameter 4'], resources: [{ id: 1, name: 'Station 1' }], rows: [] };
}
export const mesRows = (mes) => (Array.isArray(mes?.rows) ? mes.rows.filter((r) => r && typeof r === 'object') : []);
export const mesResName = (mes, id) => (mes?.resources || []).find((r) => int(r.id) === int(id))?.name || `Ressource ${int(id)}`;

/** Datenbaustein der Schnittstelle samt PLC-Datentypen anlegen, soweit sie fehlen. */
export function mesEnsureBlocks(st) {
  const blocks = (st.blocks ||= []);
  const uid = () => `m${Math.random().toString(36).slice(2, 8)}`;
  const vars = (list) => list.map(([name, type, comment]) => ({ id: uid(), name, type, init: '', comment }));
  const name = String(st.mes?.db || MES_DB).trim();
  const udt = (n, comment, fields) => { if (!plcBlockByName(st, n)) blocks.push({ ...plcNewBlock(st, 'UDT', { name: n, vars: { fields: vars(fields) } }), comment }); };
  udt('stMESQuery', 'Anfrage an das MES und Antwort', QUERY);
  udt('stMES', 'Schnittstelle SPS–MES', [['Query', 'stMESQuery', 'Anfrage']]);
  if (!plcBlockByName(st, name)) blocks.push({ ...plcNewBlock(st, 'DB', { name }), no: plcNextNo(st, 'DB'), of: 'stMES', vars: {}, comment: 'Schnittstelle SPS–MES (in der Anlage über OPC UA)' });
}

/** Was fehlt, damit SPS und MES sich verstehen? '' = alles da. rt: Laufzeit (Werte der Datenbausteine). */
export function mesProblem(st, rt) {
  const name = String(st?.mes?.db || MES_DB).trim();
  const db = plcBlocks(st).find((b) => b.type === 'DB' && lc(b.name) === lc(name));
  if (!db) return `Der Datenbaustein "${name}" fehlt`;
  const q = rt?.dbs?.[db.name];
  if (!rt) return '';
  if (!q?.Query || typeof q.Query !== 'object') return `"${name}".Query fehlt (PLC-Datentyp stMESQuery)`;
  const miss = QUERY.map(([n]) => n).filter((n) => !(n in q.Query));
  return miss.length ? `"${name}".Query: es fehlt ${miss.join(', ')}` : '';
}

/** Laufzeit des MES: Status je Zeile, Protokoll, laufende Anfrage. */
export function mesInit() {
  return { status: {}, log: [], req: null, wait: 0 };
}

/** Nächster Schritt eines Trägers: der kleinste noch nicht fertige – nur, wenn er zu dieser Station gehört. */
export function mesNextStep(mes, m, carrier, res) {
  const rows = mesRows(mes).map((r, i) => ({ r, i })).filter(({ r }) => int(r.carrier) === int(carrier) && m.status[r.id] !== 'done')
    .sort((a, b) => int(a.r.step) - int(b.r.step) || a.i - b.i);
  const cur = rows[0];
  return cur && int(cur.r.res) === int(res) ? cur : null;
}

/** Eine Anfrage beantworten. Liefert die Antwort auf GET_OP, sonst null; ändert Status und Protokoll. */
export function mesAnswer(mes, m, { service, carrier, res, t = 0 }) {
  const log = (message, level = 'info') => {
    m.log.push({ t, service, carrier: int(carrier), res: int(res), message, level });
    if (m.log.length > MAX_LOG) m.log.splice(0, m.log.length - MAX_LOG);
  };
  if (!service) { log('unbekannte Anfrage (uiMClass/uiMNo)', 'warn'); return null; }
  const hit = mesNextStep(mes, m, carrier, res);
  if (service === 'GET_OP') {
    if (!hit) { log('keine Operation – Träger durchlassen'); return { oNo: 0, oPos: 0, opNo: 0, par: [0, 0, 0, 0] }; }
    const par = [0, 1, 2, 3].map((i) => int(hit.r.par?.[i]));
    log(`Schritt ${int(hit.r.step)}, Parameter ${par.join('/')}`);
    return { oNo: hit.i + 1, oPos: int(hit.r.step), opNo: int(hit.r.step), par };
  }
  if (!hit) { log('kein passender offener Schritt', 'warn'); return null; }
  if (service === 'OP_START') { m.status[hit.r.id] = 'active'; log(`Schritt ${int(hit.r.step)} gestartet`); }
  if (service === 'OP_END') { m.status[hit.r.id] = 'done'; log(`Schritt ${int(hit.r.step)} abgeschlossen`); }
  return null;
}

/** Nach jedem SPS-Zyklus: Datenbaustein lesen, antworten. m aus mesInit(); dt in ms. Liefert true, wenn sich etwas geändert hat. */
export function mesStep(st, m, rt, dt) {
  if (!st?.mes || !rt?.dbs || mesProblem(st, rt)) return false;
  const name = String(st.mes.db || MES_DB).trim();
  const db = plcBlocks(st).find((b) => b.type === 'DB' && lc(b.name) === lc(name));
  const q = rt.dbs[db.name].Query;
  if (!m.req) {
    if (!q.xStart) return false;
    m.req = { service: MES_SERVICES[`${int(q.uiMClass)}/${int(q.uiMNo)}`] || null, carrier: int(q.uiCarrierId), res: int(q.uiResourceId) };
    m.wait = 0;
    q.xQryBusy = true;
    return true;
  }
  m.wait += dt;
  if (q.xStart || m.wait < ANSWER_MS) return false;
  const a = mesAnswer(st.mes, m, { ...m.req, t: rt.t });
  if (a) {
    q.udiONo = a.oNo;
    q.uiOPos = a.oPos;
    q.uiOpNo = a.opNo;
    a.par.forEach((v, i) => { if (Array.isArray(q.adiPar)) q.adiPar[i] = v; });
  }
  q.xQryBusy = false;
  m.req = null;
  return true;
}

/** Fehler in einer Vorgabe (labValidate). */
export function mesValidate(mes) {
  if (!mes || typeof mes !== 'object' || Array.isArray(mes)) return ['preset.mes: { db, par: [4 Beschriftungen], resources: [{ id, name }], rows: [{ id, carrier, step, res, par: [p1, p2, p3, p4] }] }.'];
  const out = [];
  if (mes.rows !== undefined && (!Array.isArray(mes.rows) || mes.rows.length > 100)) out.push('preset.mes.rows: Auftragstabelle mit höchstens 100 Zeilen.');
  else if (mesRows(mes).some((r) => !r.id || [r.carrier, r.step, r.res].some((v) => !Number.isInteger(Number(v))))) out.push('preset.mes.rows: jede Zeile braucht id, carrier (Trägernummer), step (Schritt) und res (Station) als ganze Zahlen.');
  else if (new Set(mesRows(mes).map((r) => r.id)).size !== mesRows(mes).length) out.push('preset.mes.rows: jede Zeile braucht eine eigene id.');
  if (mes.par !== undefined && (!Array.isArray(mes.par) || mes.par.length > 4)) out.push('preset.mes.par: Beschriftung der höchstens 4 Parameter.');
  return out;
}
