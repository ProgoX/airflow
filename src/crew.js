/* ================================================================== *
 *  crew.js  ·  Freie Groundcrew erkennen (pure, geteilt)
 *  Wer „Gäste holen“ drückt, steht als briefedBy an der aktiven Gruppe.
 *  Beschäftigt ist ein Groundcrew-Mitglied, solange eine seiner Gruppen
 *  im Briefing steht – ab „Geboarded“ ist es wieder frei.
 * ================================================================== */
import { isBlockedNow } from "./boardLogic.js";

/** crewUsers: [{ id, username }] (online). -> [{ id, username, busy: { acId, reg, since } | null }] */
export function crewStatus(fleet, crewUsers) {
  const jobs = new Map();
  for (const ac of Array.isArray(fleet) ? fleet : []) {
    const by = ac && ac.active && ac.status === "briefing" && ac.active.briefedBy;
    if (by && by.id && !jobs.has(by.id)) jobs.set(by.id, { acId: ac.id, reg: ac.reg || "", since: ac.active.briefingTs || null });
    // Nächste Gruppe im Briefing, während der Flieger noch fliegt.
    const nb = ac && ac.next && ac.next.briefedBy;
    if (nb && nb.id && !jobs.has(nb.id)) jobs.set(nb.id, { acId: ac.id, reg: ac.reg || "", since: ac.next.briefingTs || null });
  }
  const seen = new Set();
  return (Array.isArray(crewUsers) ? crewUsers : [])
    .filter((u) => u && u.id && !seen.has(u.id) && seen.add(u.id))
    .map((u) => ({ id: u.id, username: u.username, busy: jobs.get(u.id) || null }))
    .sort((a, b) => (!!a.busy - !!b.busy) || String(a.username).localeCompare(String(b.username), "de"));
}

/** Flieger, für die jetzt Gäste geholt werden könnten (frei, nicht gesperrt, Backlog da). */
export function readyAircraft(fleet, nowMs) {
  return (Array.isArray(fleet) ? fleet : []).filter((ac) => ac && ac.status === "frei" && !ac.active && (ac.backlog || []).length > 0 && !isBlockedNow(ac, nowMs));
}

/** Vorschlagstext fürs Anstupsen. */
export function nudgeText(ac) {
  if (!ac) return "Du bist gerade frei – bitte beim Dispatch melden.";
  const g = (ac.backlog || [])[0];
  const who = g ? (g.label || g.name || (g.passengers && g.passengers[0] && g.passengers[0].name) || "nächste Gruppe") : "nächste Gruppe";
  return `Bitte Gäste für ${ac.reg} holen: ${who}${g && g.guests ? ` (${g.guests} ${g.guests === 1 ? "Gast" : "Gäste"})` : ""}.`;
}
