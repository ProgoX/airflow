/* ================================================================== *
 *  boardLogic.js  ·  geteilt zwischen Browser-Client und Server
 *  Eine einzige Quelle für Seed-Flotte und Zustandsänderungen, damit
 *  beide Seiten exakt gleich rechnen. Aktionen tragen ihre IDs/Zeiten
 *  bereits mit (clientseitig erzeugt) → deterministisch.
 * ================================================================== */
import { hmToMs, blockRanges, slotTimes, earliestTakeoffMs, expectedLandingMs, fixedBlockRanges, earlyBriefFromMs } from "./slots.js";
import { DEFAULT_GUEST_LINKS, guestLinksOk } from "./guestLinks.js";


export const uid = () => Math.random().toString(36).slice(2, 9);
export const seat = (name, arm) => ({ id: uid(), name, arm });

/* Neuer Flieger als Kopie eines bestehenden: Typ, W&B und Zeiten werden
   übernommen, alles Individuelle nicht (Kennzeichen, Pilot, Farbe,
   Buchungen, Sperren, Statistik). Sitze bekommen neue ids. */
export function duplicateAircraft(src, newId) {
  if (!src || typeof src !== "object") return null;
  const wb = src.wb && typeof src.wb === "object" ? JSON.parse(JSON.stringify(src.wb)) : {};
  if (Array.isArray(wb.seats)) wb.seats = wb.seats.map((s) => ({ ...s, id: uid() }));
  return {
    id: newId || uid(), reg: "D-", type: src.type || "", pilotName: "", pilotPhone: "",
    status: "frei", active: null, backlog: [], example: false,
    cycleMin: src.cycleMin, flightMin: src.flightMin, cycleStartTs: null, blocks: [],
    flights: 0, guestsFlown: 0, childrenFlown: 0, flightLog: [], wb,
  };
}

/* ---- Standardflotte Akaflieg Freiburg (W&B laut Wägebericht/POH) ---- */
export const DEFAULT_FLEET = [
  { reg: "D-KEWW", type: "Motorsegler (TMG)", wb: { mtow: 650, emptyW: 458.7, emptyArm: 2.25, pilotW: 75, pilotArm: 1.88, fuelW: 20, fuelArm: 2.85, seats: [seat("Gast (re)", 1.88)], cgFwd: 2.143, cgAft: 2.334, unit: "m" } },
  { reg: "D-EICC", type: "Robin DR 300", wb: { mtow: 1000, emptyW: 600.6, emptyArm: 0.391, pilotW: 80, pilotArm: 0.41, fuelW: 45, fuelArm: 1.12, seats: [seat("Vorne re", 0.41), seat("Hinten li", 1.19), seat("Hinten re", 1.19)], cgFwd: 0.376, cgAft: 0.564, unit: "m" } },
  { reg: "D-EULL", type: "Diamond DA20-A1", wb: { mtow: 730, emptyW: 523.6, emptyArm: 0.317, pilotW: 95, pilotArm: 0.143, fuelW: 55, fuelArm: 0.824, seats: [seat("Vorne re", 0.143)], cgFwd: 0.25, cgAft: 0.39, unit: "m" } },
  { reg: "D-EUMM", type: "Diamond DA20-A1", wb: { mtow: 730, emptyW: 523.4, emptyArm: 0.317, pilotW: 95, pilotArm: 0.143, fuelW: 45, fuelArm: 0.824, seats: [seat("Vorne re", 0.143)], cgFwd: 0.25, cgAft: 0.39, unit: "m" } },
  { reg: "F-HGBK", type: "Velis", wb: { mtow: 600, emptyW: 428, emptyArm: 0.27, pilotW: 95, pilotArm: 0.37, fuelW: 0, fuelArm: 0, seats: [seat("Vorne re", 0.37)], cgFwd: 0.269, cgAft: 0.336, unit: "m" } },
];

export const seedFleet = () =>
  DEFAULT_FLEET.map((f) => ({ id: uid(), example: false, status: "frei", active: null, backlog: [], cycleMin: 40, flightMin: 20, cycleStartTs: null, blocks: [], flights: 0, guestsFlown: 0, childrenFlown: 0, flightLog: [], ...f }));

/* ------------------------------------------------------------------ *
 *  Anzeige-Konfiguration (Titel, Untertitel, Copyright) – geteilt    *
 * ------------------------------------------------------------------ */
/* SMS-Einstellungen (LOX24). Testmodus ist ab Werk AN, Auto-SMS AUS:
   ohne bewusstes Umschalten geht nie eine echte SMS raus. Platzhalter
   siehe src/smsLogic.js. */
export const DEFAULT_SMS = {
  auto: false,        // SMS: automatisch nach Regeln senden
  dryRun: true,       // Testmodus – gilt nur für SMS (kostenpflichtig)
  whatsapp: true,     // WhatsApp: angemeldete Gäste bekommen die Regeln per WhatsApp (kostenlos)
  sender: "Akaflieg",
  rules: [
    { id: "r-vorher-10", name: "10 Min vorher", type: "before", minutes: 10, active: true,
      text: "Hallo {name}, Ihr Rundflug mit {flugzeug} startet in ca. {minuten} Min. (gegen {zeit} Uhr). Bitte kommen Sie zum Briefing-Punkt." },
  ],
  templates: [
    { id: "t-briefing", name: "Bitte zum Briefing", text: "Hallo {name}, bitte kommen Sie jetzt zum Briefing-Punkt. Ihr Flugzeug: {flugzeug}." },
    { id: "t-verspaetung", name: "Verspätung", text: "Hallo {name}, Ihr Rundflug verschiebt sich leider. Neue Zeit: ca. {zeit} Uhr ({flugzeug})." },
  ],
};

/* ------------------------------------------------------------------ *
 *  Rechte je Rolle – im Betrieb vom Admin änderbar (Benutzerverwaltung
 *  → Rechte). Ein Recht bündelt die Aktionen, die fachlich zusammen-
 *  gehören. Admin darf immer alles; Flotte/W&B, Benutzer, Tagesabschluss,
 *  Zurücksetzen und die Rechte selbst bleiben fest beim Admin.
 *  Die Standardbelegung entspricht genau den bisher festen Rechten.
 * ------------------------------------------------------------------ */
export const RIGHT_ROLES = ["dispatch", "groundcrew", "spotter", "kasse", "viewer"];
export const CAPABILITIES = [
  { key: "book",     label: "Buchen & Gäste bearbeiten",   hint: "Neue Buchung ins Backlog, dazubuchen, Gäste/Gruppen entfernen" },
  { key: "briefing", label: "Gäste ins Briefing holen",    hint: "„Gäste holen“, „Briefing →“, „Zurück in Backlog“ – zusammen mit „Buchen“ auch „Direkt: Briefing“ bei der Buchung" },
  { key: "board",    label: "Geboarded setzen",            hint: "Gäste sitzen im Flieger" },
  { key: "fly",      label: "Start & Landung melden",      hint: "„Gestartet“, „Gelandet“" },
  { key: "aus",      label: "Außer Betrieb setzen",        hint: "Flieger außer / wieder in Betrieb nehmen" },
  { key: "print",    label: "Beladeplan drucken",          hint: "Drucken über die Detail-Ansicht und beim Gäste holen" },
  { key: "move",     label: "Gruppen & Sitze umsetzen",    hint: "Gruppe auf anderen Flieger verschieben, Sitzverteilung ändern" },
  { key: "blocks",   label: "Sperrzeiten",                 hint: "Flieger zeitweise sperren, z. B. Tankstopp" },
  { key: "smsSend",  label: "SMS an Gäste senden",         hint: "Manuelle SMS an einer Buchung" },
  { key: "sms",      label: "SMS-Einstellungen",           hint: "Auto-SMS, Testmodus, Regeln, Vorlagen" },
  { key: "texts",    label: "Anzeige-Texte & Druck",       hint: "Titel, Untertitel, Veranstaltung, automatischer Druck" },
  { key: "message",  label: "Nachrichten an Helfer",       hint: "Push-Nachricht an alle oder bestimmte Rollen, mit Quittung" },
  { key: "guestlist", label: "Gästeliste & Ticketsuche",   hint: "Alle Namen und Ticketnummern des Tages durchsuchen (z. B. Ticket verloren)" },
];
export const DEFAULT_RIGHTS = {
  book:     ["dispatch", "kasse"],
  briefing: ["dispatch", "groundcrew"],
  board:    ["dispatch", "groundcrew"],
  fly:      ["dispatch", "spotter"],
  aus:      ["dispatch", "groundcrew"],
  print:    ["dispatch", "groundcrew", "kasse"],
  move:     ["dispatch"],
  blocks:   ["dispatch"],
  smsSend:  ["dispatch", "kasse"],
  sms:      ["dispatch"],
  texts:    ["dispatch"],
  message:  ["dispatch"],
  guestlist: ["dispatch", "groundcrew", "kasse"],
};
/* Welche Board-Aktion gehört zu welchem Recht. Was hier fehlt, darf nur
   der Admin (siehe ADMIN_ONLY_ACTIONS) – unbekannte Aktionen niemand. */
export const ACTION_CAP = {
  addBacklog: "book", startNow: "book", addPassenger: "book", removePassenger: "book", removeBacklog: "book",
  pullToBriefing: "briefing", cancelActive: "briefing", cancelNext: "briefing",
  board: "board", unboard: "board",
  takeoff: "fly", land: "fly", untakeoff: "fly", unland: "fly",
  toggleAus: "aus",
  moveGroup: "move", setSeating: "move", reorderBacklog: "move",
  addBlock: "blocks", removeBlock: "blocks",
  setConfig: "texts",
  setSms: "sms", saveSmsRule: "sms", removeSmsRule: "sms", saveSmsTemplate: "sms", removeSmsTemplate: "sms",
};
export const ADMIN_ONLY_ACTIONS = ["saveAircraft", "setFleetTimes", "createAircraft", "removeAircraft", "reset", "importFleet", "endOfDay", "setRights"];

/* Rechte-Tabelle immer vollständig und sauber: nur bekannte Rechte,
   nur konfigurierbare Rollen; fehlende Rechte nehmen den Standard. */
export const rightsConfig = (config) => {
  const r = (config && config.rights) || {};
  const out = {};
  for (const { key } of CAPABILITIES) {
    out[key] = Array.isArray(r[key]) ? RIGHT_ROLES.filter((x) => r[key].includes(x)) : [...DEFAULT_RIGHTS[key]];
  }
  return out;
};
export const can = (config, role, cap) => role === "admin" || rightsConfig(config)[cap]?.includes(role) === true;
/* „Direkt: Briefing“ bei der Buchung bucht UND holt die Gäste ins
   Briefing – dafür braucht es beide Rechte. Die Kasse (nur „Buchen“)
   legt damit nur ins Backlog; holen tut die Groundcrew. */
const EXTRA_CAPS = { startNow: ["briefing"] };
export function mayPerformAction(config, role, type) {
  if (role === "admin") return ADMIN_ONLY_ACTIONS.includes(type) || type in ACTION_CAP;
  const cap = ACTION_CAP[type];
  return !!cap && can(config, role, cap) && (EXTRA_CAPS[type] || []).every((c) => can(config, role, c));
}

/* Der Name der App steht fest und ist nicht über die Einstellungen änderbar. */
export const APP_TITLE = "Airflow";

export const DEFAULT_CONFIG = {
  title: APP_TITLE,
  subtitle: "Open Airport Freiburg",
  eventName: "",
  backlogWarn: 3,   // Info-Symbol, sobald so viele Gruppen an einem Flieger warten
  earlyBriefMin: 10, // nächste Gruppe schon briefen, so viele Minuten vor der geplanten Landung
  autoPrint: true,
  printMode: "local", // "local": auf dem eigenen Gerät · "station": an der Druckstation
  guestStatus: false, // öffentliche Gäste-Statusseite (/status) – standardmäßig aus
  guestLinks: DEFAULT_GUEST_LINKS, // Infos & Links auf der Gäste-Statusseite
  // Datenschutzseite (/datenschutz): Verantwortlicher (mehrzeilig), Kontakt, SMS-Dienstleister
  privacyController: "",
  privacyEmail: "",
  privacySmsProvider: "",
  sms: DEFAULT_SMS,
  rights: DEFAULT_RIGHTS,
};
/* Nur diese Felder ändert setConfig. Vorher wurde jeder Schlüssel
   übernommen – damit hätte, wer Anzeige-Texte ändern darf, auch die
   Rechte-Tabelle oder die SMS-Einstellungen überschreiben können. */
// "title" fehlt bewusst: der Titel ist fest (APP_TITLE) und wird ignoriert.
export const TEXT_CONFIG_KEYS = ["subtitle", "eventName", "autoPrint", "backlogWarn", "earlyBriefMin", "guestStatus", "guestLinks", "printMode", "privacyController", "privacyEmail", "privacySmsProvider"];
export const CONFIG_TEXT_MAX = 120;
export const PRIVACY_CONTROLLER_MAX = 400;
export const configValueOk = (k, v) => (k === "autoPrint" || k === "guestStatus" ? typeof v === "boolean"
  : k === "privacyController" ? typeof v === "string" && v.length <= PRIVACY_CONTROLLER_MAX
  : k === "privacyEmail" ? typeof v === "string" && (v === "" || /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i.test(v))
  : k === "guestLinks" ? guestLinksOk(v)
  : k === "printMode" ? v === "local" || v === "station"
  : k === "backlogWarn" ? Number.isInteger(v) && v >= 1 && v <= 50
  : k === "earlyBriefMin" ? Number.isInteger(v) && v >= 0 && v <= 60
  : typeof v === "string" && v.length <= CONFIG_TEXT_MAX);
/* Vorlauf fürs Briefen der nächsten Gruppe, während der Flieger fliegt (0 = erst ab geplanter Landung). */
export const earlyBriefMinOf = (config) => (config && Number.isInteger(config.earlyBriefMin) && config.earlyBriefMin >= 0 && config.earlyBriefMin <= 60 ? config.earlyBriefMin : DEFAULT_CONFIG.earlyBriefMin);
/* Darf jetzt die nächste Gruppe gebrieft werden (Flieger in der Luft)? */
export function canBriefNext(ac, nowMs, leadMin) {
  if (!ac || ac.status !== "luft" || !ac.active || ac.next || !(ac.backlog || []).length) return false;
  const from = earlyBriefFromMs(ac, leadMin);
  return from != null && Number.isFinite(nowMs) && nowMs >= from;
}

/* Ab wie vielen wartenden Gruppen ein Flieger als „voll“ markiert wird. */
export const backlogWarnOf = (config) => (config && Number.isInteger(config.backlogWarn) && config.backlogWarn >= 1 ? config.backlogWarn : DEFAULT_CONFIG.backlogWarn);

/* SMS-Konfiguration immer vollständig – eine ältere board.json oder ein
   Teil-Patch darf keine fehlenden Listen hinterlassen. */
export const smsConfig = (config) => {
  const s = (config && config.sms) || {};
  return {
    ...DEFAULT_SMS, ...s,
    rules: Array.isArray(s.rules) ? s.rules : DEFAULT_SMS.rules,
    templates: Array.isArray(s.templates) ? s.templates : DEFAULT_SMS.templates,
  };
};

export const CONFIG_ACTIONS = ["setConfig", "setSms", "saveSmsRule", "removeSmsRule", "saveSmsTemplate", "removeSmsTemplate", "setRights"];
export const isConfigAction = (t) => CONFIG_ACTIONS.includes(t);

/* Regel/Vorlage anlegen oder ersetzen (per id) bzw. entfernen. Eigene
   Aktionen statt setConfig mit der ganzen Liste: zwei Geräte, die
   gleichzeitig verschiedene Regeln bearbeiten, überschreiben sich nicht. */
const upsert = (list, item) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);
const withSms = (config, fn) => ({ ...config, sms: fn(smsConfig(config)) });

/* SMS-Regeln und -Vorlagen: dieselbe Textgrenze wie beim manuellen
   Versand (server.js SMS_TEXT_MAX), damit eine Regel nicht unbegrenzt
   viele SMS-Teile pro Buchung erzeugt. */
export const SMS_TEXT_LIMIT = 1530;
const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const shortStr = (v, max) => typeof v === "string" && v.length <= max;
const smsTextOk = (v) => typeof v === "string" && v.trim() !== "" && v.length <= SMS_TEXT_LIMIT;
export const smsRuleOk = (r) => isObj(r) && shortStr(r.id, 64) && r.id !== ""
  && (r.name == null || shortStr(r.name, 60))
  && (r.type === "before" || r.type === "shift")
  && Number.isFinite(r.minutes) && r.minutes >= 0 && r.minutes <= 24 * 60
  && (r.active == null || typeof r.active === "boolean")
  && smsTextOk(r.text);
const pickSmsRule = (r) => ({ id: r.id, name: r.name || "Regel", type: r.type, minutes: r.minutes, active: !!r.active, text: r.text });
export const smsTemplateOk = (t) => isObj(t) && shortStr(t.id, 64) && t.id !== ""
  && (t.name == null || shortStr(t.name, 60)) && smsTextOk(t.text);
const pickSmsTemplate = (t) => ({ id: t.id, name: t.name || "Vorlage", text: t.text });

export function applyConfig(config, a) {
  switch (a && a.type) {
    case "setConfig": {
      // Auch der Typ zählt: ein Objekt als Titel lässt Login-Seite und
      // Board beim Rendern abstürzen – für alle, dauerhaft.
      const p = a.patch || {};
      const patch = {};
      for (const k of TEXT_CONFIG_KEYS) if (k in p && configValueOk(k, p[k])) patch[k] = p[k];
      return { ...config, ...patch };
    }
    case "setRights": {
      // a.rights: { <recht>: [rollen] } – nur die genannten Rechte ändern sich.
      const cur = rightsConfig(config);
      const p = (a && a.rights) || {};
      for (const { key } of CAPABILITIES) {
        if (Array.isArray(p[key])) cur[key] = RIGHT_ROLES.filter((x) => p[key].includes(x));
      }
      return { ...config, rights: cur };
    }
    case "setSms": {
      // Nur die Allgemein-Felder; Regeln/Vorlagen laufen über eigene Aktionen.
      const p = a.patch || {};
      const patch = {};
      if ("auto" in p) patch.auto = !!p.auto;
      if ("dryRun" in p) patch.dryRun = !!p.dryRun;
      if ("whatsapp" in p) patch.whatsapp = !!p.whatsapp;
      if ("sender" in p) patch.sender = String(p.sender || "").slice(0, 15);
      return withSms(config, (s) => ({ ...s, ...patch }));
    }
    case "saveSmsRule":
      // Nur bekannte Felder mit passendem Typ speichern (siehe checkAction).
      return smsRuleOk(a.rule) ? withSms(config, (s) => ({ ...s, rules: upsert(s.rules, pickSmsRule(a.rule)) })) : config;
    case "removeSmsRule":
      return withSms(config, (s) => ({ ...s, rules: s.rules.filter((r) => r.id !== a.ruleId) }));
    case "saveSmsTemplate":
      return smsTemplateOk(a.template) ? withSms(config, (s) => ({ ...s, templates: upsert(s.templates, pickSmsTemplate(a.template)) })) : config;
    case "removeSmsTemplate":
      return withSms(config, (s) => ({ ...s, templates: s.templates.filter((t) => t.id !== a.templateId) }));
    default:
      return config;
  }
}

/* Slot-Zeiten (hmToMs, blockRanges, slotTimes) liegen in slots.js – Board,
   Auto-SMS und Gäste-Statusseite rechnen damit gleich. Hier re-exportiert,
   damit bestehende Importe aus boardLogic.js weiter funktionieren. */
export { hmToMs, blockRanges, slotTimes, earliestTakeoffMs, expectedLandingMs, fixedBlockRanges, earlyBriefFromMs };

// Nur feste Sperren: eine Sperre „nach der Landung“ wird erst mit der Landung aktiv.
export const activeBlock = (ac, nowMs) => fixedBlockRanges(ac, nowMs).find((b) => nowMs >= b.s && nowMs < b.e) || null;

/* Ein freier Flieger in einer laufenden Sperrzeit (z. B. Tanken) ist für
   die Dauer der Sperre inaktiv – wie „außer Betrieb“, nur von selbst
   wieder aktiv, sobald die Sperre endet. Kein „Gäste holen“ und kein
   „Direkt: Briefing“. Ins Backlog buchen und Dazubuchen geht – der Slot
   liegt dann hinter der Sperre und rückt vor, wenn sie wegfällt. */
export const isBlockedNow = (ac, nowMs) => !!ac && ac.status === "frei" && !ac.active && !!activeBlock(ac, nowMs);

/* Läuft ein Start jetzt in eine Sperre? -> Zeitpunkt, ab dem gestartet
   werden darf, sonst null. Eine Minute Toleranz für Uhrabweichungen. */
export function takeoffBlockedUntil(ac, nowMs) {
  if (!ac || !Number.isFinite(nowMs)) return null;
  const t = earliestTakeoffMs(ac, nowMs);
  return t > nowMs + 60000 ? t : null;
}

/* Zielt eine Aktion auf einen gerade gesperrten Flieger? (Server lehnt ab.)
   Backlog-Buchung, Dazubuchen und Verschieben in den Backlog bleiben
   erlaubt – das ist Planung für die Zeit nach der Sperre. */
export function blockedTarget(fleet, a, nowMs) {
  if (!a) return false;
  const byId = (id) => (fleet || []).find((x) => x && x.id === id);
  switch (a.type) {
    case "startNow": case "pullToBriefing":
      return isBlockedNow(byId(a.acId), nowMs);
    case "moveGroup":
      return a.toWhere === "active" && isBlockedNow(byId(a.toAcId), nowMs);
    case "takeoff": case "board":
      // Läuft der Flug in eine Sperre, wird erst danach geboardet (und gestartet).
      return !!takeoffBlockedUntil(byId(a.acId), nowMs);
    default:
      return false;
  }
}


/* ------------------------------------------------------------------ *
 *  Im W&B-Editor tatsächlich editierbare Felder eines Fliegers.
 *  saveAircraft übernimmt ausschließlich diese Schlüssel und merged sie
 *  in den Bestand – der Betriebszustand (status, active, backlog,
 *  blocks, cycleStartTs, flights, guestsFlown, childrenFlown,
 *  flightLog) bleibt unangetastet. Dieselbe Liste baut clientseitig die
 *  Payload in WBEditor.norm(), damit beide Seiten nicht auseinander-
 *  laufen; ein alter Tab mit Vollobjekt ist damit unschädlich.
 * ------------------------------------------------------------------ */
export const AIRCRAFT_EDITABLE_KEYS = ["reg", "type", "pilotName", "pilotPhone", "cycleMin", "flightMin", "example", "wb", "color"];

/* ------------------------------------------------------------------ *
 *  Umlaufzeit (Slot) und geplante Flugdauer je Flieger.
 *  Die Flugdauer muss immer kleiner als die Umlaufzeit sein – der Rest
 *  ist Zeit für Ein-/Aussteigen und Briefing. Alte Flieger ohne
 *  flightMin bekommen 20 min (bzw. knapp unter der Umlaufzeit).
 * ------------------------------------------------------------------ */
export const DEFAULT_CYCLE_MIN = 40;
export const DEFAULT_FLIGHT_MIN = 20;
export const CYCLE_MIN_MIN = 5;
export const CYCLE_MIN_MAX = 600;
export const cycleMinOf = (ac) => num(ac && ac.cycleMin) || DEFAULT_CYCLE_MIN;
export function flightMinOf(ac) {
  const c = cycleMinOf(ac);
  const f = num(ac && ac.flightMin);
  return f > 0 && f < c ? f : Math.max(1, Math.min(DEFAULT_FLIGHT_MIN, c - 1));
}
/* Fehlertext oder null. Beide Werte ganze Minuten. */
export function timesError(cycleMin, flightMin) {
  const c = Number(cycleMin), f = Number(flightMin);
  if (!Number.isInteger(c) || c < CYCLE_MIN_MIN || c > CYCLE_MIN_MAX) return `Umlaufzeit: ganze Minuten von ${CYCLE_MIN_MIN} bis ${CYCLE_MIN_MAX}.`;
  if (!Number.isInteger(f) || f < 1) return "Flugdauer: ganze Minuten, mindestens 1.";
  if (f >= c) return "Die Flugdauer muss kleiner als die Umlaufzeit sein.";
  return null;
}

/* Zahl-Helfer, geteilt mit dem Client (RundflugBoard importiert ihn von
 * hier): leere und ungültige Eingaben werden zu 0, damit aus einem
 * Textfeld nie NaN in die W&B-Werte gerät. */
export const num = (x) => (typeof x === "number" && !isNaN(x) ? x : Number(x) || 0);

/* W&B eines Fliegers vollständig genug zum Rechnen? (Board, Checkliste) */
export function wbComplete(wb) {
  return !!wb && num(wb.mtow) > 0 && num(wb.emptyW) > 0 &&
    Array.isArray(wb.seats) && wb.seats.length >= 1 &&
    wb.seats.every((s) => s.arm !== "" && s.arm != null && !isNaN(Number(s.arm))) &&
    num(wb.cgFwd) < num(wb.cgAft);
}

/* ------------------------------------------------------------------ *
 *  pickEditableAircraft(entwurf) -> Payload für saveAircraft (pure)
 *  Baut aus dem Editor-Entwurf die Aktions-Nutzlast: id + genau die
 *  Schlüssel aus AIRCRAFT_EDITABLE_KEYS, Zahlenfelder normalisiert.
 *  Betriebszustand (status, active, backlog, blocks, cycleStartTs,
 *  flights, guestsFlown, childrenFlown, flightLog) bleibt bewusst
 *  draußen – der Editor arbeitet auf einem eingefrorenen Stand und
 *  würde ihn sonst zurückschreiben. WBEditor.norm() ruft genau das auf.
 * ------------------------------------------------------------------ */
export function pickEditableAircraft(d) {
  const wb = (d && d.wb) || {};
  const editierbar = {
    ...d,
    example: false,
    cycleMin: num(d.cycleMin) || 40,
    flightMin: num(d.flightMin) || flightMinOf(d),
    pilotName: (d.pilotName || "").trim(),
    pilotPhone: (d.pilotPhone || "").trim(),
    wb: {
      ...wb,
      mtow: num(wb.mtow), emptyW: num(wb.emptyW), emptyArm: num(wb.emptyArm),
      pilotW: num(wb.pilotW), pilotArm: num(wb.pilotArm), fuelW: num(wb.fuelW), fuelArm: num(wb.fuelArm),
      cgFwd: num(wb.cgFwd), cgAft: num(wb.cgAft),
      seats: (wb.seats || []).map((s) => ({ ...s, arm: num(s.arm) })),
    },
  };
  const out = { id: d.id };
  for (const k of AIRCRAFT_EDITABLE_KEYS) out[k] = editierbar[k];
  return out;
}

/* ------------------------------------------------------------------ *
 *  Feste Last (Leermasse + Pilot + Kraftstoff) – geteilt mit dem
 *  Client, damit Buchung, manuelle Sitzverteilung und Server exakt
 *  gleich rechnen. pilotW überschreibt den Pilotenwert aus dem W&B.
 * ------------------------------------------------------------------ */
export function fixedLoad(wb, pilotW) {
  const pw = (pilotW != null && pilotW !== "" && !isNaN(Number(pilotW))) ? num(pilotW) : num(wb.pilotW);
  const w = num(wb.emptyW) + pw + num(wb.fuelW);
  const m = num(wb.emptyW) * num(wb.emptyArm) + pw * num(wb.pilotArm) + num(wb.fuelW) * num(wb.fuelArm);
  return { w, m };
}

/* ------------------------------------------------------------------ *
 *  seatingFor(wb, weights, seatIdx, pilotW) -> Ergebnis oder null (pure)
 *  Rechnet eine VORGEGEBENE Sitzverteilung durch: Gast k sitzt auf
 *  wb.seats[seatIdx[k]]. Anders als die automatische Verteilung wird
 *  hier nichts abgelehnt, nur weil der Schwerpunkt oder die Masse
 *  außerhalb der Grenzen liegt – das ist genau der Zweck der manuellen
 *  Umsetzung durch den Dispatch. inLimits/overweight sagen, ob es passt.
 *  null nur bei formal unmöglicher Vorgabe (falsche Länge, doppelter
 *  oder nicht existierender Sitz, Nenner 0).
 * ------------------------------------------------------------------ */
export function seatingFor(wb, weights, seatIdx, pilotW) {
  if (!wb || !Array.isArray(wb.seats) || !Array.isArray(weights) || !Array.isArray(seatIdx)) return null;
  if (seatIdx.length !== weights.length || weights.length === 0) return null;
  const seats = wb.seats;
  const seen = new Set();
  for (const si of seatIdx) {
    if (!Number.isInteger(si) || si < 0 || si >= seats.length || seen.has(si)) return null;
    seen.add(si);
  }
  const base = fixedLoad(wb, pilotW);
  let totalW = base.w, m = base.m;
  seatIdx.forEach((si, k) => { const w = num(weights[k]); totalW += w; m += num(seats[si].arm) * w; });
  if (!(totalW > 0)) return null;
  const cg = m / totalW;
  const fwd = num(wb.cgFwd), aft = num(wb.cgAft);
  const cgOk = cg >= fwd && cg <= aft;
  const overweight = totalW > num(wb.mtow);
  return {
    totalW, cg, cgOk, overweight, inLimits: cgOk && !overweight,
    seating: seatIdx.map((si, k) => ({ seat: seats[si].name, seatIdx: si, weight: num(weights[k]) })),
  };
}

/* ------------------------------------------------------------------ *
 *  Datensparsamkeit: Die Rolle „Viewer“ (z. B. Anzeige am Stand) sieht
 *  keine Gästedaten. Der Server schickt ihr einen bereinigten Stand –
 *  ohne Namen, Tickets, Telefonnummern, Kommentare, Gewichte und
 *  Sitzverteilung. Übrig bleibt, was die Anzeige braucht: Status,
 *  Gästezahl und Zeiten.
 * ------------------------------------------------------------------ */
const GROUP_KEEP = ["id", "guests", "durationMin", "returnTime", "createdTs", "briefingTs", "boardedTs", "takeoffTs"];
const redactGroup = (g) => {
  if (!g || typeof g !== "object") return g;
  const out = { label: "Gruppe" };
  for (const k of GROUP_KEEP) if (k in g) out[k] = g[k];
  return out;
};
export function redactFleetForViewer(fleet) {
  return (fleet || []).map((ac) => {
    if (!ac || typeof ac !== "object") return ac;
    // Auch Name und Rufnummer des Piloten sind Personendaten (der Helfer).
    const { pilotPhone, pilotName, lastLanded, ...rest } = ac; // eslint-disable-line no-unused-vars
    return {
      ...rest,
      active: ac.active ? redactGroup(ac.active) : ac.active,
      ...(ac.next ? { next: redactGroup(ac.next) } : {}),
      backlog: (ac.backlog || []).map(redactGroup),
      flightLog: (ac.flightLog || []).map((e) => {
        const { ticket, label, pax, ...r } = e || {}; // eslint-disable-line no-unused-vars
        return r;
      }),
    };
  });
}

/* ------------------------------------------------------------------ *
 *  Ticketnummern – jede darf am Tag nur einmal vergeben werden.
 *  Gezählt werden wartende, aktive und schon geflogene Gruppen (das
 *  Flugprotokoll hält die Tickets einer Gruppe kommagetrennt). Der
 *  Vergleich ignoriert Groß-/Kleinschreibung und Leerraum.
 *  duplicateTickets(fleet, group) -> doppelte Nummern (wie eingegeben);
 *  die Gruppe selbst (gleiche id, z. B. beim Dazubuchen) zählt nicht mit.
 * ------------------------------------------------------------------ */
export const normTicket = (t) => String(t == null ? "" : t).trim().toLowerCase();
const groupTickets = (g) => (g && Array.isArray(g.passengers) && g.passengers.length
  ? g.passengers.map((p) => p && p.ticket)
  : String((g && g.ticket) || "").split(","));
export function usedTickets(fleet, excludeGroupId) {
  const used = new Set();
  const add = (t) => { const n = normTicket(t); if (n) used.add(n); };
  for (const ac of fleet || []) {
    if (!ac) continue;
    for (const g of [ac.active, ac.next, ...(ac.backlog || [])]) {
      if (g && g.id !== excludeGroupId) groupTickets(g).forEach(add);
    }
    for (const fl of ac.flightLog || []) String(fl && fl.ticket || "").split(",").forEach(add);
  }
  return used;
}
export function duplicateTickets(fleet, group) {
  if (!group) return [];
  const used = usedTickets(fleet, group.id);
  const seen = new Set(), dup = [];
  for (const t of groupTickets(group)) {
    const n = normTicket(t);
    if (!n) continue;
    if (used.has(n) || seen.has(n)) dup.push(String(t).trim());
    seen.add(n);
  }
  return dup;
}

/* ------------------------------------------------------------------ *
 *  checkAction(action) -> { ok: true, action } | { ok: false, field }
 *  Der Server prüft vorher nur, OB eine Rolle eine Aktion ausführen darf.
 *  Hier wird der INHALT geprüft: Formen und Typen, die die App selbst nie
 *  schickt, werden abgelehnt, bevor sie gespeichert und an alle verteilt
 *  werden (eine Zahl als Sperrzeit oder ein Objekt als Titel legte das
 *  Board für alle lahm, HTML in der Gästezahl landete im Beladeplan).
 *  Zurück kommt eine bereinigte Kopie der Aktion.
 * ------------------------------------------------------------------ */
const HM_RE = /^([01]?\d|2[0-3]):[0-5]\d$/;
export const blockOk = (b) => isObj(b) && shortStr(b.id, 64) && b.id !== ""
  && (b.reason == null || shortStr(b.reason, 120))
  && (b.afterLanding === true
    // „Nach der Landung, N Minuten“ – wird bei „Gelandet“ zur festen Sperre.
    ? Number.isInteger(b.min) && b.min >= 1 && b.min <= 600 && b.start == null && b.end == null
    : typeof b.start === "string" && HM_RE.test(b.start) && typeof b.end === "string" && HM_RE.test(b.end));

/* Sperren „nach der Landung“ mit der Landung zu festen Sperren machen:
   landTs bis landTs + N Minuten (nicht über Mitternacht hinaus). */
const hmOf = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
export function activateAfterLandingBlocks(blocks, landTs) {
  return (blocks || []).map((b) => {
    if (!b || !b.afterLanding) return b;
    const start = hmOf(landTs);
    const endMs = landTs + Number(b.min) * 60000;
    const end = new Date(endMs).getDate() !== new Date(landTs).getDate() ? "23:59" : hmOf(endMs + 59999);
    const { afterLanding, min, ...rest } = b; // eslint-disable-line no-unused-vars
    return { ...rest, start, end };
  });
}

const GROUP_STR = ["id", "name", "label", "ticket", "comment", "phone", "returnTime", "unit"];
const GROUP_NUM = ["durationMin", "totalKg", "cg", "mtow", "cgFwd", "cgAft", "pilotW", "createdTs", "briefingTs", "boardedTs", "takeoffTs"];
const GROUP_LIST = ["passengers", "weights", "seating"];
/* IDs dienen auf Server und Client als Schlüssel in normalen Objekten
   (smsLog, waLinks). „__proto__“, „constructor“ & Co. lieferten dort
   geerbte Werte statt undefined – die Erinnerungen und die Ansichten
   stürzten ab. */
export const reservedKey = (k) => typeof k === "string" && k in Object.prototype;
const optNum = (x) => x == null || Number.isFinite(x);
/* Welches Feld einer Gruppe passt nicht? null = alles in Ordnung. Nur
   vorhandene Felder werden geprüft – Teil-Gruppen (Dazubuchen) sind ok. */
export function groupProblem(g) {
  if (!isObj(g)) return "group";
  for (const k of GROUP_STR) if (g[k] != null && !shortStr(g[k], 2000)) return k;
  if (reservedKey(g.id)) return "id";
  for (const k of GROUP_NUM) if (g[k] != null && !Number.isFinite(g[k])) return k;
  for (const k of GROUP_LIST) if (g[k] != null && !Array.isArray(g[k])) return k;
  if (g.guests != null && !(Number.isInteger(g.guests) && g.guests >= 0 && g.guests <= 99)) return "guests";
  if (g.smsOk != null && typeof g.smsOk !== "boolean") return "smsOk";
  if (Array.isArray(g.passengers)) {
    for (const p of g.passengers) {
      if (!isObj(p)) return "passengers";
      for (const k of ["id", "name", "ticket"]) if (p[k] != null && !shortStr(p[k], 200)) return "passengers";
      if (!optNum(p.weight) || (p.child != null && typeof p.child !== "boolean")) return "passengers";
    }
  }
  // Listenelemente landen ungeprüft in der Detailansicht jedes Tablets.
  if (Array.isArray(g.weights) && !g.weights.every(optNum)) return "weights";
  if (Array.isArray(g.seating)) {
    for (const s of g.seating) {
      if (!isObj(s) || (s.seat != null && !shortStr(s.seat, 200)) || !optNum(s.weight)
        || (s.seatIdx != null && !(Number.isInteger(s.seatIdx) && s.seatIdx >= 0))) return "seating";
    }
  }
  if (g.seatingManual != null && !isObj(g.seatingManual)) return "seatingManual";
  return null;
}
/* Aktionen mit dem Recht „book“ (Kasse) dürfen die manuelle Sitzverteilung
   nicht mitschicken – die setzt nur setSeating („move“, Dispatch), und dort
   trägt der Server den Namen ein. Zurücksetzen (null) beim Dazubuchen bleibt. */
const BOOK_GROUP_ACTIONS = ["startNow", "addBacklog", "addPassenger", "removePassenger"];

export function checkAction(a) {
  if (!isObj(a) || typeof a.type !== "string") return { ok: false, field: "type" };
  const bad = (field) => ({ ok: false, field });
  switch (a.type) {
    case "startNow": case "addBacklog": case "addPassenger": case "removePassenger": case "moveGroup": {
      const p = groupProblem(a.group);
      if (p) return bad(p);
      if ((a.type === "addPassenger" || a.type === "removePassenger") && a.where !== "active" && a.where !== "backlog") return bad("where");
      if (a.type === "moveGroup" && (!["active", "backlog"].includes(a.fromWhere) || !["active", "backlog"].includes(a.toWhere))) return bad("where");
      if (BOOK_GROUP_ACTIONS.includes(a.type) && a.group.seatingManual != null) {
        const { seatingManual, ...group } = a.group; // eslint-disable-line no-unused-vars
        return { ok: true, action: { ...a, group } };
      }
      return { ok: true, action: a };
    }
    case "addBlock":
      return blockOk(a.block) ? { ok: true, action: a } : bad("block");
    case "reorderBacklog":
      return typeof a.groupId === "string" && Number.isInteger(a.toIndex) && a.toIndex >= 0 ? { ok: true, action: a } : bad("toIndex");
    case "setConfig": {
      if (!isObj(a.patch)) return bad("patch");
      for (const k of TEXT_CONFIG_KEYS) if (k in a.patch && !configValueOk(k, a.patch[k])) return bad(k);
      return { ok: true, action: a };
    }
    case "setFleetTimes":
      return timesError(a.cycleMin, a.flightMin) ? bad("flightMin") : { ok: true, action: a };
    case "saveSmsRule":
      return smsRuleOk(a.rule) ? { ok: true, action: a } : bad("rule");
    case "saveSmsTemplate":
      return smsTemplateOk(a.template) ? { ok: true, action: a } : bad("template");
    default:
      return { ok: true, action: a };
  }
}

/* ------------------------------------------------------------------ *
 *  applyAction(fleet, action) -> neue Flotte (pure)
 *  Wird identisch auf Client (optimistisch) und Server (autoritativ)
 *  ausgeführt. Aktionen enthalten ts/ids, damit beide gleich rechnen.
 * ------------------------------------------------------------------ */
/* „Landung zurücknehmen“ geht nur kurz nach der Landung und nur, solange
   noch keine neue Gruppe aktiv ist. */
export const UNDO_LAND_MS = 10 * 60 * 1000;
export function canUnland(ac, nowMs) {
  const l = ac && ac.lastLanded;
  return !!l && !!l.group && ac.status === "frei" && !ac.active && Number.isFinite(nowMs) && nowMs - l.ts >= 0 && nowMs - l.ts <= UNDO_LAND_MS;
}
function undoLanding(ac) {
  const l = ac.lastLanded, g = l.group;
  const kids = (g.passengers || []).filter((p) => p && p.child).length;
  const log = ac.flightLog || [];
  const last = log[log.length - 1];
  return {
    ...ac, status: "luft", active: g, cycleStartTs: l.cycleStartTs, lastLanded: null,
    flights: Math.max(0, (ac.flights || 0) - 1),
    guestsFlown: Math.max(0, (ac.guestsFlown || 0) - (g.guests || 0)),
    childrenFlown: Math.max(0, (ac.childrenFlown || 0) - kids),
    flightLog: last && last.landTs === l.ts ? log.slice(0, -1) : log,
  };
}

/* Wer die Gäste geholt hat (vom Server gesetzt, nie vom Client) – daran
   erkennt das Board, welche Groundcrew gerade beschäftigt ist. */
const byOf = (a) => (a && a.briefedBy && typeof a.briefedBy.id === "string" ? { briefedBy: { id: a.briefedBy.id, username: String(a.briefedBy.username || "") } } : {});

export function applyAction(fleet, a) {
  if (!Array.isArray(fleet)) return fleet;
  const map = (id, fn) => fleet.map((ac) => (ac.id === id ? fn({ ...ac }) : ac));
  /* Statusregeln gelten auch auf dem Server, nicht nur über die Knöpfe:
     sonst konnte z. B. ein Spotter per „land“ einen Flieger aus „außer
     Betrieb“ holen oder die Kasse per „startNow“ einen Flug in der Luft
     überschreiben (ohne Eintrag im Flugprotokoll). Verstößt eine Aktion
     dagegen, bleibt der Flieger unverändert – auf Client und Server. */
  const isFree = (ac) => ac.status === "frei" && !ac.active;
  switch (a && a.type) {
    case "startNow":
      return map(a.acId, (ac) => (isFree(ac) && a.group ? { ...ac, active: { ...a.group, briefingTs: a.ts, ...byOf(a) }, status: "briefing", cycleStartTs: a.ts, lastLanded: null } : ac));
    case "addBacklog":
      // Ohne Gruppe läge ein undefined im Backlog – jede spätere Aktion,
      // die den Backlog nach g.id durchsucht, würde daran werfen.
      return a.group ? map(a.acId, (ac) => ({ ...ac, backlog: [...(ac.backlog || []), a.group] })) : fleet;
    case "pullToBriefing":
      return map(a.acId, (ac) => {
        // Flieger noch in der Luft: nächste Gruppe schon briefen (ab Vorlauf vor der Landung).
        if (canBriefNext(ac, a.ts, a.leadMin)) {
          const bl = ac.backlog || [];
          const g = a.groupId ? bl.find((x) => x.id === a.groupId) : bl[0];
          if (!g) return ac;
          return { ...ac, next: { ...g, briefingTs: a.ts, ...byOf(a) }, backlog: bl.filter((x) => x.id !== g.id) };
        }
        if (!isFree(ac)) return ac;
        const bl = ac.backlog || [];
        const g = a.groupId ? bl.find((x) => x.id === a.groupId) : bl[0];
        if (!g) return ac;
        return { ...ac, active: { ...g, briefingTs: a.ts, ...byOf(a) }, status: "briefing", cycleStartTs: a.ts, lastLanded: null, backlog: bl.filter((x) => x.id !== g.id) };
      });
    case "board":
      // Gäste sitzen im Flieger: nur aus dem Briefing heraus (Groundcrew) –
      // und nicht, solange der Flug noch in eine Sperre laufen würde: dann
      // wird gebrieft und erst ab Sperrende eingestiegen.
      return map(a.acId, (ac) => (ac.active && ac.status === "briefing" && !takeoffBlockedUntil(ac, a.ts) ? { ...ac, status: "boarded", active: { ...ac.active, boardedTs: a.ts } } : ac));
    case "takeoff":
      // Gestartet wird aus „Geboarded“ (Gäste sitzen im Flieger) – und nur,
      // wenn der Flug nicht in eine Sperre läuft (siehe takeoffBlockedUntil).
      return map(a.acId, (ac) => (ac.active && ac.status === "boarded" && !takeoffBlockedUntil(ac, a.ts) ? { ...ac, status: "luft", active: { ...ac.active, takeoffTs: a.ts } } : ac));
    case "land":
      // Landen nur aus der Luft – sonst wäre „land“ ein Weg aus „außer Betrieb“.
      return map(a.acId, (ac) => {
        if (ac.status !== "luft") return ac;
        const a0 = ac.active;
        const entry = a0 ? {
          ticket: a0.ticket || "", label: a0.label || a0.name || "",
          guests: a0.guests || 0,
          children: (a0.passengers || []).filter((p) => p && p.child).length,
          createdTs: a0.createdTs || null,
          briefingTs: a0.briefingTs != null ? a0.briefingTs : (ac.cycleStartTs || null),
          boardedTs: a0.boardedTs || null,
          takeoffTs: a0.takeoffTs || null,
          landTs: a.ts || Date.now(),
          durationMin: a0.durationMin || null,
          // Namen + Tickets für die Gästeliste („Ticket verloren“); Tagesabschluss löscht sie.
          pax: (a0.passengers || []).filter(Boolean).map((p) => ({ name: p.name || "", ticket: p.ticket || "" })),
        } : null;
        const nx = ac.next || null;
        return {
          ...ac, status: nx ? "briefing" : "frei", active: nx, next: null, cycleStartTs: nx ? (nx.briefingTs || entry && entry.landTs) : null,
          blocks: activateAfterLandingBlocks(ac.blocks, entry ? entry.landTs : (a.ts || Date.now())),
          // Für „Landung zurücknehmen“ (UNDO_LAND_MS lang): die ganze Gruppe.
          lastLanded: a0 && !nx ? { group: a0, ts: entry.landTs, cycleStartTs: ac.cycleStartTs || null } : null,
          flights: (ac.flights || 0) + (a0 ? 1 : 0),
          guestsFlown: (ac.guestsFlown || 0) + (a0 ? (a0.guests || 0) : 0),
          childrenFlown: (ac.childrenFlown || 0) + (a0 ? ((a0.passengers || []).filter((p) => p && p.child).length) : 0),
          flightLog: entry ? [...(ac.flightLog || []), entry] : (ac.flightLog || []),
        };
      });
    /* ---- Einen Schritt zurück (versehentlich gedrückt) ---- */
    case "unboard":
      return map(a.acId, (ac) => {
        if (!ac.active || ac.status !== "boarded") return ac;
        const { boardedTs, ...g } = ac.active; // eslint-disable-line no-unused-vars
        return { ...ac, status: "briefing", active: g };
      });
    case "untakeoff":
      return map(a.acId, (ac) => {
        if (!ac.active || ac.status !== "luft" || ac.next) return ac;
        const { takeoffTs, ...g } = ac.active; // eslint-disable-line no-unused-vars
        return { ...ac, status: "boarded", active: g };
      });
    case "unland":
      return map(a.acId, (ac) => (canUnland(ac, a.ts) ? undoLanding(ac) : ac));
    case "cancelNext":
      // Schon gebriefte nächste Gruppe zurück an den Anfang der Warteliste.
      return map(a.acId, (ac) => (ac.next ? { ...ac, next: null, backlog: [{ ...ac.next, briefingTs: undefined, briefedBy: undefined }, ...(ac.backlog || [])] } : ac));
    case "cancelActive":
      // Zurück in den Backlog nur aus Briefing/Geboarded; ein Flug in der Luft endet mit „land“.
      return map(a.acId, (ac) => (ac.status !== "briefing" && ac.status !== "boarded" ? ac : { ...ac, active: null, status: "frei", cycleStartTs: null, backlog: a.back && ac.active ? [{ ...ac.active, takeoffTs: undefined, boardedTs: undefined, briefedBy: undefined }, ...(ac.backlog || [])] : (ac.backlog || []) }));
    case "removeBacklog":
      return map(a.acId, (ac) => ({ ...ac, backlog: (ac.backlog || []).filter((x) => x.id !== a.groupId) }));
    case "reorderBacklog":
      // Reihenfolge der Warteliste ändern: Gruppe groupId an Position toIndex.
      // Über die id statt über die alte Position – so trifft die Aktion auch dann
      // die richtige Gruppe, wenn ein anderes Tablet die Liste inzwischen geändert hat.
      return map(a.acId, (ac) => {
        const bl = ac.backlog || [];
        const from = bl.findIndex((x) => x && x.id === a.groupId);
        if (from < 0) return ac;
        const to = Math.max(0, Math.min(bl.length - 1, Number(a.toIndex) || 0));
        if (to === from) return ac;
        const next = bl.slice();
        const [g] = next.splice(from, 1);
        next.splice(to, 0, g);
        return { ...ac, backlog: next };
      });
    case "toggleAus":
      return map(a.acId, (ac) => (ac.status === "aus" ? { ...ac, status: "frei" } : ac.active ? ac : { ...ac, status: "aus" }));
    case "addBlock":
      // Ohne Sperre gilt dasselbe wie bei addBacklog: kein undefined in
      // eine Liste legen, die später nach x.id gefiltert wird.
      // Start/Ende müssen "HH:MM" sein (blockOk) – eine Zahl brachte hmToMs
      // und damit Board, Auto-SMS und Buchungen zum Absturz.
      return blockOk(a.block) ? map(a.acId, (ac) => ({ ...ac, blocks: [...(ac.blocks || []), a.block] })) : fleet;
    case "removeBlock":
      return map(a.acId, (ac) => ({ ...ac, blocks: (ac.blocks || []).filter((x) => x.id !== a.blockId) }));
    case "saveAircraft":
      // Whitelist statt Ersetzen: nur die editierbaren Felder werden
      // übernommen, fehlende Schlüssel lassen den Bestandswert stehen.
      return fleet.map((ac) => {
        // Nur ein Objekt mit id adressiert einen Flieger: eine kaputte
        // Payload (String, null, ohne id) darf weder werfen noch einen
        // Flieger treffen, der selbst keine id hat.
        if (!a.ac || typeof a.ac !== "object" || a.ac.id == null || ac.id !== a.ac.id) return ac;
        const patch = {};
        for (const k of AIRCRAFT_EDITABLE_KEYS) if (k in a.ac) patch[k] = a.ac[k];
        const next = { ...ac, ...patch };
        // Flugdauer muss kleiner als die Umlaufzeit bleiben. Ein alter Tab
        // ohne flightMin schickt nur cycleMin – dann zählt der Ersatzwert.
        if (("cycleMin" in patch || "flightMin" in patch) && next.flightMin != null &&
            timesError(next.cycleMin, next.flightMin)) return ac;
        return next;
      });
    case "setFleetTimes":
      // Umlaufzeit und Flugdauer für alle Flieger auf einmal (Admin).
      if (timesError(a.cycleMin, a.flightMin)) return fleet;
      return fleet.map((ac) => (ac ? { ...ac, cycleMin: Number(a.cycleMin), flightMin: Number(a.flightMin) } : ac));
    case "createAircraft":
      // Ohne Nutzlast würde ein undefined in der Flotte landen und jede
      // folgende Aktion zum Absturz bringen.
      return a.ac ? [...fleet, a.ac] : fleet;
    case "removeAircraft":
      return fleet.filter((ac) => ac.id !== a.acId);
    case "reset":
      return seedFleet();
    case "endOfDay":
      // Tagesabschluss: Buchungen, Sperren, Statistik & Protokoll löschen,
      // Flotte/W&B/Einstellungen aber behalten.
      return fleet.map((ac) => ({
        ...ac, status: "frei", active: null, next: null, backlog: [], blocks: [], cycleStartTs: null, lastLanded: null,
        flights: 0, guestsFlown: 0, childrenFlown: 0, flightLog: [],
      }));
    case "importFleet":
      return Array.isArray(a.fleet) ? a.fleet : fleet;
    /* ---- Passenger management ---- */
    case "addPassenger":
    case "removePassenger":
      // a: { acId, where: 'active'|'backlog', groupId?, group }
      return map(a.acId, (ac) => {
        // Kennung und Zeitstempel bleiben die der Buchung – die Aktion ändert
        // nur Gäste. Im Flug ist die Besetzung Geschichte (wie bei setSeating
        // und moveGroup): sie landet so im Flugprotokoll.
        const merge = (g) => {
          const out = { ...g, ...a.group, id: g.id };
          for (const k of ["createdTs", "briefingTs", "boardedTs", "takeoffTs"]) {
            if (k in g) out[k] = g[k]; else delete out[k];
          }
          return out;
        };
        if (a.where === "active") {
          if (!ac.active || ac.status === "luft") return ac;
          return { ...ac, active: merge(ac.active) };
        }
        return { ...ac, backlog: (ac.backlog || []).map((g) => g && g.id === a.groupId ? merge(g) : g) };
      });
    /* ---- Move group across aircraft ---- */
    case "moveGroup": {
      // a: { fromAcId, fromWhere: 'active'|'backlog', groupId?, toAcId, toWhere: 'active'|'backlog', group, ts? }
      // Eine Gruppe, die bereits in der Luft ist, wird nicht verschoben:
      // der Flug hat stattgefunden und darf nur über "land" enden (mit
      // Protokolleintrag und Zählern). Der Reducer verweigert die Aktion,
      // statt eine Landung zu erfinden – Client und Server rechnen gleich.
      const fromAc = fleet.find((ac) => ac.id === a.fromAcId);
      if (a.fromWhere === "active" && fromAc && fromAc.status === "luft") return fleet;
      // Ohne Gruppe gibt es nichts zu verschieben; sonst landete ein
      // undefined im Ziel-Backlog bzw. eine leere Gruppe im Briefing.
      if (!a.group) return fleet;
      // Verschoben wird die Gruppe, die dort wirklich steht (gleiche id) –
      // und direkt ins Briefing nur auf einen freien Flieger, sonst würde
      // dessen aktive Gruppe überschrieben.
      const src = fromAc && (a.fromWhere === "active" ? fromAc.active : (fromAc.backlog || []).find((g) => g && g.id === a.groupId));
      if (!src || src.id !== a.group.id) return fleet;
      const toAc = fleet.find((ac) => ac.id === a.toAcId);
      if (!toAc) return fleet;
      if (a.toWhere === "active" && !(toAc.status === "frei" && !toAc.active) && !(toAc.id === fromAc.id && a.fromWhere === "active")) return fleet;
      return fleet.map((ac) => {
        let r = { ...ac };
        if (r.id === a.fromAcId) {
          if (a.fromWhere === "active") {
            r = { ...r, active: null, status: "frei", cycleStartTs: null };
          } else {
            r = { ...r, backlog: (r.backlog || []).filter((g) => g.id !== a.groupId) };
          }
        }
        if (r.id === a.toAcId) {
          if (a.toWhere === "active") {
            r = { ...r, active: { ...a.group, briefingTs: a.ts, ...byOf(a) }, status: "briefing", cycleStartTs: a.ts, lastLanded: null };
          } else {
            r = { ...r, backlog: [...(r.backlog || []), a.group] };
          }
        }
        return r;
      });
    }
    /* ---- Sitzverteilung manuell umsetzen (nur Dispatch) ---- */
    case "setSeating":
      // a: { acId, where: 'active'|'backlog', groupId?, seatIdx: [..], manual, ts, by }
      // Der Reducer rechnet CG und Masse selbst aus dem W&B des Fliegers –
      // der Client schickt nur die Zuordnung Gast → Sitz. Außerhalb der
      // Grenzen wird bewusst NICHT abgelehnt; die Abweichung wird an der
      // Gruppe vermerkt (seatingManual) und überall sichtbar gemacht.
      return map(a.acId, (ac) => {
        const setze = (g) => {
          if (!g) return g;
          const weights = Array.isArray(g.passengers) ? g.passengers.map((p) => p && p.weight) : (g.weights || []);
          const r = seatingFor(ac.wb, weights, a.seatIdx, g.pilotW);
          if (!r) return g;
          const out = { ...g, seating: r.seating, cg: r.cg, totalKg: Math.round(r.totalW) };
          if (a.manual) out.seatingManual = { by: a.by || "", ts: a.ts || null, inLimits: r.inLimits, cgOk: r.cgOk, overweight: r.overweight };
          else delete out.seatingManual;
          return out;
        };
        if (a.where === "active") {
          // Im Flug ist die Beladung Geschichte – nichts mehr umsetzen.
          if (!ac.active || ac.status === "luft") return ac;
          return { ...ac, active: setze(ac.active) };
        }
        return { ...ac, backlog: (ac.backlog || []).map((g) => (g && g.id === a.groupId ? setze(g) : g)) };
      });
    default:
      return fleet;
  }
}
