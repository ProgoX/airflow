/* ================================================================== *
 *  test/fixtures.js  ·  deterministische Testdaten für boardLogic
 *  Feste ids und feste Zeitstempel – kein Math.random(), kein
 *  Date.now(), damit Erwartungswerte exakt vergleichbar bleiben.
 *  uid() aus boardLogic ist zufällig und taucht hier bewusst nicht auf.
 * ================================================================== */

import assert from "node:assert/strict";
import { applyAction } from "../src/boardLogic.js";

/* ---- Feste Zeitstempel (Millisekunden, frei gewählt) ---- */
export const TS = {
  created: 1757000000000,
  cycleStart: 1757000300000,
  briefing: 1757000600000,
  takeoff: 1757001200000,
  land: 1757002400000,
  now: 1757003000000,
};

/* ---- Ein Gast ---- */
export function passenger(id, over = {}) {
  return { id, name: `Gast ${id}`, weight: 80, child: false, ticket: `T-${id}`, ...over };
}

/* ---- Eine Buchungsgruppe, Form wie im Buchungsdialog des Clients ---- */
export function group(id, over = {}) {
  const passengers = over.passengers || [passenger(`${id}-P1`), passenger(`${id}-P2`, { child: true })];
  return {
    id,
    name: `Gruppe ${id}`,
    label: `Gruppe ${id}`,
    ticket: passengers.map((p) => p.ticket).join(", "),
    comment: "",
    createdTs: TS.created,
    guests: passengers.length,
    weights: passengers.map((p) => p.weight),
    passengers,
    durationMin: 20,
    ...over,
  };
}

/* ---- Gruppe, bei der guests bewusst von passengers.length abweicht ---- *
 *  Im Buchungsdialog kann die Gästezahl höher sein als die Zahl der
 *  namentlich erfassten Passagiere. Nur damit lässt sich prüfen, ob der
 *  Reducer guestsFlown wirklich aus guests und nicht aus passengers.length
 *  zieht (und children umgekehrt aus passengers).
 */
export function mismatchGroup(id, over = {}) {
  return group(id, { guests: 3, ...over });
}

/* ---- Ein bereits protokollierter Flug (Altbestand im flightLog) ---- */
export function logEntry(over = {}) {
  return {
    ticket: "T-ALT",
    label: "Gruppe ALT",
    guests: 3,
    children: 1,
    createdTs: TS.created,
    briefingTs: TS.briefing,
    takeoffTs: TS.takeoff,
    landTs: TS.land,
    durationMin: 20,
    ...over,
  };
}

/* ---- Eine Sperre ---- */
export function block(id, over = {}) {
  return { id, start: "12:00", end: "12:30", reason: "Mittag", ...over };
}

/* ---- Ein Flugzeug mit allen Feldern, die seedFleet() auch setzt ---- */
export function aircraft(id, over = {}) {
  return {
    id,
    reg: `D-${id}`,
    type: "Motorsegler (TMG)",
    example: false,
    status: "frei",
    active: null,
    backlog: [],
    cycleMin: 40,
    cycleStartTs: null,
    blocks: [],
    flights: 0,
    guestsFlown: 0,
    childrenFlown: 0,
    flightLog: [],
    wb: {
      mtow: 770, emptyW: 560, emptyArm: 0.30, pilotW: 85, pilotArm: 0.20,
      fuelW: 30, fuelArm: 0.10, seats: [{ id: "S1", name: "Gast (re)", arm: 0.20 }],
      cgFwd: 0.05, cgAft: 0.40, unit: "m",
    },
    ...over,
  };
}

/* ---- Standardflotte: AC1 mit Backlog [G1, G2] und Vorgeschichte, AC2 leer ---- */
export function makeFleet(over1 = {}, over2 = {}) {
  return [
    aircraft("AC1", {
      reg: "D-KEWW",
      backlog: [group("G1"), group("G2")],
      blocks: [block("B1")],
      flights: 2,
      guestsFlown: 5,
      childrenFlown: 1,
      flightLog: [logEntry()],
      ...over1,
    }),
    aircraft("AC2", { reg: "D-EICC", type: "Flugzeug (Beispiel)", ...over2 }),
  ];
}

/* ---- AC1 im Briefing mit Gruppe G3 ---- */
export function briefingFleet(over1 = {}) {
  return makeFleet({
    status: "briefing",
    active: { ...group("G3"), briefingTs: TS.briefing },
    cycleStartTs: TS.briefing,
    ...over1,
  });
}

/* ---- AC1 in der Luft mit Gruppe G3 ---- */
export function flyingFleet(over1 = {}) {
  return briefingFleet({
    status: "luft",
    active: { ...group("G3"), briefingTs: TS.briefing, takeoffTs: TS.takeoff },
    ...over1,
  });
}

/* ---- AC1 in der Luft, guests (3) weicht von passengers.length (2) ab ---- */
export function flyingMismatchFleet(over1 = {}) {
  return flyingFleet({
    active: { ...mismatchGroup("G3"), briefingTs: TS.briefing, takeoffTs: TS.takeoff },
    ...over1,
  });
}

/* ---- AC1 in der Luft, briefingTs der Gruppe ≠ cycleStartTs des Fliegers ---- *
 *  Kommt real vor, sobald der Zyklus vor dem Briefing gestartet wurde.
 *  Trennt in Tests den Vorzugswert vom Ersatzwert.
 */
export function flyingSplitTsFleet(over1 = {}) {
  return flyingFleet({ cycleStartTs: TS.cycleStart, ...over1 });
}

export const byId = (fleet, id) => fleet.find((ac) => ac.id === id);

/* ------------------------------------------------------------------ *
 *  applyPure: wendet die Aktion an und prüft dabei, dass applyAction
 *  die Eingangsflotte nicht mutiert (Reinheitstest für jeden Fall).
 * ------------------------------------------------------------------ */
export function applyPure(fleet, action) {
  const before = structuredClone(fleet);
  const next = applyAction(fleet, action);
  assert.deepStrictEqual(fleet, before, `applyAction("${action && action.type}") hat die Eingangsflotte mutiert`);
  return next;
}
