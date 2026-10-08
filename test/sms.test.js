import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePhone, fillTemplate, smsParts, dueSms, purgeSmsData, findBooking, isValidSender, maskPhone } from "../src/smsLogic.js";
import { applyConfig, DEFAULT_CONFIG, DEFAULT_SMS, smsConfig, slotTimes } from "../src/boardLogic.js";
import { sendSms } from "../server/sms.js";

const MIN = 60000;
const NOW = new Date(2026, 9, 8, 12, 0, 0).getTime();

const grp = (id, extra = {}) => ({ id, label: "Müller", guests: 1, passengers: [{ name: "Anna Müller", weight: 70 }], createdTs: NOW - 30 * MIN, phone: "0171 1234567", smsOk: true, ...extra });
const ac = (backlog, extra = {}) => ({ id: "ac1", reg: "D-EICC", status: "frei", active: null, backlog, blocks: [], cycleMin: 40, cycleStartTs: null, ...extra });
const sms = (extra = {}) => ({ ...DEFAULT_SMS, auto: true, ...extra });

test("normalizePhone: deutsche Formate -> E.164, Unsinn -> null", () => {
  assert.equal(normalizePhone("0171 1234567"), "+491711234567");
  assert.equal(normalizePhone("0171/123-45 67"), "+491711234567");
  assert.equal(normalizePhone("0049 171 1234567"), "+491711234567");
  assert.equal(normalizePhone("+43 664 1234567"), "+436641234567");
  assert.equal(normalizePhone("1711234567"), null);
  assert.equal(normalizePhone("01x"), null);
  assert.equal(normalizePhone(""), null);
  assert.equal(normalizePhone(undefined), null);
  assert.equal(normalizePhone("+0171234567"), null);
});

test("maskPhone wiederholt die Nummer nicht vollständig", () => {
  assert.equal(maskPhone("+491711234567"), "+49171…567");
});

test("Absender: max. 11 Zeichen alphanumerisch", () => {
  assert.ok(isValidSender("Akaflieg"));
  assert.ok(!isValidSender("Akaflieg Freiburg"));
  assert.ok(!isValidSender("Aka-flieg"));
});

test("fillTemplate ersetzt bekannte Platzhalter, lässt fehlende stehen", () => {
  assert.equal(fillTemplate("Hi {name}, {flugzeug} um {zeit} ({minuten}) {x}", { name: "A", flugzeug: "D-E", zeit: "12:10", minuten: 10 }), "Hi A, D-E um 12:10 (10) {x}");
  assert.equal(fillTemplate("{name}", {}), "{name}");
});

test("smsParts: GSM inkl. Umlaute, Unicode, Mehrteiler", () => {
  assert.deepEqual(smsParts("Grüße äöü ß"), { chars: 11, parts: 1, unicode: false, limit: 160 });
  assert.equal(smsParts("a".repeat(160)).parts, 1);
  assert.equal(smsParts("a".repeat(161)).parts, 2);
  assert.equal(smsParts("€").chars, 2);
  const u = smsParts("Hallo ✈");
  assert.equal(u.unicode, true);
  assert.equal(u.parts, 1);
  assert.equal(smsParts("✈".repeat(71)).parts, 2);
});

test("Regel 'vorher': feuert erst innerhalb von X Minuten vor der berechneten Slotzeit", () => {
  // Flieger im Umlauf seit 25 min -> erster Backlog-Slot in 15 min
  const fleet = [ac([grp("g1")], { status: "luft", active: { id: "a" }, cycleStartTs: NOW - 25 * MIN })];
  assert.equal(slotTimes(fleet[0], NOW).backlogStarts[0], NOW + 15 * MIN);
  assert.equal(dueSms(fleet, sms(), {}, NOW).length, 0);
  const due = dueSms(fleet, sms(), {}, NOW + 6 * MIN);
  assert.equal(due.length, 1);
  assert.equal(due[0].to, "+491711234567");
  assert.equal(due[0].rule.id, "r-vorher-10");
  assert.match(due[0].text, /Müller.*D-EICC.*9 Min/);
});

test("Regel feuert höchstens einmal pro Buchung, Test und echt getrennt", () => {
  const fleet = [ac([grp("g1")])];
  const log = { g1: [{ ruleId: "r-vorher-10", test: true, status: "test", slotTs: NOW, ts: NOW }] };
  assert.equal(dueSms(fleet, sms({ dryRun: true }), log, NOW).length, 0);
  assert.equal(dueSms(fleet, sms({ dryRun: false }), log, NOW).length, 1);
});

test("Keine Auto-SMS ohne Häkchen, ohne gültige Nummer, bei Auto aus oder inaktiver Regel", () => {
  assert.equal(dueSms([ac([grp("g1", { smsOk: false })])], sms(), {}, NOW).length, 0);
  assert.equal(dueSms([ac([grp("g1", { phone: "123" })])], sms(), {}, NOW).length, 0);
  assert.equal(dueSms([ac([grp("g1")])], sms({ auto: false }), {}, NOW).length, 0);
  const rules = DEFAULT_SMS.rules.map((r) => ({ ...r, active: false }));
  assert.equal(dueSms([ac([grp("g1")])], sms({ rules }), {}, NOW).length, 0);
});

test("Regel 'Verschiebung': nur nach vorheriger SMS und erst ab mehr als Y Minuten", () => {
  const shift = { id: "s", name: "Verschoben", type: "shift", minutes: 15, active: true, text: "Neue Zeit {zeit}, +{minuten} Min" };
  const cfg = sms({ rules: [shift] });
  const fleet = [ac([grp("g1")])]; // Slot = jetzt
  assert.equal(dueSms(fleet, cfg, {}, NOW).length, 0, "ohne vorherige SMS nichts");
  const log = (slot) => ({ g1: [{ ruleId: "r-vorher-10", test: true, status: "test", slotTs: slot, ts: NOW - 5 * MIN }] });
  assert.equal(dueSms(fleet, cfg, log(NOW - 15 * MIN), NOW).length, 0, "genau Y ist nicht mehr als Y");
  const due = dueSms(fleet, cfg, log(NOW - 20 * MIN), NOW);
  assert.equal(due.length, 1);
  assert.match(due[0].text, /\+20 Min/);
});

test("Aktive Gruppen (Briefing/Luft) bekommen keine Auto-SMS, sind aber manuell auffindbar", () => {
  const fleet = [ac([], { status: "briefing", active: grp("g1", { briefingTs: NOW }), cycleStartTs: NOW })];
  assert.equal(dueSms(fleet, sms(), {}, NOW).length, 0);
  assert.equal(findBooking(fleet, "g1", NOW).where, "active");
});

test("purgeSmsData löscht Nummern und Protokoll vom Vortag, lässt heutige stehen", () => {
  const cutoff = NOW - 12 * 60 * MIN; // heute 00:00
  const alt = grp("alt", { createdTs: cutoff - MIN });
  const neu = grp("neu");
  const fleet = [ac([alt, neu])];
  const log = { alt: [{ ts: cutoff - MIN }], neu: [{ ts: cutoff - MIN }, { ts: NOW }] };
  const r = purgeSmsData(fleet, log, cutoff);
  assert.ok(r.changed);
  assert.equal(r.fleet[0].backlog[0].phone, undefined);
  assert.equal("smsOk" in r.fleet[0].backlog[0], false);
  assert.equal(r.fleet[0].backlog[1].phone, "0171 1234567");
  assert.deepEqual(r.smsLog, { neu: [{ ts: NOW }] });
  const again = purgeSmsData(r.fleet, r.smsLog, cutoff);
  assert.equal(again.changed, false);
  assert.equal(again.fleet, r.fleet);
});

test("Config-Aktionen: Regeln/Vorlagen anlegen, ändern, löschen; Altbestand ohne sms", () => {
  let c = { title: "x" }; // ältere board.json ohne sms
  assert.deepEqual(smsConfig(c).rules, DEFAULT_SMS.rules);
  c = applyConfig(c, { type: "setSms", patch: { auto: 1, dryRun: false, sender: "Test", rules: [] } });
  assert.equal(c.sms.auto, true);
  assert.equal(c.sms.dryRun, false);
  assert.equal(c.sms.rules.length, 1, "setSms fasst Regeln nicht an");
  c = applyConfig(c, { type: "saveSmsRule", rule: { id: "n", type: "shift", minutes: 20, active: true, text: "t" } });
  assert.equal(c.sms.rules.length, 2);
  c = applyConfig(c, { type: "saveSmsRule", rule: { id: "n", type: "shift", minutes: 30, active: false, text: "t" } });
  assert.equal(c.sms.rules.find((r) => r.id === "n").minutes, 30);
  c = applyConfig(c, { type: "removeSmsRule", ruleId: "n" });
  assert.equal(c.sms.rules.length, 1);
  c = applyConfig(c, { type: "saveSmsTemplate", template: { id: "tt", name: "x", text: "y" } });
  c = applyConfig(c, { type: "removeSmsTemplate", templateId: "t-briefing" });
  assert.deepEqual(c.sms.templates.map((t) => t.id), ["t-verspaetung", "tt"]);
  assert.equal(c.title, "x");
  assert.equal(applyConfig(DEFAULT_CONFIG, { type: "saveSmsRule" }), DEFAULT_CONFIG);
});

test("sendSms im Testmodus macht keinen API-Call", async () => {
  let called = false;
  const r = await sendSms({ to: "+491711234567", text: "Hallo", sender: "Akaflieg", dryRun: true }, async () => { called = true; });
  assert.equal(r.status, "test");
  assert.equal(called, false);
});

test("sendSms echt: Request laut LOX24-Doku, Token nur im Header", async () => {
  const prev = process.env.LOX24_API_TOKEN;
  process.env.LOX24_API_TOKEN = "123:geheim";
  try {
    let req;
    const r = await sendSms({ to: "+491711234567", text: "Hallo ✈", sender: "Akaflieg", callbackData: "g1", dryRun: false },
      async (url, opts) => { req = { url, opts }; return { status: 201, ok: true, json: async () => ({ uuid: "u-1" }) }; });
    assert.equal(r.status, "sent");
    assert.equal(r.providerId, "u-1");
    assert.equal(req.url, "https://api.lox24.eu/sms");
    assert.equal(req.opts.headers["X-LOX24-AUTH-TOKEN"], "123:geheim");
    const body = JSON.parse(req.opts.body);
    assert.deepEqual(body, { sender_id: "Akaflieg", phone: "+491711234567", text: "Hallo ✈", service_code: "direct", is_unicode: true, callback_data: "g1" });
    assert.ok(!req.opts.body.includes("geheim"));

    const err = await sendSms({ to: "+491711234567", text: "x", sender: "Akaflieg", dryRun: false },
      async () => ({ status: 402, ok: false, json: async () => ({ detail: "no credit" }) }));
    assert.equal(err.status, "error");
    assert.match(err.error, /402.*no credit/);
    assert.ok(!err.error.includes("geheim"));
  } finally {
    if (prev === undefined) delete process.env.LOX24_API_TOKEN; else process.env.LOX24_API_TOKEN = prev;
  }
});

test("sendSms echt ohne Token: kein Versand, klare Meldung", async () => {
  const prev = process.env.LOX24_API_TOKEN;
  delete process.env.LOX24_API_TOKEN;
  let called = false;
  const r = await sendSms({ to: "+491711234567", text: "x", sender: "Akaflieg", dryRun: false }, async () => { called = true; });
  if (prev !== undefined) process.env.LOX24_API_TOKEN = prev;
  assert.equal(r.status, "error");
  assert.match(r.error, /LOX24_API_TOKEN fehlt/);
  assert.equal(called, false);
});
