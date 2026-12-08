/* ================================================================== *
 *  guestList.js  ·  Gästeliste mit Suche („Ticket verloren“)
 *  Eine Zeile pro Gast: Name, Ticket, Flieger und wo die Gruppe gerade
 *  steht (wartet, Briefing, …, geflogen). Reine Funktionen, testbar.
 * ================================================================== */

export const GUEST_STATE_LABEL = {
  wartet: "wartet", briefing: "im Briefing", boarded: "geboarded", luft: "in der Luft", geflogen: "geflogen",
};
const ORDER = { briefing: 0, boarded: 1, luft: 2, wartet: 3, geflogen: 4 };

function rowsOfGroup(ac, g, state) {
  const ps = Array.isArray(g && g.passengers) && g.passengers.length ? g.passengers : [{ name: (g && (g.label || g.name)) || "", ticket: (g && g.ticket) || "" }];
  return ps.filter(Boolean).map((p) => ({
    name: String(p.name || "").trim(), ticket: String(p.ticket || "").trim(), child: !!p.child,
    group: String((g && (g.label || g.name)) || "").trim(),
    acId: ac.id, reg: ac.reg || "", state,
  }));
}

/** Alle Gäste des Tages: aktiv, wartend und schon geflogen. */
export function guestListRows(fleet) {
  const out = [];
  for (const ac of Array.isArray(fleet) ? fleet : []) {
    if (!ac) continue;
    if (ac.active) out.push(...rowsOfGroup(ac, ac.active, ac.status === "boarded" || ac.status === "luft" ? ac.status : "briefing"));
    if (ac.next) out.push(...rowsOfGroup(ac, ac.next, "briefing"));
    for (const g of ac.backlog || []) if (g) out.push(...rowsOfGroup(ac, g, "wartet"));
    for (const e of ac.flightLog || []) {
      if (!e) continue;
      const pax = Array.isArray(e.pax) && e.pax.length ? e.pax : [{ name: e.label || "", ticket: e.ticket || "" }];
      for (const p of pax) out.push({ name: String(p.name || "").trim(), ticket: String(p.ticket || "").trim(), child: false, group: String(e.label || "").trim(), acId: ac.id, reg: ac.reg || "", state: "geflogen", landTs: e.landTs || null });
    }
  }
  return out
    .filter((r) => r.name || r.ticket)
    .sort((a, b) => (ORDER[a.state] - ORDER[b.state]) || a.name.localeCompare(b.name, "de"));
}

/* Groß/klein und Akzente egal: „müller“ findet „Müller“, „jose“ findet „José“. */
const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");

/** Nach Name, Buchungsname oder Ticket suchen; mehrere Wörter müssen alle passen. */
export function filterGuestRows(rows, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const hay = fold(`${r.name} ${r.group} ${r.ticket} ${r.reg}`);
    return words.every((w) => hay.includes(w));
  });
}
