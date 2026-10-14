/* ================================================================== *
 *  auditRetention.js  ·  Löschfrist für data/audit.log
 *  Das Protokoll enthält Helfernamen und IP-Adressen. Einträge, die
 *  älter als die Frist sind (Standard 30 Tage, AUDIT_RETENTION_DAYS),
 *  werden entfernt. Reines Modul – die Zeit kommt als Parameter.
 * ================================================================== */
export const AUDIT_RETENTION_DEFAULT_DAYS = 30;

export function retentionDays(env = process.env) {
  const n = Number(env.AUDIT_RETENTION_DAYS);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : AUDIT_RETENTION_DEFAULT_DAYS;
}

/* -> { text, removed }  Zeilen mit lesbarem ts älter als cutoff fallen weg.
   Unlesbare Zeilen bleiben stehen – lieber zu viel behalten als
   versehentlich etwas Unbekanntes löschen. */
export function pruneAuditText(text, cutoffMs) {
  const lines = String(text || "").split("\n");
  const keep = [];
  let removed = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    let ts = NaN;
    try { ts = Date.parse(JSON.parse(line).ts); } catch (_) {}
    if (Number.isFinite(ts) && ts < cutoffMs) { removed++; continue; }
    keep.push(line);
  }
  return { text: keep.length ? keep.join("\n") + "\n" : "", removed };
}
