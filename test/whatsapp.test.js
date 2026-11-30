import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "crypto";
import { parseWebhook, parseCommand, handleIncoming, openWaIds, purgeWaLinks, waLinksForClient, linkWa, WA_SAFE_MS, WA_START_TEXT } from "../src/waLogic.js";
import { findGroupByTicket } from "../src/guestStatus.js";
import { dueSms } from "../src/smsLogic.js";
import { DEFAULT_SMS } from "../src/boardLogic.js";
import { sendWhatsApp, validSignature, verifyChallenge } from "../server/whatsapp.js";

const MIN = 60000;
const NOW = new Date(2026, 5, 20, 12, 0, 0).getTime();
const WA = "491711234567";
const grp = (id, tickets, extra = {}) => ({ id, label: "Familie Geheim", guests: tickets.length,
  passengers: tickets.map((t) => ({ id: "p" + t, name: "Erika Mustermann", weight: 70, ticket: t })), createdTs: NOW - 30 * MIN, ...extra });
const AC = (extra = {}) => ({ id: "A", reg: "D-EULL", type: "DA20", status: "frei", active: null, backlog: [], blocks: [], flightLog: [], cycleMin: 40, ...extra });

const hook = (messages) => ({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value: { messaging_product: "whatsapp", messages } }] }] });

describe("WhatsApp: Webhook zerlegen", () => {
  test("Textnachricht, Schaltfläche, Bild; Müll wird ignoriert", () => {
    const r = parseWebhook(hook([
      { id: "m1", from: WA, type: "text", text: { body: "Ticket 1234" } },
      { id: "m2", from: WA, type: "interactive", interactive: { button_reply: { title: "Status" } } },
      { id: "m3", from: WA, type: "image", image: {} },
      { id: "m4", from: "+49abc", type: "text", text: { body: "x" } },
      null,
    ]));
    assert.deepEqual(r.map((m) => [m.id, m.type, m.text]), [["m1", "text", "Ticket 1234"], ["m2", "text", "Status"], ["m3", "other", ""]]);
    assert.deepEqual(parseWebhook({ object: "page" }), []);
    assert.deepEqual(parseWebhook(null), []);
  });
  test("Status-Updates (ohne messages) ergeben nichts", () => {
    const b = { object: "whatsapp_business_account", entry: [{ changes: [{ value: { statuses: [{ id: "x", status: "read" }] } }] }] };
    assert.deepEqual(parseWebhook(b), []);
  });
});

describe("WhatsApp: Befehle", () => {
  test("Stopp, Status, Ticket, Hilfe", () => {
    assert.equal(parseCommand("Stopp").kind, "stop");
    assert.equal(parseCommand(" status? ").kind, "status");
    assert.deepEqual(parseCommand("Hallo, mein Ticket ist #A-12").tickets, ["a-12"]);
    assert.deepEqual(parseCommand("Ticket 1234").tickets, ["1234"]);
    assert.equal(parseCommand("Hallo").kind, "help");
    assert.equal(parseCommand("").kind, "help");
    assert.deepEqual(parseCommand("Meine Nummer: 4711 bitte").tickets, ["4711"]);
  });

  test("Startnachricht vom QR-Code → Begrüßung mit Frage nach Ticket und Optionen", () => {
    assert.equal(parseCommand(WA_START_TEXT).kind, "help");
    const r = handleIncoming({ fleet: [], waLinks: {}, wa: WA, text: WA_START_TEXT, now: NOW });
    assert.equal(r.event, "help");
    assert.match(r.reply, /Nummer von Ihrem Ticket/);
    assert.match(r.reply, /Status/);
    assert.match(r.reply, /Stopp/);
    assert.deepEqual(r.waLinks, {});
  });
});

describe("WhatsApp: Gast schreibt zuerst", () => {
  const fleet = [AC({ status: "luft", active: grp("ga", ["1"], { takeoffTs: NOW - 10 * MIN }), cycleStartTs: NOW - 20 * MIN,
    backlog: [grp("g1", ["3"]), grp("g2", ["4", "5"])], flightLog: [{ ticket: "9", guests: 1, landTs: NOW - 5 * MIN }] })];

  test("findGroupByTicket findet aktive und wartende Buchungen", () => {
    assert.deepEqual(findGroupByTicket(fleet, "#5"), { acId: "A", groupId: "g2", where: "backlog" });
    assert.equal(findGroupByTicket(fleet, "1").where, "active");
    assert.equal(findGroupByTicket(fleet, "9"), null);
  });

  test("Ticket verknüpft den Chat und antwortet mit dem Stand – ohne Namen", () => {
    const r = handleIncoming({ fleet, waLinks: {}, wa: WA, text: "Ticket 4", now: NOW });
    assert.equal(r.event, "linked");
    assert.equal(r.groupId, "g2");
    assert.equal(r.waLinks.g2[0].wa, WA);
    assert.match(r.reply, /Warteliste/);
    assert.match(r.reply, /Vor Ihnen: 2 Gruppen/);
    for (const v of ["Erika", "Mustermann", "Geheim"]) assert.ok(!r.reply.includes(v));
  });

  test("unbekanntes Ticket, gelandetes Ticket, Hilfe", () => {
    assert.equal(handleIncoming({ fleet, waLinks: {}, wa: WA, text: "Ticket 777", now: NOW }).event, "notfound");
    const l = handleIncoming({ fleet, waLinks: {}, wa: WA, text: "9", now: NOW });
    assert.equal(l.event, "status-landed");
    assert.match(l.reply, /Gelandet/);
    assert.equal(handleIncoming({ fleet, waLinks: {}, wa: WA, text: "Hallo", now: NOW }).event, "help");
  });

  test("Status nach Verknüpfung, Stopp löst die Verknüpfung", () => {
    const a = handleIncoming({ fleet, waLinks: {}, wa: WA, text: "3", now: NOW });
    const s = handleIncoming({ fleet, waLinks: a.waLinks, wa: WA, text: "Status", now: NOW + MIN });
    assert.equal(s.event, "status");
    assert.match(s.reply, /Ticket 3/);
    assert.equal(s.waLinks.g1[0].lastInTs, NOW + MIN); // Fenster verlängert
    const x = handleIncoming({ fleet, waLinks: s.waLinks, wa: WA, text: "stopp", now: NOW + 2 * MIN });
    assert.equal(x.event, "stop");
    assert.deepEqual(x.waLinks, {});
  });

  test("24-h-Fenster: nach Ablauf kein offener Chat mehr", () => {
    const links = linkWa({}, "g1", WA, "3", NOW);
    assert.deepEqual(openWaIds(links, "g1", NOW + MIN), [WA]);
    assert.deepEqual(openWaIds(links, "g1", NOW + WA_SAFE_MS + 1), []);
    const c = waLinksForClient(links, NOW);
    assert.equal(c.g1[0].to, "+49171…567");
    assert.equal(c.g1[0].open, true);
    assert.ok(!JSON.stringify(c).includes(WA));
  });

  test("Löschung am Folgetag", () => {
    const links = linkWa({}, "g1", WA, "3", NOW);
    assert.equal(purgeWaLinks(links, NOW - MIN).changed, false);
    const p = purgeWaLinks(links, NOW + MIN);
    assert.equal(p.changed, true);
    assert.deepEqual(p.waLinks, {});
  });
});

describe("WhatsApp: Erinnerungen über dieselben Regeln", () => {
  const sms = { ...DEFAULT_SMS, auto: true };
  const fleet = [AC({ status: "luft", active: { id: "a" }, cycleStartTs: NOW - 35 * MIN, backlog: [grp("g1", ["3"])] })];
  test("Buchung ohne Handynummer, aber mit WhatsApp-Chat ist fällig", () => {
    assert.equal(dueSms(fleet, sms, {}, NOW).length, 0);
    const due = dueSms(fleet, sms, {}, NOW, (gid) => (gid === "g1" ? [WA] : []));
    assert.equal(due.length, 1);
    assert.deepEqual(due[0].wa, [WA]);
    assert.equal(due[0].to, null);
  });
  test("schon per WhatsApp gefeuert → nicht noch einmal", () => {
    const first = dueSms(fleet, sms, {}, NOW, () => [WA]);
    assert.ok(first.length >= 1);
    const log = { g1: first.map((d) => ({ ruleId: d.rule.id, channel: "wa", status: "test", test: true, slotTs: d.slotTs })) };
    assert.equal(dueSms(fleet, sms, log, NOW, () => [WA]).length, 0);
  });
});

describe("WhatsApp: Server-Schnittstelle zu Meta", () => {
  test("Signaturprüfung", () => {
    const body = Buffer.from('{"a":1}');
    const sig = "sha256=" + createHmac("sha256", "geheim").update(body).digest("hex");
    assert.equal(validSignature(body, sig, "geheim"), true);
    assert.equal(validSignature(body, sig, "anders"), false);
    assert.equal(validSignature(Buffer.from('{"a":2}'), sig, "geheim"), false);
    assert.equal(validSignature(body, undefined, "geheim"), false);
    assert.equal(validSignature(body, "sha256=00", "geheim"), false);
    assert.equal(validSignature(body, sig, ""), false);
  });

  test("Webhook-Einrichtung: nur mit richtigem Verify-Token", () => {
    const old = process.env.WHATSAPP_VERIFY_TOKEN;
    process.env.WHATSAPP_VERIFY_TOKEN = "wort";
    try {
      assert.equal(verifyChallenge({ "hub.mode": "subscribe", "hub.verify_token": "wort", "hub.challenge": "123" }), "123");
      assert.equal(verifyChallenge({ "hub.mode": "subscribe", "hub.verify_token": "falsch", "hub.challenge": "123" }), null);
      assert.equal(verifyChallenge({ "hub.mode": "subscribe", "hub.verify_token": "wort", "hub.challenge": "<script>" }), null);
    } finally {
      if (old === undefined) delete process.env.WHATSAPP_VERIFY_TOKEN; else process.env.WHATSAPP_VERIFY_TOKEN = old;
    }
  });

  test("Versand: Testmodus ohne Netz, echter Aufruf mit Token im Header, Fehlertext ohne Token", async () => {
    const saved = { t: process.env.WHATSAPP_TOKEN, p: process.env.WHATSAPP_PHONE_NUMBER_ID };
    let calls = 0;
    const noNet = async () => { calls++; throw new Error("kein Netz erwartet"); };
    assert.equal((await sendWhatsApp({ to: WA, text: "Hi", dryRun: true }, noNet)).status, "test");
    assert.equal(calls, 0);
    process.env.WHATSAPP_TOKEN = "TOKEN-XYZ";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "12345";
    try {
      let req = null;
      const ok = async (url, opts) => { req = { url, opts }; return { ok: true, status: 200, json: async () => ({ messages: [{ id: "wamid.1" }] }) }; };
      const r = await sendWhatsApp({ to: WA, text: "Hallo", dryRun: false }, ok);
      assert.deepEqual(r, { status: "sent", providerId: "wamid.1" });
      assert.match(req.url, /\/12345\/messages$/);
      assert.equal(req.opts.headers.Authorization, "Bearer TOKEN-XYZ");
      assert.equal(JSON.parse(req.opts.body).to, WA);
      const bad = async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 131047, message: "Re-engagement" } }) });
      const e = await sendWhatsApp({ to: WA, text: "Hallo", dryRun: false }, bad);
      assert.equal(e.status, "error");
      assert.match(e.error, /24-h-Fenster/);
      assert.ok(!e.error.includes("TOKEN-XYZ"));
      assert.equal((await sendWhatsApp({ to: "+49 171", text: "x", dryRun: false }, ok)).status, "error");
    } finally {
      for (const [k, v] of [["WHATSAPP_TOKEN", saved.t], ["WHATSAPP_PHONE_NUMBER_ID", saved.p]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  });
});
