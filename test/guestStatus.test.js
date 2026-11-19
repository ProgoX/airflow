import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { guestStatus, normTicket } from "../src/guestStatus.js";

const NOW = new Date(2026, 5, 20, 12, 0, 0).getTime(); // fester Zeitpunkt, lokal 12:00
const MIN = 60000;
const pax = (ticket, name = "Erika Mustermann", weight = 70) => ({ id: "p" + ticket, name, weight, ticket });
const grp = (id, tickets, extra = {}) => ({
  id, label: "Familie Geheim", name: "Familie Geheim", guests: tickets.length, comment: "Rollstuhl",
  passengers: tickets.map((t) => pax(t)), seating: [{ seat: "Sitz 1", seatIdx: 0, weight: 70 }], totalKg: 900,
  ticket: tickets.join(", "), durationMin: 20, ...extra,
});
const AC = (extra = {}) => ({ id: "A", reg: "D-EULL", type: "DA20", status: "frei", active: null, backlog: [], blocks: [], flightLog: [], cycleMin: 40, ...extra });

describe("Gäste-Statusseite", () => {
  test("normTicket entfernt #, Leerraum und Groß-/Kleinschreibung", () => {
    assert.equal(normTicket("  #A12 "), "a12");
    assert.equal(normTicket(null), "");
  });

  test("unbekannt, leer oder ohne Flotte → nicht gefunden", () => {
    const fleet = [AC({ backlog: [grp("g1", ["1"])] })];
    assert.deepStrictEqual(guestStatus(fleet, "999", NOW), { found: false });
    assert.deepStrictEqual(guestStatus(fleet, "  ", NOW), { found: false });
    assert.deepStrictEqual(guestStatus(null, "1", NOW), { found: false });
  });

  test("wartet: Gruppen davor und geschätzte Zeit wie auf dem Board", () => {
    const fleet = [AC({ status: "luft", active: grp("ga", ["1"], { takeoffTs: NOW - 10 * MIN }), cycleStartTs: NOW - 20 * MIN,
      backlog: [grp("g1", ["3"]), grp("g2", ["4", "5"])] })];
    const r = guestStatus(fleet, "#4", NOW);
    assert.equal(r.state, "wartet");
    assert.equal(r.ahead, 2);
    assert.equal(r.etaTs, NOW + 20 * MIN + 40 * MIN);
    assert.equal(r.paused, false);
    assert.equal(r.guests, 2);
    assert.equal(r.reg, "D-EULL");
  });

  test("wartet bei außer Betrieb: keine Zeit, Hinweis", () => {
    const r = guestStatus([AC({ status: "aus", backlog: [grp("g1", ["7"])] })], "7", NOW);
    assert.equal(r.state, "wartet");
    assert.equal(r.etaTs, null);
    assert.equal(r.paused, true);
  });

  test("briefing und in der Luft (erwartete Landung = Start + Flugdauer)", () => {
    const b = guestStatus([AC({ status: "briefing", active: grp("ga", ["1"], { briefingTs: NOW - 5 * MIN }), cycleStartTs: NOW - 5 * MIN })], "1", NOW);
    assert.equal(b.state, "briefing");
    assert.equal(b.briefingTs, NOW - 5 * MIN);
    const l = guestStatus([AC({ status: "luft", active: grp("ga", ["2"], { takeoffTs: NOW - 10 * MIN, durationMin: 25 }) })], "2", NOW);
    assert.equal(l.state, "luft");
    assert.equal(l.takeoffTs, NOW - 10 * MIN);
    assert.equal(l.expectedLandTs, NOW - 10 * MIN + 25 * MIN);
  });

  test("gelandet aus dem Flugprotokoll (Tickets kommagetrennt)", () => {
    const fleet = [AC({ flightLog: [{ ticket: "8, 9", label: "Familie Geheim", guests: 2, landTs: NOW - 30 * MIN }] })];
    const r = guestStatus(fleet, "9", NOW);
    assert.equal(r.state, "gelandet");
    assert.equal(r.landTs, NOW - 30 * MIN);
    assert.equal(r.guests, 2);
  });

  test("Rückfall: alte Gruppe ohne passengers, nur ticket", () => {
    const old = { id: "g", guests: 2, ticket: "11, 12" };
    assert.equal(guestStatus([AC({ backlog: [old] })], "12", NOW).state, "wartet");
  });

  test("Datenschutz: keine Namen, Gewichte, Sitze, Labels oder Kommentare in der Antwort", () => {
    const fleet = [AC({ status: "luft", active: grp("ga", ["1"], { takeoffTs: NOW - MIN }), cycleStartTs: NOW - MIN,
      backlog: [grp("g1", ["2"])], flightLog: [{ ticket: "3", label: "Familie Geheim", guests: 1, landTs: NOW - MIN }] })];
    for (const t of ["1", "2", "3"]) {
      const json = JSON.stringify(guestStatus(fleet, t, NOW));
      for (const verboten of ["Erika", "Mustermann", "Geheim", "Rollstuhl", "weight", "passengers", "seating", "label", "comment", "totalKg"]) {
        assert.ok(!json.includes(verboten), `${t}: ${verboten} in ${json}`);
      }
    }
  });
});
