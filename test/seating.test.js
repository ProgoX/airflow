/* ================================================================== *
 *  test/seating.test.js  ·  manuelle Sitzverteilung (setSeating)
 *  Der Dispatch darf die bei der Buchung automatisch gewählte
 *  Verteilung ändern – auch außerhalb der W&B-Grenzen. Der Reducer
 *  rechnet CG/Masse selbst und vermerkt die Abweichung an der Gruppe.
 * ================================================================== */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { seatingFor, fixedLoad } from "../src/boardLogic.js";
import { TS, aircraft, applyPure, byId, group, passenger } from "./fixtures.js";

/* Robin DR 300 wie in der Standardflotte: vorne re 0.41, hinten 1.19. */
const DR300_WB = {
  mtow: 1000, emptyW: 600.6, emptyArm: 0.391, pilotW: 80, pilotArm: 0.41, fuelW: 45, fuelArm: 1.12,
  seats: [{ id: "VR", name: "Vorne re", arm: 0.41 }, { id: "HL", name: "Hinten li", arm: 1.19 }, { id: "HR", name: "Hinten re", arm: 1.19 }],
  cgFwd: 0.376, cgAft: 0.564, unit: "m",
};
/* Gast A 100 kg, Gast B 60 kg */
const pax = () => [passenger("A", { weight: 100 }), passenger("B", { weight: 60 })];
const grp = (over = {}) => group("G", { passengers: pax(), seating: [{ seat: "Hinten li", weight: 100 }, { seat: "Vorne re", weight: 60 }], cg: 0.52, ...over });

const fleetWith = (over = {}) => [aircraft("AC", { wb: DR300_WB, backlog: [grp()], ...over })];

describe("seatingFor", () => {
  test("rechnet eine vorgegebene Verteilung wie die Handrechnung", () => {
    const r = seatingFor(DR300_WB, [100, 60], [1, 0]);
    const base = fixedLoad(DR300_WB);
    const erwartetCg = (base.m + 100 * 1.19 + 60 * 0.41) / (base.w + 160);
    assert.ok(Math.abs(r.cg - erwartetCg) < 1e-12);
    assert.equal(r.inLimits, true);
    assert.deepStrictEqual(r.seating.map((x) => x.seat), ["Hinten li", "Vorne re"]);
    assert.deepStrictEqual(r.seating.map((x) => x.seatIdx), [1, 0]);
  });

  test("außerhalb der Grenzen wird gerechnet, nicht abgelehnt", () => {
    const r = seatingFor(DR300_WB, [100, 60], [1, 2]); // beide hinten
    assert.ok(r);
    assert.equal(r.cgOk, false);
    assert.equal(r.inLimits, false);
    assert.ok(r.cg > DR300_WB.cgAft);
  });

  test("formal unmögliche Vorgaben liefern null", () => {
    assert.equal(seatingFor(DR300_WB, [100, 60], [1, 1]), null, "doppelter Sitz");
    assert.equal(seatingFor(DR300_WB, [100, 60], [1]), null, "falsche Länge");
    assert.equal(seatingFor(DR300_WB, [100, 60], [1, 7]), null, "Sitz existiert nicht");
    assert.equal(seatingFor(DR300_WB, [100, 60], [0.5, 1]), null, "kein ganzzahliger Index");
    assert.equal(seatingFor(DR300_WB, [], []), null, "keine Gäste");
    assert.equal(seatingFor(null, [100], [0]), null, "kein W&B");
  });

  test("pilotW der Gruppe überschreibt den Pilotenwert", () => {
    const a = seatingFor(DR300_WB, [100], [0]);
    const b = seatingFor(DR300_WB, [100], [0], 100);
    assert.equal(b.totalW - a.totalW, 20);
  });
});

describe("setSeating", () => {
  test("Backlog-Gruppe: manuell außerhalb der Grenzen wird übernommen und vermerkt", () => {
    const next = applyPure(fleetWith(), { type: "setSeating", acId: "AC", where: "backlog", groupId: "G", seatIdx: [1, 2], manual: true, ts: TS.now, by: "dispo" });
    const g = byId(next, "AC").backlog[0];
    assert.deepStrictEqual(g.seating.map((x) => x.seat), ["Hinten li", "Hinten re"]);
    assert.ok(g.cg > DR300_WB.cgAft);
    assert.equal(g.totalKg, Math.round(fixedLoad(DR300_WB).w + 160));
    assert.deepStrictEqual(g.seatingManual, { by: "dispo", ts: TS.now, inLimits: false, cgOk: false, overweight: false });
    // Passagiere und Rest der Gruppe bleiben unangetastet
    assert.deepStrictEqual(g.passengers, pax());
  });

  test("Zurück auf automatisch entfernt den Vermerk", () => {
    const f1 = applyPure(fleetWith(), { type: "setSeating", acId: "AC", where: "backlog", groupId: "G", seatIdx: [1, 2], manual: true, ts: TS.now, by: "dispo" });
    const f2 = applyPure(f1, { type: "setSeating", acId: "AC", where: "backlog", groupId: "G", seatIdx: [1, 0], manual: false, ts: TS.now });
    const g = byId(f2, "AC").backlog[0];
    assert.equal("seatingManual" in g, false);
    assert.ok(g.cg >= DR300_WB.cgFwd && g.cg <= DR300_WB.cgAft);
  });

  test("Gruppe im Briefing lässt sich umsetzen", () => {
    const fleet = fleetWith({ backlog: [], status: "briefing", active: { ...grp(), briefingTs: TS.briefing } });
    const next = applyPure(fleet, { type: "setSeating", acId: "AC", where: "active", seatIdx: [0, 1], manual: true, ts: TS.now, by: "dispo" });
    const a = byId(next, "AC").active;
    assert.deepStrictEqual(a.seating.map((x) => x.seat), ["Vorne re", "Hinten li"]);
    assert.equal(a.seatingManual.inLimits, true);
    assert.equal(a.briefingTs, TS.briefing);
    assert.equal(byId(next, "AC").status, "briefing");
  });

  test("Gruppe in der Luft wird nicht verändert", () => {
    const fleet = fleetWith({ backlog: [], status: "luft", active: { ...grp(), briefingTs: TS.briefing, takeoffTs: TS.takeoff } });
    const next = applyPure(fleet, { type: "setSeating", acId: "AC", where: "active", seatIdx: [1, 2], manual: true, ts: TS.now, by: "dispo" });
    assert.deepStrictEqual(next, fleet);
  });

  test("ungültige Zuordnung oder unbekannte Gruppe ändert nichts", () => {
    const fleet = fleetWith();
    assert.deepStrictEqual(applyPure(fleet, { type: "setSeating", acId: "AC", where: "backlog", groupId: "G", seatIdx: [1, 1], manual: true }), fleet);
    assert.deepStrictEqual(applyPure(fleet, { type: "setSeating", acId: "AC", where: "backlog", groupId: "X", seatIdx: [1, 2], manual: true }), fleet);
    assert.deepStrictEqual(applyPure(fleet, { type: "setSeating", acId: "AC", where: "active", seatIdx: [1, 2], manual: true }), fleet);
    assert.deepStrictEqual(applyPure(fleet, { type: "setSeating", acId: "AC", where: "backlog", groupId: "G" }), fleet);
  });

  test("Altbestand ohne passengers rechnet mit weights", () => {
    const alt = { id: "G", guests: 2, weights: [100, 60] };
    const next = applyPure(fleetWith({ backlog: [alt] }), { type: "setSeating", acId: "AC", where: "backlog", groupId: "G", seatIdx: [2, 1], manual: true, ts: TS.now, by: "dispo" });
    assert.deepStrictEqual(byId(next, "AC").backlog[0].seating.map((x) => x.weight), [100, 60]);
  });
});
