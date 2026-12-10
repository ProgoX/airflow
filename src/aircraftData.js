/* ================================================================== *
 *  aircraftData.js  ·  Flieger-Stammdaten prüfen, einzeln exportieren
 *  und importieren, Pilot-Links (Anfragen) verwalten.
 *  Geteilt zwischen Server, Board und Pilotenseite (/pilot), damit alle
 *  drei dieselben Regeln anwenden.
 * ================================================================== */
import { uid, num, wbComplete, timesError, DEFAULT_CYCLE_MIN, DEFAULT_FLIGHT_MIN, flightMinOf } from "./boardLogic.js";

export const AIRCRAFT_FILE_VERSION = 1;
export const REG_MAX = 12;
export const TEXT_MAX = 60;
export const NOTE_MAX = 500;
export const SEATS_MAX = 12;
export const ARM_UNITS = ["m", "mm", "in"];
export const AIRCRAFT_COLOR_KEYS = ["rot", "orange", "gelb", "gruen", "blau", "lila", "pink", "weiss"];
/* Ein Pilot-Link gilt so lange ab dem Erzeugen (bzw. ab „zurück an Pilot“). */
export const PILOT_LINK_DAYS = 30;
export const PILOT_LINK_MS = PILOT_LINK_DAYS * 24 * 60 * 60 * 1000;

const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x, max) => (typeof x === "string" || typeof x === "number" ? String(x) : "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
/* Zahl aus Eingabe: "0,391" wie 0.391; leer/ungültig -> null. */
export function parseNum(x) {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  const s = String(x ?? "").trim().replace(/\s/g, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const WB_NUM_KEYS = ["mtow", "emptyW", "emptyArm", "pilotW", "pilotArm", "fuelW", "fuelArm", "cgFwd", "cgAft"];
const WB_LABEL = {
  mtow: "MTOW", emptyW: "Leermasse", emptyArm: "Hebelarm Leermasse", pilotW: "Pilotengewicht", pilotArm: "Hebelarm Pilotensitz",
  fuelW: "Kraftstoff", fuelArm: "Hebelarm Kraftstoff", cgFwd: "Vordere Schwerpunktgrenze", cgAft: "Hintere Schwerpunktgrenze",
};

/* ------------------------------------------------------------------ *
 *  cleanAircraftData(input, { strict }) -> { value, errors }
 *  Formt Kennzeichen, Typ, Pilot und W&B in sichere Werte. Unbekannte
 *  Schlüssel fallen weg. strict=false (Zwischenspeichern) lässt leere
 *  Felder zu und prüft nur Typen; strict=true verlangt einen Datensatz,
 *  mit dem Airflow rechnen kann. errors: lesbare Sätze für den Piloten.
 *  Zahlen bleiben im Entwurf null, wenn leer – erst strict macht 0 zum Fehler.
 * ------------------------------------------------------------------ */
export function cleanAircraftData(input, { strict = true } = {}) {
  const d = isObj(input) ? input : {};
  const w = isObj(d.wb) ? d.wb : {};
  const errors = [];
  const wb = { unit: ARM_UNITS.includes(w.unit) ? w.unit : "m" };
  for (const k of WB_NUM_KEYS) wb[k] = parseNum(w[k]);
  const seatsIn = Array.isArray(w.seats) ? w.seats.slice(0, SEATS_MAX) : [];
  wb.seats = seatsIn.filter(isObj).map((s) => ({ id: str(s.id, 20) || uid(), name: str(s.name, TEXT_MAX), arm: parseNum(s.arm) }));
  const value = {
    reg: str(d.reg, REG_MAX).toUpperCase(),
    type: str(d.type, TEXT_MAX),
    pilotName: str(d.pilotName, TEXT_MAX),
    pilotPhone: str(d.pilotPhone, 30),
    weighDate: /^\d{4}-\d{2}-\d{2}$/.test(str(d.weighDate, 10)) ? str(d.weighDate, 10) : "",
    wb,
  };
  if (!strict) return { value, errors };

  if (!value.reg) errors.push("Kennzeichen fehlt.");
  if (!value.type) errors.push("Muster / Typ fehlt.");
  for (const k of WB_NUM_KEYS) {
    const v = wb[k];
    if (v == null) errors.push(`${WB_LABEL[k]} fehlt.`);
    else if ((k === "mtow" || k === "emptyW") && v <= 0) errors.push(`${WB_LABEL[k]} muss größer als 0 sein.`);
    else if ((k === "pilotW" || k === "fuelW") && v < 0) errors.push(`${WB_LABEL[k]} darf nicht negativ sein.`);
  }
  if (!wb.seats.length) errors.push("Mindestens ein Gästesitz ist nötig.");
  wb.seats.forEach((s, i) => {
    if (!s.name) errors.push(`Sitz ${i + 1}: Bezeichnung fehlt.`);
    if (s.arm == null) errors.push(`Sitz ${i + 1}: Hebelarm fehlt.`);
  });
  if (wb.mtow > 0 && wb.emptyW > 0 && wb.emptyW >= wb.mtow) errors.push("Die Leermasse muss kleiner als die MTOW sein.");
  if (wb.cgFwd != null && wb.cgAft != null && wb.cgFwd >= wb.cgAft) errors.push("Die vordere Schwerpunktgrenze muss kleiner als die hintere sein.");
  return { value, errors };
}

/* Aus geprüften Daten ein W&B-Objekt, wie die Flotte es speichert (nur Zahlen). */
const wbForFleet = (wb) => ({
  ...Object.fromEntries(WB_NUM_KEYS.map((k) => [k, num(wb[k])])),
  seats: wb.seats.map((s) => ({ id: s.id || uid(), name: s.name, arm: num(s.arm) })),
  unit: wb.unit,
});

/* Neuer Flieger in Grundstellung (frei, ohne Buchungen). */
export function newAircraft(data, extra = {}, id = uid()) {
  const cycleMin = Number.isInteger(extra.cycleMin) ? extra.cycleMin : DEFAULT_CYCLE_MIN;
  const flightMin = Number.isInteger(extra.flightMin) && !timesError(cycleMin, extra.flightMin) ? extra.flightMin : Math.min(DEFAULT_FLIGHT_MIN, cycleMin - 1);
  return {
    id, reg: data.reg, type: data.type, pilotName: data.pilotName || "", pilotPhone: data.pilotPhone || "",
    status: "frei", active: null, backlog: [], example: false,
    cycleMin, flightMin, cycleStartTs: null, blocks: [],
    flights: 0, guestsFlown: 0, childrenFlown: 0, flightLog: [],
    wb: wbForFleet(data.wb),
    ...(AIRCRAFT_COLOR_KEYS.includes(extra.color) ? { color: extra.color } : {}),
  };
}

/* ------------------------------------------------------------------ *
 *  Einzelner Flieger als Datei
 * ------------------------------------------------------------------ */
export function exportAircraft(ac) {
  return {
    airflowAircraft: AIRCRAFT_FILE_VERSION,
    reg: ac.reg || "", type: ac.type || "", pilotName: ac.pilotName || "", pilotPhone: ac.pilotPhone || "",
    cycleMin: ac.cycleMin, flightMin: flightMinOf(ac),
    ...(ac.color ? { color: ac.color } : {}),
    wb: ac.wb || {},
  };
}
export const aircraftFileName = (ac) => `flieger-${String(ac.reg || "neu").replace(/[^A-Za-z0-9-]/g, "") || "neu"}.json`;

/* Datei-Inhalt (bereits JSON.parse't) -> { data, extra, errors }.
   Nimmt die Einzeldatei, einen Erfassungscode der alten Pilotenseite und
   einen einzelnen Flieger aus einem Flotten-Export (Objekt oder Liste mit
   genau einem Eintrag). Eine ganze Flotte gehört in „Flotte importieren“. */
export function parseAircraftFile(json) {
  let o = json;
  if (Array.isArray(o)) {
    if (o.length !== 1) return { errors: [o.length ? "Die Datei enthält mehrere Flieger – dafür „Flotte importieren“ nehmen." : "Die Datei ist leer."] };
    o = o[0];
  }
  if (!isObj(o) || !isObj(o.wb)) return { errors: ["Kein Flieger in der Datei gefunden."] };
  const { value, errors } = cleanAircraftData(o, { strict: true });
  const extra = {};
  const c = Number(o.cycleMin), f = Number(o.flightMin);
  if (Number.isInteger(c) && Number.isInteger(f) && !timesError(c, f)) { extra.cycleMin = c; extra.flightMin = f; }
  if (AIRCRAFT_COLOR_KEYS.includes(o.color)) extra.color = o.color;
  return { data: value, extra, errors };
}

/* Wohin gehört ein importierter Flieger? Gleiches Kennzeichen = Update. */
export function importTarget(fleet, reg) {
  const r = String(reg || "").trim().toUpperCase();
  const hit = (fleet || []).find((a) => a && String(a.reg || "").trim().toUpperCase() === r);
  return hit ? { mode: "update", acId: hit.id } : { mode: "new" };
}

/* Felder für saveAircraft beim Update per Import: Stammdaten und W&B,
   der Betriebszustand (Buchungen, Statistik) bleibt. */
export function importPatch(acId, data, extra = {}) {
  const patch = { id: acId, reg: data.reg, type: data.type, pilotName: data.pilotName, pilotPhone: data.pilotPhone, wb: wbForFleet(data.wb) };
  if (extra.cycleMin != null) { patch.cycleMin = extra.cycleMin; patch.flightMin = extra.flightMin; }
  if (extra.color) patch.color = extra.color;
  return patch;
}

/* ------------------------------------------------------------------ *
 *  Pilot-Links
 *  Ablauf: Admin erzeugt Link (Status "waiting") -> Pilot speichert
 *  Zwischenstände ("draft") -> Pilot sendet final ("submitted", Formular
 *  gesperrt) -> Admin gibt frei (Flieger in der Flotte, Anfrage weg)
 *  oder gibt zurück an den Piloten ("draft", wieder bearbeitbar).
 * ------------------------------------------------------------------ */
export const PILOT_STATUS = { waiting: "waiting", draft: "draft", submitted: "submitted" };

export function createPilotRequest({ id, token, note, by, now }) {
  return { id, token, note: str(note, NOTE_MAX), by: str(by, 40), createdTs: now, expiresTs: now + PILOT_LINK_MS,
    status: PILOT_STATUS.waiting, data: null, savedTs: null, submittedTs: null };
}

export const pilotRequestExpired = (req, now) => !!req && req.status !== PILOT_STATUS.submitted && now > req.expiresTs;

/* Was die Pilotenseite sieht: keine internen Felder (wer, Token). */
export function pilotFormView(req, now) {
  return {
    status: req.status, note: req.note || "", data: req.data || null,
    savedTs: req.savedTs, submittedTs: req.submittedTs, expiresTs: req.expiresTs, locked: req.status === PILOT_STATUS.submitted, now,
  };
}

/* Pilot speichert (final=false) oder sendet final ab.
   -> { ok, req } oder { ok:false, status, errors } */
export function pilotSave(req, input, final, now) {
  if (!req) return { ok: false, status: 404, errors: ["Dieser Link ist nicht (mehr) gültig."] };
  if (pilotRequestExpired(req, now)) return { ok: false, status: 410, errors: ["Dieser Link ist abgelaufen. Bitte beim Admin einen neuen anfordern."] };
  if (req.status === PILOT_STATUS.submitted) return { ok: false, status: 409, errors: ["Die Daten sind bereits abgesendet und werden geprüft."] };
  const { value, errors } = cleanAircraftData(input, { strict: !!final });
  if (final && errors.length) return { ok: false, status: 400, errors };
  const next = { ...req, data: value, savedTs: now };
  if (final) { next.status = PILOT_STATUS.submitted; next.submittedTs = now; }
  else next.status = PILOT_STATUS.draft;
  return { ok: true, req: next };
}

/* Admin gibt die Daten zurück an den Piloten: wieder bearbeitbar, Link
   gilt wieder volle Zeit. */
export function pilotReopen(req, now) {
  return { ...req, status: req.data ? PILOT_STATUS.draft : PILOT_STATUS.waiting, submittedTs: null, expiresTs: now + PILOT_LINK_MS };
}

/* Freigabe: Admin hat die Daten im Editor ggf. korrigiert (ac wie aus
   pickEditableAircraft). -> { ok, ac } oder { ok:false, errors } */
export function approveToAircraft(fleet, ac, id) {
  const { value, errors } = cleanAircraftData(ac, { strict: true });
  const c = Number(ac && ac.cycleMin), f = Number(ac && ac.flightMin);
  const te = timesError(c, f);
  if (te) errors.push(te);
  if (value.reg && importTarget(fleet, value.reg).mode === "update") errors.push(`Das Kennzeichen ${value.reg} gibt es schon in der Flotte.`);
  if (errors.length) return { ok: false, errors };
  const out = newAircraft(value, { cycleMin: c, flightMin: f, color: ac.color }, id);
  return wbComplete(out.wb) ? { ok: true, ac: out } : { ok: false, errors: ["W&B ist unvollständig."] };
}

/* Entwurf aus einer Anfrage für den W&B-Editor (Felder als Zahlen/Text). */
export function draftFromRequest(req) {
  const d = (req && req.data) || {};
  const w = d.wb || {};
  return {
    id: "pilotreq-" + req.id, reg: d.reg || "", type: d.type || "", pilotName: d.pilotName || "", pilotPhone: d.pilotPhone || "",
    cycleMin: DEFAULT_CYCLE_MIN, flightMin: DEFAULT_FLIGHT_MIN, color: "",
    wb: {
      unit: w.unit || "m",
      ...Object.fromEntries(WB_NUM_KEYS.map((k) => [k, w[k] ?? ""])),
      seats: (w.seats || []).map((s) => ({ id: s.id || uid(), name: s.name || "", arm: s.arm ?? "" })),
    },
  };
}

/* W&B-Rechnung für Live-Prüfung (Pilotenseite und Review): leer + Pilot +
   Kraftstoff sowie voll besetzt mit Testgewicht je Gast. */
export function wbCheck(wb, testW = 80) {
  const v = (k) => parseNum(wb && wb[k]);
  const ks = ["emptyW", "emptyArm", "pilotW", "pilotArm", "fuelW", "fuelArm"];
  if (ks.some((k) => v(k) == null)) return null;
  const W = v("emptyW") + v("pilotW") + v("fuelW");
  if (!(W > 0)) return null;
  const M = v("emptyW") * v("emptyArm") + v("pilotW") * v("pilotArm") + v("fuelW") * v("fuelArm");
  const out = { emptyLoad: { w: W, cg: M / W }, full: null, payload: v("mtow") != null ? v("mtow") - W : null };
  const arms = ((wb && wb.seats) || []).map((s) => parseNum(s.arm));
  if (arms.length && arms.every((a) => a != null) && testW > 0) {
    const W2 = W + testW * arms.length;
    out.full = { w: W2, cg: (M + testW * arms.reduce((a, b) => a + b, 0)) / W2, seats: arms.length };
  }
  const f = v("cgFwd"), a = v("cgAft");
  const inside = (cg) => f != null && a != null && f < a ? cg >= f && cg <= a : null;
  out.emptyLoad.ok = inside(out.emptyLoad.cg);
  if (out.full) { out.full.ok = inside(out.full.cg); out.full.overweight = v("mtow") != null && out.full.w > v("mtow"); }
  return out;
}
