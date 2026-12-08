import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyAction, redactFleetForViewer } from "../src/boardLogic.js";
import { crewStatus, readyAircraft, nudgeText } from "../src/crew.js";
import { normalizeMessageInput, messagesFor, ackMessage, messageRecipients } from "../src/messageLogic.js";

const T = 1_800_000_000_000;
const grp = (id) => ({ id, label: "Familie " + id, guests: 2, passengers: [{ id: id + "p", name: "Anna", ticket: id, weight: 70 }] });
const ac = (id, over = {}) => ({ id, reg: "D-E" + id, status: "frei", active: null, backlog: [], blocks: [], flightLog: [], ...over });
const anna = { id: "u1", username: "anna", role: "groundcrew" }, ben = { id: "u2", username: "ben", role: "groundcrew" }, dis = { id: "d", username: "dis", role: "dispatch" };

describe("Freie Groundcrew", () => {
  it("wer Gäste holt, steht an der Gruppe; ab Geboarded wieder frei", () => {
    let f = [ac("A", { backlog: [grp("G")] }), ac("B")];
    f = applyAction(f, { type: "pullToBriefing", acId: "A", ts: T, briefedBy: { id: "u1", username: "anna" } });
    assert.deepEqual(f[0].active.briefedBy, { id: "u1", username: "anna" });
    let cs = crewStatus(f, [anna, ben]);
    assert.equal(cs.find((c) => c.id === "u2").busy, null);
    assert.equal(cs.find((c) => c.id === "u1").busy.reg, "D-EA");
    assert.equal(cs[0].id, "u2", "Freie zuerst");
    f = applyAction(f, { type: "board", acId: "A", ts: T + 1 });
    cs = crewStatus(f, [anna, ben]);
    assert.ok(cs.every((c) => !c.busy));
  });
  it("Zurück in den Backlog löscht die Zuordnung; Viewer sieht sie nicht", () => {
    let f = applyAction([ac("A", { backlog: [grp("G")] })], { type: "pullToBriefing", acId: "A", ts: T, briefedBy: { id: "u1", username: "anna" } });
    assert.equal(redactFleetForViewer(f)[0].active.briefedBy, undefined);
    f = applyAction(f, { type: "cancelActive", acId: "A", back: true });
    assert.equal(f[0].backlog[0].briefedBy, undefined);
  });
  it("ohne Server-Stempel keine Zuordnung", () => {
    const f = applyAction([ac("A", { backlog: [grp("G")] })], { type: "pullToBriefing", acId: "A", ts: T, briefedBy: "anna" });
    assert.equal(f[0].active.briefedBy, undefined);
  });
  it("wartende Flieger und Vorschlagstext", () => {
    const f = [ac("A", { backlog: [grp("G")] }), ac("B"), ac("C", { status: "aus", backlog: [grp("H")] })];
    assert.deepEqual(readyAircraft(f, T).map((a) => a.id), ["A"]);
    assert.equal(nudgeText(f[0]), "Bitte Gäste für D-EA holen: Familie G (2 Gäste).");
    assert.match(nudgeText(null), /beim Dispatch melden/);
  });
});

describe("Nachricht an einzelne Konten", () => {
  it("toIds statt Rollen", () => {
    assert.deepEqual(normalizeMessageInput({ text: "Hi", toIds: ["u1", "u1", 5] }), { text: "Hi", roles: [], toIds: ["u1"] });
    assert.ok(normalizeMessageInput({ text: "Hi", toIds: [] }).error);
  });
  it("nur der Angestupste bekommt und quittiert sie", () => {
    const msg = { id: "m", ts: T, fromId: "d", from: "dis", text: "Bitte", roles: [], toIds: ["u1"], acks: {} };
    const users = [anna, ben, dis];
    assert.deepEqual(messageRecipients(msg, users).map((u) => u.id), ["u1"]);
    assert.equal(messagesFor([msg], anna, false, users, T).inbox.length, 1);
    assert.equal(messagesFor([msg], ben, false, users, T).inbox.length, 0);
    assert.deepEqual(ackMessage([msg], "m", ben, T)[0].acks, {});
    assert.ok(ackMessage([msg], "m", anna, T)[0].acks.u1);
    assert.deepEqual(messagesFor([msg], dis, true, users, T).sent[0].toNames, ["anna"]);
  });
});
