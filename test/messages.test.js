import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { normalizeMessageInput, messagesFor, ackMessage, recallMessage, pruneMessages, MESSAGE_ROLES, MSG_TEXT_MAX, MSG_KEEP_MS } from "../src/messageLogic.js";
import { can, DEFAULT_CONFIG } from "../src/boardLogic.js";

const users = [
  { id: "d", username: "disp", role: "dispatch" },
  { id: "k", username: "kasse1", role: "kasse" },
  { id: "g", username: "crew", role: "groundcrew" },
  { id: "a", username: "chef", role: "admin" },
];
const msg = (extra = {}) => ({ id: "m1", ts: 1000, fromId: "d", from: "disp", text: "Pause", roles: ["kasse", "groundcrew"], acks: {}, ...extra });

describe("Nachrichten an Helfer", () => {
  test("Eingabe: Text Pflicht, Länge begrenzt, Rollen gefiltert, 'all' = alle", () => {
    assert.equal(normalizeMessageInput({ text: " ", roles: "all" }).error, "Text fehlt");
    assert.ok(normalizeMessageInput({ text: "x".repeat(MSG_TEXT_MAX + 1), roles: "all" }).error);
    assert.deepStrictEqual(normalizeMessageInput({ text: " Hallo ", roles: "all" }), { text: "Hallo", roles: MESSAGE_ROLES });
    assert.deepStrictEqual(normalizeMessageInput({ text: "Hi", roles: ["kasse", "hacker"] }).roles, ["kasse"]);
    assert.ok(normalizeMessageInput({ text: "Hi", roles: [] }).error);
  });
  test("Empfänger sehen sie als offen, Absender und andere Rollen nicht", () => {
    const m = [msg()];
    assert.equal(messagesFor(m, users[1], false, users, 2000).inbox.length, 1);
    assert.equal(messagesFor(m, users[2], false, users, 2000).inbox.length, 1);
    assert.equal(messagesFor(m, users[0], true, users, 2000).inbox.length, 0, "Absender");
    assert.equal(messagesFor(m, users[3], true, users, 2000).inbox.length, 0, "Admin nicht adressiert");
  });
  test("Quittung: nur Empfänger, einmal; Absender sieht wer quittiert hat und wer nicht", () => {
    let m = ackMessage([msg()], "m1", users[1], 1500);
    m = ackMessage(m, "m1", users[1], 1600);
    m = ackMessage(m, "m1", users[3], 1700); // Admin war nicht adressiert
    assert.deepStrictEqual(Object.keys(m[0].acks), ["k"]);
    assert.equal(m[0].acks.k.ts, 1500);
    assert.equal(messagesFor(m, users[1], false, users, 2000).inbox.length, 0);
    const sent = messagesFor(m, users[0], true, users, 2000).sent[0];
    assert.deepStrictEqual(sent.acked.map((u) => u.username), ["kasse1"]);
    assert.deepStrictEqual(sent.open.map((u) => u.username), ["crew"]);
  });
  test("Ohne Recht keine Übersicht; alte Nachrichten fallen weg", () => {
    assert.deepStrictEqual(messagesFor([msg()], users[1], false, users, 2000).sent, []);
    assert.equal(pruneMessages([msg()], 1000 + MSG_KEEP_MS + 1).length, 0);
  });
  test("Recht 'message': Dispatch und Admin ja, Kasse nein", () => {
    assert.equal(can(DEFAULT_CONFIG, "dispatch", "message"), true);
    assert.equal(can(DEFAULT_CONFIG, "admin", "message"), true);
    assert.equal(can(DEFAULT_CONFIG, "kasse", "message"), false);
  });
  test("Zurückrufen: Overlay weg für alle, die noch nicht quittiert haben; Quittungen bleiben", () => {
    let m = ackMessage([msg()], "m1", users[1], 1500);              // Kasse hat quittiert
    m = recallMessage(m, "m1", users[0], 1800);
    assert.deepStrictEqual(m[0].recalled, { by: "disp", ts: 1800 });
    assert.equal(messagesFor(m, users[2], false, users, 2000).inbox.length, 0, "Groundcrew sieht sie nicht mehr");
    const sent = messagesFor(m, users[0], true, users, 2000).sent[0];
    assert.deepStrictEqual(sent.recalled, { by: "disp", ts: 1800 });
    assert.deepStrictEqual(sent.acked.map((u) => u.username), ["kasse1"]);
    assert.deepStrictEqual(ackMessage(m, "m1", users[2], 1900), m, "nach dem Rückruf keine Quittung mehr");
    assert.deepStrictEqual(recallMessage(m, "m1", users[3], 1900)[0].recalled.ts, 1800, "zweiter Rückruf ändert nichts");
  });
});
