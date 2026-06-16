/* ================================================================== *
 *  boardLogic.js  ·  geteilt zwischen Browser-Client und Server
 *  Eine einzige Quelle für Seed-Flotte und Zustandsänderungen, damit
 *  beide Seiten exakt gleich rechnen. Aktionen tragen ihre IDs/Zeiten
 *  bereits mit (clientseitig erzeugt) → deterministisch.
 * ================================================================== */

export const uid = () => Math.random().toString(36).slice(2, 9);
export const seat = (name, arm) => ({ id: uid(), name, arm });

/* ---- Beispiel-Flotte (W&B-Werte ersetzen mit POH / Wägebericht!) ---- */
export const DEFAULT_FLEET = [
  { reg: "D-KEWW", type: "Motorsegler (TMG)", wb: { mtow: 770, emptyW: 560, emptyArm: 0.30, pilotW: 85, pilotArm: 0.20, fuelW: 30, fuelArm: 0.10, seats: [seat("Gast (re)", 0.20)], cgFwd: 0.05, cgAft: 0.40, unit: "m" } },
  { reg: "D-ESAA", type: "Cessna 172",        wb: { mtow: 1043, emptyW: 680, emptyArm: 1.00, pilotW: 85, pilotArm: 0.94, fuelW: 45, fuelArm: 1.17, seats: [seat("Vorne re", 0.94), seat("Hinten li", 1.85), seat("Hinten re", 1.85)], cgFwd: 0.89, cgAft: 1.20, unit: "m" } },
  { reg: "D-ERBY", type: "Robin DR400",       wb: { mtow: 1000, emptyW: 600, emptyArm: 0.95, pilotW: 85, pilotArm: 0.86, fuelW: 45, fuelArm: 1.12, seats: [seat("Vorne re", 0.86), seat("Hinten li", 1.74), seat("Hinten re", 1.74)], cgFwd: 0.83, cgAft: 1.18, unit: "m" } },
  { reg: "D-ELCT", type: "Cessna 182",        wb: { mtow: 1406, emptyW: 850, emptyArm: 0.98, pilotW: 85, pilotArm: 0.92, fuelW: 60, fuelArm: 1.20, seats: [seat("Vorne re", 0.92), seat("Hinten li", 1.83), seat("Hinten re", 1.83)], cgFwd: 0.86, cgAft: 1.18, unit: "m" } },
  { reg: "D-EPAW", type: "Piper PA-28",       wb: { mtow: 1055, emptyW: 700, emptyArm: 2.16, pilotW: 85, pilotArm: 2.05, fuelW: 50, fuelArm: 2.41, seats: [seat("Vorne re", 2.05), seat("Hinten li", 3.00), seat("Hinten re", 3.00)], cgFwd: 2.11, cgAft: 2.41, unit: "m" } },
  { reg: "D-MULF", type: "Ultraleicht",       wb: { mtow: 600, emptyW: 320, emptyArm: 0.45, pilotW: 85, pilotArm: 0.50, fuelW: 25, fuelArm: 0.20, seats: [seat("Gast", 0.50)], cgFwd: 0.30, cgAft: 0.60, unit: "m" } },
  { reg: "D-KXAB", type: "Motorsegler",       wb: { mtow: 750, emptyW: 540, emptyArm: 0.28, pilotW: 85, pilotArm: 0.18, fuelW: 28, fuelArm: 0.08, seats: [seat("Gast (re)", 0.18)], cgFwd: 0.03, cgAft: 0.38, unit: "m" } },
  { reg: "D-ESIJ", type: "Cessna 172",        wb: { mtow: 1043, emptyW: 690, emptyArm: 1.00, pilotW: 85, pilotArm: 0.94, fuelW: 45, fuelArm: 1.17, seats: [seat("Vorne re", 0.94), seat("Hinten li", 1.85), seat("Hinten re", 1.85)], cgFwd: 0.89, cgAft: 1.20, unit: "m" } },
  { reg: "D-EAQU", type: "Aquila A210",       wb: { mtow: 750, emptyW: 530, emptyArm: 0.42, pilotW: 85, pilotArm: 0.35, fuelW: 35, fuelArm: 0.60, seats: [seat("Gast (re)", 0.35)], cgFwd: 0.20, cgAft: 0.55, unit: "m" } },
];

export const seedFleet = () =>
  DEFAULT_FLEET.map((f) => ({ id: uid(), example: true, status: "frei", active: null, backlog: [], cycleMin: 40, cycleStartTs: null, blocks: [], ...f }));

/* ------------------------------------------------------------------ *
 *  applyAction(fleet, action) -> neue Flotte (pure)
 *  Wird identisch auf Client (optimistisch) und Server (autoritativ)
 *  ausgeführt. Aktionen enthalten ts/ids, damit beide gleich rechnen.
 * ------------------------------------------------------------------ */
export function applyAction(fleet, a) {
  if (!Array.isArray(fleet)) return fleet;
  const map = (id, fn) => fleet.map((ac) => (ac.id === id ? fn({ ...ac }) : ac));
  switch (a.type) {
    case "startNow":
      return map(a.acId, (ac) => ({ ...ac, active: a.group, status: "briefing", cycleStartTs: a.ts }));
    case "addBacklog":
      return map(a.acId, (ac) => ({ ...ac, backlog: [...ac.backlog, a.group] }));
    case "pullToBriefing":
      return map(a.acId, (ac) => {
        const g = a.groupId ? ac.backlog.find((x) => x.id === a.groupId) : ac.backlog[0];
        if (!g) return ac;
        return { ...ac, active: g, status: "briefing", cycleStartTs: a.ts, backlog: ac.backlog.filter((x) => x.id !== g.id) };
      });
    case "takeoff":
      return map(a.acId, (ac) => (ac.active ? { ...ac, status: "luft", active: { ...ac.active, takeoffTs: a.ts } } : ac));
    case "land":
      return map(a.acId, (ac) => ({ ...ac, status: "frei", active: null, cycleStartTs: null }));
    case "cancelActive":
      return map(a.acId, (ac) => ({ ...ac, active: null, status: "frei", cycleStartTs: null, backlog: a.back && ac.active ? [{ ...ac.active, takeoffTs: undefined }, ...ac.backlog] : ac.backlog }));
    case "removeBacklog":
      return map(a.acId, (ac) => ({ ...ac, backlog: ac.backlog.filter((x) => x.id !== a.groupId) }));
    case "toggleAus":
      return map(a.acId, (ac) => (ac.status === "aus" ? { ...ac, status: "frei" } : ac.active ? ac : { ...ac, status: "aus" }));
    case "addBlock":
      return map(a.acId, (ac) => ({ ...ac, blocks: [...(ac.blocks || []), a.block] }));
    case "removeBlock":
      return map(a.acId, (ac) => ({ ...ac, blocks: (ac.blocks || []).filter((x) => x.id !== a.blockId) }));
    case "saveAircraft":
      return fleet.map((ac) => (ac.id === a.ac.id ? a.ac : ac));
    case "createAircraft":
      return [...fleet, a.ac];
    case "removeAircraft":
      return fleet.filter((ac) => ac.id !== a.acId);
    case "reset":
      return seedFleet();
    /* ---- Passenger management ---- */
    case "addPassenger":
    case "removePassenger":
      // a: { acId, where: 'active'|'backlog', groupId?, group }
      return map(a.acId, (ac) => {
        if (a.where === "active") {
          if (!ac.active) return ac;
          return { ...ac, active: { ...ac.active, ...a.group } };
        }
        return { ...ac, backlog: ac.backlog.map((g) => g.id === a.groupId ? { ...g, ...a.group } : g) };
      });
    /* ---- Move group across aircraft ---- */
    case "moveGroup":
      // a: { fromAcId, fromWhere: 'active'|'backlog', groupId?, toAcId, toWhere: 'active'|'backlog', group, ts? }
      return fleet.map((ac) => {
        let r = { ...ac };
        if (r.id === a.fromAcId) {
          if (a.fromWhere === "active") {
            r = { ...r, active: null, status: "frei", cycleStartTs: null };
          } else {
            r = { ...r, backlog: r.backlog.filter((g) => g.id !== a.groupId) };
          }
        }
        if (r.id === a.toAcId) {
          if (a.toWhere === "active") {
            r = { ...r, active: a.group, status: "briefing", cycleStartTs: a.ts };
          } else {
            r = { ...r, backlog: [...r.backlog, a.group] };
          }
        }
        return r;
      });
    default:
      return fleet;
  }
}
