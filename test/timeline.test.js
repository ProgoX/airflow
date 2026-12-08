import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildTimeline, timelineTicks } from "../src/timeline.js";

const day = new Date(); day.setHours(0, 0, 0, 0);
const at = (h, m) => day.getTime() + (h * 60 + m) * 60000;
const g = (id) => ({ id, guests: 1, passengers: [{ name: id, ticket: id }] });
const ac = (id, over = {}) => ({ id, reg: "D-E" + id, status: "frei", active: null, backlog: [], blocks: [], cycleMin: 40, flightMin: 20, ...over });

describe("Zeitstrahl der Buchungsansicht", () => {
  it("Buchungen chronologisch mit Start/Ende, Achse nur so lang wie die Ereignisse", () => {
    const now = at(12, 0);
    const tl = buildTimeline([ac("A", { status: "luft", active: { ...g("G"), takeoffTs: at(11, 50) }, cycleStartTs: at(11, 40), backlog: [g("H"), g("J")] }), ac("B")], now);
    const a = tl.lanes[0];
    assert.deepEqual(a.items.map((i) => i.kind), ["luft", "backlog", "backlog"]);
    assert.deepEqual(a.items.map((i) => [i.s, i.e]), [[at(11, 40), at(12, 20)], [at(12, 20), at(13, 0)], [at(13, 0), at(13, 40)]]);
    assert.equal(tl.start, at(11, 40)); assert.equal(tl.end, at(13, 40));
    assert.equal(tl.lanes.length, 2, "Flieger ohne Buchung bleiben sichtbar");
  });
  it("Sperren erscheinen; Buchungen rücken hinter die Sperre", () => {
    const now = at(12, 0);
    const tl = buildTimeline([ac("A", { backlog: [g("H")], blocks: [{ id: "S", start: "12:00", end: "12:30", reason: "Tanken" }] })], now);
    const l = tl.lanes[0];
    assert.deepEqual(l.blocks.map((b) => [b.s, b.e, b.reason]), [[at(12, 0), at(12, 30), "Tanken"]]);
    assert.equal(l.items[0].s, at(12, 30));
    assert.equal(tl.end, at(13, 10));
  });
  it("nächste Gruppe hat ihren eigenen Umlauf", () => {
    const now = at(12, 0);
    const tl = buildTimeline([ac("A", { status: "luft", active: { ...g("G"), takeoffTs: at(11, 50) }, cycleStartTs: at(11, 40), next: { ...g("N"), briefingTs: at(11, 59) }, backlog: [g("H")] })], now);
    assert.deepEqual(tl.lanes[0].items.map((i) => [i.kind, i.s]), [["luft", at(11, 40)], ["next", at(12, 20)], ["backlog", at(13, 0)]]);
  });
  it("leeres Board: kurze Achse ab jetzt; außer Betrieb ohne Zeiten", () => {
    const now = at(12, 2);
    const tl = buildTimeline([ac("A", { status: "aus", backlog: [g("H")] })], now);
    assert.equal(tl.start, at(12, 0)); assert.equal(tl.end, at(12, 20));
    assert.equal(tl.lanes[0].paused, true); assert.equal(tl.lanes[0].items[0].s, null);
  });
  it("Achsenstriche je nach Maßstab", () => {
    assert.deepEqual(timelineTicks(at(12, 0), at(13, 0), 3).length, 5);
    assert.deepEqual(timelineTicks(at(12, 0), at(14, 0), 1.5).length, 5);
  });
});

describe("Zeitstrahl: Gruppe wartet auf Sperrende", () => {
  it("Briefing-Block bis zur Sperre, Sperre, dann „Start geplant“ – nichts überlappt; Warteliste dahinter", () => {
    const now = at(14, 25);
    const a = ac("A", { status: "briefing", active: g("G"), cycleStartTs: at(14, 10), backlog: [g("H")], blocks: [{ id: "S", start: "14:30", end: "14:45", reason: "Tanken" }] });
    const l = buildTimeline([a], now).lanes[0];
    assert.deepEqual(l.items.map((i) => [i.kind, i.s, i.e]), [
      ["briefing", at(14, 10), at(14, 30)],
      ["start", at(14, 45), at(15, 5)],
      ["backlog", at(15, 5), at(15, 45)],
    ]);
    assert.deepEqual(l.blocks.map((b) => [b.s, b.e]), [[at(14, 30), at(14, 45)]]);
  });
});
