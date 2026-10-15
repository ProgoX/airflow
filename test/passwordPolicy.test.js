import { test } from "node:test";
import assert from "node:assert/strict";
import { passwordProblems, passwordError, PASSWORD_MIN } from "../src/passwordPolicy.js";

test("gültige Passwörter: Länge, Großbuchstabe, Zahl, Sonderzeichen", () => {
  for (const pw of ["Flugtag2026!", "Ab1#efgh", "Ölwechsel-7", "A1 b2c3d!"]) {
    assert.deepStrictEqual(passwordProblems(pw), [], pw);
    assert.equal(passwordError(pw), null, pw);
  }
});

test("jede fehlende Regel wird einzeln benannt", () => {
  assert.deepStrictEqual(passwordProblems("Ab1#efg"), [`mindestens ${PASSWORD_MIN} Zeichen`]);
  assert.deepStrictEqual(passwordProblems("ab1#efgh"), ["ein Großbuchstabe"]);
  assert.deepStrictEqual(passwordProblems("Abc#efgh"), ["eine Zahl"]);
  assert.deepStrictEqual(passwordProblems("Abc1efgh"), ["ein Sonderzeichen"]);
  assert.match(passwordError("admin"), /zu schwach.*Großbuchstabe.*Zahl.*Sonderzeichen/);
});

test("Leerzeichen zählt nicht als Sonderzeichen, Nicht-Strings sind ungültig", () => {
  assert.deepStrictEqual(passwordProblems("Abc1 efgh"), ["ein Sonderzeichen"]);
  assert.equal(passwordProblems(12345678).length, 4);
  assert.equal(passwordProblems(undefined).length, 4);
});

test("Meldung für gleiches Passwort ist definiert", async () => {
  const { SAME_PASSWORD_ERROR } = await import("../src/passwordPolicy.js");
  assert.match(SAME_PASSWORD_ERROR, /unterscheiden/);
});
