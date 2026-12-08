import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyAction, canUnland, UNDO_LAND_MS, mayPerformAction, DEFAULT_CONFIG, redactFleetForViewer, can } from "../src/boardLogic.js";
import { ausMessageText } from "../src/messageLogic.js";
import { guestListRows, filterGuestRows } from "../src/guestList.js";

const T = 1_800_000_000_000;
const grp = (id, names, extra = {}) => ({ id, label: "Familie " + id, ticket: names.map((_, i) => `${id}${i}`).join(", "), guests: names.length,
  passengers: names.map((n, i) => ({ id: `${id}p${i}`, name: n, ticket: `${id}${i}`, weight: 70, child: i === 1 })), ...extra });
const ac = (over = {}) => ({ id: "A", reg: "D-EABC", status: "frei", active: null, backlog: [], blocks: [], flights: 2, guestsFlown: 5, childrenFlown: 1, flightLog: [], cycleStartTs: null, ...over });
const one = (fleet) => fleet[0];

describe("Status rückgängig", () => {
  it("Geboarded → Briefing", () => {
    const f = applyAction([ac({ status: "boarded", active: grp("G", ["Anna"], { boardedTs: T }), cycleStartTs: T - 1 })], { type: "unboard", acId: "A", ts: T });
    assert.equal(one(f).status, "briefing"); assert.equal(one(f).active.boardedTs, undefined);
  });
  it("In der Luft → Geboarded", () => {
    const f = applyAction([ac({ status: "luft", active: grp("G", ["Anna"], { takeoffTs: T }) })], { type: "untakeoff", acId: "A", ts: T });
    assert.equal(one(f).status, "boarded"); assert.equal(one(f).active.takeoffTs, undefined);
  });
  it("aus falschem Status passiert nichts", () => {
    const start = [ac({ status: "briefing", active: grp("G", ["Anna"]) })];
    assert.deepEqual(applyAction(start, { type: "unboard", acId: "A" }), start);
    assert.deepEqual(applyAction(start, { type: "untakeoff", acId: "A" }), start);
  });
  it("Landung zurücknehmen stellt Flug, Zähler und Protokoll wieder her", () => {
    const g = grp("G", ["Anna", "Ben"], { takeoffTs: T - 600000 });
    const flying = [ac({ status: "luft", active: g, cycleStartTs: T - 900000 })];
    const landed = applyAction(flying, { type: "land", acId: "A", ts: T });
    assert.equal(one(landed).flights, 3); assert.equal(one(landed).flightLog.length, 1);
    assert.deepEqual(one(landed).flightLog[0].pax.map((p) => p.name), ["Anna", "Ben"]);
    const back = applyAction(landed, { type: "unland", acId: "A", ts: T + 60000 });
    const b = one(back);
    assert.equal(b.status, "luft"); assert.equal(b.active.id, "G"); assert.equal(b.cycleStartTs, T - 900000);
    assert.equal(b.flights, 2); assert.equal(b.guestsFlown, 5); assert.equal(b.childrenFlown, 1);
    assert.equal(b.flightLog.length, 0); assert.equal(b.lastLanded, null);
  });
  it("nur innerhalb des Zeitfensters und solange keine neue Gruppe aktiv ist", () => {
    const landed = applyAction([ac({ status: "luft", active: grp("G", ["Anna"]) })], { type: "land", acId: "A", ts: T });
    assert.equal(canUnland(one(landed), T + UNDO_LAND_MS), true);
    assert.equal(canUnland(one(landed), T + UNDO_LAND_MS + 1), false);
    const late = applyAction(landed, { type: "unland", acId: "A", ts: T + UNDO_LAND_MS + 1 });
    assert.equal(one(late).status, "frei");
    const next = applyAction(applyAction(landed, { type: "addBacklog", acId: "A", group: grp("H", ["Carla"]) }), { type: "pullToBriefing", acId: "A", ts: T + 1000 });
    assert.equal(canUnland(one(next), T + 2000), false, "neue Gruppe aktiv");
    const cancelled = applyAction(next, { type: "cancelActive", acId: "A", back: true });
    assert.equal(canUnland(one(cancelled), T + 3000), false, "nach neuem Briefing ist das Fenster weg");
  });
  it("Rechte: zurück darf, wer den Schritt vorwärts darf", () => {
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "groundcrew", "unboard"), true);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "groundcrew", "untakeoff"), false);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "spotter", "unland"), true);
    assert.equal(mayPerformAction(DEFAULT_CONFIG, "kasse", "unboard"), false);
  });
  it("Viewer sieht weder die zuletzt gelandete Gruppe noch Namen im Protokoll", () => {
    const landed = applyAction([ac({ status: "luft", active: grp("G", ["Anna"]) })], { type: "land", acId: "A", ts: T });
    const v = one(redactFleetForViewer(landed));
    assert.equal(v.lastLanded, undefined); assert.equal(v.flightLog[0].pax, undefined);
  });
});

describe("Flieger außer Betrieb mit Wartenden", () => {
  it("Nachricht nennt alle umzubuchenden Gruppen", () => {
    const t = ausMessageText(ac({ status: "aus", backlog: [grp("G", ["Anna", "Ben"]), grp("H", ["Carla"])] }));
    assert.match(t, /D-EABC ist außer Betrieb – 2 wartende Gruppen bitte umbuchen/);
    assert.match(t, /Familie G #G0, G1 \(2\)/); assert.match(t, /Familie H #H0 \(1\)/);
  });
  it("ohne Wartende keine Nachricht", () => assert.equal(ausMessageText(ac({ status: "aus" })), ""));
});

describe("Gästeliste", () => {
  const fleet = [
    ac({ status: "briefing", active: grp("G", ["Anna Müller"]), backlog: [grp("H", ["José", "Ben"])],
      flightLog: [{ ticket: "X1", label: "Früher", landTs: T, pax: [{ name: "Zoe Groß", ticket: "X1" }] }, { ticket: "OLD", label: "Altbestand", landTs: T }] }),
  ];
  it("eine Zeile pro Gast: aktiv, wartend, geflogen (auch alte Einträge ohne Namen)", () => {
    const rows = guestListRows(fleet);
    assert.equal(rows.length, 5);
    assert.deepEqual(rows.map((r) => r.state), ["briefing", "wartet", "wartet", "geflogen", "geflogen"]);
    assert.ok(rows.some((r) => r.name === "Altbestand" && r.ticket === "OLD"));
  });
  it("Suche nach Name, Ticket – Groß/klein, Umlaute und Akzente egal", () => {
    const rows = guestListRows(fleet);
    assert.deepEqual(filterGuestRows(rows, "müller").map((r) => r.ticket), ["G0"]);
    assert.deepEqual(filterGuestRows(rows, "jose").map((r) => r.ticket), ["H0"]);
    assert.deepEqual(filterGuestRows(rows, "gross").map((r) => r.ticket), ["X1"]);
    assert.deepEqual(filterGuestRows(rows, "h1").map((r) => r.name), ["Ben"]);
    assert.equal(filterGuestRows(rows, "").length, rows.length);
  });
  it("Recht: Kasse, Groundcrew, Dispatch – nicht Spotter/Viewer", () => {
    for (const r of ["kasse", "groundcrew", "dispatch", "admin"]) assert.equal(can(DEFAULT_CONFIG, r, "guestlist"), true, r);
    for (const r of ["spotter", "viewer"]) assert.equal(can(DEFAULT_CONFIG, r, "guestlist"), false, r);
  });
});
