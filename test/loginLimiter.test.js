import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createLoginLimiter, LOGIN_MAX, LOGIN_WINDOW, LOGIN_LOCK } from "../server/loginLimiter.js";

const T0 = 1_700_000_000_000; // fester Startzeitpunkt, damit nichts an der Uhr hängt

describe("loginLimiter", () => {
  it("sperrt nicht, solange das Limit nicht erreicht ist", () => {
    const l = createLoginLimiter();
    for (let i = 0; i < LOGIN_MAX - 1; i++) l.noteFail("ip1", T0 + i);
    assert.equal(l.blockedSec("ip1", T0 + 100), 0);
  });

  it("sperrt ab dem Erreichen des Limits für die volle Dauer", () => {
    const l = createLoginLimiter();
    for (let i = 0; i < LOGIN_MAX; i++) l.noteFail("ip1", T0 + i);
    const rest = l.blockedSec("ip1", T0 + LOGIN_MAX);
    assert.ok(rest > 0, "keine Sperre");
    assert.ok(rest <= LOGIN_LOCK / 1000, `Sperre zu lang: ${rest}s`);
  });

  it("gibt nach Ablauf der Sperre wieder frei", () => {
    const l = createLoginLimiter();
    for (let i = 0; i < LOGIN_MAX; i++) l.noteFail("ip1", T0);
    assert.ok(l.blockedSec("ip1", T0 + LOGIN_LOCK - 1000) > 0, "zu früh frei");
    assert.equal(l.blockedSec("ip1", T0 + LOGIN_LOCK + 1), 0);
  });

  it("beginnt ein neues Fenster, wenn das alte abgelaufen ist", () => {
    const l = createLoginLimiter();
    for (let i = 0; i < LOGIN_MAX - 1; i++) l.noteFail("ip1", T0);
    // Ein Fehlversuch weit später zählt wieder ab eins, sperrt also nicht.
    l.noteFail("ip1", T0 + LOGIN_WINDOW + 1);
    assert.equal(l.blockedSec("ip1", T0 + LOGIN_WINDOW + 2), 0);
  });

  it("zählt Schlüssel getrennt", () => {
    const l = createLoginLimiter();
    for (let i = 0; i < LOGIN_MAX; i++) l.noteFail("ip1", T0);
    assert.ok(l.blockedSec("ip1", T0) > 0);
    assert.equal(l.blockedSec("ip2", T0), 0);
  });

  it("löscht den Zähler nach erfolgreichem Login", () => {
    const l = createLoginLimiter();
    for (let i = 0; i < LOGIN_MAX - 1; i++) l.noteFail("ip1", T0);
    l.noteOk("ip1");
    assert.equal(l.size(), 0);
    assert.equal(l.blockedSec("ip1", T0), 0);
  });

  it("prune entfernt abgelaufene Einträge und lässt aktive Sperren stehen", () => {
    // Fenster und Sperre bewusst verschieden lang: in der Voreinstellung sind
    // beide 15 Minuten, die Sperre endet also genau mit dem Fenster - dann
    // liesse sich der Unterschied gar nicht prüfen.
    const l = createLoginLimiter({ max: 3, windowMs: 1000, lockMs: 60_000 });
    l.noteFail("alt", T0);                                   // einzelner alter Versuch
    for (let i = 0; i < 3; i++) l.noteFail("gesperrt", T0);
    assert.equal(l.size(), 2);
    l.prune(T0 + 2000);                                      // Fenster vorbei, Sperre läuft noch
    assert.equal(l.size(), 1, "aktive Sperre wurde mit entfernt");
    assert.ok(l.blockedSec("gesperrt", T0 + 2000) > 0);
  });

  it("prune räumt die Map vollständig, sobald auch die Sperre abgelaufen ist", () => {
    const l = createLoginLimiter();
    for (let i = 0; i < LOGIN_MAX; i++) l.noteFail("ip1", T0);
    l.prune(T0 + LOGIN_WINDOW + LOGIN_LOCK + 1);
    assert.equal(l.size(), 0);
  });

  it("lässt sich mit eigenen Grenzwerten bauen", () => {
    const l = createLoginLimiter({ max: 2, windowMs: 1000, lockMs: 5000 });
    l.noteFail("ip1", T0);
    assert.equal(l.blockedSec("ip1", T0), 0);
    l.noteFail("ip1", T0);
    assert.equal(l.blockedSec("ip1", T0), 5);
  });
});
