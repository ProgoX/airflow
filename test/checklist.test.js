import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { CHECKLIST_ITEMS, evaluateChecklist, setManual, manualDone, dayKey, autoChecks, isManualItem } from "../src/checklist.js";
import { DEFAULT_CONFIG } from "../src/boardLogic.js";

const NOW = new Date(2026, 6, 4, 9, 0).getTime();
const YESTERDAY = NOW - 24 * 3600 * 1000;
const WB = { mtow: 1000, emptyW: 700, cgFwd: 0.8, cgAft: 1.2, seats: [{ arm: 1 }] };
const AC = (x = {}) => ({ id: "A", reg: "D-EAAA", status: "frei", active: null, backlog: [], flightLog: [], wb: WB,
  pilotName: "P", pilotPhone: "0170", color: "rot", cycleMin: 40, flightMin: 20, ...x });
const goodCfg = { ...DEFAULT_CONFIG, eventName: "Open Airport", privacyController: "Verein", privacyEmail: "a@b.de",
  sms: { ...DEFAULT_CONFIG.sms, auto: false, whatsapp: true, rules: [{ id: "r1", active: true }] } };
const goodStatus = { tokenConfigured: false, wa: { configured: true } };
const ctx = (x = {}) => ({ fleet: [AC()], config: goodCfg, smsStatus: goodStatus, stationOnline: false, now: NOW, ...x });

describe("Checkliste", () => {
  test("22 Punkte, eindeutige ids", () => {
    assert.equal(CHECKLIST_ITEMS.length, 22);
    assert.equal(new Set(CHECKLIST_ITEMS.map((i) => i.id)).size, 22);
  });

  test("gute Konfiguration: alle Auto-Punkte erfüllt", () => {
    const a = autoChecks(ctx());
    for (const id of ["clean", "event", "privacy", "fleet", "wb", "pilot", "color", "printmode", "wa", "sms", "rules"]) assert.equal(a[id].ok, true, id);
  });

  test("Buchung vom Vortag, Beispiel-Flieger, fehlender Pilot werden erkannt", () => {
    const a = autoChecks(ctx({ fleet: [AC({ example: true, pilotPhone: "", backlog: [{ id: "g", createdTs: YESTERDAY }] })] }));
    assert.equal(a.clean.ok, false);
    assert.equal(a.fleet.ok, false);
    assert.equal(a.pilot.ok, false);
    assert.equal(autoChecks(ctx({ fleet: [AC({ backlog: [{ id: "g", createdTs: NOW - 60000 }] })] })).clean.ok, true);
  });

  test("Druckstation, WhatsApp und SMS-Testmodus", () => {
    const st = { ...goodCfg, printMode: "station" };
    assert.equal(autoChecks(ctx({ config: st })).printmode.ok, false);
    assert.equal(autoChecks(ctx({ config: st, stationOnline: true })).printmode.ok, true);
    assert.equal(autoChecks(ctx({ smsStatus: { wa: { configured: false } } })).wa.ok, false);
    assert.equal(autoChecks(ctx({ config: { ...goodCfg, sms: { ...goodCfg.sms, whatsapp: false } } })).wa.ok, false);
    const smsOnTest = { ...goodCfg, sms: { ...goodCfg.sms, auto: true, dryRun: true } };
    assert.equal(autoChecks(ctx({ config: smsOnTest, smsStatus: { ...goodStatus, tokenConfigured: true } })).sms.ok, false);
  });

  test("Häkchen gelten nur heute, Auto-Punkte lassen sich nicht abhaken", () => {
    assert.equal(setManual(null, "wb", true, "admin", NOW), null);
    assert.equal(setManual(null, "gibtsnicht", true, "admin", NOW), null);
    assert.equal(isManualItem("sms"), true);
    const c = setManual(null, "version", true, "admin", NOW);
    assert.equal(c.date, dayKey(NOW));
    assert.ok(manualDone(c, NOW).version);
    assert.deepEqual(manualDone(c, NOW + 24 * 3600 * 1000), {});
    assert.deepEqual(manualDone(setManual(c, "version", false, "admin", NOW), NOW), {});
  });

  test("fertig erst, wenn Auto erfüllt und alle Hand-Punkte abgehakt", () => {
    let c = null;
    for (const it of CHECKLIST_ITEMS) if (it.kind !== "auto") c = setManual(c, it.id, true, "admin", NOW);
    const ev = evaluateChecklist({ checklist: c, ...ctx() });
    assert.equal(ev.complete, true);
    assert.equal(ev.done, 22);
    const ev2 = evaluateChecklist({ checklist: c, ...ctx({ fleet: [AC({ color: "" })] }) });
    assert.equal(ev2.complete, false);
    assert.equal(ev2.done, 21);
    assert.equal(evaluateChecklist({ checklist: null, ...ctx() }).complete, false);
  });
});
