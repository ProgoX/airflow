/* ================================================================== *
 *  waLogic.js  ·  WhatsApp-Bot: reine Logik (ohne Netz, ohne Token)
 *  Ablauf: Der Gast schreibt zuerst („Ticket 1234“). Damit öffnet sich
 *  bei WhatsApp ein 24-Stunden-Fenster, in dem wir ihm frei antworten
 *  dürfen. Wir verknüpfen seinen Chat mit der Buchung (state.waLinks)
 *  und schicken Erinnerungen dann per WhatsApp statt per SMS.
 *  Der Versand selbst steckt in server/whatsapp.js.
 * ================================================================== */
import { normTicket, guestStatus, findGroupByTicket } from "./guestStatus.js";
import { fmtClock, maskPhone } from "./smsLogic.js";

/* WhatsApp erlaubt freie Nachrichten 24 h nach der letzten Nachricht des
   Gastes. Wir hören 30 min früher auf – Uhren und Verzögerungen. */
export const WA_WINDOW_MS = 24 * 3600 * 1000;
export const WA_SAFE_MS = WA_WINDOW_MS - 30 * 60 * 1000;
export const WA_MAX_LINKS_PER_CHAT = 10;

/* wa_id von Meta: nur Ziffern inkl. Ländervorwahl, ohne „+“. */
export const isWaId = (x) => typeof x === "string" && /^[1-9]\d{6,14}$/.test(x);
export const maskWa = (wa) => maskPhone("+" + wa);

/* ---- Eingehende Webhook-Nachricht von Meta zerlegen ----
   Liefert nur Textnachrichten (und Antworten auf Schaltflächen); Bilder,
   Sprachnachrichten usw. kommen als type "other". */
export function parseWebhook(body) {
  const out = [];
  if (!body || body.object !== "whatsapp_business_account" || !Array.isArray(body.entry)) return out;
  for (const e of body.entry) {
    for (const c of (e && Array.isArray(e.changes) ? e.changes : [])) {
      const v = c && c.value;
      if (!v || !Array.isArray(v.messages)) continue;
      for (const m of v.messages) {
        if (!m || !isWaId(m.from) || typeof m.id !== "string") continue;
        let text = null;
        if (m.type === "text" && m.text && typeof m.text.body === "string") text = m.text.body;
        else if (m.type === "button" && m.button && typeof m.button.text === "string") text = m.button.text;
        else if (m.type === "interactive" && m.interactive) {
          const r = m.interactive.button_reply || m.interactive.list_reply;
          if (r && typeof r.title === "string") text = r.title;
        }
        out.push({ id: m.id.slice(0, 200), from: m.from, type: text == null ? "other" : "text", text: text == null ? "" : text.slice(0, 500) });
      }
    }
  }
  return out;
}

/* ---- Was will der Gast? ---- */
const STOP_RE = /^\s*(stop|stopp|abmelden|abbestellen|ende)\s*[.!]?\s*$/i;
const STATUS_RE = /^\s*(status|stand|wann|\?+)\s*[.!?]?\s*$/i;
/* Vorausgefüllte Startnachricht hinter dem QR-Code: Der Gast muss nur
   noch auf „Senden“ tippen. Sie enthält keine Ziffern und landet deshalb
   bei der Begrüßung mit der Frage nach der Ticketnummer. */
export const WA_START_TEXT = "Hallo! Ich möchte über meinen Rundflug benachrichtigt werden.";

export function parseCommand(text) {
  const t = String(text || "");
  if (STOP_RE.test(t)) return { kind: "stop" };
  if (STATUS_RE.test(t)) return { kind: "status" };
  // Als Ticket zählt nur, was eine Ziffer enthält – sonst würde jedes Wort
  // („Hallo“, „Rundflug“ …) als unbekannte Ticketnummer beantwortet.
  const tokens = (t.match(/#?[A-Za-z0-9][A-Za-z0-9-]{0,19}/g) || [])
    .map(normTicket).filter((x) => x && /\d/.test(x));
  if (!tokens.length) return { kind: "help" };
  return { kind: "ticket", tickets: [...new Set(tokens)].slice(0, 10) };
}

/* ---- Verknüpfungen Chat ↔ Buchung ----
   waLinks: { [groupId]: [{ wa, ticket, linkedTs, lastInTs }] } */
export function linkWa(waLinks, groupId, wa, ticket, now) {
  const list = (waLinks && waLinks[groupId]) || [];
  const rest = list.filter((e) => e && e.wa !== wa);
  return { ...(waLinks || {}), [groupId]: [...rest, { wa, ticket: normTicket(ticket), linkedTs: now, lastInTs: now }] };
}

/* Jede Nachricht des Gastes verlängert das 24-h-Fenster für alle seine Buchungen. */
export function touchWa(waLinks, wa, now) {
  let changed = false;
  const out = {};
  for (const [gid, list] of Object.entries(waLinks || {})) {
    out[gid] = (list || []).map((e) => (e && e.wa === wa ? ((changed = true), { ...e, lastInTs: now }) : e));
  }
  return changed ? out : waLinks || {};
}

export function unlinkWa(waLinks, wa) {
  const out = {};
  let removed = 0;
  for (const [gid, list] of Object.entries(waLinks || {})) {
    const keep = (list || []).filter((e) => e && e.wa !== wa);
    removed += (list || []).length - keep.length;
    if (keep.length) out[gid] = keep;
  }
  return { waLinks: out, removed };
}

export const linksOfWa = (waLinks, wa) =>
  Object.entries(waLinks || {}).flatMap(([groupId, list]) => (list || []).filter((e) => e && e.wa === wa).map((e) => ({ groupId, ...e })));

/* Chats, an die wir jetzt noch frei schreiben dürfen. */
export const openWaIds = (waLinks, groupId, now) =>
  ((waLinks && Object.prototype.hasOwnProperty.call(waLinks, groupId) && Array.isArray(waLinks[groupId]) && waLinks[groupId]) || []).filter((e) => e && isWaId(e.wa) && now - (e.lastInTs || 0) < WA_SAFE_MS).map((e) => e.wa);

/* Für das Board: Nummer nur gekürzt, plus ob das Fenster noch offen ist. */
export function waLinksForClient(waLinks, now) {
  const out = {};
  for (const [gid, list] of Object.entries(waLinks || {})) {
    const l = (list || []).filter(Boolean).map((e) => ({ to: maskWa(e.wa), open: now - (e.lastInTs || 0) < WA_SAFE_MS, untilTs: (e.lastInTs || 0) + WA_WINDOW_MS }));
    if (l.length) out[gid] = l;
  }
  return out;
}

/* Datenschutz wie bei den Handynummern: am Folgetag weg. */
export function purgeWaLinks(waLinks, cutoffTs) {
  let changed = false;
  const out = {};
  for (const [gid, list] of Object.entries(waLinks || {})) {
    const keep = (list || []).filter((e) => e && (e.lastInTs || 0) >= cutoffTs);
    if (keep.length !== (list || []).length) changed = true;
    if (keep.length) out[gid] = keep;
  }
  return { waLinks: changed ? out : waLinks || {}, changed };
}

/* ---- Antworttexte ---- */
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function statusText(st, ticket) {
  const head = `Ticket ${ticket}: `;
  if (!st || !st.found) return `Zu Ticket ${ticket} finden wir gerade keine Buchung. Bitte prüfen Sie die Nummer oder fragen Sie am Rundflugstand nach.`;
  const ac = st.reg ? ` (${st.reg})` : "";
  if (st.state === "wartet") {
    if (st.paused) return `${head}Sie stehen auf der Warteliste${ac}. Der Flieger ist gerade außer Betrieb – bitte fragen Sie am Stand nach.`;
    const vor = st.ahead === 0 ? "Sie sind als Nächstes dran." : `Vor Ihnen: ${plural(st.ahead, "Gruppe", "Gruppen")}.`;
    const eta = st.etaTs ? ` Voraussichtlich gegen ${fmtClock(st.etaTs)} Uhr.` : "";
    return `${head}Sie stehen auf der Warteliste${ac}. ${vor}${eta} Bitte seien Sie 10 Minuten vorher am Rundflugstand.`;
  }
  if (st.state === "briefing") return `${head}Jetzt sind Sie dran! Bitte kommen Sie zum Rundflugstand.`;
  if (st.state === "luft") return `${head}Sie sind in der Luft${st.expectedLandTs ? ` – Landung gegen ${fmtClock(st.expectedLandTs)} Uhr` : ""}. Guten Flug!`;
  return `${head}Gelandet${st.landTs ? ` um ${fmtClock(st.landTs)} Uhr` : ""}. Wir hoffen, es hat Ihnen gefallen!`;
}

const OPTIONS = [
  "Was Sie uns schreiben können:",
  "• *Ihre Ticketnummer* (z. B. 1234) – Buchung anmelden; für weitere Tickets einfach noch eine Nummer schicken",
  "• *Status* – wann Sie dran sind",
  "• *Stopp* – keine Nachrichten mehr",
].join("\n");
export const HELP_TEXT = [
  "Hallo und willkommen bei den Rundflügen! ✈️",
  "",
  "Bitte schicken Sie uns jetzt die *Nummer von Ihrem Ticket*. Dann melden wir uns hier, kurz bevor Ihr Flug startet.",
  "",
  OPTIONS,
].join("\n");
export const DISABLED_TEXT = "Die Benachrichtigung per WhatsApp ist gerade nicht aktiv. Bitte fragen Sie direkt am Rundflugstand nach, wann Sie dran sind.";
export const STOP_TEXT ="Alles klar, Sie bekommen von uns keine Nachrichten mehr. Bei Fragen helfen wir gern am Rundflugstand.";
const LINKED_TAIL = "\n\nWir schreiben Ihnen hier, wenn es losgeht.\n\n" + OPTIONS;

/* ---- Eine eingehende Nachricht beantworten ----
   Reine Funktion: liefert die Antwort und die neuen Verknüpfungen;
   der Server versendet und speichert. */
export function handleIncoming({ fleet, waLinks, wa, text, now, enabled = true }) {
  let links = touchWa(waLinks, wa, now);
  const cmd = parseCommand(text);
  if (cmd.kind === "stop") {
    const r = unlinkWa(links, wa);
    return { reply: STOP_TEXT, waLinks: r.waLinks, event: "stop" };
  }
  // WhatsApp in den Einstellungen ausgeschaltet: nichts anmelden, nur Hinweis.
  if (!enabled) return { reply: DISABLED_TEXT, waLinks: links, event: "disabled" };
  if (cmd.kind === "status") {
    const mine = linksOfWa(links, wa);
    if (!mine.length) return { reply: HELP_TEXT, waLinks: links, event: "status-unlinked" };
    const seen = new Set();
    const lines = mine.filter((e) => e.ticket && !seen.has(e.ticket) && seen.add(e.ticket))
      .map((e) => statusText(guestStatus(fleet, e.ticket, now), e.ticket));
    return { reply: lines.join("\n\n") || HELP_TEXT, waLinks: links, event: "status" };
  }
  if (cmd.kind === "ticket") {
    for (const t of cmd.tickets) {
      const hit = findGroupByTicket(fleet, t);
      if (hit) {
        if (linksOfWa(links, wa).length >= WA_MAX_LINKS_PER_CHAT && !linksOfWa(links, wa).some((e) => e.groupId === hit.groupId)) {
          return { reply: "Sie haben schon sehr viele Tickets angemeldet. Bitte fragen Sie am Rundflugstand nach.", waLinks: links, event: "limit" };
        }
        links = linkWa(links, hit.groupId, wa, t, now);
        return { reply: `Danke! ${statusText(guestStatus(fleet, t, now), t)}${LINKED_TAIL}`, waLinks: links, event: "linked", groupId: hit.groupId };
      }
      const st = guestStatus(fleet, t, now);
      if (st.found) return { reply: statusText(st, t), waLinks: links, event: "status-landed" };
    }
    return { reply: `Zu dieser Nummer finden wir keine wartende Buchung. Bitte prüfen Sie die Nummer auf Ihrem Ticket und schicken Sie sie noch einmal – oder fragen Sie am Rundflugstand nach.`, waLinks: links, event: "notfound" };
  }
  return { reply: HELP_TEXT, waLinks: links, event: "help" };
}
