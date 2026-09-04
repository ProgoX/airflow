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
  { reg: "D-EICC", type: "Flugzeug (Beispiel – W&B anpassen)", wb: { mtow: 1043, emptyW: 680, emptyArm: 1.00, pilotW: 85, pilotArm: 0.94, fuelW: 45, fuelArm: 1.17, seats: [seat("Vorne re", 0.94), seat("Hinten li", 1.85), seat("Hinten re", 1.85)], cgFwd: 0.89, cgAft: 1.20, unit: "m" } },
];

export const seedFleet = () =>
  DEFAULT_FLEET.map((f) => ({ id: uid(), example: true, status: "frei", active: null, backlog: [], cycleMin: 40, cycleStartTs: null, blocks: [], flights: 0, guestsFlown: 0, childrenFlown: 0, flightLog: [], ...f }));

/* ------------------------------------------------------------------ *
 *  Anzeige-Konfiguration (Titel, Untertitel, Copyright) – geteilt    *
 * ------------------------------------------------------------------ */
export const DEFAULT_CONFIG = {
  title: "Rundflug-Dispatch",
  subtitle: "Open Airport Freiburg",
  eventName: "",
  autoPrint: true,
};
export const CONFIG_ACTIONS = ["setConfig"];
export const isConfigAction = (t) => CONFIG_ACTIONS.includes(t);
export function applyConfig(config, a) {
  switch (a && a.type) {
    case "setConfig":
      return { ...config, ...(a.patch || {}) };
    default:
      return config;
  }
}

/* ------------------------------------------------------------------ *
 *  Im W&B-Editor tatsächlich editierbare Felder eines Fliegers.
 *  saveAircraft übernimmt ausschließlich diese Schlüssel und merged sie
 *  in den Bestand – der Betriebszustand (status, active, backlog,
 *  blocks, cycleStartTs, flights, guestsFlown, childrenFlown,
 *  flightLog) bleibt unangetastet. Dieselbe Liste baut clientseitig die
 *  Payload in WBEditor.norm(), damit beide Seiten nicht auseinander-
 *  laufen; ein alter Tab mit Vollobjekt ist damit unschädlich.
 * ------------------------------------------------------------------ */
export const AIRCRAFT_EDITABLE_KEYS = ["reg", "type", "pilotName", "pilotPhone", "cycleMin", "example", "wb"];

/* ------------------------------------------------------------------ *
 *  applyAction(fleet, action) -> neue Flotte (pure)
 *  Wird identisch auf Client (optimistisch) und Server (autoritativ)
 *  ausgeführt. Aktionen enthalten ts/ids, damit beide gleich rechnen.
 * ------------------------------------------------------------------ */
export function applyAction(fleet, a) {
  if (!Array.isArray(fleet)) return fleet;
  const map = (id, fn) => fleet.map((ac) => (ac.id === id ? fn({ ...ac }) : ac));
  switch (a && a.type) {
    case "startNow":
      return map(a.acId, (ac) => ({ ...ac, active: { ...a.group, briefingTs: a.ts }, status: "briefing", cycleStartTs: a.ts }));
    case "addBacklog":
      return map(a.acId, (ac) => ({ ...ac, backlog: [...(ac.backlog || []), a.group] }));
    case "pullToBriefing":
      return map(a.acId, (ac) => {
        const bl = ac.backlog || [];
        const g = a.groupId ? bl.find((x) => x.id === a.groupId) : bl[0];
        if (!g) return ac;
        return { ...ac, active: { ...g, briefingTs: a.ts }, status: "briefing", cycleStartTs: a.ts, backlog: bl.filter((x) => x.id !== g.id) };
      });
    case "takeoff":
      return map(a.acId, (ac) => (ac.active ? { ...ac, status: "luft", active: { ...ac.active, takeoffTs: a.ts } } : ac));
    case "land":
      return map(a.acId, (ac) => {
        const a0 = ac.active;
        const entry = a0 ? {
          ticket: a0.ticket || "", label: a0.label || a0.name || "",
          guests: a0.guests || 0,
          children: (a0.passengers || []).filter((p) => p && p.child).length,
          createdTs: a0.createdTs || null,
          briefingTs: a0.briefingTs != null ? a0.briefingTs : (ac.cycleStartTs || null),
          takeoffTs: a0.takeoffTs || null,
          landTs: a.ts || Date.now(),
          durationMin: a0.durationMin || null,
        } : null;
        return {
          ...ac, status: "frei", active: null, cycleStartTs: null,
          flights: (ac.flights || 0) + (a0 ? 1 : 0),
          guestsFlown: (ac.guestsFlown || 0) + (a0 ? (a0.guests || 0) : 0),
          childrenFlown: (ac.childrenFlown || 0) + (a0 ? ((a0.passengers || []).filter((p) => p && p.child).length) : 0),
          flightLog: entry ? [...(ac.flightLog || []), entry] : (ac.flightLog || []),
        };
      });
    case "cancelActive":
      return map(a.acId, (ac) => ({ ...ac, active: null, status: "frei", cycleStartTs: null, backlog: a.back && ac.active ? [{ ...ac.active, takeoffTs: undefined }, ...ac.backlog] : ac.backlog }));
    case "removeBacklog":
      return map(a.acId, (ac) => ({ ...ac, backlog: (ac.backlog || []).filter((x) => x.id !== a.groupId) }));
    case "toggleAus":
      return map(a.acId, (ac) => (ac.status === "aus" ? { ...ac, status: "frei" } : ac.active ? ac : { ...ac, status: "aus" }));
    case "addBlock":
      return map(a.acId, (ac) => ({ ...ac, blocks: [...(ac.blocks || []), a.block] }));
    case "removeBlock":
      return map(a.acId, (ac) => ({ ...ac, blocks: (ac.blocks || []).filter((x) => x.id !== a.blockId) }));
    case "saveAircraft":
      // Whitelist statt Ersetzen: nur die editierbaren Felder werden
      // übernommen, fehlende Schlüssel lassen den Bestandswert stehen.
      return fleet.map((ac) => {
        if (!a.ac || ac.id !== a.ac.id) return ac;
        const patch = {};
        for (const k of AIRCRAFT_EDITABLE_KEYS) if (k in a.ac) patch[k] = a.ac[k];
        return { ...ac, ...patch };
      });
    case "createAircraft":
      return [...fleet, a.ac];
    case "removeAircraft":
      return fleet.filter((ac) => ac.id !== a.acId);
    case "reset":
      return seedFleet();
    case "endOfDay":
      // Tagesabschluss: Buchungen, Sperren, Statistik & Protokoll löschen,
      // Flotte/W&B/Einstellungen aber behalten.
      return fleet.map((ac) => ({
        ...ac, status: "frei", active: null, backlog: [], blocks: [], cycleStartTs: null,
        flights: 0, guestsFlown: 0, childrenFlown: 0, flightLog: [],
      }));
    case "importFleet":
      return Array.isArray(a.fleet) ? a.fleet : fleet;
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
            r = { ...r, active: { ...a.group, briefingTs: a.ts }, status: "briefing", cycleStartTs: a.ts };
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
