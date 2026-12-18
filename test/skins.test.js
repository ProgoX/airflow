import { test } from "node:test";
import assert from "node:assert/strict";
import { SKINS, resolveSkin, skinClass } from "../src/skins.js";

test("Design: Vorgabe folgt der Hell/Dunkel-Einstellung des Geräts", () => {
  assert.equal(resolveSkin("auto", false), "airline");
  assert.equal(resolveSkin("auto", true), "airline-nacht");
});
test("Design: eine bewusste Auswahl gewinnt, Unbekanntes fällt auf die Vorgabe zurück", () => {
  for (const s of SKINS) assert.equal(resolveSkin(s.id, true), s.id);
  assert.equal(resolveSkin("gibt-es-nicht", false), "airline");
});
test("Design: Airline dunkel baut auf Airline und dem dunklen Grunddesign auf", () => {
  assert.equal(skinClass("airline-nacht"), "rb-root sk-airline sk-airline-nacht");
  assert.equal(skinClass("airline"), "rb-root rb-light sk-airline");
});
