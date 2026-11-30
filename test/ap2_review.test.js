/* ================================================================== *
 *  test/ap2_review.test.js  ·  Unabhängige Gegenprüfung zu AP2
 *  Geschrieben vom Tester, nicht vom Entwickler. Prüft die
 *  Akzeptanzkriterien noch einmal aus eigener Konstruktion und deckt
 *  die Randfälle ab, die der Entwicklerbericht offen lässt.
 * ================================================================== */

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { applyAction, pickEditableAircraft, AIRCRAFT_EDITABLE_KEYS, flightMinOf } from "../src/boardLogic.js";

/* ---- eigene, vom Entwickler unabhängige Fixtures ---- */
const G = (id, over = {}) => ({
  id, label: `G-${id}`, ticket: `T${id}`, guests: 2,
  passengers: [{ id: `${id}p1`, weight: 80, child: false }, { id: `${id}p2`, weight: 30, child: true }],
  weights: [80, 30], durationMin: 20, createdTs: 1000, ...over,
});
const AC = (id, over = {}) => ({
  id, reg: `D-${id}`, type: "TMG", status: "frei", active: null, backlog: [],
  cycleMin: 40, cycleStartTs: null, blocks: [], flights: 0, guestsFlown: 0,
  childrenFlown: 0, flightLog: [], example: false,
  wb: { mtow: 770, emptyW: 560, emptyArm: 0.3, pilotW: 85, pilotArm: 0.2, fuelW: 30, fuelArm: 0.1, cgFwd: 0.05, cgAft: 0.4, unit: "m", seats: [{ id: "S1", name: "re", arm: 0.2 }] },
  ...over,
});
const by = (f, id) => f.find((a) => a.id === id);
/* wendet an und prüft dabei auf Mutation der Eingangsflotte */
function apply(fleet, a) {
  const vor = structuredClone(fleet);
  const out = applyAction(fleet, a);
  assert.deepStrictEqual(fleet, vor, `applyAction(${a && a.type}) hat mutiert`);
  return out;
}

/* ================================================================== *
 *  K3 – moveGroup aus der Luft ist ein vollständiges No-op
 * ================================================================== */
describe("K3 moveGroup aus der Luft", () => {
  const luftFlotte = () => [
    AC("A", { status: "luft", active: { ...G("g1"), briefingTs: 2000, takeoffTs: 3000 }, cycleStartTs: 2000, flights: 4, guestsFlown: 9, childrenFlown: 2, flightLog: [{ ticket: "alt" }], backlog: [G("g2")] }),
    AC("B", { backlog: [G("g9")] }),
  ];

  for (const toWhere of ["backlog", "active"]) {
    test(`active -> ${toWhere}: Rückgabe ist tief-gleich zur Eingangsflotte`, () => {
      const fleet = luftFlotte();
      const erwartet = structuredClone(fleet);
      const out = apply(fleet, {
        type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "B",
        toWhere, group: { ...G("g1"), takeoffTs: 3000 }, ts: 9999,
      });
      assert.deepStrictEqual(out, erwartet);
      assert.equal(out, fleet, "sollte dieselbe Referenz sein (echtes No-op)");
    });
  }

  test("auch auf sich selbst (from === to) ist es ein No-op", () => {
    const fleet = luftFlotte();
    const erwartet = structuredClone(fleet);
    const out = apply(fleet, {
      type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "A",
      toWhere: "backlog", group: G("g1"), ts: 9999,
    });
    assert.deepStrictEqual(out, erwartet);
  });

  test("kein flightLog-Eintrag, keine Zähler, kein Verlust", () => {
    const fleet = luftFlotte();
    const out = apply(fleet, { type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "B", toWhere: "backlog", group: G("g1"), ts: 9999 });
    const a = by(out, "A");
    assert.equal(a.flights, 4);
    assert.equal(a.flightLog.length, 1);
    assert.equal(a.status, "luft");
    assert.equal(a.active.takeoffTs, 3000);
    assert.deepStrictEqual(by(out, "B").backlog.map((g) => g.id), ["g9"]);
  });
});

/* ================================================================== *
 *  K4 – aus dem Briefing heraus funktioniert es weiter
 * ================================================================== */
describe("K4 moveGroup aus dem Briefing", () => {
  test("Quelle wird frei, Ziel bekommt die Gruppe (toWhere backlog)", () => {
    const fleet = [
      AC("A", { status: "briefing", active: { ...G("g1"), briefingTs: 2000 }, cycleStartTs: 2000 }),
      AC("B"),
    ];
    const g = { ...G("g1"), briefingTs: 2000 };
    const out = apply(fleet, { type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "B", toWhere: "backlog", group: g, ts: 9999 });
    assert.equal(by(out, "A").status, "frei");
    assert.equal(by(out, "A").active, null);
    assert.equal(by(out, "A").cycleStartTs, null);
    assert.deepStrictEqual(by(out, "B").backlog, [g]);
  });

  test("toWhere active: Ziel geht ins Briefing", () => {
    const fleet = [AC("A", { status: "briefing", active: { ...G("g1"), briefingTs: 2000 }, cycleStartTs: 2000 }), AC("B")];
    const out = apply(fleet, { type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "B", toWhere: "active", group: G("g1"), ts: 9999 });
    assert.equal(by(out, "B").status, "briefing");
    assert.equal(by(out, "B").cycleStartTs, 9999);
    assert.equal(by(out, "B").active.briefingTs, 9999);
    assert.equal(by(out, "A").status, "frei");
  });
});

/* ================================================================== *
 *  K5 – Backlog eines fliegenden Fliegers bleibt verschiebbar
 * ================================================================== */
describe("K5 moveGroup aus dem Backlog eines fliegenden Fliegers", () => {
  test("der laufende Flug ist nicht betroffen", () => {
    const fleet = [
      AC("A", { status: "luft", active: { ...G("g1"), briefingTs: 2000, takeoffTs: 3000 }, cycleStartTs: 2000, backlog: [G("g2"), G("g3")] }),
      AC("B"),
    ];
    const g = G("g2");
    const out = apply(fleet, { type: "moveGroup", fromAcId: "A", fromWhere: "backlog", groupId: "g2", toAcId: "B", toWhere: "backlog", group: g, ts: 9999 });
    const a = by(out, "A");
    assert.equal(a.status, "luft");
    assert.equal(a.active.takeoffTs, 3000, "der laufende Flug bleibt unangetastet");
    assert.equal(a.cycleStartTs, 2000);
    assert.deepStrictEqual(a.backlog.map((x) => x.id), ["g3"]);
    assert.deepStrictEqual(by(out, "B").backlog, [g]);
  });
});

/* ================================================================== *
 *  K6 – Flieger ohne backlog-Feld (Altdaten-Schadbild)
 * ================================================================== */
describe("K6 Flieger ohne backlog-Feld", () => {
  const ohneBacklog = (over = {}) => { const a = AC("A", over); delete a.backlog; return a; };

  test("cancelActive back:true legt die Gruppe in einen frischen Backlog", () => {
    const fleet = [ohneBacklog({ status: "briefing", active: { ...G("g1"), briefingTs: 2000 }, cycleStartTs: 2000 })];
    const out = apply(fleet, { type: "cancelActive", acId: "A", back: true });
    assert.deepStrictEqual(by(out, "A").backlog.map((g) => g.id), ["g1"]);
    assert.equal(by(out, "A").status, "frei");
  });

  test("cancelActive back:false liefert backlog []", () => {
    const fleet = [ohneBacklog({ status: "briefing", active: { ...G("g1") } })];
    const out = apply(fleet, { type: "cancelActive", acId: "A", back: false });
    assert.deepStrictEqual(by(out, "A").backlog, []);
  });

  test("cancelActive ohne active und back:true legt keine Geistergruppe an", () => {
    const fleet = [ohneBacklog()];
    const out = apply(fleet, { type: "cancelActive", acId: "A", back: true });
    // Ohne Briefing/Geboarded bleibt der Flieger seit der Statusprüfung unverändert.
    assert.deepStrictEqual(by(out, "A").backlog || [], []);
  });

  test("moveGroup Quelle ohne backlog-Feld: Gruppe gibt es dort nicht, nichts wird verschoben", () => {
    const fleet = [ohneBacklog(), AC("B")];
    const out = apply(fleet, { type: "moveGroup", fromAcId: "A", fromWhere: "backlog", groupId: "gx", toAcId: "B", toWhere: "backlog", group: G("gx"), ts: 1 });
    assert.deepStrictEqual(by(out, "A").backlog || [], []);
    assert.deepStrictEqual(by(out, "B").backlog.map((g) => g.id), []);
  });

  test("moveGroup Ziel ohne backlog-Feld", () => {
    const a = AC("A", { backlog: [G("gx")] });
    const b = ohneBacklog(); b.id = "B";
    const out = apply([a, b], { type: "moveGroup", fromAcId: "A", fromWhere: "backlog", groupId: "gx", toAcId: "B", toWhere: "backlog", group: G("gx"), ts: 1 });
    assert.deepStrictEqual(by(out, "B").backlog.map((g) => g.id), ["gx"]);
  });

  test("addPassenger / removePassenger im Backlog ohne backlog-Feld", () => {
    for (const type of ["addPassenger", "removePassenger"]) {
      const fleet = [ohneBacklog()];
      const out = apply(fleet, { type, acId: "A", where: "backlog", groupId: "gx", group: { guests: 3 } });
      assert.deepStrictEqual(by(out, "A").backlog, [], type);
    }
  });

  test("addPassenger auf active lässt den fehlenden Backlog in Ruhe", () => {
    const fleet = [ohneBacklog({ status: "briefing", active: G("g1") })];
    const out = apply(fleet, { type: "addPassenger", acId: "A", where: "active", group: { guests: 3 } });
    assert.equal(by(out, "A").active.guests, 3);
    assert.equal("backlog" in by(out, "A"), false, "active-Pfad normalisiert den Datensatz nicht (dokumentiert)");
  });

  test("kompletter Aktionsdurchlauf auf einem Flieger ohne backlog wirft nirgends", () => {
    const typen = ["startNow", "addBacklog", "pullToBriefing", "takeoff", "land", "cancelActive",
      "removeBacklog", "toggleAus", "addBlock", "removeBlock", "saveAircraft", "createAircraft",
      "removeAircraft", "endOfDay", "addPassenger", "removePassenger", "moveGroup"];
    for (const t of typen) {
      const fleet = [ohneBacklog({ status: "luft", active: G("g1") })];
      assert.doesNotThrow(() => applyAction(fleet, {
        type: t, acId: "A", groupId: "g1", blockId: "b", where: "backlog",
        group: G("g1"), block: { id: "b" }, ac: { id: "A" },
        fromAcId: "A", toAcId: "A", fromWhere: "backlog", toWhere: "backlog", ts: 1,
      }), `${t} wirft auf einem Flieger ohne backlog-Feld`);
    }
  });
});

/* ================================================================== *
 *  K7 – saveAircraft ohne a.ac und die echte Payload-Funktion
 * ================================================================== */
describe("K7 saveAircraft / pickEditableAircraft", () => {
  test("saveAircraft ohne a.ac ändert nichts und wirft nicht", () => {
    const fleet = [AC("A"), AC("B")];
    for (const ac of [undefined, null, 0, "", "A", 42, [], true]) {
      const out = apply(fleet, ac === undefined ? { type: "saveAircraft" } : { type: "saveAircraft", ac });
      assert.deepStrictEqual(out, fleet, `ac=${JSON.stringify(ac)}`);
    }
  });

  test("saveAircraft mit Payload ohne id trifft keinen Flieger", () => {
    const fleet = [AC("A"), { ...AC("B"), id: undefined }, { ...AC("C"), id: null }];
    const out = apply(fleet, { type: "saveAircraft", ac: { reg: "GEKAPERT" } });
    assert.deepStrictEqual(out, fleet);
  });

  test("pickEditableAircraft ist der echte Produktivcode und liefert genau die Whitelist", () => {
    const out = pickEditableAircraft(AC("A", { status: "luft", active: G("g1"), flights: 7, cycleMin: "25", pilotName: " Max " }));
    assert.deepStrictEqual(Object.keys(out).sort(), ["id", ...AIRCRAFT_EDITABLE_KEYS].sort());
    for (const k of ["status", "active", "backlog", "blocks", "cycleStartTs", "flights", "guestsFlown", "childrenFlown", "flightLog"]) {
      assert.ok(!(k in out), `${k} darf nicht in der Payload sein`);
    }
    assert.equal(out.cycleMin, 25);
    assert.equal(out.pilotName, "Max");
    assert.equal(out.example, false);
  });

  test("pickEditableAircraft normalisiert dieselben Zahlen wie der alte norm()-Code", () => {
    // Nachbau des alten norm()-Codes mit der Client-num()-Definition,
    // um eine stille Abweichung der W&B-Werte auszuschließen.
    const num = (x) => (typeof x === "number" && !isNaN(x) ? x : Number(x) || 0);
    const altNorm = (d) => {
      const editierbar = { ...d, example: false, cycleMin: num(d.cycleMin) || 40, flightMin: num(d.flightMin) || flightMinOf(d), pilotName: (d.pilotName || "").trim(), pilotPhone: (d.pilotPhone || "").trim(), wb: { ...d.wb,
        mtow: num(d.wb.mtow), emptyW: num(d.wb.emptyW), emptyArm: num(d.wb.emptyArm),
        pilotW: num(d.wb.pilotW), pilotArm: num(d.wb.pilotArm), fuelW: num(d.wb.fuelW), fuelArm: num(d.wb.fuelArm),
        cgFwd: num(d.wb.cgFwd), cgAft: num(d.wb.cgAft),
        seats: d.wb.seats.map((s) => ({ ...s, arm: num(s.arm) })) } };
      const out = { id: d.id };
      for (const k of AIRCRAFT_EDITABLE_KEYS) out[k] = editierbar[k];
      return out;
    };
    const werte = ["800", "", " ", "0.30", "0,30", 0, -5, "1e3", "abc", null, undefined, NaN, Infinity, "  12  ", true, "12kg"];
    for (const v of werte) {
      const d = AC("A", { cycleMin: v, pilotName: v, pilotPhone: v, example: true,
        wb: { mtow: v, emptyW: v, emptyArm: v, pilotW: v, pilotArm: v, fuelW: v, fuelArm: v, cgFwd: v, cgAft: v, unit: "m", seats: [{ id: "S1", arm: v }] } });
      let alt, neu, altErr = null, neuErr = null;
      try { alt = altNorm(structuredClone(d)); } catch (e) { altErr = e.message; }
      try { neu = pickEditableAircraft(structuredClone(d)); } catch (e) { neuErr = e.message; }
      assert.equal(altErr, neuErr, `Wurfverhalten weicht ab für ${String(v)}`);
      if (!altErr) assert.deepStrictEqual(neu, alt, `Ergebnis weicht ab für ${String(v)}`);
    }
  });

  test("pickEditableAircraft ohne wb-Objekt wirft nicht (alter Code warf)", () => {
    const d = AC("A"); delete d.wb;
    assert.doesNotThrow(() => pickEditableAircraft(d));
    assert.deepStrictEqual(pickEditableAircraft(d).wb.seats, []);
  });
});

/* ================================================================== *
 *  Statistik-Regression: kompletter Zyklus mit und ohne
 *  Verschiebe-Versuch aus der Luft muss identisch enden
 * ================================================================== */
describe("Statistik-Regression: voller Zyklus", () => {
  const zyklus = (mitVerschiebeVersuch) => {
    let f = [AC("A"), AC("B")];
    f = applyAction(f, { type: "addBacklog", acId: "A", group: G("g1") });
    f = applyAction(f, { type: "pullToBriefing", acId: "A", groupId: "g1", ts: 2000 });
    f = applyAction(f, { type: "board", acId: "A", ts: 2500 });
    f = applyAction(f, { type: "takeoff", acId: "A", ts: 3000 });
    if (mitVerschiebeVersuch) {
      f = applyAction(f, { type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "B", toWhere: "backlog", group: { ...G("g1"), briefingTs: 2000, takeoffTs: 3000 }, ts: 3500 });
      f = applyAction(f, { type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "B", toWhere: "active", group: { ...G("g1"), briefingTs: 2000, takeoffTs: 3000 }, ts: 3600 });
    }
    f = applyAction(f, { type: "land", acId: "A", ts: 4000 });
    return f;
  };

  test("ohne Verschiebe-Versuch: flights +1, genau ein flightLog-Eintrag", () => {
    const f = zyklus(false);
    const a = by(f, "A");
    assert.equal(a.flights, 1);
    assert.equal(a.guestsFlown, 2);
    assert.equal(a.childrenFlown, 1);
    assert.equal(a.flightLog.length, 1);
    assert.equal(a.flightLog[0].takeoffTs, 3000);
    assert.equal(a.flightLog[0].landTs, 4000);
    assert.equal(a.flightLog[0].briefingTs, 2000);
    assert.equal(a.flightLog[0].children, 1);
    assert.equal(a.status, "frei");
    assert.equal(a.active, null);
  });

  test("mit Verschiebe-Versuch aus der Luft: identisches Ergebnis", () => {
    assert.deepStrictEqual(zyklus(true), zyklus(false));
  });
});

/* ================================================================== *
 *  Zusammenspiel der drei Ebenen – Zustände, die nicht "luft"/"briefing"
 * ================================================================== */
describe("Grenzfälle des Luft-Kriteriums", () => {
  test("status 'aus' mit gesetztem active: der Reducer erlaubt den Zug", () => {
    // Nicht über den Reducer erreichbar, aber über importFleet / Altdaten.
    const fleet = [AC("A", { status: "aus", active: { ...G("g1"), takeoffTs: 3000 } }), AC("B")];
    const out = applyAction(fleet, { type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "B", toWhere: "backlog", group: G("g1"), ts: 1 });
    assert.equal(by(out, "A").status, "frei", "dokumentiert: Kriterium ist status, nicht takeoffTs");
    assert.equal(by(out, "A").flights, 0, "der Flug wird auch hier nicht gezählt");
  });

  test("unbekannter status mit takeoffTs: ebenfalls erlaubt", () => {
    const fleet = [AC("A", { status: "unterwegs", active: { ...G("g1"), takeoffTs: 3000 } }), AC("B")];
    const out = applyAction(fleet, { type: "moveGroup", fromAcId: "A", fromWhere: "active", toAcId: "B", toWhere: "backlog", group: G("g1"), ts: 1 });
    assert.equal(by(out, "A").active, null, "dokumentiert");
  });

  test("unbekannte fromAcId: abgelehnt, keine Kopie beim Ziel", () => {
    const fleet = [AC("A", { backlog: [G("g1")] }), AC("B")];
    const out = applyAction(fleet, { type: "moveGroup", fromAcId: "NICHT-DA", fromWhere: "active", toAcId: "B", toWhere: "backlog", group: G("g1"), ts: 1 });
    assert.deepStrictEqual(by(out, "A").backlog.map((g) => g.id), ["g1"]);
    assert.deepStrictEqual(by(out, "B").backlog.map((g) => g.id), []);
  });

  test("fromWhere 'backlog' mit der id der fliegenden Gruppe: abgelehnt, kein doppelter Flug", () => {
    // Stale-Action-Rennen: die Gruppe war beim Absenden im Backlog,
    // beim Eintreffen fliegt sie bereits.
    const fleet = [
      AC("A", { status: "luft", active: { ...G("g1"), briefingTs: 2000, takeoffTs: 3000 }, cycleStartTs: 2000, backlog: [] }),
      AC("B"),
    ];
    const out = applyAction(fleet, { type: "moveGroup", fromAcId: "A", fromWhere: "backlog", groupId: "g1", toAcId: "B", toWhere: "backlog", group: G("g1"), ts: 3500 });
    assert.equal(by(out, "A").active.id, "g1", "fliegt weiter auf A");
    assert.deepStrictEqual(by(out, "B").backlog.map((g) => g.id), [], "die Gruppe steht nicht im Backlog von A");
  });
});

/* ================================================================== *
 *  importFleet – wie kaputt darf eine importierte Flotte sein?
 * ================================================================== */
describe("importFleet", () => {
  test("[null] wird übernommen und bringt jede Folgeaktion zum Werfen", () => {
    const fleet = [AC("A")];
    const out = applyAction(fleet, { type: "importFleet", fleet: [null] });
    assert.deepStrictEqual(out, [null]);
    assert.throws(() => applyAction(out, { type: "takeoff", acId: "A" }), /Cannot read properties of null/);
  });

  test("Flieger mit nicht-Array backlog bringt Folgeaktionen zum Werfen", () => {
    const out = applyAction([AC("A")], { type: "importFleet", fleet: [{ id: "A", backlog: "kaputt" }] });
    assert.throws(() => applyAction(out, { type: "removeBacklog", acId: "A", groupId: "x" }), /filter is not a function/);
  });

  test("null im Backlog eines importierten Fliegers wirft bei removeBacklog", () => {
    const out = applyAction([AC("A")], { type: "importFleet", fleet: [{ id: "A", backlog: [null] }] });
    assert.throws(() => applyAction(out, { type: "removeBacklog", acId: "A", groupId: "x" }), /Cannot read properties of null/);
  });
});
