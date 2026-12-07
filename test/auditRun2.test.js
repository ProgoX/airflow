/* Regressionstests zum zweiten Security-Audit (Dezember 2026), Punkte 4, 7, 8 und 9:
   reservierte Gruppen-IDs, Listenelemente einer Gruppe, Gäste im Flug,
   Handynummern in Druckaufträgen. Die Server-Punkte (2, 3, 5, 6) stecken
   in server/server.js und haben hier keinen Prozess-Test. */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { checkAction, applyAction, groupProblem, reservedKey } from "../src/boardLogic.js";
import { dueSms } from "../src/smsLogic.js";
import { openWaIds } from "../src/waLogic.js";
import { makeJob, reprintJob, pruneJobs } from "../src/printJobs.js";

const MIN = 60000;
const NOW = new Date(2026, 5, 20, 12, 0, 0).getTime();
const AC = (id, extra = {}) => ({ id, reg: id, status: "frei", active: null, backlog: [], blocks: [], flightLog: [], cycleMin: 40, ...extra });
const G = (id, extra = {}) => ({ id, guests: 1, passengers: [{ id: "p1", name: "Test", weight: 80, ticket: "11" }], weights: [80], ...extra });

describe("Punkt 4: IDs, die als Objektschlüssel geerbt wären", () => {
  for (const id of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    test(`addBacklog mit id "${id}" wird abgelehnt`, () => {
      assert.equal(reservedKey(id), true);
      const r = checkAction({ type: "addBacklog", acId: "A", group: G(id) });
      assert.deepEqual(r, { ok: false, field: "id" });
    });
  }
  test("normale IDs gehen weiter", () => {
    assert.equal(reservedKey("ab12cd3"), false);
    assert.equal(checkAction({ type: "addBacklog", acId: "A", group: G("ab12cd3") }).ok, true);
  });
  test("schon gespeicherte Altlast stoppt die Erinnerungen nicht", () => {
    const fleet = [AC("A", { status: "luft", active: { id: "x" }, cycleStartTs: NOW - 35 * MIN, backlog: [G("__proto__", { phone: "0171 1234567", smsOk: true })] })];
    const sms = { auto: true, whatsapp: true, rules: [{ id: "r1", active: true, type: "before", minutes: 600, text: "Hallo" }] };
    assert.deepEqual(openWaIds({}, "__proto__", NOW), []);
    assert.deepEqual(openWaIds({}, "constructor", NOW), []);
    assert.doesNotThrow(() => dueSms(fleet, sms, {}, NOW, (gid) => openWaIds({}, gid, NOW)));
  });
});

describe("Punkt 9: Listenelemente einer Gruppe", () => {
  for (const [name, extra] of [
    ["seating mit null", { seating: [null] }],
    ["seating mit Objekt als Gewicht", { seating: [{ seat: "Hinten", seatIdx: 1, weight: {} }] }],
    ["seating mit Objekt als Sitzname", { seating: [{ seat: { x: 1 }, seatIdx: 1, weight: 80 }] }],
    ["seating mit negativem Index", { seating: [{ seat: "Hinten", seatIdx: -1, weight: 80 }] }],
    ["weights mit Text", { weights: ["80"] }],
    ["Passagier mit Objekt als Gewicht", { passengers: [{ id: "p", name: "A", weight: {} }] }],
    ["Passagier mit Text als Kind-Flag", { passengers: [{ id: "p", name: "A", weight: 30, child: "ja" }] }],
  ]) {
    test(`${name} wird abgelehnt`, () => {
      assert.notEqual(groupProblem(G("g1", extra)), null);
      assert.equal(checkAction({ type: "addBacklog", acId: "A", group: G("g1", extra) }).ok, false);
    });
  }
  test("was die App selbst schickt, geht durch", () => {
    const g = G("g1", { seating: [{ seat: "Vorne rechts", seatIdx: 1, weight: 80 }], passengers: [{ id: "p", name: "A", weight: 80, child: false, ticket: "" }], weights: [80] });
    assert.equal(groupProblem(g), null);
    assert.equal(groupProblem(G("g2", { weights: [null] })), null, "leeres Gewicht (NaN wird zu null) bleibt erlaubt");
  });
});

describe("Punkt 8: Gäste ändern, wenn der Flieger in der Luft ist", () => {
  const air = () => [AC("A", { status: "luft", active: G("ga", { takeoffTs: NOW - 10 * MIN, ticket: "11" }) })];
  for (const type of ["addPassenger", "removePassenger"]) {
    test(`${type} im Flug ändert nichts`, () => {
      const fleet = air();
      const out = applyAction(fleet, { type, acId: "A", where: "active", group: { guests: 3, ticket: "999", takeoffTs: NOW } });
      assert.deepEqual(out, fleet);
    });
  }
  test("im Briefing geht es, aber Kennung und Zeitstempel bleiben", () => {
    const fleet = [AC("A", { status: "briefing", active: G("ga", { createdTs: NOW - 30 * MIN, briefingTs: NOW - 5 * MIN }) })];
    const out = applyAction(fleet, { type: "addPassenger", acId: "A", where: "active", group: { id: "fremd", guests: 2, createdTs: 1, briefingTs: 2, takeoffTs: 3 } });
    const a = out[0].active;
    assert.equal(a.guests, 2);
    assert.equal(a.id, "ga");
    assert.equal(a.createdTs, NOW - 30 * MIN);
    assert.equal(a.briefingTs, NOW - 5 * MIN);
    assert.equal("takeoffTs" in a, false);
  });
  test("Warteliste: Kennung bleibt", () => {
    const fleet = [AC("A", { backlog: [G("gb")] })];
    const out = applyAction(fleet, { type: "removePassenger", acId: "A", where: "backlog", groupId: "gb", group: { id: "x", guests: 1 } });
    assert.equal(out[0].backlog[0].id, "gb");
  });
});

describe("Punkt 7: Druckaufträge ohne Handynummer", () => {
  const fleet = [AC("A", { backlog: [G("g1", { phone: "0171 1234567", smsOk: true })] })];
  test("makeJob nimmt Nummer und SMS-Häkchen nicht mit", () => {
    const j = makeJob({ fleet, acId: "A", groupId: "g1", by: "kasse", now: NOW, id: "j1" });
    assert.equal(j.g.id, "g1");
    assert.equal("phone" in j.g, false);
    assert.equal("smsOk" in j.g, false);
  });
  test("Nachdruck eines alten Auftrags entfernt die Nummer ebenfalls", () => {
    const old = { id: "j0", ts: NOW - MIN, status: "done", doneTs: NOW - MIN, g: { id: "g1", phone: "0171 1234567", smsOk: true } };
    const r = reprintJob([old], "j0", "kasse", NOW, "j2");
    assert.equal("phone" in r.job.g, false);
    assert.equal("smsOk" in r.job.g, false);
  });
  test("tägliche Löschung räumt Aufträge vom Vortag weg", () => {
    const jobs = [{ id: "alt", ts: NOW - 2 * MIN, status: "pending" }, { id: "neu", ts: NOW, status: "pending" }];
    assert.deepEqual(pruneJobs(jobs, NOW).map((j) => j.id), ["alt", "neu"]);
    assert.deepEqual(pruneJobs(jobs, NOW, NOW - MIN).map((j) => j.id), ["neu"]);
  });
});
