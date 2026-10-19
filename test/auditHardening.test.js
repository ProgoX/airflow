/* Regressionstests zu den Befunden des Security-Audits (Oktober 2026):
   Inhaltsprüfung der Board-Aktionen (checkAction) und Statusregeln im
   gemeinsamen Reducer. Der Server ruft checkAction vor applyAction auf. */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  checkAction, applyAction, applyConfig, DEFAULT_CONFIG, mayPerformAction, backlogWarnOf,
  blockRanges, slotTimes, blockedTarget, hmToMs, smsConfig,
} from "../src/boardLogic.js";
import { bookingsWithSlots } from "../src/smsLogic.js";

const AC = (id, extra = {}) => ({ id, reg: id, status: "frei", active: null, backlog: [], blocks: [], flightLog: [], cycleMin: 40, ...extra });
const by = (fleet, id) => fleet.find((x) => x.id === id);

describe("checkAction: Sperrzeiten", () => {
  test("gültige Sperre mit Grund wird angenommen", () => {
    assert.equal(checkAction({ type: "addBlock", acId: "A", block: { id: "b1", start: "09:00", end: "9:15", reason: "Tanken" } }).ok, true);
  });
  for (const block of [
    { id: "b1", start: 1, end: 2 },
    { id: "b1", start: "9", end: "10:00" },
    { id: "b1", start: "25:00", end: "26:00" },
    { id: "b1", start: { x: 1 }, end: "10:00" },
    { id: "b1", start: "09:00", end: "10:00", reason: { x: 1 } },
    { start: "09:00", end: "10:00" },
    null,
  ]) {
    test(`abgelehnt: ${JSON.stringify(block)}`, () => {
      assert.equal(checkAction({ type: "addBlock", acId: "A", block }).ok, false);
    });
  }
  test("Reducer übernimmt eine kaputte Sperre auch ohne Vorprüfung nicht", () => {
    const f = applyAction([AC("A")], { type: "addBlock", acId: "A", block: { id: "x", start: 1, end: 2 } });
    assert.deepStrictEqual(by(f, "A").blocks, []);
  });
  test("eine schon gespeicherte kaputte Sperre wirft nicht mehr (Altdaten)", () => {
    const ac = AC("A", { blocks: [{ id: "x", start: 5, end: "23:59" }] });
    const now = Date.now();
    assert.doesNotThrow(() => blockRanges(ac, now));
    assert.doesNotThrow(() => slotTimes(ac, now));
    assert.doesNotThrow(() => blockedTarget([ac], { type: "startNow", acId: "A" }, now));
    assert.doesNotThrow(() => bookingsWithSlots([ac], now));
    assert.doesNotThrow(() => hmToMs({ x: 1 }, now));
  });
});

describe("checkAction: Anzeige-Texte", () => {
  test("Texte und Autodruck mit richtigem Typ", () => {
    assert.equal(checkAction({ type: "setConfig", patch: { title: "Airflow", subtitle: "", autoPrint: false } }).ok, true);
  });
  test("Objekt als Untertitel, Text als Autodruck, überlanger Text: abgelehnt", () => {
    assert.equal(checkAction({ type: "setConfig", patch: { subtitle: { x: 1 } } }).ok, false);
    assert.equal(checkAction({ type: "setConfig", patch: { autoPrint: "ja" } }).ok, false);
    assert.equal(checkAction({ type: "setConfig", patch: { subtitle: "x".repeat(500) } }).ok, false);
  });
  test("der Titel ist fest: setConfig ignoriert ihn", () => {
    const c = applyConfig(DEFAULT_CONFIG, { type: "setConfig", patch: { title: "Anders" } });
    assert.equal(c.title, "Airflow");
  });
  test("applyConfig ignoriert falsche Typen auch ohne Vorprüfung", () => {
    const c = applyConfig(DEFAULT_CONFIG, { type: "setConfig", patch: { title: { x: 1 }, subtitle: "Neu" } });
    assert.equal(c.title, DEFAULT_CONFIG.title);
    assert.equal(c.subtitle, "Neu");
  });
});

describe("checkAction: Gruppen", () => {
  const g = { id: "g1", label: "Familie M", guests: 2, passengers: [{ id: "p1", name: "A", weight: 70, ticket: "1" }], durationMin: 20, returnTime: "10:20", createdTs: 1 };
  test("normale Buchung wird angenommen", () => {
    assert.equal(checkAction({ type: "addBacklog", acId: "A", group: g }).ok, true);
  });
  test("HTML statt Zahl in der Gästeanzahl: abgelehnt", () => {
    assert.equal(checkAction({ type: "addBacklog", acId: "A", group: { ...g, guests: "<style>.back{display:none}</style>" } }).ok, false);
  });
  test("falsche Typen bei Name, Passagieren, Telefon: abgelehnt", () => {
    assert.equal(checkAction({ type: "startNow", acId: "A", group: { ...g, label: { x: 1 } } }).ok, false);
    assert.equal(checkAction({ type: "startNow", acId: "A", group: { ...g, passengers: "x" } }).ok, false);
    assert.equal(checkAction({ type: "startNow", acId: "A", group: { ...g, passengers: [1] } }).ok, false);
    assert.equal(checkAction({ type: "addBacklog", acId: "A", group: { ...g, phone: 12345 } }).ok, false);
    assert.equal(checkAction({ type: "addBacklog", acId: "A", group: "kaputt" }).ok, false);
  });
  test("Kasse kann die manuelle Sitzverteilung (Dispatch) nicht mitschicken", () => {
    const fake = { by: "dispatch1", inLimits: true, cgOk: true, overweight: false };
    for (const type of ["startNow", "addBacklog", "addPassenger", "removePassenger"]) {
      const r = checkAction({ type, acId: "A", where: "active", group: { ...g, seatingManual: fake } });
      assert.equal(r.ok, true, type);
      assert.equal("seatingManual" in r.action.group, false, type);
    }
  });
  test("Zurücksetzen der Sitzverteilung (null) beim Dazubuchen bleibt erlaubt", () => {
    const r = checkAction({ type: "addPassenger", acId: "A", where: "backlog", groupId: "g1", group: { ...g, seatingManual: null } });
    assert.equal(r.ok, true);
    assert.equal(r.action.group.seatingManual, null);
  });
  test("addPassenger braucht where active|backlog", () => {
    assert.equal(checkAction({ type: "addPassenger", acId: "A", where: "x", group: g }).ok, false);
  });
});

describe("checkAction: SMS-Regeln und -Vorlagen", () => {
  const rule = { id: "r1", name: "10 Min", type: "before", minutes: 10, active: true, text: "Hallo {name}" };
  test("gültige Regel und Vorlage", () => {
    assert.equal(checkAction({ type: "saveSmsRule", rule }).ok, true);
    assert.equal(checkAction({ type: "saveSmsTemplate", template: { id: "t1", name: "X", text: "Hallo" } }).ok, true);
  });
  test("zu langer Text, falscher Typ, fehlende Minuten: abgelehnt", () => {
    assert.equal(checkAction({ type: "saveSmsRule", rule: { ...rule, text: "x".repeat(2000) } }).ok, false);
    assert.equal(checkAction({ type: "saveSmsRule", rule: { ...rule, type: "immer" } }).ok, false);
    assert.equal(checkAction({ type: "saveSmsRule", rule: { ...rule, minutes: "10" } }).ok, false);
    assert.equal(checkAction({ type: "saveSmsTemplate", template: { id: "t1", text: { x: 1 } } }).ok, false);
  });
  test("gespeichert werden nur bekannte Felder", () => {
    const c = applyConfig(DEFAULT_CONFIG, { type: "saveSmsRule", rule: { ...rule, extra: "<b>" } });
    const r = smsConfig(c).rules.find((x) => x.id === "r1");
    assert.deepStrictEqual(Object.keys(r).sort(), ["active", "id", "minutes", "name", "text", "type"]);
  });
});

describe("Statusregeln im Reducer", () => {
  test("Spotter darf landen, aber ein Flieger außer Betrieb bleibt außer Betrieb", () => {
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "spotter", "land"), true);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "spotter", "toggleAus"), false);
    const f = [AC("A", { status: "aus" })];
    assert.deepStrictEqual(applyAction(f, { type: "land", acId: "A", ts: 1 }), f);
  });
  test("Kasse kann einen Flug in der Luft nicht per startNow überschreiben", () => {
    const f = [AC("A", { status: "luft", active: { id: "g1", guests: 2, takeoffTs: 1 } })];
    const out = applyAction(f, { type: "startNow", acId: "A", group: { id: "g2", guests: 1 }, ts: 2 });
    assert.deepStrictEqual(out, f);
  });
  test("startNow und pullToBriefing nicht auf einen Flieger außer Betrieb", () => {
    const f = [AC("A", { status: "aus", backlog: [{ id: "g1", guests: 1 }] })];
    assert.deepStrictEqual(applyAction(f, { type: "startNow", acId: "A", group: { id: "g2" }, ts: 2 }), f);
    assert.deepStrictEqual(applyAction(f, { type: "pullToBriefing", acId: "A", ts: 2 }), f);
  });
  test("cancelActive beendet keinen Flug in der Luft und holt keinen Flieger aus „aus“", () => {
    const luft = [AC("A", { status: "luft", active: { id: "g1", takeoffTs: 1 } })];
    assert.deepStrictEqual(applyAction(luft, { type: "cancelActive", acId: "A", back: true }), luft);
    const aus = [AC("A", { status: "aus" })];
    assert.deepStrictEqual(applyAction(aus, { type: "cancelActive", acId: "A" }), aus);
  });
  test("normaler Ablauf funktioniert weiter: Briefing → Geboarded → Gestartet → Gelandet", () => {
    let f = [AC("A")];
    f = applyAction(f, { type: "startNow", acId: "A", group: { id: "g1", guests: 2 }, ts: 1 });
    f = applyAction(f, { type: "board", acId: "A", ts: 2 });
    f = applyAction(f, { type: "takeoff", acId: "A", ts: 3 });
    f = applyAction(f, { type: "land", acId: "A", ts: 4 });
    const a = by(f, "A");
    assert.equal(a.status, "frei");
    assert.equal(a.flightLog.length, 1);
    assert.equal(a.guestsFlown, 2);
  });
  test("moveGroup ins Briefing überschreibt keine aktive Gruppe am Ziel", () => {
    const f = [AC("A", { backlog: [{ id: "g1" }] }), AC("B", { status: "briefing", active: { id: "g9" } })];
    const out = applyAction(f, { type: "moveGroup", fromAcId: "A", fromWhere: "backlog", groupId: "g1", toAcId: "B", toWhere: "active", group: { id: "g1" }, ts: 1 });
    assert.deepStrictEqual(out, f);
  });
  test("moveGroup verschiebt nur die Gruppe, die an der Quelle wirklich steht", () => {
    const f = [AC("A", { backlog: [{ id: "g1" }] }), AC("B")];
    const out = applyAction(f, { type: "moveGroup", fromAcId: "A", fromWhere: "backlog", groupId: "g1", toAcId: "B", toWhere: "backlog", group: { id: "andere" }, ts: 1 });
    assert.deepStrictEqual(out, f);
  });
});

describe("Warteliste umsortieren (reorderBacklog)", () => {
  const f = () => [AC("A", { backlog: [{ id: "g1" }, { id: "g2" }, { id: "g3" }] })];
  const ids = (fl) => by(fl, "A").backlog.map((g) => g.id);
  test("nach vorne, nach hinten, ans Ende", () => {
    assert.deepStrictEqual(ids(applyAction(f(), { type: "reorderBacklog", acId: "A", groupId: "g3", toIndex: 0 })), ["g3", "g1", "g2"]);
    assert.deepStrictEqual(ids(applyAction(f(), { type: "reorderBacklog", acId: "A", groupId: "g1", toIndex: 1 })), ["g2", "g1", "g3"]);
    assert.deepStrictEqual(ids(applyAction(f(), { type: "reorderBacklog", acId: "A", groupId: "g1", toIndex: 99 })), ["g2", "g3", "g1"]);
  });
  test("unbekannte Gruppe oder gleiche Position ändert nichts", () => {
    const fl = f();
    assert.deepStrictEqual(applyAction(fl, { type: "reorderBacklog", acId: "A", groupId: "x", toIndex: 0 }), fl);
    assert.deepStrictEqual(ids(applyAction(fl, { type: "reorderBacklog", acId: "A", groupId: "g2", toIndex: 1 })), ["g1", "g2", "g3"]);
  });
  test("Recht: Gruppen umsetzen (Dispatch), nicht Kasse; Inhalt wird geprüft", () => {
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "dispatch", "reorderBacklog"), true);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "kasse", "reorderBacklog"), false);
    assert.equal(checkAction({ type: "reorderBacklog", acId: "A", groupId: "g1", toIndex: 2 }).ok, true);
    assert.equal(checkAction({ type: "reorderBacklog", acId: "A", groupId: "g1", toIndex: -1 }).ok, false);
    assert.equal(checkAction({ type: "reorderBacklog", acId: "A", groupId: "g1", toIndex: "1" }).ok, false);
  });
});

describe("Hinweis volle Warteliste (backlogWarn)", () => {
  test("Standard 3, einstellbar 1–50, falsche Werte werden abgelehnt", () => {
    assert.equal(backlogWarnOf(DEFAULT_CONFIG), 3);
    assert.equal(backlogWarnOf(applyConfig(DEFAULT_CONFIG, { type: "setConfig", patch: { backlogWarn: 5 } })), 5);
    assert.equal(checkAction({ type: "setConfig", patch: { backlogWarn: 0 } }).ok, false);
    assert.equal(checkAction({ type: "setConfig", patch: { backlogWarn: "4" } }).ok, false);
    assert.equal(backlogWarnOf(applyConfig(DEFAULT_CONFIG, { type: "setConfig", patch: { backlogWarn: 99 } })), 3);
    assert.equal(backlogWarnOf({}), 3);
  });
});
