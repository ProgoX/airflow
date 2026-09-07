/* ================================================================== *
 *  csv.js  ·  CSV-Ausgabe für die Statistik-Exporte
 *  Reines Modul ohne React – damit von node --test prüfbar.
 *
 *  Excel und LibreOffice werten eine Zelle als Formel, wenn sie mit
 *  = + - @ Tabulator oder Wagenrücklauf beginnt. Ein Gästename wie
 *  =HYPERLINK("http://…"&A1&B1,"Klicken") würde beim Öffnen also
 *  ausgeführt und könnte Nachbarzellen – Ticketnummern, weitere Namen –
 *  an eine fremde Adresse schicken. Die Exporte enthalten
 *  personenbezogene Daten, deshalb wird so etwas neutralisiert.
 * ================================================================== */

/* Reine Zahlen bleiben unangetastet, sonst würden die Durchschnittsspalten
   der Detailstatistik in Excel zu Text. Deutsches Format mit Komma zählt mit. */
const NUR_ZAHL = /^-?\d+(?:[.,]\d+)?$/;
const FORMELSTART = /^[=+\-@\t\r]/;

export function csvCell(value) {
  const roh = String(value ?? "");
  const gefaehrlich = FORMELSTART.test(roh) && !NUR_ZAHL.test(roh);
  // Hochkomma davor: Excel und LibreOffice zeigen dann den Text und rechnen nicht.
  const text = gefaehrlich ? "'" + roh : roh;
  return gefaehrlich || /["\r\n;]/.test(text)
    ? '"' + text.replace(/"/g, '""') + '"'
    : text;
}

export const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(";")).join("\r\n");
