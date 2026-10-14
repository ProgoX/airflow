import { test } from "node:test";
import assert from "node:assert/strict";
import { base32Encode, base32Decode, hotp, verifyTotp, counterAt, newSecret, otpauthUri } from "../server/totp.js";
import { pruneAuditText, retentionDays } from "../server/auditRetention.js";
import { redactFleetForViewer } from "../src/boardLogic.js";

/* ---- TOTP: Testvektoren aus RFC 6238 (SHA1, Schlüssel "12345678901234567890") ---- */
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

test("Base32 hin und zurück, RFC-Schlüssel", () => {
  assert.equal(RFC_SECRET, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(base32Decode(RFC_SECRET).toString(), "12345678901234567890");
  assert.equal(base32Decode("gezd gnbv-gy3tqojq gezdgnbvgy3tqojq").toString(), "12345678901234567890");
  assert.throws(() => base32Decode("01!"));
});

test("TOTP-Codes entsprechen RFC 6238 (6 Stellen)", () => {
  for (const [sec, code] of [[59, "287082"], [1111111109, "081804"], [1234567890, "005924"], [2000000000, "279037"]]) {
    assert.equal(hotp(RFC_SECRET, counterAt(sec * 1000)), code, String(sec));
  }
});

test("verifyTotp: ±1 Takt Toleranz, falsche und alte Codes abgelehnt", () => {
  const t = 1234567890 * 1000;
  const k = counterAt(t);
  assert.equal(verifyTotp(RFC_SECRET, "005924", t), k);
  assert.equal(verifyTotp(RFC_SECRET, "005 924", t + 30000), k, "ein Takt später noch gültig");
  assert.equal(verifyTotp(RFC_SECRET, "005924", t + 90000), null, "drei Takte später ungültig");
  assert.equal(verifyTotp(RFC_SECRET, "123456", t), null);
  assert.equal(verifyTotp(RFC_SECRET, "abc", t), null);
  assert.equal(verifyTotp(RFC_SECRET, undefined, t), null);
  assert.equal(verifyTotp(RFC_SECRET, "005924", t, k), null, "derselbe Code nicht zweimal");
});

test("neues Geheimnis: 160 Bit, otpauth-Link für Authenticator-Apps", () => {
  const s = newSecret();
  assert.equal(base32Decode(s).length, 20);
  assert.notEqual(newSecret(), s);
  const uri = otpauthUri(s, "max.mueller");
  assert.match(uri, /^otpauth:\/\/totp\/Airflow%3Amax\.mueller\?secret=[A-Z2-7]+&issuer=Airflow&algorithm=SHA1&digits=6&period=30$/);
});

/* ---- Protokoll-Löschfrist ---- */
test("Protokoll: Einträge älter als die Frist fallen weg, Unlesbares bleibt", () => {
  const line = (iso, ev) => JSON.stringify({ ts: iso, event: ev });
  const text = [line("2026-08-01T10:00:00Z", "alt"), line("2026-10-10T10:00:00Z", "neu"), "kaputt{", ""].join("\n");
  const r = pruneAuditText(text, Date.parse("2026-09-14T00:00:00Z"));
  assert.equal(r.removed, 1);
  assert.equal(r.text, line("2026-10-10T10:00:00Z", "neu") + "\nkaputt{\n");
  assert.deepStrictEqual(pruneAuditText("", 0), { text: "", removed: 0 });
});

test("Löschfrist: Standard 30 Tage, per AUDIT_RETENTION_DAYS einstellbar", () => {
  assert.equal(retentionDays({}), 30);
  assert.equal(retentionDays({ AUDIT_RETENTION_DAYS: "7" }), 7);
  assert.equal(retentionDays({ AUDIT_RETENTION_DAYS: "0" }), 30);
  assert.equal(retentionDays({ AUDIT_RETENTION_DAYS: "abc" }), 30);
});

/* ---- Viewer sieht keine Gästedaten ---- */
test("Viewer-Stand enthält keine Namen, Tickets, Telefon, Gewichte", () => {
  const g = { id: "g1", label: "Familie Müller", ticket: "T-1, T-2", guests: 2, phone: "0171 1234567", smsOk: true, comment: "Geburtstag",
    passengers: [{ name: "Anna", ticket: "T-1", weight: 60 }], weights: [60], totalKg: 700, cg: 0.4, seating: [{ seat: "A", weight: 60 }],
    durationMin: 20, returnTime: "14:40", createdTs: 1, briefingTs: 2, boardedTs: 3, takeoffTs: 4 };
  const fleet = [{ id: "A", reg: "D-EICC", status: "luft", pilotName: "Max", pilotPhone: "0170", active: g, backlog: [{ ...g, id: "g2" }],
    flightLog: [{ ticket: "T-9", label: "Meier", guests: 1, landTs: 5 }], wb: { mtow: 1000 } }];
  const out = redactFleetForViewer(fleet);
  const json = JSON.stringify(out);
  for (const secret of ["Müller", "T-1", "0171", "Geburtstag", "Anna", "Max", "0170", "T-9", "Meier", "seating", "totalKg"]) {
    assert.ok(!json.includes(secret), secret);
  }
  assert.deepStrictEqual(out[0].active, { label: "Gruppe", id: "g1", guests: 2, durationMin: 20, returnTime: "14:40", createdTs: 1, briefingTs: 2, boardedTs: 3, takeoffTs: 4 });
  assert.equal(out[0].backlog[0].id, "g2");
  assert.deepStrictEqual(out[0].flightLog, [{ guests: 1, landTs: 5 }]);
  assert.equal(out[0].reg, "D-EICC");
  assert.equal(fleet[0].active.label, "Familie Müller", "Original bleibt unverändert");
});
