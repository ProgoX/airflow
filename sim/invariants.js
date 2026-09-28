/* ================================================================== *
 *  sim/invariants.js  ·  Was nach JEDER Aktion gelten muss
 *
 *  hart  = Datenfehler im Board-Stand (Gruppe verloren/verdoppelt,
 *          Status widersprüchlich, Zähler falsch, Reducer mutiert …)
 *  weich = fachlich fragwürdiger, aber vom Reducer bewusst erlaubter
 *          Zustand (z. B. Gruppe passt nach Umbuchung nicht mehr in W&B)
 *
 *  Das Gruppen-Hauptbuch (ledger) wird allein aus der Aktionsfolge
 *  abgeleitet – dadurch lässt sich jede Folge ohne die Simulation
 *  erneut prüfen und verkleinern (siehe replay.js).
 * ================================================================== */

import { seatingFor } from "../src/boardLogic.js";
import { client } from "./clientLogic.js";

export const STATUS = ["frei", "briefing", "luft", "aus"];

export const newLedger = () => ({ booked: new Map(), removed: new Set() });

const labelOf = (g) => (g && (g.label || g.name)) || "";

/* Vor dem Anwenden einer Aktion aufrufen: merkt sich gebuchte Gruppen
   und gewollte Entfernungen (Storno, Abbruch ohne Rückstellung). */
export function track(ledger, before, a) {
  if (!a) return;
  const ac = Array.isArray(before) ? before.find((x) => x.id === a.acId) : null;
  switch (a.type) {
    case "startNow":
    case "addBacklog":
      if (a.group && a.group.id && !ledger.booked.has(a.group.id)) ledger.booked.set(a.group.id, labelOf(a.group));
      break;
    case "removeBacklog":
      if (ac && (ac.backlog || []).some((g) => g && g.id === a.groupId)) ledger.removed.add(a.groupId);
      break;
    case "cancelActive":
      if (ac && ac.active && !a.back) ledger.removed.add(ac.active.id);
      break;
    case "reset":
    case "endOfDay":
    case "importFleet":
      ledger.booked.clear(); ledger.removed.clear();
      break;
  }
}

export function checkFleet(fleet, ledger) {
  const v = [];
  const add = (severity, code, msg) => v.push({ severity, code, msg });

  if (!Array.isArray(fleet)) { add("hart", "struktur", "Flotte ist kein Array"); return v; }
  const ids = new Set();
  for (const ac of fleet) {
    if (!ac || typeof ac !== "object" || ac.id == null) { add("hart", "struktur", "Eintrag ohne id in der Flotte"); continue; }
    if (ids.has(ac.id)) add("hart", "struktur", `Flieger-id ${ac.id} doppelt`);
    ids.add(ac.id);
    const reg = ac.reg || ac.id;
    for (const k of ["backlog", "blocks", "flightLog"]) {
      if ((ac[k] || []).some((x) => x == null)) add("hart", "struktur", `${reg}: leerer Eintrag in ${k}`);
    }
    if (!STATUS.includes(ac.status)) add("hart", "status", `${reg}: unbekannter Status '${ac.status}'`);
    if ((ac.status === "briefing" || ac.status === "luft") && !ac.active) add("hart", "status", `${reg}: Status ${ac.status}, aber keine Gruppe`);
    if ((ac.status === "frei" || ac.status === "aus") && ac.active) add("hart", "status", `${reg}: Status ${ac.status}, aber Gruppe ${labelOf(ac.active)} aktiv`);
    if (ac.status === "luft" && ac.active && !ac.active.takeoffTs) add("hart", "status", `${reg}: in der Luft ohne Startzeit`);

    const log = ac.flightLog || [];
    if ((ac.flights || 0) !== log.length) add("hart", "zaehler", `${reg}: flights=${ac.flights}, Protokoll hat ${log.length} Einträge`);
    const sumG = log.reduce((n, e) => n + (e.guests || 0), 0);
    if ((ac.guestsFlown || 0) !== sumG) add("hart", "zaehler", `${reg}: guestsFlown=${ac.guestsFlown}, Protokoll summiert ${sumG}`);
    for (const e of log) {
      if (!e.takeoffTs) add("hart", "flug-ohne-start", `${reg}: ${e.label} als geflogen protokolliert, aber nie gestartet`);
      const seq = [e.createdTs, e.briefingTs, e.takeoffTs, e.landTs].filter((x) => x != null);
      for (let i = 1; i < seq.length; i++) if (seq[i] < seq[i - 1]) { add("hart", "zeitfolge", `${reg}: Protokoll ${e.label} mit Zeiten nicht aufsteigend`); break; }
    }

    /* weich: passt die Gruppe (noch) zum Flieger? */
    const cap = (ac.wb && ac.wb.seats || []).length;
    const gruppen = [ac.active, ...(ac.backlog || [])].filter(Boolean);
    for (const g of gruppen) {
      if ((g.guests || 0) > cap) add("weich", "kapazitaet", `${reg}: ${labelOf(g)} hat ${g.guests} Gäste, Flieger ${cap} Sitze`);
      else if (!g.seatingManual && ac.status !== "luft") {
        const weights = client.groupWeights(g);
        const idx = Array.isArray(g.seating) ? g.seating.map((s) => s.seatIdx) : null;
        const r = idx && idx.every(Number.isInteger) ? seatingFor(ac.wb, weights, idx, g.pilotW) : null;
        const ok = r ? r.inLimits : client.evaluateWB(ac.wb, weights, g.pilotW).state === "ok";
        if (!ok) add("weich", "wb", `${reg}: ${labelOf(g)} liegt außerhalb W&B, ohne manuelle Freigabe`);
      }
    }
  }

  /* Gruppenerhalt: jede gebuchte Gruppe genau einmal – aktiv, wartend,
     geflogen oder gewollt entfernt. */
  if (ledger) {
    const count = new Map();
    const inc = (id) => count.set(id, (count.get(id) || 0) + 1);
    const byLabel = new Map([...ledger.booked].map(([id, l]) => [l, id]));
    for (const ac of fleet) {
      if (!ac) continue;
      if (ac.active && ac.active.id) inc(ac.active.id);
      for (const g of ac.backlog || []) if (g && g.id) inc(g.id);
      for (const e of ac.flightLog || []) { const id = byLabel.get(e.label); if (id) inc(id); }
    }
    for (const [id, label] of ledger.booked) {
      const n = (count.get(id) || 0) + (ledger.removed.has(id) ? 1 : 0);
      if (n === 0) add("hart", "gruppe-verloren", `${label}: gebucht, aber weder aktiv, wartend, geflogen noch storniert`);
      if (n > 1) add("hart", "gruppe-doppelt", `${label}: ${n}-mal im System (aktiv/Backlog/Protokoll)`);
    }
  }
  return v;
}

/* Tiefgefroren übergeben: mutiert applyAction die Eingabe, wirft es im
   Strict Mode (ES-Module) einen TypeError. */
export function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const k of Object.keys(o)) deepFreeze(o[k]);
  }
  return o;
}
