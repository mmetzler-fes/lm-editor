// ==================== BEISPIEL: CPM-BOHRSTATION MIT MES (Level 3) ====================
//
// Station der CP-Lab-Bauart: Werkstückträger fahren auf dem Band an den Stopper, die SPS liest die Nummer des
// Trägers (hier: Zahlensteller „WST ID“ statt RFID), fragt das MES, bohrt nach dessen Parametern und meldet fertig.
// Bausteine, Namen und Aufteilung folgen der Musterlösung zu Industrie 4.0 in TIA: fbOpMode mit zwei Betriebsarten
// (Einrichten, Automatik), fbSequencer mit xINIT/xENABLE. Nur auf Anforderung geladen (pro-examples.js).

import { CPM_PLANT } from './pro-example-cpm-plant.js';

let seq = 0;
const id = (p) => `${p}${++seq}`;
// ---------- Deklaration: „name TYP = Startwert // Kommentar“ je Zeile ----------
const decl = (text = '') => text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const m = /^(\S+)\s+(.+?)(?:\s*=\s*(.+?))?(?:\s*\/\/\s*(.*))?$/.exec(l);
  return { id: id('v'), name: m[1], type: m[2], init: m[3] || '', comment: m[4] || '' };
});
const vars = (o) => Object.fromEntries(Object.entries(o).map(([k, t]) => [k, decl(t)]));
// ---------- FUP ----------
const box = (op, extra) => ({ box: { id: id('x'), op, ...extra } });
const pin = (p) => (typeof p === 'string' ? (p.startsWith('!') ? { var: p.slice(1), neg: true } : { var: p }) : p);
const and = (...p) => box('AND', { ins: p.map(pin) });
const or = (...p) => box('OR', { ins: p.map(pin) });
const cmp = (a, op, b) => box('CMP', { cmp: op, ins: [pin(a), pin(String(b))] });
const is = (a, n) => cmp(a, '==', n);
const sr = (mem, s, r) => box('SR', { mem, ins: [pin(s), pin(r)] });
const timer = (op, inst, i, pt) => box(op, { inst, ins: [pin(i), pin(pt)], outs: {} });
const edge = (op, mem, i) => box(op, { mem, ins: [pin(i)] });
const call = (block, inst, args, outs = {}) => box('CALL', { block, inst, args: Object.fromEntries(Object.entries(args).map(([k, p]) => [k, pin(p)])), outs });
/** Zuweisung: Quelle → Ziele; ohne Ziel nur der Aufruf. */
const rung = (src, ...out) => ({ id: id('r'), src: pin(src), coils: out.map((v) => ({ op: '=', var: v })) });
const fup = (title, ...rungs) => ({ id: id('n'), lang: 'FUP', title, rungs });
const scl = (title, code) => ({ id: id('n'), lang: 'SCL', title, code: code.replace(/^\n/, '').replace(/\s+$/, '') });
const block = (type, no, name, comment, v, nets, extra = {}) => ({ id: id('b'), type, no, name, comment, vars: vars(v), ...(nets ? { lang: nets[0].lang, nets } : {}), ...extra });

// ==================== Bausteine ====================

const sequencer = () => block('FB', 25, 'fbSequencer', 'Schrittkette mit 10 Schritten; nicht beschaltete Transitionen sind erfüllt', {
  input: `xINIT BOOL // Kette in den Initialschritt
    xENABLE BOOL = TRUE // 1 = Weiterschalten erlaubt, 0 = Kette bleibt stehen
    xT1_2 BOOL // Transition von Schritt 1 nach 2
    ${[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `xT${n}_${n + 1} BOOL = TRUE`).join('\n')}
    xT10_1 BOOL = TRUE`,
  output: 'iSTEP INT // aktiver Schritt', static: 'iCurStep INT = 1 // aktueller Schritt',
}, [scl('Schritte weiterschalten', `
IF #xINIT THEN
    #iCurStep := 1;
ELSIF #xENABLE THEN
    CASE #iCurStep OF
${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `        ${n}:  IF #xT${n}_${n + 1} THEN #iCurStep := ${n + 1}; END_IF;`).join('\n')}
        10: IF #xT10_1 THEN #iCurStep := 1; END_IF;
        ELSE
            #iCurStep := 1;
    END_CASE;
END_IF;

#iSTEP := #iCurStep;`)]);

const clock = () => block('FB', 20, 'fbClock', 'Taktgenerator', {
  input: 'xACTCLOCK BOOL = TRUE // Takt ein\ntPULSE TIME = T#500ms // Impulsdauer\ntPAUSE TIME = T#500ms // Pausendauer',
  output: 'xCLOCK BOOL // Taktsignal', static: 'tpPulse TP\ntpPause TP',
}, [fup('Impuls und Pause im Wechsel',
  rung(timer('TP', '#tpPulse', and('#xACTCLOCK', '!#tpPause.Q'), '#tPULSE'), '#xCLOCK'),
  rung(timer('TP', '#tpPause', '!#tpPulse.Q', '#tPAUSE')))]);

const opMode = () => block('FB', 14, 'fbOpMode', 'Betriebsarten: Einrichten (Hand) und Automatik, Grundstellungsfahrt, Not-Halt, Fehler', {
  input: `xBTN_TOOL_ON BOOL // Steuerung EIN
    xBTN_TOOL_OFF BOOL = TRUE // Steuerung AUS (Öffner, 0 = betätigt)
    xBTN_START BOOL // Taster Start
    xBTN_STOP BOOL = TRUE // Taster Stopp (Öffner, 0 = betätigt)
    xBTN_RESET BOOL // Taster Reset / Richten
    xMAN_AUTO BOOL // 0 = Einrichten, 1 = Automatik
    xEM_STOP BOOL = TRUE // Not-Halt (Öffner, 0 = betätigt)
    xHOME BOOL // Applikation in Grundstellung
    xERROR BOOL // Sammelfehler`,
  output: `xINIT BOOL // Schrittketten initialisieren
    xAUTO BOOL // Automatikbetrieb aktiv
    xMAN BOOL // Einrichtbetrieb aktiv
    xRESET BOOL // Grundstellungsfahrt aktiv
    xQUIT BOOL // Fehler quittieren
    xACT_APP BOOL // Start betätigt (Automatik)
    xEN_EM_STOP BOOL // Freigabe Not-Halt
    xP_TOOL_ON BOOL // Meldeleuchte Steuerung EIN
    xP_START BOOL // Meldeleuchte Start
    xP_MAN BOOL // Meldeleuchte Einrichten
    xP_RESET BOOL // Meldeleuchte Reset
    xP_ERROR BOOL // Meldeleuchte Fehler`,
  static: `instClock1Hz fbClock // Blinktakt
    instRTrigBtnStart R_TRIG // Flanke Start
    xSREmergencyStop BOOL // Freigabe Not-Halt gespeichert
    xEntryAction BOOL // Einrichten: erster Zyklus erledigt
    iState INT // Zustand`,
  const: `STATE_INIT INT = 0
    STATE_CTRL_OFF INT = 10
    STATE_CTRL_ON INT = 20
    STATE_MAN_PRE INT = 30
    STATE_MAN INT = 31
    STATE_AUTO_PRE INT = 40
    STATE_AUTO INT = 41
    STATE_RESET_REQ INT = 50
    STATE_RESET INT = 51`,
}, [scl('Takt, Flanke, Fehler und Not-Halt', `
#instClock1Hz();
#instRTrigBtnStart(CLK := #xBTN_START);

// Fehler: Leuchte an, Reset blinkt – Reset quittiert
IF #xERROR THEN
    #xP_ERROR := TRUE;
    #xP_RESET := #instClock1Hz.xCLOCK;
    IF #xBTN_RESET THEN
        #xP_ERROR := FALSE;
        #xP_RESET := FALSE;
        #xQUIT := TRUE;
    END_IF;
ELSE
    #xP_ERROR := FALSE;
    #xQUIT := FALSE;
END_IF;

// Not-Halt: nach dem Entriegeln gibt erst Start wieder frei
IF NOT #xEM_STOP THEN
    #xSREmergencyStop := FALSE;
ELSIF #xBTN_START THEN
    #xSREmergencyStop := TRUE;
END_IF;
#xEN_EM_STOP := #xSREmergencyStop;

// aus jedem Zustand: Steuerung AUS
IF NOT #xBTN_TOOL_OFF THEN
    #iState := #STATE_CTRL_OFF;
END_IF;`), scl('Zustände der Betriebsarten', `
CASE #iState OF
    #STATE_INIT:        // Anlauf der Steuerung
        #xINIT := TRUE;
        #iState := #STATE_CTRL_OFF;

    #STATE_CTRL_OFF:    // Steuerung AUS
        #xINIT := FALSE;
        #xP_TOOL_ON := FALSE;
        #xP_START := FALSE;
        #xP_MAN := FALSE;
        #xP_RESET := FALSE;
        #xAUTO := FALSE;
        #xMAN := FALSE;
        #xRESET := FALSE;
        #xACT_APP := FALSE;
        IF #xBTN_TOOL_ON THEN
            #iState := #STATE_CTRL_ON;
        END_IF;

    #STATE_CTRL_ON:     // Steuerung EIN: Betriebsart nach Wahlschalter
        #xP_TOOL_ON := TRUE;
        IF #xMAN_AUTO THEN
            #iState := #STATE_AUTO_PRE;
        ELSE
            #iState := #STATE_MAN_PRE;
        END_IF;

    #STATE_MAN_PRE:     // Einrichten vorgewählt, wartet auf Start
        #xP_START := #instClock1Hz.xCLOCK;
        IF #xBTN_START THEN
            #iState := #STATE_MAN;
        ELSIF #xMAN_AUTO THEN
            #iState := #STATE_CTRL_ON;
        END_IF;

    #STATE_MAN:         // Einrichten aktiv; im ersten Zyklus Ketten zurücksetzen
        #xINIT := NOT #xEntryAction;
        #xEntryAction := TRUE;
        #xP_START := TRUE;
        #xP_MAN := TRUE;
        #xMAN := TRUE;
        IF NOT #xBTN_STOP OR #xMAN_AUTO THEN
            #xINIT := FALSE;
            #xP_START := FALSE;
            #xP_MAN := FALSE;
            #xMAN := FALSE;
            #xEntryAction := FALSE;
            #iState := #STATE_CTRL_ON;
        END_IF;

    #STATE_AUTO_PRE:    // Automatik vorgewählt, wartet auf Start
        #xP_START := #instClock1Hz.xCLOCK;
        IF NOT #xHOME THEN
            #iState := #STATE_RESET_REQ;
        ELSIF #xBTN_START THEN
            #iState := #STATE_AUTO;
        ELSIF NOT #xMAN_AUTO THEN
            #iState := #STATE_CTRL_ON;
        END_IF;

    #STATE_AUTO:        // Automatik aktiv
        #xP_START := TRUE;
        #xAUTO := TRUE;
        #xACT_APP := #instRTrigBtnStart.Q;
        IF NOT #xBTN_STOP OR NOT #xMAN_AUTO THEN
            #xP_START := FALSE;
            #xAUTO := FALSE;
            #xACT_APP := FALSE;
            #iState := #STATE_CTRL_ON;
        END_IF;

    #STATE_RESET_REQ:   // nicht in Grundstellung: Reset anfordern
        #xP_RESET := #instClock1Hz.xCLOCK;
        #xP_START := FALSE;
        IF #xBTN_RESET THEN
            #iState := #STATE_RESET;
        ELSIF #xHOME THEN
            #xP_RESET := FALSE;
            #iState := #STATE_AUTO_PRE;
        ELSIF NOT #xMAN_AUTO THEN
            #xP_RESET := FALSE;
            #iState := #STATE_CTRL_ON;
        END_IF;

    #STATE_RESET:       // Grundstellungsfahrt
        #xP_RESET := TRUE;
        #xRESET := TRUE;
        IF #xHOME THEN
            #xP_RESET := FALSE;
            #xRESET := FALSE;
            #iState := #STATE_AUTO_PRE;
        END_IF;
END_CASE;`)]);

const processControl = () => block('FB', 12, 'fbProcessControl', 'Ablauf der Station: Träger anhalten, Nummer lesen, MES fragen, bearbeiten, melden, weiterfahren', {
  input: `xINIT BOOL // Ablauf zurücksetzen
    xAUTO BOOL // Automatikbetrieb aktiv
    xCARRIER_AV BOOL // Träger am Stopper
    xDRIVE_RDY BOOL = TRUE // Band bereit
    xSTP_RETRACTED BOOL // Stopper ist unten
    xAPP_HOME BOOL // Applikation in Grundstellung
    xAPP_BUSY BOOL // Applikation arbeitet
    xAPP_EN BOOL // Applikation eingeschaltet
    xIDENT_BUSY BOOL // Nummer wird gelesen
    xMES_BUSY BOOL // MES-Anfrage läuft
    tCARRIER_AV TIME = T#300ms // Träger muss so lange am Stopper stehen`,
  output: `xACT_DRIVE BOOL // Band einschalten
    xACT_STP BOOL // Stopper absenken
    xACT_APP BOOL // Applikation starten
    xACT_IDENT BOOL // Nummer lesen
    iACT_MES_CMD INT // Befehl an fbMES4lite (CMD_…)`,
  inout: 'tyPROCESS_DATA TProcessData // Daten zum Träger',
  static: 'iStep INT = 1 // aktueller Schritt\ntonCarrierAv TON // Träger sicher da\ntonNoCarrierAv TON // Träger ist weg',
}, [scl('Initialisierung, Träger erkennen', `
IF #xINIT THEN
    #iStep := 1;
END_IF;

#tonCarrierAv(IN := #xAUTO AND #xCARRIER_AV, PT := #tCARRIER_AV);
#tonNoCarrierAv(IN := NOT #xCARRIER_AV, PT := T#300ms);`), scl('Ablauf', `
CASE #iStep OF
    1:   // Grundzustand
        #xACT_DRIVE := FALSE;
        #xACT_STP := FALSE;
        #xACT_APP := FALSE;
        #xACT_IDENT := FALSE;
        #iACT_MES_CMD := "CMD_IDLE";
        #iStep := 10;

    10:  // warten auf Automatik und Grundstellung
        IF #xAUTO AND #xDRIVE_RDY AND #xAPP_HOME THEN
            #xACT_DRIVE := TRUE;
            #iStep := 11;
        END_IF;

    11:  // warten auf einen Träger am Stopper
        IF #tonCarrierAv.Q THEN
            #xACT_DRIVE := FALSE;
            #iStep := 20;
        END_IF;

    20:  // Nummer des Trägers lesen …
        #xACT_IDENT := TRUE;
        IF #xIDENT_BUSY THEN
            #xACT_IDENT := FALSE;
            #iStep := 21;
        END_IF;

    21:  // … bis sie da ist
        IF NOT #xIDENT_BUSY THEN
            #iStep := 30;
        END_IF;

    30:  // Applikation ausgeschaltet: Träger durchlassen
        IF #xAPP_EN THEN
            #iStep := 110;
        ELSE
            #iStep := 500;
        END_IF;

    // ---------- MES: Was ist mit dem Träger zu tun? ----------
    110:
        #iACT_MES_CMD := "CMD_GET_OP";
        IF #xMES_BUSY THEN
            #iACT_MES_CMD := "CMD_IDLE";
            #iStep := 111;
        END_IF;

    111:
        IF NOT #xMES_BUSY THEN
            #iStep := 120;
        END_IF;

    120: // iStepNo > 0: hier ist etwas zu tun
        IF #tyPROCESS_DATA.iStepNo > 0 THEN
            #iStep := 300;
        ELSE
            #iStep := 500;
        END_IF;

    // ---------- Bearbeiten ----------
    300: // Applikation bereit?
        IF #xAPP_HOME AND NOT #xAPP_BUSY THEN
            #iStep := 310;
        END_IF;

    310: // dem MES den Beginn melden (OpStart)
        #iACT_MES_CMD := "CMD_START_OP";
        IF #xMES_BUSY THEN
            #iACT_MES_CMD := "CMD_IDLE";
            #iStep := 311;
        END_IF;

    311:
        IF NOT #xMES_BUSY THEN
            #iStep := 325;
        END_IF;

    325: // Applikation starten
        #xACT_APP := TRUE;
        IF #xAPP_BUSY THEN
            #xACT_APP := FALSE;
            #iStep := 330;
        END_IF;

    330: // warten, bis die Applikation fertig ist
        IF #xAUTO AND #xAPP_HOME AND NOT #xAPP_BUSY THEN
            #iStep := 340;
        END_IF;

    340: // dem MES das Ende melden (OpEnd)
        #iACT_MES_CMD := "CMD_END_OP";
        IF #xMES_BUSY THEN
            #iACT_MES_CMD := "CMD_IDLE";
            #iStep := 341;
        END_IF;

    341:
        IF NOT #xMES_BUSY THEN
            #iStep := 500;
        END_IF;

    // ---------- Träger weiterfahren lassen ----------
    500:
        #xACT_STP := TRUE;
        #xACT_DRIVE := TRUE;
        IF #xAUTO AND #xSTP_RETRACTED AND #tonNoCarrierAv.Q THEN
            #xACT_STP := FALSE;
            #iStep := 10;
        END_IF;
END_CASE;`)]);

const mes4lite = () => block('FB', 1100, 'fbMES4lite', 'Kommunikation mit dem MES über "dbMesUA" (in der Anlage OPC UA)', {
  input: 'xINIT BOOL // zurücksetzen\niCMD INT // Befehl: CMD_GET_OP, CMD_START_OP, CMD_END_OP',
  output: 'xBUSY BOOL // Anfrage läuft',
  inout: 'tyMES_DATA stMES // Schnittstelle zum MES\ntyPROCESS_DATA TProcessData // Daten zum Träger',
  static: 'iStep INT = 1 // aktueller Schritt',
}, [scl('Anfragen an das MES', `
IF #xINIT THEN
    #iStep := 1;
END_IF;

CASE #iStep OF
    1:  // Schnittstelle in Ruhe
        #tyMES_DATA.Query.xStart := FALSE;
        #tyMES_DATA.Query.xQryBusy := FALSE;
        #iStep := 5;

    5:  // warten auf einen Befehl
        #xBUSY := FALSE;
        IF #iCMD = "CMD_GET_OP" THEN
            #iStep := 10;
        ELSIF #iCMD = "CMD_START_OP" THEN
            #iStep := 15;
        ELSIF #iCMD = "CMD_END_OP" THEN
            #iStep := 20;
        END_IF;

    // ---------- GetOp (100/3): Was ist mit dem Träger zu tun? ----------
    10:
        #xBUSY := TRUE;
        #tyPROCESS_DATA.iResourceID := "RESOURCE_ID";
        #tyMES_DATA.Query.uiMClass := 100;
        #tyMES_DATA.Query.uiMNo := 3;
        #tyMES_DATA.Query.uiResourceId := INT_TO_UINT(#tyPROCESS_DATA.iResourceID);
        #tyMES_DATA.Query.uiCarrierId := INT_TO_UINT(#tyPROCESS_DATA.iCarrierID);
        #tyMES_DATA.Query.xStart := TRUE;
        #iStep := 11;

    11: // das MES hat die Anfrage übernommen
        IF #tyMES_DATA.Query.xQryBusy THEN
            #tyMES_DATA.Query.xStart := FALSE;
            #iStep := 12;
        END_IF;

    12: // die Antwort ist da
        IF NOT #tyMES_DATA.Query.xQryBusy THEN
            IF #tyMES_DATA.Query.udiONo <> 0 AND #tyMES_DATA.Query.uiOPos <> 0 THEN
                #tyPROCESS_DATA.iPar1 := DINT_TO_INT(#tyMES_DATA.Query.adiPar[1]);
                #tyPROCESS_DATA.iPar2 := DINT_TO_INT(#tyMES_DATA.Query.adiPar[2]);
                #tyPROCESS_DATA.iPar3 := DINT_TO_INT(#tyMES_DATA.Query.adiPar[3]);
                #tyPROCESS_DATA.iPar4 := DINT_TO_INT(#tyMES_DATA.Query.adiPar[4]);
                #tyPROCESS_DATA.iStepNo := UINT_TO_INT(#tyMES_DATA.Query.uiOpNo);
            ELSE // keine Operation an dieser Station
                #tyPROCESS_DATA.iPar1 := 0;
                #tyPROCESS_DATA.iPar2 := 0;
                #tyPROCESS_DATA.iPar3 := 0;
                #tyPROCESS_DATA.iPar4 := 0;
                #tyPROCESS_DATA.iStepNo := -1;
            END_IF;
            #xBUSY := FALSE;
            #iStep := 5;
        END_IF;

    // ---------- OpStart (101/10): Bearbeitung beginnt ----------
    15:
        #xBUSY := TRUE;
        #tyMES_DATA.Query.uiMClass := 101;
        #tyMES_DATA.Query.uiMNo := 10;
        #tyMES_DATA.Query.uiResourceId := INT_TO_UINT(#tyPROCESS_DATA.iResourceID);
        #tyMES_DATA.Query.uiCarrierId := INT_TO_UINT(#tyPROCESS_DATA.iCarrierID);
        #tyMES_DATA.Query.xStart := TRUE;
        #iStep := 16;

    16:
        IF #tyMES_DATA.Query.xQryBusy THEN
            #tyMES_DATA.Query.xStart := FALSE;
            #iStep := 17;
        END_IF;

    17:
        IF NOT #tyMES_DATA.Query.xQryBusy THEN
            #xBUSY := FALSE;
            #iStep := 5;
        END_IF;

    // ---------- OpEnd (101/20): Bearbeitung fertig ----------
    20:
        #xBUSY := TRUE;
        #tyMES_DATA.Query.uiMClass := 101;
        #tyMES_DATA.Query.uiMNo := 20;
        #tyMES_DATA.Query.uiResourceId := INT_TO_UINT(#tyPROCESS_DATA.iResourceID);
        #tyMES_DATA.Query.uiCarrierId := INT_TO_UINT(#tyPROCESS_DATA.iCarrierID);
        #tyMES_DATA.Query.xStart := TRUE;
        #iStep := 21;

    21:
        IF #tyMES_DATA.Query.xQryBusy THEN
            #tyMES_DATA.Query.xStart := FALSE;
            #iStep := 22;
        END_IF;

    22: // fertig: Daten des Trägers löschen
        IF NOT #tyMES_DATA.Query.xQryBusy THEN
            #tyPROCESS_DATA.iCarrierID := 0;
            #tyPROCESS_DATA.iStepNo := 0;
            #tyPROCESS_DATA.iResourceID := 0;
            #tyPROCESS_DATA.iPar1 := 0;
            #tyPROCESS_DATA.iPar2 := 0;
            #tyPROCESS_DATA.iPar3 := 0;
            #tyPROCESS_DATA.iPar4 := 0;
            #xBUSY := FALSE;
            #iStep := 5;
        END_IF;

    ELSE
        #iStep := 1;
END_CASE;`)]);

// ---------- Aktoren ----------
const actIn = `xAUTO BOOL // Automatik bzw. Grundstellungsfahrt
  xMAN BOOL // Einrichten
  xACT_WORKPOS BOOL // in Arbeitsstellung fahren
  xACT_HOMEPOS BOOL // in Grundstellung fahren
  xQUIT BOOL // Fehler quittieren
  xIS_WORKPOS BOOL // Endlage Arbeitsstellung
  xIS_HOMEPOS BOOL // Endlage Grundstellung
  tTIME_TO_WORKPOS TIME = T#5s // Überwachungszeit
  tTIME_TO_HOMEPOS TIME = T#5s // Überwachungszeit
  tDBL_SIDE_CTRL_TIME TIME = T#100ms // Gegendruck beim Anfahren`;
const actStat = `xActWorkPos BOOL
  xActHomePos BOOL
  xErrToWorkPos BOOL // Arbeitsstellung nicht rechtzeitig erreicht
  xErrToHomePos BOOL // Grundstellung nicht rechtzeitig erreicht
  xErrSensor BOOL // beide Endlagen gleichzeitig
  tonToWorkPos TON
  tonToHomePos TON
  tpDblSideCtrl TP`;
const actNets = () => [
  fup('Überwachung: Endlage rechtzeitig erreicht?',
    rung(sr('#xErrToWorkPos', timer('TON', '#tonToWorkPos', and('#xAUTO', '#xActWorkPos', '!#xActHomePos', '!#xIS_WORKPOS'), '#tTIME_TO_WORKPOS'), '#xQUIT')),
    rung(sr('#xErrToHomePos', timer('TON', '#tonToHomePos', and('#xAUTO', '#xActHomePos', '!#xActWorkPos', '!#xIS_HOMEPOS'), '#tTIME_TO_HOMEPOS'), '#xQUIT')),
    rung(and('#xIS_WORKPOS', '#xIS_HOMEPOS'), '#xErrSensor'),
    rung(or('#xErrToWorkPos', '#xErrToHomePos', '#xErrSensor'), '#xERROR')),
  fup('Ansteuerung mit kurzem Gegendruck',
    rung(timer('TP', '#tpDblSideCtrl', or(and('#xACT_WORKPOS', '!#xIS_WORKPOS'), and('#xACT_HOMEPOS', '!#xIS_HOMEPOS')), '#tDBL_SIDE_CTRL_TIME')),
    rung(and(or(and('#xACT_WORKPOS', '!#tpDblSideCtrl.Q'), and('#xACT_HOMEPOS', '#tpDblSideCtrl.Q')), '#xAUTO', '!#xErrSensor', '!#xErrToWorkPos'), '#xActWorkPos'),
    rung(and(or(and('#xACT_HOMEPOS', '!#tpDblSideCtrl.Q'), and('#xACT_WORKPOS', '#tpDblSideCtrl.Q')), '#xAUTO', '!#xErrSensor', '!#xErrToHomePos'), '#xActHomePos')),
  fup('Ventile',
    rung(or('#xActWorkPos', and('#xMAN', '#xACT_WORKPOS')), '#xWORKPOS'),
    rung(or('#xActHomePos', and('#xMAN', '#xACT_HOMEPOS')), '#xHOMEPOS'))];
const actOut = 'xWORKPOS BOOL // Ventil Arbeitsstellung\nxHOMEPOS BOOL // Ventil Grundstellung\nxERROR BOOL // Fehler';
const bistable = () => block('FB', 502, 'fbActBistable_2x3_2', 'Bistabiler Antrieb mit zwei 3/2-Wegeventilen', { input: actIn, output: actOut, static: actStat }, actNets());
const liftCylinder = () => block('FB', 503, 'fbActLiftCylinder', 'Hubzylinder mit Klemmung', { input: actIn, output: `${actOut}\nxCLAMP_OPEN BOOL // Klemmung lösen`, static: actStat }, [...actNets(),
  fup('Klemmung: nur während der Fahrt gelöst',
    rung(and(or(and('#xACT_WORKPOS', '!#tpDblSideCtrl.Q'), and('#xACT_HOMEPOS', '!#xIS_HOMEPOS')), or('#xAUTO', '#xMAN')), '#xCLAMP_OPEN'))]);

const driveDC = () => block('FB', 46, 'fbDriveDC', 'Bandantrieb mit Überwachung des Drehgebers', {
  input: `xAUTO BOOL // Automatikbetrieb aktiv
    xMAN BOOL // Einrichten aktiv
    xQUIT BOOL // Fehler quittieren
    xACT_DRIVE BOOL // Band einschalten
    xACT_REV BOOL // Linkslauf
    xACT_SLOW BOOL // Schleichgang
    xENC BOOL // Drehgeber
    xJOG_RIGHT BOOL // Tippen rechts
    xJOG_LEFT BOOL // Tippen links
    xJOG_SLOW BOOL // Tippen Schleichgang`,
  output: 'xRIGHT BOOL // Rechtslauf\nxLEFT BOOL // Linkslauf\nxSLOW BOOL // Schleichgang\nxERROR BOOL // Band dreht nicht',
  static: 'xReleaseDrive BOOL // Freigabe Antrieb\nxErrEnc BOOL // Drehgeber ohne Impulse\ntonEnc0 TON\ntonEnc1 TON',
}, [
  fup('Freigabe und Drehrichtung',
    rung(and('#xAUTO', '#xACT_DRIVE', '!#xErrEnc'), '#xReleaseDrive'),
    rung(or(and('#xReleaseDrive', '!#xACT_REV'), and('#xMAN', '#xJOG_RIGHT', '!#xJOG_LEFT')), '#xRIGHT'),
    rung(or(and('#xReleaseDrive', '#xACT_REV'), and('#xMAN', '#xJOG_LEFT', '!#xJOG_RIGHT')), '#xLEFT'),
    rung(or(and('#xReleaseDrive', '#xACT_SLOW'), and('#xMAN', '#xJOG_SLOW')), '#xSLOW')),
  fup('Drehgeber: bleibt das Signal stehen, steht das Band',
    rung(sr('#xErrEnc', or(timer('TON', '#tonEnc0', and('#xReleaseDrive', '!#xENC'), 'T#2s'), timer('TON', '#tonEnc1', and('#xReleaseDrive', '#xENC'), 'T#2s')), '#xQUIT'), '#xERROR'))]);

const stopper = () => block('FB', 47, 'fbStopper', 'Stopper mit Zeitüberwachung', {
  input: 'xAUTO BOOL // Automatikbetrieb aktiv\nxMAN BOOL // Einrichten aktiv\nxQUIT BOOL // Fehler quittieren\nxACT_STP BOOL // Stopper absenken\nxIS_RETRACTED BOOL // Stopper ist unten\nxJOG_DOWN BOOL // Tippen Stopper ab',
  output: 'xRETRACT BOOL // Ventil Stopper ab\nxERROR BOOL // Stopper nicht unten angekommen', static: 'xErrRetract BOOL\ntonRetract TON',
}, [fup('Stopper absenken und überwachen',
  rung(or(and('#xMAN', '#xJOG_DOWN'), and('#xAUTO', '#xACT_STP', '!#xErrRetract')), '#xRETRACT'),
  rung(sr('#xErrRetract', timer('TON', '#tonRetract', and('#xAUTO', '#xACT_STP', '!#xIS_RETRACTED', '!#xErrRetract'), 'T#3s'), '#xQUIT'), '#xERROR'))]);

const ident = () => block('FB', 142, 'fbIdent', 'Nummer des Trägers lesen – am Zahlensteller statt am RFID-Lesegerät', {
  input: 'xACT_IDENT BOOL // Lesen starten\niTAG_ID INT // Nummer am Träger', output: 'iCARRIER_ID INT // gelesene Nummer\nxBUSY BOOL // Lesen läuft',
  static: 'tpRead TP // Dauer des Lesens\nxMemBusy BOOL',
}, [scl('Lesen braucht einen Moment', `
#tpRead(IN := #xACT_IDENT, PT := T#500ms);
#xBUSY := #tpRead.Q;

// Ende des Lesens: Nummer übernehmen
IF #xMemBusy AND NOT #xBUSY THEN
    #iCARRIER_ID := #iTAG_ID;
END_IF;
#xMemBusy := #xBUSY;`)]);

const V = (n) => `"dbVar".${n}`;
const transport = () => block('FB', 10, 'fbTransport', 'Transport: Band, Stopper, Kennung des Trägers', {
  static: 'instDrive fbDriveDC\ninstStopper fbStopper\ninstIdent fbIdent\niCarrierID INT // gelesene Nummer\nxFnBusy BOOL // Flankenmerker Lesen fertig',
}, [
  fup('Band', rung(call('fbDriveDC', '#instDrive', { xAUTO: V('xAuto'), xMAN: V('xMan'), xQUIT: V('xQuit'), xACT_DRIVE: V('xActDrive'), xENC: '"xG1_BG8"', xJOG_RIGHT: '"dbHMI".xJogRight', xJOG_LEFT: '"dbHMI".xJogLeft', xJOG_SLOW: '"dbHMI".xJogSlow' },
    { xRIGHT: '"xQA1_A1"', xLEFT: '"xQA1_A2"', xSLOW: '"xQA1_A3"', xERROR: V('xErrDrive') }))),
  fup('Stopper', rung(call('fbStopper', '#instStopper', { xAUTO: V('xAuto'), xMAN: V('xMan'), xQUIT: V('xQuit'), xACT_STP: V('xActStp'), xIS_RETRACTED: '"xG1_BG9"', xJOG_DOWN: '"dbHMI".xJogDown' },
    { xRETRACT: '"xMB1"', xERROR: V('xErrStp') }))),
  fup('Nummer des Trägers', rung(call('fbIdent', '#instIdent', { xACT_IDENT: V('xActIdent'), iTAG_ID: '"Identnr"' }, { iCARRIER_ID: '#iCarrierID', xBUSY: V('xIdentBusy') }))),
  scl('Gelesene Nummer zu den Daten des Trägers', `
IF #xFnBusy AND NOT "dbVar".xIdentBusy THEN
    "dbProcessData".iCarrierID := #iCarrierID;
END_IF;
#xFnBusy := "dbVar".xIdentBusy;`)]);

const enable = () => and('#xAUTO', '#xACT_ENABLE', '!#instXAxis.xERROR', '!#instLift.xERROR');
const times = { tTIME_TO_WORKPOS: 'T#5s', tTIME_TO_HOMEPOS: 'T#5s', tDBL_SIDE_CTRL_TIME: 'T#100ms' };
const drilling = () => block('FB', 300, 'fbDrilling', 'Applikation Bohren: rechts, links oder beide Seiten', {
  input: `xRESET BOOL // Grundstellungsfahrt
    xINIT BOOL // Ketten zurücksetzen
    xACT_ENABLE BOOL // Freigabe (Not-Halt)
    xAUTO BOOL // Automatikbetrieb aktiv
    xMAN BOOL // Einrichten aktiv
    xQUIT BOOL // Fehler quittieren
    xACT_APP BOOL // Bohren starten
    iPV_ACTUATOR INT // Einrichten: 1 Z-Achse, 2 X-Achse, 3 Bohrer 1, 4 Bohrer 2
    xTO_WORKPOS BOOL // Einrichten: in Arbeitsstellung
    xTO_HOMEPOS BOOL // Einrichten: in Grundstellung
    xIS_LIFT_UP BOOL // Z-Achse oben
    xIS_LIFT_DOWN BOOL // Z-Achse unten
    xIS_X_AXIS_LEFT BOOL // X-Achse links
    xIS_X_AXIS_RIGHT BOOL // X-Achse rechts
    iDRILL_PATTERN INT // Bohrbild: 1 links, 2 rechts, 3 beide
    iDRILL_TIME INT // Bohrzeit in Sekunden`,
  output: `xBUSY BOOL // Applikation arbeitet
    xHOME BOOL // Grundstellung: oben und rechts
    xLIFT_UP BOOL
    xLIFT_DOWN BOOL
    xX_AXIS_LEFT BOOL
    xX_AXIS_RIGHT BOOL
    xDRILL1 BOOL
    xDRILL2 BOOL
    xCLAMP_OPEN BOOL // Klemmung der Z-Achse lösen
    xERR_LIFT BOOL
    xERR_AXIS BOOL`,
  static: `instSeqReset fbSequencer // Grundstellungsfahrt
    instSeqMain fbSequencer // erst rechts, dann links
    instSeqLeft fbSequencer // linke Seite
    instSeqDrilling fbSequencer // ab, bohren, auf
    instLift fbActLiftCylinder
    instXAxis fbActBistable_2x3_2
    iStepReset INT = 1
    iStepMain INT = 1
    iStepLeft INT = 1
    iStepDrilling INT = 1
    xDrillRight BOOL // rechts bohren
    xDrillLeft BOOL // links bohren
    tDrillTime TIME // Bohrzeit
    tpDrill TP
    tonDrill TON
    xSRDrilling BOOL // Bohrer laufen
    xHomePos BOOL`,
}, [
  scl('Parameter aufbereiten', `
// Bohrzeit: Sekunden (INT) in TIME
#tDrillTime := DINT_TO_TIME(#iDRILL_TIME * DINT#1000);

// Bohrbild: 1 = links, 2 = rechts, 3 = beide Seiten
#xDrillRight := #iDRILL_PATTERN >= 2;
#xDrillLeft := #iDRILL_PATTERN = 1 OR #iDRILL_PATTERN = 3;`),
  fup('Grundstellung', rung(and('#xIS_LIFT_UP', '#xIS_X_AXIS_RIGHT'), '#xHomePos', '#xHOME')),
  fup('Schrittkette Grundstellungsfahrt: 2 = nach oben, 3 = nach rechts',
    rung(call('fbSequencer', '#instSeqReset', { xINIT: '#xINIT', xENABLE: '#xACT_ENABLE', xT1_2: and('#xRESET', '!#xHomePos'), xT2_3: '#xIS_LIFT_UP', xT3_4: '#xIS_X_AXIS_RIGHT' }, { iSTEP: '#iStepReset' }))),
  fup('Schrittkette Main: 2 = rechts bohren, 3 = links bohren',
    rung(call('fbSequencer', '#instSeqMain', { xINIT: or('#xRESET', '#xINIT'), xENABLE: enable(), xT1_2: and('#xAUTO', '#xHomePos', '#xACT_APP'), xT2_3: or(is('#iStepDrilling', 4), '!#xDrillRight'), xT3_4: or(is('#iStepLeft', 5), '!#xDrillLeft') }, { iSTEP: '#iStepMain' }))),
  fup('Schrittkette links: 2 = nach links, 3 = bohren, 4 = nach rechts',
    rung(call('fbSequencer', '#instSeqLeft', { xINIT: or('#xRESET', '#xINIT'), xENABLE: enable(), xT1_2: and(is('#iStepMain', 3), '#xDrillLeft'), xT2_3: '#xIS_X_AXIS_LEFT', xT3_4: is('#iStepDrilling', 4), xT4_5: '#xIS_X_AXIS_RIGHT', xT5_6: is('#iStepMain', 1) }, { iSTEP: '#iStepLeft' }))),
  fup('Schrittkette Bohren: 2 = ab, 3 = bohren und auf, 4 = fertig',
    rung(call('fbSequencer', '#instSeqDrilling', { xINIT: or('#xRESET', '#xINIT'), xENABLE: enable(), xT1_2: or(and(is('#iStepMain', 2), '#xDrillRight'), is('#iStepLeft', 3)), xT2_3: '#xIS_LIFT_DOWN', xT3_4: '#xIS_LIFT_UP', xT4_5: or(is('#iStepMain', 3), is('#iStepLeft', 4)) }, { iSTEP: '#iStepDrilling' }))),
  fup('Applikation arbeitet', rung(or(cmp('#iStepMain', '>=', 2), cmp('#iStepReset', '>=', 2)), '#xBUSY')),
  fup('Z-Achse (Hubzylinder mit Klemmung)',
    rung(timer('TP', '#tpDrill', is('#iStepDrilling', 3), '#tDrillTime')),
    rung(timer('TON', '#tonDrill', is('#iStepDrilling', 3), '#tDrillTime')),
    rung(call('fbActLiftCylinder', '#instLift', {
      xAUTO: or('#xAUTO', cmp('#iStepReset', '>', 1)), xMAN: '#xMAN', xQUIT: '#xQUIT',
      xACT_WORKPOS: and(or(and(or(is('#iStepDrilling', 2), '#tpDrill.Q'), '#xACT_ENABLE'), and('#xMAN', '#xTO_WORKPOS', is('#iPV_ACTUATOR', 1))), or('#xIS_X_AXIS_LEFT', '#xIS_X_AXIS_RIGHT')),
      xACT_HOMEPOS: or(and(or('#tonDrill.Q', is('#iStepReset', 2)), '#xACT_ENABLE'), and('#xMAN', '#xTO_HOMEPOS', is('#iPV_ACTUATOR', 1))),
      xIS_WORKPOS: '#xIS_LIFT_DOWN', xIS_HOMEPOS: '#xIS_LIFT_UP', ...times,
    }, { xWORKPOS: '#xLIFT_DOWN', xHOMEPOS: '#xLIFT_UP', xCLAMP_OPEN: '#xCLAMP_OPEN', xERROR: '#xERR_LIFT' }))),
  fup('X-Achse (nur, wenn die Z-Achse oben ist)',
    rung(call('fbActBistable_2x3_2', '#instXAxis', {
      xAUTO: or('#xAUTO', cmp('#iStepReset', '>', 1)), xMAN: '#xMAN', xQUIT: '#xQUIT',
      xACT_WORKPOS: and(or(and(is('#iStepLeft', 2), '#xACT_ENABLE'), and('#xMAN', '#xTO_WORKPOS', is('#iPV_ACTUATOR', 2))), '#xIS_LIFT_UP'),
      xACT_HOMEPOS: and(or(and(or(is('#iStepLeft', 4), is('#iStepReset', 3)), '#xACT_ENABLE'), and('#xMAN', '#xTO_HOMEPOS', is('#iPV_ACTUATOR', 2))), '#xIS_LIFT_UP'),
      xIS_WORKPOS: '#xIS_X_AXIS_LEFT', xIS_HOMEPOS: '#xIS_X_AXIS_RIGHT', ...times,
    }, { xWORKPOS: '#xX_AXIS_LEFT', xHOMEPOS: '#xX_AXIS_RIGHT', xERROR: '#xERR_AXIS' }))),
  fup('Bohrer',
    rung(sr('#xSRDrilling', is('#iStepDrilling', 2), or(is('#iStepDrilling', 4), '#xINIT', '#xRESET'))),
    rung(or(and('#xSRDrilling', '!#instLift.xERROR', '!#instXAxis.xERROR', '#xACT_ENABLE'), and('#xMAN', '#xTO_WORKPOS', is('#iPV_ACTUATOR', 3))), '#xDRILL1'),
    rung(or(and('#xSRDrilling', '!#instLift.xERROR', '!#instXAxis.xERROR', '#xACT_ENABLE'), and('#xMAN', '#xTO_WORKPOS', is('#iPV_ACTUATOR', 4))), '#xDRILL2'))]);

const main = () => block('OB', 1, 'Main', 'Bohrstation Level 3: MES sagt, was mit dem Träger zu tun ist', { temp: '', const: '' }, [
  fup('Steuerung EIN: Wahlschalter Man/Auto umlegen', rung(or(edge('P_TRIG', V('xFpManAuto'), '"xSF3"'), edge('N_TRIG', V('xFnManAuto'), '"xSF3"')), V('xBtnToolOn'))),
  fup('Betriebsarten', rung(call('fbOpMode', '"dbOpMode"', {
    xBTN_TOOL_ON: V('xBtnToolOn'), xBTN_TOOL_OFF: V('xBtnToolOff'), xBTN_START: '"xSF1"', xBTN_STOP: '"xSF2"', xBTN_RESET: '"xSF4"', xMAN_AUTO: '"xSF3"', xEM_STOP: '"xSF5"', xHOME: V('xAppHome'), xERROR: V('xSF'),
  }, { xINIT: V('xInit'), xAUTO: V('xAuto'), xMAN: V('xMan'), xRESET: V('xReset'), xQUIT: V('xQuit'), xEN_EM_STOP: V('xEnEmStop'), xP_TOOL_ON: V('xToolOn'), xP_START: '"xPF1"', xP_MAN: '"xPF2"', xP_RESET: '"xPF4"', xP_ERROR: '"xPF3"' }))),
  fup('Ablauf der Station', rung('"app_enable"', V('xAppEn')), rung(call('fbProcessControl', '"dbProcessControl"', {
    xINIT: V('xInit'), xAUTO: V('xAuto'), xCARRIER_AV: '"xBG1"', xSTP_RETRACTED: '"xG1_BG9"', xAPP_HOME: V('xAppHome'), xAPP_BUSY: V('xAppBusy'), xAPP_EN: V('xAppEn'), xIDENT_BUSY: V('xIdentBusy'), xMES_BUSY: V('xMESBusy'), tyPROCESS_DATA: '"dbProcessData"',
  }, { xACT_DRIVE: V('xActDrive'), xACT_STP: V('xActStp'), xACT_APP: V('xActApp'), xACT_IDENT: V('xActIdent'), iACT_MES_CMD: V('iActMESCmd') }))),
  fup('Transport', rung(call('fbTransport', '"dbTransport"', {}))),
  fup('Applikation Bohren', rung(call('fbDrilling', '"dbDrilling"', {
    xRESET: V('xReset'), xINIT: V('xInit'), xACT_ENABLE: V('xEnEmStop'), xAUTO: V('xAuto'), xMAN: V('xMan'), xQUIT: V('xQuit'), xACT_APP: V('xActApp'),
    iPV_ACTUATOR: '"dbHMI".iAppPV_Actuator', xTO_WORKPOS: '"dbHMI".xAppActuatorToWorkPos', xTO_HOMEPOS: '"dbHMI".xAppActuatorToHomePos',
    xIS_LIFT_UP: '"xVN_BG5"', xIS_LIFT_DOWN: '"xVN_BG6"', xIS_X_AXIS_LEFT: '"xVN_BG1"', xIS_X_AXIS_RIGHT: '"xVN_BG2"', iDRILL_PATTERN: '"dbProcessData".iPar1', iDRILL_TIME: '"dbProcessData".iPar2',
  }, { xBUSY: V('xAppBusy'), xHOME: V('xAppHome'), xLIFT_UP: '"xVN_MB5"', xLIFT_DOWN: '"xVN_MB6"', xX_AXIS_LEFT: '"xVN_MB1"', xX_AXIS_RIGHT: '"xVN_MB2"', xDRILL1: '"xVN_MB3"', xDRILL2: '"xVN_MB4"', xCLAMP_OPEN: '"xVN_MB7"', xERR_LIFT: V('xErrApp_Lift'), xERR_AXIS: V('xErrApp_Axis') }))),
  fup('Kommunikation mit dem MES', rung(call('fbMES4lite', '"dbMES4lite"', { xINIT: V('xInit'), iCMD: V('iActMESCmd'), tyMES_DATA: '"dbMesUA"', tyPROCESS_DATA: '"dbProcessData"' }, { xBUSY: V('xMESBusy') }))),
  fup('Sammelfehler', rung(or(V('xErrDrive'), V('xErrStp'), V('xErrApp_Lift'), V('xErrApp_Axis')), V('xSF'))),
  scl('Anzeigen am HMI', `
"dbHMI".xToolOn := "dbVar".xToolOn;
"dbHMI".xAuto := "dbVar".xAuto;
"dbHMI".xMan := "dbVar".xMan;
"dbHMI".xEmStopOk := "dbVar".xEnEmStop;
"dbHMI".xMesBusy := "dbVar".xMESBusy;
"dbHMI".iStep := "dbProcessControl".iStep;
"dbHMI".iCarrierID := "dbProcessData".iCarrierID;
"dbHMI".iStepNo := "dbProcessData".iStepNo;
"dbHMI".iDrillPattern := "dbProcessData".iPar1;
"dbHMI".iDrillTime := "dbProcessData".iPar2;`)]);

const db = (no, name, comment, v, extra = {}) => block('DB', no, name, comment, v ? { static: v } : {}, null, extra);
const udt = (no, name, comment, v) => block('UDT', no, name, comment, { fields: v }, null);

const blocks = () => [
  main(), transport(), processControl(), opMode(), clock(), sequencer(), driveDC(), stopper(), ident(), drilling(), bistable(), liftCylinder(), mes4lite(),
  db(1, 'dbVar', 'Signale zwischen den Bausteinen', `xInit BOOL
    xToolOn BOOL // Steuerung EIN
    xAuto BOOL // Automatik aktiv
    xMan BOOL // Einrichten aktiv
    xReset BOOL // Grundstellungsfahrt
    xQuit BOOL // quittieren
    xEnEmStop BOOL // Freigabe Not-Halt
    xBtnToolOn BOOL // Steuerung EIN (Wahlschalter umgelegt)
    xBtnToolOff BOOL = TRUE // Steuerung AUS (Öffner; Taster fehlt an der Station)
    xFpManAuto BOOL // Flankenmerker
    xFnManAuto BOOL // Flankenmerker
    xSF BOOL // Sammelfehler
    xErrDrive BOOL
    xErrStp BOOL
    xErrApp_Lift BOOL
    xErrApp_Axis BOOL
    xActDrive BOOL // Band ein
    xActStp BOOL // Stopper ab
    xAppEn BOOL // Applikation eingeschaltet
    xAppHome BOOL // Applikation in Grundstellung
    xAppBusy BOOL // Applikation arbeitet
    xActApp BOOL // Applikation starten
    xActIdent BOOL // Nummer lesen
    xIdentBusy BOOL // Lesen läuft
    iActMESCmd INT // Befehl an das MES
    xMESBusy BOOL // MES-Anfrage läuft`),
  db(2, 'dbHMI', 'Schnittstelle SPS–HMI', `xToolOn BOOL // Steuerung EIN
    xAuto BOOL
    xMan BOOL
    xEmStopOk BOOL // Not-Halt freigegeben
    xMesBusy BOOL // MES-Anfrage läuft
    iStep INT // Schritt fbProcessControl
    iCarrierID INT // Nummer des Trägers
    iStepNo INT // Schritt im Auftrag, -1 = nichts zu tun
    iDrillPattern INT // Bohrbild
    iDrillTime INT // Bohrzeit in s
    xJogRight BOOL // Band rechts
    xJogLeft BOOL // Band links
    xJogSlow BOOL // Schleichgang
    xJogDown BOOL // Stopper ab
    iAppPV_Actuator INT = 1 // gewählter Antrieb
    xAppActuatorToWorkPos BOOL // in Arbeitsstellung
    xAppActuatorToHomePos BOOL // in Grundstellung`, { hmi: true }),
  db(10, 'dbTransport', '', '', { of: 'fbTransport' }),
  db(12, 'dbProcessControl', '', '', { of: 'fbProcessControl' }),
  db(14, 'dbOpMode', '', '', { of: 'fbOpMode' }),
  db(151, 'dbProcessData', 'Daten zum Träger in der Station', '', { of: 'TProcessData' }),
  db(300, 'dbDrilling', '', '', { of: 'fbDrilling' }),
  db(1100, 'dbMES4lite', '', '', { of: 'fbMES4lite' }),
  db(1101, 'dbMesUA', 'Schnittstelle SPS–MES (in der Anlage über OPC UA)', '', { of: 'stMES' }),
  udt(1, 'TProcessData', 'Daten zu einem Träger', `iCarrierID INT // Nummer des Trägers
    iStepNo INT // Schritt im Auftrag: > 0 bearbeiten, -1 nichts zu tun
    iResourceID INT // Station
    iPar1 INT // Bohrbild: 1 links, 2 rechts, 3 beide
    iPar2 INT // Bohrzeit in s
    iPar3 INT
    iPar4 INT`),
  udt(2, 'stMESQuery', 'Anfrage an das MES und Antwort', `uiMClass UINT // Nachrichtenklasse
    uiMNo UINT // Nachrichtennummer
    uiResourceId UINT // Station (Ressource)
    udiONo UDINT // Auftragsnummer, 0 = keine Operation
    uiOPos UINT // Auftragsposition
    uiOpNo UINT // Nummer der Operation
    uiCarrierId UINT // Nummer des Werkstückträgers
    adiPar ARRAY[1..16] OF DINT // Parameter der Operation
    xStart BOOL // SPS: Anfrage starten
    xQryBusy BOOL // MES: Anfrage in Arbeit`),
  udt(3, 'stMES', 'Schnittstelle SPS–MES', 'Query stMESQuery // Anfrage'),
];

const hmi = () => {
  const items = [];
  const add = (page, type, x, y, w, h, v, label, extra = {}) => items.push({ id: id('h'), page, type, x, y, w, h, ...(v ? { var: v } : {}), label, ...extra });
  const M = 'pm1';
  const H = 'pm2';
  add(M, 'frame', 0.3, 0.3, 10.9, 3, '', 'Betriebsart');
  add(M, 'lamp', 0.7, 1.1, 0.7, 0.7, 'xToolOn', 'Steuerung EIN', { color: 'green' });
  add(M, 'lamp', 5.7, 1.1, 0.7, 0.7, 'xEmStopOk', 'Not-Halt freigegeben', { color: 'green' });
  add(M, 'lamp', 0.7, 2.2, 0.7, 0.7, 'xMan', 'Einrichten', { color: 'yellow' });
  add(M, 'lamp', 5.7, 2.2, 0.7, 0.7, 'xAuto', 'Automatik', { color: 'green' });
  add(M, 'frame', 0.3, 3.6, 10.9, 4.8, '', 'Träger in der Station');
  add(M, 'display', 0.7, 5, 3, 0.9, 'iCarrierID', 'Träger-Nr.');
  add(M, 'display', 4.2, 5, 3, 0.9, 'iStep', 'Schritt Ablauf');
  add(M, 'lamp', 7.7, 5.1, 0.7, 0.7, 'xMesBusy', 'MES fragt', { color: 'blue' });
  add(M, 'display', 0.7, 7, 3, 0.9, 'iStepNo', 'Schritt im Auftrag');
  add(M, 'display', 4.2, 7, 3, 0.9, 'iDrillPattern', 'Bohrbild');
  add(M, 'display', 7.7, 7, 3, 0.9, 'iDrillTime', 'Bohrzeit', { unit: 's' });
  add(H, 'frame', 0.3, 0.3, 4.5, 8.1, '', 'Einrichten: Transport');
  add(H, 'button', 0.6, 1.2, 3.9, 0.9, 'xJogRight', 'Band rechts', { lamp: 'xQA1_A1' });
  add(H, 'button', 0.6, 2.4, 3.9, 0.9, 'xJogLeft', 'Band links', { lamp: 'xQA1_A2' });
  add(H, 'switch', 0.6, 3.7, 1.6, 0.8, 'xJogSlow', 'Schleichgang');
  add(H, 'button', 0.6, 4.9, 3.9, 0.9, 'xJogDown', 'Stopper ab', { lamp: 'xMB1' });
  add(H, 'frame', 5.1, 0.3, 6.1, 8.1, '', 'Einrichten: Applikation');
  add(H, 'input', 5.4, 1.6, 2.6, 0.9, 'iAppPV_Actuator', 'Antrieb wählen');
  for (const [i, t] of ['1 = Z-Achse', '2 = X-Achse', '3 = Bohrer 1', '4 = Bohrer 2'].entries()) add(H, 'text', 8.3, 0.9 + i * 0.5, 2.8, 0.5, '', t);
  add(H, 'button', 5.4, 3.6, 5.5, 0.9, 'xAppActuatorToWorkPos', 'Arbeitsstellung / ein');
  add(H, 'button', 5.4, 4.8, 5.5, 0.9, 'xAppActuatorToHomePos', 'Grundstellung');
  return { w: 11.5, h: 8.7, pages: [{ id: M, name: 'Main' }, { id: H, name: 'MAN' }], items };
};

const CONSTS = `CMD_IDLE INT = 0 // kein Befehl
  CMD_GET_OP INT = 10 // Was ist mit dem Träger zu tun?
  CMD_START_OP INT = 15 // Bearbeitung beginnt
  CMD_END_OP INT = 20 // Bearbeitung fertig
  RESOURCE_ID INT = 1 // Nummer dieser Station im MES`;

/** Ganzer Stand des Labors. */
export function cpmDrillingMes() {
  seq = 0;
  const { plant, io } = JSON.parse(JSON.stringify(CPM_PLANT));
  return {
    v: 1, io, plant, blocks: blocks(), hmi: hmi(),
    consts: decl(CONSTS).map(({ init, ...c }) => ({ ...c, value: init })),
    mes: {
      db: 'dbMesUA', par: ['Bohrbild', 'Bohrzeit in s', 'Parameter 3', 'Parameter 4'], resources: [{ id: 1, name: 'Bohren' }, { id: 2, name: 'Montage' }],
      rows: [
        { id: 'm1', carrier: 1, step: 1, res: 1, par: [2, 2, 0, 0] },
        { id: 'm2', carrier: 2, step: 1, res: 1, par: [1, 3, 0, 0] },
        { id: 'm3', carrier: 3, step: 1, res: 1, par: [3, 2, 0, 0] },
        { id: 'm4', carrier: 4, step: 1, res: 2, par: [0, 0, 0, 0] },
        { id: 'm5', carrier: 4, step: 2, res: 1, par: [3, 1, 0, 0] },
      ],
    },
  };
}
