import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { applyAction, checkAction, timesError, flightMinOf, cycleMinOf, pickEditableAircraft, mayPerformAction, DEFAULT_CONFIG } from "../src/boardLogic.js";

const AC = (id, extra = {}) => ({ id, reg: id, status: "frei", active: null, backlog: [], cycleMin: 40, wb: { seats: [] }, ...extra });

describe("Umlaufzeit und Flugdauer", () => {
  test("timesError: Flugdauer muss kleiner als Umlaufzeit sein", () => {
    assert.equal(timesError(40, 20), null);
    assert.equal(timesError(40, 39), null);
    assert.match(timesError(40, 40), /kleiner/);
    assert.match(timesError(40, 50), /kleiner/);
    assert.ok(timesError(4, 2));
    assert.ok(timesError(601, 20));
    assert.ok(timesError(40, 0));
    assert.ok(timesError(40, 2.5));
    assert.ok(timesError("x", 20));
  });

  test("flightMinOf: Ersatzwert für alte Flieger, immer < Umlaufzeit", () => {
    assert.equal(flightMinOf(AC("A")), 20);
    assert.equal(flightMinOf(AC("A", { flightMin: 25 })), 25);
    assert.equal(flightMinOf(AC("A", { cycleMin: 15 })), 14);
    assert.equal(flightMinOf(AC("A", { cycleMin: 30, flightMin: 30 })), 20);
    assert.equal(cycleMinOf({}), 40);
  });

  test("saveAircraft übernimmt gültige Werte", () => {
    const out = applyAction([AC("A")], { type: "saveAircraft", ac: { id: "A", cycleMin: 45, flightMin: 30 } });
    assert.equal(out[0].cycleMin, 45);
    assert.equal(out[0].flightMin, 30);
  });

  test("saveAircraft lehnt Flugdauer >= Umlaufzeit ab", () => {
    const fleet = [AC("A", { flightMin: 20 })];
    const out = applyAction(fleet, { type: "saveAircraft", ac: { id: "A", cycleMin: 30, flightMin: 30, reg: "NEU" } });
    assert.equal(out[0], fleet[0]);
  });

  test("saveAircraft eines alten Tabs ohne flightMin bleibt möglich", () => {
    const out = applyAction([AC("A")], { type: "saveAircraft", ac: { id: "A", cycleMin: 50 } });
    assert.equal(out[0].cycleMin, 50);
  });

  test("pickEditableAircraft liefert flightMin", () => {
    assert.equal(pickEditableAircraft(AC("A", { cycleMin: 15 })).flightMin, 14);
    assert.equal(pickEditableAircraft(AC("A", { flightMin: "25" })).flightMin, 25);
  });

  test("setFleetTimes setzt alle Flieger, ungültig ändert nichts", () => {
    const fleet = [AC("A"), AC("B", { cycleMin: 60, flightMin: 45, backlog: [{ id: "g" }] })];
    const out = applyAction(fleet, { type: "setFleetTimes", cycleMin: 35, flightMin: 25 });
    assert.deepEqual(out.map((a) => [a.cycleMin, a.flightMin]), [[35, 25], [35, 25]]);
    assert.equal(out[1].backlog.length, 1);
    assert.equal(applyAction(fleet, { type: "setFleetTimes", cycleMin: 30, flightMin: 30 }), fleet);
    assert.equal(checkAction({ type: "setFleetTimes", cycleMin: 30, flightMin: 30 }).ok, false);
    assert.equal(checkAction({ type: "setFleetTimes", cycleMin: 30, flightMin: 20 }).ok, true);
  });

  test("setFleetTimes nur für Admin", () => {
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "admin", "setFleetTimes"), true);
    for (const r of ["dispatch", "kasse", "groundcrew", "spotter", "viewer"]) assert.equal(mayPerformAction(DEFAULT_CONFIG, r, "setFleetTimes"), false);
  });
});
