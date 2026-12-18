import React, { useId, useState, useEffect, useRef, useCallback, useContext, createContext } from "react";
import { Plane, Plus, Settings, X, Clock, Users, Trash2, ArrowRight, Power, AlertTriangle,
  RotateCcw, ChevronRight, ChevronLeft, ChevronUp, ChevronDown, GripVertical, Check, Scale, Gauge, Wifi, WifiOff, UserPlus, ArrowLeftRight,
  Star, Shield, Eye, ShoppingCart, LogOut, Key, UserCog, LayoutGrid, ClipboardList, Download, Upload, FileText, Printer, MessageSquare, HardHat, Armchair, Smartphone, Telescope, Info, ShieldCheck, Send, Megaphone, MessageCircle, QrCode, ListChecks, Circle, Copy, Search, Undo2, Link2, Hourglass, Plane as PlaneIcon } from "lucide-react";
import { uid, seat, applyAction, applyConfig, isConfigAction, DEFAULT_CONFIG, APP_TITLE, backlogWarnOf, pickEditableAircraft, num, fixedLoad, seatingFor, activeBlock, isBlockedNow, duplicateAircraft, canUnland, UNDO_LAND_MS, takeoffBlockedUntil, fixedBlockRanges, canBriefNext, earlyBriefMinOf, earlyBriefFromMs, smsConfig, usedTickets, normTicket, can as canDo, CAPABILITIES, RIGHT_ROLES, DEFAULT_RIGHTS, rightsConfig, redactFleetForViewer, configValueOk, CONFIG_TEXT_MAX, PRIVACY_CONTROLLER_MAX, cycleMinOf, flightMinOf, timesError, DEFAULT_FLIGHT_MIN, wbComplete } from "./boardLogic.js";
import { evaluateChecklist } from "./checklist.js";
import { hmToMs, blockRanges, slotTimes } from "./slots.js";
import { normalizePhone, fillTemplate, smsParts, templateVars, findBooking, groupName, isValidSender, SMS_PLACEHOLDERS } from "./smsLogic.js";
import { toCsv } from "./csv.js";
import { DEFAULT_GUEST_LINKS, GUEST_LINKS_MAX, GUEST_LINK_TITLE_MAX, GUEST_LINK_TEXT_MAX, GUEST_LINK_URL_MAX, guestLinkUrlOk, guestLinksOf } from "./guestLinks.js";
import LOGO_URL from "./assets/wir-fliegen-freiburg.svg";
import { MESSAGE_ROLES, MSG_TEXT_MAX } from "./messageLogic.js";
import { SKINS, SKIN_CSS, skinClass, resolveSkin } from "./skins.js";
import { PASSWORD_RULES, PASSWORD_HINT, passwordError, SAME_PASSWORD_ERROR } from "./passwordPolicy.js";
import { printModeOf, effectivePrintMode, CLAIM_TIMEOUT_MS } from "./printJobs.js";
import { WA_START_TEXT } from "./waLogic.js";
import { guestListRows, filterGuestRows, GUEST_STATE_LABEL } from "./guestList.js";
import { crewStatus, readyAircraft, nudgeText } from "./crew.js";
import { buildTimeline, timelineTicks } from "./timeline.js";
import { exportAircraft, aircraftFileName, parseAircraftFile, importTarget, importPatch, newAircraft, draftFromRequest, pilotRequestExpired, wbCheck, NOTE_MAX } from "./aircraftData.js";

/* Merker im Browser: dieses Gerät ist die Druckstation. */
const STATION_KEY = "rb_print_station";
/* Merker im Browser: wohin DIESES Gerät druckt („local“/„station“, leer = Standard vom Admin). */
const DEVICE_PRINT_KEY = "rb_print_mode";

/* ================================================================== *
 *  Rundflug-Dispatchboard · Open Airport Freiburg
 *  Browser-Client: rendert den zentralen Stand vom Server, schickt
 *  Aktionen per WebSocket. Optimistisches Anwenden lokal, Server bestätigt.
 * ================================================================== */

const STATUS = {
  frei:     { label: "FREI",           color: "#2DD46A", soft: "rgba(45,212,106,.13)" },
  briefing: { label: "BRIEFING",       color: "#22D3EE", soft: "rgba(34,211,238,.13)" },
  boarded:  { label: "GEBOARDED",      color: "#60A5FA", soft: "rgba(96,165,250,.13)" },
  luft:     { label: "IN DER LUFT",    color: "#8B7CF6", soft: "rgba(139,124,246,.13)" },
  aus:      { label: "AUSSER BETRIEB", color: "#8494A9", soft: "rgba(100,116,139,.13)" },
  // Nur Anzeige: freier Flieger in laufender Sperrzeit – inaktiv bis zum Sperr-Ende.
  gesperrt: { label: "GESPERRT",       color: "#F0506E", soft: "rgba(240,80,110,.10)" },
};
const AMBER = "#F5B544";
const RED = "#F0506E";
/* Die Signalfarben oben sind für Flächen und Rahmen gedacht. Als Textfarbe sind
   sie auf hellem Grund unlesbar (Amber auf Weiß 1,8:1). Für Text liefert ink()
   daher den passenden Ton je Design (--ink-* im CSS, überall mind. 4,5:1). */
const INK = {
  "#2DD46A": "green", "#34D399": "green", "#22D3EE": "cyan", "#60A5FA": "blue",
  "#8B7CF6": "violet", "#A78BFA": "violet", "#F5B544": "amber", "#F0506E": "red",
  "#64748B": "slate", "#8494A9": "slate",
};
const ink = (c) => (INK[c] ? `var(--ink-${INK[c]})` : c);
const OVERDUE_BUFFER_MIN = 5;
const overdueMin = (ac) => {
  if (ac.status !== "luft" || !ac.active || !ac.active.takeoffTs) return null;
  const planned = num(ac.active.durationMin) || flightMinOf(ac);
  const elapsedM = (Date.now() - ac.active.takeoffTs) / 60000;
  return elapsedM > planned + OVERDUE_BUFFER_MIN ? Math.round(elapsedM - planned) : null;
};
const COPYRIGHT = "Silvan Hausmann · AKAFLIEG Freiburg";
/* Version: in vite.config.js beim Build aus "git describe" gesetzt (Fallback "unbekannt") */
const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "unbekannt";

/* ---- Datei-Download / Datum-Helfer ---- */
function downloadFile(name, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const todayStr = () => new Date().toISOString().slice(0, 10);

/* ---- Beladeplan / Load-Sheet drucken (lokal auf dem klickenden Gerät) ---- */
function buildSheetHTML(ac, g, cfg) {
  const esc = (x) => String(x == null ? "" : x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const wb = ac.wb || {};
  const pax = groupPassengers(g);
  const seating = Array.isArray(g.seating) ? g.seating : [];
  const rows = seating.length
    ? seating.map((x, i) => ({ seat: x.seat, name: (pax[i] && pax[i].name) || `Gast ${i + 1}`, w: x.weight, child: !!(pax[i] && pax[i].child), ticket: (pax[i] && pax[i].ticket) || "" }))
    : pax.map((p, i) => ({ seat: `Sitz ${i + 1}`, name: p.name || `Gast ${i + 1}`, w: p.weight, child: !!p.child, ticket: p.ticket || "" }));
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const dt = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const mtow = num(wb.mtow);
  const total = g.totalKg != null ? Math.round(g.totalKg) : 0;
  const overW = total > mtow;
  // Der Schwerpunkt steht bewusst nicht auf dem Ausdruck, der Kraftstoff nur zusammen
  // mit der Leermasse (Wunsch Flugbetrieb); verbindlich ist die Rechnung des Piloten.
  const emptyFuel = Math.round((num(wb.emptyW) + num(wb.fuelW)) * 10) / 10;
  const ev = cfg && cfg.eventName ? esc(cfg.eventName) : "__________________________";
  const guestRows = rows.map((r) => `<tr><td>${esc(r.seat)}</td><td>${esc(r.name)}${r.child ? " <b>(Kind)</b>" : ""}</td><td>${esc(r.ticket)}</td><td class="num">${esc(r.w)} kg</td></tr>`).join("");
  const briefItems = ["Gesundheit / Alter", "Verhalten an Bord", "Headset", "Anschnallgurt", "Notausgang", "Notausr&uuml;stung", "Haftungsfreistellung siehe R&uuml;ckseite"];
  const checklist = briefItems.map((t) => `<span class="ck"><i></i>${t}</span>`).join("");
  const dateOnly = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
  const sigRows = rows.map((r) => `<div class="sigrow"><div class="who"><b>${esc(r.name)}</b>${r.ticket ? " &middot; Ticket #" + esc(r.ticket) : ""}${r.child ? " (Kind &ndash; Unterschrift der/des Erziehungsberechtigten)" : ""} &nbsp;&middot;&nbsp; Datum: ${dateOnly}</div><div class="line">Unterschrift</div></div>`).join("");
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Beladeplan ${esc(ac.reg)}</title>
<style>
*{box-sizing:border-box;} body{font-family:Arial,Helvetica,sans-serif;color:#000;margin:0;padding:12mm;}
.hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #000;padding-bottom:8px;margin-bottom:10px;}
.reg{font-size:24pt;font-weight:800;letter-spacing:1px;} .type{font-size:11pt;color:#333;}
.meta{font-size:10pt;text-align:right;line-height:1.5;}
table{width:100%;border-collapse:collapse;margin:8px 0;font-size:11pt;}
th,td{border:1px solid #999;padding:6px 8px;text-align:left;} th{background:#eee;}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;}
.tot td{font-size:13pt;font-weight:800;}
.box{display:flex;gap:10px;margin-top:10px;}
.card{flex:1;border:1px solid #999;border-radius:6px;padding:8px 10px;font-size:11pt;}
.card b{display:block;font-size:9pt;text-transform:uppercase;letter-spacing:.5px;color:#555;margin-bottom:3px;}
.ok{color:#137a3f;} .bad{color:#b00020;font-weight:800;}
.pilot{font-size:13pt;margin:0 0 8px;padding:6px 10px;border:1.5px solid #000;border-radius:6px;display:inline-block;}
.cmt{margin-top:12px;font-size:11pt;border:1px solid #999;border-radius:6px;padding:8px 10px;}
.brief{margin-top:14px;border:1px solid #999;border-radius:6px;padding:9px 11px;}
.brief .bh{font-size:9.5pt;text-transform:uppercase;letter-spacing:.5px;color:#555;margin-bottom:8px;font-weight:bold;}
.bgrid{display:flex;flex-direction:column;gap:7px;font-size:11pt;}
.ck{display:inline-flex;align-items:center;gap:8px;}
.ck i{width:14px;height:14px;border:1.6px solid #000;border-radius:2px;display:inline-block;}
.back{page-break-before:always;}
.back h2{font-size:14pt;margin:0 0 10px;}
.back p{font-size:9.7pt;line-height:1.5;margin:0 0 8px;text-align:justify;}
.back .sec{font-weight:bold;}
.sigsec{margin-top:20px;}
.sigsec-h{font-size:10pt;font-weight:bold;margin-bottom:4px;}
.sigrow{margin-top:16px;page-break-inside:avoid;}
.sigrow .who{font-size:10.5pt;margin-bottom:26px;}
.sigrow .line{border-top:1px solid #000;padding-top:4px;font-size:8.5pt;color:#333;width:72%;}
@media print{ body{padding:9mm;} }
</style></head><body>
<div class="hd">
  <div><div class="reg">${esc(ac.reg)}</div><div class="type">${esc(ac.type)}</div></div>
  <div class="meta"><div><b>BELADEPLAN</b></div>${cfg && cfg.eventName ? `<div><b>${esc(cfg.eventName)}</b></div>` : ""}<div>${APP_TITLE}</div><div>${dt}</div></div>
</div>
<div class="pilot"><b>Pilot:</b> ${ac.pilotName ? esc(ac.pilotName) : "_______________________________"}</div>
<div style="font-size:12pt;margin-bottom:4px;"><b>${esc(g.label || g.name || "Gruppe")}</b>${g.ticket ? " &middot; Ticket #" + esc(g.ticket) : ""} &middot; ${num(g.guests)} ${num(g.guests) === 1 ? "Gast" : "Gäste"}${g.durationMin ? " &middot; " + esc(g.durationMin) + " min" : ""}</div>
<table>
  <thead><tr><th>Sitz</th><th>Name</th><th>Ticket</th><th class="num">Gewicht</th></tr></thead>
  <tbody>
    ${guestRows}
    <tr><td colspan="3">Pilot${ac.pilotName ? " &middot; " + esc(ac.pilotName) : ""}</td><td class="num">${esc(num(wb.pilotW))} kg</td></tr>
    <tr><td colspan="3">Leermasse + Kraftstoff</td><td class="num">${esc(emptyFuel)} kg</td></tr>
    <tr class="tot"><td colspan="3">Gesamtmasse</td><td class="num ${overW ? "bad" : ""}">${total} / ${mtow} kg</td></tr>
  </tbody>
</table>
${g.comment ? `<div class="cmt"><b>Kommentar:</b> ${esc(g.comment)}</div>` : ""}
<div class="brief">
  <div class="bh">Passagier-Briefing</div>
  <div class="bgrid">${checklist}</div>
</div>

<div class="back">
  <h2>Haftungsbeschr&auml;nkungserkl&auml;rung f&uuml;r Schnupperfl&uuml;ge ${ev}</h2>
  <p><span class="sec">1. Geltungsbereich</span> Diese Haftungsbeschr&auml;nkungserkl&auml;rung gilt f&uuml;r alle Schnupperfl&uuml;ge, die auf Vereinsflugzeugen und/oder von Mitgliedern der am ${ev} teilnehmenden Vereine (nachfolgend &bdquo;die Vereine&ldquo;) durchgef&uuml;hrt werden. Mit der Buchung eines Schnupperfluges erkennt der Passagier (nachfolgend &bdquo;der Passagier&ldquo;) diese Erkl&auml;rung an.</p>
  <p><span class="sec">2. Haftungsausschluss</span> Die Vereine haften nicht f&uuml;r Sch&auml;den, die dem Passagier w&auml;hrend des Schnupperfluges oder in Zusammenhang mit dem Schnupperflug entstehen, es sei denn, diese Sch&auml;den resultieren aus vors&auml;tzlichem oder grob fahrl&auml;ssigem Verhalten der Vereine oder ihrer Erf&uuml;llungsgehilfen. Dies gilt auch f&uuml;r: &ndash; K&ouml;rperverletzungen &ndash; Sachsch&auml;den &ndash; Verm&ouml;genssch&auml;den</p>
  <p><span class="sec">3. Risiko&uuml;bernahme</span> Der Passagier erkennt an, dass das Fliegen mit einem Flugzeug Risiken birgt, die nicht vollst&auml;ndig ausgeschlossen werden k&ouml;nnen. Der Passagier erkl&auml;rt sich bereit, alle Risiken, die mit dem Schnupperflug verbunden sind, zu &uuml;bernehmen.</p>
  <p><span class="sec">4. Versicherung</span> Die Vereine haben jeweils eine Haftpflichtversicherung abgeschlossen, die bestimmte Risiken abdeckt. Die Details der Versicherung sind dem Passagier auf Anfrage beim jeweils durchf&uuml;hrenden Verein erh&auml;ltlich. Der Passagier wird darauf hingewiesen, dass eine zus&auml;tzliche Versicherung f&uuml;r pers&ouml;nliche Gegenst&auml;nde und eventuelle Sch&auml;den nicht in der Haftpflichtversicherung der Vereine enthalten ist.</p>
  <p><span class="sec">5. Schlussbestimmungen</span> Sollten einzelne Bestimmungen dieser Erkl&auml;rung unwirksam sein, bleibt die Wirksamkeit der &uuml;brigen Bestimmungen unber&uuml;hrt. Mit der Buchung des Schnupperfluges erkl&auml;rt der Passagier, diese Haftungsbeschr&auml;nkungserkl&auml;rung gelesen und verstanden zu haben, und akzeptiert die darin enthaltenen Bedingungen. Die Annahme erfolgt durch Unterschrift im jeweiligen Gast-Feld auf diesem Formular. Bei minderj&auml;hrigen Passagieren ist die Unterschrift eines/einer Erziehungsberechtigten erforderlich.</p>
  <div class="sigsec">
    <div class="sigsec-h">Unterschriften &ndash; jeder Gast unterschreibt separat (bei Minderj&auml;hrigen die/der Erziehungsberechtigte):</div>
    ${sigRows}
  </div>
</div>
</body></html>`;
}

function printLoadSheet(ac, g, cfg) {
  if (!ac || !g) return;
  try {
    const prev = document.getElementById("rb-print-frame");
    if (prev) prev.remove();
    const html = buildSheetHTML(ac, g, cfg);
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const fr = document.createElement("iframe");
    fr.id = "rb-print-frame";
    fr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    let printed = false;
    const go = () => {
      if (printed) return; printed = true;
      try {
        const w = fr.contentWindow;
        w.focus();
        w.onafterprint = () => { try { URL.revokeObjectURL(url); fr.remove(); } catch (_) {} };
        w.print();
      } catch (_) {
        // Fallback: eigenes Druckfenster
        try { const win = window.open("", "_blank"); if (win) { win.document.write(html); win.document.close(); win.focus(); win.print(); } } catch (__) {}
      }
    };
    fr.onload = () => setTimeout(go, 60);
    document.body.appendChild(fr);
    fr.src = url;
    setTimeout(go, 1200); // Sicherheits-Fallback, falls onload nicht feuert
  } catch (_) {}
}

/* Warum eine Aktion abgelehnt wurde – der Server schickt den Grund mit. */
const REJECT_TEXT = {
  forbidden: "Diese Aktion ist für deine Rolle nicht erlaubt. Der Stand wurde vom Server neu geladen.",
  mustChangePassword: "Erst das Passwort ändern, dann sind Aktionen möglich.",
  error: "Die Aktion konnte nicht ausgeführt werden. Der Stand wurde vom Server neu geladen.",
  duplicateTicket: "Eine Ticketnummer ist bereits vergeben. Die Buchung wurde nicht gespeichert.",
  blocked: "Der Flieger ist gerade gesperrt (z. B. Tanken) – erst nach der Sperre wieder möglich. Ein Start, der in eine Sperre fliegen würde, geht erst nach der Sperre.",
  invalid: "Die Aktion enthielt ungültige Daten und wurde nicht gespeichert. Der Stand wurde vom Server neu geladen.",
  preview: "In der Vorschau sind Aktionen gesperrt – erst „Vorschau beenden“, dann als Admin ausführen.",
};

/* Farbkodierung der Flieger: Gäste und Groundcrew finden den Flieger über
   die Farbe (Fahne/Schild am Abstellplatz). Mehrere Flieger dürfen dieselbe
   Farbe haben. Gespeichert wird der Schlüssel, nicht der Farbwert. */
const AIRCRAFT_COLORS = {
  rot:    { label: "Rot",    hex: "#EF4444" },
  orange: { label: "Orange", hex: "#F97316" },
  gelb:   { label: "Gelb",   hex: "#FACC15" },
  gruen:  { label: "Grün",   hex: "#22C55E" },
  blau:   { label: "Blau",   hex: "#3B82F6" },
  lila:   { label: "Lila",   hex: "#A855F7" },
  pink:   { label: "Pink",   hex: "#EC4899" },
  weiss:  { label: "Weiß",   hex: "#F8FAFC" },
};
function ColorDot({ color, size = 14 }) {
  const c = AIRCRAFT_COLORS[color];
  if (!c) return null;
  return <span className="rb-color-dot" title={`Farbe: ${c.label}`} aria-label={`Farbe ${c.label}`} style={{ background: c.hex, width: size, height: size }} />;
}

const ROLE_META = {
  admin:    { label: "Admin",    color: "#F0506E", Icon: Shield },
  dispatch: { label: "Dispatch", color: "#22D3EE", Icon: Plane },
  groundcrew: { label: "Groundcrew", color: "#34D399", Icon: HardHat },
  spotter:  { label: "Spotter",  color: "#A78BFA", Icon: Telescope },
  kasse:    { label: "Kasse",    color: "#F5B544", Icon: ShoppingCart },
  viewer:   { label: "Viewer",   color: "#64748B", Icon: Eye },
};

/* ================================================================== */
/*  Weight & Balance                                                  */
/* ================================================================== */
function* permIdx(pool, n) {
  if (n === 0) { yield []; return; }
  for (let i = 0; i < pool.length; i++) {
    const rest = pool.slice(0, i).concat(pool.slice(i + 1));
    for (const t of permIdx(rest, n - 1)) yield [pool[i], ...t];
  }
}
/* fixedLoad kommt aus boardLogic.js – dieselbe Rechnung wie im Reducer. */
const usefulForGuests = (wb) => num(wb.mtow) - fixedLoad(wb).w;

/* returns {state:'ok'|'cap'|'weight'|'cg'|'incomplete', totalW, cg, seating, marginFwd, marginAft} */
function evaluateWB(wb, weights, pilotW) {
  if (!wbComplete(wb)) return { state: "incomplete" };
  const n = weights.length;
  if (n > wb.seats.length) return { state: "cap" };
  const base = fixedLoad(wb, pilotW);
  const totalW = base.w + weights.reduce((a, b) => a + b, 0);
  if (totalW > num(wb.mtow)) return { state: "weight", totalW };
  const idx = wb.seats.map((_, i) => i);
  const fwd = num(wb.cgFwd), aft = num(wb.cgAft), center = (fwd + aft) / 2;
  let best = null;
  for (const perm of permIdx(idx, n)) {
    let m = base.m;
    perm.forEach((si, k) => (m += num(wb.seats[si].arm) * weights[k]));
    const cg = m / totalW;
    if (cg >= fwd && cg <= aft) {
      const d = Math.abs(cg - center);
      if (!best || d < best.d)
        best = { cg, d, seatIdx: perm, seating: perm.map((si, k) => ({ seat: wb.seats[si].name, seatIdx: si, weight: weights[k] })) };
    }
  }
  if (!best) return { state: "cg", totalW };
  return { state: "ok", totalW, cg: best.cg, seatIdx: best.seatIdx, seating: best.seating, marginFwd: best.cg - fwd, marginAft: aft - best.cg };
}
const capOf = (ac) => (ac.wb?.seats?.length || 0);

/* ---- Passengers-Compat-Helper ---- */
/* Gibt Passagierliste zurück – rückwärtskompatibel mit alten groups die nur weights[] haben */
const groupPassengers = (g) =>
  g.passengers || (g.weights || []).map((w, i) => ({ id: uid(), name: `Gast ${i + 1}`, weight: w }));

const groupWeights = (g) =>
  g.passengers ? g.passengers.map((p) => p.weight) : (g.weights || []);

/* ---- misc utils ---- */
const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const addMin = (hm, min) => { const [h, m] = hm.split(":").map(Number); const t = new Date(); t.setHours(h, m + min, 0, 0); return `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`; };
const elapsed = (ts) => { const s = Math.max(0, Math.floor((Date.now() - ts) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const wPct = (w, mtow) => (mtow > 0 ? (w / mtow) * 100 : 0);
const fmtHM = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const upcomingBlock = (ac, nowMs) => blockRanges(ac, nowMs).find((b) => b.s > nowMs) || null;
/* Gruppe im Briefing/Geboarded, deren Flug in eine Sperre laufen würde:
   { until, block } – Start erst ab „until“. Sonst null. */
function takeoffHold(ac, nowMs) {
  if (!ac || !ac.active || (ac.status !== "briefing" && ac.status !== "boarded")) return null;
  const until = takeoffBlockedUntil(ac, nowMs);
  if (!until) return null;
  const block = fixedBlockRanges(ac, nowMs).filter((b) => b.e <= until).pop() || null;
  return { until, block };
}

/* slotTimes/blockRanges/hmToMs liegen in slots.js (der Server braucht
   sie für Auto-SMS und Gäste-Statusseite). nextSlotMs() ist der Sonderfall „nur die freie Zeit". */
const nextSlotMs = (ac, nowMs) => slotTimes(ac, nowMs).next;

/* Wann wäre der nächste Platz für eine Gruppe dieser Größe verfügbar?
   Zwei Wege zählen: ein eigener freier Slot, und das Dazubuchen zu einer
   wartenden Gruppe, die noch genug Plätze frei hat (im Briefing oder in
   der Luft kann nicht mehr aufgefüllt werden – siehe BookingModal).
   Maßstab sind die Sitzplätze; ob die Beladung passt, entscheidet die
   W&B-Prüfung beim Buchen. null = kein Flieger mit so vielen Sitzen. */
function nextFreeForSize(fleet, n, nowMs) {
  let best = null;
  const nimm = (t) => { if (t != null && (best == null || t < best)) best = t; };
  for (const ac of fleet) {
    if (ac.status === "aus") continue;
    const cap = capOf(ac);
    if (cap < n) continue;
    const { backlogStarts, next } = slotTimes(ac, nowMs);
    (ac.backlog || []).forEach((g, i) => { if (cap - (g.guests || 0) >= n) nimm(backlogStarts[i]); });
    nimm(next);
  }
  return best;
}
const slotLabel = (t, nowMs) => (t == null ? "–" : t - nowMs < 60000 ? "jetzt" : fmtHM(t));

/* SMS-Protokoll, -Einstellungen und Dialog-Öffner – vom Board bereitgestellt. */
const SmsContext = createContext({ log: {}, wa: {}, cfg: smsConfig(null), status: null, canSend: false, open: () => {} });

/* ---- API helper ---- */
const apiToken = () => sessionStorage.getItem("rb_token") || "";
const apiFetch = (url, opts = {}) => fetch(url, {
  ...opts,
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiToken()}`, ...(opts.headers || {}) },
  body: opts.body ? JSON.stringify(opts.body) : undefined,
});

/* ================================================================== */
/*  Hinweise & Haftung (Disclaimer)                                   */
/*  Über die dezente Schaltfläche unten rechts und auf der Anmeldung. */
/*  Kein Rechtsrat – Formulierung im Verein prüfen lassen.            */
/* ================================================================== */
function DisclaimerModal({ onClose }) {
  return (
    <Modal onClose={onClose} title="Hinweise & Haftung" accent={AMBER}>
      <div className="rb-disclaimer">
        <p><b>Airflow ist ein Hilfsmittel</b> zur Organisation von Rundflügen. Es ersetzt weder die Flugvorbereitung noch
          die Masse- und Schwerpunktberechnung nach Flughandbuch noch die Entscheidung des verantwortlichen Piloten.</p>
        <h4>Berechnungen sind Planungshilfen</h4>
        <p>Masse, Schwerpunkt, Sitzverteilung, Slots und Zeiten werden aus eingegebenen Daten und vereinfachten Annahmen
          berechnet (z. B. feste Schwerpunktgrenzen, Standardwerte für Pilot und Kraftstoff). Sie können falsch,
          unvollständig oder veraltet sein – etwa durch Eingabefehler, falsche Stammdaten, Softwarefehler oder
          Verbindungsprobleme.</p>
        <h4>Es gilt das Flughandbuch</h4>
        <p>Verbindlich sind ausschließlich das Flughandbuch (POH/AFM) und der aktuelle Wägebericht des jeweiligen
          Luftfahrzeugs sowie die geltenden luftrechtlichen Vorschriften.</p>
        <h4>Der Pilot entscheidet</h4>
        <p>Die Entscheidung über Beladung, Sitzverteilung und die Durchführung jedes Flugs trifft allein der
          verantwortliche Luftfahrzeugführer (PIC). Er prüft Masse und Schwerpunkt eigenständig und ist an Angaben
          aus Airflow nicht gebunden.</p>
        <h4>Haftung</h4>
        <p>Die Nutzung erfolgt auf eigene Verantwortung. Die Entwickler und Betreiber von Airflow übernehmen keine
          Gewähr für Richtigkeit, Vollständigkeit und Verfügbarkeit und haften nicht für Schäden, die aus der Nutzung
          oder aus Fehlern von Airflow entstehen – soweit dies gesetzlich zulässig ist.</p>
      </div>
      <div className="rb-modal-foot">
        <button className="rb-go" onClick={onClose}><Check size={16} /> Verstanden</button>
      </div>
    </Modal>
  );
}

/* ================================================================== */
/*  LiveClock                                                         */
/* ================================================================== */
function LiveClock() {
  const [time, setTime] = useState("");
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`);
    };
    tick();
    const i = setInterval(tick, 1000);
    return () => clearInterval(i);
  }, []);
  return <span className="rb-clock">{time}<em className="rb-clock-lt">local</em></span>;
}

/* Design dieses Geräts. Gespeichert wird nur eine bewusste Auswahl – der alte
   Merker rb_theme enthielt immer auch die Vorgabe und zählt deshalb nicht mehr. */
const SKIN_KEY = "rb_skin";
function useSkin() {
  const [choice, set] = useState(() => { try { return localStorage.getItem(SKIN_KEY) || "auto"; } catch (_) { return "auto"; } });
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const setChoice = (c) => { set(c); try { localStorage.setItem(SKIN_KEY, c); } catch (_) {} };
  return { skin: resolveSkin(choice, dark), choice, setChoice };
}
/* Seiten vor dem Board (Anmelden, Laden, Fehler) im selben Design. */
function SkinPage({ className, children }) {
  const { skin } = useSkin();
  return <div className={`${skinClass(skin)} ${className}`}><style>{CSS + SKIN_CSS}</style>{children}</div>;
}

/* ================================================================== */
/*  Login-Seite                                                       */
/* ================================================================== */
function LoginPage({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [need2fa, setNeed2fa] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [brand, setBrand] = useState({ title: DEFAULT_CONFIG.title, subtitle: DEFAULT_CONFIG.subtitle });
  const [showDisclaimer, setShowDisclaimer] = useState(false);
  useEffect(() => {
    fetch("/api/branding").then((r) => r.json()).then((d) => { if (d && (d.title != null || d.subtitle != null)) setBrand({ title: d.title || "", subtitle: d.subtitle || "" }); }).catch(() => {});
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true); setError("");
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(need2fa ? { username, password, code } : { username, password }),
      });
      const data = await r.json();
      if (!r.ok) {
        // Passwort stimmt, aber das Konto hat einen zweiten Faktor: Code-Feld zeigen.
        if (data.need2fa) { setNeed2fa(true); setError(need2fa ? data.error : ""); setCode(""); setLoading(false); return; }
        setError(data.error || "Anmeldung fehlgeschlagen"); setLoading(false); return;
      }
      sessionStorage.setItem("rb_token", data.token);
      sessionStorage.setItem("rb_role", data.role);
      sessionStorage.setItem("rb_username", data.username);
      sessionStorage.setItem("rb_userId", data.userId);
      onLogin(data);
    } catch (_) { setError("Server nicht erreichbar"); setLoading(false); }
  };

  return (
    <SkinPage className="rb-login-bg">
      <div className="rb-login-card">
        <div className="rb-login-brand">
          <div className="rb-brand-mark" style={{ width: 56, height: 56, borderRadius: 15, fontSize: 28 }}>
            <Plane size={28} strokeWidth={2} />
          </div>
          <h1 style={{ fontFamily: "var(--font-head)", fontWeight: 700, fontSize: 26, margin: "10px 0 2px", textTransform: "uppercase", letterSpacing: ".05em" }}>{APP_TITLE}</h1>
          {brand.subtitle ? <p style={{ color: "var(--txt2)", fontSize: 13, margin: 0 }}>{brand.subtitle}</p> : null}
          <p className="rb-version">Version {APP_VERSION}</p>
          <button type="button" className="rb-disclaimer-link" onClick={() => setShowDisclaimer(true)}><Info size={12} /> Hinweise &amp; Haftung</button>
          <a className="rb-disclaimer-link" href="/datenschutz" target="_blank" rel="noopener noreferrer"><ShieldCheck size={12} /> Datenschutz</a>
        </div>
        <form className="rb-login-form" onSubmit={submit}>
          <Field>
            <label>Benutzername</label>
            <input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Benutzername" autoComplete="username" />
          </Field>
          <Field>
            <label>Passwort</label>
            <input type="password" value={password} onChange={(e) => { setPassword(e.target.value); setNeed2fa(false); }} placeholder="Passwort" autoComplete="current-password" />
          </Field>
          {need2fa && (
            <Field>
              <label>Code aus der Authenticator-App</label>
              <input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^0-9 ]/g, ""))} placeholder="6-stelliger Code" />
            </Field>
          )}
          {error && <div className="rb-login-error" role="alert"><AlertTriangle size={14} /> {error}</div>}
          <button className="rb-go" style={{ width: "100%", justifyContent: "center", marginTop: 4 }} disabled={loading || !username || !password || (need2fa && code.replace(/\s/g, "").length !== 6)}>
            {loading ? "Anmelden …" : "Anmelden"}
          </button>
        </form>
      </div>
      {showDisclaimer && <DisclaimerModal onClose={() => setShowDisclaimer(false)} />}
    </SkinPage>
  );
}

/* ================================================================== */
/*  User Management Modal (Admin only)                                */
/* ================================================================== */
function UserManagementModal({ currentUserId, cfg, onSetRights, onClose, onChangePassword }) {
  const [tab, setTab] = useState("users"); // "users" | "rights"
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ username: "", password: "", role: "dispatch" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = () => apiFetch("/api/users").then((r) => r.json()).then((d) => Array.isArray(d) && setUsers(d));
  useEffect(() => { load(); }, []); // eslint-disable-line

  const create = async () => {
    if (!form.username || !form.password) { setError("Name und Passwort erforderlich"); return; }
    const pwErr = passwordError(form.password);
    if (pwErr) { setError(pwErr); return; }
    setLoading(true); setError("");
    const r = await apiFetch("/api/users", { method: "POST", body: form });
    const data = await r.json();
    if (!r.ok) { setError(data.error); setLoading(false); return; }
    setForm({ username: "", password: "", role: "dispatch" });
    setLoading(false);
    load();
  };

  const del = async (id, username) => {
    if (!confirm(`Benutzer "${username}" wirklich löschen?`)) return;
    const r = await apiFetch(`/api/users/${id}`, { method: "DELETE" });
    const data = await r.json();
    if (!r.ok) { setError(data.error); return; }
    load();
  };

  const reset2fa = async (id, username) => {
    if (!confirm(`Zwei-Faktor für "${username}" abschalten? (z. B. Handy verloren) – danach reicht wieder das Passwort.`)) return;
    const r = await apiFetch(`/api/users/${id}/2fa`, { method: "DELETE" });
    const data = await r.json();
    if (!r.ok) { setError(data.error); return; }
    load();
  };

  const changeRole = async (id, role) => {
    const r = await apiFetch(`/api/users/${id}/role`, { method: "PUT", body: { role } });
    const data = await r.json();
    if (!r.ok) { setError(data.error); return; }
    load();
  };

  const ROLES = ["admin", "dispatch", "groundcrew", "spotter", "kasse", "viewer"];
  const roleLabel = (r) => ROLE_META[r]?.label || r;

  return (
    <Modal onClose={onClose} title="Benutzerverwaltung" wide accent="#F0506E">
      <div className="rb-seg" style={{ marginBottom: 16 }}>
        <button className={tab === "users" ? "on" : ""} onClick={() => setTab("users")}>Benutzer</button>
        <button className={tab === "rights" ? "on" : ""} onClick={() => setTab("rights")}>Rechte</button>
      </div>
      {tab === "rights" ? <RightsEditor cfg={cfg} onSetRights={onSetRights} /> : <>
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>

        {/* Bestehende Benutzer */}
        <div className="rb-block">
          <h4>Benutzer ({users.length})</h4>
          {users.length === 0 && <div className="rb-empty2">Keine Benutzer.</div>}
          {users.map((u) => {
            const meta = ROLE_META[u.role] || ROLE_META.viewer;
            return (
              <div key={u.id} className="rb-bl-row" style={u.id === currentUserId ? { borderColor: "#22D3EE55" } : undefined}>
                <div className="rb-bl-info">
                  <span className="rb-grp-name">{u.username} {u.id === currentUserId && <em style={{ color: ink("#22D3EE"), fontStyle: "normal", fontSize: 11 }}>· du</em>}</span>
                  <span className="rb-grp-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="rb-role-pill" style={{ background: meta.color + "22", color: ink(meta.color), border: `1px solid ${meta.color}55` }}>{meta.label}</span>
                    {u.totp && <span className="rb-role-pill" title="Zwei-Faktor-Anmeldung eingeschaltet" style={{ color: ink("#2DD46A"), border: "1px solid #2DD46A55" }}><ShieldCheck size={11} /> 2FA</span>}
                    <span style={{ color: "var(--txt3)" }}>Erstellt: {new Date(u.createdAt).toLocaleDateString("de-DE")}</span>
                  </span>
                </div>
                <div className="rb-bl-act">
                  {/* Rolle ändern */}
                  <select className="rb-role-select" aria-label={`Rolle von ${u.username}`} value={u.role}
                    onChange={(e) => changeRole(u.id, e.target.value)}
                    disabled={u.id === currentUserId}>
                    {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                  </select>
                  <button className="rb-mini" title="Passwort ändern" onClick={() => onChangePassword(u.id, u.username)}><Key size={14} /></button>
                  {u.totp && <button className="rb-mini" title="Zwei-Faktor abschalten (Handy verloren)" onClick={() => reset2fa(u.id, u.username)}><ShieldCheck size={14} /></button>}
                  <button className="rb-mini danger" title="Löschen" disabled={u.id === currentUserId} onClick={() => del(u.id, u.username)}><Trash2 size={14} /></button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Neuen Benutzer anlegen */}
        <div className="rb-block" style={{ borderTop: "1px solid var(--line)", paddingTop: 16 }}>
          <h4>Neuen Benutzer anlegen</h4>
          <div className="rb-split" style={{ marginBottom: 10 }}>
            <Field><label>Benutzername</label>
              <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="z. B. max.mueller" />
            </Field>
            <Field><label>Passwort</label>
              <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Startpasswort" title={PASSWORD_HINT} />
              {form.password && <PasswordRules pw={form.password} />}
            </Field>
          </div>
          <Field style={{ maxWidth: 220 }}><label>Rolle</label>
            <div className="rb-seg">
              {ROLES.map((r) => (
                <button key={r} className={form.role === r ? "on" : ""} onClick={() => setForm({ ...form, role: r })}>{roleLabel(r)}</button>
              ))}
            </div>
          </Field>
          {error && <div className="rb-login-error" style={{ marginTop: 8 }}><AlertTriangle size={14} /> {error}</div>}
        </div>
      </div>
      </>}
      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onClose}>Schließen</button>
        {tab === "users" && <button className="rb-go" disabled={loading || !form.username || !form.password} onClick={create}><Plus size={16} /> Anlegen</button>}
      </div>
    </Modal>
  );
}

/* ================================================================== */
/*  Change Password Modal                                             */
/* ================================================================== */
/* ================================================================== */
/*  Rechte-Tabelle (nur Admin): welche Rolle darf was                 */
/*  Jeder Klick gilt sofort für alle Geräte – der Server setzt die    */
/*  Tabelle durch und protokolliert jede Änderung im Audit-Log.       */
/* ================================================================== */
function RightsEditor({ cfg, onSetRights }) {
  const rights = rightsConfig(cfg);
  const changed = (key) => rights[key].join() !== RIGHT_ROLES.filter((r) => DEFAULT_RIGHTS[key].includes(r)).join();
  const anyChanged = CAPABILITIES.some(({ key }) => changed(key));
  const toggle = (key, role, on) => {
    const next = on ? [...rights[key], role] : rights[key].filter((r) => r !== role);
    onSetRights({ [key]: next });
  };
  const reset = () => { if (confirm("Alle Rechte auf den Standard zurücksetzen?")) onSetRights(DEFAULT_RIGHTS); };
  return (
    <div className="rb-form">
      <p className="rb-hint" style={{ margin: 0 }}>
        Änderungen gelten <b>sofort auf allen Geräten</b>. Der <b>Admin darf immer alles</b> – seine Spalte ist fest gesetzt.
        Flotte/W&B, Benutzer, Tagesabschluss, Zurücksetzen und diese Rechte bleiben allein beim Admin.
      </p>
      <div className="rb-rights-wrap">
        <table className="rb-rights">
          <thead>
            <tr>
              <th>Recht</th>
              <th style={{ color: ink(ROLE_META.admin.color) }} title="Admin darf immer alles">{ROLE_META.admin.label}</th>
              {RIGHT_ROLES.map((r) => { const m = ROLE_META[r] || ROLE_META.viewer; return <th key={r} style={{ color: ink(m.color) }}>{m.label}</th>; })}
            </tr>
          </thead>
          <tbody>
            {CAPABILITIES.map(({ key, label, hint }) => (
              <tr key={key}>
                <td>
                  <span className="rb-rights-label">{label}{changed(key) && <em className="rb-rights-changed"> · geändert</em>}</span>
                  <span className="rb-rights-hint">{hint}</span>
                </td>
                <td className="rb-rights-cell" title="Admin darf immer alles – nicht abwählbar">
                  <input type="checkbox" checked readOnly disabled aria-label={`${label}: Admin (immer)`} />
                </td>
                {RIGHT_ROLES.map((r) => (
                  <td key={r} className="rb-rights-cell">
                    <input type="checkbox" aria-label={`${label}: ${(ROLE_META[r] || {}).label || r}`}
                      checked={rights[key].includes(r)} onChange={(e) => toggle(key, r, e.target.checked)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button className="rb-secondary" disabled={!anyChanged} onClick={reset}><RotateCcw size={15} /> Standard wiederherstellen</button>
      </div>
    </div>
  );
}

/* ================================================================== */
/*  Zwei-Faktor-Anmeldung (freiwillig, TOTP)                          */
/*  Einrichten: Schlüssel in die Authenticator-App übernehmen (am     */
/*  Handy per Link, sonst abtippen), dann einen Code bestätigen.      */
/* ================================================================== */
function TwoFactorModal({ onClose }) {
  const [enabled, setEnabled] = useState(null);
  const [setup, setSetup] = useState(null); // { secret, uri }
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState(null); // { ok, text }
  const [busy, setBusy] = useState(false);
  useEffect(() => { apiFetch("/api/2fa").then((r) => r.json()).then((d) => setEnabled(!!d.enabled)).catch(() => setEnabled(false)); }, []);
  const call = async (url, body) => {
    setBusy(true); setMsg(null);
    try {
      const r = await apiFetch(url, { method: "POST", body: body || {} });
      const d = await r.json().catch(() => ({}));
      setBusy(false);
      if (!r.ok) { setMsg({ ok: false, text: d.error || "Fehler" }); return null; }
      return d;
    } catch (_) { setBusy(false); setMsg({ ok: false, text: "Server nicht erreichbar" }); return null; }
  };
  const start = async () => { const d = await call("/api/2fa/setup", { password: pw }); if (d) { setSetup(d); setPw(""); } };
  const enable = async () => { const d = await call("/api/2fa/enable", { code }); if (d) { setEnabled(true); setSetup(null); setCode(""); setMsg({ ok: true, text: "Zwei-Faktor ist eingeschaltet. Ab der nächsten Anmeldung brauchst du den Code." }); } };
  const disable = async () => { const d = await call("/api/2fa/disable", { password: pw, code }); if (d) { setEnabled(false); setPw(""); setCode(""); setMsg({ ok: true, text: "Zwei-Faktor ist ausgeschaltet." }); } };
  const grouped = setup ? setup.secret.match(/.{1,4}/g).join(" ") : "";
  return (
    <Modal onClose={onClose} title="Zwei-Faktor-Anmeldung" accent="#2DD46A">
      <div className="rb-form">
        {enabled === null && <div className="rb-empty2">Lade …</div>}
        {enabled === false && !setup && (
          <>
            <p className="rb-hint" style={{ margin: 0 }}>Freiwillig, aber empfohlen: Zusätzlich zum Passwort fragt Airflow beim Anmelden nach einem 6-stelligen Code aus einer
              Authenticator-App (z. B. Google oder Microsoft Authenticator, Aegis, 2FAS).</p>
            <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Passwort zur Bestätigung" />
            <button className="rb-go" disabled={busy || !pw} onClick={start}><ShieldCheck size={16} /> Einrichten</button>
          </>
        )}
        {setup && (
          <>
            <p className="rb-hint" style={{ margin: 0 }}><b>1.</b> In der Authenticator-App ein neues Konto anlegen – am Handy direkt über den Link,
              sonst den Schlüssel abtippen (Typ „zeitbasiert“).</p>
            <a className="rb-secondary" style={{ justifyContent: "center" }} href={setup.uri}>In Authenticator-App öffnen</a>
            <div className="rb-2fa-secret" aria-label="Schlüssel">{grouped}</div>
            <p className="rb-hint" style={{ margin: 0 }}><b>2.</b> Den Code, den die App jetzt zeigt, hier eingeben:</p>
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9 ]/g, ""))} placeholder="6-stelliger Code" />
            <button className="rb-go" disabled={busy || code.replace(/\s/g, "").length !== 6} onClick={enable}><Check size={16} /> Bestätigen und einschalten</button>
          </>
        )}
        {enabled === true && (
          <>
            <div className="rb-empty2" style={{ color: ink("#2DD46A") }}><ShieldCheck size={14} /> Zwei-Faktor ist eingeschaltet.</div>
            <p className="rb-hint" style={{ margin: 0 }}>Ausschalten nur mit deinem Passwort und einem aktuellen Code. Handy verloren? Der Admin kann den zweiten Faktor in der Benutzerverwaltung abschalten.</p>
            <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Passwort zur Bestätigung" />
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^0-9 ]/g, ""))} placeholder="6-stelliger Code" />
            <button className="rb-ghost" disabled={busy || !pw || code.replace(/\s/g, "").length !== 6} onClick={disable}>Zwei-Faktor ausschalten</button>
          </>
        )}
        {msg && <div className={msg.ok ? "rb-empty2" : "rb-login-error"} style={msg.ok ? { color: ink("#2DD46A") } : undefined}>{msg.ok ? <Check size={14} /> : <AlertTriangle size={14} />} {msg.text}</div>}
      </div>
      <div className="rb-modal-foot"><button className="rb-secondary" onClick={onClose}>Schließen</button></div>
    </Modal>
  );
}

/* Live-Checkliste der Passwort-Regeln (src/passwordPolicy.js). */
function PasswordRules({ pw }) {
  return (
    <div className="rb-pwrules" aria-live="polite">
      {PASSWORD_RULES.map((r) => { const ok = r.test(pw || ""); return (
        <span key={r.key} className={"rb-pwrule" + (ok ? " ok" : "")}>{ok ? <Check size={12} /> : <X size={12} />} {r.label}</span>
      ); })}
    </div>
  );
}

function ChangePasswordModal({ userId, username, onClose, forced, onDone, self: selfChange }) {
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (pw !== pw2) { setError("Passwörter stimmen nicht überein"); return; }
    const pwErr = passwordError(pw);
    if (pwErr) { setError(pwErr); return; }
    if (selfChange && pw === cur) { setError(SAME_PASSWORD_ERROR); return; }
    setError("");
    // Nur beim Selbstwechsel verlangt der Server das bisherige Passwort
    const body = selfChange ? { currentPassword: cur, newPassword: pw } : { newPassword: pw };
    const r = await apiFetch(`/api/users/${userId}/password`, { method: "PUT", body });
    const data = await r.json();
    if (!r.ok) { setError(data.error || "Fehler"); return; }
    setDone(true);
  };

  return (
    <Modal onClose={forced ? () => {} : onClose} title={`Passwort ändern · ${username}`} accent="#F5B544">
      {forced && !done && <div className="rb-empty2" style={{ marginBottom: 4 }}><AlertTriangle size={14} /> Bitte vergib zuerst ein eigenes Passwort, um fortzufahren.</div>}
      {done ? (
        <div style={{ textAlign: "center", padding: "20px 0" }}>
          <Check size={32} style={{ color: ink(STATUS.frei.color) }} />
          <p style={{ marginTop: 12, color: "var(--txt2)" }}>Passwort erfolgreich geändert.</p>
          <button className="rb-go" style={{ marginTop: 16 }} onClick={() => (forced && onDone ? onDone() : onClose())}>Fertig</button>
        </div>
      ) : (
        <>
          <div className="rb-form">
            {selfChange && (
              <Field><label>Aktuelles Passwort</label>
                <input type="password" autoComplete="current-password" autoFocus value={cur} onChange={(e) => setCur(e.target.value)} placeholder="bisheriges Passwort" />
              </Field>
            )}
            <Field><label>Neues Passwort</label>
              <input type="password" autoComplete="new-password" autoFocus={!selfChange} value={pw} onChange={(e) => setPw(e.target.value)} placeholder="neues Passwort" />
              <PasswordRules pw={pw} />
              {selfChange && pw && pw === cur && <div className="rb-hint" style={{ color: ink(RED) }}><X size={12} /> {SAME_PASSWORD_ERROR}</div>}
            </Field>
            <Field><label>Wiederholen</label>
              <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="Passwort wiederholen" />
            </Field>
            {error && <div className="rb-login-error"><AlertTriangle size={14} /> {error}</div>}
          </div>
          <div className="rb-modal-foot">
            {!forced && <button className="rb-ghost" onClick={onClose}>Abbrechen</button>}
            <button className="rb-go" onClick={submit}><Check size={16} /> Speichern</button>
          </div>
        </>
      )}
    </Modal>
  );
}

/* ================================================================== */
/*  Main Board                                                        */
/* ================================================================== */
function Board() {
  const [fleet, setFleet] = useState(null);
  const [cfg, setCfg] = useState(DEFAULT_CONFIG);
  const [view, setView] = useState("board"); // "board" | "bookings"
  const { skin, choice: skinChoice, setChoice: setSkin } = useSkin();
  const [presence, setPresence] = useState([]);
  const [crewOnline, setCrewOnline] = useState([]);   // verbundene Groundcrew (nur Dispatch/Admin)
  const [showCrew, setShowCrew] = useState(false);
  const [connected, setConnected] = useState(false);
  const [rejected, setRejected] = useState(null);
  // Admin-Vorschau: das Board so zeigen, wie eine andere Rolle es sieht.
  // Nur Darstellung – der Server behandelt das Konto weiter als Admin, deshalb
  // sind Aktionen in der Vorschau gesperrt (sonst liefen sie mit Admin-Rechten).
  const [viewAs, setViewAs] = useState(null);
  const previewRef = useRef(false);
  // SMS: Protokoll und Server-Status kommen mit jeder state-Nachricht.
  const [smsLog, setSmsLog] = useState({});
  const [smsStatus, setSmsStatus] = useState(null);
  const [waLinks, setWaLinks] = useState({}); // WhatsApp-Chats je Buchung (Nummer gekürzt)
  const [pilotRequests, setPilotRequests] = useState([]); // offene Pilot-Links (nur Admin)
  const [messages, setMessages] = useState({ inbox: [], sent: [] });
  const [showMessages, setShowMessages] = useState(false);
  const [ackBusy, setAckBusy] = useState(false);
  const [smsFor, setSmsFor] = useState(null); // { acId, groupId }
  // Druckstation: Aufträge vom Server, ob irgendwo eine Station läuft, und ob
  // DIESES Gerät die Station ist (nur in diesem Browser gemerkt).
  const [printJobs, setPrintJobs] = useState([]);
  const [stationOnline, setStationOnline] = useState(false);
  const [checklist, setChecklist] = useState(null);
  const [showChecklist, setShowChecklist] = useState(false);
  const [printNote, setPrintNote] = useState(null); // { text, warn?, local? }
  const [isStation, setIsStation] = useState(() => { try { return localStorage.getItem(STATION_KEY) === "1"; } catch (_) { return false; } });
  const stationRef = useRef(isStation);
  const [devicePrint, setDevicePrintState] = useState(() => { try { return localStorage.getItem(DEVICE_PRINT_KEY) || ""; } catch (_) { return ""; } });
  const setDevicePrint = (m) => {
    setDevicePrintState(m || "");
    try { if (m) localStorage.setItem(DEVICE_PRINT_KEY, m); else localStorage.removeItem(DEVICE_PRINT_KEY); } catch (_) {}
  };
  const [showPrintSetup, setShowPrintSetup] = useState(false);
  const [showGuests, setShowGuests] = useState(false);
  useEffect(() => {
    if (!printNote) return;
    const t = setTimeout(() => setPrintNote(null), printNote.warn ? 15000 : 5000);
    return () => clearTimeout(t);
  }, [printNote]);
  const setStation = (on) => {
    stationRef.current = on;
    setIsStation(on);
    try { if (on) localStorage.setItem(STATION_KEY, "1"); else localStorage.removeItem(STATION_KEY); } catch (_) {}
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "printStation", on }));
  };
  // Hinweis nach ein paar Sekunden von selbst ausblenden - er darf die
  // Bedienung am Stand nicht blockieren.
  useEffect(() => {
    if (!rejected) return;
    const t = setTimeout(() => setRejected(null), 6000);
    return () => clearTimeout(t);
  }, [rejected]);
  const [, setTick] = useState(0);

  // Auth
  const [authStatus, setAuthStatus] = useState("checking"); // 'checking'|'login'|'ready'
  const [role, setRole] = useState(null);
  const [username, setUsername] = useState(null);
  const [userId, setUserId] = useState(null);

  // Modals
  const [booking, setBooking] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [showFleet, setShowFleet] = useState(false);
  const [showUsers, setShowUsers] = useState(false);
  const [changePwFor, setChangePwFor] = useState(null); // {userId, username}
  const [showDisclaimer, setShowDisclaimer] = useState(false);
  const [show2fa, setShow2fa] = useState(false);
  const [mustChange, setMustChange] = useState(false);

  const wsRef = useRef(null);
  const queueRef = useRef([]);

  // Was diese Rolle darf, steht in der Rechte-Tabelle (config.rights, vom
  // Admin im Betrieb änderbar). Der Server prüft dieselbe Tabelle.
  const isRealAdmin = role === "admin";
  const preview = isRealAdmin && viewAs ? viewAs : null;
  previewRef.current = !!preview;
  const uiRole = preview || role;
  const perm = {};
  for (const { key } of CAPABILITIES) perm[key] = canDo(cfg, uiRole, key);
  const canSettings = uiRole === "admin" || perm.texts || perm.sms;
  // Admin-Checkliste: Auto-Punkte live aus dem aktuellen Stand, Häkchen vom Server.
  const checkEval = isRealAdmin ? evaluateChecklist({ checklist, fleet, config: cfg, smsStatus, stationOnline, now: Date.now() }) : null;
  // Viewer bekommt vom Server einen bereinigten Stand – die Vorschau bereinigt selbst.
  const fleetView = preview === "viewer" ? redactFleetForViewer(fleet) : fleet;

  // Auth: check sessionStorage on first load
  useEffect(() => {
    const t = sessionStorage.getItem("rb_token");
    if (!t) { setAuthStatus("login"); return; }
    setRole(sessionStorage.getItem("rb_role"));
    setUsername(sessionStorage.getItem("rb_username"));
    setUserId(sessionStorage.getItem("rb_userId"));
    // WS connection will confirm or reject
  }, []);

  // WebSocket
  useEffect(() => {
    if (authStatus === "login") return; // not yet authenticated
    let stop = false, ws;
    const connect = () => {
      if (stop) return;
      const token = sessionStorage.getItem("rb_token") || "";
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const base = import.meta.env?.DEV ? "ws://localhost:3000" : `${proto}://${location.host}`;
      ws = new WebSocket(base);
      wsRef.current = ws;
      ws.onopen = () => { setConnected(true); ws.send(JSON.stringify({ type: "auth", token })); if (stationRef.current) ws.send(JSON.stringify({ type: "printStation", on: true })); queueRef.current.forEach((a) => ws.send(JSON.stringify(a))); queueRef.current = []; };
      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(e.data);
          if (m.type === "authError") {
            sessionStorage.clear();
            setAuthStatus("login");
            setFleet(null);
            stop = true;
            ws.close();
            return;
          }
          if (m.type === "presence") { setPresence(m.users || []); return; }
          if (m.type === "crew") { setCrewOnline(m.users || []); return; }
          // Konto muss erst das Passwort ändern: der Server schickt bis dahin
          // keinen Board-Stand (auch nach einem Neuladen der Seite).
          if (m.type === "mustChange") { setMustChange(true); return; }
          if (m.type === "actionRejected") {
            // Der Server hat die Aktion verworfen; die gleich folgende
            // state-Nachricht setzt den lokalen Stand wieder gerade.
            setRejected(REJECT_TEXT[m.reason] || REJECT_TEXT.forbidden);
            return;
          }
          if (m.type === "state") {
            setFleet(m.fleet);
            if (m.config) setCfg(m.config);
            if (m.smsLog) setSmsLog(m.smsLog);
            setWaLinks(m.waLinks || {});
            setPrintJobs(Array.isArray(m.printJobs) ? m.printJobs : []);
            setStationOnline(!!m.printStationOnline);
            setChecklist(m.checklist || null);
            setPilotRequests(Array.isArray(m.pilotRequests) ? m.pilotRequests : []);
            if (m.smsStatus) setSmsStatus(m.smsStatus);
            if (m.messages) setMessages(m.messages);
            if (m.role) {
              setRole(m.role); setUsername(m.username); setUserId(m.userId);
              // Auch merken: sonst rendert das Board nach einem Neuladen kurz
              // mit der alten Rolle, bis der Server geantwortet hat.
              try { sessionStorage.setItem("rb_role", m.role); } catch (_) {}
            }
            setAuthStatus("ready");
          }
        } catch (_) {}
      };
      // stop=true heißt: diese Verbindung wurde bewusst abgeräumt. Ohne die
      // Prüfung setzt ihr onclose die Anzeige auf "offline", obwohl die
      // Nachfolgeverbindung längst steht.
      ws.onclose = () => { if (stop) return; setConnected(false); setTimeout(connect, 1500); };
      ws.onerror = () => { try { ws.close(); } catch (_) {} };
    };
    connect();
    return () => { stop = true; try { ws && ws.close(); } catch (_) {} };
  }, [authStatus]);

  useEffect(() => { const i = setInterval(() => setTick((t) => t + 1), 1000); return () => clearInterval(i); }, []);

  const dispatch = useCallback((action) => {
    if (previewRef.current) { setRejected(REJECT_TEXT.preview); return; }
    if (isConfigAction(action.type)) setCfg((c) => applyConfig(c, action));
    else setFleet((f) => (Array.isArray(f) ? applyAction(f, action) : f));
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(action));
    else queueRef.current.push(action);
  }, []);
  const saveConfig = (patch) => dispatch({ type: "setConfig", patch });

  const startNow = (id, g) => dispatch({ type: "startNow", acId: id, group: g, ts: Date.now() });
  const addBacklog = (id, g) => dispatch({ type: "addBacklog", acId: id, group: g });
  const pullToBriefing = (id, gId) => dispatch({ type: "pullToBriefing", acId: id, groupId: gId, ts: Date.now(), leadMin: earlyBriefMinOf(cfg) });
  const cancelNext = (id) => dispatch({ type: "cancelNext", acId: id });
  // Kein Auto-Druck in der Admin-Vorschau: die zugehörige Aktion ist dort gesperrt.
  // Modus „Druckstation“: Auftrag an den Server, gedruckt wird am Gerät mit Drucker.
  const printForBriefing = (ac, group) => {
    if (previewRef.current || !ac || !group) return;
    if (effectivePrintMode(cfg, devicePrint) !== "station") { printLoadSheet(ac, group, cfg); return; }
    const local = () => { setPrintNote(null); printLoadSheet(ac, group, cfg); };
    // Kurz warten: die Board-Aktion (z. B. „Direkt ins Briefing“) läuft per
    // WebSocket und muss beim Server angekommen sein, bevor er die Gruppe sucht.
    const send = async (retry) => {
      try {
        const r = await apiFetch("/api/print", { method: "POST", body: { acId: ac.id, groupId: group.id } });
        const d = await r.json().catch(() => ({}));
        if (r.status === 404 && retry) return setTimeout(() => send(false), 1500);
        if (!r.ok) return setPrintNote({ warn: true, text: `Druckauftrag fehlgeschlagen: ${d.error || r.status}`, local });
        setPrintNote(d.stationOnline
          ? { text: `Beladeplan ${ac.reg} an die Druckstation geschickt.` }
          : { warn: true, text: `Keine Druckstation verbunden – der Auftrag wartet, bis sie wieder online ist.`, local });
      } catch (_) {
        setPrintNote({ warn: true, text: "Keine Verbindung zum Server – Druckauftrag nicht angekommen.", local });
      }
    };
    setTimeout(() => send(true), 500);
  };

  /* Druckstation: offene Aufträge nacheinander übernehmen und drucken.
     Mit Chrome/Edge im Modus --kiosk-printing geht das ohne Druckdialog. */
  const stationBusy = useRef(false);
  const stationTried = useRef(new Set());
  const [stationKick, setStationKick] = useState(0);
  const stationPrint = isStation && !preview;
  useEffect(() => {
    if (!stationPrint || stationBusy.current) return;
    const now = Date.now();
    const next = printJobs.find((j) => j && !stationTried.current.has(j.id) && j.ac && j.g
      && (j.status === "pending" || (j.status === "printing" && now - (j.claimedTs || 0) > CLAIM_TIMEOUT_MS)));
    if (!next) return;
    stationBusy.current = true;
    stationTried.current.add(next.id);
    (async () => {
      try {
        const r = await apiFetch(`/api/print/${encodeURIComponent(next.id)}/claim`, { method: "POST" });
        if (r.ok) {
          let ok = true, error = "";
          try { printLoadSheet(next.ac, next.g, cfg); } catch (e) { ok = false; error = String((e && e.message) || e); }
          // Druck abwarten, bevor der nächste das Druck-iframe ersetzt.
          await new Promise((res) => setTimeout(res, 4000));
          await apiFetch(`/api/print/${encodeURIComponent(next.id)}/done`, { method: "POST", body: { ok, error } });
        }
      } catch (_) {
        stationTried.current.delete(next.id); // Netz weg: später nochmal
        await new Promise((res) => setTimeout(res, 3000));
      }
      stationBusy.current = false;
      setStationKick((k) => k + 1);
    })();
  }, [stationPrint, printJobs, stationKick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Station: Bildschirm wach halten, solange der Tab sichtbar ist.
  useEffect(() => {
    if (!stationPrint || !navigator.wakeLock) return;
    let lock = null, alive = true;
    const get = () => { if (document.visibilityState === "visible") navigator.wakeLock.request("screen").then((l) => { if (alive) lock = l; else l.release(); }).catch(() => {}); };
    get();
    document.addEventListener("visibilitychange", get);
    return () => { alive = false; document.removeEventListener("visibilitychange", get); try { lock && lock.release(); } catch (_) {} };
  }, [stationPrint]);
  const reprint = async (id) => {
    try {
      const r = await apiFetch(`/api/print/${encodeURIComponent(id)}/reprint`, { method: "POST" });
      if (!r.ok) setPrintNote({ warn: true, text: "Nochmal drucken fehlgeschlagen." });
    } catch (_) { setPrintNote({ warn: true, text: "Keine Verbindung zum Server." }); }
  };

  const pullToBriefingPrint = (id, gId) => {
    const ac = fleet.find((a) => a.id === id);
    const grp = ac ? (gId ? ac.backlog.find((x) => x.id === gId) : ac.backlog[0]) : null;
    pullToBriefing(id, gId);
    if (perm.print && cfg.autoPrint !== false) printForBriefing(ac, grp);
  };
  const board = (id) => dispatch({ type: "board", acId: id, ts: Date.now() });
  const takeoff = (id) => dispatch({ type: "takeoff", acId: id, ts: Date.now() });
  const land = (id) => dispatch({ type: "land", acId: id, ts: Date.now() });
  const cancelActive = (id, back) => dispatch({ type: "cancelActive", acId: id, back });
  const removeBacklog = (id, gId) => dispatch({ type: "removeBacklog", acId: id, groupId: gId });
  const reorderBacklog = (id, gId, toIndex) => dispatch({ type: "reorderBacklog", acId: id, groupId: gId, toIndex });
  const toggleAus = (id) => dispatch({ type: "toggleAus", acId: id });
  // Einen Schritt zurück (versehentlich gedrückt).
  const unboard = (id) => dispatch({ type: "unboard", acId: id, ts: Date.now() });
  const untakeoff = (id) => dispatch({ type: "untakeoff", acId: id, ts: Date.now() });
  const unland = (id) => dispatch({ type: "unland", acId: id, ts: Date.now() });
  const addBlock = (id, b) => dispatch({ type: "addBlock", acId: id, block: { id: uid(), ...b } });
  const removeBlock = (id, bId) => dispatch({ type: "removeBlock", acId: id, blockId: bId });
  const saveAircraft = (ac) => dispatch({ type: "saveAircraft", ac });
  const setFleetTimes = (cycleMin, flightMin) => dispatch({ type: "setFleetTimes", cycleMin, flightMin });
  const createAircraft = (ac) => dispatch({ type: "createAircraft", ac });
  const removeAircraft = (id) => dispatch({ type: "removeAircraft", acId: id });
  const resetFleet = () => dispatch({ type: "reset" });
  const importFleet = (fl) => dispatch({ type: "importFleet", fleet: fl });
  const endOfDay = () => dispatch({ type: "endOfDay" });

  const doAddPassenger = (acId, where, groupId, updatedGroup) =>
    dispatch({ type: "addPassenger", acId, where, groupId, group: updatedGroup });
  const doRemovePassenger = (acId, where, groupId, updatedGroup) =>
    dispatch({ type: "removePassenger", acId, where, groupId, group: updatedGroup });
  const doMoveGroup = (params) => dispatch({ type: "moveGroup", ...params, ts: Date.now() });
  const doSetSeating = (acId, where, groupId, seatIdx, manual) =>
    dispatch({ type: "setSeating", acId, where, groupId, seatIdx, manual, ts: Date.now(), by: username || "" });

  const logout = async () => {
    try { await apiFetch("/api/logout", { method: "POST" }); } catch (_) {}
    sessionStorage.clear();
    setAuthStatus("login");
    setFleet(null);
    setRole(null);
    setUsername(null);
  };

  // ---- Auth: Login + Checking screens ----
  if (authStatus === "checking") {
    return (
      <SkinPage className="rb-loading"><Plane size={40} strokeWidth={1.5} /><span>Lade …</span></SkinPage>
    );
  }
  if (authStatus === "login") {
    return <LoginPage onLogin={(data) => {
      setRole(data.role); setUsername(data.username); setUserId(data.userId);
      if (data.mustChange) setMustChange(true);
      // Ein Zustandswechsel genügt: der WS-Effekt hängt an authStatus und
      // läuft dadurch an. Der frühere Zwischenschritt über "ws-connecting"
      // hat ihn zweimal ausgelöst und zwei Verbindungen aufgebaut.
      setAuthStatus("connecting");
    }} />;
  }
  if (mustChange) {
    return (
      <SkinPage className="rb-login-bg">
        <ChangePasswordModal userId={userId} username={username} self forced onClose={() => {}} onDone={() => setMustChange(false)} />
      </SkinPage>
    );
  }
  // waiting for WS to confirm
  if (!fleet) return (
    <SkinPage className="rb-loading"><Plane size={40} strokeWidth={1.5} />
      <span>{connected ? "Stand wird geladen …" : "Verbinde mit Server …"}</span></SkinPage>
  );

  const count = (s) => fleet.filter((a) => a.status === s && !(s === "frei" && isBlockedNow(a, Date.now()))).length;
  const blGroups = fleet.reduce((n, a) => n + a.backlog.length, 0);
  const blGuests = fleet.reduce((n, a) => n + a.backlog.reduce((m, g) => m + g.guests, 0), 0);
  const detail = detailId ? fleetView.find((a) => a.id === detailId) : null;
  const roleMeta = ROLE_META[uiRole] || ROLE_META.viewer;
  const totFlights = fleet.reduce((n, a) => n + (a.flights || 0), 0);
  const overdueCount = fleet.filter((a) => overdueMin(a) != null).length;
  const totGuests = fleet.reduce((n, a) => n + (a.guestsFlown || 0), 0);
  // Gruppengrößen richten sich nach dem größten Flieger der Flotte, nicht fest 1-3.
  const nowSlots = Date.now();
  const slotSizes = Array.from({ length: Math.min(Math.max(0, ...fleet.map(capOf)), 6) }, (_, i) => i + 1);

  const smsCfg = smsConfig(cfg);
  const smsCtx = { log: preview === "viewer" ? {} : smsLog, wa: preview === "viewer" ? {} : waLinks, cfg: smsCfg, status: smsStatus, canSend: perm.smsSend, open: (acId, groupId) => setSmsFor({ acId, groupId }) };
  const smsTarget = smsFor ? (() => { const a0 = fleet.find((x) => x.id === smsFor.acId); const g0 = a0 && (a0.active && a0.active.id === smsFor.groupId ? a0.active : (a0.backlog || []).find((x) => x.id === smsFor.groupId)); return g0 ? { ac: a0, g: g0 } : null; })() : null;

  // Seltener gebraucht: auf breiten Schirmen Symbole in der Kopfzeile, am Handy im Konto-Menü.
  const rareActions = [
    perm.message && { Icon: Megaphone, label: "Nachricht an Helfer", run: () => setShowMessages(true) },
    canSettings && { Icon: Settings, label: "Flotte & W&B", run: () => setShowFleet(true) },
    uiRole === "admin" && { Icon: UserCog, label: "Benutzerverwaltung", run: () => setShowUsers(true) },
    perm.print && { Icon: Printer, label: isStation ? "Druckstation aktiv – Druckeinstellung ändern" : "Wo druckt dieses Gerät?", on: isStation, run: () => setShowPrintSetup(true) },
  ].filter(Boolean);
  const checkAction = isRealAdmin && !preview && checkEval
    ? { Icon: ListChecks, label: checkEval.complete ? "Checkliste fertig" : `Checkliste ${checkEval.done}/${checkEval.total}`, run: () => setShowChecklist(true) } : null;
  const viewAsSelect = (
    <select className="rb-viewas" aria-label="Ansicht" value={viewAs || ""} onChange={(e) => { setViewAs(e.target.value || null); setDetailId(null); setBooking(false); setRejected(null); }}
      title="Board aus der Sicht einer Rolle ansehen (nur Vorschau)">
      <option value="">Ansicht: Admin</option>
      {RIGHT_ROLES.map((r) => <option key={r} value={r}>Ansicht als {ROLE_META[r].label}</option>)}
    </select>
  );

  return (
    <SmsContext.Provider value={smsCtx}>
    <div className={skinClass(skin)}>
      <style>{CSS + SKIN_CSS}</style>
      <div className="rb-watermark" aria-hidden="true" style={{ backgroundImage: `url(${LOGO_URL})` }} />

      <header className="rb-header">
        <div className="rb-brand">
          <div className="rb-brand-mark"><Plane size={20} strokeWidth={2} /></div>
          <div><h1>{APP_TITLE}</h1><p>{cfg.subtitle || ""}</p></div>
        </div>
        {perm.book && (
          <button className="rb-primary" onClick={() => setBooking(true)}><Plus size={18} /> Neue Buchung</button>
        )}
        <div className="rb-stats">
          <Stat color={STATUS.frei.color} value={count("frei")} label="frei" />
          <Stat color={STATUS.briefing.color} value={count("briefing")} label="Briefing" />
          <Stat color={STATUS.boarded.color} value={count("boarded")} label="Geboarded" />
          <Stat color={STATUS.luft.color} value={count("luft")} label="in der Luft" />
          <Stat color={AMBER} value={`${blGroups}`} sub={`${blGuests} ${blGuests === 1 ? "Gast" : "Gäste"}`} label="Backlog" />
          <div className="rb-counter" title="Geflogene Flüge / transportierte Gäste insgesamt">
            <PlaneIcon size={14} />
            <span><b>{totFlights}</b> Flüge</span>
            <span className="rb-counter-sep">·</span>
            <span><b>{totGuests}</b> {totGuests === 1 ? "Gast" : "Gäste"}</span>
          </div>
          {slotSizes.length > 0 && (
            <div className="rb-slotfree" title="Wann der nächste Platz für eine Gruppe dieser Größe verfügbar wäre – als eigener Slot oder durch Dazubuchen zu einer wartenden Gruppe. Maßstab sind die Sitzplätze; ob die Beladung passt, entscheidet die W&B-Prüfung beim Buchen.">
              <Clock size={14} />
              <span className="rb-slotfree-h">Nächster Platz</span>
              {slotSizes.map((n, i) => (
                <React.Fragment key={n}>
                  {i > 0 && <span className="rb-counter-sep">·</span>}
                  <span className="rb-slotfree-e"><b>{n}</b> Pers. <em>{slotLabel(nextFreeForSize(fleet, n, nowSlots), nowSlots)}</em></span>
                </React.Fragment>
              ))}
            </div>
          )}
          {overdueCount > 0 && (
            <div className="rb-overdue-pill" title="Flüge länger als geplante Dauer in der Luft"><AlertTriangle size={14} /> {overdueCount} überfällig</div>
          )}
        </div>
        <div className="rb-actions">
          <div className="rb-viewtoggle">
            <button className={view === "board" ? "on" : ""} aria-pressed={view === "board"} onClick={() => setView("board")} title="Board"><LayoutGrid size={15} /> Board</button>
            <button className={view === "bookings" ? "on" : ""} aria-pressed={view === "bookings"} onClick={() => setView("bookings")} title="Buchungen"><ClipboardList size={15} /> Buchungen</button>
          </div>
          <LiveClock />
          <span className="rb-conn-wrap" tabIndex={uiRole === "admin" ? 0 : undefined}>
            <span className="rb-conn" aria-label={connected ? "Verbunden" : "Offline"} role="img" title={connected ? (uiRole === "admin" ? "Verbunden – Liste der angemeldeten Nutzer (hover)" : "Mit Server verbunden") : "Keine Verbindung zum Server"} style={{ color: ink(connected ? STATUS.frei.color : RED), borderColor: (connected ? STATUS.frei.color : RED) + "55" }}>
              {connected ? <Wifi size={15} /> : <WifiOff size={15} />}<span className={"rb-conn-lbl" + (connected ? " ok" : "")}>{connected ? "verbunden" : "offline"}</span>
            </span>
            {uiRole === "admin" && (
              <div className="rb-presence-pop">
                <div className="rb-presence-h">Verbunden ({presence.length})</div>
                {presence.length === 0 && <div className="rb-presence-row" style={{ color: "var(--txt2)" }}>–</div>}
                {presence.map((u, i) => { const m = ROLE_META[u.role] || ROLE_META.viewer; const Icon = m.Icon; return (
                  <div key={i} className="rb-presence-row"><Icon size={12} style={{ color: ink(m.color) }} /> <b>{u.username}</b> <span style={{ color: "var(--txt2)" }}>· {m.label}</span></div>
                ); })}
              </div>
            )}
          </span>
          {isRealAdmin && viewAsSelect}
          {checkAction && (
            <button className={"rb-check-badge" + (checkEval.complete ? " ok" : "")} onClick={checkAction.run}
              title={checkEval.complete ? "Checkliste für heute erledigt" : "Checkliste für den Veranstaltungstag – noch nicht fertig"}>
              <ListChecks size={15} /> {checkAction.label}
            </button>
          )}
          {(uiRole === "admin" || uiRole === "dispatch") && (() => {
            const cs = crewStatus(fleet, crewOnline);
            const free = cs.filter((c) => !c.busy).length;
            const waiting = readyAircraft(fleet, Date.now()).length;
            const alert = free > 0 && waiting > 0;
            return (
              <button className={"rb-icon-btn rb-crew-btn" + (alert ? " alert" : "")} title={`Groundcrew: ${free} frei von ${cs.length} verbunden${alert ? ` · ${waiting} Flieger warten aufs Briefing` : ""}`} aria-label="Freie Groundcrew" onClick={() => setShowCrew(true)}>
                <HardHat size={19} />{cs.length > 0 && <span className="rb-crew-count">{free}</span>}
              </button>
            );
          })()}
          {perm.guestlist && uiRole !== "viewer" && (
            <button className="rb-icon-btn" title="Gästeliste & Ticketsuche" aria-label="Gästeliste & Ticketsuche" onClick={() => setShowGuests(true)}><Search size={19} /></button>
          )}
          {rareActions.map(({ Icon, label, on, run }) => (
            <button key={label} className={"rb-icon-btn rb-rare" + (on ? " rb-station-on" : "")} title={label} aria-label={label} onClick={run}><Icon size={19} /></button>
          ))}
          <AccountMenu username={username} roleMeta={roleMeta} preview={!!preview} skin={skinChoice}
            actions={checkAction ? [checkAction, ...rareActions] : rareActions} viewAs={isRealAdmin ? viewAsSelect : null}
            onPassword={() => setChangePwFor({ userId, username })} on2fa={() => setShow2fa(true)}
            onSkin={setSkin} onLogout={logout} />
        </div>
      </header>

      {preview && (
        <div className="rb-preview-band" role="status">
          <Eye size={15} /> Vorschau: So sieht die Rolle <b>{roleMeta.label}</b> das Board. Aktionen sind gesperrt.
          <button className="rb-mini" onClick={() => { setViewAs(null); setRejected(null); }}>Vorschau beenden</button>
        </div>
      )}
      {rejected && (
        <div className="rb-rejected" role="status">
          <AlertTriangle size={15} /> {rejected}
          <button className="rb-rejected-x" aria-label="Meldung ausblenden" onClick={() => setRejected(null)} title="Ausblenden"><X size={14} /></button>
        </div>
      )}
      {printNote && (
        <div className={printNote.warn ? "rb-rejected" : "rb-print-note"} role="status">
          <Printer size={15} /> {printNote.text}
          {printNote.local && <button className="rb-mini" onClick={printNote.local}>Hier drucken</button>}
          <button className="rb-rejected-x" aria-label="Meldung ausblenden" onClick={() => setPrintNote(null)} title="Ausblenden"><X size={14} /></button>
        </div>
      )}
      {stationPrint && <PrintStationPanel jobs={printJobs} onReprint={reprint} onStop={() => { if (confirm("Druckstation auf diesem Gerät beenden?")) setStation(false); }} />}
      {!isStation && perm.print && effectivePrintMode(cfg, devicePrint) === "station" && !stationOnline && (
        <div className="rb-rejected" role="status" style={{ opacity: 0.85 }}>
          <AlertTriangle size={15} /> Druckstation nicht verbunden – Beladepläne warten, bis sie wieder online ist.
        </div>
      )}

      {perm.sms && !smsCfg.dryRun && smsStatus && !smsStatus.tokenConfigured && (
        <div className="rb-rejected" role="alert">
          <AlertTriangle size={15} /> SMS: Echter Versand ist eingestellt, aber der Zugang zum SMS-Dienst ist auf dem Server nicht hinterlegt – es werden keine SMS verschickt.
        </div>
      )}

      {view === "board" ? (
        <main className="rb-grid">
          {fleetView.map((ac) => (
            <Strip key={ac.id} ac={ac} role={uiRole} perm={perm} backlogWarn={backlogWarnOf(cfg)} leadMin={earlyBriefMinOf(cfg)}
              onOpen={() => setDetailId(ac.id)}
              onPrimary={() => {
                if (isBlockedNow(ac, Date.now())) return;
                if (ac.status === "frei" && ac.backlog.length) { if (perm.briefing) pullToBriefingPrint(ac.id); return; }
                if (perm.board && ac.status === "briefing") { const h = takeoffHold(ac, Date.now()); if (h) { setRejected(`${ac.reg}: Boarding erst ab ${fmtHM(h.until)} – der Flug würde in die Sperre ${h.block ? `${fmtHM(h.block.s)}–${fmtHM(h.block.e)}` : ""} laufen.`); return; } return board(ac.id); }
                if (perm.fly && ac.status === "boarded") { const h = takeoffHold(ac, Date.now()); if (h) { setRejected(`${ac.reg}: Start erst ab ${fmtHM(h.until)} – der Flug würde in die Sperre ${h.block ? `${fmtHM(h.block.s)}–${fmtHM(h.block.e)}` : ""} laufen.`); return; } return takeoff(ac.id); }
                if (perm.fly && ac.status === "luft") return land(ac.id);
                if (perm.briefing && ac.status === "luft" && canBriefNext(ac, Date.now(), earlyBriefMinOf(cfg))) return pullToBriefingPrint(ac.id);
                if (perm.aus && ac.status === "aus") return toggleAus(ac.id);
              }} />
          ))}
        </main>
      ) : (
        <BookingsView fleet={fleetView} backlogWarn={backlogWarnOf(cfg)} canReorder={perm.move} onReorder={reorderBacklog} onOpen={(id) => setDetailId(id)} />
      )}

      <footer className="rb-foot">
        <button type="button" className="rb-disclaimer-btn" onClick={() => setShowDisclaimer(true)} title="Hinweise & Haftung"><Info size={12} /> Hinweise &amp; Haftung</button>
        <div className="rb-version rb-version-fixed">Version {APP_VERSION}</div>
        <div className="rb-copyright" aria-hidden="true">{COPYRIGHT}</div>
      </footer>

      {booking && (
        <BookingModal fleet={fleet} backlogWarn={backlogWarnOf(cfg)} canStartNow={perm.book && perm.briefing} onClose={() => setBooking(false)}
          onStartNow={(id, g) => {
            startNow(id, g);
            // Die Kasse druckt nicht: den Beladeplan holt die Groundcrew selbst (Detail → „Beladeplan“).
            const ac = fleet.find((a) => a.id === id);
            if (uiRole !== "kasse" && perm.print && cfg.autoPrint !== false) printForBriefing(ac, g);
            setBooking(false);
          }}
          onBacklog={(id, g) => { addBacklog(id, g); setBooking(false); }}
          onAddToGroup={(id, where, groupId, g) => { doAddPassenger(id, where, where === "backlog" ? groupId : undefined, g); setBooking(false); }} />
      )}
      {detail && (
        <DetailModal ac={detail} fleet={fleetView} role={uiRole} perm={perm} leadMin={earlyBriefMinOf(cfg)} onCancelNext={() => cancelNext(detail.id)}
          onClose={() => setDetailId(null)}
          onBoard={() => board(detail.id)} onTakeoff={() => takeoff(detail.id)} onLand={() => land(detail.id)}
          onUnboard={() => unboard(detail.id)} onUntakeoff={() => untakeoff(detail.id)} onUnland={() => unland(detail.id)}
          onCancel={(b) => cancelActive(detail.id, b)} onPull={(g) => pullToBriefingPrint(detail.id, g)}
          onPrint={(g) => printForBriefing(detail, g)}
          onRemove={(g) => removeBacklog(detail.id, g)} onReorder={(g, to) => reorderBacklog(detail.id, g, to)} onToggleAus={() => toggleAus(detail.id)}
          onAddBlock={(b) => addBlock(detail.id, b)} onRemoveBlock={(b) => removeBlock(detail.id, b)}
          onRemovePassenger={doRemovePassenger} onMoveGroup={doMoveGroup} onSetSeating={doSetSeating} />
      )}
      {smsTarget && <SmsDialog ac={smsTarget.ac} g={smsTarget.g} onClose={() => setSmsFor(null)} />}
      {showFleet && <FleetModal fleet={fleet} pilotRequests={pilotRequests} cfg={cfg} perm={perm} isAdmin={uiRole === "admin"} onSaveConfig={saveConfig} onSmsAction={dispatch} onImportFleet={importFleet} onEndOfDay={endOfDay} onClose={() => setShowFleet(false)}
        onSaveAircraft={saveAircraft} onSetFleetTimes={setFleetTimes} onCreateAircraft={createAircraft} onRemoveAircraft={removeAircraft} onReset={resetFleet} />}
      {showMessages && <MessagesModal sent={messages.sent || []} onClose={() => setShowMessages(false)} />}
      {(messages.inbox || []).length > 0 && (() => {
        const msg = messages.inbox[0];
        const ack = async () => {
          setAckBusy(true);
          try { await apiFetch(`/api/messages/${msg.id}/ack`, { method: "POST", body: {} }); } catch (_) {}
          // Sofort ausblenden; der Server bestätigt mit dem nächsten Stand.
          setMessages((x) => ({ ...x, inbox: (x.inbox || []).filter((i) => i.id !== msg.id) }));
          setAckBusy(false);
        };
        return (
          <div className="rb-push-overlay" role="alertdialog" aria-modal="true" aria-labelledby="rb-push-h">
            <div className="rb-push-card">
              <div className="rb-push-head"><Megaphone size={20} /> <span id="rb-push-h">Nachricht von {msg.from}</span><em>{fmtHM(msg.ts)}</em></div>
              <p className="rb-push-text">{msg.text}</p>
              {messages.inbox.length > 1 && <p className="rb-hint" style={{ margin: 0 }}>Noch {messages.inbox.length - 1} weitere Nachricht{messages.inbox.length > 2 ? "en" : ""}.</p>}
              <button className="rb-go" disabled={ackBusy} onClick={ack} autoFocus><Check size={16} /> Gelesen – quittieren</button>
            </div>
          </div>
        );
      })()}
      {showCrew && <CrewModal fleet={fleet} crew={crewOnline} readOnly={!!preview} onClose={() => setShowCrew(false)} />}
      {showGuests && <GuestListModal fleet={fleetView} onOpen={(id) => { setShowGuests(false); setDetailId(id); }} onClose={() => setShowGuests(false)} />}
      {showPrintSetup && <PrintSetupModal isStation={isStation} devicePrint={devicePrint} defaultMode={printModeOf(cfg)} stationOnline={stationOnline}
        onChoose={(m) => {
          if (m === "isStation") { if (!isStation) setStation(true); }
          else { if (isStation) setStation(false); setDevicePrint(m); }
          setShowPrintSetup(false);
        }} onClose={() => setShowPrintSetup(false)} />}
      {showChecklist && checkEval && <ChecklistModal ev={checkEval} onClose={() => setShowChecklist(false)} />}
      {showUsers && (
        <UserManagementModal currentUserId={userId} cfg={cfg} onSetRights={(rights) => dispatch({ type: "setRights", rights })} onClose={() => setShowUsers(false)}
          onChangePassword={(uid, un) => { setShowUsers(false); setChangePwFor({ userId: uid, username: un }); }} />
      )}
      {changePwFor && (
        <ChangePasswordModal userId={changePwFor.userId} username={changePwFor.username} self={changePwFor.userId === userId} onClose={() => setChangePwFor(null)} />
      )}
      {showDisclaimer && <DisclaimerModal onClose={() => setShowDisclaimer(false)} />}
      {show2fa && <TwoFactorModal onClose={() => setShow2fa(false)} />}
    </div>
    </SmsContext.Provider>
  );
}

/* ================================================================== */
/*  Strip                                                             */
/* ================================================================== */
function Strip({ ac, role, perm, onOpen, onPrimary, backlogWarn, leadMin }) {
  const briefNext = canBriefNext(ac, Date.now(), leadMin);
  const blocked = isBlockedNow(ac, Date.now());
  const s = blocked ? STATUS.gesperrt : STATUS[ac.status];
  const a = ac.active;
  const cap = capOf(ac);
  const blFreeSeats = (ac.backlog || []).reduce((m, g) => Math.max(m, cap - (g.guests || 0)), 0);
  const showFreeSeats = ac.status === "frei" && cap >= 2 && blFreeSeats > 0;

  let actionLabel = null, ActionIcon = Plus;
  if (blocked) { /* gesperrt: kein Schritt möglich, bis die Sperre endet */ }
  else if (ac.status === "frei" && ac.backlog.length) { actionLabel = "Gäste holen"; ActionIcon = Users; }
  else if (ac.status === "briefing") { const h = takeoffHold(ac, Date.now()); actionLabel = h ? `Boarding ab ${fmtHM(h.until)}` : "Geboarded"; ActionIcon = h ? Clock : Check; }
  else if (ac.status === "boarded") { const h = takeoffHold(ac, Date.now()); actionLabel = h ? `Start ab ${fmtHM(h.until)}` : "Gestartet"; ActionIcon = h ? Clock : Plane; }
  else if (ac.status === "luft") {
    // Wer nicht landen darf (Groundcrew), holt hier schon die nächste Gruppe.
    if (!perm.fly && perm.briefing && briefNext) { actionLabel = "Nächste holen"; ActionIcon = Users; }
    else { actionLabel = "Gelandet"; ActionIcon = RotateCcw; }
  }
  else if (ac.status === "aus") { actionLabel = "In Betrieb"; ActionIcon = Power; }

  // Buchung läuft zentral über „Neue Buchung" – je Flieger nur Dispatch-Aktionen.
  // Der Knopf erscheint nur, wenn die Rolle den nächsten Schritt darf (Rechte-Tabelle).
  const showAction = !!actionLabel && (ac.status === "frei" ? (ac.backlog.length > 0 && perm.briefing)
    : ac.status === "briefing" ? perm.board
    : ac.status === "luft" ? perm.fly || (perm.briefing && briefNext)
    : ac.status === "boarded" ? perm.fly : perm.aus);

  return (
    <div className="rb-strip" style={{ "--st": s.color, background: s.soft, borderColor: s.color + "55" }}>
      <div className="rb-bay" style={{ background: s.color }} />
      <button className="rb-strip-body" onClick={onOpen}>
        <div className="rb-strip-top">
          <div className="rb-reg-wrap">
            <span className="rb-reg"><ColorDot color={ac.color} />{ac.reg}</span>
            <span className="rb-type">{ac.type} · {cap} {cap === 1 ? "Gast" : "Gäste"}{ac.example && <em className="rb-ex"> · Beispiel</em>}</span>
          </div>
          <span className="rb-status-pill" style={{ background: s.color }}>{s.label}</span>
        </div>
        <div className="rb-strip-mid">
          {a ? (
            <>
              <div className="rb-grp">
                <span className="rb-grp-name">{a.label || a.name || "Gruppe"}</span>
                {a.ticket && <span className="rb-ticket-chip">#{a.ticket}</span>}
                <span className="rb-grp-meta">{a.guests} {a.guests === 1 ? "Gast" : "Gäste"}</span>
              </div>
              {ac.status === "luft" ? (
                (() => { const od = overdueMin(ac); return (
                  <div className="rb-air" style={od ? { color: ink(RED), fontWeight: 700 } : undefined}>
                    <Clock size={14} /> {a.takeoffTs ? elapsed(a.takeoffTs) : "0:00"} unterwegs{od ? <span className="rb-overdue-badge"><AlertTriangle size={11} /> überfällig +{od}′</span> : null}
                  </div>
                ); })()
              ) : null}
            </>
          ) : (
            <>
              {(() => { const ab = blocked && activeBlock(ac, Date.now()); return ab ? (
                <div className="rb-empty rb-block-now" style={{ color: ink(RED) }}><Power size={13} /> Gesperrt{ab.reason ? ` · ${ab.reason}` : ""}</div>
              ) : <div className="rb-empty">Kein aktiver Flug</div>; })()}
              {showFreeSeats && (
                <span className="rb-free-seats" style={{ color: ink(AMBER), borderColor: AMBER + "55" }}>
                  <Plus size={10} /> {blFreeSeats} {blFreeSeats === 1 ? "Platz frei" : "Plätze frei"}
                </span>
              )}
            </>
          )}
        </div>
        <div className="rb-strip-foot">
          {ac.next && (
            <span className="rb-blocktag" style={{ color: ink(STATUS.briefing.color), borderColor: STATUS.briefing.color + "88" }} title="Nächste Gruppe ist schon gebrieft – sie ist nach der Landung dran.">
              <Users size={10} /> Nächste im Briefing: {ac.next.label || ac.next.name || (ac.next.passengers && ac.next.passengers[0] && ac.next.passengers[0].name) || "Gruppe"}
            </span>
          )}
          {!ac.next && ac.status === "luft" && (ac.backlog || []).length > 0 && (() => { const from = earlyBriefFromMs(ac, leadMin); return from ? (
            <span className="rb-blocktag" style={{ color: ink(briefNext ? STATUS.frei.color : "var(--txt2)"), borderColor: (briefNext ? STATUS.frei.color : "#8899aa") + "66" }} title="Nächste Gruppe kann schon vor der Landung gebrieft werden.">
              <Users size={10} /> {briefNext ? "Nächste Gruppe jetzt briefen" : `Nächste briefen ab ${fmtHM(from)}`}
            </span>
          ) : null; })()}
          {ac.status !== "aus" && (() => {
            const now = Date.now();
            const ab = activeBlock(ac, now);
            if (ab) return <span className="rb-slot" style={{ color: ink(RED), borderColor: RED + "66" }}><Power size={11} /> gesperrt bis {fmtHM(ab.e)}</span>;
            const slot = nextSlotMs(ac, now);
            const min = Math.round((slot - now) / 60000);
            const free = ac.status === "frei" && !ac.backlog.length;
            const col = free ? STATUS.frei.color : AMBER;
            return (
              <span className="rb-slot" style={{ color: ink(col), borderColor: col + "55" }}>
                <Clock size={11} /> {free ? "jetzt frei" : `frei ab ${fmtHM(slot)}`}{!free && min > 0 && <em> ·{min}′</em>}
              </span>
            );
          })()}
          {(() => { const h = takeoffHold(ac, Date.now()); return h ? <span className="rb-blocktag" style={{ color: ink(RED), borderColor: RED + "88" }} title="Der Flug würde in eine Sperre laufen – Gäste können gebrieft werden, eingestiegen und gestartet wird erst danach."><AlertTriangle size={10} /> {ac.status === "briefing" ? "Boarding" : "Start"} erst ab {fmtHM(h.until)}</span> : null; })()}
          {(() => { const ub = upcomingBlock(ac, Date.now()); return ub ? <span className="rb-blocktag" title={ub.reason || undefined}><Power size={10} /> {ub.afterLanding ? `nach Landung ${ub.min} min` : `${fmtHM(ub.s)}–${fmtHM(ub.e)}`}{ub.reason && <em className="rb-block-why"> · {ub.reason}</em>}</span> : null; })()}
          {ac.status === "aus" && ac.backlog.length > 0 ? (
            <span className="rb-backlog-tag" style={{ color: ink(RED), borderColor: RED + "88", fontWeight: 700 }} title="Flieger außer Betrieb – wartende Gruppen auf andere Flieger verschieben">
              <AlertTriangle size={11} /> {ac.backlog.length} {ac.backlog.length === 1 ? "Gruppe" : "Gruppen"} umbuchen
            </span>
          ) : ac.backlog.length > 0 && (
            <span className="rb-backlog-tag" style={{ color: ink(AMBER), borderColor: AMBER + "66" }}>
              Backlog {ac.backlog.length}
            </span>
          )}
          {ac.backlog.length >= backlogWarn && (
            <span className="rb-backlog-info" title={`Schon ${ac.backlog.length} Gruppen warten (Hinweis ab ${backlogWarn})`} aria-label={`Hinweis: ${ac.backlog.length} Gruppen warten`}>
              <Info size={13} />
            </span>
          )}
          <span className="rb-open-hint">Details <ChevronRight size={13} /></span>
        </div>
      </button>
      {showAction && (
        <button className="rb-action" style={{ background: s.color }} onClick={onPrimary}>
          <ActionIcon size={18} strokeWidth={2.4} /><span>{actionLabel}</span>
        </button>
      )}
    </div>
  );
}

function Stat({ color, value, label, sub }) {
  return (
    <div className="rb-stat">
      <span className="rb-stat-dot" style={{ background: color }} />
      <span className="rb-stat-val">{value}</span>
      <span className="rb-stat-lbl">{label}{sub && <em> · {sub}</em>}</span>
    </div>
  );
}

/* ================================================================== */
/*  Booking Modal                                                     */
/* ================================================================== */
function BookingModal({ fleet, onClose, onStartNow, onBacklog, onAddToGroup, backlogWarn, canStartNow = true }) {
  const maxCap = Math.max(1, ...fleet.map(capOf));
  const [guests, setGuests] = useState(1);
  const [label, setLabel] = useState("");
  const [tickets, setTickets] = useState(Array(maxCap).fill(""));
  const [weights, setWeights] = useState(Array(maxCap).fill(""));
  const [names, setNames] = useState(Array(maxCap).fill(""));
  const [kids, setKids] = useState(Array(maxCap).fill(false));
  const [comment, setComment] = useState("");
  const [phone, setPhone] = useState("");
  const [smsOk, setSmsOk] = useState(false);
  const [selKey, setSelKey] = useState(null);
  const [returnTime, setReturnTime] = useState(addMin(nowHM(), 30));

  const w = weights.slice(0, guests).map(Number);
  const allWeights = w.length === guests && w.every((x) => x > 0);
  const total = w.reduce((a, b) => a + (b || 0), 0);
  const nowMs = Date.now();

  /* ---- Scoring: höherer Score = bessere Empfehlung ---- */
  const scoreAc = (ac) => {
    let s = 0;
    // Gesperrt: buchbar ins Backlog, der Slot liegt dann hinter der Sperre –
    // die Wartezeit unten sortiert ihn automatisch nach hinten.
    if (ac.status === "frei" && !ac.active && !ac.backlog.length && !activeBlock(ac, nowMs)) s += 2000; // sofort frei
    if (capOf(ac) === guests) s += 1000;                                     // exakter Kapazitäts-Fit
    else if (capOf(ac) < guests) return -99999;
    if (capOf(ac) === 3 && guests === 3) s += 500;
    s -= Math.round((nextSlotMs(ac, nowMs) - nowMs) / 60000);
    return s;
  };

  /* ---- NEUE Buchung: freie/Backlog-Flieger nur mit den neuen Gästen ---- */
  const newEvals = fleet.map((ac) => ({ ac, ev: allWeights ? evaluateWB(ac.wb, w) : { state: capOf(ac) >= guests ? "pending" : "cap" } }));
  const newOpts = newEvals
    .filter((e) => e.ev.state === "ok" && e.ac.status !== "aus")
    .map((e) => ({ key: `new:${e.ac.id}`, kind: "new", ac: e.ac, ev: e.ev }));

  /* ---- DAZUBUCHEN: bestehende Buchungen mit freien Plätzen, wenn das
         kombinierte W&B (vorhandene Gäste + neue Person(en)) passt ---- */
  const joinOpts = [];
  if (allWeights) {
    for (const ac of fleet) {
      if (ac.status === "aus") continue;
      const fillable = [];
      // Dazubuchen nur zu wartenden Backlog-Gruppen – nicht zu Fliegern im Briefing/Flug
      for (const bg of ac.backlog) fillable.push({ where: "backlog", groupId: bg.id, g: bg });
      for (const f of fillable) {
        const free = capOf(ac) - f.g.guests;
        if (free < guests) continue;                       // nicht genug freie Plätze
        const combined = [...groupWeights(f.g), ...w];
        const ev = evaluateWB(ac.wb, combined);
        if (ev.state === "ok")
          joinOpts.push({ key: `join:${ac.id}:${f.where}:${f.groupId || "active"}`, kind: "join", ac, ev, group: f.g, where: f.where, groupId: f.groupId });
      }
    }
  }

  const scoreOpt = (o) =>
    o.kind === "join" ? 3000 - Math.round((nextSlotMs(o.ac, nowMs) - nowMs) / 60000) : scoreAc(o.ac);
  const options = [...joinOpts, ...newOpts].sort((a, b) => scoreOpt(b) - scoreOpt(a));

  const excluded = newEvals
    .filter((e) => (e.ev.state !== "pending" && e.ev.state !== "ok") || e.ac.status === "aus")
    .map((e) => ({ ac: e.ac, ev: e.ev, why: e.ac.status === "aus" ? "außer Betrieb" : null }));

  useEffect(() => { if (selKey && !options.find((o) => o.key === selKey)) setSelKey(null); }, [guests, weights.join(",")]); // eslint-disable-line
  useEffect(() => {
    const c = options.find((o) => o.key === selKey);
    if (c && c.kind === "new") setReturnTime(fmtHM(nextSlotMs(c.ac, Date.now())));
    if (c && c.kind === "join") setComment((cur) => cur || c.group.comment || "");
  }, [selKey]); // eslint-disable-line

  const chosen = options.find((o) => o.key === selKey);
  const chosenFree = chosen && chosen.kind === "new" && chosen.ac.status === "frei" && !chosen.ac.active && !activeBlock(chosen.ac, Date.now());

  const ticketSummary = (ps) => ps.map((p) => p.ticket).filter(Boolean).join(", ");
  // Nummer nur speichern, wenn eine eingegeben wurde (Datensparsamkeit).
  const contact = () => (phone.trim() ? { phone: phone.trim(), smsOk } : {});
  const phoneBad = phone.trim() !== "" && !normalizePhone(phone);
  const makeNewGroup = () => {
    const e = chosen.ev, ac = chosen.ac;
    const passengers = w.map((wt, i) => ({ id: uid(), name: (names[i] || "").trim() || `Gast ${i + 1}`, weight: wt, child: !!kids[i], ticket: (tickets[i] || "").trim() }));
    return {
      id: uid(), name: label.trim(), label: label.trim(), ticket: ticketSummary(passengers), comment: comment.trim(), createdTs: Date.now(),
      guests, weights: w, passengers,
      totalKg: Math.round(e.totalW), cg: e.cg,
      mtow: num(ac.wb.mtow), cgFwd: num(ac.wb.cgFwd), cgAft: num(ac.wb.cgAft),
      unit: ac.wb.unit || "m", seating: e.seating,
      durationMin: flightMinOf(ac), returnTime, takeoffTs: undefined,   // Flugdauer kommt vom Flieger
      ...contact(),
    };
  };
  const makeJoinGroup = () => {
    const e = chosen.ev, g = chosen.group;
    const exP = groupPassengers(g);
    const newP = w.map((wt, i) => ({ id: uid(), name: (names[i] || "").trim() || `Gast ${g.guests + i + 1}`, weight: wt, child: !!kids[i], ticket: (tickets[i] || "").trim() }));
    const passengers = [...exP, ...newP];
    return { ...g, guests: passengers.length, weights: passengers.map((p) => p.weight), passengers,
      ticket: ticketSummary(passengers),
      comment: comment.trim() || g.comment || "",
      ...(g.phone ? {} : contact()),
      totalKg: Math.round(e.totalW), cg: e.cg, seating: e.seating, seatingManual: null };
  };

  const reason = (st) => ({ cap: "Kapazität", weight: "Übergewicht", cg: "Schwerpunkt", incomplete: "W&B fehlt" }[st] || st);
  const isJoin = chosen && chosen.kind === "join";
  const namesOk = names.slice(0, guests).every((n) => (n || "").trim() !== "");
  const ticketsFilled = tickets.slice(0, guests).every((t) => (t || "").trim() !== "");
  // Jede Ticketnummer nur einmal: nicht doppelt im Formular und nicht schon
  // im Board (wartend, aktiv oder heute schon geflogen). Der Server prüft das
  // noch einmal und lehnt Doppelte ab.
  const takenTickets = usedTickets(fleet);
  const ticketDup = tickets.slice(0, guests).map((t, i) => {
    const n = normTicket(t);
    return !!n && (takenTickets.has(n) || tickets.slice(0, guests).some((u, j) => j !== i && normTicket(u) === n));
  });
  const ticketsUnique = !ticketDup.some(Boolean);
  const ticketsOk = ticketsFilled && ticketsUnique;
  const newOk = namesOk && ticketsOk;
  const dirty = [...names, ...tickets, ...weights, label, comment, phone].some((v) => String(v || "").trim() !== "");

  return (
    <Modal onClose={onClose} title="Neue Buchung" wide dirty={dirty}>
      <div className="rb-form">
        <Field>
          <label>Anzahl Gäste</label>
          <div className="rb-seg">
            {Array.from({ length: maxCap }, (_, i) => i + 1).map((n) => (
              <button key={n} className={n === guests ? "on" : ""} aria-pressed={n === guests} onClick={() => { setGuests(n); setSelKey(null); }}>{n}</button>
            ))}
          </div>
        </Field>

        <Field>
          <label>Gäste · Name, Ticketnummer und Gewicht (kg) je Gast erforderlich · Kind anhaken</label>
          <div className="rb-pax-rows">
            {Array.from({ length: guests }, (_, i) => (
              <div key={i} className="rb-pax-row">
                <input className="rb-pax-name-in" aria-label={`Name Gast ${i + 1}`} placeholder={`Name Gast ${i + 1} *`}
                  value={names[i] || ""} onChange={(e) => { const a = [...names]; a[i] = e.target.value; setNames(a); }} style={!(names[i] || "").trim() ? { borderColor: RED } : undefined} />
                <input className="rb-pax-ticket-in" aria-label={`Ticketnummer Gast ${i + 1}`} aria-invalid={ticketDup[i] || undefined} placeholder="Ticket *"
                  value={tickets[i] || ""} onChange={(e) => { const a = [...tickets]; a[i] = e.target.value; setTickets(a); }} style={!(tickets[i] || "").trim() || ticketDup[i] ? { borderColor: RED } : undefined} title={ticketDup[i] ? "Ticketnummer bereits vergeben" : undefined} />
                <input className="rb-pax-w-in" aria-label={`Gewicht Gast ${i + 1} in kg`} type="number" inputMode="numeric" min="1" placeholder="kg"
                  value={weights[i] || ""} onChange={(e) => { const a = [...weights]; a[i] = e.target.value; setWeights(a); }} />
                <label className="rb-kid-check"><input type="checkbox" checked={!!kids[i]}
                  onChange={(e) => { const a = [...kids]; a[i] = e.target.checked; setKids(a); }} /> Kind</label>
              </div>
            ))}
            <span className="rb-total">Σ {total || 0} kg</span>
          </div>
        </Field>

        {(!ticketsFilled || !namesOk) && <div className="rb-empty2" style={{ color: ink(RED) }}><AlertTriangle size={14} /> Pflicht: Name und Ticketnummer für jeden Gast.</div>}
        {!ticketsUnique && <div className="rb-empty2" style={{ color: ink(RED) }}><AlertTriangle size={14} /> Ticketnummer bereits vergeben: {tickets.slice(0, guests).filter((_, i) => ticketDup[i]).map((t) => t.trim()).join(", ")}</div>}

        <div className="rb-split">
          <Field>
            <label>Mobilnummer für SMS (optional)</label>
            <input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="z. B. 0171 1234567"
              style={phoneBad ? { borderColor: RED } : undefined} />
            {phoneBad && <span className="rb-hint" style={{ color: ink(RED) }}>Nummer ungültig – so wird keine SMS verschickt.</span>}
          </Field>
          <div className="rb-field" style={{ justifyContent: "flex-end" }}>
            <label className="rb-kid-check"><input type="checkbox" checked={smsOk} disabled={!phone.trim()} onChange={(e) => setSmsOk(e.target.checked)} /> SMS-Benachrichtigung OK</label>
            <span className="rb-hint" style={{ margin: 0 }}>Ohne Häkchen keine automatische SMS. Nummer wird am Folgetag gelöscht.</span>
          </div>
        </div>

        <Field>
          <label>Name der Buchung (optional)</label>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="z. B. Familie Müller – nur zur Anzeige im Board" />
        </Field>

        <Field>
          <label>Kommentar (optional)</label>
          <textarea className="rb-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="z. B. Geburtstag, Rollstuhl, Wunsch-Sitzplatz …" />
        </Field>


        <Field>
          <label>{allWeights ? `Mögliche Flieger (${options.length}) · Empfehlung zuerst` : "Mögliche Flieger"}</label>
          {!allWeights && <div className="rb-empty2">Gewichte aller Gäste eingeben → Flieger werden automatisch nach Masse & Schwerpunkt gefiltert. Auch bestehende Buchungen mit freien Plätzen erscheinen, wenn das W&B passt.</div>}
          {allWeights && options.length === 0 && <div className="rb-empty2" style={{ color: ink(RED) }}>Kein Flieger nimmt diese Beladung. Gewichte prüfen oder Gruppe aufteilen.</div>}
          {allWeights && (
            <div className="rb-ac-list">
              {options.map((o, idx) => {
                const isTop = idx === 0;
                const sel = o.key === selKey;
                const pct = wPct(o.ev.totalW, num(o.ac.wb.mtow));
                const slot = nextSlotMs(o.ac, nowMs);
                const min = Math.round((slot - nowMs) / 60000);
                const ab = activeBlock(o.ac, nowMs);
                const slotFree = o.ac.status === "frei" && !o.ac.backlog.length && !ab;
                if (o.kind === "join") {
                  const g = o.group, cap = capOf(o.ac);
                  return (
                    <button key={o.key} className={"rb-ac-opt join" + (sel ? " sel" : "") + (isTop ? " top" : "")} onClick={() => setSelKey(o.key)}>
                      {isTop && <span className="rb-recommend-badge"><Star size={10} /> Empfehlung</span>}
                      <div className="rb-ac-opt-top">
                        <span className="rb-ac-reg">{o.ac.reg}</span>
                        <span className="rb-ac-slot" style={{ color: ink(o.where === "active" ? STATUS.briefing.color : slotFree ? STATUS.frei.color : AMBER) }}>
                          <Clock size={11} /> {o.where === "active" ? "im Briefing" : `${fmtHM(slot)} ·${min}′`}
                        </span>
                      </div>
                      <span className="rb-ac-type" style={{ color: ink(AMBER) }}>
                        <UserPlus size={11} /> dazu zu „{g.label || g.name || "Gruppe"}"{g.ticket ? ` #${g.ticket}` : ""} · {g.guests}/{cap} belegt
                      </span>
                      <div className="rb-ac-wb">
                        <span><Scale size={11} /> {Math.round(o.ev.totalW)}/{o.ac.wb.mtow} kg ({Math.round(pct)}%)</span>
                        <span><Gauge size={11} /> CG {o.ev.cg.toFixed(2)} <em>({num(o.ac.wb.cgFwd).toFixed(2)}–{num(o.ac.wb.cgAft).toFixed(2)})</em></span>
                      </div>
                    </button>
                  );
                }
                const free = o.ac.status === "frei" && !o.ac.active;
                return (
                  <button key={o.key} className={"rb-ac-opt" + (sel ? " sel" : "") + (isTop ? " top" : "")} onClick={() => setSelKey(o.key)}>
                    {isTop && <span className="rb-recommend-badge"><Star size={10} /> Empfehlung</span>}
                    <div className="rb-ac-opt-top">
                      <span className="rb-ac-reg">{o.ac.reg}</span>
                      <span className="rb-ac-slot" style={{ color: ink(ab ? RED : slotFree ? STATUS.frei.color : AMBER) }}>
                        <Clock size={11} /> {ab ? `frei ab ${fmtHM(slot)} · gesperrt bis ${fmtHM(ab.e)}${ab.reason ? ` (${ab.reason})` : ""}` : slotFree ? "jetzt frei" : `${fmtHM(slot)} ·${min}′`}
                      </span>
                    </div>
                    <span className="rb-ac-type">{o.ac.type} · {STATUS[o.ac.status].label.toLowerCase()} · {capOf(o.ac)} {capOf(o.ac) === 1 ? "Platz" : "Plätze"}</span>
                    <div className="rb-ac-wb">
                      <span><Scale size={11} /> {Math.round(o.ev.totalW)}/{o.ac.wb.mtow} kg ({Math.round(pct)}%)</span>
                      <span><Gauge size={11} /> CG {o.ev.cg.toFixed(2)} <em>({num(o.ac.wb.cgFwd).toFixed(2)}–{num(o.ac.wb.cgAft).toFixed(2)})</em></span>
                    </div>
                    {(!free || ab) && <span className="rb-ac-busy">nur Backlog möglich</span>}
                    {o.kind === "new" && (o.ac.backlog || []).length >= backlogWarn && (
                      <span className="rb-ac-backlog-info"><Info size={11} /> {o.ac.backlog.length} Gruppen warten schon</span>
                    )}
                    {capOf(o.ac) === guests && <span className="rb-ac-full-badge">voll besetzt</span>}
                  </button>
                );
              })}
            </div>
          )}
          {allWeights && excluded.length > 0 && (
            <div className="rb-excluded">
              <span className="rb-excluded-h">Ausgeschlossen:</span>
              {excluded.map(({ ac, ev, why }) => (
                <span key={ac.id} className="rb-excluded-tag">{ac.reg} <em>{why || reason(ev.state)}</em></span>
              ))}
            </div>
          )}
        </Field>

        {chosen && (
          <div className="rb-seating">
            <span className="rb-seating-h">{isJoin ? "Sitzverteilung (inkl. bestehender Gäste)" : "Vorgeschlagene Sitzverteilung"} · {chosen.ac.reg}</span>
            <div className="rb-seating-rows">
              {chosen.ev.seating.map((s, i) => (
                <span key={i} className="rb-seat-row"><b>{s.seat}</b> ← {s.weight} kg</span>
              ))}
            </div>
            <span className="rb-seating-cg">Gesamtmasse {Math.round(chosen.ev.totalW)} kg · CG {chosen.ev.cg.toFixed(2)} {chosen.ac.wb.unit} (Reserve {chosen.ev.marginFwd.toFixed(2)} / {chosen.ev.marginAft.toFixed(2)})</span>
          </div>
        )}

        {!isJoin && (
          <div className="rb-split">
            <Field><label>Rückkehr-Zeit (Backlog)</label>
              <input type="time" value={returnTime} onChange={(e) => setReturnTime(e.target.value)} /></Field>
          </div>
        )}
      </div>

      {chosen && chosen.kind === "new" && (chosen.ac.backlog || []).length >= backlogWarn && (
        <div className="rb-empty2 rb-backlog-hint" role="status">
          <Info size={14} /> Bei {chosen.ac.reg} warten schon {chosen.ac.backlog.length} Gruppen – voraussichtlich dran gegen {fmtHM(nextSlotMs(chosen.ac, Date.now()))}. Ein anderer Flieger ist evtl. früher frei.
        </div>
      )}
      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onClose}>Abbrechen</button>
        {isJoin ? (
          <button className="rb-go" disabled={!chosen || !namesOk || !ticketsOk} title={!ticketsUnique ? "Ticketnummer bereits vergeben" : (!namesOk || !ticketsOk) ? "Name und Ticketnummer je Gast sind Pflicht" : ""} onClick={() => onAddToGroup(chosen.ac.id, chosen.where, chosen.groupId, makeJoinGroup())}>
            <UserPlus size={16} /> {guests === 1 ? "Person dazubuchen" : "Personen dazubuchen"}
          </button>
        ) : (
          <>
            <button className={canStartNow ? "rb-secondary" : "rb-go"} disabled={!chosen || !newOk} title={!ticketsUnique ? "Ticketnummer bereits vergeben" : !newOk ? "Ticketnummer und alle Gästenamen sind Pflicht" : ""} onClick={() => onBacklog(chosen.ac.id, makeNewGroup())}><Clock size={16} /> In Backlog ({returnTime})</button>
            {canStartNow && <button className="rb-go" disabled={!chosen || !chosenFree || !newOk} title={!ticketsUnique ? "Ticketnummer bereits vergeben" : !newOk ? "Ticketnummer und alle Gästenamen sind Pflicht" : (chosen && !chosenFree ? "Flieger nicht frei – nur Backlog" : "")} onClick={() => onStartNow(chosen.ac.id, makeNewGroup())}><ArrowRight size={16} /> Direkt: Briefing</button>}
          </>
        )}
      </div>
    </Modal>
  );
}

/* ================================================================== */
/*  Move Group Modal                                                  */
/* ================================================================== */
function MoveGroupModal({ fromAc, group, fromWhere, fleet, onClose, onConfirm }) {
  const [toAcId, setToAcId] = useState(null);
  const [toWhere, setToWhere] = useState("backlog");
  const nowMs = Date.now();

  const gWeights = groupWeights(group);

  const scoreTarget = (ac, ev) => {
    let s = 0;
    if (ac.status === "frei" && !ac.active && !ac.backlog.length) s += 2000;
    if (capOf(ac) === group.guests) s += 500;
    const slot = nextSlotMs(ac, nowMs);
    if (slot) s -= Math.round((slot - nowMs) / 60000);
    return s;
  };

  const targets = fleet
    .filter((ac) => ac.id !== fromAc.id && ac.status !== "aus")
    .map((ac) => ({ ac, ev: evaluateWB(ac.wb, gWeights, group.pilotW) }))
    .sort((a, b) => {
      if (a.ev.state === "ok" && b.ev.state !== "ok") return -1;
      if (b.ev.state === "ok" && a.ev.state !== "ok") return 1;
      return scoreTarget(b.ac, b.ev) - scoreTarget(a.ac, a.ev);
    });

  const chosen = targets.find((t) => t.ac.id === toAcId);
  const targetFrei = chosen && chosen.ac.status === "frei" && !chosen.ac.active && !activeBlock(chosen.ac, nowMs);

  const submit = () => {
    if (!chosen || chosen.ev.state !== "ok") return;
    // Sicherheitsnetz zum ausgeblendeten Button: eine Gruppe in der Luft
    // wird nicht verschoben, sonst verschwände der Flug ohne Landung.
    if (fromWhere === "active" && fromAc.status === "luft") return;
    const ev = chosen.ev;
    const updatedGroup = {
      ...group,
      totalKg: Math.round(ev.totalW),
      cg: ev.cg,
      mtow: num(chosen.ac.wb.mtow),
      cgFwd: num(chosen.ac.wb.cgFwd),
      cgAft: num(chosen.ac.wb.cgAft),
      unit: chosen.ac.wb.unit || "m",
      seating: ev.seating,
      seatingManual: null, // neuer Flieger → automatische Verteilung
    };
    onConfirm({
      fromAcId: fromAc.id, fromWhere, groupId: group.id,
      toAcId: chosen.ac.id, toWhere, group: updatedGroup,
    });
  };

  const reason = (st) => ({ cap: "zu groß", weight: "Übergewicht", cg: "Schwerpunkt", incomplete: "W&B fehlt" }[st] || st);

  return (
    <Modal onClose={onClose} title={`Gruppe verschieben · ${fromAc.reg} → ?`} wide accent="#8B7CF6">
      <div className="rb-form">
        <p className="rb-hint" style={{ marginTop: 0 }}>
          Gruppe: {group.name || group.label || "–"}{group.ticket && <> · #{group.ticket}</>} · {group.guests} {group.guests===1?"Gast":"Gäste"} · {group.totalKg} kg
        </p>
        <Field>
          <label>Ziel-Flieger auswählen</label>
          <div className="rb-ac-list">
            {targets.map(({ ac, ev }, idx) => {
              const ok = ev.state === "ok";
              const slot = nextSlotMs(ac, nowMs);
              const slotFree = ac.status === "frei" && !ac.backlog.length && !activeBlock(ac, nowMs);
              const isTop = ok && idx === targets.findIndex((t) => t.ev.state === "ok");
              return (
                <button key={ac.id} disabled={!ok}
                  className={"rb-ac-opt" + (ac.id === toAcId ? " sel" : "") + (!ok ? " disabled" : "") + (isTop ? " top" : "")}
                  onClick={() => ok && setToAcId(ac.id)}>
                  {isTop && <span className="rb-recommend-badge"><Star size={10} /> Empfehlung</span>}
                  <div className="rb-ac-opt-top">
                    <span className="rb-ac-reg">{ac.reg}</span>
                    {ok && slot && (
                      <span className="rb-ac-slot" style={{ color: ink(slotFree ? STATUS.frei.color : AMBER) }}>
                        <Clock size={11} /> {slotFree ? "jetzt frei" : fmtHM(slot)}
                      </span>
                    )}
                  </div>
                  <span className="rb-ac-type">{ac.type} · {STATUS[ac.status].label.toLowerCase()} · {capOf(ac)} Plätze</span>
                  {ok ? (
                    <div className="rb-ac-wb">
                      <span><Scale size={11} /> {Math.round(ev.totalW)}/{ac.wb.mtow} kg</span>
                      <span><Gauge size={11} /> CG {ev.cg.toFixed(2)}</span>
                    </div>
                  ) : (
                    <span style={{ fontSize: 11, color: ink(RED) }}><AlertTriangle size={10} /> {reason(ev.state)}</span>
                  )}
                </button>
              );
            })}
          </div>
        </Field>

        {chosen && chosen.ev.state === "ok" && (
          <>
            <Field>
              <label>Einplanen als</label>
              <div className="rb-seg">
                <button className={toWhere === "briefing" ? "on" : ""} disabled={!targetFrei}
                  onClick={() => setToWhere("briefing")} title={!targetFrei ? "Flieger nicht frei" : ""}>
                  Direkt: Briefing
                </button>
                <button className={toWhere === "backlog" ? "on" : ""} onClick={() => setToWhere("backlog")}>
                  In Backlog
                </button>
              </div>
            </Field>
            <div className="rb-seating">
              <span className="rb-seating-h">Neue Sitzverteilung · {chosen.ac.reg}</span>
              <div className="rb-seating-rows">
                {chosen.ev.seating.map((s, i) => <span key={i} className="rb-seat-row"><b>{s.seat}</b> ← {s.weight} kg</span>)}
              </div>
              <span className="rb-seating-cg">{Math.round(chosen.ev.totalW)} kg · CG {chosen.ev.cg.toFixed(2)} {chosen.ac.wb?.unit}</span>
            </div>
          </>
        )}
      </div>
      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onClose}>Abbrechen</button>
        <button className="rb-go" disabled={!chosen || chosen.ev.state !== "ok"} onClick={submit}>
          <ArrowLeftRight size={16} /> Verschieben
        </button>
      </div>
    </Modal>
  );
}

/* ================================================================== */
/*  Sitzverteilung manuell (nur Dispatch)                             */
/*  Die automatische Verteilung sucht die Belegung mit dem CG nahe    */
/*  der Mitte. Der Dispatch kann sie hier übersteuern – ausdrücklich  */
/*  auch dann, wenn das Ergebnis außerhalb der W&B-Grenzen liegt.     */
/*  Dann ist eine bewusste Bestätigung nötig, die Gruppe wird rot     */
/*  markiert (Beladeplan bewusst ohne Vermerk) und der Server        */
/*  protokolliert Benutzer und Ergebnis im Audit-Log.                 */
/* ================================================================== */

/* Aktuelle Sitzindizes einer Gruppe herleiten – auch für Altbestand,
 * dessen seating-Einträge noch keinen seatIdx tragen (Zuordnung dann
 * über den Sitznamen, notfalls der nächste freie Sitz). */
function currentSeatIdx(wb, g) {
  const seats = (wb && wb.seats) || [];
  const n = groupWeights(g).length;
  const seating = Array.isArray(g.seating) ? g.seating : [];
  const used = new Set();
  const out = [];
  for (let k = 0; k < n; k++) {
    const x = seating[k];
    let si = x && Number.isInteger(x.seatIdx) && x.seatIdx < seats.length && !used.has(x.seatIdx) ? x.seatIdx : -1;
    if (si < 0 && x) si = seats.findIndex((s, i) => s.name === x.seat && !used.has(i));
    if (si < 0) si = seats.findIndex((_, i) => !used.has(i));
    used.add(si);
    out.push(si);
  }
  return out;
}

function SeatingNote({ g }) {
  const m = g && g.seatingManual;
  if (!m) return null;
  const bad = m.inLimits === false;
  return (
    <div className={"rb-seat-note" + (bad ? " bad" : "")}>
      {bad ? <AlertTriangle size={13} /> : <Armchair size={13} />}
      {bad ? " Sitzverteilung manuell – außerhalb der W&B-Grenzen" : " Sitzverteilung manuell festgelegt"}
      {m.by ? ` · ${m.by}` : ""}{m.ts ? ` · ${fmtHM(m.ts)}` : ""}
    </div>
  );
}

function SeatingModal({ ac, group, onClose, onConfirm }) {
  const wb = ac.wb || {};
  const seats = wb.seats || [];
  const pax = groupPassengers(group);
  const weights = groupWeights(group).map(num);
  const unit = wb.unit || "m";
  const fwd = num(wb.cgFwd), aft = num(wb.cgAft);
  const auto = evaluateWB(wb, weights, group.pilotW);
  const [idx, setIdx] = useState(() => currentSeatIdx(wb, group));
  const [ack, setAck] = useState(false);

  const r = seatingFor(wb, weights, idx, group.pilotW);
  const isAuto = auto.state === "ok" && auto.seatIdx.every((si, k) => si === idx[k]);
  const unchanged = currentSeatIdx(wb, group).every((si, k) => si === idx[k]) && (!!group.seatingManual === !isAuto);

  // Sitz wählen: ist er schon belegt, tauschen die beiden Gäste die Plätze.
  const choose = (k, si) => {
    const next = [...idx];
    const other = next.indexOf(si);
    if (other >= 0 && other !== k) next[other] = next[k];
    next[k] = si;
    setIdx(next);
    setAck(false);
  };

  const outside = r && !r.inLimits;
  const canSave = !!r && !unchanged && (!outside || ack);
  const cgColor = !r ? RED : r.cgOk ? STATUS.frei.color : RED;

  return (
    <Modal onClose={onClose} title={`Sitzverteilung · ${ac.reg}`} accent={outside ? RED : "#22D3EE"}>
      <div className="rb-form">
        <p className="rb-hint" style={{ marginTop: 0 }}>
          {group.label || group.name || "Gruppe"}{group.ticket && <> · #{group.ticket}</>} · {pax.length} {pax.length === 1 ? "Gast" : "Gäste"}.
          Wählst du einen belegten Sitz, tauschen die beiden Gäste.
        </p>
        <div className="rb-seat-assign">
          {pax.map((p, k) => (
            <div key={p.id || k} className="rb-seat-assign-row">
              <span className="rb-pass-name">{p.name || `Gast ${k + 1}`}{p.child ? " · Kind" : ""}</span>
              <span className="rb-pass-weight">{weights[k]} kg</span>
              <select value={idx[k]} onChange={(e) => choose(k, Number(e.target.value))}>
                {seats.map((s, si) => (
                  <option key={s.id || si} value={si}>{s.name} (Arm {num(s.arm).toFixed(2)} {unit})</option>
                ))}
              </select>
            </div>
          ))}
        </div>

        {r && (
          <div className="rb-seating" style={outside ? { borderColor: RED + "99", background: "rgba(240,80,110,.08)" } : undefined}>
            <span className="rb-seating-h">{isAuto ? "Automatische Verteilung" : "Manuelle Verteilung"}</span>
            <span className="rb-seating-cg">
              Gesamtmasse <b style={{ color: ink(r.overweight ? RED : undefined) }}>{Math.round(r.totalW)} / {num(wb.mtow)} kg</b>
              {" · "}CG <b style={{ color: ink(cgColor) }}>{r.cg.toFixed(3)} {unit}</b> <em>(Grenzen {fwd.toFixed(3)}–{aft.toFixed(3)})</em>
            </span>
            {auto.state === "ok" && !isAuto && (
              <span className="rb-seating-cg">Automatischer Vorschlag: CG {auto.cg.toFixed(3)} {unit}</span>
            )}
          </div>
        )}

        {outside && (
          <div className="rb-seat-warn" role="alert">
            <div><AlertTriangle size={15} /> <b>Diese Verteilung widerspricht dem Weight &amp; Balance.</b></div>
            <div>
              {!r.cgOk && (r.cg < fwd
                ? `Schwerpunkt ${(fwd - r.cg).toFixed(3)} ${unit} vor der vorderen Grenze.`
                : `Schwerpunkt ${(r.cg - aft).toFixed(3)} ${unit} hinter der hinteren Grenze.`)}
              {r.overweight && ` Masse ${Math.round(r.totalW - num(wb.mtow))} kg über MTOW.`}
            </div>
            <div>Die Gruppe wird rot markiert und die Änderung wird mit deinem Namen protokolliert. Ob geflogen wird, entscheidet der Pilot.</div>
            <label className="rb-kid-check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Ich setze die Verteilung bewusst außerhalb der Grenzen.</label>
          </div>
        )}
      </div>
      <div className="rb-modal-foot">
        <button className="rb-ghost" disabled={auto.state !== "ok" || isAuto} onClick={() => { setIdx(auto.seatIdx); setAck(false); }}
          title={auto.state !== "ok" ? "Keine gültige automatische Verteilung" : ""}>
          <RotateCcw size={15} /> Automatisch
        </button>
        <button className="rb-secondary" onClick={onClose}>Abbrechen</button>
        <button className="rb-go" disabled={!canSave} onClick={() => onConfirm(idx, !isAuto)}
          style={outside ? { background: RED, borderColor: RED, color: "#fff", boxShadow: "0 3px 12px rgba(240,80,110,.3)" } : undefined}>
          <Check size={16} /> {outside ? "Trotzdem übernehmen" : "Übernehmen"}
        </button>
      </div>
    </Modal>
  );
}

/* ================================================================== */
/*  GroupRow · eine Buchungsgruppe im Detail-Modal                    */
/*  Bewusst auf Modulebene: als Funktion im Render-Body von           */
/*  DetailModal wäre sie bei jedem Render ein neuer Komponententyp –  */
/*  React würde den Teilbaum wegwerfen und neu mounten, im Sekunden-  */
/*  takt des Board-Ticks. Alles aus dem früheren Closure kommt daher  */
/*  als Prop herein.                                                  */
/* ================================================================== */
function GroupRow({ g, isActive, canEditPassengers, ac, perm, onUnboard, onUntakeoff,
  onPrint, onMove, onSeating, onRemovePassenger, onBoard, onTakeoff, onLand, onCancel }) {
  const passengers = groupPassengers(g);
  return (
    <div>
      <div className="rb-active-head">
        <span className="rb-grp-name">{g.label || g.name || "Gruppe"}</span>
        {g.ticket && <span className="rb-ticket-chip">#{g.ticket}</span>}
        <span className="rb-grp-meta">{g.guests} {g.guests === 1 ? "Gast" : "Gäste"}{g.totalKg != null && <> · {g.totalKg} kg · CG {g.cg != null ? g.cg.toFixed(2) : "–"}</>} · {g.durationMin} min</span>
      </div>
      {g.comment && <div className="rb-grp-comment"><MessageSquare size={12} /> {g.comment}</div>}
      <SmsInfo ac={ac} g={g} />
      {isActive && (() => { const od = overdueMin(ac); return od ? <div className="rb-grp-overdue"><AlertTriangle size={13} /> Überfällig: {od} min über geplanter Dauer</div> : null; })()}
      {/* Passenger list */}
      {passengers.length > 0 && (
        <div className="rb-pass-list">
          {passengers.map((p, i) => (
            <span key={p.id || i} className="rb-pass-item">
              <span className="rb-pass-name">{p.name || `Gast ${i+1}`}{p.ticket ? ` · #${p.ticket}` : ""}{p.child ? " · Kind" : ""}</span>
              <span className="rb-pass-weight">{p.weight} kg</span>
              {canEditPassengers && passengers.length > 1 && (
                <button className="rb-pass-del" title="Entfernen" aria-label={`${p.name || `Gast ${i + 1}`} entfernen`} onClick={() => {
                  const newPassengers = passengers.filter((_, j) => j !== i);
                  const newWeights = newPassengers.map((pp) => pp.weight);
                  if (newPassengers.length === 0) return;
                  const ev = evaluateWB(ac.wb, newWeights, g.pilotW);
                  if (ev.state !== "ok") { alert("W&B-Prüfung fehlgeschlagen nach Entfernen."); return; }
                  const updatedGroup = { ...g, guests: newPassengers.length, weights: newWeights, passengers: newPassengers,
                    totalKg: Math.round(ev.totalW), cg: ev.cg, seating: ev.seating, seatingManual: null };
                  if (!confirm(`${p.name || `Gast ${i + 1}`}${p.ticket ? ` (#${p.ticket})` : ""} aus der Buchung entfernen?`)) return;
                  onRemovePassenger(ac.id, isActive ? "active" : "backlog", isActive ? undefined : g.id, updatedGroup);
                }}><X size={11} /></button>
              )}
            </span>
          ))}
        </div>
      )}
      {g.seating && <div className="rb-seating-rows tight">{g.seating.map((x, i) => <span key={i} className="rb-seat-row"><b>{x.seat}</b> ← {x.weight} kg</span>)}</div>}
      <SeatingNote g={g} />
      {isActive && ac.status === "luft" && g.takeoffTs && <div className="rb-air" style={{ marginTop: 8 }}><Clock size={14} /> {elapsed(g.takeoffTs)} unterwegs</div>}
      <div className="rb-detail-actions">
        {perm.print && (
          <button className="rb-mini" onClick={() => onPrint(g)} title="Beladeplan für den Piloten drucken">
            <Printer size={14} /> Beladeplan
          </button>
        )}
        {/* Eine Gruppe in der Luft wird nicht verschoben – sie kann nur
            landen. Im Briefing (kein Flug stattgefunden) und für
            Backlog-Gruppen bleibt „Verschieben" erhalten. */}
        {perm.move && !(isActive && ac.status === "luft") && Array.isArray(ac.wb?.seats) && ac.wb.seats.length > 1 && (
          <button className="rb-mini" title="Sitzverteilung manuell ändern" onClick={() => onSeating({
            where: isActive ? "active" : "backlog", groupId: isActive ? undefined : g.id
          })}>
            <Armchair size={14} /> Sitze
          </button>
        )}
        {perm.move && !(isActive && ac.status === "luft") && (
          <button className="rb-mini" onClick={() => onMove({
            where: isActive ? "active" : "backlog", group: g, groupId: isActive ? undefined : g.id
          })}>
            <ArrowLeftRight size={14} /> Verschieben
          </button>
        )}
        {isActive && (() => { const h = takeoffHold(ac, Date.now()); return h ? (
          <div className="rb-takeoff-hold" role="note">
            <AlertTriangle size={14} /> {ac.status === "briefing" ? "Boarding" : "Start"} erst ab <b>{fmtHM(h.until)}</b>{h.block && <> – Sperre {fmtHM(h.block.s)}–{fmtHM(h.block.e)}{h.block.reason ? ` (${h.block.reason})` : ""}</>}. Gäste beim Briefing darauf hinweisen.
          </div>
        ) : null; })()}
        {/* Briefing → Geboarded (Groundcrew) → Gestartet (auch Spotter) */}
        {isActive && perm.board && ac.status === "briefing" && (() => { const h = takeoffHold(ac, Date.now()); return (
          <button className="rb-go" disabled={!!h} title={h ? "Der Flug würde in eine Sperre laufen – Boarding erst danach." : ""} onClick={onBoard}>{h ? <><Clock size={16} /> Boarding ab {fmtHM(h.until)}</> : <><Check size={16} /> Geboarded</>}</button>
        ); })()}
        {isActive && perm.fly && ac.status === "boarded" && (() => { const h = takeoffHold(ac, Date.now()); return (
          <button className="rb-go" disabled={!!h} title={h ? "Der Flug würde in eine Sperre laufen – Start erst danach." : ""} onClick={onTakeoff}>{h ? <><Clock size={16} /> Start ab {fmtHM(h.until)}</> : <><Plane size={16} /> Gestartet</>}</button>
        ); })()}
        {isActive && perm.briefing && (ac.status === "briefing" || ac.status === "boarded") && (
          <button className="rb-ghost" onClick={() => onCancel(true)}>Zurück in Backlog</button>
        )}
        {isActive && perm.fly && ac.status === "luft" && (
          <button className="rb-go" onClick={onLand}><RotateCcw size={16} /> Gelandet · frei</button>
        )}
        {isActive && onUnboard && perm.board && ac.status === "boarded" && (
          <button className="rb-ghost rb-undo" title="Versehentlich auf „Geboarded“ gedrückt? Zurück ins Briefing." onClick={onUnboard}><Undo2 size={15} /> Zurück ins Briefing</button>
        )}
        {isActive && onUntakeoff && perm.fly && ac.status === "luft" && !ac.next && (
          <button className="rb-ghost rb-undo" title="Versehentlich auf „Gestartet“ gedrückt? Zurück auf „Geboarded“." onClick={() => { if (confirm("Start zurücknehmen? Der Flieger steht dann wieder auf „Geboarded“.")) onUntakeoff(); }}><Undo2 size={15} /> Start zurücknehmen</button>
        )}
      </div>
    </div>
  );
}

/* ================================================================== */
/*  Detail Modal                                                      */
/* ================================================================== */
function DetailModal({ ac, fleet, role, perm, leadMin, onCancelNext, onClose, onBoard, onTakeoff, onLand, onCancel, onPull, onUnboard, onUntakeoff, onUnland,
  onRemove, onReorder, onToggleAus, onAddBlock, onRemoveBlock, onRemovePassenger, onMoveGroup, onSetSeating, onPrint }) {

  const blocked = isBlockedNow(ac, Date.now());
  const s = blocked ? STATUS.gesperrt : STATUS[ac.status];
  const a = ac.active;
  const ranges = blockRanges(ac, Date.now());
  const cap = capOf(ac);
  const [bStart, setBStart] = useState(addMin(nowHM(), 5));
  const [bEnd, setBEnd] = useState(addMin(nowHM(), 25));
  const [bReason, setBReason] = useState("");

  const [bError, setBError] = useState("");
  // Move group state
  const [moveFor, setMoveFor] = useState(null); // {where, group, groupId?}
  const [seatFor, setSeatFor] = useState(null);   // {where, groupId?} – Sitzverteilung bearbeiten
  const [dragId, setDragId] = useState(null);     // Warteliste umsortieren per Ziehen
  const [dragOver, setDragOver] = useState(null);

  const addBlk = () => {
    // hmToMs legt Start und Ende auf den heutigen Tag – eine Sperre über
    // Mitternacht ist damit konstruktionsbedingt nicht darstellbar. Statt
    // still nichts zu tun, sagen wir das hier auch.
    if (hmToMs(bEnd, Date.now()) <= hmToMs(bStart, Date.now())) {
      setBError("Ende muss nach dem Start liegen. Sperren über Mitternacht bitte in zwei Sperren aufteilen (z. B. 23:40–23:59 und 00:00–00:10).");
      return;
    }
    onAddBlock({ start: bStart, end: bEnd, reason: bReason.trim() });
    setBReason("");
    setBError("");
  };
  const [bMin, setBMin] = useState("");
  // Sperre „nach der Landung“: beginnt automatisch mit „Gelandet“ (z. B. Pilot meldet Tankstopp aus der Luft).
  const [laMin, setLaMin] = useState("15");
  const addAfterLanding = () => {
    const n = Math.round(Number(laMin));
    if (!(n >= 1 && n <= 600)) { setBError("Bitte eine Dauer von 1 bis 600 Minuten angeben."); return; }
    onAddBlock({ afterLanding: true, min: n, reason: bReason.trim() || "nach Landung" });
    setBReason("");
    setBError("");
  };
  // Schnell-Sperre ab jetzt: Grund aus dem Feld, sonst wie bisher „+N min“.
  const quickBlock = (min) => {
    const n = Math.round(Number(min));
    if (!(n > 0)) { setBError("Bitte eine Dauer in Minuten angeben."); return; }
    const start = nowHM();
    const end = addMin(start, n);
    if (hmToMs(end, Date.now()) <= hmToMs(start, Date.now())) {
      setBError("Die Sperre würde über Mitternacht gehen. Bitte in zwei Sperren aufteilen.");
      return;
    }
    onAddBlock({ start, end, reason: bReason.trim() || `+${n} min` });
    setBReason("");
    setBMin("");
    setBError("");
  };

  const handleMoveGroup = (params) => {
    onMoveGroup(params);
    setMoveFor(null);
    onClose();
  };

  return (
    <>
      <Modal onClose={onClose} title={`${ac.reg} · ${ac.type}`} accent={s.color}>
        <div className="rb-detail-status" style={{ "--st": s.color, background: s.soft, borderColor: s.color + "55" }}>
          <span className="rb-status-pill" style={{ background: s.color }}>{s.label}</span>
          <span className="rb-cap">{cap} {cap === 1 ? "Gast" : "Gäste"} · MTOW {ac.wb?.mtow} kg · Zuladung ~{Math.round(usefulForGuests(ac.wb))} kg · Umlauf {cycleMinOf(ac)} min · Flug {flightMinOf(ac)} min</span>
          {(ac.pilotName || ac.pilotPhone) && <span className="rb-cap">Pilot: {ac.pilotName || "–"}{ac.pilotPhone ? ` · ${ac.pilotPhone}` : ""}</span>}
          {ac.status !== "aus" && (() => { const n = Date.now(); const sl = nextSlotMs(ac, n); const free = ac.status === "frei" && !ac.backlog.length && !blocked;
            return <span className="rb-slot" style={{ color: ink(free ? STATUS.frei.color : AMBER), borderColor: (free ? STATUS.frei.color : AMBER) + "55", marginLeft: "auto" }}><Clock size={11} /> {free ? "jetzt frei" : `frei ab ${fmtHM(sl)}`}</span>; })()}
        </div>

        <div className="rb-block">
          <h4>Aktiver Flug</h4>
          {a ? (
            <div className="rb-active-card">
              <GroupRow g={a} isActive={true} canEditPassengers={perm.book && ac.status !== "luft"}
                ac={ac} perm={perm}
                onPrint={onPrint} onMove={setMoveFor} onSeating={setSeatFor} onRemovePassenger={onRemovePassenger}
                onBoard={onBoard} onTakeoff={onTakeoff} onLand={onLand} onCancel={onCancel} onUnboard={onUnboard} onUntakeoff={onUntakeoff} />
            </div>
          ) : (
            <>
              <div className="rb-empty2">Kein aktiver Flug.</div>
              {perm.fly && canUnland(ac, Date.now()) && (
                <button className="rb-ghost rb-undo" style={{ marginTop: 8 }} onClick={() => { if (confirm(`Landung von ${ac.reg} zurücknehmen? Die Gruppe ist dann wieder „in der Luft“ und der Eintrag im Flugprotokoll wird entfernt.`)) onUnland(); }}>
                  <Undo2 size={15} /> Landung zurücknehmen <em>(bis {fmtHM(ac.lastLanded.ts + UNDO_LAND_MS)})</em>
                </button>
              )}
            </>
          )}
        </div>

        {ac.next && (
          <div className="rb-block">
            <h4>Nächste Gruppe · schon im Briefing</h4>
            <div className="rb-active-card">
              <div className="rb-bl-info">
                <span className="rb-grp-name" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {ac.next.label || ac.next.name || "Gruppe"}{ac.next.ticket && <span className="rb-ticket-chip">#{ac.next.ticket}</span>}
                </span>
                <span className="rb-grp-meta">{ac.next.guests} {ac.next.guests === 1 ? "Gast" : "Gäste"}{ac.next.totalKg != null && <> · {ac.next.totalKg} kg</>} · Briefing seit {fmtHM(ac.next.briefingTs)}{ac.next.briefedBy && <> · {ac.next.briefedBy.username}</>}</span>
                <span className="rb-grp-meta">{groupPassengers(ac.next).map((p) => `${p.name}${p.ticket ? ` #${p.ticket}` : ""}`).join(" · ")}</span>
              </div>
              <div className="rb-grp-actions">
                {perm.print && <button className="rb-mini" onClick={() => onPrint(ac.next)}><Printer size={14} /> Beladeplan</button>}
                {perm.briefing && <button className="rb-ghost" onClick={onCancelNext}>Zurück in Backlog</button>}
              </div>
              <p className="rb-hint" style={{ margin: "6px 0 0" }}>Nach „Gelandet“ ist diese Gruppe automatisch dran (Status Briefing) – dann „Geboarded“.</p>
            </div>
          </div>
        )}

        <div className="rb-block">
          <div className="rb-block-head"><h4>Backlog ({ac.backlog.length})</h4></div>
          {ac.backlog.length === 0 && <div className="rb-empty2">Keine wartenden Gruppen.</div>}
          {ac.backlog.map((g, bi) => (
            <div key={g.id} className={"rb-bl-row" + (dragOver === g.id ? " rb-drop" : "")} style={{ flexDirection: "column", alignItems: "stretch" }}
              draggable={perm.move} onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", g.id); setDragId(g.id); }}
              onDragEnd={() => { setDragId(null); setDragOver(null); }}
              onDragOver={(e) => { if (perm.move && dragId && dragId !== g.id) { e.preventDefault(); setDragOver(g.id); } }}
              onDragLeave={() => setDragOver((x) => (x === g.id ? null : x))}
              onDrop={(e) => { e.preventDefault(); if (dragId && dragId !== g.id) onReorder(dragId, bi); setDragId(null); setDragOver(null); }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                {perm.move && ac.backlog.length > 1 && (
                  <div className="rb-order">
                    <button className="rb-order-btn" title="Früher" aria-label="Früher" disabled={bi === 0} onClick={() => onReorder(g.id, bi - 1)}><ChevronUp size={14} /></button>
                    <GripVertical size={14} className="rb-grip" aria-hidden="true" />
                    <button className="rb-order-btn" title="Später" aria-label="Später" disabled={bi === ac.backlog.length - 1} onClick={() => onReorder(g.id, bi + 1)}><ChevronDown size={14} /></button>
                  </div>
                )}
                <div className="rb-bl-info">
                  <span className="rb-grp-name" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {g.label || g.name || "Gruppe"}
                    {g.ticket && <span className="rb-ticket-chip">#{g.ticket}</span>}
                  </span>
                  <span className="rb-grp-meta">{g.guests}{g.totalKg != null && <> · {g.totalKg} kg</>}{g.returnTime && <> · zurück {g.returnTime}</>}</span>
                </div>
                <div className="rb-bl-act">
                  {perm.briefing && (() => {
                    const early = canBriefNext(ac, Date.now(), leadMin);
                    const from = earlyBriefFromMs(ac, leadMin);
                    const ok = (ac.status === "frei" && !blocked) || early;
                    const why = blocked ? "Flieger ist gesperrt – erst nach der Sperre"
                      : ac.status === "luft" && ac.next ? "Die nächste Gruppe ist schon im Briefing"
                      : ac.status === "luft" && from ? `Ab ${fmtHM(from)} (${leadMin} min vor der geplanten Landung)`
                      : ac.status !== "frei" ? "Flieger erst frei machen" : "";
                    return <button className="rb-mini go" disabled={!ok} title={ok ? (early ? "Nächste Gruppe schon briefen – der Flieger ist noch in der Luft" : "") : why} onClick={() => onPull(g.id)}>Briefing <ArrowRight size={13} /></button>;
                  })()}
                  {perm.book && <button className="rb-mini danger" title="Buchung löschen" aria-label="Buchung löschen" onClick={() => { if (confirm(`Buchung „${g.label || g.name || "Gruppe"}“${g.ticket ? ` (#${g.ticket})` : ""} löschen?`)) onRemove(g.id); }}><Trash2 size={14} /></button>}
                </div>
              </div>
              <GroupRow g={g} isActive={false} canEditPassengers={perm.book}
                ac={ac} perm={perm}
                onPrint={onPrint} onMove={setMoveFor} onSeating={setSeatFor} onRemovePassenger={onRemovePassenger}
                onBoard={onBoard} onTakeoff={onTakeoff} onLand={onLand} onCancel={onCancel} />
            </div>
          ))}
        </div>

        {perm.blocks && (
          <div className="rb-block">
            <h4>Sperrzeiten</h4>
            {ranges.length === 0 && !(ac.blocks || []).some((b) => b && b.afterLanding) && <div className="rb-empty2">Keine Sperrzeiten.</div>}
            {!a && (ac.blocks || []).filter((b) => b && b.afterLanding).map((b) => (
              <div key={b.id} className="rb-bl-row">
                <div className="rb-bl-info">
                  <span className="rb-grp-name">Nach der nächsten Landung · {b.min} min</span>
                  <span className="rb-grp-meta">{b.reason || "gesperrt"}</span>
                </div>
                <div className="rb-bl-act"><button className="rb-mini danger" title="Sperre löschen" aria-label="Sperre löschen" onClick={() => onRemoveBlock(b.id)}><Trash2 size={14} /></button></div>
              </div>
            ))}
            {ranges.map((b) => {
              const isNow = Date.now() >= b.s && Date.now() < b.e;
              return (
                <div key={b.id} className="rb-bl-row" style={isNow ? { borderColor: RED + "66" } : undefined}>
                  <div className="rb-bl-info">
                    <span className="rb-grp-name" style={{ color: ink(isNow ? RED : undefined) }}>{b.afterLanding ? <>Nach der Landung · {b.min} min <em style={{ fontStyle: "normal", color: "var(--txt2)", fontWeight: 400 }}>(voraussichtl. {fmtHM(b.s)}–{fmtHM(b.e)})</em></> : <>{fmtHM(b.s)}–{fmtHM(b.e)}{isNow && " · aktiv"}</>}</span>
                    <span className="rb-grp-meta">{b.reason || "gesperrt"}</span>
                  </div>
                  <div className="rb-bl-act"><button className="rb-mini danger" title="Sperre löschen" aria-label="Sperre löschen" onClick={() => onRemoveBlock(b.id)}><Trash2 size={14} /></button></div>
                </div>
              );
            })}
            <div className="rb-blockform">
              <input type="time" aria-label="Sperre von" value={bStart} onChange={(e) => setBStart(e.target.value)} />
              <span className="rb-dash">–</span>
              <input type="time" aria-label="Sperre bis" value={bEnd} onChange={(e) => setBEnd(e.target.value)} />
              <input className="rb-block-reason" aria-label="Grund der Sperre" value={bReason} onChange={(e) => setBReason(e.target.value)} placeholder="Grund (z. B. Tankstopp)" />
              <button className="rb-mini go" onClick={addBlk}><Plus size={14} /> Sperren</button>
              <span className="rb-quick-sep">|</span>
              <button className="rb-mini" title="Ab jetzt 5 min sperren" onClick={() => quickBlock(5)}>+5 min</button>
              <button className="rb-mini" title="Ab jetzt 15 min sperren" onClick={() => quickBlock(15)}>+15 min</button>
              <button className="rb-mini" title="Ab jetzt 30 min sperren" onClick={() => quickBlock(30)}>+30 min</button>
              <span className="rb-quick-custom">
                <input type="number" min="1" max="600" inputMode="numeric" value={bMin} onChange={(e) => setBMin(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") quickBlock(bMin); }} placeholder="Min" aria-label="Eigene Dauer in Minuten" />
                <button className="rb-mini" title="Ab jetzt so viele Minuten sperren" onClick={() => quickBlock(bMin)}>+ min</button>
              </span>
            </div>
            {a && (
              <div className="rb-blockform">
                <span className="rb-hint" style={{ margin: 0 }}>Nach der Landung sperren:</span>
                <input type="number" min="1" max="600" inputMode="numeric" value={laMin} onChange={(e) => setLaMin(e.target.value)} placeholder="Min" aria-label="Minuten nach der Landung" style={{ width: 70 }} />
                <button className="rb-mini go" title="Sperre beginnt automatisch, sobald der Flieger gelandet ist" onClick={addAfterLanding}><Plus size={14} /> nach Landung</button>
              </div>
            )}
            <div className="rb-reason-chips">
              {["Tanken", "Pause", "Pilotenwechsel", "Technik"].map((r) => (
                <button key={r} className={"rb-chip" + (bReason === r ? " on" : "")} onClick={() => setBReason(bReason === r ? "" : r)}>{r}</button>
              ))}
              <span className="rb-reason-hint">Der Grund gilt für „Sperren“ und die Schnell-Sperren.</span>
            </div>
            {bError && (
              <div className="rb-empty2" style={{ color: ink(RED), borderColor: RED + "55" }} role="alert">
                <AlertTriangle size={14} /> {bError}
              </div>
            )}
          </div>
        )}

        <div className="rb-modal-foot">
          {perm.aus && <button className="rb-ghost" onClick={onToggleAus} disabled={!!a && ac.status !== "aus"}><Power size={15} /> {ac.status === "aus" ? "In Betrieb" : "Außer Betrieb"}</button>}
          <button className="rb-secondary" onClick={onClose}>Schließen</button>
        </div>
      </Modal>

      {seatFor && (() => {
        // Gruppe immer frisch aus dem Live-Stand holen: ändert ein anderes
        // Tablet sie inzwischen, rechnet der Dialog mit dem aktuellen Stand.
        const g = seatFor.where === "active" ? ac.active : (ac.backlog || []).find((x) => x.id === seatFor.groupId);
        if (!g || (seatFor.where === "active" && ac.status === "luft")) return null;
        return (
          <SeatingModal ac={ac} group={g} onClose={() => setSeatFor(null)}
            onConfirm={(seatIdx, manual) => { onSetSeating(ac.id, seatFor.where, seatFor.groupId, seatIdx, manual); setSeatFor(null); }} />
        );
      })()}

      {moveFor && (
        <MoveGroupModal fromAc={ac} group={moveFor.group} fromWhere={moveFor.where} fleet={fleet}
          onClose={() => setMoveFor(null)} onConfirm={handleMoveGroup} />
      )}
    </>
  );
}

/* ================================================================== */
/*  Fleet Modal + W&B Editor                                          */
/* ================================================================== */
/* ================================================================== */
/*  SMS (LOX24) · Anzeige an der Buchung, Sende-Dialog, Einstellungen */
/*  Versand läuft ausschließlich über den Server (POST /api/sms) –    */
/*  das Token kennt der Browser nie.                                  */
/* ================================================================== */
const SMS_STATUS_LABEL = { test: "Test", pending: "wird gesendet", sent: "gesendet", error: "Fehler" };
const smsTagClass = (e) => (e.status === "error" ? "error" : e.test ? "test" : e.status);
const smsTagText = (e) => (e.status === "error" ? "Fehler" : e.test ? "Test" : `echt · ${SMS_STATUS_LABEL[e.status] || e.status}`);
const SMS_SAMPLE = (minutes) => ({ name: "Anna Müller", zeit: fmtHM(Date.now() + (Number(minutes) || 10) * 60000), flugzeug: "D-EICC", minuten: Number(minutes) || 10 });

/* Offene WhatsApp-Chats einer Buchung (das 24-h-Fenster läuft im Browser mit ab). */
const waOpenOf = (ctx, g) => (ctx.cfg && ctx.cfg.whatsapp === false ? [] : (ctx.wa && ctx.wa[g.id]) || []).filter((w) => w.open && (!w.untilTs || w.untilTs - 30 * 60000 > Date.now()));
const chName = (e) => (e && e.channel === "wa" ? "WhatsApp" : "SMS");

function SmsInfo({ ac, g }) {
  const ctx = useContext(SmsContext);
  const log = (ctx.log && ctx.log[g.id]) || [];
  const waAll = (ctx.wa && ctx.wa[g.id]) || [];
  const waOpen = waOpenOf(ctx, g);
  if (!g.phone && !log.length && !waAll.length) return null;
  const valid = !!normalizePhone(g.phone);
  return (
    <div className="rb-sms-box">
      {(g.phone || !waAll.length) && (
        <div className="rb-sms-head">
          <Smartphone size={13} />
          {g.phone ? <span>{g.phone}{!valid && <em style={{ color: ink(RED) }}> (ungültig)</em>}</span> : <span>keine Nummer mehr</span>}
          {g.phone && <span className="rb-sms-ok" style={{ color: ink(g.smsOk ? STATUS.frei.color : "var(--txt3)") }}>{g.smsOk ? "Auto-SMS OK" : "keine Auto-SMS"}</span>}
          {ctx.canSend && (valid || waOpen.length > 0) && !waAll.length && (
            <button className="rb-mini" style={{ marginLeft: "auto" }} onClick={() => ctx.open(ac.id, g.id)}><Send size={13} /> SMS senden</button>
          )}
        </div>
      )}
      {waAll.length > 0 && (
        <div className="rb-sms-head">
          <MessageCircle size={13} />
          <span>WhatsApp: {waAll.map((w) => w.to).join(", ")}</span>
          <span className="rb-sms-ok" style={{ color: ink(waOpen.length ? STATUS.frei.color : "var(--txt3)") }}>{waOpen.length ? "Chat offen" : "Chat abgelaufen (24 h)"}</span>
          {ctx.canSend && (valid || waOpen.length > 0) && (
            <button className="rb-mini" style={{ marginLeft: "auto" }} onClick={() => ctx.open(ac.id, g.id)}><Send size={13} /> Nachricht senden</button>
          )}
        </div>
      )}
      {log.length > 0 && (
        <div className="rb-sms-log">
          {log.map((e) => (
            <div key={e.id} className="rb-sms-entry">
              <div className="rb-sms-entry-h">
                <span className={"rb-sms-tag " + smsTagClass(e)}>{chName(e)} · {smsTagText(e)}</span>
                <b>{fmtHM(e.ts)}</b>
                <span>{e.kind === "manual" ? `manuell${e.by ? ` · ${e.by}` : ""}` : `Regel „${e.ruleName || "?"}"`}</span>
                {e.parts > 1 && <span>{e.parts} Teile</span>}
              </div>
              <div className="rb-sms-text">{e.text}</div>
              {e.error && <div className="rb-sms-err"><AlertTriangle size={11} /> {e.error}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SmsChip({ g }) {
  const ctx = useContext(SmsContext);
  const log = (ctx.log && ctx.log[g.id]) || [];
  const wa = waOpenOf(ctx, g).length > 0;
  if (!log.length) {
    if (wa) return <span className="rb-sms-chip" title="WhatsApp-Chat offen"><MessageCircle size={11} /></span>;
    return g.phone ? <span className="rb-sms-chip" title="Mobilnummer hinterlegt"><Smartphone size={11} /></span> : null;
  }
  const last = log[log.length - 1];
  return <span className={"rb-sms-chip " + smsTagClass(last)} title={`${log.length} Nachricht(en) · zuletzt ${fmtHM(last.ts)} per ${chName(last)} (${smsTagText(last)})`}>{wa ? <MessageCircle size={11} /> : <Send size={11} />} {log.length}× {chName(last)}{last.test ? " (Test)" : ""}</span>;
}

function SmsPreview({ text, vars }) {
  const filled = fillTemplate(text, vars);
  const p = smsParts(filled);
  return (
    <div>
      <div className="rb-sms-preview">{filled || <em style={{ color: "var(--txt3)" }}>(leer)</em>}</div>
      <div className="rb-sms-count" style={{ color: ink(p.parts > 1 ? AMBER : "var(--txt2)") }}>
        {p.chars} / {p.limit} Zeichen · {p.parts} {p.parts === 1 ? "SMS" : "SMS-Teile"}{p.unicode ? " · Unicode (Sonderzeichen → 70 je SMS)" : ""}
      </div>
    </div>
  );
}

function PlaceholderButtons({ onInsert }) {
  return (
    <div className="rb-sms-ph">
      {SMS_PLACEHOLDERS.map((ph) => <button key={ph} type="button" className="rb-mini" onClick={() => onInsert(ph)}>{ph}</button>)}
    </div>
  );
}

function SmsDialog({ ac, g, onClose }) {
  const ctx = useContext(SmsContext);
  const templates = ctx.cfg.templates || [];
  const [tplId, setTplId] = useState(templates[0] ? templates[0].id : "");
  const [text, setText] = useState(templates[0] ? templates[0].text : "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { ok, msg }
  const now = Date.now();
  const b = findBooking([ac], g.id, now);
  const vars = templateVars(ac, g, b ? b.slotTs : null, now);
  const waOpen = waOpenOf(ctx, g);
  const viaWa = waOpen.length > 0;
  const ch = viaWa ? "WhatsApp" : "SMS";
  const blocked = !viaWa && !ctx.cfg.dryRun && ctx.status && !ctx.status.tokenConfigured;
  const pick = (id) => { setTplId(id); const t = templates.find((x) => x.id === id); if (t) setText(t.text); };
  const send = async () => {
    setBusy(true); setResult(null);
    try {
      const r = await apiFetch("/api/sms", { method: "POST", body: { groupId: g.id, text: fillTemplate(text, vars) } });
      const data = await r.json().catch(() => ({}));
      const sentCh = data.entry ? chName(data.entry) : ch;
      if (r.ok && data.ok) setResult({ ok: true, msg: data.entry && data.entry.test ? "Im Testmodus protokolliert – es wurde nichts verschickt." : `${sentCh} verschickt.` });
      else setResult({ ok: false, msg: data.error || (data.entry && data.entry.error) || `Fehler ${r.status}` });
    } catch (_) {
      setResult({ ok: false, msg: "Keine Verbindung zum Server." });
    }
    setBusy(false);
  };
  return (
    <Modal onClose={onClose} title={`${ch} an ${groupName(g) || "Gast"}`} accent={ctx.cfg.dryRun ? AMBER : STATUS.frei.color}>
      <div className="rb-form">
        <div className="rb-empty2" style={{ color: ink(ctx.cfg.dryRun ? AMBER : "var(--txt)") }}>
          {viaWa ? <><MessageCircle size={14} /> WhatsApp {waOpen.map((w) => w.to).join(", ")}</> : <><Smartphone size={14} /> {g.phone}</>} · {ac.reg}
          {viaWa ? " · kostenlos, echter Versand" : ctx.cfg.dryRun ? " · Testmodus: nur Protokoll, keine echte SMS" : " · echter Versand"}
        </div>
        {blocked && <div className="rb-empty2" style={{ color: ink(RED) }}><AlertTriangle size={14} /> Zugang zum SMS-Dienst fehlt auf dem Server – echter Versand ist deaktiviert.</div>}
        {!viaWa && !g.smsOk && <p className="rb-hint" style={{ margin: 0 }}>Hinweis: Für diese Buchung ist keine automatische SMS freigegeben.</p>}
        {viaWa && <p className="rb-hint" style={{ margin: 0 }}>Der Gast hat per WhatsApp geschrieben – die Nachricht geht kostenlos in seinen Chat statt als SMS.</p>}
        <Field>
          <label>Vorlage</label>
          <select value={tplId} onChange={(e) => pick(e.target.value)}>
            <option value="">Freitext</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name || "Vorlage"}</option>)}
          </select>
        </Field>
        <Field>
          <label>Text</label>
          <textarea className="rb-comment" rows={4} value={text} onChange={(e) => { setText(e.target.value); setTplId(""); }} />
          <PlaceholderButtons onInsert={(ph) => { setText((t) => t + ph); setTplId(""); }} />
        </Field>
        <Field>
          <label>Vorschau</label>
          <SmsPreview text={text} vars={vars} />
        </Field>
        {result && <div className="rb-empty2" style={{ color: ink(result.ok ? STATUS.frei.color : RED) }}>{result.ok ? <Check size={14} /> : <AlertTriangle size={14} />} {result.msg}</div>}
      </div>
      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onClose}>{result && result.ok ? "Schließen" : "Abbrechen"}</button>
        <button className="rb-go" disabled={busy || blocked || !text.trim()} onClick={send}><Send size={16} /> {busy ? "Sende …" : !viaWa && ctx.cfg.dryRun ? "Test-SMS protokollieren" : `${ch} senden`}</button>
      </div>
    </Modal>
  );
}

function SmsRuleEditor({ rule, onSave, onCancel }) {
  const [r, setR] = useState(rule);
  const set = (k, v) => setR({ ...r, [k]: v });
  const minutesOk = Number(r.minutes) > 0;
  return (
    <div className="rb-sms-editor">
      <div className="rb-split">
        <Field><label>Name</label><input value={r.name || ""} onChange={(e) => set("name", e.target.value)} placeholder="z. B. 10 Min vorher" /></Field>
        <Field><label>{r.type === "shift" ? "Verschiebung um mehr als (min)" : "Minuten vor der Slotzeit"}</label>
          <input type="number" min="1" value={r.minutes} onChange={(e) => set("minutes", e.target.value === "" ? "" : Number(e.target.value))} style={!minutesOk ? { borderColor: RED } : undefined} /></Field>
      </div>
      <Field><label>Auslöser</label>
        <div className="rb-seg">
          <button className={r.type === "before" ? "on" : ""} onClick={() => set("type", "before")}>X Min vor Slot</button>
          <button className={r.type === "shift" ? "on" : ""} onClick={() => set("type", "shift")}>Slot verschoben</button>
        </div>
        <span className="rb-hint" style={{ margin: 0 }}>{r.type === "shift"
          ? "Nur wenn zu dieser Buchung schon eine SMS rausging und sich die berechnete Slotzeit seitdem um mehr als Y Minuten verschoben hat. {minuten} = Verschiebung."
          : "Feuert, sobald die aktuell berechnete Slotzeit höchstens X Minuten entfernt ist. {minuten} = Minuten bis zum Slot."} Jede Regel feuert höchstens einmal pro Buchung.</span>
      </Field>
      <Field><label>Nachricht</label>
        <textarea className="rb-comment" rows={3} value={r.text || ""} onChange={(e) => set("text", e.target.value)} />
        <PlaceholderButtons onInsert={(ph) => set("text", (r.text || "") + ph)} />
      </Field>
      <Field><label>Vorschau (Beispieldaten)</label><SmsPreview text={r.text} vars={SMS_SAMPLE(r.minutes)} /></Field>
      <label className="rb-kid-check"><input type="checkbox" checked={!!r.active} onChange={(e) => set("active", e.target.checked)} /> Regel aktiv</label>
      <div className="rb-sms-editor-foot">
        <button className="rb-ghost" onClick={onCancel}>Abbrechen</button>
        <button className="rb-secondary" disabled={!minutesOk || !(r.text || "").trim()} onClick={() => onSave({ ...r, name: (r.name || "").trim() || "Regel", minutes: Number(r.minutes), text: r.text.trim() })}><Check size={15} /> Regel speichern</button>
      </div>
    </div>
  );
}

function SmsTemplateEditor({ template, onSave, onCancel }) {
  const [t, setT] = useState(template);
  return (
    <div className="rb-sms-editor">
      <Field><label>Name</label><input value={t.name || ""} onChange={(e) => setT({ ...t, name: e.target.value })} placeholder="z. B. Bitte zum Briefing" /></Field>
      <Field><label>Text</label>
        <textarea className="rb-comment" rows={3} value={t.text || ""} onChange={(e) => setT({ ...t, text: e.target.value })} />
        <PlaceholderButtons onInsert={(ph) => setT({ ...t, text: (t.text || "") + ph })} />
      </Field>
      <Field><label>Vorschau (Beispieldaten)</label><SmsPreview text={t.text} vars={SMS_SAMPLE(10)} /></Field>
      <div className="rb-sms-editor-foot">
        <button className="rb-ghost" onClick={onCancel}>Abbrechen</button>
        <button className="rb-secondary" disabled={!(t.text || "").trim()} onClick={() => onSave({ ...t, name: (t.name || "").trim() || "Vorlage", text: t.text.trim() })}><Check size={15} /> Vorlage speichern</button>
      </div>
    </div>
  );
}

function SmsSettings({ cfg, onAction }) {
  const ctx = useContext(SmsContext);
  const s = smsConfig(cfg);
  const [sender, setSender] = useState(s.sender || "");
  const [edit, setEdit] = useState(null); // { kind: "rule"|"template", item }
  const senderOk = isValidSender(sender);
  const setDryRun = (on) => {
    if (!on && !confirm("Testmodus ausschalten?\n\nDanach verschickt das Board ECHTE, kostenpflichtige SMS – manuell und (falls aktiv) automatisch.")) return;
    onAction({ type: "setSms", patch: { dryRun: on } });
  };
  const describe = (r) => (r.type === "shift" ? `Slot um > ${r.minutes} min verschoben` : `${r.minutes} min vor Slot`);
  return (
    <div className="rb-cfg-block">
      <h4 style={{ margin: "0 0 10px", display: "flex", alignItems: "center", gap: 8 }}><Smartphone size={15} /> Benachrichtigung der Gäste</h4>
      <p className="rb-hint" style={{ marginTop: 0 }}>Beide Kanäle nutzen die Regeln unten. Hat ein Gast sich per WhatsApp angemeldet, bekommt er die Nachricht dort (kostenlos) – sonst per SMS, falls SMS an ist.</p>
      <div className="rb-sms-flags">
        <label className="rb-kid-check"><input type="checkbox" checked={s.whatsapp !== false} onChange={(e) => onAction({ type: "setSms", patch: { whatsapp: e.target.checked } })} /> <MessageCircle size={13} /> WhatsApp an (Updates an angemeldete Gäste)</label>
        <label className="rb-kid-check"><input type="checkbox" checked={!!s.auto} onChange={(e) => onAction({ type: "setSms", patch: { auto: e.target.checked } })} /> <Smartphone size={13} /> SMS an (automatisch nach Regeln)</label>
        <label className="rb-kid-check"><input type="checkbox" checked={!!s.dryRun} onChange={(e) => setDryRun(e.target.checked)} /> Testmodus für SMS (nichts wird verschickt)</label>
      </div>
      <Field style={{ marginTop: 10 }}>
        <label>Absendername (max. 11 Zeichen, nur Buchstaben/Ziffern/Leerzeichen)</label>
        <div style={{ display: "flex", gap: 8 }}>
          <input value={sender} maxLength={15} onChange={(e) => setSender(e.target.value)} style={!senderOk ? { borderColor: RED } : undefined} />
          <button className="rb-secondary" disabled={!senderOk || sender.trim() === s.sender} onClick={() => onAction({ type: "setSms", patch: { sender: sender.trim() } })}><Check size={15} /> Speichern</button>
        </div>
      </Field>
      <p className="rb-hint">
        {s.dryRun ? "Testmodus AN: SMS werden nur im Board protokolliert (Kennzeichen „Test“), kein API-Aufruf." : "Testmodus AUS: echter Versand."}
        {ctx.status && <> · Server-Token: <b style={{ color: ink(ctx.status.tokenConfigured ? STATUS.frei.color : RED) }}>{ctx.status.tokenConfigured ? "gesetzt" : "fehlt"}</b> · Cron-Endpoint: {ctx.status.tickEndpoint ? "aktiv" : "aus"}</>}
      </p>

      <div className="rb-block-head" style={{ marginTop: 12 }}><h4 style={{ margin: 0, fontSize: 13 }}>Automatische Regeln</h4>
        <button className="rb-mini" onClick={() => setEdit({ kind: "rule", item: { id: uid(), name: "", type: "before", minutes: 10, active: true, text: "Hallo {name}, Ihr Rundflug mit {flugzeug} startet in ca. {minuten} Min. (gegen {zeit} Uhr)." } })}><Plus size={13} /> Regel</button>
      </div>
      {s.rules.length === 0 && <div className="rb-empty2">Keine Regeln.</div>}
      {s.rules.map((r) => (edit && edit.kind === "rule" && edit.item.id === r.id) ? null : (
        <div key={r.id} className="rb-bl-row">
          <div className="rb-bl-info">
            <span className="rb-grp-name" style={{ opacity: r.active ? 1 : 0.5 }}>{r.name || "Regel"} <em className="rb-grp-meta">· {describe(r)}{r.active ? "" : " · inaktiv"}</em></span>
            <span className="rb-grp-meta" style={{ whiteSpace: "normal" }}>{r.text}</span>
          </div>
          <div className="rb-bl-act">
            <label className="rb-kid-check" title="aktiv"><input type="checkbox" checked={!!r.active} onChange={(e) => onAction({ type: "saveSmsRule", rule: { ...r, active: e.target.checked } })} /></label>
            <button className="rb-mini" onClick={() => setEdit({ kind: "rule", item: r })}>Bearbeiten</button>
            <button className="rb-mini danger" title="Regel löschen" aria-label="Regel löschen" onClick={() => { if (confirm(`Regel „${r.name || "Regel"}" löschen?`)) onAction({ type: "removeSmsRule", ruleId: r.id }); }}><Trash2 size={14} /></button>
          </div>
        </div>
      ))}
      {edit && edit.kind === "rule" && (
        <SmsRuleEditor key={edit.item.id} rule={edit.item} onCancel={() => setEdit(null)} onSave={(rule) => { onAction({ type: "saveSmsRule", rule }); setEdit(null); }} />
      )}

      <div className="rb-block-head" style={{ marginTop: 14 }}><h4 style={{ margin: 0, fontSize: 13 }}>Vorlagen für manuelle SMS</h4>
        <button className="rb-mini" onClick={() => setEdit({ kind: "template", item: { id: uid(), name: "", text: "" } })}><Plus size={13} /> Vorlage</button>
      </div>
      {s.templates.length === 0 && <div className="rb-empty2">Keine Vorlagen.</div>}
      {s.templates.map((t) => (edit && edit.kind === "template" && edit.item.id === t.id) ? null : (
        <div key={t.id} className="rb-bl-row">
          <div className="rb-bl-info">
            <span className="rb-grp-name">{t.name || "Vorlage"}</span>
            <span className="rb-grp-meta" style={{ whiteSpace: "normal" }}>{t.text}</span>
          </div>
          <div className="rb-bl-act">
            <button className="rb-mini" onClick={() => setEdit({ kind: "template", item: t })}>Bearbeiten</button>
            <button className="rb-mini danger" title="Vorlage löschen" aria-label="Vorlage löschen" onClick={() => { if (confirm(`Vorlage „${t.name || "Vorlage"}" löschen?`)) onAction({ type: "removeSmsTemplate", templateId: t.id }); }}><Trash2 size={14} /></button>
          </div>
        </div>
      ))}
      {edit && edit.kind === "template" && (
        <SmsTemplateEditor key={edit.item.id} template={edit.item} onCancel={() => setEdit(null)} onSave={(template) => { onAction({ type: "saveSmsTemplate", template }); setEdit(null); }} />
      )}
      <p className="rb-hint">Platzhalter: {SMS_PLACEHOLDERS.join(" ")} · Telefonnummern, WhatsApp-Verknüpfungen und das Protokoll werden am Folgetag automatisch gelöscht.</p>
      <WhatsAppSettings cfg={cfg} />
    </div>
  );
}

/* Nachricht an Helfer schicken und sehen, wer sie quittiert hat. */
function MessagesModal({ sent, onClose }) {
  const [text, setText] = useState("");
  const [roles, setRoles] = useState(MESSAGE_ROLES);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const all = roles.length === MESSAGE_ROLES.length;
  const toggle = (r) => setRoles((cur) => (cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r]));
  const send = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await apiFetch("/api/messages", { method: "POST", body: { text, roles } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setMsg({ ok: false, text: d.error || "Fehler" });
      else { setMsg({ ok: true, text: "Gesendet." }); setText(""); }
    } catch (_) { setMsg({ ok: false, text: "Server nicht erreichbar" }); }
    setBusy(false);
  };
  const recall = async (id) => {
    if (!confirm("Nachricht zurückrufen? Wer sie noch nicht quittiert hat, sieht sie dann nicht mehr.")) return;
    try {
      const r = await apiFetch(`/api/messages/${id}/recall`, { method: "POST", body: {} });
      if (!r.ok) { const d = await r.json().catch(() => ({})); setMsg({ ok: false, text: d.error || "Fehler" }); }
    } catch (_) { setMsg({ ok: false, text: "Server nicht erreichbar" }); }
  };
  const roleList = (rs) => (rs.length === MESSAGE_ROLES.length ? "alle" : rs.map((r) => (ROLE_META[r] || {}).label || r).join(", "));
  return (
    <Modal onClose={onClose} title="Nachricht an Helfer" accent="#22D3EE">
      <div className="rb-form">
        <Field><label>Nachricht (max. {MSG_TEXT_MAX} Zeichen)</label>
          <textarea rows={3} maxLength={MSG_TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder="z. B. Wetter: 15 Minuten Pause, alle Flieger am Boden lassen." />
        </Field>
        <Field><label>An</label>
          <div className="rb-reason-chips">
            <button className={"rb-chip" + (all ? " on" : "")} onClick={() => setRoles(all ? [] : MESSAGE_ROLES)}>Alle</button>
            {MESSAGE_ROLES.map((r) => (
              <button key={r} className={"rb-chip" + (roles.includes(r) ? " on" : "")} onClick={() => toggle(r)}>{(ROLE_META[r] || {}).label || r}</button>
            ))}
          </div>
        </Field>
        {msg && <div className={msg.ok ? "rb-empty2" : "rb-login-error"} style={msg.ok ? { color: ink("#2DD46A") } : undefined}>{msg.ok ? <Check size={14} /> : <AlertTriangle size={14} />} {msg.text}</div>}
        <button className="rb-go" disabled={busy || !text.trim() || !roles.length} onClick={send}><Send size={16} /> Senden</button>

        <h4 style={{ margin: "14px 0 0" }}>Gesendet (letzte 24 Stunden)</h4>
        {sent.length === 0 && <div className="rb-empty2">Noch keine Nachrichten.</div>}
        {sent.map((m) => (
          <div key={m.id} className={"rb-msg-row" + (m.recalled ? " rb-msg-recalled" : "")}>
            <div className="rb-msg-top"><b>{fmtHM(m.ts)}</b> · {m.from} → {m.toNames ? m.toNames.join(", ") || "–" : roleList(m.roles)}
              <span className="rb-msg-count" style={{ color: ink(m.open.length ? AMBER : STATUS.frei.color) }}>{m.acked.length}/{m.acked.length + m.open.length} quittiert</span>
            </div>
            {m.recalled
              ? <div className="rb-msg-recall-note"><X size={12} /> zurückgerufen {fmtHM(m.recalled.ts)} von {m.recalled.by}</div>
              : <button className="rb-mini rb-msg-recall" onClick={() => recall(m.id)}><X size={13} /> Zurückrufen</button>}
            <p className="rb-msg-text">{m.text}</p>
            <div className="rb-msg-who">
              {m.acked.map((u) => <span key={"a" + u.username} className="rb-msg-ok" title={`quittiert ${fmtHM(u.ts)}`}><Check size={11} /> {u.username}</span>)}
              {m.open.map((u) => <span key={"o" + u.username} className="rb-msg-open" title="noch nicht quittiert">{u.username}</span>)}
            </div>
          </div>
        ))}
      </div>
      <div className="rb-modal-foot"><button className="rb-secondary" onClick={onClose}>Schließen</button></div>
    </Modal>
  );
}

/* Buchungen: eine waagerechte Lane pro Flieger, die Gruppen in zeitlicher
   Reihenfolge – links die laufende (Briefing/Geboarded/in der Luft), danach
   die wartenden mit ihrer voraussichtlichen Slot-Zeit (wie auf der Kachel). */
function BookingsView({ fleet, onOpen, canReorder, onReorder, backlogWarn }) {
  const nowMs = Date.now();
  const [drag, setDrag] = useState(null);       // { acId, groupId }
  const [dragOver, setDragOver] = useState(null);
  const scrollRef = useRef(null);
  const [boxW, setBoxW] = useState(900);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth || 900));
    ro.observe(el); setBoxW(el.clientWidth || 900);
    return () => ro.disconnect();
  }, []);
  const kindMeta = {
    luft: { label: "in der Luft", color: STATUS.luft.color },
    briefing: { label: "Briefing", color: STATUS.briefing.color },
    boarded: { label: "Geboarded", color: STATUS.boarded.color },
    next: { label: "nächste · Briefing", color: STATUS.briefing.color },
    start: { label: "Start geplant", color: STATUS.luft.color },
    backlog: { label: "wartet", color: AMBER },
  };
  const tl = buildTimeline(fleet, nowMs);
  /* Maßstab: die ganze Achse passt in die Breite (alles immer sichtbar).
     Erst wenn Karten zu schmal würden, wird waagerecht gescrollt. */
  const headW = boxW < 640 ? 92 : 150;
  const spanMin = Math.max(15, (tl.end - tl.start) / 60000);
  const pxPerMin = Math.min(8, Math.max(2.5, (boxW - headW - 16) / spanMin));
  const trackW = Math.round(spanMin * pxPerMin);
  const x = (t) => ((t - tl.start) / 60000) * pxPerMin;
  const ticks = timelineTicks(tl.start, tl.end, pxPerMin);
  const bookingsOf = (items) => items.filter((it) => it.kind !== "start").length;  // „Start geplant“ ist keine eigene Buchung
  const total = tl.lanes.reduce((n, l) => n + bookingsOf(l.items), 0);
  const nowX = x(nowMs);
  return (
    <main className="rb-bookings">
      <div className="rb-bookings-inner rb-tl-inner">
        <h2 className="rb-bookings-title">Buchungen <em>({total}) · {fmtHM(tl.start)}–{fmtHM(tl.end)}</em></h2>
        <div className="rb-tl-scroll" ref={scrollRef}>
          <div className="rb-tl" style={{ width: headW + trackW + 8 }}>
            <div className="rb-tl-axis" style={{ marginLeft: headW, width: trackW }}>
              {ticks.map((t) => <span key={t} className="rb-tl-tick" style={{ left: x(t) }}>{fmtHM(t)}</span>)}
              <span className="rb-tl-nowlbl" style={{ left: nowX }}>jetzt</span>
            </div>
            {tl.lanes.map(({ ac, items, blocks, paused }) => {
              const st = isBlockedNow(ac, nowMs) ? STATUS.gesperrt : STATUS[ac.status] || STATUS.frei;
              const timed = items.filter((it) => it.s != null);
              const untimed = items.filter((it) => it.s == null);
              const n = (ac.backlog || []).length;
              return (
                <section key={ac.id} className="rb-tl-lane">
                  <button className="rb-lane-head rb-tl-head" onClick={() => onOpen(ac.id)} style={{ width: headW, borderColor: st.color + "66" }}>
                    <span className="rb-reg"><ColorDot color={ac.color} />{ac.reg}</span>
                    <span className="rb-lane-type">{ac.type}</span>
                    <span className="rb-lane-status" style={{ color: ink(st.color) }}>{st.label}</span>
                    <span className="rb-lane-count">{bookingsOf(items)} {bookingsOf(items) === 1 ? "Buchung" : "Buchungen"}
                      {n >= backlogWarn && <span className="rb-backlog-info" title={`Schon ${n} Gruppen warten (Hinweis ab ${backlogWarn})`}><Info size={13} /></span>}
                    </span>
                  </button>
                  <div className="rb-tl-track" style={{ width: trackW }}>
                    {ticks.map((t) => <span key={t} className="rb-tl-grid" style={{ left: x(t) }} />)}
                    <span className="rb-tl-now" style={{ left: nowX }} />
                    {paused && <div className="rb-tl-paused">außer Betrieb{untimed.length ? ` · ${untimed.length} ${untimed.length === 1 ? "Gruppe wartet" : "Gruppen warten"} – umbuchen` : ""}</div>}
                    {!paused && items.length === 0 && blocks.length === 0 && <div className="rb-lane-empty rb-tl-empty">keine Buchungen</div>}
                    {timed.map(({ g, kind, s, e, bi }, i) => {
                      const m = kindMeta[kind];
                      const movable = canReorder && kind === "backlog";
                      const w = Math.max(28, x(e) - x(s) - 4);
                      const roomy = w >= 150;
                      return (
                        <div key={g.id || i} role="button" tabIndex={0}
                          className={"rb-booking-card rb-tl-card" + (dragOver === g.id ? " rb-drop" : "") + (w < 90 ? " tiny" : "")}
                          style={{ left: x(s) + 2, width: w, borderColor: m.color + "88", background: `linear-gradient(90deg, ${m.color}22, var(--panel) 70%)` }}
                          title={`${g.label || g.name || "Gruppe"} · ${fmtHM(s)}–${fmtHM(e)} · ${g.guests} ${g.guests === 1 ? "Gast" : "Gäste"}${g.ticket ? ` · #${g.ticket}` : ""} · ${m.label}`}
                          onClick={() => onOpen(ac.id)} onKeyDown={(ev) => { if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); onOpen(ac.id); } }}
                          draggable={movable}
                          onDragStart={(ev) => { ev.dataTransfer.effectAllowed = "move"; ev.dataTransfer.setData("text/plain", g.id); setDrag({ acId: ac.id, groupId: g.id }); }}
                          onDragEnd={() => { setDrag(null); setDragOver(null); }}
                          onDragOver={(ev) => { if (movable && drag && drag.acId === ac.id && drag.groupId !== g.id) { ev.preventDefault(); setDragOver(g.id); } }}
                          onDragLeave={() => setDragOver((v) => (v === g.id ? null : v))}
                          onDrop={(ev) => { ev.preventDefault(); if (drag && drag.acId === ac.id && drag.groupId !== g.id) onReorder(ac.id, drag.groupId, bi); setDrag(null); setDragOver(null); }}>
                          <div className="rb-booking-head">
                            <span className="rb-lane-when">{fmtHM(s)}</span>
                            {roomy && <span className="rb-booking-status" style={{ background: m.color }}>{m.label}</span>}
                          </div>
                          <span className="rb-grp-name">{g.label || g.name || (g.passengers && g.passengers[0] && g.passengers[0].name) || "Gruppe"}</span>
                          {w >= 90 && (
                            <div className="rb-booking-meta">
                              <span><Users size={12} /> {g.guests}</span>
                              {roomy && g.ticket && <span>#{g.ticket}</span>}
                              {roomy && <SmsChip g={g} />}
                              {movable && n > 1 && roomy && (
                            <div className="rb-order rb-order-row" onClick={(ev) => ev.stopPropagation()}>
                              <button className="rb-order-btn" title="Früher" aria-label="Früher" disabled={bi === 0} onClick={() => onReorder(ac.id, g.id, bi - 1)}><ChevronLeft size={14} /></button>
                              <GripVertical size={14} className="rb-grip" aria-hidden="true" />
                              <button className="rb-order-btn" title="Später" aria-label="Später" disabled={bi === n - 1} onClick={() => onReorder(ac.id, g.id, bi + 1)}><ChevronRight size={14} /></button>
                            </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {blocks.map((b) => (
                      <div key={b.id} className={"rb-tl-block" + (b.afterLanding ? " planned" : "")}
                        style={{ left: x(b.s) + 2, width: Math.max(18, x(b.e) - x(b.s) - 4) }}
                        title={`Sperre ${fmtHM(b.s)}–${fmtHM(b.e)}${b.afterLanding ? " (nach der Landung, voraussichtlich)" : ""}${b.reason ? ` · ${b.reason}` : ""}`}>
                        <span className="rb-tl-block-t"><Power size={11} /> {fmtHM(b.s)}–{fmtHM(b.e)}</span>
                        <span className="rb-tl-block-r">{b.afterLanding ? "nach Landung" : "Sperre"}{b.reason ? ` · ${b.reason}` : ""}</span>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
        <p className="rb-hint rb-tl-legend">
          <span style={{ color: ink(STATUS.briefing.color) }}>■</span> Briefing · <span style={{ color: ink(STATUS.boarded.color) }}>■</span> Geboarded · <span style={{ color: ink(STATUS.luft.color) }}>■</span> in der Luft · <span style={{ color: ink(AMBER) }}>■</span> wartet · <span style={{ color: ink(RED) }}>▨</span> Sperre · Balken = ein Umlauf, Zeiten wie auf den Kacheln.
        </p>
      </div>
    </main>
  );
}

/* Leiste auf der Druckstation: Status und die letzten Aufträge. */
const JOB_STATUS = { pending: ["wartet", "#F5B544"], printing: ["druckt …", "#22D3EE"], done: ["gedruckt", "#2DD46A"], error: ["Fehler", "#F0506E"] };
function PrintStationPanel({ jobs, onReprint, onStop }) {
  const [open, setOpen] = useState(false);
  const list = [...(jobs || [])].reverse();
  const waiting = list.filter((j) => j.status === "pending" || j.status === "printing").length;
  const shown = open ? list.slice(0, 20) : list.slice(0, 3);
  return (
    <div className="rb-station" role="status">
      <div className="rb-station-head">
        <Printer size={15} /> Druckstation aktiv
        <span style={{ fontWeight: 500, color: "var(--txt2)" }}>· {waiting ? `${waiting} in Arbeit` : "bereit"} · Tab offen und im Vordergrund lassen</span>
        <button className="rb-mini" onClick={onStop}>Beenden</button>
      </div>
      {list.length > 0 && (
        <div className="rb-station-list">
          {shown.map((j) => {
            const [txt, col] = JOB_STATUS[j.status] || [j.status, "var(--txt2)"];
            return (
              <div key={j.id} className="rb-station-row">
                <span style={{ color: ink(col), fontWeight: 700, minWidth: 66 }}>{txt}</span>
                <b>{fmtHM(j.ts)}</b>
                <span>{j.reg}{j.label ? ` · ${j.label}` : ""}{j.by ? ` · von ${j.by}` : ""}{j.reprint ? " · nochmal" : ""}</span>
                {j.error && <span style={{ color: ink("#F0506E") }}>{j.error}</span>}
                {(j.status === "done" || j.status === "error") && <button className="rb-mini" onClick={() => onReprint(j.id)}><Printer size={13} /> Nochmal</button>}
              </div>
            );
          })}
          {list.length > 3 && <button className="rb-mini" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(!open)}>{open ? "Weniger" : `Alle ${Math.min(list.length, 20)} anzeigen`}</button>}
        </div>
      )}
    </div>
  );
}

/* QR-Schild (A4) über ein unsichtbares iframe drucken. svg kommt aus der
   qrcode-Bibliothek, alle Texte werden escaped. */
function printQrSign({ svg, url, cfg, title, lines, urlText }) {
  if (!svg) return;
  const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>QR-Schild</title>
<style>@page{size:A4;margin:15mm}body{font-family:Arial,Helvetica,sans-serif;color:#000;text-align:center;margin:0}
h1{font-size:44pt;margin:6mm 0 4mm}p{font-size:17pt;margin:0 0 4mm;line-height:1.35}
.qr{width:120mm;height:120mm;margin:6mm auto}.qr svg{width:100%;height:100%}
.url{font-family:"Courier New",monospace;font-size:16pt;margin-top:4mm}.ft{margin-top:10mm;font-size:13pt;color:#333}</style></head><body>
<h1>${esc(title)}</h1>
<p>${(lines || []).map(esc).join("<br>")}</p>
<div class="qr">${svg}</div>
<div class="url">${esc(urlText || url)}</div>
<div class="ft"><b>${esc(APP_TITLE)}</b>${cfg && cfg.subtitle ? " &middot; " + esc(cfg.subtitle) : ""}</div>
</body></html>`;
  const old = document.getElementById("rb-qr-frame");
  if (old) old.remove();
  const fr = document.createElement("iframe");
  fr.id = "rb-qr-frame";
  fr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  fr.onload = () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (_) {} };
  fr.srcdoc = html;
  document.body.appendChild(fr);
}

/* QR-Code als SVG-Text, qrcode wird erst bei Bedarf geladen. */
function useQrSvg(text) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    if (!text) { setSvg(""); return; }
    let alive = true;
    import("qrcode")
      .then((m) => (m.default || m).toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M" }))
      .then((x) => { if (alive) setSvg(x); })
      .catch(() => {});
    return () => { alive = false; };
  }, [text]);
  return svg;
}

/* WhatsApp: Status der Einrichtung und QR-Code „Per WhatsApp benachrichtigen“.
   Der Link öffnet den Chat mit vorausgefülltem „Ticket “ – der Gast ergänzt
   die Nummer und tippt auf Senden. Erst dann darf der Bot ihm schreiben. */
function WhatsAppSettings({ cfg }) {
  const ctx = useContext(SmsContext);
  const wa = (ctx.status && ctx.status.wa) || {};
  const link = wa.number ? `https://wa.me/${wa.number}?text=${encodeURIComponent(WA_START_TEXT)}` : "";
  const svg = useQrSvg(link);
  const nice = wa.number ? "+" + wa.number : "";
  return (
    <div style={{ marginTop: 14 }}>
      <h4 style={{ margin: "0 0 8px", fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}><MessageCircle size={14} /> WhatsApp</h4>
      <p className="rb-hint" style={{ marginTop: 0 }}>
        Versand: <b style={{ color: ink(wa.configured ? STATUS.frei.color : "var(--txt3)") }}>{wa.configured ? "eingerichtet" : "nicht eingerichtet"}</b>
        {" · "}Empfang (Webhook): <b style={{ color: ink(wa.webhook ? STATUS.frei.color : "var(--txt3)") }}>{wa.webhook ? "aktiv" : "aus"}</b>
        {nice && <> · Nummer: <b>{nice}</b></>}
      </p>
      <p className="rb-hint">Gäste scannen den QR-Code und senden die vorbereitete Startnachricht; der Bot fragt dann nach der Ticketnummer. Danach gehen Erinnerungen nach den Regeln oben kostenlos per WhatsApp statt per SMS. „Status“ liefert den aktuellen Stand, „Stopp“ meldet ab. Der SMS-Testmodus gilt nicht für WhatsApp. Ist WhatsApp oben ausgeschaltet, meldet der Bot nur „gerade nicht aktiv“.</p>
      {wa.configured && wa.webhook && link && (
        <div className="rb-guest-status-box">
          <div className="rb-guest-qr" aria-label="QR-Code zum WhatsApp-Chat" dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="rb-guest-status-info">
            <a href={link} target="_blank" rel="noopener noreferrer">wa.me/{wa.number}</a>
            <button className="rb-secondary" disabled={!svg} onClick={() => printQrSign({ svg, url: link, urlText: `WhatsApp ${nice}`, cfg, title: "Per WhatsApp erinnern lassen",
              lines: ["QR-Code scannen und die vorbereitete Nachricht senden.", "Wir fragen dann nach Ihrer Ticketnummer und schreiben Ihnen, kurz bevor Ihr Rundflug startet."] })}><Printer size={15} /> QR-Schild drucken</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* Gäste-Statusseite ein-/ausschalten, Link + QR-Code, QR-Schild drucken.
   qrcode wird erst hier dynamisch geladen – das Board-Bundle bleibt schlank. */
function GuestStatusSettings({ cfg, onSaveConfig }) {
  const on = !!(cfg && cfg.guestStatus);
  const url = `${location.origin}/status`;
  const [svg, setSvg] = useState("");
  useEffect(() => {
    if (!on) return;
    let alive = true;
    import("qrcode")
      .then((m) => (m.default || m).toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" }))
      .then((x) => { if (alive) setSvg(x); })
      .catch(() => {});
    return () => { alive = false; };
  }, [on, url]);
  const printSign = () => printQrSign({ svg, url, cfg, title: "Wann fliegen Sie?",
    lines: ["Scannen Sie den QR-Code und geben Sie Ihre Ticketnummer ein.", "Sie sehen dann live, wann Sie dran sind."] });
  return (
    <div className="rb-guest-status">
      <label className="rb-kid-check" style={{ marginTop: 8 }}>
        <input type="checkbox" checked={on} onChange={(e) => onSaveConfig({ guestStatus: e.target.checked })} /> Gäste-Statusseite aktiv (Gäste fragen per QR-Code ihre Flugzeit ab)
      </label>
      {on && (
        <div className="rb-guest-status-box">
          <div className="rb-guest-qr" aria-label="QR-Code zur Gäste-Statusseite" dangerouslySetInnerHTML={{ __html: svg }} />
          <div className="rb-guest-status-info">
            <a href={url} target="_blank" rel="noopener noreferrer">{url}</a>
            <p className="rb-hint" style={{ margin: 0 }}>Gäste sehen nur Status und Uhrzeit zu ihrer Ticketnummer – keine Namen oder Gewichte.</p>
            <button className="rb-secondary" disabled={!svg} onClick={printSign}><Printer size={15} /> QR-Schild drucken</button>
          </div>
        </div>
      )}
      {on && <GuestLinksEditor cfg={cfg} onSaveConfig={onSaveConfig} />}
    </div>
  );
}

/* Infos & Links für die Gäste-Statusseite: Titel, kurzer Text, https-Link. */
function GuestLinksEditor({ cfg, onSaveConfig }) {
  const saved = guestLinksOf(cfg);
  const [rows, setRows] = useState(saved);
  const [done, setDone] = useState(false);
  const savedKey = JSON.stringify(saved);
  useEffect(() => { setRows(JSON.parse(savedKey)); }, [savedKey]);
  const clean = rows.map((r) => ({ title: r.title.trim(), text: r.text.trim(), url: r.url.trim() }));
  const rowErr = (r) => (!r.title ? "Titel fehlt" : !guestLinkUrlOk(r.url) ? "Link muss mit https:// beginnen" : "");
  const errs = clean.map(rowErr);
  const dirty = JSON.stringify(clean) !== savedKey;
  const set = (i, k, v) => { setDone(false); setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r))); };
  const move = (i, d) => setRows((rs) => { const n = [...rs]; const j = i + d; if (j < 0 || j >= n.length) return rs; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const save = () => { onSaveConfig({ guestLinks: clean }); setDone(true); };
  return (
    <div className="rb-guest-links">
      <label className="rb-guest-links-head">Infos & Links für Gäste</label>
      <p className="rb-hint" style={{ margin: "0 0 6px" }}>Stehen unten auf der Statusseite unter „Mehr erfahren“ – z. B. Verein, Flugplatz, Veranstaltung.</p>
      {rows.map((r, i) => (
        <div key={i} className="rb-guest-link-row">
          <div className="rb-guest-link-fields">
            <input placeholder="Titel" value={r.title} maxLength={GUEST_LINK_TITLE_MAX} onChange={(e) => set(i, "title", e.target.value)} />
            <input placeholder="Kurzer Text (optional)" value={r.text} maxLength={GUEST_LINK_TEXT_MAX} onChange={(e) => set(i, "text", e.target.value)} />
            <input placeholder="https://…" value={r.url} maxLength={GUEST_LINK_URL_MAX} inputMode="url" onChange={(e) => set(i, "url", e.target.value)} />
            {errs[i] && <span className="rb-guest-link-err">{errs[i]}</span>}
          </div>
          <div className="rb-guest-link-btns">
            <button className="rb-icon-btn" title="Nach oben" aria-label="Nach oben" disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp size={15} /></button>
            <button className="rb-icon-btn" title="Nach unten" aria-label="Nach unten" disabled={i === rows.length - 1} onClick={() => move(i, 1)}><ChevronDown size={15} /></button>
            <button className="rb-icon-btn" title="Entfernen" aria-label="Entfernen" onClick={() => { setDone(false); setRows((rs) => rs.filter((_, j) => j !== i)); }}><Trash2 size={15} /></button>
          </div>
        </div>
      ))}
      <div className="rb-guest-links-actions">
        <button className="rb-secondary" disabled={rows.length >= GUEST_LINKS_MAX} onClick={() => { setDone(false); setRows((rs) => [...rs, { title: "", text: "", url: "https://" }]); }}><Plus size={15} /> Link hinzufügen</button>
        <button className="rb-secondary" onClick={() => { setDone(false); setRows(DEFAULT_GUEST_LINKS.map((l) => ({ ...l }))); }}><RotateCcw size={15} /> Vorgabe</button>
        <button className="rb-primary" disabled={!dirty || errs.some(Boolean)} onClick={save}><Check size={15} /> Links speichern</button>
        {done && !dirty && <span className="rb-hint" style={{ margin: 0 }}>Gespeichert.</span>}
      </div>
    </div>
  );
}

function FleetModal({ fleet, pilotRequests = [], cfg, perm, isAdmin, onSaveConfig, onSmsAction, onImportFleet, onEndOfDay, onClose, onSaveAircraft, onSetFleetTimes, onCreateAircraft, onRemoveAircraft, onReset }) {
  const [editId, setEditId] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmEod, setConfirmEod] = useState(false);
  const [eodExported, setEodExported] = useState(false);
  const PRIV = ["privacyController", "privacyEmail", "privacySmsProvider"];
  const [texts, setTexts] = useState(() => ({ subtitle: cfg?.subtitle || "", eventName: cfg?.eventName || "",
    ...Object.fromEntries(PRIV.map((k) => [k, (cfg && cfg[k]) || ""])) }));
  const [savedTexts, setSavedTexts] = useState(false);
  const textsDirty = cfg && (texts.subtitle !== cfg.subtitle || (texts.eventName || "") !== (cfg.eventName || "")
    || PRIV.some((k) => texts[k].trim() !== ((cfg[k]) || "")));
  const emailOk = !texts.privacyEmail.trim() || configValueOk("privacyEmail", texts.privacyEmail.trim());
  const fileRef = useRef(null);
  const exportFleet = () => downloadFile(`flotte-${todayStr()}.json`, JSON.stringify(fleet, null, 2), "application/json");
  const exportStats = () => {
    const rows = [["Kennzeichen", "Typ", "Plätze", "Flüge", "Gäste gesamt", "davon Kinder", "davon Erwachsene"]];
    fleet.forEach((a) => { const gg = a.guestsFlown || 0, kk = a.childrenFlown || 0; rows.push([a.reg, a.type, capOf(a), a.flights || 0, gg, kk, gg - kk]); });
    const tg = fleet.reduce((n, a) => n + (a.guestsFlown || 0), 0), tk = fleet.reduce((n, a) => n + (a.childrenFlown || 0), 0);
    rows.push(["Gesamt", "", "", fleet.reduce((n, a) => n + (a.flights || 0), 0), tg, tk, tg - tk]);
    const csv = "\ufeff" + toCsv(rows);
    downloadFile(`statistik-${todayStr()}.csv`, csv, "text/csv;charset=utf-8");
  };
  const exportDetailStats = () => {
    const pad = (n) => String(n).padStart(2, "0");
    const hm = (ts) => { if (!ts) return ""; const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const ds = (ts) => { if (!ts) return ""; const d = new Date(ts); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`; };
    const mins = (x, y) => (x != null && y != null && y >= x) ? (y - x) / 60000 : null;
    const fmt = (m) => m == null ? "" : m.toFixed(1).replace(".", ",");
    const rows = [["Kennzeichen", "Typ", "Datum", "Ticket", "Gruppe", "Gäste", "Kinder", "Buchung", "Briefing", "Geboarded", "Start", "Landung", "Wartezeit (min)", "Briefing (min)", "Flug (min)", "Gesamt (min)"]];
    const acc = {};
    fleet.forEach((ac) => {
      (ac.flightLog || []).forEach((fl) => {
        const wait = mins(fl.createdTs, fl.briefingTs), brief = mins(fl.briefingTs, fl.takeoffTs), fly = mins(fl.takeoffTs, fl.landTs), tot = mins(fl.createdTs, fl.landTs);
        rows.push([ac.reg, ac.type, ds(fl.landTs || fl.createdTs), fl.ticket || "", fl.label || "", fl.guests || 0, fl.children || 0,
          hm(fl.createdTs), hm(fl.briefingTs), hm(fl.boardedTs), hm(fl.takeoffTs), hm(fl.landTs), fmt(wait), fmt(brief), fmt(fly), fmt(tot)]);
        const A = acc[ac.id] || (acc[ac.id] = { reg: ac.reg, type: ac.type, n: 0, w: 0, cw: 0, b: 0, cb: 0, f: 0, cf: 0, t: 0, ct: 0 });
        A.n++;
        if (wait != null) { A.w += wait; A.cw++; }
        if (brief != null) { A.b += brief; A.cb++; }
        if (fly != null) { A.f += fly; A.cf++; }
        if (tot != null) { A.t += tot; A.ct++; }
      });
    });
    const avg = (sum, c) => c ? fmt(sum / c) : "";
    const avgRows = [["Kennzeichen", "Typ", "Anzahl Flüge", "Ø Wartezeit (min)", "Ø Briefing (min)", "Ø Flug (min)", "Ø Gesamt (min)"]];
    fleet.forEach((ac) => {
      const A = acc[ac.id];
      if (!A) { avgRows.push([ac.reg, ac.type, 0, "", "", "", ""]); return; }
      avgRows.push([A.reg, A.type, A.n, avg(A.w, A.cw), avg(A.b, A.cb), avg(A.f, A.cf), avg(A.t, A.ct)]);
    });
    const csv = "\ufeff" + "Flüge im Detail\r\n" + toCsv(rows) + "\r\n\r\n" + "Durchschnittszeiten je Flugzeug\r\n" + toCsv(avgRows);
    downloadFile(`detailstatistik-${todayStr()}.csv`, csv, "text/csv;charset=utf-8");
  };
  const onImportFile = (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const arr = Array.isArray(data) ? data : (data && Array.isArray(data.fleet) ? data.fleet : null);
        if (!arr || !arr.length) { alert("Keine gültige Flotte in der Datei gefunden."); return; }
        const norm = arr.map((a) => ({
          id: a.id || uid(), reg: a.reg || "D-?", type: a.type || "Unbekannt",
          status: ["frei", "briefing", "boarded", "luft", "aus"].includes(a.status) ? a.status : "frei",
          active: a.active || null,
          backlog: Array.isArray(a.backlog) ? a.backlog : [],
          blocks: Array.isArray(a.blocks) ? a.blocks : [],
          cycleMin: a.cycleMin || 40, flightMin: flightMinOf(a), cycleStartTs: a.cycleStartTs || null,
          flights: a.flights || 0, guestsFlown: a.guestsFlown || 0, childrenFlown: a.childrenFlown || 0, flightLog: Array.isArray(a.flightLog) ? a.flightLog : [],
          example: !!a.example, wb: a.wb || {},
          ...(a.color ? { color: a.color } : {}),
        }));
        if (confirm(`Flotte importieren? Die aktuelle Flotte (${fleet.length}) wird durch ${norm.length} Flieger ersetzt.`)) {
          onImportFleet(norm); setEditId(null);
        }
      } catch (_) { alert("Datei konnte nicht gelesen werden (kein gültiges JSON)."); }
    };
    reader.readAsText(file);
  };
  /* Einzelner Flieger: Export als Datei, Import (neu oder gleiches
     Kennzeichen = Stammdaten und W&B aktualisieren, Buchungen bleiben). */
  const singleRef = useRef(null);
  const exportOne = (a) => downloadFile(aircraftFileName(a), JSON.stringify(exportAircraft(a), null, 2), "application/json");
  const onImportOne = (e) => {
    const file = e.target.files && e.target.files[0]; e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let parsed;
      try { parsed = parseAircraftFile(JSON.parse(reader.result)); } catch (_) { alert("Datei konnte nicht gelesen werden (kein gültiges JSON)."); return; }
      if (parsed.errors.length) { alert("Flieger nicht importiert:\n• " + parsed.errors.join("\n• ")); return; }
      const t = importTarget(fleet, parsed.data.reg);
      if (t.mode === "update") {
        if (confirm(`${parsed.data.reg} gibt es schon. Stammdaten und W&B aus der Datei übernehmen? Buchungen und Statistik bleiben.`)) onSaveAircraft(importPatch(t.acId, parsed.data, parsed.extra));
      } else onCreateAircraft(newAircraft(parsed.data, parsed.extra));
    };
    reader.readAsText(file);
  };

  /* Pilot-Links: Admin erzeugt einen Link mit Notiz, der Pilot füllt aus,
     der Admin prüft im W&B-Editor und gibt frei. */
  const [linkDlg, setLinkDlg] = useState(null);     // { note, busy, link, error }
  const [reviewId, setReviewId] = useState(null);
  const [reviewErr, setReviewErr] = useState(null);
  const pilotUrl = (r) => `${location.origin}/pilot?t=${r.token}`;
  const createLink = async () => {
    setLinkDlg((d) => ({ ...d, busy: true, error: "" }));
    try {
      const r = await apiFetch("/api/pilot-requests", { method: "POST", body: { note: linkDlg.note.trim() } });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error || "Link konnte nicht erzeugt werden.");
      setLinkDlg((d) => ({ ...d, busy: false, link: `${location.origin}/pilot?t=${out.token}` }));
    } catch (e) { setLinkDlg((d) => ({ ...d, busy: false, error: e.message })); }
  };
  const reqAction = async (r, path, opts) => {
    const res = await apiFetch(`/api/pilot-requests/${encodeURIComponent(r.id)}${path}`, opts);
    const out = await res.json().catch(() => ({}));
    return res.ok ? null : (out.errors || [out.error || "Fehlgeschlagen."]);
  };
  const removeReq = async (r) => { if (confirm(`Platzhalter${r.data?.reg ? " " + r.data.reg : ""} löschen? Der Link funktioniert danach nicht mehr.`)) await reqAction(r, "", { method: "DELETE" }); };
  const reopenReq = async (r) => { await reqAction(r, "/reopen", { method: "POST", body: {} }); setReviewId(null); };
  const approveReq = async (r, ac) => {
    setReviewErr(null);
    const err = await reqAction(r, "/approve", { method: "POST", body: { ac } });
    if (err) setReviewErr(err); else setReviewId(null);
  };
  const copyText = async (t) => { try { await navigator.clipboard.writeText(t); return true; } catch (_) { return false; } };
  const reviewing = reviewId ? pilotRequests.find((r) => r.id === reviewId) : null;

  const editing = editId ? fleet.find((a) => a.id === editId) : null;

  const save = (ac) => { onSaveAircraft(ac); setEditId(null); };
  const create = () => {
    const ac = { id: uid(), reg: "D-", type: "Neuer Typ", status: "frei", active: null, backlog: [], example: false, cycleMin: 40, flightMin: DEFAULT_FLIGHT_MIN, cycleStartTs: null, blocks: [],
      flights: 0, guestsFlown: 0, childrenFlown: 0, flightLog: [],
      wb: { mtow: 1000, emptyW: 700, emptyArm: 1.0, pilotW: 85, pilotArm: 0.95, fuelW: 45, fuelArm: 1.15, seats: [seat("Vorne re", 0.95)], cgFwd: 0.85, cgAft: 1.20, unit: "m" } };
    onCreateAircraft(ac); setEditId(ac.id);
  };
  const duplicate = (src) => { const ac = duplicateAircraft(src); if (ac) { onCreateAircraft(ac); setEditId(ac.id); } };
  const remove = (id) => { if (confirm("Flieger löschen?")) onRemoveAircraft(id); };
  const reset = () => setConfirmReset(true);
  const doReset = () => { onReset(); setEditId(null); setConfirmReset(false); };
  const runEodExports = () => { exportFleet(); setTimeout(exportStats, 250); setTimeout(exportDetailStats, 500); setEodExported(true); };
  const doEndOfDay = () => { onEndOfDay(); setEditId(null); setConfirmEod(false); setEodExported(false); };

  if (editing) return <WBEditor ac={editing} readOnly={!isAdmin} onCancel={() => setEditId(null)} onSave={save} />;
  if (reviewing) return (
    <WBEditor key={reviewing.id + (reviewing.submittedTs || "")} ac={draftFromRequest(reviewing)} readOnly={!isAdmin || reviewing.status !== "submitted"}
      title={`Prüfen · ${reviewing.data?.reg || "Neuer Flieger"}`} saveLabel="Freigeben & in die Flotte"
      onCancel={() => { setReviewId(null); setReviewErr(null); }} onSave={(ac) => approveReq(reviewing, ac)}
      top={<PilotReviewHead req={reviewing} errors={reviewErr} />}
      footLeft={isAdmin && reviewing.status === "submitted" && <button className="rb-ghost" onClick={() => reopenReq(reviewing)}><Undo2 size={15} /> Zurück an Pilot</button>} />
  );

  const totalBookings = fleet.reduce((n, a) => n + (a.active ? 1 : 0) + (a.backlog ? a.backlog.length : 0), 0);
  const totalFlights = fleet.reduce((n, a) => n + (a.flights || 0), 0);
  const totalGuests = fleet.reduce((n, a) => n + (a.guestsFlown || 0), 0);

  return (
    <>
    <Modal onClose={onClose} title="Flotte & Weight-and-Balance" wide>
      {perm.texts && <div className="rb-cfg-block">
        <h4 style={{ margin: "0 0 10px" }}>Anzeige & Texte</h4>
        <div className="rb-split">
          <Field><label>Titel</label>
            <input value={APP_TITLE} disabled readOnly title="Der Name der App ist fest" /></Field>
          <Field><label>Untertitel</label>
            <input value={texts.subtitle} onChange={(e) => { setTexts({ ...texts, subtitle: e.target.value }); setSavedTexts(false); }} placeholder="Open Airport Freiburg" /></Field>
        </div>
        <Field><label>Veranstaltung (für Haftungserklärung auf dem Beladeplan)</label>
          <input value={texts.eventName} onChange={(e) => { setTexts({ ...texts, eventName: e.target.value }); setSavedTexts(false); }} placeholder="z. B. Open Airport Freiburg 2026" /></Field>
        <label className="rb-kid-check" style={{ marginTop: 10 }}>
          <input type="checkbox" checked={cfg?.autoPrint !== false} onChange={(e) => onSaveConfig({ autoPrint: e.target.checked })} /> Beladeplan automatisch beim Briefing drucken
        </label>
        <Field style={{ marginTop: 8 }}>
          <label>Beladeplan drucken – Standard für Geräte ohne eigene Wahl</label>
          <select value={cfg?.printMode === "station" ? "station" : "local"} onChange={(e) => onSaveConfig({ printMode: e.target.value })}>
            <option value="local">auf dem eigenen Gerät (Druckdialog dort)</option>
            <option value="station">an der Druckstation (Gerät mit Drucker)</option>
          </select>
        </Field>
        {cfg?.printMode === "station" && (
          <p className="rb-hint" style={{ marginTop: 4 }}>
            Am Gerät mit Drucker oben auf das Drucker-Symbol tippen → „Dieses Gerät ist die Druckstation“. Jedes Gerät kann dort auch selbst wählen, ob es selbst druckt oder an die Station schickt. Ohne Druckdialog druckt es,
            wenn Chrome oder Edge mit <code>--kiosk-printing</code> gestartet wird (siehe README).
          </p>
        )}
        <GuestStatusSettings cfg={cfg} onSaveConfig={onSaveConfig} />
        <Field style={{ marginTop: 10 }}>
          <label>Nächste Gruppe briefen ab so vielen Minuten vor der geplanten Landung</label>
          <input type="number" min="0" max="60" value={earlyBriefMinOf(cfg)}
            onChange={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 0 && v <= 60) onSaveConfig({ earlyBriefMin: v }); }} />
          <span className="rb-hint" style={{ margin: 0 }}>Solange der Flieger fliegt, kann die Groundcrew die nächste Gruppe schon holen und briefen. 0 = erst ab der geplanten Landezeit.</span>
        </Field>
        <div className="rb-field rb-backlog-warn-field" style={{ marginTop: 10 }}>
          <label>Info-Symbol, wenn so viele Gruppen an einem Flieger warten</label>
          <input type="number" min="1" max="50" value={backlogWarnOf(cfg)}
            onChange={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 1 && v <= 50) onSaveConfig({ backlogWarn: v }); }} />
        </div>
        <h4 style={{ margin: "16px 0 6px", fontSize: 13 }}>Datenschutzseite</h4>
        <p className="rb-hint" style={{ marginTop: 0 }}>
          Öffentlich unter <a href={`${location.origin}/datenschutz`} target="_blank" rel="noopener noreferrer">{location.origin}/datenschutz</a> –
          diese Adresse bei Meta als Datenschutzrichtlinien-URL eintragen. Text vom Verein prüfen lassen (kein Rechtsrat).
        </p>
        <Field><label>Verantwortlicher (Vereinsname, Anschrift – mehrzeilig)</label>
          <textarea className="rb-comment" rows={3} maxLength={PRIVACY_CONTROLLER_MAX} value={texts.privacyController}
            onChange={(e) => { setTexts({ ...texts, privacyController: e.target.value }); setSavedTexts(false); }} placeholder={"Akaflieg Freiburg e. V.\nStraße 1\n79100 Freiburg"} /></Field>
        <div className="rb-split">
          <Field><label>Kontakt-E-Mail für Datenschutz</label>
            <input value={texts.privacyEmail} style={!emailOk ? { borderColor: RED } : undefined}
              onChange={(e) => { setTexts({ ...texts, privacyEmail: e.target.value }); setSavedTexts(false); }} placeholder="datenschutz@…" /></Field>
          <Field><label>SMS-Dienstleister (leer = Abschnitt entfällt)</label>
            <input value={texts.privacySmsProvider} maxLength={CONFIG_TEXT_MAX}
              onChange={(e) => { setTexts({ ...texts, privacySmsProvider: e.target.value }); setSavedTexts(false); }} placeholder="Name und Sitz des Anbieters" /></Field>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, marginTop: 8 }}>
          {savedTexts &&<span style={{ color: ink(STATUS.frei.color), fontSize: 12.5 }}><Check size={13} /> gespeichert</span>}
          <button className="rb-secondary" disabled={!textsDirty || !emailOk} onClick={() => { onSaveConfig({ subtitle: texts.subtitle.trim(), eventName: texts.eventName.trim(), ...Object.fromEntries(PRIV.map((k) => [k, texts[k].trim()])) }); setSavedTexts(true); }}>
            <Check size={15} /> Texte speichern
          </button>
        </div>
      </div>}
      <div className="rb-cfg-block">
      <h4 style={{ margin: "0 0 10px" }}>Flotte</h4>
      <p className="rb-hint" style={{ marginTop: 0 }}>Pro Flieger die echten W&B-Werte aus POH / Wägebericht hinterlegen.</p>
      {isAdmin && fleet.length > 0 && <FleetTimes fleet={fleet} onApply={onSetFleetTimes} />}
      {isAdmin && <div className="rb-io-row" style={{ marginBottom: 8 }}>
        <button className="rb-secondary" onClick={create}><Plus size={15} /> Neuen Flieger anlegen</button>
        <button className="rb-secondary" onClick={() => setLinkDlg({ note: "", busy: false, link: "", error: "" })}><Link2 size={15} /> Link für Pilot erzeugen</button>
        <button className="rb-secondary" onClick={() => singleRef.current && singleRef.current.click()}><Upload size={15} /> Flieger importieren</button>
        <input ref={singleRef} type="file" accept="application/json,.json" style={{ display: "none" }} onChange={onImportOne} />
        <span className="rb-hint" style={{ margin: 0, alignSelf: "center" }}>oder bei einem Flieger <Copy size={12} /> zum Duplizieren</span>
      </div>}
      <div className="rb-fleet-list">
        {isAdmin && pilotRequests.map((r) => {
          const expired = pilotRequestExpired(r, Date.now());
          const st = expired ? { t: "Link abgelaufen", c: "var(--txt3)" }
            : r.status === "submitted" ? { t: "Eingegangen – bereit zur Prüfung", c: "#22D3EE" }
            : r.status === "draft" ? { t: "Wartet auf Eintrag · Pilot hat zwischengespeichert", c: AMBER }
            : { t: "Wartet auf Eintrag", c: AMBER };
          return (
            <div key={r.id} className="rb-fleet-row rb-fleet-pending">
              <button className="rb-fleet-main" disabled={r.status !== "submitted" || expired} onClick={() => setReviewId(r.id)}
                title={r.status === "submitted" ? "Angaben prüfen und freigeben" : "Noch nichts zum Prüfen da"}>
                <span className="rb-fleet-reg">{r.data?.reg || "Neuer Flieger"}<em className="rb-ex"> · Platzhalter</em></span>
                <span className="rb-fleet-type">{[r.data?.type, r.data?.pilotName].filter(Boolean).join(" · ") || "Pilot-Link"}{r.note ? ` — ${r.note}` : ""}</span>
                <span className="rb-fleet-wb" style={{ color: ink(st.c) }}>{r.status === "submitted" && !expired ? <Check size={12} /> : <Hourglass size={12} />} {st.t}</span>
              </button>
              <button className="rb-mini" title="Link kopieren" aria-label="Link kopieren" onClick={async () => { if (!(await copyText(pilotUrl(r)))) prompt("Link kopieren:", pilotUrl(r)); }}><Link2 size={15} /></button>
              {expired && <button className="rb-mini" title="Link wieder 30 Tage gültig machen" aria-label="Link verlängern" onClick={() => reopenReq(r)}><RotateCcw size={15} /></button>}
              <button className="rb-mini danger" title="Platzhalter löschen" aria-label="Platzhalter löschen" onClick={() => removeReq(r)}><Trash2 size={15} /></button>
            </div>
          );
        })}
        {fleet.map((a) => {
          const ok = wbComplete(a.wb);
          return (
            <div key={a.id} className="rb-fleet-row">
              <button className="rb-fleet-main" onClick={() => setEditId(a.id)}>
                <span className="rb-fleet-reg">{a.reg}</span>
                <span className="rb-fleet-type">{a.type} · {capOf(a)} {capOf(a) === 1 ? "Gast" : "Gäste"}</span>
                <span className="rb-fleet-wb" style={{ color: ink(ok ? STATUS.frei.color : AMBER) }}>
                  {ok ? <><Check size={12} /> W&B {a.wb.mtow}kg / Zul. ~{Math.round(usefulForGuests(a.wb))}kg</> : <><AlertTriangle size={12} /> W&B unvollständig</>}
                  {a.example && <em className="rb-ex"> · Beispiel</em>}
                </span>
              </button>
              <button className="rb-mini" title={`${a.reg} als Datei exportieren`} aria-label={`${a.reg} exportieren`} onClick={() => exportOne(a)}><Download size={15} /></button>
              {isAdmin && <button className="rb-mini" title={`${a.reg} duplizieren (Typ, W&B und Zeiten übernehmen)`} aria-label={`${a.reg} duplizieren`} onClick={() => duplicate(a)}><Copy size={15} /></button>}
              {isAdmin && <button className="rb-mini danger" title={`${a.reg} löschen`} aria-label={`${a.reg} löschen`} onClick={() => remove(a.id)}><Trash2 size={15} /></button>}
            </div>
          );
        })}
      </div>
      </div>
      <div className="rb-cfg-block">
        <h4 style={{ margin: "0 0 10px" }}>Sichern & Übertragen</h4>
        <div className="rb-io-row">
          <button className="rb-secondary" onClick={exportFleet}><Download size={15} /> Flotte exportieren</button>
          {isAdmin && <button className="rb-secondary" onClick={() => fileRef.current && fileRef.current.click()}><Upload size={15} /> Flotte importieren</button>}
          <button className="rb-secondary" onClick={exportStats}><FileText size={15} /> Statistik (CSV)</button>
          <button className="rb-secondary" onClick={exportDetailStats}><FileText size={15} /> Detailstatistik (CSV)</button>
          {isAdmin && <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: "none" }} onChange={onImportFile} />}
        </div>
        <p className="rb-hint" style={{ margin: "8px 0 0" }}>Export = komplette Flotte als JSON (Backup/Restore). Einzelne Flieger exportierst du in der Flottenliste mit <Download size={11} />, importieren über „Flieger importieren“ oben. Statistik-CSV listet Flüge &amp; Gäste je Flieger.</p>
      </div>
      {perm.sms && <SmsSettings cfg={cfg} onAction={onSmsAction} />}
      <div className="rb-modal-foot">
        {isAdmin && <button className="rb-secondary" onClick={() => { setEodExported(false); setConfirmEod(true); }}><FileText size={15} /> Tagesabschluss</button>}
        {isAdmin && <button className="rb-ghost danger-text" onClick={reset}><RotateCcw size={15} /> Zurücksetzen</button>}
        <button className="rb-go" onClick={onClose}>Fertig</button>
      </div>
    </Modal>

    {linkDlg && (
      <Modal onClose={() => setLinkDlg(null)} title="Link für Pilot erzeugen" accent="#22D3EE">
        <div className="rb-form">
          {!linkDlg.link ? <>
            <p className="rb-hint" style={{ marginTop: 0 }}>Der Pilot öffnet den Link ohne Anmeldung, trägt Flieger, Pilotendaten und W&amp;B ein, kann zwischenspeichern und sendet final ab. In der Flottenliste steht bis zur Freigabe ein Platzhalter. Der Link gilt 30 Tage.</p>
            <Field><label>Notiz an den Piloten (optional, erscheint oben auf seiner Seite)</label>
              <textarea className="rb-comment" rows={3} maxLength={NOTE_MAX} value={linkDlg.note} placeholder="z. B. Bitte die DR 400 eintragen, Wägebericht vom März."
                onChange={(e) => setLinkDlg({ ...linkDlg, note: e.target.value })} /></Field>
            {linkDlg.error && <div className="rb-empty2" style={{ color: ink(RED) }}>{linkDlg.error}</div>}
          </> : <>
            <p className="rb-hint" style={{ marginTop: 0 }}>Diesen Link an den Piloten schicken. Du findest ihn jederzeit wieder am Platzhalter in der Flottenliste (<Link2 size={11} />).</p>
            <input className="rb-link-out" readOnly value={linkDlg.link} onFocus={(e) => e.target.select()} />
          </>}
        </div>
        <div className="rb-modal-foot">
          <button className="rb-ghost" onClick={() => setLinkDlg(null)}>{linkDlg.link ? "Fertig" : "Abbrechen"}</button>
          {!linkDlg.link
            ? <button className="rb-go" disabled={linkDlg.busy} onClick={createLink}><Link2 size={16} /> Link erzeugen</button>
            : <button className="rb-go" onClick={async () => { if (!(await copyText(linkDlg.link))) prompt("Link kopieren:", linkDlg.link); }}><Copy size={16} /> Link kopieren</button>}
        </div>
      </Modal>
    )}

    {confirmReset && (
      <Modal onClose={() => setConfirmReset(false)} title="Wirklich alles zurücksetzen?" accent={RED}>
        <div className="rb-form">
          <div className="rb-empty2" style={{ color: ink(RED), borderColor: RED + "55" }}>
            <AlertTriangle size={15} /> Diese Aktion kann nicht rückgängig gemacht werden.
          </div>
          <p className="rb-hint" style={{ marginTop: 0 }}>Folgendes wird unwiderruflich gelöscht:</p>
          <ul className="rb-reset-list">
            <li><b>{fleet.length}</b> Flieger werden entfernt – es bleibt nur die <b>Standardflotte</b> (D-KEWW, D-EICC, D-EULL, D-EUMM, F-HGBK).</li>
            <li><b>{totalBookings}</b> {totalBookings === 1 ? "Buchung" : "Buchungen"} (aktive Flüge &amp; Backlog).</li>
            <li>Die <b>gesamte Statistik</b>: {totalFlights} {totalFlights === 1 ? "Flug" : "Flüge"} und {totalGuests} {totalGuests === 1 ? "Gast" : "Gäste"} werden auf 0 gesetzt.</li>
          </ul>
          <p className="rb-hint">Titel/Untertitel bleiben erhalten. Tipp: vorher per „Flotte exportieren" sichern.</p>
        </div>
        <div className="rb-modal-foot">
          <button className="rb-secondary" onClick={() => setConfirmReset(false)}>Abbrechen</button>
          <button className="rb-go" style={{ background: RED }} onClick={doReset}><RotateCcw size={16} /> Endgültig zurücksetzen</button>
        </div>
      </Modal>
    )}

    {confirmEod && (
      <Modal onClose={() => setConfirmEod(false)} title="Tagesabschluss" accent={AMBER}>
        <div className="rb-form">
          <p className="rb-hint" style={{ marginTop: 0 }}>Empfohlener Ablauf am Veranstaltungsende: <b>zuerst exportieren</b>, dann die personenbezogenen Daten löschen.</p>
          <ol className="rb-reset-list">
            <li>Lädt <b>Flotte</b> (JSON), <b>Statistik</b> und <b>Detailstatistik</b> (CSV) herunter.</li>
            <li>Löscht alle <b>Buchungen</b> ({totalBookings}), <b>Sperrzeiten</b>, das <b>Flugprotokoll</b> und setzt die <b>Statistik</b> ({totalFlights} Flüge / {totalGuests} Gäste) auf 0.</li>
          </ol>
          <p className="rb-hint">Flieger, W&amp;B und Titel/Untertitel bleiben erhalten. Damit sind nach dem Event keine Gästedaten mehr gespeichert (DSGVO).</p>
          {eodExported && <div className="rb-empty2" style={{ color: ink(STATUS.frei.color), borderColor: STATUS.frei.color + "55" }}><Check size={14} /> Export ausgelöst – prüfe deinen Downloads-Ordner, dann abschließen.</div>}
        </div>
        <div className="rb-modal-foot">
          <button className="rb-secondary" onClick={() => setConfirmEod(false)}>Abbrechen</button>
          <button className="rb-secondary" onClick={runEodExports}><Download size={15} /> Exportieren</button>
          <button className="rb-go" style={{ background: RED }} disabled={!eodExported} title={!eodExported ? "Bitte zuerst exportieren" : ""} onClick={doEndOfDay}><Trash2 size={16} /> Abschließen &amp; löschen</button>
        </div>
      </Modal>
    )}
    </>
  );
}

/* Entwurf für den Editor: wb und seats müssen existieren, sonst wirft der
 * Editor an genau den Fliegern, für die er da ist. Unvollständige W&B
 * entstehen z. B. beim Flottenimport (Normalizer setzt wb: a.wb || {}) oder
 * durch eine ältere board.json. Fehlende Zahlenfelder bleiben leer –
 * pickEditableAircraft normalisiert sie beim Speichern zu 0. */
const wbDraft = (ac) => {
  const d = JSON.parse(JSON.stringify(ac || {}));
  const wb = d.wb || {};
  return { ...d, wb: { ...wb, seats: Array.isArray(wb.seats) ? wb.seats : [] } };
};

/* Umlaufzeit und Flugdauer für alle Flieger auf einmal setzen (Admin).
   Einzelne Flieger lassen sich danach im W&B-Editor wieder abweichend
   einstellen. Vorbelegt mit den Werten des ersten Fliegers. */
function FleetTimes({ fleet, onApply }) {
  const [cycle, setCycle] = useState(() => String(cycleMinOf(fleet[0])));
  const [flight, setFlight] = useState(() => String(flightMinOf(fleet[0])));
  const [done, setDone] = useState(false);
  const err = timesError(Number(cycle), Number(flight));
  const same = fleet.every((a) => cycleMinOf(a) === Number(cycle) && flightMinOf(a) === Number(flight));
  const apply = () => {
    if (err) return;
    if (!confirm(`Umlaufzeit ${cycle} min und Flugdauer ${flight} min für alle ${fleet.length} Flieger übernehmen? Laufende Slots werden neu berechnet.`)) return;
    onApply(Number(cycle), Number(flight)); setDone(true);
  };
  return (
    <div className="rb-fleet-times">
      <div className="rb-section-h" style={{ marginTop: 0 }}><Clock size={14} /> Für alle Flieger</div>
      <div className="rb-split" style={{ alignItems: "flex-end" }}>
        <Field><label>Umlaufzeit / Slot (min)</label>
          <input type="number" min="5" max="600" value={cycle} onChange={(e) => { setCycle(e.target.value); setDone(false); }} /></Field>
        <Field><label>Geplante Flugdauer (min)</label>
          <input type="number" min="1" value={flight} style={err ? { borderColor: RED } : undefined} onChange={(e) => { setFlight(e.target.value); setDone(false); }} /></Field>
        <div className="rb-field" style={{ flex: "0 0 auto" }}>
          <button className="rb-secondary" disabled={!!err || same} title={err || (same ? "Alle Flieger haben schon diese Werte" : "")} onClick={apply}><Check size={15} /> Auf alle anwenden</button>
        </div>
      </div>
      {err ? <p className="rb-hint" style={{ color: ink(RED), margin: "2px 0 0" }}>{err}</p>
        : done && same ? <p className="rb-hint" style={{ color: ink(STATUS.frei.color), margin: "2px 0 0" }}><Check size={12} /> Für alle Flieger übernommen.</p>
        : <p className="rb-hint" style={{ margin: "2px 0 0" }}>Die Flugdauer muss kleiner als die Umlaufzeit sein. Einzelne Flieger danach bei Bedarf im Flieger anpassen.</p>}
    </div>
  );
}

/* Checkliste für den Veranstaltungstag (nur Admin). Auto-Punkte prüft
   Airflow selbst, Hand-Punkte hakt der Admin ab – gültig für heute. */
/* Freie Groundcrew: wer verbunden ist und gerade keine Gruppe im Briefing hat.
   Dispatch/Admin kann einzelne anstupsen (Nachricht mit Quittung). */
function CrewModal({ fleet, crew, readOnly, onClose }) {
  const now = Date.now();
  const cs = crewStatus(fleet, crew);
  const ready = readyAircraft(fleet, now);
  const [acId, setAcId] = useState(ready[0] ? ready[0].id : "");
  const [sent, setSent] = useState({});   // userId -> "ok" | Fehlertext
  const [busyId, setBusyId] = useState(null);
  const target = ready.find((a) => a.id === acId) || null;
  const nudge = async (u) => {
    setBusyId(u.id);
    try {
      const r = await apiFetch("/api/messages", { method: "POST", body: { text: nudgeText(target), toIds: [u.id] } });
      const d = await r.json().catch(() => ({}));
      setSent((s) => ({ ...s, [u.id]: r.ok ? "ok" : (d.error || `Fehler ${r.status}`) }));
    } catch (_) { setSent((s) => ({ ...s, [u.id]: "Keine Verbindung zum Server." })); }
    setBusyId(null);
  };
  return (
    <Modal onClose={onClose} title={`Groundcrew · ${cs.filter((c) => !c.busy).length} frei`} accent={ROLE_META.groundcrew ? ROLE_META.groundcrew.color : undefined}>
      <Field>
        <label>Auftrag beim Anstupsen</label>
        <select value={acId} onChange={(e) => setAcId(e.target.value)}>
          {ready.map((a) => <option key={a.id} value={a.id}>Gäste für {a.reg} holen ({a.backlog.length} wartend)</option>)}
          <option value="">Nur „bitte beim Dispatch melden“</option>
        </select>
        <span className="rb-hint" style={{ margin: 0 }}>Text: „{nudgeText(target)}“</span>
      </Field>
      {cs.length === 0 && <div className="rb-empty2">Gerade ist niemand von der Groundcrew verbunden.</div>}
      <div className="rb-guest-list">
        {cs.map((c) => (
          <div key={c.id} className="rb-crew-row">
            <span className={"rb-crew-dot" + (c.busy ? " busy" : "")} />
            <span className="rb-guest-name">{c.username}
              <em className="rb-guest-grp"> · {c.busy ? `Briefing ${c.busy.reg}${c.busy.since ? ` seit ${fmtHM(c.busy.since)}` : ""}` : "frei"}</em>
            </span>
            {sent[c.id] === "ok"
              ? <span className="rb-hint" style={{ margin: 0, color: ink(STATUS.frei.color) }}><Check size={13} /> gesendet</span>
              : <button className="rb-mini go" disabled={busyId === c.id || readOnly} title={readOnly ? "In der Vorschau sind Aktionen gesperrt" : ""} onClick={() => nudge(c)}><Send size={13} /> Anstupsen</button>}
            {sent[c.id] && sent[c.id] !== "ok" && <span className="rb-hint" style={{ margin: 0, color: ink(RED), flexBasis: "100%" }}>{sent[c.id]}</span>}
          </div>
        ))}
      </div>
      <p className="rb-hint">Beschäftigt ist, wer „Gäste holen“ gedrückt hat, bis die Gruppe auf „Geboarded“ steht. Ob die Nachricht quittiert wurde, steht unter „Nachricht an Helfer“.</p>
    </Modal>
  );
}

/* Gästeliste mit Suche – z. B. wenn jemand seine Ticketnummer verloren hat. */
function GuestListModal({ fleet, onOpen, onClose }) {
  const [q, setQ] = useState("");
  const rows = guestListRows(fleet);
  const hits = filterGuestRows(rows, q);
  const shown = hits.slice(0, 200);
  return (
    <Modal onClose={onClose} title={`Gästeliste · ${rows.length} ${rows.length === 1 ? "Gast" : "Gäste"}`} wide>
      <div className="rb-field">
        <input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, Buchung oder Ticketnummer suchen …" aria-label="Gäste suchen" />
      </div>
      {rows.length === 0 && <div className="rb-empty2">Heute noch keine Gäste.</div>}
      {rows.length > 0 && hits.length === 0 && <div className="rb-empty2">Kein Treffer für „{q}“.</div>}
      {shown.length > 0 && (
        <div className="rb-guest-list">
          {shown.map((r, i) => (
            <button key={i} className="rb-guest-row" onClick={() => onOpen(r.acId)} title={`${r.reg} öffnen`}>
              <span className="rb-guest-name">{r.name || "–"}{r.child && <em> · Kind</em>}{r.group && r.group !== r.name && <em className="rb-guest-grp"> · {r.group}</em>}</span>
              <span className="rb-ticket-chip">{r.ticket ? `#${r.ticket}` : "ohne Ticket"}</span>
              <span className="rb-guest-where">{r.reg} · {GUEST_STATE_LABEL[r.state] || r.state}{r.state === "geflogen" && r.landTs ? ` ${fmtHM(r.landTs)}` : ""}</span>
            </button>
          ))}
        </div>
      )}
      {hits.length > shown.length && <p className="rb-hint">{hits.length - shown.length} weitere – Suche genauer eingrenzen.</p>}
    </Modal>
  );
}

/* Wo druckt dieses Gerät? Jede:r stellt das für sich ein (im Browser
   gemerkt); ohne eigene Wahl gilt der Standard aus den Einstellungen. */
function PrintSetupModal({ isStation, devicePrint, defaultMode, stationOnline, onChoose, onClose }) {
  const cur = isStation ? "isStation" : devicePrint || "";
  const defLabel = defaultMode === "station" ? "an die Druckstation" : "selbst auf diesem Gerät";
  const opts = [
    { key: "local", title: "Selbst drucken", hint: "Der Beladeplan öffnet sich auf diesem Gerät mit dem Druckdialog." },
    { key: "station", title: "An die Druckstation schicken", hint: stationOnline ? "Druckstation ist verbunden." : "Gerade ist keine Druckstation verbunden – Aufträge warten, bis sie online ist." },
    { key: "isStation", title: "Dieses Gerät ist die Druckstation", hint: "Beladepläne aller Helfer werden hier gedruckt. Tab offen und im Vordergrund lassen." },
    { key: "", title: `Standard übernehmen (${defLabel})`, hint: "So, wie es in den Einstellungen für alle vorgegeben ist." },
  ];
  return (
    <Modal onClose={onClose} title="Wo druckt dieses Gerät?">
      <div className="rb-print-opts">
        {opts.map((o) => (
          <button key={o.key || "default"} className={"rb-print-opt" + (cur === o.key ? " sel" : "")} onClick={() => onChoose(o.key)}>
            <span className="rb-check-ico">{cur === o.key ? <Check size={16} /> : <Circle size={14} />}</span>
            <span><b>{o.title}</b><br /><span className="rb-hint" style={{ margin: 0 }}>{o.hint}</span></span>
          </button>
        ))}
      </div>
      <p className="rb-hint">Gilt nur für dieses Gerät und bleibt im Browser gespeichert.</p>
    </Modal>
  );
}

function ChecklistModal({ ev, onClose }) {
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState("");
  const toggle = async (id, done) => {
    setBusy(id); setErr("");
    try {
      const r = await apiFetch("/api/checklist", { method: "POST", body: { id, done } });
      if (!r.ok) { const d = await r.json().catch(() => ({})); setErr(d.error || `Fehler ${r.status}`); }
    } catch (_) { setErr("Keine Verbindung zum Server."); }
    setBusy(null);
  };
  const tag = (k) => (k === "auto" ? "Auto" : k === "hand" ? "Hand" : "Auto + Hand");
  return (
    <Modal onClose={onClose} title={`Checkliste Veranstaltungstag · ${ev.done}/${ev.total}`} wide accent={ev.complete ? STATUS.frei.color : AMBER}>
      <p className="rb-hint" style={{ marginTop: 0 }}>
        <b>Auto</b> prüft Airflow selbst (live). <b>Hand</b> hakst du ab – die Häkchen gelten nur für heute.
      </p>
      {err && <div className="rb-rejected" role="alert"><AlertTriangle size={14} /> {err}</div>}
      {ev.sections.map((s) => (
        <div key={s.title} className="rb-cfg-block">
          <h4 style={{ margin: "0 0 8px" }}>{s.title}</h4>
          {s.items.map((it) => (
            <div key={it.id} className={"rb-check-row" + (it.done ? " done" : "")}>
              <span className="rb-check-ico">{it.done ? <Check size={16} /> : <Circle size={14} />}</span>
              <div className="rb-check-main">
                <div>{it.label} <em className="rb-check-tag">{tag(it.kind)}</em></div>
                {it.kind !== "hand" && !it.autoOk && <div className="rb-check-info bad"><AlertTriangle size={12} /> {it.info || "Noch nicht erfüllt."}</div>}
                {it.info && (it.kind === "hand" || it.autoOk) && <div className="rb-check-info">{it.info}</div>}
                {it.manual && <div className="rb-check-info">abgehakt von {it.manual.by} um {fmtHM(it.manual.ts)}</div>}
              </div>
              {it.kind !== "auto" && (
                <label className="rb-kid-check rb-check-box">
                  <input type="checkbox" checked={!!it.manual} disabled={busy === it.id} onChange={(e) => toggle(it.id, e.target.checked)} /> erledigt
                </label>
              )}
            </div>
          ))}
        </div>
      ))}
      <div className="rb-modal-foot"><button className="rb-go" onClick={onClose}>Fertig</button></div>
    </Modal>
  );
}

/* Kopf der Prüfansicht eines Pilot-Links: wer, wann, Notiz, Rechnung. */
function PilotReviewHead({ req, errors }) {
  const d = req.data || {};
  const c = wbCheck(d.wb || {}, 80);
  const u = (d.wb && d.wb.unit) || "m";
  const dec = u === "mm" ? 0 : u === "in" ? 1 : 3;
  const when = (ts) => ts ? new Date(ts).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  const cgTxt = (x) => x ? `${x.cg.toFixed(dec)} ${u}${x.ok === false ? " – außerhalb!" : ""}` : "–";
  return (
    <div className="rb-review-head">
      <div><b>{req.status === "submitted" ? `Vom Piloten abgesendet am ${when(req.submittedTs)}` : "Noch nicht abgesendet"}</b>
        {d.weighDate && <span> · Wägebericht vom {new Date(d.weighDate).toLocaleDateString("de-DE")}</span>}
        {req.note && <span> · Deine Notiz: „{req.note}“</span>}</div>
      {c && <div className="rb-hint" style={{ margin: 0 }}>Leer + Pilot + Kraftstoff {Math.round(c.emptyLoad.w)} kg, CG {cgTxt(c.emptyLoad)}{c.full ? ` · voll besetzt (je 80 kg) ${Math.round(c.full.w)} kg${c.full.overweight ? " (über MTOW)" : ""}, CG ${cgTxt(c.full)}` : ""}</div>}
      <div className="rb-hint" style={{ margin: 0 }}>Umlaufzeit, Flugdauer und Farbe legst du hier fest. Korrekturen werden mit der Freigabe übernommen.</div>
      {errors && errors.length > 0 && <div className="rb-empty2" style={{ color: ink(RED), textAlign: "left" }}>{errors.map((e) => <div key={e}>{e}</div>)}</div>}
    </div>
  );
}

function WBEditor({ ac, readOnly, onCancel, onSave, title, saveLabel, top, footLeft }) {
  const [d, setD] = useState(() => wbDraft(ac));
  const set = (k, v) => setD({ ...d, [k]: v });
  const setW = (k, v) => setD({ ...d, wb: { ...d.wb, [k]: v } });
  const setSeat = (i, k, v) => { const seats = d.wb.seats.map((s, j) => (j === i ? { ...s, [k]: v } : s)); setD({ ...d, wb: { ...d.wb, seats } }); };
  const addSeat = () => setD({ ...d, wb: { ...d.wb, seats: [...d.wb.seats, seat("Sitz", 1.0)] } });
  const delSeat = (i) => setD({ ...d, wb: { ...d.wb, seats: d.wb.seats.filter((_, j) => j !== i) } });

  // Payload nur aus id + den editierbaren Feldern (AIRCRAFT_EDITABLE_KEYS).
  // Betriebszustand (status, active, backlog, ... ) bleibt bewusst draußen –
  // der Editor arbeitet auf einem eingefrorenen Stand und würde ihn sonst
  // zurückschreiben. Der Reducer merged zusätzlich über dieselbe Liste.
  // Die Payload-Form liegt in boardLogic.js, damit sie testbar ist.
  const norm = () => pickEditableAircraft(d);

  const useful = Math.round(usefulForGuests(d.wb));
  const ok = wbComplete(norm().wb);
  const timesErr = timesError(Number(d.cycleMin ?? 40), Number(d.flightMin ?? flightMinOf(d)));
  const unit = d.wb.unit || "m";

  return (
    <Modal onClose={onCancel} title={title || `W&B · ${d.reg || "Flieger"}`} wide accent="#22D3EE">
      <div className="rb-form">
        {top}
        <div className="rb-split">
          <Field><label>Kennzeichen</label><input value={d.reg || ""} disabled={readOnly} onChange={(e) => set("reg", e.target.value)} /></Field>
          <Field><label>Typ</label><input value={d.type || ""} disabled={readOnly} onChange={(e) => set("type", e.target.value)} /></Field>
        </div>
        <div className="rb-split">
          <Field><label>Pilot (Name)</label><input value={d.pilotName || ""} disabled={readOnly} onChange={(e) => set("pilotName", e.target.value)} placeholder="z. B. Max Mustermann" /></Field>
          <Field><label>Pilot Rufnummer</label><input value={d.pilotPhone || ""} disabled={readOnly} onChange={(e) => set("pilotPhone", e.target.value)} placeholder="z. B. 0170 1234567" /></Field>
        </div>
        <Field>
          <label>Farbe (Abstellplatz / Briefing-Treffpunkt)</label>
          <div className="rb-color-pick">
            <button type="button" className={"rb-color-opt" + (!AIRCRAFT_COLORS[d.color] ? " on" : "")} disabled={readOnly} onClick={() => set("color", "")}>keine</button>
            {Object.entries(AIRCRAFT_COLORS).map(([k, c]) => (
              <button key={k} type="button" className={"rb-color-opt" + (d.color === k ? " on" : "")} disabled={readOnly} onClick={() => set("color", k)} title={c.label}>
                <ColorDot color={k} /> {c.label}
              </button>
            ))}
          </div>
        </Field>
        <div className="rb-split" style={{ maxWidth: 460 }}>
          <Field>
            <label>Umlaufzeit / Slot (min)</label>
            <input type="number" min="5" value={d.cycleMin ?? 40} disabled={readOnly} onChange={(e) => set("cycleMin", e.target.value)} />
          </Field>
          <Field>
            <label>Geplante Flugdauer (min)</label>
            <input type="number" min="1" value={d.flightMin ?? flightMinOf(d)} disabled={readOnly} style={timesErr ? { borderColor: RED } : undefined} onChange={(e) => set("flightMin", e.target.value)} />
          </Field>
        </div>
        {timesErr ? <p className="rb-hint" style={{ color: ink(RED), marginTop: -4 }}>{timesErr}</p>
          : <p className="rb-hint" style={{ marginTop: -4 }}>Flugdauer = Vorgabe bei der Buchung (dort änderbar). Muss kleiner als die Umlaufzeit sein.</p>}
        <div className="rb-section-h"><Scale size={14} /> Massen & Hebelarme <em>(Arm in {unit})</em></div>
        <div className="rb-grid3">
          <Num label="MTOW (kg)" v={d.wb.mtow} set={(v) => setW("mtow", v)} disabled={readOnly} />
          <div />
          <Unit v={unit} set={(v) => setW("unit", v)} disabled={readOnly} />
          <Num label="Leermasse (kg)" v={d.wb.emptyW} set={(v) => setW("emptyW", v)} disabled={readOnly} />
          <Num label="Leer-Arm" v={d.wb.emptyArm} set={(v) => setW("emptyArm", v)} step="0.01" disabled={readOnly} />
          <div />
          <Num label="Pilot (kg)" v={d.wb.pilotW} set={(v) => setW("pilotW", v)} disabled={readOnly} />
          <Num label="Pilot-Arm" v={d.wb.pilotArm} set={(v) => setW("pilotArm", v)} step="0.01" disabled={readOnly} />
          <div />
          <Num label="Sprit (kg)" v={d.wb.fuelW} set={(v) => setW("fuelW", v)} disabled={readOnly} />
          <Num label="Sprit-Arm" v={d.wb.fuelArm} set={(v) => setW("fuelArm", v)} step="0.01" disabled={readOnly} />
          <div />
        </div>
        <p className="rb-hint" style={{ margin: "2px 0 0" }}>Freie Zuladung für Gäste: <b style={{ color: ink(useful > 0 ? STATUS.frei.color : RED) }}>~{useful} kg</b></p>
        <div className="rb-section-h"><Users size={14} /> Gastsitze</div>
        <div className="rb-seats-edit">
          {d.wb.seats.map((s, i) => (
            <div key={s.id || i} className="rb-seat-edit">
              <input className="rb-seat-name" aria-label={`Name Sitz ${i + 1}`} value={s.name || ""} disabled={readOnly} onChange={(e) => setSeat(i, "name", e.target.value)} placeholder="Sitzname" />
              <input className="rb-seat-arm" aria-label={`Hebelarm Sitz ${i + 1}`} type="number" step="0.01" value={s.arm ?? ""} disabled={readOnly} onChange={(e) => setSeat(i, "arm", e.target.value)} placeholder={`Arm (${unit})`} />
              <button className="rb-mini danger" title="Sitz löschen" aria-label={`Sitz ${i + 1} löschen`} disabled={readOnly || d.wb.seats.length <= 1} onClick={() => delSeat(i)}><Trash2 size={14} /></button>
            </div>
          ))}
          <button className="rb-mini" disabled={readOnly} onClick={addSeat}><Plus size={14} /> Sitz</button>
        </div>
        <div className="rb-section-h"><Gauge size={14} /> Schwerpunkt-Grenzen</div>
        <div className="rb-split">
          <Num label={`CG vorne (${unit})`} v={d.wb.cgFwd} set={(v) => setW("cgFwd", v)} step="0.01" disabled={readOnly} />
          <Num label={`CG hinten (${unit})`} v={d.wb.cgAft} set={(v) => setW("cgAft", v)} step="0.01" disabled={readOnly} />
        </div>
        {!ok && <p className="rb-hint" style={{ color: ink(AMBER) }}><AlertTriangle size={12} style={{ verticalAlign: -2 }} /> Werte unvollständig.</p>}
      </div>
      <div className="rb-modal-foot">
        {readOnly && !top && <span className="rb-hint" style={{ marginRight: "auto", alignSelf: "center" }}>Nur Admins können W&B-Werte ändern.</span>}
        {footLeft && <span style={{ marginRight: "auto" }}>{footLeft}</span>}
        <button className="rb-ghost" onClick={onCancel}>Abbrechen</button>
        {!readOnly && <button className="rb-go" disabled={!!timesErr} title={timesErr || ""} onClick={() => onSave(norm())}><Check size={16} /> {saveLabel || "Speichern"}</button>}
      </div>
    </Modal>
  );
}

function Num({ label, v, set, step, disabled }) {
  return (<Field><label>{label}</label><input type="number" step={step || "1"} value={v ?? ""} disabled={disabled} onChange={(e) => set(e.target.value)} /></Field>);
}
function Unit({ v, set, disabled }) {
  return (<Field><label>Einheit Arm</label>
    <div className="rb-seg small">{["m", "mm", "in"].map((u) => <button key={u} className={u === v ? "on" : ""} disabled={disabled} onClick={() => set(u)}>{u}</button>)}</div></Field>);
}

/* ================================================================== */
/*  Modal Shell                                                       */
/* ================================================================== */
/* ================================================================== */
/*  Error Boundary                                                    */
/* ================================================================== */
/* Ohne diese Grenze reißt ein Fehler beim Rendern die ganze Oberfläche mit:
   React hängt den Baum aus, übrig bleibt der dunkle Hintergrund aus der
   index.html - ohne Meldung, ohne Hinweis, ununterscheidbar von "Server weg".
   Am Stand ist das der Unterschied zwischen "das Board hat ein Problem" und
   "das Board ist weg". */
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error("Fehler in der Oberfläche:", error, info); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <SkinPage className="rb-login-bg">
        <div className="rb-login-card" style={{ textAlign: "center" }}>
          <AlertTriangle size={34} style={{ color: ink(RED) }} />
          <h2 style={{ fontFamily: "var(--font-head)", fontSize: 20, margin: "12px 0 6px", textTransform: "uppercase", letterSpacing: ".04em" }}>
            Die Oberfläche konnte nicht dargestellt werden
          </h2>
          <p style={{ color: "var(--txt2)", fontSize: 13, margin: "0 0 6px" }}>
            Der Board-Stand auf dem Server ist davon nicht betroffen – es ist ein Anzeigefehler.
            Neu laden hilft meistens.
          </p>
          <p style={{ color: "var(--txt3)", fontSize: 12, margin: "0 0 16px" }}>
            Hilft es nicht: diese Meldung notieren und die Seite mit Strg+F5 laden.
          </p>
          <button className="rb-go" style={{ width: "100%", justifyContent: "center" }} onClick={() => location.reload()}>
            <RotateCcw size={16} /> Neu laden
          </button>
          <pre style={{ marginTop: 14, textAlign: "left", fontSize: 11, color: "var(--txt3)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {String((this.state.error && this.state.error.message) || this.state.error)}
          </pre>
        </div>
      </SkinPage>
    );
  }
}

export default function RundflugBoard() {
  return <ErrorBoundary><Board /></ErrorBoundary>;
}

/* Beschriftetes Feld: verknüpft das <label> mit dem ersten Eingabefeld, damit ein
   Tipp auf die Beschriftung fokussiert und Screenreader das Feld benennen. Ohne
   direktes Eingabefeld (z. B. Knopfreihe) wird daraus eine benannte Gruppe. */
function Field({ style, children }) {
  const id = useId();
  const all = React.Children.toArray(children);
  const label = all.find((c) => c.type === "label");
  const control = all.find((c) => ["input", "select", "textarea"].includes(c.type));
  const body = all.map((c) => {
    if (c === label) return React.cloneElement(c, control ? { htmlFor: id } : { id });
    return c === control ? React.cloneElement(c, { id }) : c;
  });
  const group = control ? {} : { role: "group", "aria-labelledby": id };
  return <div className="rb-field" style={style} {...group}>{body}</div>;
}

/* Persönliches (Passwort, 2FA, Design, Abmelden) unter dem eigenen Namen: hält
   die Kopfzeile kurz und „Abmelden“ weg von den Knöpfen für den Betrieb. */
function AccountMenu({ username, roleMeta, preview, skin, actions, viewAs, onPassword, on2fa, onSkin, onLogout }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null), btn = useRef(null);
  useEffect(() => {
    if (!open) return;
    const down = (e) => { if (!wrap.current.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === "Escape") { setOpen(false); btn.current.focus(); } };
    document.addEventListener("pointerdown", down); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  const run = (fn) => () => { setOpen(false); btn.current.focus(); fn(); };
  return (
    <div className="rb-account" ref={wrap}>
      <button ref={btn} type="button" className="rb-role-chip" aria-expanded={open} aria-label={`Konto ${username} – Passwort, Design, Abmelden`} title="Konto"
        style={{ color: ink(roleMeta.color), borderColor: roleMeta.color + "55" }} onClick={() => setOpen(!open)}>
        <roleMeta.Icon size={15} /><span className="rb-account-name">{username}</span>{preview && <em className="rb-role-chip-as"> · als {roleMeta.label}</em>}<ChevronDown size={14} />
      </button>
      {open && (
        <div className="rb-account-pop">
          <div className="rb-menu-more">
            <b>{username}</b>
            {viewAs}
            {actions.map((a) => <button key={a.label} type="button" onClick={run(a.run)}><a.Icon size={17} /> {a.label}</button>)}
          </div>
          <button type="button" onClick={run(onPassword)}><Key size={17} /> Passwort ändern</button>
          <button type="button" onClick={run(on2fa)}><ShieldCheck size={17} /> Zwei-Faktor-Anmeldung</button>
          <label className="rb-skins">
            <span>Design</span>
            <select value={skin} onChange={(e) => onSkin(e.target.value)}>
              <option value="auto">Automatisch (wie das Gerät)</option>
              {SKINS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </label>
          <button type="button" className="sep" onClick={run(onLogout)}><LogOut size={17} /> Abmelden</button>
        </div>
      )}
    </div>
  );
}

/* Offene Dialoge, oberster zuletzt: Escape und Tab gelten nur für den obersten. */
const modalStack = [];
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/* dirty: versehentliches Schließen (Escape, X, Tipp daneben) fragt erst nach. */
function Modal({ title, children, onClose, wide, accent, dirty }) {
  const titleId = useId();
  const box = useRef(null);
  const downOutside = useRef(false);
  // Vor dem Einhängen merken – autoFocus im Dialog verschiebt den Fokus sofort.
  const [opener] = useState(() => document.activeElement);
  const close = () => { if (!dirty || confirm("Eingaben verwerfen?")) onClose(); };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const me = {};
    modalStack.push(me);
    if (!box.current.contains(document.activeElement)) box.current.focus();
    const onKey = (e) => {
      if (modalStack[modalStack.length - 1] !== me) return;
      if (e.key === "Escape") { closeRef.current(); return; }
      if (e.key !== "Tab" || !box.current) return;
      const els = [...box.current.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length);
      if (!els.length) return;
      const first = els[0], last = els[els.length - 1], cur = document.activeElement;
      // Die Push-Nachricht liegt über allen Dialogen und behält ihren Fokus.
      if (cur && cur.closest && cur.closest(".rb-push-overlay")) return;
      const inside = box.current.contains(cur) && cur !== box.current;
      if (e.shiftKey && (!inside || cur === first)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (!box.current.contains(cur) || cur === last)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      modalStack.splice(modalStack.indexOf(me), 1);
      if (opener && opener.isConnected && opener.focus) opener.focus();
    };
  }, []); // eslint-disable-line
  return (
    // Nur schließen, wenn der Klick auch außerhalb begann – sonst schließt das
    // Markieren von Text, das neben dem Dialog endet.
    <div className="rb-backdrop" onMouseDown={(e) => { downOutside.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && downOutside.current) close(); }}>
      <div ref={box} className={"rb-modal" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="rb-modal-head" style={accent ? { borderColor: accent + "55" } : undefined}><h3 id={titleId}>{title}</h3><button className="rb-icon-btn" aria-label="Schließen" onClick={close}><X size={20} /></button></div>
        <div className="rb-modal-scroll">{children}</div>
      </div>
    </div>
  );
}

/* ================================================================== */
const CSS = `
.rb-2fa-secret{font-family:var(--font-mono);font-size:16px;letter-spacing:.08em;text-align:center;padding:12px;border:1px dashed var(--line);border-radius:9px;background:var(--bg);color:var(--txt);word-break:break-all;user-select:all;}
.rb-pwrules{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:2px;}
.rb-pwrule{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:var(--txt3);}
.rb-pwrule.ok{color:var(--ink-green);}
.rb-disclaimer-btn{position:fixed;right:14px;bottom:48px;z-index:1;min-height:24px;display:inline-flex;align-items:center;gap:4px;background:transparent;border:1px solid var(--line);border-radius:6px;padding:2px 7px;font-family:var(--font-mono);font-size:11px;color:var(--txt3);cursor:pointer;}
.rb-disclaimer-btn:hover,.rb-disclaimer-btn:focus-visible{color:var(--txt2);}
.rb-disclaimer-link{margin-top:6px;display:inline-flex;align-items:center;gap:4px;background:none;border:none;padding:0;font-family:var(--font-mono);font-size:11px;color:var(--txt3);cursor:pointer;text-decoration:underline;text-underline-offset:2px;}
.rb-disclaimer p{font-size:13.5px;line-height:1.55;color:var(--txt2);margin:0 0 10px;}
.rb-disclaimer h4{font-size:13px;margin:14px 0 4px;color:var(--txt);}
.rb-disclaimer b{color:var(--txt);}
.rb-rights-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:11px;}
.rb-rights{width:100%;border-collapse:collapse;font-size:13px;}
.rb-rights th{position:sticky;top:0;background:var(--panel);font-size:11.5px;text-transform:uppercase;letter-spacing:.03em;padding:9px 8px;text-align:center;border-bottom:1px solid var(--line);white-space:nowrap;}
.rb-rights th:first-child{text-align:left;}
.rb-rights td{padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:middle;}
.rb-rights tr:last-child td{border-bottom:none;}
.rb-rights-label{display:block;font-weight:700;color:var(--txt);}
.rb-rights-hint{display:block;font-size:11.5px;color:var(--txt3);margin-top:2px;}
.rb-rights-changed{color:var(--ink-amber);font-style:normal;font-weight:600;font-size:11px;}
.rb-rights-cell{text-align:center;}
.rb-rights-cell input{width:18px;height:18px;cursor:pointer;}
.rb-color-dot{display:inline-block;flex:none;border-radius:50%;margin-right:7px;vertical-align:middle;position:relative;top:-2px;box-shadow:0 0 0 2px rgba(0,0,0,.35),0 0 0 3px rgba(255,255,255,.25);}
.rb-color-pick{display:flex;flex-wrap:wrap;gap:6px;}
.rb-color-opt{display:inline-flex;align-items:center;background:var(--raised);border:1px solid var(--line);color:var(--txt);border-radius:8px;padding:6px 10px;font-size:12.5px;cursor:pointer;}
.rb-color-opt .rb-color-dot{margin-right:6px;top:0;}
.rb-color-opt.on{border-color:#22D3EE;box-shadow:0 0 0 1px #22D3EE inset;font-weight:700;}
.rb-color-opt:disabled{opacity:.6;cursor:default;}
.rb-sms-box{margin-top:8px;border:1px solid var(--line);border-radius:9px;padding:8px 10px;background:var(--raised);}
.rb-sms-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;color:var(--txt);font-family:var(--font-mono);}
.rb-sms-ok{font-size:11px;font-weight:700;}
.rb-sms-log{display:flex;flex-direction:column;gap:6px;margin-top:8px;}
.rb-sms-entry{border-top:1px dashed var(--line);padding-top:6px;}
.rb-sms-entry-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11.5px;color:var(--txt2);}
.rb-sms-tag{font-size:11px;font-weight:800;border-radius:5px;padding:1px 7px;border:1px solid;text-transform:uppercase;letter-spacing:.03em;}
.rb-sms-tag.test{color:var(--ink-amber);border-color:rgba(245,181,68,.5);background:rgba(245,181,68,.1);}
.rb-sms-tag.sent{color:var(--ink-green);border-color:rgba(45,212,106,.5);background:rgba(45,212,106,.1);}
.rb-sms-tag.pending{color:var(--ink-cyan);border-color:rgba(34,211,238,.5);}
.rb-sms-tag.error{color:var(--ink-red);border-color:rgba(240,80,110,.5);background:rgba(240,80,110,.1);}
.rb-sms-text{font-size:12.5px;color:var(--txt);margin-top:3px;white-space:pre-wrap;word-break:break-word;}
.rb-sms-err{font-size:11.5px;color:var(--ink-red);margin-top:2px;}
.rb-sms-chip{display:inline-flex;align-items:center;gap:3px;margin-left:8px;font-size:11px;font-weight:700;color:var(--txt2);}
.rb-sms-chip.test{color:var(--ink-amber);} .rb-sms-chip.sent{color:var(--ink-green);} .rb-sms-chip.error{color:var(--ink-red);}
.rb-sms-preview{background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:9px 11px;font-size:13px;white-space:pre-wrap;word-break:break-word;color:var(--txt);}
.rb-sms-count{font-family:var(--font-mono);font-size:11.5px;margin-top:4px;}
.rb-sms-ph{display:flex;gap:6px;flex-wrap:wrap;}
.rb-sms-ph .rb-mini{padding:4px 8px;font-family:var(--font-mono);font-size:11.5px;}
.rb-sms-flags{display:flex;gap:18px;flex-wrap:wrap;}
.rb-sms-editor{display:flex;flex-direction:column;gap:10px;border:1px solid var(--line);border-radius:11px;padding:12px;margin-top:8px;background:var(--raised);}
.rb-sms-editor-foot{display:flex;justify-content:flex-end;gap:8px;}
/* --- Counter / View-Toggle / Buchungs-Ansicht / Copyright --- */
.rb-counter{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--txt2);background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:6px 11px;font-family:var(--font-mono);white-space:nowrap;}
.rb-counter b{color:var(--txt);font-weight:800;}
.rb-counter-sep{opacity:.4;}
.rb-rejected{display:flex;align-items:center;gap:8px;margin:10px 20px 0;padding:9px 12px;font-size:13px;font-weight:600;color:var(--ink-red);background:rgba(240,80,110,.1);border:1px solid rgba(240,80,110,.35);border-radius:10px;}
.rb-rejected-x{margin-left:auto;background:transparent;border:none;color:var(--ink-red);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;min-width:32px;min-height:32px;margin-top:-6px;margin-bottom:-6px;}
.rb-print-note{display:flex;align-items:center;gap:8px;margin:10px 20px 0;padding:9px 12px;font-size:13px;font-weight:600;color:var(--ink-green);background:rgba(45,212,106,.1);border:1px solid rgba(45,212,106,.35);border-radius:10px;}
.rb-print-note .rb-rejected-x{color:var(--ink-green);}
.rb-icon-btn.rb-station-on{color:var(--ink-cyan);border-color:#22D3EE;background:rgba(34,211,238,.12);}
.rb-station{margin:10px 20px 0;padding:10px 14px;border-radius:11px;border:1px solid rgba(34,211,238,.45);background:rgba(34,211,238,.08);font-size:13px;}
.rb-station-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:700;}
.rb-station-head .rb-mini{margin-left:auto;}
.rb-station-list{display:flex;flex-direction:column;gap:4px;margin-top:8px;}
.rb-station-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--txt2);}
.rb-station-row b{color:var(--txt);}
.rb-station-row .rb-mini{margin-left:auto;}
.rb-slotfree{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;color:var(--txt2);background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:6px 11px;font-family:var(--font-mono);}
.rb-slotfree-h{text-transform:uppercase;letter-spacing:.04em;font-size:11px;}
.rb-slotfree-e{white-space:nowrap;}
.rb-slotfree b{color:var(--txt);font-weight:800;}
.rb-slotfree em{color:var(--txt);font-style:normal;font-weight:700;}
.rb-viewtoggle{display:inline-flex;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:3px;gap:2px;}
.rb-viewtoggle button{display:inline-flex;align-items:center;gap:6px;border:none;background:transparent;color:var(--txt2);font-size:12.5px;font-weight:700;padding:7px 12px;border-radius:7px;cursor:pointer;}
.rb-viewtoggle button.on{background:var(--accent,#22D3EE);color:#04212a;}
.rb-copyright{position:fixed;right:18px;bottom:12px;font-size:12px;letter-spacing:.04em;color:var(--txt2);opacity:.16;pointer-events:none;user-select:none;z-index:0;font-family:var(--font-head);text-transform:uppercase;}
.rb-version{margin:0;font-family:var(--font-mono);font-size:11px;letter-spacing:.03em;color:var(--txt3);}
.rb-login-brand .rb-version{margin-top:8px;}
/* Im Board liegt die Versionszeile über dem Raster: wie .rb-copyright rein
   dekorativ, damit Taps und Wischgesten die Dispatch-Buttons darunter erreichen
   und ein Long-Press auf dem Tablet keine Textauswahl öffnet. Auf der
   Anmeldeseite steht .rb-version im Fluss und bleibt bewusst markierbar. */
.rb-version-fixed{position:fixed;right:18px;bottom:30px;pointer-events:none;user-select:none;z-index:0;}
.rb-bookings{position:relative;flex:1;overflow:auto;padding:18px 20px;}
.rb-bookings-inner{position:relative;z-index:1;max-width:1100px;margin:0 auto;}
.rb-bookings-title{font-family:var(--font-head);text-transform:uppercase;letter-spacing:.05em;font-size:20px;margin:4px 0 14px;}
.rb-bookings-title em{color:var(--txt2);font-style:normal;font-weight:400;}
.rb-bookings-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;}
.rb-lanes{display:flex;flex-direction:column;gap:12px;}
.rb-lane{display:flex;gap:10px;align-items:stretch;background:color-mix(in srgb, var(--panel) 70%, transparent);border:1px solid var(--line);border-radius:14px;padding:10px;}
.rb-lane-head{flex:0 0 150px;display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;background:var(--panel);border:1px solid var(--line);border-radius:11px;padding:10px 12px;cursor:pointer;color:var(--txt);}
.rb-lane-head .rb-reg{font-size:16px;}
.rb-lane-type{font-size:11.5px;color:var(--txt2);}
.rb-lane-status{font-family:var(--font-mono);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;}
.rb-lane-count{font-size:11.5px;color:var(--txt2);margin-top:auto;}
.rb-lane-track{flex:1;display:flex;gap:10px;overflow-x:auto;padding-bottom:4px;scroll-snap-type:x proximity;}
.rb-lane-card{flex:0 0 210px;scroll-snap-align:start;padding:10px 12px;gap:6px;}
.rb-lane-pos{font-family:var(--font-mono);font-size:11px;font-weight:700;color:var(--txt2);border:1px solid var(--line);border-radius:6px;padding:1px 6px;}
.rb-lane-when{font-family:var(--font-mono);font-size:12.5px;font-weight:700;}
.rb-lane-empty{align-self:center;font-size:12.5px;color:var(--txt3);padding:0 6px;}
.rb-tl-inner{max-width:none;}
.rb-tl-scroll{overflow-x:auto;padding-bottom:6px;}
.rb-tl{position:relative;display:flex;flex-direction:column;gap:10px;}
.rb-tl-axis{position:relative;height:18px;border-bottom:1px solid var(--line);}
.rb-tl-tick{position:absolute;top:0;transform:translateX(-50%);font-family:var(--font-mono);font-size:11px;color:var(--txt2);white-space:nowrap;}
.rb-tl-nowlbl{position:absolute;top:0;transform:translateX(-50%);font-family:var(--font-mono);font-size:11px;font-weight:700;color:var(--ink-red);background:var(--bg,#0E1822);padding:0 3px;border-radius:4px;}
.rb-tl-lane{display:flex;align-items:stretch;}
.rb-tl-head{position:sticky;left:0;z-index:3;flex:none;}
.rb-tl-track{position:relative;flex:none;height:100px;margin-left:8px;background:color-mix(in srgb, var(--panel) 55%, transparent);border:1px solid var(--line);border-radius:12px;}
.rb-tl-grid{position:absolute;top:0;bottom:0;width:1px;background:var(--line);opacity:.6;}
.rb-tl-now{position:absolute;top:-4px;bottom:-4px;width:2px;background:#F0506E;z-index:2;border-radius:1px;}
.rb-tl-card{position:absolute;top:6px;height:88px;padding:6px 8px;gap:4px;overflow:hidden;z-index:1;}
.rb-tl-card > *{flex:none;}
.rb-booking-card.rb-tl-card{padding:6px 8px;gap:4px;}
.rb-booking-card.rb-tl-card.tiny{padding:6px 4px;}
.rb-tl-card .rb-grp-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px;}
.rb-tl-card .rb-lane-when{font-size:11.5px;}
.rb-tl-card.tiny{padding:6px 4px;}
.rb-tl-card .rb-booking-meta{flex-wrap:nowrap;align-items:center;gap:8px;}
.rb-tl-card .rb-order-row{margin-left:auto;flex:none;gap:2px;}
.rb-tl-card .rb-order-btn{width:24px;height:24px;min-height:0;padding:0;}
.rb-tl-block{position:absolute;top:6px;height:88px;display:flex;flex-direction:column;justify-content:center;gap:3px;padding:6px 8px;border-radius:13px;font-size:11.5px;font-weight:700;color:var(--ink-red);border:1px solid rgba(240,80,110,.6);background:repeating-linear-gradient(135deg,rgba(240,80,110,.26) 0 8px,rgba(240,80,110,.10) 8px 16px),var(--panel);overflow:hidden;white-space:nowrap;z-index:2;}
.rb-tl-block .rb-tl-block-t{font-family:var(--font-mono);font-size:11.5px;}
.rb-tl-block .rb-tl-block-r{font-weight:600;color:var(--txt);overflow:hidden;text-overflow:ellipsis;}
.rb-tl-block.planned{border-style:dashed;}
.rb-tl-block span{overflow:hidden;text-overflow:ellipsis;}
.rb-tl-paused{position:absolute;inset:6px;display:flex;align-items:center;justify-content:center;border-radius:9px;font-size:12.5px;font-weight:700;color:var(--txt2);background:repeating-linear-gradient(135deg,rgba(255,255,255,.04) 0 8px,transparent 8px 16px);}
.rb-tl-empty{position:absolute;left:12px;top:50%;transform:translateY(-50%);}
.rb-tl-legend{margin-top:10px;}
@media (max-width:640px){.rb-tl-head .rb-lane-type,.rb-tl-head .rb-lane-count{display:none;}.rb-tl-lane .rb-tl-head{padding:8px;flex-direction:column;align-items:flex-start;}}
@media (max-width:640px){.rb-lane{flex-direction:column;}.rb-lane-head{flex:none;flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px;width:100%;}.rb-lane-count{margin:0 0 0 auto;}}
.rb-booking-card{text-align:left;background:var(--panel);color:var(--txt);border:1px solid var(--line);border-radius:13px;padding:13px 14px;cursor:pointer;display:flex;flex-direction:column;gap:8px;}
.rb-order{display:flex;flex-direction:column;align-items:center;gap:2px;margin-right:8px;color:var(--txt3);}
.rb-order-row{flex-direction:row;justify-content:flex-start;gap:6px;margin:2px 0 0;border-top:1px solid var(--line);padding-top:6px;}
.rb-order-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:24px;background:var(--raised);border:1px solid var(--line);border-radius:7px;color:var(--txt);cursor:pointer;}
.rb-order-btn:disabled{opacity:.35;cursor:default;}
.rb-grip{cursor:grab;}
.rb-drop{outline:2px dashed var(--accent, #22D3EE);outline-offset:2px;}
.rb-booking-card:hover{filter:brightness(1.08);}
.rb-booking-head{display:flex;align-items:center;gap:7px;flex-wrap:wrap;}
.rb-booking-status{margin-left:auto;color:#04212a;font-size:11px;font-weight:800;border-radius:6px;padding:2px 8px;text-transform:uppercase;letter-spacing:.03em;}
.rb-booking-meta{display:flex;gap:12px;flex-wrap:wrap;font-size:12.5px;color:var(--txt2);}
.rb-booking-meta span{display:inline-flex;align-items:center;gap:4px;}
.rb-booking-ac{font-family:var(--font-mono);font-size:12px;color:var(--txt2);display:inline-flex;align-items:center;gap:5px;border-top:1px solid var(--line);padding-top:7px;}
.rb-grp-comment{display:flex;align-items:flex-start;gap:6px;font-size:12.5px;color:var(--txt);background:rgba(245,181,68,.08);border:1px solid rgba(245,181,68,.3);border-radius:8px;padding:7px 10px;margin-top:8px;}
.rb-grp-pilot{font-size:12.5px;color:var(--txt2);margin-top:6px;}
.rb-grp-overdue{display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;color:var(--ink-red);background:rgba(240,80,110,.1);border:1px solid rgba(240,80,110,.35);border-radius:8px;padding:7px 10px;margin-top:8px;}
.rb-overdue-badge{display:inline-flex;align-items:center;gap:3px;margin-left:8px;font-size:11px;font-weight:800;color:var(--ink-red);}
.rb-overdue-pill{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:800;color:var(--ink-red);background:rgba(240,80,110,.12);border:1px solid rgba(240,80,110,.4);border-radius:9px;padding:6px 11px;}
.rb-cfg-block{background:var(--panel);border:1px solid var(--line);border-radius:13px;padding:14px 15px;margin-bottom:14px;}
.rb-io-row{display:flex;gap:8px;flex-wrap:wrap;}
.rb-reset-list{margin:6px 0 0;padding-left:18px;font-size:13px;color:var(--txt);line-height:1.6;}
.rb-reset-list b{font-weight:800;}

.rb-ac-opt.join{border-color:#F5B54466;background:rgba(245,181,68,.06);}
.rb-ac-opt.join.sel{border-color:#F5B544;}
/* Hier stand ein @import auf Google Fonts. Es hat nie gewirkt: @import muss
   allen Regeln vorangehen, sonst verwirft der Parser es - Oswald, Inter und
   JetBrains Mono waren also nie geladen, und alles ohne Fallback fiel auf die
   Serifen-Standardschrift des Browsers zurück (Kennzeichen und Uhr in Times).
   Statt die Schriften nachzuladen - was die IP jedes Nutzers an Google
   schickte und das Board am Flugplatz von einer externen Verbindung abhängig
   machte - stehen jetzt System-Schriften in den drei Rollen. Wer die
   Originalschriften will, legt sie lokal ab und setzt sie hier vorn ein. */
.rb-root.rb-light{--bg:#F2F5F8;--panel:#FFFFFF;--raised:#EBF0F5;--line:#D6DEE6;--txt:#16242F;--txt2:#495A69;--txt3:#52636F;
  --ink-green:#0F6B32;--ink-cyan:#0A6375;--ink-blue:#1D4ED8;--ink-violet:#5B3FD6;--ink-amber:#7A4E00;--ink-red:#B81C3C;--ink-slate:#4B5B6E;--focus:#0A6375;background:radial-gradient(1200px 600px at 80% -10%,rgba(34,211,238,.05),transparent 60%),var(--bg);}
.rb-root.rb-light .rb-login-card,.rb-root.rb-light .rb-modal{box-shadow:0 18px 50px rgba(20,40,60,.18);}
.rb-root{--bg:#0C1116;--panel:#141C24;--raised:#1B2630;--line:#293643;--txt:#E9F0F5;--txt2:#9DAFBE;--txt3:#8296A6;
  --ink-green:#2DD46A;--ink-cyan:#22D3EE;--ink-blue:#60A5FA;--ink-violet:#A598FF;--ink-amber:#F5B544;--ink-red:#FF7089;--ink-slate:#94A3B8;--focus:#22D3EE;
  /* Drei Schriftrollen statt vierzig einzelner Deklarationen. Die
     Originalnamen stehen vorn: liegen sie eines Tages lokal vor, greifen sie
     ohne weitere Änderung. --font-mono zählt fachlich - Kennzeichen, Uhr und
     Gewichte sollen untereinander stehen. */
  --font-ui:'Inter',system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;
  --font-head:'Oswald','Arial Narrow',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;
  --font-mono:'JetBrains Mono',ui-monospace,'Cascadia Mono','Segoe UI Mono',Consolas,'Liberation Mono',Menlo,monospace;
  font-family:var(--font-ui);background:radial-gradient(1200px 600px at 80% -10%,rgba(34,211,238,.06),transparent 60%),var(--bg);
  color:var(--txt);min-height:100vh;width:100%;-webkit-font-smoothing:antialiased;box-sizing:border-box;
  position:relative;isolation:isolate;}
.rb-root *{box-sizing:border-box;}
/* Native Teile (Uhr-Symbol im Zeitfeld, Auswahllisten) passend zum Design. */
.rb-root{color-scheme:dark;}
.rb-root.rb-light{color-scheme:light;}
.rb-root ::placeholder{color:var(--txt3);opacity:1;}
.rb-root a{color:var(--ink-cyan);}
.rb-root a.rb-disclaimer-link{color:var(--txt3);}
.rb-root button,.rb-root a,.rb-root label,.rb-root select{touch-action:manipulation;}
/* Tastaturfokus überall sichtbar; innen liegend, wo die Kachel Überstehendes abschneidet. */
.rb-root :focus-visible{outline:3px solid var(--focus);outline-offset:2px;}
.rb-root .rb-strip-body:focus-visible{outline-offset:-4px;border-radius:12px;}
.rb-root .rb-action:focus-visible{outline-color:#0A1015;outline-offset:-5px;}
.rb-root .rb-modal:focus{outline:none;}
/* Vereinslogo als großes, blasses Wasserzeichen: z-index -1 im eigenen
   Stapelkontext von .rb-root - über dem Hintergrund, unter allen Inhalten. */
.rb-watermark{position:fixed;inset:0;z-index:-1;pointer-events:none;background-repeat:no-repeat;background-position:center 55%;background-size:min(78vmin,820px);opacity:.07;}
.rb-root.rb-light .rb-watermark{opacity:.08;}
.rb-loading{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;height:100vh;color:var(--txt2);}
.rb-login-bg{display:flex;align-items:center;justify-content:center;padding:20px;}
.rb-login-card{width:100%;max-width:380px;background:var(--panel);border:1px solid var(--line);border-radius:20px;padding:36px 32px;box-shadow:0 24px 70px rgba(0,0,0,.5);}
.rb-login-brand{display:flex;flex-direction:column;align-items:center;margin-bottom:28px;text-align:center;}
.rb-login-form{display:flex;flex-direction:column;gap:14px;}
.rb-login-error{display:flex;align-items:center;gap:7px;font-size:12.5px;color:var(--ink-red);background:rgba(240,80,110,.1);border:1px solid rgba(240,80,110,.3);border-radius:8px;padding:9px 11px;}
.rb-header{display:flex;align-items:center;gap:20px;flex-wrap:wrap;padding:16px 22px;border-bottom:1px solid var(--line);
  background:color-mix(in srgb,var(--panel) 88%,transparent);position:sticky;top:0;z-index:20;backdrop-filter:blur(8px);}
.rb-brand{display:flex;align-items:center;gap:12px;}
.rb-brand-mark{width:42px;height:42px;border-radius:11px;display:grid;place-items:center;background:linear-gradient(145deg,#22D3EE,#3B82F6);color:#06202b;box-shadow:0 4px 14px rgba(34,211,238,.3);}
.rb-brand h1{font-family:var(--font-head);font-weight:700;font-size:21px;letter-spacing:.04em;margin:0;text-transform:uppercase;}
.rb-brand p{margin:1px 0 0;font-size:12px;color:var(--txt2);letter-spacing:.06em;}
.rb-stats{display:flex;gap:8px;flex-wrap:wrap;margin-left:6px;}
.rb-stat{display:flex;align-items:center;gap:8px;background:var(--raised);border:1px solid var(--line);border-radius:10px;padding:7px 12px;}
.rb-stat-dot{width:9px;height:9px;border-radius:50%;box-shadow:0 0 8px currentColor;}
.rb-stat-val{font-family:var(--font-mono);font-weight:700;font-size:17px;line-height:1;}
.rb-stat-lbl{font-size:11px;color:var(--txt2);letter-spacing:.03em;}
.rb-stat-lbl em{color:var(--txt3);font-style:normal;}
.rb-actions{display:flex;gap:10px;margin-left:auto;align-items:center;flex-wrap:wrap;justify-content:flex-end;min-width:0;}
.rb-clock{font-family:var(--font-mono);font-weight:700;font-size:22px;color:var(--txt);background:var(--raised);border:1px solid var(--line);border-radius:10px;padding:8px 16px;letter-spacing:.06em;display:inline-flex;align-items:baseline;gap:6px;}
.rb-clock-lt{font-size:11px;font-weight:600;color:var(--txt2);letter-spacing:.05em;font-style:normal;text-transform:uppercase;}
.rb-conn-wrap{position:relative;display:inline-flex;}
.rb-grp-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center;}
.rb-takeoff-hold{flex-basis:100%;display:flex;gap:6px;align-items:center;flex-wrap:wrap;color:var(--ink-red);background:rgba(240,80,110,.08);border:1px solid rgba(240,80,110,.35);border-radius:9px;padding:7px 10px;font-size:13px;}
.rb-crew-btn{position:relative;}
.rb-crew-btn.alert{color:var(--ink-amber);box-shadow:0 0 0 2px rgba(245,165,36,.55);}
.rb-crew-count{position:absolute;top:-4px;right:-4px;min-width:16px;height:16px;border-radius:8px;background:#2FBF71;color:#06121c;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;padding:0 3px;}
.rb-crew-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:rgba(255,255,255,.03);border:1px solid var(--line);border-radius:10px;padding:9px 11px;}
.rb-crew-row .rb-guest-name{flex:1;}
.rb-crew-dot{width:9px;height:9px;border-radius:50%;background:#2FBF71;flex:none;}
.rb-crew-dot.busy{background:#F5A524;}
.rb-guest-list{display:flex;flex-direction:column;gap:6px;max-height:60vh;overflow:auto;}
.rb-guest-row{display:grid;grid-template-columns:1fr auto;grid-template-areas:"name ticket" "where where";gap:2px 10px;text-align:left;background:rgba(255,255,255,.03);border:1px solid var(--line);border-radius:10px;padding:9px 11px;color:var(--txt);cursor:pointer;font:inherit;}
.rb-guest-name{grid-area:name;font-weight:600;}
.rb-guest-name em{font-weight:400;color:var(--txt2);font-style:normal;}
.rb-guest-row .rb-ticket-chip{grid-area:ticket;align-self:center;}
.rb-guest-where{grid-area:where;font-size:12px;color:var(--txt2);}
.rb-undo em{font-style:normal;color:var(--txt2);font-weight:400;}
.rb-print-opts{display:flex;flex-direction:column;gap:8px;}
.rb-print-opt{display:flex;gap:10px;align-items:flex-start;text-align:left;background:rgba(255,255,255,.03);border:1px solid var(--line);border-radius:11px;padding:11px 12px;color:var(--txt);cursor:pointer;font:inherit;}
.rb-print-opt.sel{border-color:#2FBF71;box-shadow:0 0 0 1px #2FBF71 inset;}
.rb-presence-pop{position:absolute;top:calc(100% + 7px);right:0;background:var(--panel);border:1px solid var(--line);border-radius:11px;padding:9px 11px;min-width:185px;box-shadow:0 14px 38px rgba(0,0,0,.45);display:none;z-index:60;}
.rb-conn-wrap:hover .rb-presence-pop,.rb-conn-wrap:focus .rb-presence-pop{display:block;}
.rb-presence-h{font-size:11px;color:var(--txt2);text-transform:uppercase;letter-spacing:.04em;margin-bottom:5px;}
.rb-presence-row{display:flex;align-items:center;gap:6px;font-size:12.5px;padding:3px 0;white-space:nowrap;}
.rb-conn{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;border:1px solid;border-radius:9px;padding:8px 11px;font-family:var(--font-mono);}
.rb-conn-lbl{letter-spacing:.02em;}
.rb-root .rb-viewas{width:auto;padding:7px 10px;font-size:12.5px;border-radius:9px;}
.rb-actions .rb-viewas{width:auto;flex:none;max-width:220px;}
.rb-role-chip-as{font-style:normal;font-weight:600;opacity:.85;}
.rb-preview-band{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:8px 16px 0;padding:9px 14px;border-radius:11px;background:rgba(167,139,250,.12);border:1px solid rgba(167,139,250,.45);color:var(--txt);font-size:13.5px;}
.rb-preview-band .rb-mini{margin-left:auto;}
.rb-role-chip{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:700;border:1px solid;border-radius:9px;padding:8px 11px;font-family:var(--font-mono);background:var(--raised);min-height:42px;cursor:pointer;}
.rb-account{position:relative;display:inline-flex;}
.rb-account-name{max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.rb-account-pop{position:absolute;top:calc(100% + 7px);right:0;z-index:60;min-width:230px;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:6px;box-shadow:0 14px 38px rgba(0,0,0,.35);display:flex;flex-direction:column;}
.rb-account-pop button{display:flex;align-items:center;gap:10px;min-height:44px;padding:0 12px;border:none;border-radius:8px;background:transparent;color:var(--txt);font:600 14px var(--font-ui);text-align:left;cursor:pointer;}
.rb-account-pop button:hover{background:var(--raised);}
.rb-skins{display:flex;flex-direction:column;gap:5px;border-top:1px solid var(--line);margin-top:4px;padding:10px 12px 8px;}
.rb-menu-more{display:none;}
.rb-skins>span{font-size:12px;font-weight:600;color:var(--txt2);}
.rb-account-pop button.sep{margin-top:6px;position:relative;}
.rb-account-pop button.sep::before{content:"";position:absolute;left:6px;right:6px;top:-4px;border-top:1px solid var(--line);}
/* „offline“ bleibt immer ausgeschrieben, „verbunden“ zeigt auf Tablets das Symbol. */
@media (max-width:1400px){ .rb-conn-lbl.ok,.rb-clock-lt{display:none;} }
.rb-icon-btn{background:var(--raised);border:1px solid var(--line);color:var(--txt2);width:42px;height:42px;border-radius:10px;display:grid;place-items:center;cursor:pointer;transition:filter .15s,box-shadow .15s;}
.rb-icon-btn:hover{color:var(--txt);border-color:var(--txt3);}
.rb-primary{display:flex;align-items:center;gap:8px;font-family:var(--font-head);font-weight:600;letter-spacing:.04em;text-transform:uppercase;font-size:14px;color:#06202b;cursor:pointer;background:linear-gradient(145deg,#2DD46A,#22C55E);border:none;border-radius:11px;padding:0 18px;height:42px;box-shadow:0 4px 14px rgba(45,212,106,.28);transition:filter .15s,box-shadow .15s;}
.rb-primary:hover{filter:brightness(1.08);}
.rb-grid{display:grid;gap:14px;padding:18px 22px;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));}
.rb-strip{display:flex;border:1px solid;border-radius:14px;overflow:hidden;min-height:150px;transition:filter .15s,box-shadow .15s;}
.rb-bay{width:8px;flex:0 0 8px;}
.rb-strip-body{flex:1;text-align:left;background:transparent;border:none;color:inherit;cursor:pointer;padding:13px 15px;display:flex;flex-direction:column;gap:9px;min-width:0;}
.rb-strip-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;}
.rb-reg-wrap{display:flex;flex-direction:column;min-width:0;}
.rb-reg{font-family:var(--font-head);font-weight:700;font-size:25px;letter-spacing:.06em;line-height:1;white-space:nowrap;}
.rb-type{font-size:12px;color:var(--txt2);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.rb-ex{color:var(--txt3);font-style:normal;}
.rb-status-pill{font-family:var(--font-head);font-weight:700;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#0A1015;padding:5px 10px;border-radius:7px;white-space:nowrap;flex:0 0 auto;}
.rb-strip-mid{min-height:38px;}
.rb-grp{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;}
.rb-grp-name{font-weight:700;font-size:15px;}
.rb-grp-meta{font-family:var(--font-mono);font-size:12px;color:var(--txt2);}
.rb-empty{color:var(--txt3);font-size:13px;font-style:italic;padding-top:5px;}
.rb-air{display:flex;align-items:center;gap:6px;font-family:var(--font-mono);font-size:13px;color:var(--txt);margin-top:5px;}
.rb-strip-foot{display:flex;align-items:center;gap:10px;margin-top:auto;flex-wrap:wrap;}
.rb-root textarea{resize:vertical;line-height:1.4;}
.rb-push-overlay{position:fixed;inset:0;z-index:1000;background:rgba(5,10,15,.72);display:flex;align-items:center;justify-content:center;padding:16px;}
.rb-push-card{width:min(520px,100%);background:var(--panel);color:var(--txt);border:2px solid #22D3EE;border-radius:16px;padding:20px 22px;display:flex;flex-direction:column;gap:14px;box-shadow:0 20px 60px rgba(0,0,0,.5);}
.rb-push-head{display:flex;align-items:center;gap:9px;font-family:var(--font-head);font-size:17px;font-weight:700;color:var(--ink-cyan);}
.rb-push-head em{margin-left:auto;font-style:normal;font-family:var(--font-mono);font-size:13px;color:var(--txt2);}
.rb-push-text{font-size:19px;line-height:1.45;margin:0;white-space:pre-wrap;word-break:break-word;}
.rb-msg-recalled{opacity:.7;}
.rb-msg-recalled .rb-msg-text{text-decoration:line-through;}
.rb-msg-recall-note{display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:600;color:var(--ink-red);}
.rb-msg-recall{align-self:flex-start;}
.rb-msg-row{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;}
.rb-msg-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12.5px;color:var(--txt2);}
.rb-msg-top b{color:var(--txt);font-family:var(--font-mono);}
.rb-msg-count{margin-left:auto;font-family:var(--font-mono);font-weight:700;font-size:12px;}
.rb-msg-text{margin:0;font-size:14px;white-space:pre-wrap;word-break:break-word;}
.rb-msg-who{display:flex;gap:6px;flex-wrap:wrap;}
.rb-msg-ok,.rb-msg-open{display:inline-flex;align-items:center;gap:3px;font-size:11.5px;font-weight:600;border-radius:6px;padding:2px 7px;border:1px solid;}
.rb-msg-ok{color:var(--ink-green);border-color:rgba(45,212,106,.45);}
.rb-msg-open{color:var(--txt2);border-color:var(--line);}
.rb-guest-links{margin-top:12px;display:flex;flex-direction:column;gap:8px;}
.rb-guest-links-head{font-weight:700;font-size:13px;}
.rb-guest-link-row{display:flex;gap:8px;align-items:flex-start;padding:8px;border:1px solid var(--line, #293643);border-radius:10px;}
.rb-guest-link-fields{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px;}
.rb-guest-link-fields input{width:100%;box-sizing:border-box;}
.rb-guest-link-btns{display:flex;flex-direction:column;gap:4px;}
.rb-guest-link-err{font-size:12px;color:var(--ink-red);}
.rb-guest-links-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;}
.rb-guest-status-box{display:flex;gap:14px;align-items:flex-start;margin-top:8px;flex-wrap:wrap;}
.rb-guest-qr{width:104px;height:104px;flex:0 0 104px;background:#fff;border-radius:8px;padding:4px;}
.rb-guest-qr svg{width:100%;height:100%;display:block;}
.rb-guest-status-info{flex:1;min-width:200px;display:flex;flex-direction:column;gap:8px;align-items:flex-start;}
.rb-guest-status-info a{font-family:var(--font-mono);font-size:13px;color:var(--ink-cyan);word-break:break-all;}
.rb-backlog-tag{font-size:11px;font-weight:600;border:1px solid;border-radius:6px;padding:3px 8px;}
.rb-backlog-info{display:inline-flex;align-items:center;color:var(--ink-amber);margin-left:4px;vertical-align:middle;cursor:help;}
.rb-ac-backlog-info{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:600;color:var(--ink-amber);}
.rb-backlog-hint{color:var(--ink-amber);border-color:rgba(245,181,68,.4);margin:0 0 10px;}
.rb-backlog-warn-field input{width:90px;}
.rb-slot{display:inline-flex;align-items:center;gap:4px;font-family:var(--font-mono);font-size:11px;font-weight:700;border:1px solid;border-radius:6px;padding:3px 8px;}
.rb-slot em{font-style:normal;font-weight:500;}
.rb-ac-slot{display:inline-flex;align-items:center;gap:4px;font-family:var(--font-mono);font-size:11px;font-weight:700;}
.rb-blocktag{display:inline-flex;align-items:center;gap:3px;font-family:var(--font-mono);font-size:11px;font-weight:700;color:var(--ink-red);border:1px solid rgba(240,80,110,.4);border-radius:6px;padding:3px 7px;}
.rb-free-seats{display:inline-flex;align-items:center;gap:3px;font-family:var(--font-mono);font-size:11px;font-weight:700;border:1px solid;border-radius:6px;padding:3px 7px;margin-top:4px;}
.rb-blockform{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:9px;}
.rb-quick-sep{color:var(--txt3);margin:0 1px;}
.rb-blockform input[type=time]{width:auto;flex:0 0 auto;}
.rb-block-reason{flex:1;min-width:140px;}
.rb-quick-custom{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;}
.rb-quick-custom .rb-mini{white-space:nowrap;}
.rb-quick-custom input{width:64px;flex:0 0 auto;}
.rb-reason-chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px;}
.rb-chip{background:var(--raised);border:1px solid var(--line);color:var(--txt2);border-radius:999px;padding:5px 11px;font-size:12px;font-weight:600;cursor:pointer;}
.rb-chip.on{color:var(--ink-red);border-color:rgba(240,80,110,.6);background:rgba(240,80,110,.12);}
.rb-reason-hint{font-size:11.5px;color:var(--txt3);}
.rb-block-why{font-style:normal;font-weight:600;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.rb-block-now{display:flex;align-items:center;gap:6px;font-weight:700;}
.rb-dash{color:var(--txt3);}
.rb-open-hint{margin-left:auto;display:flex;align-items:center;gap:2px;font-size:11px;color:var(--txt3);}
.rb-action{flex:0 0 116px;border:none;cursor:pointer;color:#0A1015;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;font-family:var(--font-head);font-weight:700;font-size:13px;letter-spacing:.05em;text-transform:uppercase;transition:filter .12s,box-shadow .12s;}
.rb-action:hover{filter:brightness(1.1);}.rb-action:active{filter:brightness(.92);}
.rb-action span{padding:0 6px;text-align:center;line-height:1.1;}
.rb-legend{padding:10px 22px 26px;font-size:12.5px;color:var(--txt2);line-height:1.5;}
.rb-legend u{text-decoration-color:var(--txt3);}
.rb-backdrop{position:fixed;inset:0;background:rgba(6,10,14,.72);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:18px;z-index:50;}
.rb-modal{background:var(--panel);border:1px solid var(--line);border-radius:18px;width:100%;max-width:480px;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 24px 70px rgba(0,0,0,.5);}
.rb-modal.wide{max-width:640px;}
.rb-modal-head{display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--line);}
.rb-modal-head h3{margin:0;font-family:var(--font-head);font-weight:600;font-size:18px;letter-spacing:.03em;}
.rb-modal-scroll{padding:18px 20px;overflow-y:auto;}
.rb-modal-foot{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;padding:14px 20px;border-top:1px solid var(--line);background:rgba(0,0,0,.15);border-radius:0 0 18px 18px;}
.rb-form{display:flex;flex-direction:column;gap:15px;}
.rb-field{display:flex;flex-direction:column;gap:7px;}
.rb-field>label{font-size:12px;font-weight:600;color:var(--txt2);letter-spacing:.03em;text-transform:uppercase;}
.rb-root input,.rb-root select,.rb-root textarea{background:var(--bg);border:1px solid var(--line);color:var(--txt);border-radius:9px;padding:11px 12px;font-size:15px;font-family:inherit;transition:filter .15s,box-shadow .15s;width:100%;}
.rb-root input:focus,.rb-root select:focus,.rb-root textarea:focus{outline:none;border-color:var(--focus);box-shadow:0 0 0 2px var(--focus);}
.rb-hint{font-size:11.5px;color:var(--txt3);line-height:1.5;margin:2px 0 0;}
.rb-seg{display:flex;gap:8px;}
.rb-seg.small button{padding:9px;font-size:13px;}
.rb-seg button{flex:1;background:var(--bg);border:1px solid var(--line);color:var(--txt2);border-radius:9px;padding:11px;font-size:16px;font-weight:700;font-family:var(--font-mono);cursor:pointer;transition:filter .12s,box-shadow .12s;}
.rb-seg button.on{background:#22D3EE;border-color:#22D3EE;color:#06202b;}
.rb-seg button:disabled{opacity:.4;cursor:not-allowed;}
.rb-weights{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.rb-pax-rows{display:flex;flex-direction:column;gap:7px;}
.rb-pax-row{display:flex;gap:8px;align-items:center;}
.rb-pax-row .rb-pax-name-in{flex:1 1 auto;min-width:0;width:auto;}
.rb-pax-row .rb-pax-ticket-in{flex:0 0 92px;width:92px;}
.rb-pax-row .rb-pax-w-in{flex:0 0 76px;width:76px;}
.rb-kid-check{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;color:var(--txt2);white-space:nowrap;cursor:pointer;}
.rb-kid-check input{width:auto;margin:0;}
.rb-comment{width:100%;resize:vertical;font-family:inherit;background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:9px 11px;color:var(--txt);}
.rb-weights input{width:96px;}
.rb-total{font-family:var(--font-mono);font-weight:700;color:var(--txt);background:var(--raised);border:1px solid var(--line);border-radius:8px;padding:9px 12px;font-size:14px;}
.rb-split{display:grid;grid-template-columns:1fr 1fr;gap:14px;}
.rb-grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;}
.rb-ac-list{display:grid;grid-template-columns:1fr 1fr;gap:9px;}
.rb-ac-opt{background:var(--bg);border:1px solid var(--line);border-radius:11px;padding:11px 12px;text-align:left;cursor:pointer;transition:filter .12s,box-shadow .12s;display:flex;flex-direction:column;gap:5px;color:inherit;position:relative;}
.rb-ac-opt:hover{border-color:var(--txt3);}
.rb-ac-opt.sel{border-color:#22D3EE;box-shadow:0 0 0 2px rgba(34,211,238,.25);background:rgba(34,211,238,.06);}
.rb-ac-opt.top{border-color:#F5B544;box-shadow:0 0 0 1px rgba(245,181,68,.3);}
.rb-ac-opt.disabled{opacity:.45;cursor:not-allowed;pointer-events:none;}
.rb-ac-opt-top{display:flex;justify-content:space-between;align-items:center;gap:6px;}
.rb-ac-reg{font-family:var(--font-head);font-weight:700;font-size:17px;letter-spacing:.04em;}
.rb-ac-type{font-size:11px;color:var(--txt2);}
.rb-ac-wb{display:flex;flex-direction:column;gap:3px;margin-top:2px;}
.rb-ac-wb span{display:inline-flex;align-items:center;gap:5px;font-family:var(--font-mono);font-size:11px;color:var(--txt);}
.rb-ac-wb em{color:var(--txt3);font-style:normal;}
.rb-ac-busy{font-size:11px;color:var(--txt3);font-style:italic;}
.rb-ac-full-badge{font-size:11px;font-weight:700;color:var(--ink-green);background:rgba(45,212,106,.12);border:1px solid rgba(45,212,106,.3);border-radius:5px;padding:2px 6px;align-self:flex-start;}
.rb-recommend-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;color:var(--ink-amber);background:rgba(245,181,68,.12);border:1px solid rgba(245,181,68,.35);border-radius:5px;padding:2px 6px;margin-bottom:2px;align-self:flex-start;}
.rb-empty2{color:var(--txt3);font-size:13px;padding:11px;background:var(--bg);border-radius:9px;text-align:center;line-height:1.5;}
.rb-excluded{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:9px;}
.rb-excluded-h{font-size:11px;color:var(--txt3);text-transform:uppercase;letter-spacing:.04em;}
.rb-excluded-tag{font-size:11px;font-family:var(--font-mono);color:var(--txt2);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:3px 8px;}
.rb-excluded-tag em{color:var(--txt3);font-style:normal;margin-left:4px;}
.rb-seating{background:rgba(34,211,238,.06);border:1px solid rgba(34,211,238,.3);border-radius:11px;padding:12px 13px;display:flex;flex-direction:column;gap:7px;}
.rb-seating-h{font-size:11px;font-weight:700;color:var(--ink-cyan);text-transform:uppercase;letter-spacing:.04em;}
.rb-seating-rows{display:flex;flex-direction:column;gap:4px;}
.rb-seating-rows.tight{margin-top:8px;}
.rb-seat-row{font-size:13px;color:var(--txt);}
.rb-seat-row b{font-family:var(--font-head);font-weight:600;letter-spacing:.02em;}
.rb-seat-note{display:flex;align-items:center;gap:5px;margin-top:6px;font-size:12px;font-weight:600;color:var(--ink-cyan);}
.rb-seat-note.bad{color:var(--ink-red);}
.rb-seat-assign{display:flex;flex-direction:column;gap:8px;}
.rb-seat-assign-row{display:grid;grid-template-columns:1fr auto minmax(150px,auto);gap:10px;align-items:center;}
.rb-seat-assign-row select{min-width:0;}
.rb-seat-warn{display:flex;flex-direction:column;gap:6px;border:1px solid rgba(240,80,110,.6);background:rgba(240,80,110,.1);color:var(--txt);border-radius:11px;padding:11px 13px;font-size:13px;line-height:1.45;}
.rb-seat-warn b{color:var(--ink-red);}
@media (max-width:520px){.rb-seat-assign-row{grid-template-columns:1fr auto;}.rb-seat-assign-row select{grid-column:1/-1;}}
.rb-seating-cg{font-family:var(--font-mono);font-size:12px;color:var(--txt2);}
.rb-ticket-chip{font-family:var(--font-mono);font-size:11px;font-weight:700;color:var(--ink-cyan);background:rgba(34,211,238,.12);border:1px solid rgba(34,211,238,.3);border-radius:5px;padding:2px 7px;}
.rb-detail-status{display:flex;align-items:center;gap:12px;border:1px solid;border-radius:11px;padding:12px 14px;margin-bottom:16px;flex-wrap:wrap;}
.rb-cap{font-size:12.5px;color:var(--txt2);font-family:var(--font-mono);}
.rb-block{margin-bottom:18px;}
.rb-block h4{font-family:var(--font-head);font-weight:600;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--txt2);margin:0 0 9px;}
.rb-block-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:9px;}
.rb-block-head h4{margin:0;}
.rb-active-card{background:var(--bg);border:1px solid var(--line);border-radius:11px;padding:13px;}
.rb-active-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;}
.rb-detail-actions{display:flex;gap:9px;flex-wrap:wrap;margin-top:11px;}
.rb-bl-row{display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:8px;}
.rb-bl-info{display:flex;flex-direction:column;gap:2px;min-width:0;}
.rb-bl-act{display:flex;gap:7px;flex:0 0 auto;}
.rb-pass-list{display:flex;flex-direction:column;gap:4px;margin:8px 0;}
.rb-pass-item{display:flex;align-items:center;gap:8px;padding:5px 8px;background:rgba(255,255,255,.04);border-radius:7px;font-size:12.5px;}
.rb-pass-name{flex:1;font-weight:500;}
.rb-pass-weight{font-family:var(--font-mono);font-size:11.5px;color:var(--txt2);}
.rb-pass-del{background:none;border:none;color:var(--txt3);cursor:pointer;min-width:32px;min-height:32px;line-height:1;display:flex;align-items:center;justify-content:center;}
.rb-pass-del:hover{color:var(--ink-red);}
.rb-mini{display:inline-flex;align-items:center;gap:4px;background:var(--raised);border:1px solid var(--line);color:var(--txt);border-radius:8px;padding:8px 10px;font-size:12.5px;font-weight:600;cursor:pointer;transition:filter .12s,box-shadow .12s;}
.rb-mini:hover{filter:brightness(1.15);}
.rb-mini.go{background:rgba(34,211,238,.14);border-color:rgba(34,211,238,.4);color:var(--ink-cyan);}
.rb-mini.danger{color:var(--ink-red);border-color:rgba(240,80,110,.35);}
.rb-mini:disabled{opacity:.4;cursor:not-allowed;}
.rb-ghost,.rb-secondary,.rb-go{display:inline-flex;align-items:center;gap:7px;border-radius:10px;font-size:14px;font-weight:600;padding:11px 16px;cursor:pointer;font-family:var(--font-ui);transition:filter .13s,box-shadow .13s;border:1px solid transparent;}
.rb-ghost{background:transparent;border-color:var(--line);color:var(--txt2);}
.rb-ghost:hover{color:var(--txt);border-color:var(--txt3);}
.rb-ghost.danger-text{color:var(--ink-red);border-color:rgba(240,80,110,.4);}
.rb-secondary{background:var(--raised);border-color:var(--line);color:var(--txt);}
.rb-secondary:hover{filter:brightness(1.12);}
.rb-go{background:linear-gradient(145deg,#2DD46A,#22C55E);color:#06202b;box-shadow:0 3px 12px rgba(45,212,106,.25);}
.rb-go:hover{filter:brightness(1.07);}
.rb-go:disabled,.rb-secondary:disabled,.rb-ghost:disabled{opacity:.4;cursor:not-allowed;filter:none;}
.rb-section-h{display:flex;align-items:center;gap:7px;font-family:var(--font-head);font-weight:600;font-size:13px;letter-spacing:.05em;text-transform:uppercase;color:var(--ink-cyan);border-top:1px solid var(--line);padding-top:14px;margin-top:3px;}
.rb-section-h em{color:var(--txt3);font-style:normal;font-family:var(--font-ui);font-weight:400;font-size:11px;text-transform:none;letter-spacing:0;}
.rb-seats-edit{display:flex;flex-direction:column;gap:8px;}
.rb-seat-edit{display:flex;gap:8px;align-items:center;}
.rb-seat-name{flex:1;}
.rb-seat-arm{width:120px;}
.rb-fleet-list{display:flex;flex-direction:column;gap:8px;}
.rb-check-badge{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 11px;border-radius:9px;border:1px solid rgba(240,80,110,.5);background:rgba(240,80,110,.12);color:var(--ink-red);font:600 12.5px var(--font-ui);cursor:pointer;white-space:nowrap;}
.rb-check-badge.ok{border-color:rgba(34,197,94,.5);background:rgba(34,197,94,.12);color:var(--ink-green);}
.rb-check-row{display:flex;align-items:flex-start;gap:10px;padding:8px 0;border-top:1px solid var(--line);}
.rb-check-row:first-of-type{border-top:0;}
.rb-check-ico{flex:0 0 18px;padding-top:2px;color:var(--txt3);}
.rb-check-row.done .rb-check-ico{color:var(--ink-green);}
.rb-check-main{flex:1;min-width:0;font-size:13.5px;}
.rb-check-tag{font-style:normal;font-size:11px;color:var(--txt3);border:1px solid var(--line);border-radius:5px;padding:0 5px;margin-left:4px;white-space:nowrap;}
.rb-check-info{font-size:12px;color:var(--txt2);margin-top:2px;}
.rb-check-info.bad{color:var(--ink-amber);}
.rb-check-box{flex:0 0 auto;margin:0;}
.rb-fleet-times{border:1px solid var(--line, rgba(255,255,255,.08));border-radius:10px;padding:10px 12px;margin:0 0 12px;}
.rb-fleet-row{display:flex;align-items:center;gap:8px;}
.rb-fleet-pending .rb-fleet-main{border-style:dashed;}
.rb-fleet-pending .rb-fleet-main:disabled{cursor:default;opacity:.85;}
.rb-review-head{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);font-size:13px;}
.rb-link-out{width:100%;font-family:var(--font-mono);font-size:12.5px;padding:10px;border-radius:9px;border:1px solid var(--line);background:var(--bg);color:var(--txt);}
.rb-fleet-main{flex:1;display:flex;flex-direction:column;gap:3px;background:var(--bg);border:1px solid var(--line);border-radius:11px;padding:11px 13px;cursor:pointer;text-align:left;color:inherit;transition:filter .12s,box-shadow .12s;}
.rb-fleet-main:hover{border-color:var(--txt3);}
.rb-fleet-reg{font-family:var(--font-head);font-weight:700;font-size:18px;letter-spacing:.04em;}
.rb-fleet-type{font-size:12px;color:var(--txt2);}
.rb-fleet-wb{display:inline-flex;align-items:center;gap:5px;font-family:var(--font-mono);font-size:11.5px;margin-top:2px;}
.rb-role-pill{display:inline-flex;align-items:center;font-family:var(--font-mono);font-size:11px;font-weight:700;border-radius:6px;padding:2px 8px;}
.rb-root .rb-role-select{width:auto;padding:7px 10px;font-size:12.5px;}
@media (max-width:760px){
  .rb-header{gap:10px;padding:11px 13px;}
  .rb-brand h1{font-size:18px;}
  .rb-stats{order:6;width:100%;margin-left:0;}
  .rb-actions{flex-wrap:wrap;gap:8px;justify-content:flex-end;}
  .rb-grid{grid-template-columns:1fr;padding:13px 13px;}
  .rb-ac-list,.rb-grid3{grid-template-columns:1fr;}
  .rb-split{grid-template-columns:1fr;}
  .rb-action{flex-basis:96px;}
  .rb-clock{font-size:17px;padding:7px 12px;}
  .rb-primary{font-size:13px;padding:0 13px;height:40px;}
  .rb-icon-btn{width:40px;height:40px;}
  .rb-viewtoggle button{padding:7px 9px;font-size:11.5px;}
}
@media (max-width:440px){
  /* Uhrzeit, Titel und Name stehen am Handy ohnehin oben bzw. im Menü. */
  .rb-clock,.rb-counter,.rb-brand p,.rb-account-name,.rb-role-chip-as{display:none;}
  .rb-brand h1{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);}
  .rb-presence-pop{right:0;left:auto;max-width:82vw;}
  .rb-backdrop{padding:8px;}
  .rb-modal,.rb-modal.wide{max-width:100%;}
  .rb-modal-scroll{padding:14px 14px;}
  .rb-modal-head{padding:13px 15px;}
}
/* Handy: Die Kopfzeile nahm fixiert die halbe Höhe ein – hier scrollt sie mit,
   Seltenes steckt im Konto-Menü, und die Fußzeile steht unter den Kacheln. */
@media (max-width:760px){
  .rb-header{position:relative;gap:8px;}
  .rb-actions{display:contents;}
  .rb-actions>.rb-viewas,.rb-check-badge,.rb-rare{display:none;}
  .rb-conn-wrap{order:1;margin-left:auto;}
  .rb-account{order:2;}
  .rb-viewtoggle{order:3;flex:1 1 auto;}
  .rb-viewtoggle button{flex:1;justify-content:center;min-height:40px;}
  .rb-actions>.rb-icon-btn{order:4;width:44px;height:44px;}
  .rb-clock{order:5;}
  .rb-stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;}
  .rb-stat{flex-wrap:wrap;justify-content:center;gap:3px 6px;padding:7px 2px;}
  .rb-stat-lbl{flex:0 0 100%;text-align:center;letter-spacing:0;}
  .rb-stat-lbl em{display:none;}
  .rb-counter,.rb-slotfree,.rb-overdue-pill{grid-column:1/-1;}
  .rb-slotfree{gap:3px 5px;padding:6px 9px;font-size:12px;}
  .rb-account-pop{width:min(290px,calc(100vw - 26px));}
  .rb-menu-more{display:flex;flex-direction:column;border-bottom:1px solid var(--line);margin-bottom:4px;padding-bottom:4px;}
  .rb-menu-more>b{padding:8px 12px;overflow:hidden;text-overflow:ellipsis;}
  .rb-actions .rb-menu-more .rb-viewas{max-width:none;width:auto;margin:0 12px 6px;min-height:44px;}
  .rb-strip .rb-reg{font-size:22px;letter-spacing:.03em;}
  .rb-foot{display:flex;flex-direction:column;align-items:center;gap:8px;padding:6px 13px 22px;}
  .rb-foot>*{position:static;}
}
/* Finger statt Maus: größere Ziele; 16px verhindert den Auto-Zoom auf iOS. */
@media (pointer:coarse){
  .rb-root input,.rb-root select,.rb-root textarea{font-size:16px;}
  .rb-mini,.rb-chip,.rb-color-opt,.rb-viewtoggle button,.rb-kid-check,.rb-check-badge{min-height:40px;}
  .rb-sms-ph .rb-mini{min-height:36px;}
  .rb-pass-del,.rb-rejected-x{min-width:40px;min-height:40px;}
  .rb-order-btn{width:40px;height:36px;}
  .rb-tl-card .rb-order-btn{width:28px;height:26px;}
}
@media (prefers-reduced-motion:reduce){.rb-root *{transition:none !important;animation:none !important;scroll-behavior:auto !important;}}
`;
