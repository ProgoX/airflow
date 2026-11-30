import { test } from "node:test";
import assert from "node:assert/strict";
import { renderPrivacyPage } from "../server/privacyPage.js";
import { DEFAULT_CONFIG, configValueOk, applyConfig } from "../src/boardLogic.js";

const page = (cfg) => renderPrivacyPage({ config: { ...DEFAULT_CONFIG, ...cfg }, origin: "https://airflow.example.de", appTitle: "Airflow" });

test("Datenschutzseite: Pflichtteile, Link zu Airflow, Hinweis bei fehlenden Angaben", () => {
  const h = page({});
  assert.match(h, /<title>Datenschutz · Airflow<\/title>/);
  assert.match(h, /href="https:\/\/airflow\.example\.de"/);
  assert.match(h, /Meta Platforms Ireland Limited/);
  assert.match(h, /„Stopp“/);
  assert.match(h, /noch nicht eingetragen/);
  assert.ok(!h.includes("per SMS über"));          // ohne SMS-Dienstleister kein SMS-Abschnitt
  assert.ok(!h.includes("/status\""));             // Statusseite aus → nicht erwähnt
});

test("Datenschutzseite: Einträge erscheinen, SMS- und Status-Abschnitt nur wenn aktiv", () => {
  const h = page({ privacyController: "Akaflieg e. V.\nWeg 1", privacyEmail: "ds@verein.de", privacySmsProvider: "SMS GmbH, Berlin", guestStatus: true });
  assert.match(h, /Akaflieg e\. V\.<br>Weg 1/);
  assert.match(h, /mailto:ds@verein\.de/);
  assert.match(h, /per SMS über SMS GmbH, Berlin/);
  assert.match(h, /https:\/\/airflow\.example\.de\/status/);
  assert.ok(!h.includes("noch nicht eingetragen"));
});

test("Datenschutzseite: Eingaben werden escaped", () => {
  const h = page({ privacyController: "<script>alert(1)</script>", privacySmsProvider: "\"><img src=x onerror=alert(1)>" });
  assert.ok(!h.includes("<script>alert"));
  assert.ok(!h.includes("<img src=x"));
  assert.match(h, /&lt;script&gt;/);
});

test("Einstellungen: Datenschutzfelder geprüft und über setConfig änderbar", () => {
  assert.ok(configValueOk("privacyEmail", ""));
  assert.ok(configValueOk("privacyEmail", "ds@verein.de"));
  assert.ok(!configValueOk("privacyEmail", "kein mail"));
  assert.ok(configValueOk("privacyController", "x".repeat(400)));
  assert.ok(!configValueOk("privacyController", "x".repeat(401)));
  assert.ok(!configValueOk("privacySmsProvider", "x".repeat(121)));
  const c = applyConfig(DEFAULT_CONFIG, { type: "setConfig", patch: { privacyController: "Verein", privacyEmail: "a@b.de" } });
  assert.equal(c.privacyController, "Verein");
  assert.equal(c.privacyEmail, "a@b.de");
});
