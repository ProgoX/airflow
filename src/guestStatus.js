/* ================================================================== *
 *  guestStatus.js  ·  Status einer Buchung für die Gäste-Statusseite
 *  Antwort enthält bewusst nur Status, Uhrzeiten, Kennzeichen/Typ und
 *  Personenzahl – keine Namen, Gewichte, Sitze, Labels oder Kommentare.
 *  Reines Modul ohne Server-Abhängigkeiten – mit node --test prüfbar.
 * ================================================================== */
import { slotTimes } from "./slots.js";

export const normTicket = (t) => String(t ?? "").trim().replace(/^#+/, "").trim().toLowerCase();

/* Maßgeblich sind die Tickets der einzelnen Gäste; g.ticket ("12, 13")
   ist nur Rückfall für alte Buchungen ohne passengers[]. */
function groupHasTicket(g, t) {
  if (!g || !t) return false;
  if (Array.isArray(g.passengers) && g.passengers.some((p) => p && normTicket(p.ticket) === t)) return true;
  return String(g.ticket || "").split(/[,;]+/).some((x) => normTicket(x) === t);
}

const ohneNamen = (ac) => ({ reg: ac.reg || "", type: ac.type || "" });

export function guestStatus(fleet, ticket, nowMs) {
  const t = normTicket(ticket);
  if (!t || !Array.isArray(fleet)) return { found: false };

  for (const ac of fleet) {
    if (!ac) continue;
    const a = ac.active;
    if (a && groupHasTicket(a, t)) {
      const guests = a.guests || 0;
      if (ac.status === "luft") {
        const dur = Number(a.durationMin) || 0;
        return { found: true, state: "luft", ...ohneNamen(ac), guests,
          takeoffTs: a.takeoffTs || null,
          expectedLandTs: a.takeoffTs && dur ? a.takeoffTs + dur * 60000 : null };
      }
      // Briefing und Geboarded: die Gäste sind dran bzw. schon am Flieger.
      return { found: true, state: "briefing", ...ohneNamen(ac), guests, briefingTs: a.briefingTs || ac.cycleStartTs || null };
    }
    // Nächste Gruppe, schon gebrieft, während der Flieger noch fliegt.
    if (ac.next && groupHasTicket(ac.next, t)) {
      return { found: true, state: "briefing", ...ohneNamen(ac), guests: ac.next.guests || 0, briefingTs: ac.next.briefingTs || null };
    }
    const bl = ac.backlog || [];
    const i = bl.findIndex((g) => groupHasTicket(g, t));
    if (i >= 0) {
      const paused = ac.status === "aus";
      const { backlogStarts } = slotTimes(ac, nowMs);
      return { found: true, state: "wartet", ...ohneNamen(ac), guests: bl[i].guests || 0,
        ahead: i + (ac.active ? 1 : 0) + (ac.next ? 1 : 0),
        etaTs: paused ? null : (backlogStarts[i] ?? null),
        paused };
    }
  }

  // Bereits geflogen? Jüngster Eintrag im Flugprotokoll zählt.
  for (const ac of fleet) {
    const log = (ac && ac.flightLog) || [];
    for (let j = log.length - 1; j >= 0; j--) {
      const e = log[j];
      if (e && String(e.ticket || "").split(/[,;]+/).some((x) => normTicket(x) === t)) {
        return { found: true, state: "gelandet", ...ohneNamen(ac), guests: e.guests || 0, landTs: e.landTs || null };
      }
    }
  }
  return { found: false };
}

/* Wartende oder aktive Buchung zu einer Ticketnummer (für den
   WhatsApp-Bot: Chat ↔ Buchung verknüpfen). Nur serverseitig genutzt –
   die IDs gehen nie an Gäste. */
export function findGroupByTicket(fleet, ticket) {
  const t = normTicket(ticket);
  if (!t || !Array.isArray(fleet)) return null;
  for (const ac of fleet) {
    if (!ac) continue;
    if (ac.active && groupHasTicket(ac.active, t)) return { acId: ac.id, groupId: ac.active.id, where: "active" };
    if (ac.next && groupHasTicket(ac.next, t)) return { acId: ac.id, groupId: ac.next.id, where: "next" };
    const g = (ac.backlog || []).find((x) => groupHasTicket(x, t));
    if (g) return { acId: ac.id, groupId: g.id, where: "backlog" };
  }
  return null;
}
