/* ================================================================== *
 *  smsLogic.js  ·  geteilt zwischen Browser-Client und Server
 *  Reine Funktionen rund um die SMS-Benachrichtigung: Nummern
 *  normalisieren, Platzhalter füllen, SMS-Teile zählen und prüfen,
 *  welche automatische Regel bei welcher Buchung fällig ist. Kein
 *  Netz, kein Token – der Versand selbst steckt in server/sms.js.
 * ================================================================== */
import { slotTimes } from "./boardLogic.js";

export const SMS_PLACEHOLDERS = ["{name}", "{zeit}", "{flugzeug}", "{minuten}"];
export const SMS_TZ = "Europe/Berlin";

/* ---- Telefonnummer -> E.164 (oder null, wenn unbrauchbar) ----
   0171 1234567 -> +491711234567 · 0049… -> +49… · +43… bleibt.
   Alles ohne führende 0 / 00 / + wird abgelehnt statt geraten. */
export function normalizePhone(raw) {
  if (typeof raw !== "string") return null;
  let s = raw.trim().replace(/[\s\-/().]/g, "");
  if (!s) return null;
  if (s.startsWith("00")) s = "+" + s.slice(2);
  else if (s.startsWith("0")) s = "+49" + s.slice(1);
  if (!/^\+[1-9]\d{6,14}$/.test(s)) return null;
  return s;
}

/* Für Protokoll und Anzeige: Nummer nicht vollständig wiederholen. */
export const maskPhone = (e164) => (e164 && e164.length > 7 ? e164.slice(0, 6) + "…" + e164.slice(-3) : "…");

/* ---- Absender: LOX24 erlaubt max. 11 Zeichen [A-Za-z0-9 ] oder eine Nummer ---- */
export const SENDER_RE = /^(\+?[1-9]\d{0,14}|[a-zA-Z0-9 ]{1,11})$/;
export const isValidSender = (s) => typeof s === "string" && SENDER_RE.test(s.trim());

/* ---- Platzhalter ---- */
export function fillTemplate(text, vars) {
  return String(text || "").replace(/\{(name|zeit|flugzeug|minuten)\}/g, (m, k) =>
    vars && vars[k] != null && vars[k] !== "" ? String(vars[k]) : m);
}

/* Uhrzeit immer in deutscher Ortszeit – unabhängig von der Zeitzone des
   Servers (Hetzner läuft ggf. auf UTC). */
export function fmtClock(ms) {
  if (ms == null) return "";
  try {
    return new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: SMS_TZ });
  } catch (_) {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

export function groupName(g) {
  if (!g) return "";
  const first = Array.isArray(g.passengers) && g.passengers[0] && g.passengers[0].name;
  return (g.label || g.name || first || "").trim();
}

/* Anrede in SMS/WhatsApp: die Namen der Gäste, nicht der „Name der
   Buchung“ – dort steht oft etwas Internes (z. B. „Gutschein Firma X“).
   „Anna“, „Anna und Ben“, „Anna, Ben und Carla“. Platzhalter wie „Gast 2“
   zählen nicht; ohne echte Namen bleibt es beim Namen der Buchung. */
export function guestNames(g) {
  if (!g) return "";
  const ps = Array.isArray(g.passengers) ? g.passengers : [];
  const names = ps.map((p) => String((p && p.name) || "").trim()).filter((n) => n && !/^Gast \d+$/.test(n));
  if (!names.length) return groupName(g);
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} und ${names[names.length - 1]}`;
}

/* minuten: bei Regeln „X vorher" die Minuten bis zum Slot, bei
   „Verschiebung" die Verschiebung. Ohne Angabe: Minuten bis zum Slot. */
export function templateVars(ac, g, slotTs, nowMs, minuten) {
  const bis = slotTs != null ? Math.max(0, Math.round((slotTs - nowMs) / 60000)) : "";
  return {
    name: guestNames(g) || "Fluggast",
    zeit: fmtClock(slotTs),
    flugzeug: (ac && ac.reg) || "",
    minuten: minuten != null ? minuten : bis,
  };
}

/* ---- Zeichen & SMS-Teile (GSM 03.38 vs. Unicode) ---- */
const GSM_BASIC = "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXT = "^{}\\[~]|€\f";
export function smsParts(text) {
  const t = String(text || "");
  let gsm = true, units = 0;
  for (const ch of t) {
    if (GSM_BASIC.includes(ch)) units += 1;
    else if (GSM_EXT.includes(ch)) units += 2;
    else { gsm = false; break; }
  }
  if (gsm) {
    const parts = units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153);
    return { chars: units, parts, unicode: false, limit: parts <= 1 ? 160 : parts * 153 };
  }
  const n = [...t].length;
  const parts = n <= 70 ? 1 : Math.ceil(n / 67);
  return { chars: n, parts, unicode: true, limit: parts <= 1 ? 70 : parts * 67 };
}

/* ---- Buchungen samt aktuell berechneter Slotzeit ----
   Backlog: Startzeit laut slotTimes (dieselbe Rechnung wie das Board).
   Aktiv (Briefing/Luft): Beginn des Umlaufs. */
export function bookingsWithSlots(fleet, nowMs) {
  const out = [];
  for (const ac of fleet || []) {
    if (!ac) continue;
    if (ac.active) out.push({ ac, g: ac.active, where: "active", slotTs: ac.active.briefingTs || ac.cycleStartTs || null });
    if (ac.next) out.push({ ac, g: ac.next, where: "next", slotTs: ac.next.briefingTs || null });
    const { backlogStarts } = slotTimes(ac, nowMs);
    (ac.backlog || []).forEach((g, i) => { if (g) out.push({ ac, g, where: "backlog", slotTs: backlogStarts[i] != null ? backlogStarts[i] : null }); });
  }
  return out;
}
export const findBooking = (fleet, groupId, nowMs) =>
  bookingsWithSlots(fleet, nowMs).find((b) => b.g.id === groupId) || null;

/* Test- und Echtversand zählen getrennt: eine Test-SMS hat niemanden
   erreicht und darf die echte nach dem Umschalten nicht blockieren. */
const delivered = (e) => e && (e.status === "sent" || e.status === "test" || e.status === "pending");

/* ---- Welche automatischen SMS sind jetzt fällig? ----
   Nur wartende Buchungen (Backlog), nur mit Häkchen „SMS OK" und
   gültiger Nummer – oder mit offenem WhatsApp-Chat (waFor liefert die
   Chats zu einer Buchung; der Gast hat selbst geschrieben, das ist die
   Einwilligung). Jede Regel höchstens einmal pro Buchung, egal über
   welchen Kanal.
   Kanäle getrennt schaltbar: SMS über sms.auto, WhatsApp über
   sms.whatsapp (der Aufrufer liefert dann über waFor die offenen Chats).
   Offener WhatsApp-Chat geht vor, sonst SMS. Der Testmodus gilt nur für
   SMS – WhatsApp-Vermerke zählen deshalb immer als „schon gefeuert“. */
export function dueSms(fleet, sms, smsLog, nowMs, waFor = () => []) {
  if (!sms) return [];
  const smsOn = !!sms.auto;
  const waOn = sms.whatsapp !== false;
  if (!smsOn && !waOn) return [];
  const test = !!sms.dryRun;
  const rules = (sms.rules || []).filter((r) => r && r.active && r.id);
  if (!rules.length) return [];
  const due = [];
  for (const b of bookingsWithSlots(fleet, nowMs)) {
    if (b.where !== "backlog" || b.slotTs == null) continue;
    const wa = waOn ? (waFor(b.g.id) || []) : [];
    const to = !wa.length && smsOn && b.g.smsOk ? normalizePhone(b.g.phone) : null;
    if (!to && !wa.length) continue;
    const own = smsLog && Object.prototype.hasOwnProperty.call(smsLog, b.g.id) && Array.isArray(smsLog[b.g.id]);
    const log = (own ? smsLog[b.g.id] : []).filter((e) => e.channel === "wa" || !!e.test === test);
    for (const r of rules) {
      if (log.some((e) => e.ruleId === r.id)) continue;           // schon gefeuert
      const x = Math.max(0, Number(r.minutes) || 0);
      if (r.type === "before") {
        if (b.slotTs - nowMs > x * 60000) continue;
        due.push({ acId: b.ac.id, groupId: b.g.id, rule: r, to, wa, slotTs: b.slotTs,
          text: fillTemplate(r.text, templateVars(b.ac, b.g, b.slotTs, nowMs)) });
      } else if (r.type === "shift") {
        const ref = [...log].reverse().find((e) => delivered(e) && e.slotTs != null);
        if (!ref) continue;                                         // noch nichts rausgegangen
        const diff = Math.round(Math.abs(b.slotTs - ref.slotTs) / 60000);
        if (diff <= x) continue;
        due.push({ acId: b.ac.id, groupId: b.g.id, rule: r, to, wa, slotTs: b.slotTs,
          text: fillTemplate(r.text, templateVars(b.ac, b.g, b.slotTs, nowMs, diff)) });
      }
    }
  }
  return due;
}

/* ---- Datenschutz: am Folgetag Nummern und SMS-Protokoll löschen ----
   cutoffTs = heute 00:00 Ortszeit. Nummern an Buchungen von gestern
   oder früher fallen weg, ebenso Protokolleinträge vor dem Stichtag. */
export function purgeSmsData(fleet, smsLog, cutoffTs) {
  let changed = false;
  const strip = (g) => {
    if (!g || (!g.phone && !("smsOk" in g))) return g;
    if ((g.createdTs || 0) >= cutoffTs) return g;
    changed = true;
    const { phone, smsOk, ...rest } = g; // eslint-disable-line no-unused-vars
    return rest;
  };
  const newFleet = (fleet || []).map((ac) => {
    if (!ac) return ac;
    const active = strip(ac.active);
    const next = strip(ac.next);
    const backlog = (ac.backlog || []).map(strip);
    return active === ac.active && next === ac.next && backlog.every((g, i) => g === (ac.backlog || [])[i]) ? ac : { ...ac, active, ...(ac.next !== undefined ? { next } : {}), backlog };
  });
  const newLog = {};
  for (const [id, list] of Object.entries(smsLog || {})) {
    const keep = (list || []).filter((e) => e && e.ts >= cutoffTs);
    if (keep.length !== (list || []).length) changed = true;
    if (keep.length) newLog[id] = keep;
  }
  return { fleet: changed ? newFleet : fleet, smsLog: changed ? newLog : smsLog, changed };
}

export function startOfDay(nowMs) {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
