/* ================================================================== *
 *  test/boardLogic.test.js  ·  Reducer-Tests für src/boardLogic.js
 *  Läuft mit dem eingebauten Testrunner: npm test
 *  Jeder Fall geht über applyPure() – damit ist zugleich geprüft,
 *  dass applyAction die Eingangsflotte nicht mutiert.
 * ================================================================== */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  applyAction, applyConfig, seedFleet, uid, seat,
  DEFAULT_FLEET, DEFAULT_CONFIG, CONFIG_ACTIONS, isConfigAction, AIRCRAFT_EDITABLE_KEYS,
  pickEditableAircraft, duplicateTickets, mayPerformAction, can, rightsConfig, RIGHT_ROLES, DEFAULT_RIGHTS, ADMIN_ONLY_ACTIONS,
  isBlockedNow, blockedTarget, CAPABILITIES, ACTION_CAP,
} from "../src/boardLogic.js";
import {
  TS, aircraft, applyPure, block, briefingFleet, byId, flyingFleet, flyingMismatchFleet,
  flyingSplitTsFleet, group, logEntry, makeFleet,
} from "./fixtures.js";

/* ------------------------------------------------------------------ *
 *  Grundlagen
 * ------------------------------------------------------------------ */
describe("Grundlagen", () => {
  test("seedFleet() liefert die Standardflotte mit Betriebsfeldern", () => {
    const fleet = seedFleet();
    assert.equal(fleet.length, DEFAULT_FLEET.length);
    for (const ac of fleet) {
      assert.equal(typeof ac.id, "string");
      assert.ok(ac.id.length > 0);
      assert.equal(ac.status, "frei");
      assert.equal(ac.active, null);
      assert.deepStrictEqual(ac.backlog, []);
      assert.deepStrictEqual(ac.blocks, []);
      assert.deepStrictEqual(ac.flightLog, []);
      assert.equal(ac.flights, 0);
      assert.equal(ac.guestsFlown, 0);
      assert.equal(ac.childrenFlown, 0);
      assert.equal(ac.example, false);
    }
    assert.equal(fleet[0].reg, "D-KEWW");
  });

  test("seat() setzt Name und Hebelarm mit eigener id", () => {
    const s = seat("Gast (re)", 0.2);
    assert.equal(s.name, "Gast (re)");
    assert.equal(s.arm, 0.2);
    assert.equal(typeof s.id, "string");
    assert.ok(s.id.length > 0);
  });

  test("uid() liefert nichtleere Strings", () => {
    assert.equal(typeof uid(), "string");
    assert.ok(uid().length > 0);
  });

  test("isConfigAction() erkennt nur die Konfigurationsaktionen", () => {
    assert.deepStrictEqual(CONFIG_ACTIONS, ["setConfig", "setSms", "saveSmsRule", "removeSmsRule", "saveSmsTemplate", "removeSmsTemplate", "setRights"]);
    assert.equal(isConfigAction("setConfig"), true);
    assert.equal(isConfigAction("startNow"), false);
  });

  test("applyAction gibt eine Nicht-Array-Flotte unverändert zurück", () => {
    assert.equal(applyAction(null, { type: "startNow", acId: "AC1" }), null);
    assert.equal(applyAction(undefined, { type: "endOfDay" }), undefined);
  });
});

/* ------------------------------------------------------------------ *
 *  startNow
 * ------------------------------------------------------------------ */
describe("startNow", () => {
  test("setzt die Gruppe direkt ins Briefing", () => {
    const fleet = makeFleet();
    const g = group("G9");
    const out = applyPure(fleet, { type: "startNow", acId: "AC1", group: g, ts: TS.briefing });
    const ac = byId(out, "AC1");
    assert.equal(ac.status, "briefing");
    assert.equal(ac.cycleStartTs, TS.briefing);
    assert.deepStrictEqual(ac.active, { ...g, briefingTs: TS.briefing });
    assert.equal(ac.backlog.length, 2, "Backlog bleibt unberührt");
    assert.deepStrictEqual(byId(out, "AC2"), byId(fleet, "AC2"));
  });

  test("unbekannte acId lässt die Flotte unverändert", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "startNow", acId: "AC-X", group: group("G9"), ts: TS.briefing });
    assert.deepStrictEqual(out, fleet);
  });
});

/* ------------------------------------------------------------------ *
 *  addBacklog / removeBacklog
 * ------------------------------------------------------------------ */
describe("addBacklog", () => {
  test("hängt die Gruppe hinten an den Backlog an", () => {
    const fleet = makeFleet();
    const g = group("G9");
    const out = applyPure(fleet, { type: "addBacklog", acId: "AC1", group: g });
    const ac = byId(out, "AC1");
    assert.deepStrictEqual(ac.backlog.map((x) => x.id), ["G1", "G2", "G9"]);
    assert.deepStrictEqual(ac.backlog[2], g);
    assert.equal(ac.status, "frei");
  });

  test("unbekannte acId lässt die Flotte unverändert", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "addBacklog", acId: "AC-X", group: group("G9") });
    assert.deepStrictEqual(out, fleet);
  });

  test("funktioniert auch ohne vorhandenes backlog-Feld", () => {
    const fleet = [aircraft("AC1", { backlog: undefined })];
    const g = group("G9");
    const out = applyPure(fleet, { type: "addBacklog", acId: "AC1", group: g });
    assert.deepStrictEqual(byId(out, "AC1").backlog, [g]);
  });

  test("ohne Gruppe landet kein undefined im Backlog", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "addBacklog", acId: "AC1" });
    assert.deepStrictEqual(out, fleet);
    // Gegenprobe: eine spätere Backlog-Aktion würde an einem undefined werfen.
    assert.doesNotThrow(() => applyAction(out, { type: "removeBacklog", acId: "AC1", groupId: "G1" }));
  });
});

describe("removeBacklog", () => {
  test("entfernt die Gruppe mit der passenden id", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "removeBacklog", acId: "AC1", groupId: "G1" });
    assert.deepStrictEqual(byId(out, "AC1").backlog.map((x) => x.id), ["G2"]);
  });

  test("unbekannte groupId lässt den Backlog unverändert", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "removeBacklog", acId: "AC1", groupId: "G-X" });
    assert.deepStrictEqual(out, fleet);
  });

  test("funktioniert auch ohne vorhandenes backlog-Feld", () => {
    const fleet = [aircraft("AC1", { backlog: undefined })];
    const out = applyPure(fleet, { type: "removeBacklog", acId: "AC1", groupId: "G1" });
    assert.deepStrictEqual(byId(out, "AC1").backlog, []);
  });
});

/* ------------------------------------------------------------------ *
 *  pullToBriefing
 * ------------------------------------------------------------------ */
describe("pullToBriefing", () => {
  test("ohne groupId wird die erste Gruppe des Backlogs geholt", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "pullToBriefing", acId: "AC1", ts: TS.briefing });
    const ac = byId(out, "AC1");
    assert.equal(ac.status, "briefing");
    assert.equal(ac.cycleStartTs, TS.briefing);
    assert.equal(ac.active.id, "G1");
    assert.equal(ac.active.briefingTs, TS.briefing);
    assert.deepStrictEqual(ac.backlog.map((x) => x.id), ["G2"]);
  });

  test("mit groupId wird genau diese Gruppe geholt", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "pullToBriefing", acId: "AC1", groupId: "G2", ts: TS.briefing });
    const ac = byId(out, "AC1");
    assert.equal(ac.active.id, "G2");
    assert.deepStrictEqual(ac.backlog.map((x) => x.id), ["G1"]);
  });

  test("leerer Backlog ändert nichts", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "pullToBriefing", acId: "AC2", ts: TS.briefing });
    assert.deepStrictEqual(out, fleet);
  });

  test("unbekannte groupId ändert nichts", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "pullToBriefing", acId: "AC1", groupId: "G-X", ts: TS.briefing });
    assert.deepStrictEqual(out, fleet);
  });

  test("fehlendes backlog-Feld ändert nichts", () => {
    const fleet = [aircraft("AC1", { backlog: undefined })];
    const out = applyPure(fleet, { type: "pullToBriefing", acId: "AC1", ts: TS.briefing });
    assert.deepStrictEqual(out, fleet);
  });
});

/* ------------------------------------------------------------------ *
 *  takeoff
 * ------------------------------------------------------------------ */
describe("takeoff", () => {
  test("aus dem Briefing (noch nicht geboarded) wird nicht gestartet", () => {
    const fleet = briefingFleet();
    assert.deepStrictEqual(applyPure(fleet, { type: "takeoff", acId: "AC1", ts: TS.takeoff }), fleet);
  });

  test("setzt Status luft und den Startzeitpunkt", () => {
    const fleet = briefingFleet().map((ac) => (ac.id === "AC1" ? { ...ac, status: "boarded" } : ac));
    const out = applyPure(fleet, { type: "takeoff", acId: "AC1", ts: TS.takeoff });
    const ac = byId(out, "AC1");
    assert.equal(ac.status, "luft");
    assert.equal(ac.active.takeoffTs, TS.takeoff);
    assert.equal(ac.active.briefingTs, TS.briefing);
    assert.equal(ac.cycleStartTs, TS.briefing, "Zykluszeit läuft ab Briefing weiter");
  });

  test("ohne aktive Gruppe passiert nichts", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "takeoff", acId: "AC1", ts: TS.takeoff });
    assert.deepStrictEqual(out, fleet);
  });
});

/* ------------------------------------------------------------------ *
 *  land
 * ------------------------------------------------------------------ */
describe("land", () => {
  test("schreibt den Protokolleintrag und zählt Flüge, Gäste und Kinder hoch", () => {
    const fleet = flyingFleet();
    const out = applyPure(fleet, { type: "land", acId: "AC1", ts: TS.land });
    const ac = byId(out, "AC1");
    assert.equal(ac.status, "frei");
    assert.equal(ac.active, null);
    assert.equal(ac.cycleStartTs, null);
    assert.equal(ac.flights, 3, "2 + 1");
    assert.equal(ac.guestsFlown, 7, "5 + 2 Gäste");
    assert.equal(ac.childrenFlown, 2, "1 + 1 Kind");
    assert.equal(ac.flightLog.length, 2);
    assert.deepStrictEqual(ac.flightLog[0], logEntry(), "Altbestand bleibt vorn stehen");
    const g = group("G3");
    assert.deepStrictEqual(ac.flightLog[1], {
      ticket: g.ticket,
      label: g.label,
      guests: 2,
      children: 1,
      createdTs: TS.created,
      briefingTs: TS.briefing,
      boardedTs: null,
      takeoffTs: TS.takeoff,
      landTs: TS.land,
      durationMin: 20,
      pax: (g.passengers || []).map((p) => ({ name: p.name || "", ticket: p.ticket || "" })),
    });
  });

  test("zählt Gäste aus group.guests, Kinder aus den Passagieren", () => {
    // guests (3) weicht bewusst von passengers.length (2) ab.
    const fleet = flyingMismatchFleet();
    assert.equal(fleet[0].active.guests, 3);
    assert.equal(fleet[0].active.passengers.length, 2);
    const out = applyPure(fleet, { type: "land", acId: "AC1", ts: TS.land });
    const ac = byId(out, "AC1");
    assert.equal(ac.guestsFlown, 8, "5 + 3 Gäste – nicht 5 + 2 Passagiere");
    assert.equal(ac.childrenFlown, 2, "1 + 1 Kind aus den Passagieren");
    assert.equal(ac.flightLog[1].guests, 3);
    assert.equal(ac.flightLog[1].children, 1);
  });

  test("briefingTs der Gruppe hat Vorrang vor cycleStartTs", () => {
    // Zyklus lief vor dem Briefing an – beide Zeitstempel sind verschieden.
    const fleet = flyingSplitTsFleet();
    assert.notEqual(fleet[0].active.briefingTs, fleet[0].cycleStartTs);
    const out = applyPure(fleet, { type: "land", acId: "AC1", ts: TS.land });
    assert.equal(byId(out, "AC1").flightLog[1].briefingTs, TS.briefing);
  });

  test("ohne briefingTs greift cycleStartTs als Ersatz", () => {
    const fleet = makeFleet({
      status: "luft",
      active: { ...group("G3"), takeoffTs: TS.takeoff },
      cycleStartTs: TS.cycleStart,
    });
    const out = applyPure(fleet, { type: "land", acId: "AC1", ts: TS.land });
    assert.equal(byId(out, "AC1").flightLog[1].briefingTs, TS.cycleStart);
  });

  test("ohne briefingTs und ohne cycleStartTs bleibt der Eintrag null", () => {
    const fleet = makeFleet({
      status: "luft",
      active: { ...group("G3"), takeoffTs: TS.takeoff },
      cycleStartTs: null,
    });
    const out = applyPure(fleet, { type: "land", acId: "AC1", ts: TS.land });
    assert.equal(byId(out, "AC1").flightLog[1].briefingTs, null);
  });

  test("außer Betrieb: land ändert nichts (nur toggleAus holt den Flieger zurück)", () => {
    const fleet = makeFleet({ status: "aus" });
    assert.deepStrictEqual(applyPure(fleet, { type: "land", acId: "AC1", ts: TS.land }), fleet);
  });

  test("ohne aktive Gruppe wird nichts protokolliert und nichts gezählt", () => {
    const fleet = makeFleet({ status: "luft" });
    const out = applyPure(fleet, { type: "land", acId: "AC1", ts: TS.land });
    const ac = byId(out, "AC1");
    assert.equal(ac.status, "frei");
    assert.equal(ac.flights, 2);
    assert.equal(ac.guestsFlown, 5);
    assert.equal(ac.childrenFlown, 1);
    assert.equal(ac.flightLog.length, 1);
  });
});

/* ------------------------------------------------------------------ *
 *  cancelActive
 * ------------------------------------------------------------------ */
describe("cancelActive", () => {
  test("in der Luft: cancelActive ändert nichts (Flug endet nur mit land)", () => {
    const fleet = flyingFleet();
    assert.deepStrictEqual(applyPure(fleet, { type: "cancelActive", acId: "AC1", back: true }), fleet);
  });

  test("back:true legt die Gruppe vorn in den Backlog zurück und löscht den Start", () => {
    const fleet = flyingFleet().map((ac) => (ac.id === "AC1" ? { ...ac, status: "boarded" } : ac));
    const out = applyPure(fleet, { type: "cancelActive", acId: "AC1", back: true });
    const ac = byId(out, "AC1");
    assert.equal(ac.active, null);
    assert.equal(ac.status, "frei");
    assert.equal(ac.cycleStartTs, null);
    assert.deepStrictEqual(ac.backlog.map((x) => x.id), ["G3", "G1", "G2"]);
    assert.equal(ac.backlog[0].takeoffTs, undefined);
    assert.equal(ac.backlog[0].briefingTs, TS.briefing, "briefingTs bleibt an der Gruppe hängen");
    assert.equal(ac.flights, 2, "kein Flug gezählt");
    assert.equal(ac.flightLog.length, 1, "kein Protokolleintrag");
  });

  test("back:false verwirft die Gruppe", () => {
    const fleet = briefingFleet();
    const out = applyPure(fleet, { type: "cancelActive", acId: "AC1", back: false });
    const ac = byId(out, "AC1");
    assert.equal(ac.active, null);
    assert.equal(ac.status, "frei");
    assert.deepStrictEqual(ac.backlog.map((x) => x.id), ["G1", "G2"]);
  });

  test("ohne aktive Gruppe bleibt der Backlog auch bei back:true unverändert", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "cancelActive", acId: "AC1", back: true });
    assert.deepStrictEqual(out, fleet);
  });

  test("back:true funktioniert auch ohne vorhandenes backlog-Feld", () => {
    const fleet = [aircraft("AC1", {
      backlog: undefined, status: "boarded",
      active: { ...group("G3"), briefingTs: TS.briefing, takeoffTs: TS.takeoff },
      cycleStartTs: TS.briefing,
    })];
    const out = applyPure(fleet, { type: "cancelActive", acId: "AC1", back: true });
    const ac = byId(out, "AC1");
    assert.deepStrictEqual(ac.backlog.map((x) => x.id), ["G3"]);
    assert.equal(ac.backlog[0].takeoffTs, undefined);
    assert.equal(ac.active, null);
    assert.equal(ac.status, "frei");
  });

  test("back:false ohne vorhandenes backlog-Feld liefert einen leeren Backlog", () => {
    const fleet = [aircraft("AC1", {
      backlog: undefined, status: "briefing",
      active: { ...group("G3"), briefingTs: TS.briefing }, cycleStartTs: TS.briefing,
    })];
    const out = applyPure(fleet, { type: "cancelActive", acId: "AC1", back: false });
    assert.deepStrictEqual(byId(out, "AC1").backlog, []);
    assert.equal(byId(out, "AC1").active, null);
  });
});

/* ------------------------------------------------------------------ *
 *  toggleAus
 * ------------------------------------------------------------------ */
describe("toggleAus", () => {
  test("frei wird aus", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "toggleAus", acId: "AC1" });
    assert.equal(byId(out, "AC1").status, "aus");
  });

  test("aus wird wieder frei", () => {
    const fleet = makeFleet({ status: "aus" });
    const out = applyPure(fleet, { type: "toggleAus", acId: "AC1" });
    assert.equal(byId(out, "AC1").status, "frei");
  });

  test("mit aktiver Gruppe passiert nichts", () => {
    const fleet = briefingFleet();
    const out = applyPure(fleet, { type: "toggleAus", acId: "AC1" });
    assert.deepStrictEqual(out, fleet);
  });
});

/* ------------------------------------------------------------------ *
 *  addBlock / removeBlock
 * ------------------------------------------------------------------ */
describe("addBlock", () => {
  test("hängt die Sperre an", () => {
    const fleet = makeFleet();
    const b = block("B2", { start: "14:00", end: "14:20", reason: "Tanken" });
    const out = applyPure(fleet, { type: "addBlock", acId: "AC1", block: b });
    assert.deepStrictEqual(byId(out, "AC1").blocks.map((x) => x.id), ["B1", "B2"]);
    assert.deepStrictEqual(byId(out, "AC1").blocks[1], b);
  });

  test("funktioniert auch ohne vorhandenes blocks-Feld", () => {
    const fleet = [aircraft("AC1", { blocks: undefined })];
    const out = applyPure(fleet, { type: "addBlock", acId: "AC1", block: block("B2") });
    assert.deepStrictEqual(byId(out, "AC1").blocks.map((x) => x.id), ["B2"]);
  });

  test("ohne Sperre landet kein undefined in den Sperren", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "addBlock", acId: "AC1" });
    assert.deepStrictEqual(out, fleet);
    assert.doesNotThrow(() => applyAction(out, { type: "removeBlock", acId: "AC1", blockId: "B1" }));
  });
});

describe("removeBlock", () => {
  test("entfernt die Sperre mit der passenden id", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "removeBlock", acId: "AC1", blockId: "B1" });
    assert.deepStrictEqual(byId(out, "AC1").blocks, []);
  });

  test("unbekannte blockId lässt die Sperren unverändert", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "removeBlock", acId: "AC1", blockId: "B-X" });
    assert.deepStrictEqual(out, fleet);
  });
});

/* ------------------------------------------------------------------ *
 *  Flottenverwaltung
 * ------------------------------------------------------------------ */
describe("saveAircraft", () => {
  test("merged nur die editierbaren Felder in den Bestand", () => {
    const fleet = briefingFleet();
    const payload = { id: "AC1", reg: "D-KEWW", type: "Neuer Typ", cycleMin: 30, wb: fleet[0].wb };
    const out = applyPure(fleet, { type: "saveAircraft", ac: payload });
    const ac = byId(out, "AC1");
    assert.equal(ac.type, "Neuer Typ");
    assert.equal(ac.cycleMin, 30);
    assert.equal(ac.flights, 2, "Zähler bleiben stehen");
    assert.deepStrictEqual(ac.backlog.map((x) => x.id), ["G1", "G2"], "Backlog bleibt stehen");
    assert.deepStrictEqual(ac.active, fleet[0].active, "aktive Gruppe bleibt stehen");
    assert.equal(ac.status, "briefing");
    assert.equal(ac.cycleStartTs, TS.briefing);
    assert.deepStrictEqual(ac.blocks, fleet[0].blocks);
    assert.deepStrictEqual(ac.flightLog, fleet[0].flightLog);
    assert.deepStrictEqual(byId(out, "AC2"), byId(fleet, "AC2"));
  });

  test("Review-Szenario: ein veraltetes Vollobjekt verliert keinen Betriebszustand", () => {
    // Editor um 14:00 geöffnet, zwischenzeitlich lief der Betrieb weiter;
    // um 14:41 wird nur der Typ-Text korrigiert und gespeichert.
    const fleet = makeFleet({
      status: "frei",
      backlog: [group("Mueller"), group("Schmidt")],
      flights: 6, guestsFlown: 13, childrenFlown: 2,
      flightLog: [logEntry(), logEntry({ ticket: "T-ALT2" })],
    });
    const veraltet = { ...structuredClone(fleet[0]), type: "Motorsegler (TMG) – korrigiert",
      backlog: [group("Mueller")], flights: 5, guestsFlown: 11, childrenFlown: 1,
      flightLog: [logEntry()] };
    const out = applyPure(fleet, { type: "saveAircraft", ac: veraltet });
    const ac = byId(out, "AC1");
    assert.equal(ac.type, "Motorsegler (TMG) – korrigiert", "der Typ-Text wird übernommen");
    assert.equal(ac.flights, 6);
    assert.equal(ac.guestsFlown, 13);
    assert.equal(ac.childrenFlown, 2);
    assert.equal(ac.flightLog.length, 2);
    assert.deepStrictEqual(ac.backlog, fleet[0].backlog, "Backlog unverändert");
    assert.equal(ac.status, "frei");
  });

  test("Status, aktive Gruppe und Zyklusstart bleiben trotz gegenteiliger Payload stehen", () => {
    const fleet = flyingFleet();
    const payload = { id: "AC1", reg: "D-KEWW", type: "Neuer Typ", cycleMin: 40,
      status: "frei", active: null, cycleStartTs: null, wb: fleet[0].wb };
    const out = applyPure(fleet, { type: "saveAircraft", ac: payload });
    const ac = byId(out, "AC1");
    assert.equal(ac.status, "luft");
    assert.deepStrictEqual(ac.active, fleet[0].active);
    assert.equal(ac.cycleStartTs, TS.briefing);
    assert.equal(ac.type, "Neuer Typ");
  });

  test("Payload ohne wb lässt die bestehenden W&B-Werte intakt", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "saveAircraft", ac: { id: "AC1", type: "Neuer Typ" } });
    const ac = byId(out, "AC1");
    assert.deepStrictEqual(ac.wb, fleet[0].wb);
    assert.equal(ac.reg, "D-KEWW", "fehlende Schlüssel setzen nichts auf undefined");
    assert.equal(ac.cycleMin, 40);
    assert.equal(ac.type, "Neuer Typ");
  });

  test("unbekannte id ändert nichts", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "saveAircraft", ac: aircraft("AC-X") });
    assert.deepStrictEqual(out, fleet);
  });

  test("ohne Nutzlast wirft nicht und ändert nichts", () => {
    const fleet = makeFleet();
    for (const ac of [undefined, null, "AC1", 42]) {
      const out = applyPure(fleet, ac === undefined ? { type: "saveAircraft" } : { type: "saveAircraft", ac });
      assert.deepStrictEqual(out, fleet, `Payload ${JSON.stringify(ac) ?? "undefined"} darf nichts ändern`);
    }
  });

  test("Payload ohne id trifft auch keinen Flieger ohne id", () => {
    const fleet = [aircraft("AC1"), { ...aircraft("AC2"), id: undefined }];
    const out = applyPure(fleet, { type: "saveAircraft", ac: { type: "Untergeschoben" } });
    assert.deepStrictEqual(out, fleet);
  });
});

/* ------------------------------------------------------------------ *
 *  Whitelist der editierbaren Felder (Payload-Form aus WBEditor.norm)
 * ------------------------------------------------------------------ */
describe("AIRCRAFT_EDITABLE_KEYS", () => {
  const betriebszustand = ["status", "active", "backlog", "blocks", "cycleStartTs", "flights", "guestsFlown", "childrenFlown", "flightLog"];

  test("enthält genau die editierbaren Felder", () => {
    assert.deepStrictEqual([...AIRCRAFT_EDITABLE_KEYS].sort(),
      ["color", "cycleMin", "example", "flightMin", "pilotName", "pilotPhone", "reg", "type", "wb"]);
  });

  test("enthält keinen Schlüssel des Betriebszustands", () => {
    for (const k of betriebszustand) {
      assert.ok(!AIRCRAFT_EDITABLE_KEYS.includes(k), `${k} darf nicht editierbar sein`);
    }
  });

  test("die Payload aus pickEditableAircraft() trägt keinen Betriebszustand", () => {
    // Führt die echte Payload-Funktion aus, die WBEditor.norm() aufruft.
    const voll = flyingFleet()[0];
    const payload = pickEditableAircraft(voll);
    for (const k of betriebszustand) {
      assert.ok(!(k in payload), `norm() darf ${k} nicht mitschicken`);
    }
    assert.deepStrictEqual(Object.keys(payload).sort(), ["color", "cycleMin", "example", "flightMin", "id", "pilotName", "pilotPhone", "reg", "type", "wb"].sort());
  });
});

/* ------------------------------------------------------------------ *
 *  pickEditableAircraft – die Payload-Erzeugung aus WBEditor.norm()
 * ------------------------------------------------------------------ */
describe("pickEditableAircraft", () => {
  test("übernimmt id und die editierbaren Felder", () => {
    const out = pickEditableAircraft(aircraft("AC1", { reg: "D-KEWW", type: "TMG", pilotName: "Max", pilotPhone: "0170" }));
    assert.equal(out.id, "AC1");
    assert.equal(out.reg, "D-KEWW");
    assert.equal(out.type, "TMG");
    assert.equal(out.pilotName, "Max");
    assert.equal(out.pilotPhone, "0170");
    assert.equal(out.cycleMin, 40);
  });

  test("normalisiert Zahlenfelder, Beispiel-Flag und Pilotenangaben", () => {
    const entwurf = aircraft("AC1", {
      example: true, cycleMin: "25", pilotName: "  Max Mustermann  ", pilotPhone: "  0170 1234567 ",
      wb: { mtow: "800", emptyW: "", emptyArm: "0.3", pilotW: "85", pilotArm: "0,2", fuelW: "30",
        fuelArm: "0.1", cgFwd: "0.05", cgAft: "0.40", unit: "m", seats: [{ id: "S1", name: "Gast", arm: "0.2" }] },
    });
    const out = pickEditableAircraft(entwurf);
    assert.equal(out.example, false, "der Editor speichert nie wieder ein Beispiel");
    assert.equal(out.cycleMin, 25);
    assert.equal(out.pilotName, "Max Mustermann");
    assert.equal(out.pilotPhone, "0170 1234567");
    assert.equal(out.wb.mtow, 800);
    assert.equal(out.wb.emptyW, 0, "leere Eingabe wird 0, nicht NaN");
    assert.equal(out.wb.pilotArm, 0, "Komma ist keine gültige Zahl → 0");
    assert.equal(out.wb.cgAft, 0.4);
    assert.deepStrictEqual(out.wb.seats, [{ id: "S1", name: "Gast", arm: 0.2 }]);
    assert.equal(out.wb.unit, "m", "unbekannte wb-Felder bleiben erhalten");
  });

  test("cycleMin fällt ohne gültigen Wert auf 40 zurück", () => {
    assert.equal(pickEditableAircraft(aircraft("AC1", { cycleMin: "" })).cycleMin, 40);
    assert.equal(pickEditableAircraft(aircraft("AC1", { cycleMin: 0 })).cycleMin, 40);
  });

  test("fehlende Pilotenfelder werden zu leeren Strings", () => {
    const out = pickEditableAircraft(aircraft("AC1"));
    assert.equal(out.pilotName, "");
    assert.equal(out.pilotPhone, "");
  });

  test("mutiert den Entwurf nicht", () => {
    const entwurf = aircraft("AC1", { cycleMin: "25" });
    const vorher = structuredClone(entwurf);
    pickEditableAircraft(entwurf);
    assert.deepStrictEqual(entwurf, vorher);
  });

  test("die Payload kommt durch saveAircraft, ohne den Betriebszustand anzufassen", () => {
    const fleet = flyingFleet();
    const entwurf = { ...structuredClone(fleet[0]), type: "Neuer Typ" };
    const out = applyPure(fleet, { type: "saveAircraft", ac: pickEditableAircraft(entwurf) });
    const ac = byId(out, "AC1");
    assert.equal(ac.type, "Neuer Typ");
    assert.equal(ac.status, "luft");
    assert.deepStrictEqual(ac.active, fleet[0].active);
    assert.deepStrictEqual(ac.backlog, fleet[0].backlog);
    assert.equal(ac.flights, 2);
    assert.equal(ac.flightLog.length, 1);
  });
});

describe("createAircraft", () => {
  test("hängt das neue Flugzeug hinten an", () => {
    const fleet = makeFleet();
    const neu = aircraft("AC3", { reg: "D-NEU" });
    const out = applyPure(fleet, { type: "createAircraft", ac: neu });
    assert.deepStrictEqual(out.map((ac) => ac.id), ["AC1", "AC2", "AC3"]);
    assert.deepStrictEqual(out[2], neu);
  });

  test("ohne Nutzlast bleibt die Flotte unverändert", () => {
    // Sonst läge ein undefined in der Flotte und jede folgende Aktion
    // würde beim Zugriff auf ac.id werfen.
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "createAircraft" });
    assert.deepStrictEqual(out, fleet);
    assert.deepStrictEqual(applyPure(out, { type: "takeoff", acId: "AC1" }), fleet);
  });
});

describe("removeAircraft", () => {
  test("entfernt das Flugzeug mit der passenden id", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "removeAircraft", acId: "AC1" });
    assert.deepStrictEqual(out.map((ac) => ac.id), ["AC2"]);
  });

  test("unbekannte acId ändert nichts", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "removeAircraft", acId: "AC-X" });
    assert.deepStrictEqual(out, fleet);
  });
});

describe("importFleet", () => {
  test("übernimmt die übergebene Flotte", () => {
    const fleet = makeFleet();
    const neu = [aircraft("AC9", { reg: "D-IMP" })];
    const out = applyPure(fleet, { type: "importFleet", fleet: neu });
    assert.deepStrictEqual(out, neu);
  });

  test("ohne Array bleibt die bestehende Flotte stehen", () => {
    const fleet = makeFleet();
    assert.deepStrictEqual(applyPure(fleet, { type: "importFleet", fleet: null }), fleet);
    assert.deepStrictEqual(applyPure(fleet, { type: "importFleet" }), fleet);
  });
});

/* ------------------------------------------------------------------ *
 *  reset
 * ------------------------------------------------------------------ */
describe("reset", () => {
  test("ersetzt die Flotte durch die frische Standardflotte", () => {
    const fleet = flyingFleet();
    const out = applyPure(fleet, { type: "reset" });
    assert.equal(DEFAULT_FLEET.length, 5, "die Standardflotte hat fünf Flieger");
    assert.equal(out.length, DEFAULT_FLEET.length);
    assert.deepStrictEqual(out.map((ac) => ac.reg),
      ["D-KEWW", "D-EICC", "D-EULL", "D-EUMM", "F-HGBK"]);
    for (const ac of out) {
      assert.equal(ac.example, false, `${ac.reg} ist kein Beispielflieger`);
      assert.equal(ac.status, "frei");
      assert.equal(ac.active, null);
      assert.deepStrictEqual(ac.backlog, []);
      assert.deepStrictEqual(ac.blocks, []);
      assert.deepStrictEqual(ac.flightLog, []);
      assert.equal(ac.cycleStartTs, null);
      assert.equal(ac.flights, 0);
      assert.equal(ac.guestsFlown, 0);
      assert.equal(ac.childrenFlown, 0);
      assert.ok(ac.wb, `${ac.reg} bringt W&B-Werte mit`);
      assert.equal(typeof ac.id, "string");
      assert.ok(ac.id.length > 0);
    }
  });

  test("übernimmt Typ und W&B-Werte aus DEFAULT_FLEET", () => {
    const out = applyPure(makeFleet(), { type: "reset" });
    assert.equal(out.length, DEFAULT_FLEET.length);
    out.forEach((ac, i) => {
      assert.equal(ac.type, DEFAULT_FLEET[i].type);
      assert.deepStrictEqual(ac.wb, DEFAULT_FLEET[i].wb);
      assert.equal(ac.cycleMin, 40);
    });
  });

  test("vergibt bei jedem Aufruf frische ids", () => {
    const fleet = makeFleet();
    const ersteFlotte = applyPure(fleet, { type: "reset" });
    const zweiteFlotte = applyPure(fleet, { type: "reset" });
    const ids = [...ersteFlotte, ...zweiteFlotte].map((ac) => ac.id);
    assert.equal(ids.length, 2 * DEFAULT_FLEET.length);
    assert.equal(new Set(ids).size, ids.length, "ids sind paarweise verschieden");
    for (const ac of ersteFlotte) {
      assert.ok(!fleet.some((alt) => alt.id === ac.id), "keine id aus der alten Flotte");
    }
  });
});

/* ------------------------------------------------------------------ *
 *  endOfDay
 * ------------------------------------------------------------------ */
describe("endOfDay", () => {
  test("räumt Betrieb und Statistik ab, behält Flotte und W&B", () => {
    const fleet = flyingFleet();
    const out = applyPure(fleet, { type: "endOfDay" });
    for (const ac of out) {
      assert.equal(ac.status, "frei");
      assert.equal(ac.active, null);
      assert.deepStrictEqual(ac.backlog, []);
      assert.deepStrictEqual(ac.blocks, []);
      assert.equal(ac.cycleStartTs, null);
      assert.equal(ac.flights, 0);
      assert.equal(ac.guestsFlown, 0);
      assert.equal(ac.childrenFlown, 0);
      assert.deepStrictEqual(ac.flightLog, []);
    }
    assert.deepStrictEqual(out.map((ac) => ac.reg), ["D-KEWW", "D-EICC"]);
    assert.deepStrictEqual(out[0].wb, fleet[0].wb);
    assert.equal(out[0].cycleMin, fleet[0].cycleMin);
  });
});

/* ------------------------------------------------------------------ *
 *  addPassenger / removePassenger
 * ------------------------------------------------------------------ */
describe("addPassenger / removePassenger", () => {
  for (const type of ["addPassenger", "removePassenger"]) {
    test(type + " schreibt die geänderte Gruppe in active", () => {
      const fleet = briefingFleet();
      const dritter = { id: "P3", name: "Gast 3", weight: 60, child: false, ticket: "T-3" };
      const patch = { guests: 3, weights: [80, 80, 60], passengers: [...group("G3").passengers, dritter] };
      const out = applyPure(fleet, { type, acId: "AC1", where: "active", group: patch });
      const ac = byId(out, "AC1");
      assert.equal(ac.active.guests, 3);
      assert.equal(ac.active.passengers.length, 3);
      assert.equal(ac.active.id, "G3", "übrige Gruppenfelder bleiben erhalten");
      assert.equal(ac.active.briefingTs, TS.briefing);
    });

    test(type + " schreibt die geänderte Gruppe in den Backlog-Eintrag", () => {
      const fleet = makeFleet();
      const patch = { guests: 1, weights: [80], passengers: [group("G2").passengers[0]] };
      const out = applyPure(fleet, { type, acId: "AC1", where: "backlog", groupId: "G2", group: patch });
      const ac = byId(out, "AC1");
      assert.equal(ac.backlog[1].guests, 1);
      assert.equal(ac.backlog[1].passengers.length, 1);
      assert.deepStrictEqual(ac.backlog[0], fleet[0].backlog[0], "andere Gruppen bleiben unberührt");
    });

    test(type + " ohne aktive Gruppe ändert nichts", () => {
      const fleet = makeFleet();
      const out = applyPure(fleet, { type, acId: "AC1", where: "active", group: { guests: 3 } });
      assert.deepStrictEqual(out, fleet);
    });

    test(type + " mit unbekannter groupId ändert nichts", () => {
      const fleet = makeFleet();
      const out = applyPure(fleet, { type, acId: "AC1", where: "backlog", groupId: "G-X", group: { guests: 3 } });
      assert.deepStrictEqual(out, fleet);
    });

    test(type + " funktioniert auch ohne vorhandenes backlog-Feld", () => {
      const fleet = [aircraft("AC1", { backlog: undefined })];
      const out = applyPure(fleet, { type, acId: "AC1", where: "backlog", groupId: "GX", group: {} });
      assert.deepStrictEqual(byId(out, "AC1").backlog, []);
    });
  }
});

/* ------------------------------------------------------------------ *
 *  moveGroup
 * ------------------------------------------------------------------ */
describe("moveGroup", () => {
  test("active -> backlog: Quelle wird frei, Ziel bekommt die Gruppe", () => {
    const fleet = briefingFleet();
    const g = { ...group("G3"), briefingTs: TS.briefing };
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "active",
      toAcId: "AC2", toWhere: "backlog", group: g, ts: TS.now,
    });
    const from = byId(out, "AC1"), to = byId(out, "AC2");
    assert.equal(from.active, null);
    assert.equal(from.status, "frei");
    assert.equal(from.cycleStartTs, null);
    assert.deepStrictEqual(from.backlog.map((x) => x.id), ["G1", "G2"]);
    assert.deepStrictEqual(to.backlog, [g]);
    assert.equal(to.status, "frei");
  });

  test("backlog -> active: Ziel geht ins Briefing", () => {
    const fleet = makeFleet();
    const g = group("G1");
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "backlog", groupId: "G1",
      toAcId: "AC2", toWhere: "active", group: g, ts: TS.now,
    });
    const from = byId(out, "AC1"), to = byId(out, "AC2");
    assert.deepStrictEqual(from.backlog.map((x) => x.id), ["G2"]);
    assert.equal(to.status, "briefing");
    assert.equal(to.cycleStartTs, TS.now);
    assert.deepStrictEqual(to.active, { ...g, briefingTs: TS.now });
  });

  test("backlog -> backlog: Gruppe wechselt den Flieger", () => {
    const fleet = makeFleet();
    const g = group("G2");
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "backlog", groupId: "G2",
      toAcId: "AC2", toWhere: "backlog", group: g, ts: TS.now,
    });
    assert.deepStrictEqual(byId(out, "AC1").backlog.map((x) => x.id), ["G1"]);
    assert.deepStrictEqual(byId(out, "AC2").backlog, [g]);
  });

  test("backlog -> backlog am selben Flieger schiebt die Gruppe ans Ende", () => {
    const fleet = makeFleet();
    const g = group("G1");
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "backlog", groupId: "G1",
      toAcId: "AC1", toWhere: "backlog", group: g, ts: TS.now,
    });
    assert.deepStrictEqual(byId(out, "AC1").backlog.map((x) => x.id), ["G2", "G1"]);
  });

  // Eine Gruppe im Flug darf nicht weggenommen werden: sonst verschwände
  // der Flug ohne Landung, ohne Protokolleintrag und ohne Zählerstand.
  // Der Reducer verweigert die Aktion, statt eine Landung zu erfinden.
  test("active -> backlog aus dem Flug heraus ist ein No-op", () => {
    const fleet = flyingFleet();
    const vorher = structuredClone(fleet);
    const g = { ...group("G3"), briefingTs: TS.briefing, takeoffTs: TS.takeoff };
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "active",
      toAcId: "AC2", toWhere: "backlog", group: g, ts: TS.now,
    });
    assert.deepStrictEqual(out, vorher, "die Flotte bleibt vollständig unverändert");
    const from = byId(out, "AC1"), to = byId(out, "AC2");
    assert.equal(from.status, "luft");
    assert.deepStrictEqual(from.active, fleet[0].active);
    assert.equal(from.cycleStartTs, TS.briefing);
    assert.equal(from.flights, 2, "kein Flug gezählt");
    assert.equal(from.flightLog.length, 1, "kein Protokolleintrag");
    assert.deepStrictEqual(to.backlog, [], "auch das Ziel bleibt unverändert");
    assert.equal(to.status, "frei");
  });

  test("active -> active aus dem Flug heraus ist ebenfalls ein No-op", () => {
    const fleet = flyingFleet();
    const vorher = structuredClone(fleet);
    const g = { ...group("G3"), briefingTs: TS.briefing, takeoffTs: TS.takeoff };
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "active",
      toAcId: "AC2", toWhere: "active", group: g, ts: TS.now,
    });
    assert.deepStrictEqual(out, vorher);
    assert.equal(byId(out, "AC2").active, null);
  });

  test("active -> backlog aus dem Briefing heraus funktioniert weiterhin", () => {
    const fleet = briefingFleet();
    const g = { ...group("G3"), briefingTs: TS.briefing };
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "active",
      toAcId: "AC2", toWhere: "backlog", group: g, ts: TS.now,
    });
    const from = byId(out, "AC1"), to = byId(out, "AC2");
    assert.equal(from.status, "frei");
    assert.equal(from.active, null);
    assert.equal(from.cycleStartTs, null);
    assert.deepStrictEqual(to.backlog, [g]);
  });

  test("Gruppe aus dem Backlog eines fliegenden Fliegers bleibt verschiebbar", () => {
    const fleet = flyingFleet();
    const g = group("G1");
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "backlog", groupId: "G1",
      toAcId: "AC2", toWhere: "backlog", group: g, ts: TS.now,
    });
    const from = byId(out, "AC1");
    assert.equal(from.status, "luft", "der laufende Flug bleibt unangetastet");
    assert.equal(from.active.takeoffTs, TS.takeoff);
    assert.deepStrictEqual(from.backlog.map((x) => x.id), ["G2"]);
    assert.deepStrictEqual(byId(out, "AC2").backlog, [g]);
  });

  test("ohne backlog-Feld an Quelle und Ziel: Gruppe steht dort nicht, nichts wird verschoben", () => {
    const fleet = [aircraft("AC1", { backlog: undefined }), aircraft("AC2", { backlog: undefined })];
    const g = group("GX");
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "backlog", groupId: "GX",
      toAcId: "AC2", toWhere: "backlog", group: g, ts: TS.now,
    });
    assert.deepStrictEqual(out, fleet);
  });

  test("backlog -> backlog am selben Flieger ohne backlog-Feld: nichts zu verschieben", () => {
    const fleet = [aircraft("AC1", { backlog: undefined })];
    const g = group("GX");
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "backlog", groupId: "GX",
      toAcId: "AC1", toWhere: "backlog", group: g, ts: TS.now,
    });
    assert.deepStrictEqual(out, fleet);
  });

  test("ohne Gruppe bleibt die Flotte unverändert", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "backlog", groupId: "G1",
      toAcId: "AC2", toWhere: "backlog", ts: TS.now,
    });
    assert.deepStrictEqual(out, fleet);
    assert.doesNotThrow(() => applyAction(out, { type: "removeBacklog", acId: "AC2", groupId: "G1" }));
  });

  test("active -> backlog ohne backlog-Feld am Ziel", () => {
    const fleet = [
      aircraft("AC1", { status: "briefing", active: { ...group("G3"), briefingTs: TS.briefing }, cycleStartTs: TS.briefing }),
      aircraft("AC2", { backlog: undefined }),
    ];
    const g = { ...group("G3"), briefingTs: TS.briefing };
    const out = applyPure(fleet, {
      type: "moveGroup", fromAcId: "AC1", fromWhere: "active",
      toAcId: "AC2", toWhere: "backlog", group: g, ts: TS.now,
    });
    assert.equal(byId(out, "AC1").active, null);
    assert.deepStrictEqual(byId(out, "AC2").backlog, [g]);
  });
});

/* ------------------------------------------------------------------ *
 *  Unbekannter Aktionstyp
 * ------------------------------------------------------------------ */
describe("unbekannter Aktionstyp", () => {
  test("gibt die Flotte unverändert zurück", () => {
    const fleet = makeFleet();
    const out = applyPure(fleet, { type: "gibtEsNicht", acId: "AC1" });
    assert.equal(out, fleet, "dieselbe Referenz");
    assert.deepStrictEqual(out, fleet);
  });

  test("fehlende Aktion wirft nicht, sondern gibt die Flotte zurück", () => {
    const fleet = makeFleet();
    for (const a of [null, undefined, {}]) {
      const out = applyPure(fleet, a);
      assert.equal(out, fleet, "dieselbe Referenz");
    }
  });

  test("nicht-Array als Flotte wird durchgereicht", () => {
    assert.equal(applyAction(null, { type: "land", acId: "AC1" }), null);
    assert.equal(applyAction(undefined, null), undefined);
  });
});

/* ------------------------------------------------------------------ *
 *  applyConfig
 * ------------------------------------------------------------------ */
describe("applyConfig", () => {
  test("setConfig mischt den Patch in die Konfiguration", () => {
    const config = { ...DEFAULT_CONFIG };
    const out = applyConfig(config, { type: "setConfig", patch: { subtitle: "Flugtag", autoPrint: false } });
    assert.deepStrictEqual(out, { ...DEFAULT_CONFIG, subtitle: "Flugtag", autoPrint: false });
    assert.deepStrictEqual(config, DEFAULT_CONFIG, "die Eingangskonfiguration bleibt unverändert");
  });

  test("setConfig ohne patch liefert eine unveränderte Kopie", () => {
    const config = { ...DEFAULT_CONFIG };
    const out = applyConfig(config, { type: "setConfig" });
    assert.deepStrictEqual(out, DEFAULT_CONFIG);
    assert.notEqual(out, config);
  });

  test("unbekannter Typ und fehlende Aktion lassen die Konfiguration stehen", () => {
    const config = { ...DEFAULT_CONFIG };
    assert.equal(applyConfig(config, { type: "gibtEsNicht" }), config);
    assert.equal(applyConfig(config, null), config);
  });
});

/* ------------------------------------------------------------------ *
 *  Farbkodierung der Flieger
 * ------------------------------------------------------------------ */
describe("Flieger-Farbe", () => {
  test("saveAircraft speichert die Farbe, mehrere Flieger dürfen dieselbe haben", () => {
    let fleet = briefingFleet();
    const [a, b] = fleet;
    fleet = applyAction(fleet, { type: "saveAircraft", ac: { ...pickEditableAircraft(a), color: "blau" } });
    fleet = applyAction(fleet, { type: "saveAircraft", ac: { ...pickEditableAircraft(b), color: "blau" } });
    assert.equal(byId(fleet, a.id).color, "blau");
    assert.equal(byId(fleet, b.id).color, "blau");
    // Betriebszustand bleibt unberührt
    assert.equal(byId(fleet, a.id).status, a.status);
    assert.deepStrictEqual(byId(fleet, a.id).active, a.active);
  });

  test("pickEditableAircraft reicht die Farbe durch, ohne Farbe bleibt sie leer", () => {
    assert.equal(pickEditableAircraft(aircraft("X", { color: "rot" })).color, "rot");
    assert.equal(pickEditableAircraft(aircraft("X")).color, undefined);
  });
});

/* ------------------------------------------------------------------ *
 *  Status "Geboarded" (zwischen Briefing und Start)
 * ------------------------------------------------------------------ */
describe("board (Geboarded)", () => {
  test("setzt aus dem Briefing auf boarded und merkt die Zeit", () => {
    const fleet = applyAction(briefingFleet(), { type: "board", acId: "AC1", ts: TS.takeoff - 60000 });
    const ac = byId(fleet, "AC1");
    assert.equal(ac.status, "boarded");
    assert.equal(ac.active.boardedTs, TS.takeoff - 60000);
  });

  test("wirkt nicht ohne Briefing (frei, in der Luft)", () => {
    const frei = makeFleet();
    assert.deepStrictEqual(applyAction(frei, { type: "board", acId: "AC1", ts: 1 }), frei);
    const luft = flyingFleet();
    assert.equal(byId(applyAction(luft, { type: "board", acId: "AC1", ts: 1 }), "AC1").status, "luft");
  });

  test("Start nach Boarding, Landung schreibt boardedTs ins Protokoll", () => {
    let fleet = applyAction(briefingFleet(), { type: "board", acId: "AC1", ts: 111 });
    fleet = applyAction(fleet, { type: "takeoff", acId: "AC1", ts: 222 });
    assert.equal(byId(fleet, "AC1").status, "luft");
    fleet = applyAction(fleet, { type: "land", acId: "AC1", ts: 333 });
    const log = byId(fleet, "AC1").flightLog;
    assert.equal(log[log.length - 1].boardedTs, 111);
  });

  test("Zurück in Backlog entfernt boardedTs", () => {
    let fleet = applyAction(briefingFleet(), { type: "board", acId: "AC1", ts: 111 });
    fleet = applyAction(fleet, { type: "cancelActive", acId: "AC1", back: true });
    const ac = byId(fleet, "AC1");
    assert.equal(ac.status, "frei");
    assert.equal(ac.backlog[0].boardedTs, undefined);
  });
});

/* ------------------------------------------------------------------ *
 *  Ticketnummern eindeutig
 * ------------------------------------------------------------------ */
describe("duplicateTickets", () => {
  const pax = (...t) => t.map((x, i) => ({ name: `P${i}`, weight: 70, ticket: x }));
  test("erkennt Nummern aus Backlog, aktivem Flug und Flugprotokoll", () => {
    const fleet = [aircraft("A", {
      status: "briefing",
      active: { id: "act", passengers: pax("100") },
      backlog: [{ id: "bl", passengers: pax("200") }],
      flightLog: [{ ticket: "300, 301" }],
    })];
    for (const t of ["100", "200", "301", " 301 "]) {
      assert.deepStrictEqual(duplicateTickets(fleet, { id: "neu", passengers: pax(t) }), [t.trim()], t);
    }
    assert.deepStrictEqual(duplicateTickets(fleet, { id: "neu", passengers: pax("999") }), []);
  });

  test("doppelt innerhalb der Gruppe, Groß-/Kleinschreibung egal", () => {
    assert.deepStrictEqual(duplicateTickets([], { id: "n", passengers: pax("A7", "a7") }), ["a7"]);
  });

  test("Dazubuchen: eigene Gruppe zählt nicht, neue Nummer darf nicht kollidieren", () => {
    const fleet = [aircraft("A", { backlog: [{ id: "g", passengers: pax("1") }] })];
    assert.deepStrictEqual(duplicateTickets(fleet, { id: "g", passengers: pax("1", "2") }), []);
    assert.deepStrictEqual(duplicateTickets(fleet, { id: "g", passengers: pax("1", "1") }), ["1"]);
  });

  test("leere Tickets und fehlende Gruppe sind kein Duplikat", () => {
    assert.deepStrictEqual(duplicateTickets([], { id: "n", passengers: pax("", "") }), []);
    assert.deepStrictEqual(duplicateTickets([], undefined), []);
  });
});

/* ------------------------------------------------------------------ *
 *  Rechte-Tabelle (vom Admin im Betrieb änderbar)
 * ------------------------------------------------------------------ */
describe("Rechte", () => {
  const BISHER = {
    addBacklog: ["dispatch", "kasse"], startNow: ["dispatch"], addPassenger: ["dispatch", "kasse"],
    removePassenger: ["dispatch", "kasse"], removeBacklog: ["dispatch", "kasse"],
    pullToBriefing: ["dispatch", "groundcrew"], board: ["dispatch", "groundcrew"],
    takeoff: ["dispatch", "spotter"], land: ["dispatch", "spotter"],   // Start/Landung meldet der Spotter, nicht die Groundcrew
    cancelActive: ["dispatch", "groundcrew"], toggleAus: ["dispatch", "groundcrew"],
    moveGroup: ["dispatch"], setSeating: ["dispatch"], addBlock: ["dispatch"], removeBlock: ["dispatch"],
    setConfig: ["dispatch"], setSms: ["dispatch"], saveSmsRule: ["dispatch"], removeSmsRule: ["dispatch"],
    saveSmsTemplate: ["dispatch"], removeSmsTemplate: ["dispatch"],
  };

  test("Kasse legt nur ins Backlog – Direkt: Briefing braucht auch das Recht „Gäste holen“", () => {
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "kasse", "addBacklog"), true);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "kasse", "startNow"), false);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "groundcrew", "startNow"), false, "Groundcrew bucht nicht");
    const cfg = { ...DEFAULT_CONFIG, rights: { ...DEFAULT_RIGHTS, briefing: [...DEFAULT_RIGHTS.briefing, "kasse"] } };
    assert.equal(mayPerformAction(cfg, "kasse", "startNow"), true, "Admin kann es der Kasse wieder erlauben");
  });

  test("Standard entspricht den festen Rechten (Kasse ohne Direkt: Briefing)", () => {
    for (const [type, roles] of Object.entries(BISHER)) {
      for (const r of RIGHT_ROLES) assert.equal(mayPerformAction(DEFAULT_CONFIG, r, type), roles.includes(r), `${r} / ${type}`);
    }
  });

  test("Admin darf alles Bekannte, Admin-Aktionen nur er, Unbekanntes niemand", () => {
    for (const t of ADMIN_ONLY_ACTIONS) {
      assert.equal(mayPerformAction(DEFAULT_CONFIG, "admin", t), true, t);
      for (const r of RIGHT_ROLES) assert.equal(mayPerformAction(DEFAULT_CONFIG, r, t), false, `${r} / ${t}`);
    }
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "admin", "takeoff"), true);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "admin", "gibtsnicht"), false);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "dispatch", "gibtsnicht"), false);
  });

  test("setRights ändert nur die genannten Rechte und wirkt sofort", () => {
    const c = applyConfig(DEFAULT_CONFIG, { type: "setRights", rights: { board: ["dispatch", "groundcrew", "kasse"] } });
    assert.equal(mayPerformAction(c, "kasse", "board"), true);
    assert.equal(mayPerformAction(c, "kasse", "takeoff"), false);
    assert.deepStrictEqual(rightsConfig(c).fly, DEFAULT_RIGHTS.fly);
    const ohne = applyConfig(c, { type: "setRights", rights: { fly: ["dispatch"] } });
    assert.equal(mayPerformAction(ohne, "spotter", "land"), false);
  });

  test("setRights verwirft unbekannte Rechte, Admin-Rolle und Unsinn", () => {
    const c = applyConfig(DEFAULT_CONFIG, { type: "setRights", rights: { book: ["kasse", "admin", "hacker"], superpower: ["viewer"], fly: "alle" } });
    assert.deepStrictEqual(rightsConfig(c).book, ["kasse"]);
    assert.equal("superpower" in c.rights, false);
    assert.deepStrictEqual(rightsConfig(c).fly, DEFAULT_RIGHTS.fly);
  });

  test("setConfig kann Rechte und SMS-Einstellungen nicht überschreiben", () => {
    const c = applyConfig(DEFAULT_CONFIG, { type: "setConfig", patch: { subtitle: "X", rights: { sms: ["viewer"] }, sms: { dryRun: false } } });
    assert.equal(c.subtitle, "X");
    assert.deepStrictEqual(c.rights, DEFAULT_CONFIG.rights);
    assert.equal(c.sms.dryRun, true);
  });

  test("ältere board.json ohne rights bekommt den Standard", () => {
    assert.deepStrictEqual(rightsConfig({ title: "alt" }), DEFAULT_RIGHTS);
    assert.equal(can({ title: "alt" }, "kasse", "book"), true);
  });
});

/* ------------------------------------------------------------------ *
 *  Sperrzeit: freier Flieger ist während der Sperre inaktiv
 * ------------------------------------------------------------------ */
describe("Sperre macht freien Flieger inaktiv", () => {
  const at = (h, m) => new Date(2026, 9, 14, h, m).getTime();
  const sperre = { id: "B", start: "12:00", end: "12:20", reason: "Tanken" };
  const frei = aircraft("A", { status: "frei", active: null, backlog: [], blocks: [sperre] });

  test("nur während der Sperre gesperrt, danach von selbst wieder aktiv", () => {
    assert.equal(isBlockedNow(frei, at(11, 59)), false);
    assert.equal(isBlockedNow(frei, at(12, 0)), true);
    assert.equal(isBlockedNow(frei, at(12, 19)), true);
    assert.equal(isBlockedNow(frei, at(12, 20)), false);
  });

  test("ein Flieger im Flug gilt nicht als gesperrt", () => {
    const luft = { ...frei, status: "luft", active: { id: "g" } };
    assert.equal(isBlockedNow(luft, at(12, 5)), false);
  });

  test("Direkt: Briefing, Gäste holen und Verschieben ins Briefing werden abgelehnt", () => {
    const fleet = [frei];
    const now = at(12, 5);
    for (const type of ["startNow", "pullToBriefing"]) {
      assert.equal(blockedTarget(fleet, { type, acId: "A" }, now), true, type);
      assert.equal(blockedTarget(fleet, { type, acId: "A" }, at(12, 25)), false, type + " nach der Sperre");
    }
    assert.equal(blockedTarget(fleet, { type: "moveGroup", toAcId: "A", toWhere: "active" }, now), true);
    assert.equal(blockedTarget(fleet, { type: "moveGroup", toAcId: "A", toWhere: "backlog" }, now), false);
    assert.equal(blockedTarget(fleet, { type: "addBlock", acId: "A" }, now), false);
  });

  test("ins Backlog buchen und Dazubuchen gehen auch während der Sperre", () => {
    const now = at(12, 5);
    for (const type of ["addBacklog", "addPassenger"]) assert.equal(blockedTarget([frei], { type, acId: "A" }, now), false, type);
  });
});

describe("Admin darf immer alles", () => {
  test("auch wenn alle Rechte allen Rollen entzogen sind", () => {
    const leer = {};
    for (const { key } of CAPABILITIES) leer[key] = [];
    const c = applyConfig(DEFAULT_CONFIG, { type: "setRights", rights: leer });
    for (const t of [...Object.keys(ACTION_CAP), ...ADMIN_ONLY_ACTIONS]) {
      assert.equal(mayPerformAction(c, "admin", t), true, t);
      assert.equal(mayPerformAction(c, "dispatch", t), false, t);
    }
    for (const { key } of CAPABILITIES) assert.equal(can(c, "admin", key), true, key);
  });
});
