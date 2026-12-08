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

/* Geplante Flugdauer in ms – gleiche Regel wie flightMinOf in boardLogic
   (kleiner als die Umlaufzeit, sonst min(20, Umlauf − 1)). */
export function flightMsOf(ac) {
  const c = Number(ac && ac.cycleMin) > 0 ? Number(ac.cycleMin) : 40;
  const f = Number(ac && ac.flightMin);
  return (f > 0 && f < c ? f : Math.max(1, Math.min(20, c - 1))) * 60000;
}

/* Feste Sperren ("HH:MM"–"HH:MM"). Sperren „nach der Landung“ zählen hier
   nicht – sie hängen am laufenden Flug (siehe blockRanges). */
export function fixedBlockRanges(ac, nowMs) {
  return (ac.blocks || [])
    .filter((b) => b && !b.afterLanding)
    .map((b) => ({ id: b.id, reason: b.reason, s: hmToMs(b.start, nowMs), e: hmToMs(b.end, nowMs) }))
    .filter((b) => b.e > b.s && b.e > nowMs)
    .sort((a, b) => a.s - b.s);
}

/* Frühester Start, bei dem der Flug (Start + Flugdauer) in keine feste
   Sperre läuft. Ein Flieger, der um 14:30 tanken muss, darf um 14:25 nicht
   mehr für 20 Minuten los – Start erst nach der Sperre. */
export function earliestTakeoffMs(ac, nowMs) {
  const dur = flightMsOf(ac);
  const blocks = fixedBlockRanges(ac, nowMs);
  let s = nowMs, moved = true;
  while (moved) { moved = false; for (const b of blocks) { if (s < b.e && s + dur > b.s) { s = b.e; moved = true; } } }
  return s;
}

/* Ab wann darf die nächste Gruppe gebrieft werden, während der Flieger
   noch fliegt? leadMin Minuten vor der geplanten Landung (Start + Flugdauer). */
export function earlyBriefFromMs(ac, leadMin) {
  if (!ac || ac.status !== "luft" || !ac.active || !ac.active.takeoffTs) return null;
  const lead = Number.isFinite(Number(leadMin)) && Number(leadMin) >= 0 ? Number(leadMin) : 10;
  return ac.active.takeoffTs + flightMsOf(ac) - lead * 60000;
}

/* Erwartete Landung des aktiven Flugs (null ohne aktive Gruppe). */
export function expectedLandingMs(ac, nowMs) {
  if (!ac || !ac.active) return null;
  const dur = flightMsOf(ac);
  if (ac.status === "luft" && ac.active.takeoffTs) return Math.max(nowMs, ac.active.takeoffTs + dur);
  return earliestTakeoffMs(ac, nowMs) + dur;
}

export function blockRanges(ac, nowMs) {
  const fixed = fixedBlockRanges(ac, nowMs);
  // „Nach der Landung, N min“: beginnt mit der (erwarteten) Landung des aktiven Flugs.
  const land = expectedLandingMs(ac, nowMs);
  const after = land == null ? [] : (ac.blocks || [])
    .filter((b) => b && b.afterLanding && Number(b.min) > 0)
    .map((b) => ({ id: b.id, reason: b.reason, s: land, e: land + Number(b.min) * 60000, afterLanding: true, min: Number(b.min) }));
  return [...fixed, ...after].sort((a, b) => a.s - b.s);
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
  // Wartet die aktive Gruppe auf das Ende einer Sperre (Boarding/Start erst
  // danach), ist der Flieger frühestens nach diesem Flug wieder frei.
  if (ac.active && (ac.status === "briefing" || ac.status === "boarded")) {
    const et = earliestTakeoffMs(ac, nowMs);
    if (et > nowMs + 60000) t = Math.max(t, et + flightMsOf(ac));
  }
  // Schon gebriefte nächste Gruppe (Flieger noch in der Luft) belegt den folgenden Umlauf.
  let nextStart = null;
  if (ac.next) { t = clear(t); nextStart = t; t += cycle; }
  const backlogStarts = [];
  for (let i = 0; i < (ac.backlog || []).length; i++) { t = clear(t); backlogStarts.push(t); t += cycle; }
  return { backlogStarts, nextStart, next: clear(t) };
}
