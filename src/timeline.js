/* ================================================================== *
 *  timeline.js  ·  Zeitstrahl der Buchungsansicht (pure, testbar)
 *  Pro Flieger alle Ereignisse mit Start/Ende: aktive Gruppe, schon
 *  gebriefte nächste Gruppe, Warteliste (Slot-Zeiten wie im Board) und
 *  Sperren. Die gemeinsame Achse reicht vom frühesten bis zum letzten
 *  Ereignis – nicht länger.
 * ================================================================== */
import { slotTimes, blockRanges, earliestTakeoffMs, flightMsOf } from "./slots.js";

const MIN = 60000;
const cycleMs = (ac) => (Number(ac && ac.cycleMin) > 0 ? Number(ac.cycleMin) : 40) * MIN;

export function buildTimeline(fleet, nowMs) {
  const lanes = (Array.isArray(fleet) ? fleet : []).filter(Boolean).map((ac) => {
    const cyc = cycleMs(ac);
    const items = [];
    const paused = ac.status === "aus";
    const blocksNow = paused ? [] : blockRanges(ac, nowMs);
    if (ac.active) {
      const kind = ac.status === "luft" ? "luft" : ac.status === "boarded" ? "boarded" : "briefing";
      const s = ac.cycleStartTs || ac.active.briefingTs || nowMs;
      // Überfälliger Flug: Balken reicht mindestens bis jetzt.
      let e = Math.max(s + cyc, kind === "luft" ? nowMs + MIN : s + cyc);
      // Wartet die Gruppe auf das Ende einer Sperre: Block bis zur Sperre,
      // danach ein eigener Block „Start ab …“ – nichts überlappt.
      const hold = kind !== "luft" ? earliestTakeoffMs(ac, nowMs) : nowMs;
      if (kind !== "luft" && hold > nowMs + MIN) {
        const first = blocksNow.find((b) => b.e <= hold && b.e > s);
        items.push({ kind, g: ac.active, s, e: Math.max(s + MIN, first ? Math.min(e, first.s) : nowMs) });
        items.push({ kind: "start", g: ac.active, s: hold, e: hold + flightMsOf(ac) });
      } else {
        const cut = blocksNow.find((b) => b.s > s && b.s < e);
        if (cut && kind !== "luft") e = cut.s;
        items.push({ kind, g: ac.active, s, e });
      }
    }
    const st = slotTimes(ac, nowMs);
    if (ac.next && st.nextStart != null) items.push({ kind: "next", g: ac.next, s: st.nextStart, e: st.nextStart + cyc });
    (ac.backlog || []).forEach((g, bi) => {
      if (!g) return;
      const s = st.backlogStarts[bi];
      // Außer Betrieb: keine Slot-Zeit – die Gruppen stehen ohne Zeit da.
      items.push({ kind: "backlog", g, bi, s: s == null ? null : s, e: s == null ? null : s + cyc });
    });
    const blocks = blocksNow.map((b) => ({ id: b.id, reason: b.reason || "", s: b.s, e: b.e, afterLanding: !!b.afterLanding }));
    return { ac, items, blocks, paused };
  });

  const times = [];
  for (const l of lanes) {
    for (const it of l.items) if (it.s != null) times.push(it.s, it.e);
    for (const b of l.blocks) times.push(b.s, b.e);
  }
  const start = Math.min(nowMs, ...times.filter((t) => t != null));
  const lastEnd = times.length ? Math.max(...times) : nowMs;
  // Mindestens eine Viertelstunde, damit „jetzt“ und die Achse lesbar bleiben.
  const end = Math.max(lastEnd, nowMs + 15 * MIN);
  return { start: Math.floor(start / (5 * MIN)) * 5 * MIN, end: Math.ceil(end / (5 * MIN)) * 5 * MIN, lanes };
}

/* Achsenstriche: alle 15 Minuten (bei sehr langer Achse alle 30/60). */
export function timelineTicks(start, end, pxPerMin) {
  const step = pxPerMin >= 2 ? 15 : pxPerMin >= 1 ? 30 : 60;
  const out = [];
  const first = Math.ceil(start / (step * MIN)) * step * MIN;
  for (let t = first; t <= end; t += step * MIN) out.push(t);
  return out;
}
