import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyAction, blockOk, takeoffBlockedUntil, blockedTarget, activateAfterLandingBlocks, activeBlock } from "../src/boardLogic.js";
import { earliestTakeoffMs, blockRanges, slotTimes, expectedLandingMs } from "../src/slots.js";

const day = new Date(); day.setHours(0, 0, 0, 0);
const at = (h, m) => day.getTime() + (h * 60 + m) * 60000;
const grp = { id: "G", guests: 1, passengers: [{ id: "p", name: "Anna", ticket: "1", weight: 70 }] };
const ac = (over = {}) => ({ id: "A", reg: "D-EABC", status: "frei", active: null, backlog: [], blocks: [], cycleMin: 40, flightMin: 20, flightLog: [], ...over });
const tank = { id: "B", start: "14:30", end: "14:45", reason: "Tanken" };

describe("Umlauf läuft in eine Sperre", () => {
  it("Start erst nach der Sperre, wenn der Flug hineinlaufen würde", () => {
    const a = ac({ status: "boarded", active: grp, blocks: [tank] });
    assert.equal(earliestTakeoffMs(a, at(14, 25)), at(14, 45), "14:25 + 20 min läuft in 14:30");
    assert.equal(earliestTakeoffMs(a, at(14, 5)), at(14, 5), "14:05 + 20 = 14:25 passt noch");
    assert.equal(takeoffBlockedUntil(a, at(14, 25)), at(14, 45));
    assert.equal(takeoffBlockedUntil(a, at(14, 5)), null);
  });
  it("Briefing ist erlaubt, Start wird abgelehnt (Reducer und Server)", () => {
    const f = [ac({ status: "boarded", active: grp, blocks: [tank] })];
    assert.equal(applyAction(f, { type: "takeoff", acId: "A", ts: at(14, 25) })[0].status, "boarded");
    assert.equal(blockedTarget(f, { type: "takeoff", acId: "A" }, at(14, 25)), true);
    assert.equal(applyAction(f, { type: "takeoff", acId: "A", ts: at(14, 46) })[0].status, "luft");
    const b = [ac({ backlog: [grp], blocks: [tank] })];
    assert.equal(applyAction(b, { type: "pullToBriefing", acId: "A", ts: at(14, 25) })[0].status, "briefing");
    assert.equal(blockedTarget(b, { type: "pullToBriefing", acId: "A" }, at(14, 25)), false, "vor der Sperre darf gebrieft werden");
  });
});

describe("Boarding erst nach der Sperre", () => {
  it("im Briefing: Geboarded wird bis Sperrende abgelehnt (Reducer und Server)", () => {
    const f = [ac({ status: "briefing", active: grp, blocks: [tank] })];
    assert.equal(applyAction(f, { type: "board", acId: "A", ts: at(14, 25) })[0].status, "briefing");
    assert.equal(blockedTarget(f, { type: "board", acId: "A" }, at(14, 25)), true);
    assert.equal(applyAction(f, { type: "board", acId: "A", ts: at(14, 45) })[0].status, "boarded");
    assert.equal(applyAction(f, { type: "board", acId: "A", ts: at(14, 5) })[0].status, "boarded", "ohne Konflikt sofort");
  });
});

describe("Sperre „nach der Landung“", () => {
  const la = { id: "L", afterLanding: true, min: 15, reason: "Tanken" };
  it("gültige und ungültige Formen", () => {
    assert.equal(blockOk(la), true);
    assert.equal(blockOk({ ...la, min: 0 }), false);
    assert.equal(blockOk({ ...la, min: 1.5 }), false);
    assert.equal(blockOk({ ...la, start: "10:00" }), false);
    assert.equal(blockOk(tank), true);
  });
  it("plant ab der erwarteten Landung, ist aber noch nicht aktiv", () => {
    const a = ac({ status: "luft", active: { ...grp, takeoffTs: at(14, 0) }, blocks: [la] });
    assert.equal(expectedLandingMs(a, at(14, 5)), at(14, 20));
    const r = blockRanges(a, at(14, 5));
    assert.equal(r.length, 1); assert.equal(r[0].s, at(14, 20)); assert.equal(r[0].e, at(14, 35));
    assert.equal(activeBlock(a, at(14, 25)), null, "überfällig in der Luft: noch nicht aktiv");
    // nächster Slot liegt hinter der Tankpause
    assert.ok(slotTimes(a, at(14, 5)).next >= at(14, 35));
  });
  it("wird mit „Gelandet“ sofort zur festen Sperre ab Landezeit", () => {
    const f = [ac({ status: "luft", active: { ...grp, takeoffTs: at(14, 0) }, blocks: [la] })];
    const out = applyAction(f, { type: "land", acId: "A", ts: at(14, 22) + 30000 })[0];
    assert.deepEqual(out.blocks, [{ id: "L", reason: "Tanken", start: "14:22", end: "14:38" }]);
    assert.ok(activeBlock(out, at(14, 23)), "direkt nach der Landung gesperrt");
    assert.equal(activeBlock(out, at(14, 38)), null);
  });
  it("feste Sperren bleiben unverändert, Ende nicht über Mitternacht", () => {
    assert.deepEqual(activateAfterLandingBlocks([tank], at(14, 0)), [tank]);
    assert.equal(activateAfterLandingBlocks([la], at(23, 55))[0].end, "23:59");
  });
});
