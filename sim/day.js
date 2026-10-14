/* ================================================================== *
 *  sim/day.js  ·  Ein Rundflugtag im Zeitraffer
 *
 *  Agenten mit simulierter Uhr (1-Minuten-Takt):
 *   Kasse/Dispatch  – nimmt ankommende Gruppen an, wählt per echter
 *                     Client-W&B und Slot-Rechnung den Flieger
 *   Groundcrew      – Briefing → Start → Landung → nächste Gruppe holen
 *   Szenario        – Sperrzeiten, Ausfälle, Ansturm
 *   Chaos (optional)– was echte Tablets anrichten: doppelte Zustellung,
 *                     gleichzeitige Taps auf veraltetem Stand
 *  Jede Aktion läuft durch applyAction und wird sofort geprüft.
 * ================================================================== */

import { DEFAULT_FLEET, pickEditableAircraft } from "../src/boardLogic.js";
import { makeRng } from "./rng.js";
import { client } from "./clientLogic.js";
import { step } from "./replay.js";
import { newLedger } from "./invariants.js";

const MIN = 60000;
export const BASE = new Date(2026, 8, 26).getTime(); // lokale Mitternacht, wie hmToMs rechnet
export const at = (hm) => client.hmToMs(hm, BASE);
export const hm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

export function initialFleet(rng, fleet = DEFAULT_FLEET) {
  return fleet.map((f) => ({
    id: rng.id("AC"), example: false, status: "frei", active: null, backlog: [], cycleMin: 40,
    cycleStartTs: null, blocks: [], flights: 0, guestsFlown: 0, childrenFlown: 0, flightLog: [],
    ...structuredClone(f),
  }));
}

export function runDay(scenario, seed, opts = {}) {
  const rng = makeRng(seed);
  const chaos = opts.chaos ?? scenario.chaos ?? 0;
  const initial = initialFleet(rng, scenario.fleet);
  let fleet = structuredClone(initial);
  const ledger = newLedger();
  const actions = [], meta = [], violations = [];
  let seen = new Set();           // nur neu auftretende Verletzungen melden
  const mem = new Map();          // pro Gruppe: Briefingdauer, Flugzeit, Prognose
  const readyAt = new Map();      // pro Flieger: wann nach der Landung wieder bereit
  const lastLand = new Map();     // pro Flieger: Zeit der letzten Landung
  const aog = new Set();          // Flieger mit gemeldetem Ausfall
  const snapshots = [];           // für Aktionen auf veraltetem Stand
  const stats = { groups: 0, guests: 0, rejected: {}, rejectedGuests: 0, predErr: [], chaos: {} };
  let now = at(scenario.open || "10:00");

  const ac = (id) => fleet.find((a) => a.id === id);
  const send = (action, actor) => {
    actions.push(action); meta.push({ t: hm(now), actor });
    const r = step(fleet, ledger, action);
    fleet = r.fleet;
    const current = new Set(r.violations.map((v) => v.code + "|" + v.msg));
    for (const v of r.violations) if (!seen.has(v.code + "|" + v.msg)) violations.push({ ...v, t: hm(now), index: actions.length - 1, actor });
    seen = current;
  };
  const reject = (reason, g) => { stats.rejected[reason] = (stats.rejected[reason] || 0) + 1; stats.rejectedGuests += g.guests; };

  /* ---- Gäste erzeugen ---- */
  const makeGroup = (size) => {
    const id = rng.id("G");
    const passengers = Array.from({ length: size }, (_, i) => {
      const child = i > 0 && rng.chance(0.2);
      const weight = child ? rng.int(18, 45) : Math.round(Math.min(130, Math.max(45, rng.normal(80, 15))));
      return { id: `${id}-P${i + 1}`, name: `Gast ${id}-${i + 1}`, weight, child, ticket: `T-${id}-${i + 1}` };
    });
    return {
      id, name: `Sim ${id}`, label: `Sim ${id}`, ticket: passengers.map((p) => p.ticket).join(", "), comment: "",
      createdTs: now, guests: size, weights: passengers.map((p) => p.weight), passengers, durationMin: scenario.durationMin || 20,
    };
  };
  const withSeating = (g, a, ev) => ({ ...g, totalKg: Math.round(ev.totalW), cg: ev.cg, seating: ev.seating,
    mtow: a.wb.mtow, cgFwd: a.wb.cgFwd, cgAft: a.wb.cgAft, unit: a.wb.unit || "m" });

  /* Bester Flieger für eine Gruppe: passt nach Sitzen und W&B, frühester Slot,
     bei Gleichstand der kleinste (große Flieger für große Gruppen freihalten). */
  const choose = (g, exclude) => {
    const w = client.groupWeights(g);
    let best = null; const why = new Set();
    for (const a of fleet) {
      if (a.status === "aus" || aog.has(a.id) || a.id === exclude) { why.add("ausser Betrieb"); continue; }
      if (client.capOf(a) < g.guests) { why.add("Kapazität"); continue; }
      const ev = client.evaluateWB(a.wb, w);
      if (ev.state !== "ok") { why.add(ev.state === "weight" ? "Masse" : ev.state === "cg" ? "Schwerpunkt" : "W&B unvollständig"); continue; }
      const t = client.nextSlotMs(a, now);
      if (t == null) continue;
      if (!best || t < best.t || (t === best.t && client.capOf(a) < client.capOf(best.a))) best = { a, ev, t };
    }
    return { best, why: ["Masse", "Schwerpunkt", "Kapazität", "ausser Betrieb", "W&B unvollständig"].find((r) => why.has(r)) || "kein Flieger" };
  };

  const isFreeNow = (a) => a.status === "frei" && !a.active && !(a.backlog || []).length && !client.activeBlock(a, now)
    && (readyAt.get(a.id) || 0) <= now && !blockSoon(a);
  const blockSoon = (a) => { const b = client.upcomingBlock(a, now); return b && b.s - now < (a.cycleMin || 40) * MIN; };

  const book = (g) => {
    stats.groups++; stats.guests += g.guests;
    const { best, why } = choose(g);
    if (!best) return reject(why, g);
    if (best.t - now > (scenario.patienceMin || 180) * MIN) return reject("Wartezeit", g);
    const grp = withSeating(g, best.a, best.ev);
    mem.set(g.id, { brief: rng.int(6, 15) * MIN, fly: (g.durationMin + rng.int(-3, 6)) * MIN, predicted: best.t });
    if (isFreeNow(best.a)) send({ type: "startNow", acId: best.a.id, group: grp, ts: now }, "Dispatch");
    else send({ type: "addBacklog", acId: best.a.id, group: grp }, "Dispatch");
  };

  const noteStart = (g) => { const m = g && mem.get(g.id); if (m && m.predicted != null) { stats.predErr.push((now - m.predicted) / MIN); m.predicted = null; } };

  /* ---- Groundcrew ---- */
  const crew = () => {
    for (const a0 of [...fleet]) {
      const a = ac(a0.id); if (!a) continue;
      const m = a.active && mem.get(a.active.id);
      /* Ausgefallener Flieger: ist er gerade in der Luft, landet er zuerst
         regulär (unten), erst danach wird er abgemeldet und sein Backlog
         verteilt. Sonst bliebe er bis Tagesende in der Luft. */
      if (aog.has(a.id) && a.status !== "luft") {
        if (a.status === "briefing") send({ type: "cancelActive", acId: a.id, back: true }, "Groundcrew");
        else if (a.status === "frei") send({ type: "toggleAus", acId: a.id }, "Groundcrew");
        if (ac(a.id).status === "aus") redistribute(ac(a.id));
        continue;
      }
      if (a.status === "briefing" && !client.activeBlock(a, now) && now - a.active.briefingTs >= (m ? m.brief : 10 * MIN))
        send({ type: "takeoff", acId: a.id, ts: now }, "Groundcrew");
      else if (a.status === "luft" && now - a.active.takeoffTs >= (m ? m.fly : 20 * MIN)) {
        send({ type: "land", acId: a.id, ts: now }, "Groundcrew");
        readyAt.set(a.id, now + rng.int(3, 10) * MIN); lastLand.set(a.id, now);
      } else if (a.status === "frei" && (a.backlog || []).length && !client.activeBlock(a, now) && !blockSoon(a) && (readyAt.get(a.id) || 0) <= now) {
        noteStart(a.backlog[0]);
        send({ type: "pullToBriefing", acId: a.id, groupId: a.backlog[0].id, ts: now }, "Groundcrew");
      }
    }
  };

  /* Ausgefallener Flieger: Backlog auf andere verteilen, sonst stornieren */
  const redistribute = (a) => {
    for (const g of [...(a.backlog || [])]) {
      const { best } = choose(g, a.id);
      if (best) send({ type: "moveGroup", fromAcId: a.id, fromWhere: "backlog", groupId: g.id, toAcId: best.a.id, toWhere: "backlog",
        group: withSeating(g, best.a, best.ev), ts: now }, "Dispatch");
      else { send({ type: "removeBacklog", acId: a.id, groupId: g.id }, "Dispatch"); reject("Ausfall, keine Umbuchung", g); }
    }
  };

  /* ---- Chaos: was mehrere Tablets mit veraltetem Stand anrichten ---- */
  const CHAOS = {
    "doppelte Zustellung": () => {
      const recent = actions.slice(-20).filter((x) => ["addBacklog", "startNow", "land", "takeoff", "pullToBriefing"].includes(x.type));
      if (!recent.length) return false;
      send(structuredClone(rng.pick(recent)), "Chaos"); return true;
    },
    "gleichzeitige Buchung": () => {
      const a = fleet.find((x) => x.status === "briefing" && now - x.active.briefingTs <= 2 * MIN);
      if (!a) return false;
      const g = makeGroup(1); const ev = client.evaluateWB(a.wb, g.weights);
      if (ev.state !== "ok") return false;
      stats.groups++; stats.guests++;
      mem.set(g.id, { brief: 10 * MIN, fly: 20 * MIN, predicted: null });
      send({ type: "startNow", acId: a.id, group: withSeating(g, a, ev), ts: now }, "Chaos (2. Dispatch, alter Stand)"); return true;
    },
    "veraltetes Holen": () => {
      const a = fleet.find((x) => x.status === "briefing" && (x.backlog || []).length);
      if (!a) return false;
      send({ type: "pullToBriefing", acId: a.id, groupId: a.backlog[0].id, ts: now }, "Chaos (2. Groundcrew, alter Stand)"); return true;
    },
    "veraltete Landung": () => {
      const a = fleet.find((x) => x.status === "briefing" && lastLand.has(x.id) && now - lastLand.get(x.id) <= 15 * MIN);
      if (!a) return false;
      send({ type: "land", acId: a.id, ts: now }, "Chaos (2. Groundcrew, alter Stand)"); return true;
    },
    "veraltete Verschiebung": () => {
      const old = snapshots.find((s) => now - s.t >= 5 * MIN);
      if (!old) return false;
      const from = old.fleet.find((x) => (x.backlog || []).length);
      const to = old.fleet.find((x) => from && x.id !== from.id && x.status !== "aus" && client.capOf(x) >= from.backlog[0].guests);
      if (!from || !to) return false;
      const g = from.backlog[0];
      send({ type: "moveGroup", fromAcId: from.id, fromWhere: "backlog", groupId: g.id, toAcId: to.id, toWhere: "backlog", group: g, ts: now },
        "Chaos (Dialog lange offen)"); return true;
    },
    "Abbruch mit Rückstellung": () => {
      const a = fleet.find((x) => x.status === "briefing");
      if (!a) return false;
      send({ type: "cancelActive", acId: a.id, back: true }, "Chaos (legitim)"); return true;
    },
    "Storno": () => {
      const a = fleet.find((x) => (x.backlog || []).length);
      if (!a) return false;
      send({ type: "removeBacklog", acId: a.id, groupId: rng.pick(a.backlog).id }, "Chaos (legitim)"); return true;
    },
    "Pilotwechsel": () => {
      const a = rng.pick(fleet); const p = pickEditableAircraft(a);
      p.wb = { ...p.wb, pilotW: a.wb.pilotW + rng.int(10, 30) };
      send({ type: "saveAircraft", ac: p }, "Chaos (legitim)"); return true;
    },
    "unbekannter Flieger": () => { send({ type: "takeoff", acId: "XX-GIBTS-NICHT", ts: now }, "Chaos"); return true; },
  };

  /* ---- Takt ---- */
  const events = [...(scenario.events || [])].map((e) => ({ ...e, ts: at(e.at) })).sort((x, y) => x.ts - y.ts);
  const lastBooking = at(scenario.lastBooking || "17:00");
  const close = at(scenario.close || "19:30");
  for (; now <= close; now += MIN) {
    while (events.length && events[0].ts <= now) {
      const e = events.shift();
      if (e.kind === "sperre") for (const a of fleet) send({ type: "addBlock", acId: a.id, block: { id: rng.id("B"), start: e.start, end: e.end, reason: e.reason || "Sperre" } }, "Szenario");
      if (e.kind === "ausfall") { const a = fleet.find((x) => x.reg === e.reg); if (a) aog.add(a.id); }
    }
    if (now < lastBooking) {
      const n = rng.poisson(scenario.rate(hm(now)));
      for (let i = 0; i < n; i++) book(makeGroup(rng.weighted(scenario.sizes || [[1, 55], [2, 30], [3, 15]])));
    }
    crew();
    if (chaos && rng.chance(chaos)) {
      const kind = rng.pick(Object.keys(CHAOS));
      if (CHAOS[kind]()) stats.chaos[kind] = (stats.chaos[kind] || 0) + 1;
    }
    snapshots.push({ t: now, fleet: structuredClone(fleet) });
    if (snapshots.length > 20) snapshots.shift();
  }

  /* ---- Tagesbilanz ---- */
  const log = fleet.flatMap((a) => (a.flightLog || []).map((e) => ({ ...e, reg: a.reg })));
  const waits = log.filter((e) => e.createdTs && e.briefingTs).map((e) => (e.briefingTs - e.createdTs) / MIN);
  stats.flown = log.reduce((n, e) => n + (e.guests || 0), 0);
  stats.flights = log.length;
  stats.leftover = fleet.reduce((n, a) => n + (a.backlog || []).reduce((m, g) => m + (g.guests || 0), 0) + (a.active ? a.active.guests || 0 : 0), 0);
  stats.waitAvg = waits.length ? waits.reduce((x, y) => x + y, 0) / waits.length : 0;
  stats.waitMax = waits.length ? Math.max(...waits) : 0;
  stats.perAc = Object.fromEntries(fleet.map((a) => [a.reg, a.flights || 0]));
  return { scenario: scenario.name, seed, initial, actions, meta, violations, stats, fleet };
}
