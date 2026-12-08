import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyAction, canBriefNext, earlyBriefMinOf, DEFAULT_CONFIG, applyConfig, redactFleetForViewer, usedTickets, normTicket } from "../src/boardLogic.js";
import { slotTimes, earlyBriefFromMs } from "../src/slots.js";
import { guestStatus, findGroupByTicket } from "../src/guestStatus.js";
import { bookingsWithSlots } from "../src/smsLogic.js";
import { crewStatus } from "../src/crew.js";
import { guestListRows } from "../src/guestList.js";

const T = 1_800_000_000_000, MIN = 60000;
const grp = (id) => ({ id, label: "Familie " + id, ticket: id + "1", guests: 1, passengers: [{ id: id + "p", name: "Gast " + id + "x", ticket: id + "1", weight: 70 }] });
const flying = (over = {}) => ({ id: "A", reg: "D-EABC", status: "luft", cycleMin: 40, flightMin: 20, blocks: [], flightLog: [], flights: 0, guestsFlown: 0, childrenFlown: 0,
  active: { ...grp("G"), takeoffTs: T }, cycleStartTs: T - 10 * MIN, backlog: [grp("H"), grp("J")], ...over });
const pull = (f, ts, extra = {}) => applyAction(f, { type: "pullToBriefing", acId: "A", ts, leadMin: 10, ...extra });

describe("Nächste Gruppe briefen, während der Flieger fliegt", () => {
  it("erst ab Vorlauf vor der geplanten Landung (Start + Flugdauer − 10 min)", () => {
    const a = flying();
    assert.equal(earlyBriefFromMs(a, 10), T + 10 * MIN);
    assert.equal(canBriefNext(a, T + 9 * MIN, 10), false);
    assert.equal(canBriefNext(a, T + 10 * MIN, 10), true);
    assert.equal(pull([a], T + 9 * MIN)[0].next, undefined, "zu früh: nichts passiert");
  });
  it("holt die erste wartende Gruppe als „nächste“, mit Briefingzeit und Groundcrew", () => {
    const f = pull([flying()], T + 12 * MIN, { briefedBy: { id: "u1", username: "anna" } });
    const a = f[0];
    assert.equal(a.status, "luft"); assert.equal(a.active.id, "G");
    assert.equal(a.next.id, "H"); assert.equal(a.next.briefingTs, T + 12 * MIN); assert.equal(a.next.briefedBy.username, "anna");
    assert.deepEqual(a.backlog.map((g) => g.id), ["J"]);
    assert.equal(canBriefNext(a, T + 13 * MIN, 10), false, "nur eine nächste Gruppe");
    assert.equal(pull(f, T + 13 * MIN)[0].next.id, "H");
  });
  it("nach „Gelandet“ ist die nächste Gruppe aktiv im Briefing", () => {
    let f = pull([flying()], T + 12 * MIN);
    f = applyAction(f, { type: "land", acId: "A", ts: T + 21 * MIN });
    const a = f[0];
    assert.equal(a.status, "briefing"); assert.equal(a.active.id, "H"); assert.equal(a.next, null);
    assert.equal(a.cycleStartTs, T + 12 * MIN); assert.equal(a.flights, 1); assert.equal(a.lastLanded, null);
    f = applyAction(f, { type: "board", acId: "A", ts: T + 22 * MIN });
    assert.equal(f[0].status, "boarded");
  });
  it("Zurück in Backlog setzt die Gruppe wieder an den Anfang; Start zurücknehmen geht dann nicht", () => {
    let f = pull([flying()], T + 12 * MIN);
    assert.equal(applyAction(f, { type: "untakeoff", acId: "A" })[0].status, "luft", "mit nächster Gruppe kein Start zurück");
    f = applyAction(f, { type: "cancelNext", acId: "A" });
    assert.equal(f[0].next, null); assert.deepEqual(f[0].backlog.map((g) => g.id), ["H", "J"]);
    assert.equal(f[0].backlog[0].briefingTs, undefined);
  });
  it("Slots: die nächste Gruppe belegt den folgenden Umlauf", () => {
    const before = slotTimes(flying(), T + 12 * MIN).backlogStarts;
    const after = slotTimes(pull([flying()], T + 12 * MIN)[0], T + 12 * MIN).backlogStarts;
    assert.equal(after[0], before[1], "J rückt auf den Platz, den vorher J hatte");
  });
  it("Gäste-Statusseite, Ticketsuche, SMS-Liste, Crew, Gästeliste und Viewer kennen die nächste Gruppe", () => {
    const f = pull([flying()], T + 12 * MIN, { briefedBy: { id: "u1", username: "anna" } });
    assert.equal(guestStatus(f, "H1", T).state, "briefing");
    assert.equal(guestStatus(f, "J1", T).ahead, 2);
    assert.deepEqual(findGroupByTicket(f, "H1"), { acId: "A", groupId: "H", where: "next" });
    assert.ok(bookingsWithSlots(f, T).some((b) => b.where === "next" && b.g.id === "H"));
    assert.equal(crewStatus(f, [{ id: "u1", username: "anna" }])[0].busy.reg, "D-EABC");
    assert.ok(guestListRows(f).some((r) => r.ticket === "H1" && r.state === "briefing"));
    assert.ok(usedTickets(f).has(normTicket("H1")), "Ticket bleibt vergeben");
    assert.equal(redactFleetForViewer(f)[0].next.passengers, undefined);
  });
  it("Vorlauf ist einstellbar (0–60), Standard 10", () => {
    assert.equal(earlyBriefMinOf(DEFAULT_CONFIG), 10);
    const c = applyConfig(DEFAULT_CONFIG, { type: "setConfig", patch: { earlyBriefMin: 5 } });
    assert.equal(earlyBriefMinOf(c), 5);
    assert.equal(earlyBriefMinOf({ earlyBriefMin: 99 }), 10);
  });
});
