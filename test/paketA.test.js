import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { duplicateAircraft, DEFAULT_RIGHTS, mayPerformAction, DEFAULT_CONFIG } from "../src/boardLogic.js";
import { guestNames, templateVars } from "../src/smsLogic.js";
import { effectivePrintMode } from "../src/printJobs.js";

describe("Flieger duplizieren", () => {
  const src = {
    id: "A", reg: "D-EABC", type: "C172", pilotName: "Max", pilotPhone: "0171", color: "#f00",
    status: "luft", active: { id: "g" }, backlog: [{ id: "b" }], blocks: [{ id: "x" }],
    cycleMin: 45, flightMin: 25, flights: 7, guestsFlown: 20, childrenFlown: 2, flightLog: [{}],
    wb: { mtow: 1100, seats: [{ id: "s1", name: "Vorne re", arm: 0.9 }], cgFwd: 0.8, cgAft: 1.2 },
  };
  it("übernimmt Typ, W&B und Zeiten, aber nichts Individuelles", () => {
    const c = duplicateAircraft(src, "B");
    assert.equal(c.id, "B"); assert.equal(c.type, "C172"); assert.equal(c.reg, "D-");
    assert.equal(c.cycleMin, 45); assert.equal(c.flightMin, 25);
    assert.equal(c.pilotName, ""); assert.equal(c.color, undefined);
    assert.equal(c.status, "frei"); assert.equal(c.active, null);
    assert.deepEqual(c.backlog, []); assert.deepEqual(c.blocks, []); assert.deepEqual(c.flightLog, []);
    assert.equal(c.flights, 0); assert.equal(c.wb.mtow, 1100);
  });
  it("kopiert die W&B tief und vergibt neue Sitz-ids", () => {
    const c = duplicateAircraft(src, "B");
    assert.notEqual(c.wb, src.wb); assert.notEqual(c.wb.seats[0].id, "s1");
    c.wb.seats[0].arm = 2; assert.equal(src.wb.seats[0].arm, 0.9);
  });
  it("ohne Vorlage kein Flieger", () => assert.equal(duplicateAircraft(null), null));
});

describe("Anrede mit Gästenamen", () => {
  const P = (...n) => n.map((name) => ({ name }));
  it("nimmt die Gästenamen statt dem Namen der Buchung", () => {
    assert.equal(guestNames({ label: "Gutschein Firma X", passengers: P("Anna") }), "Anna");
    assert.equal(guestNames({ label: "X", passengers: P("Anna", "Ben") }), "Anna und Ben");
    assert.equal(guestNames({ label: "X", passengers: P("Anna", "Ben", "Carla") }), "Anna, Ben und Carla");
  });
  it("Platzhalter zählen nicht, dann Name der Buchung", () => {
    assert.equal(guestNames({ label: "Müller", passengers: P("Gast 1", "Gast 2") }), "Müller");
    assert.equal(guestNames({ label: "", passengers: [] }), "");
  });
  it("{name} in SMS/WhatsApp kommt aus den Gästenamen", () => {
    assert.equal(templateVars({ reg: "D-E" }, { label: "Intern", passengers: P("Anna") }, null, 0).name, "Anna");
  });
});

describe("Druckmodus pro Gerät", () => {
  it("eigene Wahl schlägt den Standard, sonst Standard", () => {
    assert.equal(effectivePrintMode({ printMode: "station" }, "local"), "local");
    assert.equal(effectivePrintMode({ printMode: "local" }, "station"), "station");
    assert.equal(effectivePrintMode({ printMode: "station" }, ""), "station");
    assert.equal(effectivePrintMode({}, "unsinn"), "local");
  });
});

describe("Groundcrew meldet keinen Start und keine Landung", () => {
  it("Standardrechte: nur Dispatch und Spotter", () => {
    assert.deepEqual(DEFAULT_RIGHTS.fly, ["dispatch", "spotter"]);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "groundcrew", "takeoff"), false);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "spotter", "land"), true);
  });
});
