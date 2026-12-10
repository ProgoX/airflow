import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  cleanAircraftData, parseNum, newAircraft, exportAircraft, aircraftFileName, parseAircraftFile, importTarget, importPatch,
  createPilotRequest, pilotSave, pilotReopen, pilotFormView, pilotRequestExpired, approveToAircraft, draftFromRequest, wbCheck,
  PILOT_LINK_MS, SEATS_MAX,
} from "../src/aircraftData.js";
import { applyAction, wbComplete, seedFleet, pickEditableAircraft } from "../src/boardLogic.js";

const DR300 = {
  reg: "d-eabc", type: "Robin DR 300", pilotName: "Erika Muster", pilotPhone: "0170 1234567", weighDate: "2026-03-12",
  wb: { unit: "m", mtow: "1000", emptyW: "600,6", emptyArm: "0,391", pilotW: 80, pilotArm: 0.41, fuelW: 45, fuelArm: "1,12",
    seats: [{ name: "Vorne re", arm: "0,41" }, { name: "Hinten li", arm: 1.19 }, { name: "Hinten re", arm: 1.19 }], cgFwd: 0.376, cgAft: 0.564 },
};
const T0 = 1_800_000_000_000;
const req0 = () => createPilotRequest({ id: "r1", token: "a".repeat(48), note: "Bitte DR 300", by: "admin", now: T0 });

describe("Flieger-Daten prüfen", () => {
  it("Zahlen mit Komma, Kennzeichen groß, Felder bereinigt", () => {
    assert.equal(parseNum("0,391"), 0.391);
    assert.equal(parseNum(""), null);
    assert.equal(parseNum("abc"), null);
    const { value, errors } = cleanAircraftData(DR300);
    assert.deepEqual(errors, []);
    assert.equal(value.reg, "D-EABC");
    assert.equal(value.wb.emptyW, 600.6);
    assert.equal(value.wb.seats[0].arm, 0.41);
    assert.equal(value.weighDate, "2026-03-12");
  });
  it("streng: fehlende und widersprüchliche Werte werden benannt", () => {
    const { errors } = cleanAircraftData({ ...DR300, reg: "", wb: { ...DR300.wb, emptyW: 1200, cgFwd: 0.6, seats: [{ name: "", arm: "" }] } });
    assert.ok(errors.includes("Kennzeichen fehlt."));
    assert.ok(errors.includes("Die Leermasse muss kleiner als die MTOW sein."));
    assert.ok(errors.includes("Die vordere Schwerpunktgrenze muss kleiner als die hintere sein."));
    assert.ok(errors.some((e) => e.startsWith("Sitz 1: Bezeichnung")));
    assert.ok(errors.some((e) => e.startsWith("Sitz 1: Hebelarm")));
  });
  it("Entwurf: leer ist erlaubt, Typen werden trotzdem bereinigt", () => {
    const { value, errors } = cleanAircraftData({ reg: { x: 1 }, wb: { unit: "km", mtow: "x", seats: "kaputt" } }, { strict: false });
    assert.deepEqual(errors, []);
    assert.equal(value.reg, "");
    assert.equal(value.wb.unit, "m");
    assert.equal(value.wb.mtow, null);
    assert.deepEqual(value.wb.seats, []);
  });
  it("Grenzen: zu viele Sitze und lange Texte werden gekappt, Steuerzeichen entfernt", () => {
    const seats = Array.from({ length: 30 }, (_, i) => ({ name: "S" + i, arm: 1 }));
    const { value } = cleanAircraftData({ ...DR300, type: "x".repeat(500) + "\u0007", wb: { ...DR300.wb, seats } });
    assert.equal(value.wb.seats.length, SEATS_MAX);
    assert.equal(value.type.length, 60);
    assert.ok(!/[\u0000-\u001f]/.test(value.type));
  });
});

describe("Pilot-Link: zwischenspeichern und final absenden", () => {
  it("neuer Link wartet, gilt 30 Tage, Sicht des Piloten ohne Token", () => {
    const r = req0();
    assert.equal(r.status, "waiting");
    assert.equal(r.expiresTs, T0 + PILOT_LINK_MS);
    const v = pilotFormView(r, T0);
    assert.equal(v.note, "Bitte DR 300");
    assert.equal("token" in v, false);
    assert.equal("by" in v, false);
  });
  it("Zwischenspeichern geht auch unvollständig und bleibt bearbeitbar", () => {
    const out = pilotSave(req0(), { reg: "D-EABC" }, false, T0 + 1000);
    assert.equal(out.ok, true);
    assert.equal(out.req.status, "draft");
    assert.equal(out.req.data.reg, "D-EABC");
    assert.equal(out.req.savedTs, T0 + 1000);
    assert.equal(pilotFormView(out.req, T0).locked, false);
  });
  it("final absenden verlangt vollständige Daten", () => {
    const out = pilotSave(req0(), { reg: "D-EABC" }, true, T0);
    assert.equal(out.ok, false);
    assert.equal(out.status, 400);
    assert.ok(out.errors.length > 3);
  });
  it("nach dem Absenden gesperrt, bis der Admin zurückgibt", () => {
    const sent = pilotSave(req0(), DR300, true, T0 + 5000);
    assert.equal(sent.ok, true);
    assert.equal(sent.req.status, "submitted");
    assert.equal(sent.req.submittedTs, T0 + 5000);
    assert.equal(pilotFormView(sent.req, T0).locked, true);
    const again = pilotSave(sent.req, DR300, false, T0 + 6000);
    assert.equal(again.ok, false);
    assert.equal(again.status, 409);
    const back = pilotReopen(sent.req, T0 + 7000);
    assert.equal(back.status, "draft");
    assert.equal(back.submittedTs, null);
    assert.equal(back.expiresTs, T0 + 7000 + PILOT_LINK_MS);
    assert.equal(pilotSave(back, DR300, false, T0 + 8000).ok, true);
  });
  it("abgelaufener Link nimmt nichts mehr an, abgesendete Daten verfallen nicht", () => {
    const late = T0 + PILOT_LINK_MS + 1;
    assert.equal(pilotRequestExpired(req0(), late), true);
    assert.equal(pilotSave(req0(), DR300, false, late).status, 410);
    const sent = pilotSave(req0(), DR300, true, T0).req;
    assert.equal(pilotRequestExpired(sent, late), false);
  });
  it("unbekannter Link -> 404", () => {
    assert.equal(pilotSave(null, DR300, true, T0).status, 404);
  });
});

describe("Freigabe durch den Admin", () => {
  const submitted = () => pilotSave(req0(), DR300, true, T0).req;
  it("Prüfansicht -> Editor -> Freigabe ergibt einen vollständigen, freien Flieger", () => {
    const draft = draftFromRequest(submitted());
    const ac = pickEditableAircraft({ ...draft, cycleMin: 30, flightMin: 15, color: "blau" });
    const out = approveToAircraft(seedFleet(), ac, "neu1");
    assert.equal(out.ok, true, JSON.stringify(out.errors));
    assert.equal(out.ac.id, "neu1");
    assert.equal(out.ac.reg, "D-EABC");
    assert.equal(out.ac.status, "frei");
    assert.equal(out.ac.cycleMin, 30);
    assert.equal(out.ac.flightMin, 15);
    assert.equal(out.ac.color, "blau");
    assert.equal(out.ac.pilotName, "Erika Muster");
    assert.ok(wbComplete(out.ac.wb));
    assert.deepEqual(out.ac.backlog, []);
  });
  it("vorhandenes Kennzeichen und ungültige Zeiten werden abgelehnt", () => {
    const fleet = seedFleet();
    const ac = pickEditableAircraft({ ...draftFromRequest(submitted()), reg: fleet[1].reg, cycleMin: 20, flightMin: 25 });
    const out = approveToAircraft(fleet, ac, "x");
    assert.equal(out.ok, false);
    assert.ok(out.errors.some((e) => e.includes("gibt es schon")));
    assert.ok(out.errors.some((e) => e.includes("Flugdauer")));
  });
});

describe("Einzelner Flieger: Export und Import", () => {
  const fleet = seedFleet();
  const src = { ...fleet[1], color: "rot", pilotName: "Max", cycleMin: 30, flightMin: 15 };
  it("Export enthält Stammdaten und W&B, aber keine Buchungen", () => {
    const e = exportAircraft({ ...src, backlog: [{ id: "g" }], flightLog: [1] });
    assert.equal(e.airflowAircraft, 1);
    assert.equal(e.reg, "D-EICC");
    assert.equal(e.color, "rot");
    assert.equal("backlog" in e, false);
    assert.equal("flightLog" in e, false);
    assert.equal(aircraftFileName(src), "flieger-D-EICC.json");
  });
  it("Rundreise: exportieren, importieren -> gleiche Werte", () => {
    const p = parseAircraftFile(JSON.parse(JSON.stringify(exportAircraft(src))));
    assert.deepEqual(p.errors, []);
    assert.deepEqual(p.extra, { cycleMin: 30, flightMin: 15, color: "rot" });
    const ac = newAircraft(p.data, p.extra, "n1");
    assert.deepEqual(ac.wb.seats.map((s) => [s.name, s.arm]), src.wb.seats.map((s) => [s.name, s.arm]));
    assert.equal(ac.wb.cgAft, src.wb.cgAft);
  });
  it("Import: gleiches Kennzeichen aktualisiert, Buchungen bleiben", () => {
    const busy = fleet.map((a, i) => (i === 1 ? { ...a, backlog: [{ id: "g1" }], flights: 3 } : a));
    const p = parseAircraftFile({ ...exportAircraft(src), reg: "d-eicc", type: "Robin DR 300/120", pilotName: "Neu" });
    const t = importTarget(busy, p.data.reg);
    assert.deepEqual(t, { mode: "update", acId: busy[1].id });
    const next = applyAction(busy, { type: "saveAircraft", ac: importPatch(t.acId, p.data, p.extra) });
    assert.equal(next[1].type, "Robin DR 300/120");
    assert.equal(next[1].pilotName, "Neu");
    assert.equal(next[1].flights, 3);
    assert.deepEqual(next[1].backlog, [{ id: "g1" }]);
    assert.equal(next.length, busy.length);
  });
  it("Import: neues Kennzeichen wird angehängt", () => {
    const p = parseAircraftFile({ ...exportAircraft(src), reg: "D-ENEW" });
    assert.equal(importTarget(fleet, "D-ENEW").mode, "new");
    const next = applyAction(fleet, { type: "createAircraft", ac: newAircraft(p.data, p.extra) });
    assert.equal(next.length, fleet.length + 1);
    assert.equal(next.at(-1).reg, "D-ENEW");
  });
  it("Import nimmt auch einen Eintrag aus dem Flotten-Export, aber keine ganze Flotte", () => {
    assert.deepEqual(parseAircraftFile([fleet[0]]).errors, []);
    assert.match(parseAircraftFile(fleet).errors[0], /mehrere Flieger/);
    assert.match(parseAircraftFile({ foo: 1 }).errors[0], /Kein Flieger/);
    assert.ok(parseAircraftFile({ ...exportAircraft(src), wb: { ...src.wb, mtow: 0 } }).errors.length > 0);
  });
});

describe("W&B-Rechnung für Pilotenseite und Prüfung", () => {
  it("rechnet wie von Hand (DR 300)", () => {
    const c = wbCheck(DR300.wb, 80);
    assert.equal(Math.round(c.emptyLoad.w * 10) / 10, 725.6);
    assert.equal(c.emptyLoad.cg.toFixed(4), "0.4383");
    assert.equal(c.emptyLoad.ok, true);
    assert.equal(c.full.w.toFixed(1), "965.6");
    assert.equal(c.full.cg.toFixed(4), "0.5605");
    assert.equal(c.full.ok, true);
    assert.equal(c.full.overweight, false);
  });
  it("ohne Grundwerte keine Rechnung", () => {
    assert.equal(wbCheck({ emptyW: 600 }, 80), null);
  });
});
