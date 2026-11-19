/* ================================================================== *
 *  slots.js  ·  Slot-Zeiten der Flieger (Sperrzeiten, Wartezeiten)
 *  Reines Modul ohne React – genutzt vom Board im Browser und vom
 *  Server (Auto-SMS, Gäste-Statusseite). Alle rechnen damit gleich.
 *  Sperrzeiten ("HH:MM") gelten in der lokalen Zeitzone des Rechners;
 *  der Server setzt deshalb TZ=Europe/Berlin (siehe server.js).
 * ================================================================== */

// String(...) statt .split direkt: eine kaputte Sperre (Zahl statt "HH:MM")
// aus einer alten board.json darf hier nicht werfen – das brach Board,
// Auto-SMS und Buchungen für alle.
export const hmToMs = (hm, baseNow) => {
  const [h, m] = String(hm || "0:0").split(":").map(Number);
  const d = new Date(baseNow);
  d.setHours(h || 0, m || 0, 0, 0);
  return d.getTime();
};

export function blockRanges(ac, nowMs) {
  return (ac.blocks || [])
    .map((b) => ({ id: b.id, reason: b.reason, s: hmToMs(b.start, nowMs), e: hmToMs(b.end, nowMs) }))
    .filter((b) => b.e > b.s && b.e > nowMs)
    .sort((a, b) => a.s - b.s);
}

/* Slot-Zeiten eines Fliegers: wann jede wartende Gruppe an der Reihe wäre
   (backlogStarts) und wann der nächste ganz freie Slot beginnt (next). */
export function slotTimes(ac, nowMs) {
  if (ac.status === "aus") return { backlogStarts: [], next: null };
  const cycle = (ac.cycleMin || 40) * 60000;
  const blocks = blockRanges(ac, nowMs);
  const clear = (start) => { let s = start, moved = true; while (moved) { moved = false; for (const b of blocks) { if (s < b.e && s + cycle > b.s) { s = b.e; moved = true; } } } return s; };
  let t = nowMs;
  if (ac.active && ac.cycleStartTs) { const e = ac.cycleStartTs + cycle; if (e > t) t = e; }
  const backlogStarts = [];
  for (let i = 0; i < (ac.backlog || []).length; i++) { t = clear(t); backlogStarts.push(t); t += cycle; }
  return { backlogStarts, next: clear(t) };
}
