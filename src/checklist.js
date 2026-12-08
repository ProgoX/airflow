/* ================================================================== *
 *  checklist.js  ·  Admin-Checkliste für den Veranstaltungstag
 *  Reine Logik, geteilt zwischen Browser und Server.
 *  Punkte der Art "auto" prüft Airflow selbst (live), "hand" hakt der
 *  Admin ab, "both" braucht beides. Die Häkchen von Hand gelten nur für
 *  den Tag, an dem sie gesetzt wurden – am nächsten Morgen ist die
 *  Liste wieder offen.
 *  Gespeichert in state.checklist = { date: "YYYY-MM-DD", done: { [id]: { by, ts } } }
 * ================================================================== */
import { wbComplete, smsConfig } from "./boardLogic.js";
import { startOfDay } from "./smsLogic.js";

export const CHECKLIST = [
  { title: "System & Grunddaten", items: [
    { id: "clean", kind: "auto", label: "Board ist leer – keine Buchungen oder Flüge vom Vortag (Tagesabschluss gemacht)" },
    { id: "event", kind: "auto", label: "Veranstaltungsname gesetzt (steht in der Haftungserklärung auf dem Beladeplan)" },
    { id: "privacy", kind: "auto", label: "Datenschutzseite ausgefüllt (Verantwortlicher, Kontakt-E-Mail)" },
    { id: "version", kind: "hand", label: "Aktuelle Version auf dem Server eingespielt (Versionsnummer in der Fußzeile geprüft)" },
  ] },
  { title: "Flotte", items: [
    { id: "fleet", kind: "both", label: "Nur die heute fliegenden Flieger im Board, keine Beispiel-Flieger" },
    { id: "wb", kind: "auto", label: "W&B bei jedem Flieger vollständig" },
    { id: "pilot", kind: "auto", label: "Pilot (Name und Rufnummer) bei jedem Flieger eingetragen" },
    { id: "times", kind: "hand", label: "Umlaufzeit und Flugdauer für heute geprüft" },
    { id: "color", kind: "auto", label: "Farbe / Abstellplatz je Flieger zugewiesen" },
    { id: "blocks", kind: "hand", label: "Geplante Sperrzeiten eingetragen (Tankstopps, Pausen, Pilotenwechsel)" },
  ] },
  { title: "Helfer & Geräte", items: [
    { id: "users", kind: "hand", label: "Konten für alle Helfer angelegt, Rollen richtig, Zugangsdaten verteilt" },
    { id: "rights", kind: "hand", label: "Rechte-Tabelle geprüft" },
    { id: "printmode", kind: "auto", label: "Druckmodus gewählt – bei „Druckstation“ ist das Druckgerät online" },
    { id: "testprint", kind: "hand", label: "Testdruck Beladeplan erfolgreich" },
    { id: "tablets", kind: "hand", label: "Tablets geladen und angemeldet (Kasse, Groundcrew, Spotter)" },
  ] },
  { title: "Gäste-Benachrichtigung", items: [
    { id: "wa", kind: "auto", label: "WhatsApp verbunden und eingeschaltet" },
    { id: "sms", kind: "both", label: "SMS bewusst entschieden – wenn an: Testmodus aus, Guthaben bei LOX24 geprüft" },
    { id: "rules", kind: "both", label: "Mindestens eine Erinnerungsregel aktiv, Texte geprüft" },
    { id: "waqr", kind: "hand", label: "WhatsApp-QR-Schild gedruckt und am Stand ausgehängt" },
    { id: "status", kind: "hand", label: "Gäste-Statusseite an und QR-Code ausgehängt (falls genutzt)" },
  ] },
  { title: "Probelauf", items: [
    { id: "dryrun", kind: "hand", label: "Testbuchung komplett durchgespielt (Buchen → Holen → Druck → Start → Landung) und wieder gelöscht" },
    { id: "watest", kind: "hand", label: "WhatsApp-Test vom eigenen Handy (Startnachricht → Ticket → Antwort kommt)" },
  ] },
];
export const CHECKLIST_ITEMS = CHECKLIST.flatMap((s) => s.items);
const BY_ID = Object.fromEntries(CHECKLIST_ITEMS.map((i) => [i.id, i]));
export const isManualItem = (id) => !!BY_ID[id] && BY_ID[id].kind !== "auto";

/* Datum in Ortszeit (Server läuft mit TZ=Europe/Berlin). */
export function dayKey(nowMs) {
  const d = new Date(nowMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* Häkchen von heute (ältere zählen nicht mehr). */
export function manualDone(checklist, nowMs) {
  if (!checklist || checklist.date !== dayKey(nowMs) || !checklist.done || typeof checklist.done !== "object") return {};
  return checklist.done;
}

/* Häkchen setzen/entfernen. Liefert den neuen Stand oder null bei ungültiger id. */
export function setManual(checklist, id, on, by, nowMs) {
  if (!isManualItem(id)) return null;
  const done = { ...manualDone(checklist, nowMs) };
  if (on) done[id] = { by: String(by || "").slice(0, 60), ts: nowMs };
  else delete done[id];
  return { date: dayKey(nowMs), done };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const regs = (list) => list.map((a) => a.reg || "?").join(", ");

/* Live-Prüfungen. Liefert { [id]: { ok, info } } für Punkte mit Auto-Anteil
   und { info } als reinen Hinweis für manche Hand-Punkte. */
export function autoChecks({ fleet, config, smsStatus, stationOnline, now }) {
  const fl = (fleet || []).filter(Boolean);
  const cfg = config || {};
  const sod = startOfDay(now);
  const out = {};

  const oldGroups = fl.flatMap((ac) => [ac.active, ac.next, ...(ac.backlog || [])]).filter((g) => g && (g.createdTs || 0) < sod);
  const oldFlights = fl.flatMap((ac) => ac.flightLog || []).filter((e) => e && (e.landTs || e.takeoffTs || 0) < sod);
  out.clean = oldGroups.length || oldFlights.length
    ? { ok: false, info: `Noch vom Vortag: ${plural(oldGroups.length, "Buchung", "Buchungen")}, ${plural(oldFlights.length, "Flug", "Flüge")} – Tagesabschluss machen.` }
    : { ok: true };

  out.event = String(cfg.eventName || "").trim() ? { ok: true, info: cfg.eventName } : { ok: false, info: "Flotte & Einstellungen → Anzeige & Texte" };
  const priv = [!String(cfg.privacyController || "").trim() && "Verantwortlicher", !String(cfg.privacyEmail || "").trim() && "E-Mail"].filter(Boolean);
  out.privacy = priv.length ? { ok: false, info: `Fehlt: ${priv.join(", ")}` } : { ok: true };

  const ex = fl.filter((a) => a.example);
  out.fleet = !fl.length ? { ok: false, info: "Keine Flieger angelegt." }
    : ex.length ? { ok: false, info: `Beispiel-Flieger: ${regs(ex)}` }
    : { ok: true, info: `${plural(fl.length, "Flieger", "Flieger")}: ${regs(fl)}` };
  const noWb = fl.filter((a) => !wbComplete(a.wb));
  out.wb = !fl.length ? { ok: false } : noWb.length ? { ok: false, info: `Unvollständig: ${regs(noWb)}` } : { ok: true };
  const noPilot = fl.filter((a) => !String(a.pilotName || "").trim() || !String(a.pilotPhone || "").trim());
  out.pilot = !fl.length ? { ok: false } : noPilot.length ? { ok: false, info: `Fehlt bei: ${regs(noPilot)}` } : { ok: true };
  const noColor = fl.filter((a) => !a.color);
  out.color = !fl.length ? { ok: false } : noColor.length ? { ok: false, info: `Ohne Farbe: ${regs(noColor)}` } : { ok: true };
  out.times = { info: fl.map((a) => `${a.reg}: ${a.cycleMin || 40}/${a.flightMin || 20} min`).join(" · ") };

  out.printmode = cfg.printMode === "station"
    ? (stationOnline ? { ok: true, info: "Druckstation online" } : { ok: false, info: "Druckstation ist nicht verbunden." })
    : { ok: true, info: "Druck auf dem eigenen Gerät" };

  const sms = smsConfig(cfg);
  const st = smsStatus || {};
  const waReady = !!(st.wa && st.wa.configured);
  out.wa = !waReady ? { ok: false, info: "WhatsApp ist auf dem Server nicht eingerichtet." }
    : sms.whatsapp === false ? { ok: false, info: "WhatsApp ist in den SMS-Einstellungen ausgeschaltet." }
    : { ok: true, info: st.wa.number ? `Nummer ${st.wa.number}` : undefined };
  out.sms = !sms.auto ? { ok: true, info: "SMS ist aus." }
    : !st.tokenConfigured ? { ok: false, info: "SMS an, aber kein LOX24-Token auf dem Server." }
    : sms.dryRun ? { ok: false, info: "SMS an, aber Testmodus aktiv." }
    : { ok: true, info: "SMS an (scharf)." };
  const active = (sms.rules || []).filter((r) => r && r.active);
  out.rules = active.length ? { ok: true, info: plural(active.length, "aktive Regel", "aktive Regeln") } : { ok: false, info: "Keine aktive Regel." };
  out.status = { info: cfg.guestStatus ? "Statusseite ist an." : "Statusseite ist aus." };
  return out;
}

/* Gesamtauswertung für Anzeige und Badge. */
export function evaluateChecklist({ checklist, ...ctx }) {
  const auto = autoChecks(ctx);
  const manual = manualDone(checklist, ctx.now);
  const sections = CHECKLIST.map((s) => ({
    title: s.title,
    items: s.items.map((it) => {
      const a = auto[it.id] || {};
      const m = manual[it.id] || null;
      const autoOk = it.kind === "hand" ? true : !!a.ok;
      const handOk = it.kind === "auto" ? true : !!m;
      return { ...it, autoOk, handOk, manual: m, info: a.info, done: autoOk && handOk };
    }),
  }));
  const all = sections.flatMap((s) => s.items);
  const done = all.filter((i) => i.done).length;
  return { sections, done, total: all.length, complete: done === all.length };
}
