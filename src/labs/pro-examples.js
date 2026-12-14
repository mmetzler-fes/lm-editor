// ==================== SPS-LABOR PRO: BEISPIELPROJEKTE ====================
//
// Ganze Stände des Labors (Bausteine, Anlage, HMI, MES). Geladen erst, wenn jemand eines einsetzt.

export const PRO_EXAMPLES = [
  { key: 'cpm-mes', label: 'CPM-Bohrstation mit MES (Level 3)', title: 'Werkstückträger mit Nummer, Auftragstabelle im MES, Betriebsarten Einrichten und Automatik, Schrittketten als Baustein',
    load: async () => (await import('./pro-example-cpm.js')).cpmDrillingMes() },
];
