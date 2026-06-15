import React, { useState, useEffect, useRef, useCallback } from "react";
import { Plane, Plus, Settings, X, Clock, Users, Trash2, ArrowRight, Power, AlertTriangle, RotateCcw, ChevronRight, Check, Scale, Gauge, Wifi, WifiOff } from "lucide-react";
import { uid, seat, seedFleet, applyAction } from "./boardLogic.js";

/* ================================================================== *
 *  Rundflug-Dispatchboard · Open Airport Freiburg
 *  Client: rendert den zentralen Stand vom Pi-Server, schickt Aktionen
 *  per WebSocket. Optimistisches Anwenden lokal, Server bestätigt.
 * ================================================================== */

const STATUS = {
  frei:     { label: "FREI",           color: "#2DD46A", soft: "rgba(45,212,106,.13)" },
  briefing: { label: "BRIEFING",       color: "#22D3EE", soft: "rgba(34,211,238,.13)" },
  luft:     { label: "IN DER LUFT",    color: "#8B7CF6", soft: "rgba(139,124,246,.13)" },
  aus:      { label: "AUSSER BETRIEB", color: "#64748B", soft: "rgba(100,116,139,.13)" },
};
const AMBER = "#F5B544";
const RED = "#F0506E";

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
const num = (x) => (typeof x === "number" && !isNaN(x) ? x : Number(x) || 0);

function wbComplete(wb) {
  return !!wb && num(wb.mtow) > 0 && num(wb.emptyW) > 0 &&
    Array.isArray(wb.seats) && wb.seats.length >= 1 &&
    wb.seats.every((s) => s.arm !== "" && s.arm != null && !isNaN(Number(s.arm))) &&
    num(wb.cgFwd) < num(wb.cgAft);
}
function fixedLoad(wb) {
  const w = num(wb.emptyW) + num(wb.pilotW) + num(wb.fuelW);
  const m = num(wb.emptyW) * num(wb.emptyArm) + num(wb.pilotW) * num(wb.pilotArm) + num(wb.fuelW) * num(wb.fuelArm);
  return { w, m };
}
const usefulForGuests = (wb) => num(wb.mtow) - fixedLoad(wb).w;

/* returns {state:'ok'|'cap'|'weight'|'cg'|'incomplete', totalW, cg, seating, marginFwd, marginAft} */
function evaluateWB(wb, weights) {
  if (!wbComplete(wb)) return { state: "incomplete" };
  const n = weights.length;
  if (n > wb.seats.length) return { state: "cap" };
  const base = fixedLoad(wb);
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
        best = { cg, d, seating: perm.map((si, k) => ({ seat: wb.seats[si].name, weight: weights[k] })) };
    }
  }
  if (!best) return { state: "cg", totalW };
  return { state: "ok", totalW, cg: best.cg, seating: best.seating, marginFwd: best.cg - fwd, marginAft: aft - best.cg };
}
const capOf = (ac) => (ac.wb?.seats?.length || 0);

/* ---- misc ---- */
const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const addMin = (hm, min) => { const [h, m] = hm.split(":").map(Number); const t = new Date(); t.setHours(h, m + min, 0, 0); return `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`; };
const elapsed = (ts) => { const s = Math.max(0, Math.floor((Date.now() - ts) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const wPct = (w, mtow) => (mtow > 0 ? (w / mtow) * 100 : 0);
const wColor = (pct) => (pct > 100 ? RED : pct >= 96 ? AMBER : STATUS.frei.color);

const fmtHM = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const hmToMs = (hm, baseNow) => { const [h, m] = (hm || "0:0").split(":").map(Number); const d = new Date(baseNow); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); };
/* Sperrzeiten als heutige ms-Bereiche (vergangene/ungültige raus) */
function blockRanges(ac, nowMs) {
  return (ac.blocks || [])
    .map((b) => ({ id: b.id, reason: b.reason, s: hmToMs(b.start, nowMs), e: hmToMs(b.end, nowMs) }))
    .filter((b) => b.e > b.s && b.e > nowMs)
    .sort((a, b) => a.s - b.s);
}
const activeBlock = (ac, nowMs) => blockRanges(ac, nowMs).find((b) => nowMs >= b.s && nowMs < b.e) || null;
const upcomingBlock = (ac, nowMs) => blockRanges(ac, nowMs).find((b) => b.s > nowMs) || null;

/* nächster Zeitpunkt für eine NEUE Gruppe – Umlauf liegt nie in einer Sperrzeit */
function nextSlotMs(ac, nowMs) {
  if (ac.status === "aus") return null;
  const cycle = (ac.cycleMin || 40) * 60000;
  const blocks = blockRanges(ac, nowMs);
  const clear = (start) => { let s = start, moved = true; while (moved) { moved = false; for (const b of blocks) { if (s < b.e && s + cycle > b.s) { s = b.e; moved = true; } } } return s; };
  let t = nowMs;
  if (ac.active && ac.cycleStartTs) { const e = ac.cycleStartTs + cycle; if (e > t) t = e; }
  for (let i = 0; i < ac.backlog.length; i++) { t = clear(t); t += cycle; }
  return clear(t);
}

/* ================================================================== */
export default function RundflugBoard() {
  const [fleet, setFleet] = useState(null);
  const [connected, setConnected] = useState(false);
  const [, setTick] = useState(0);
  const [booking, setBooking] = useState(false);
  const [bookingFor, setBookingFor] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [showFleet, setShowFleet] = useState(false);
  const wsRef = useRef(null);
  const queueRef = useRef([]);

  // WebSocket zum Pi-Server: empfängt zentralen Stand, sendet Aktionen
  useEffect(() => {
    let stop = false, ws;
    const connect = () => {
      if (stop) return;
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const url = import.meta.env && import.meta.env.DEV ? "ws://localhost:3000" : `${proto}://${location.host}`;
      ws = new WebSocket(url);
      wsRef.current = ws;
      ws.onopen = () => { setConnected(true); queueRef.current.forEach((a) => ws.send(JSON.stringify(a))); queueRef.current = []; };
      ws.onmessage = (e) => { try { const m = JSON.parse(e.data); if (m.type === "state") setFleet(m.fleet); } catch (_) {} };
      ws.onclose = () => { setConnected(false); if (!stop) setTimeout(connect, 1500); };
      ws.onerror = () => { try { ws.close(); } catch (_) {} };
    };
    connect();
    return () => { stop = true; try { ws && ws.close(); } catch (_) {} };
  }, []);
  useEffect(() => { const i = setInterval(() => setTick((t) => t + 1), 1000); return () => clearInterval(i); }, []);

  // Aktion: lokal optimistisch anwenden + an Server senden (gleicher Reducer)
  const dispatch = useCallback((action) => {
    setFleet((f) => (Array.isArray(f) ? applyAction(f, action) : f));
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(action));
    else queueRef.current.push(action);
  }, []);

  const startNow = (id, g) => dispatch({ type: "startNow", acId: id, group: g, ts: Date.now() });
  const addBacklog = (id, g) => dispatch({ type: "addBacklog", acId: id, group: g });
  const pullToBriefing = (id, gId) => dispatch({ type: "pullToBriefing", acId: id, groupId: gId, ts: Date.now() });
  const takeoff = (id) => dispatch({ type: "takeoff", acId: id, ts: Date.now() });
  const land = (id) => dispatch({ type: "land", acId: id });
  const cancelActive = (id, back) => dispatch({ type: "cancelActive", acId: id, back });
  const removeBacklog = (id, gId) => dispatch({ type: "removeBacklog", acId: id, groupId: gId });
  const toggleAus = (id) => dispatch({ type: "toggleAus", acId: id });
  const addBlock = (id, b) => dispatch({ type: "addBlock", acId: id, block: { id: uid(), ...b } });
  const removeBlock = (id, bId) => dispatch({ type: "removeBlock", acId: id, blockId: bId });
  const saveAircraft = (ac) => dispatch({ type: "saveAircraft", ac });
  const createAircraft = (ac) => dispatch({ type: "createAircraft", ac });
  const removeAircraft = (id) => dispatch({ type: "removeAircraft", acId: id });
  const resetFleet = () => dispatch({ type: "reset" });

  if (!fleet) return (
    <div className="rb-root rb-loading"><style>{CSS}</style><Plane size={40} strokeWidth={1.5} />
      <span>{connected ? "Stand wird geladen …" : "Verbinde mit Basis-Station …"}</span></div>
  );

  const count = (s) => fleet.filter((a) => a.status === s).length;
  const blGroups = fleet.reduce((n, a) => n + a.backlog.length, 0);
  const blGuests = fleet.reduce((n, a) => n + a.backlog.reduce((m, g) => m + g.guests, 0), 0);
  const detail = detailId ? fleet.find((a) => a.id === detailId) : null;

  return (
    <div className="rb-root">
      <style>{CSS}</style>

      <header className="rb-header">
        <div className="rb-brand">
          <div className="rb-brand-mark"><Plane size={20} strokeWidth={2} /></div>
          <div><h1>Rundflug-Dispatch</h1><p>Open Airport Freiburg</p></div>
        </div>
        <div className="rb-stats">
          <Stat color={STATUS.frei.color} value={count("frei")} label="frei" />
          <Stat color={STATUS.briefing.color} value={count("briefing")} label="Briefing" />
          <Stat color={STATUS.luft.color} value={count("luft")} label="in der Luft" />
          <Stat color={AMBER} value={`${blGroups}`} sub={`${blGuests} Gäste`} label="Backlog" />
        </div>
        <div className="rb-actions">
          <span className="rb-conn" title={connected ? "Mit Basis-Station verbunden" : "Keine Verbindung zur Basis-Station"} style={{ color: connected ? STATUS.frei.color : RED, borderColor: (connected ? STATUS.frei.color : RED) + "55" }}>
            {connected ? <Wifi size={15} /> : <WifiOff size={15} />}<span className="rb-conn-lbl">{connected ? "verbunden" : "offline"}</span>
          </span>
          <button className="rb-icon-btn" title="Flotte & W&B" onClick={() => setShowFleet(true)}><Settings size={20} /></button>
          <button className="rb-primary" onClick={() => { setBookingFor(null); setBooking(true); }}><Plus size={18} /> Neue Buchung</button>
        </div>
      </header>

      <main className="rb-grid">
        {fleet.map((ac) => (
          <Strip key={ac.id} ac={ac} onOpen={() => setDetailId(ac.id)}
            onPrimary={() => {
              if (ac.status === "frei" && ac.backlog.length) return pullToBriefing(ac.id);
              if (ac.status === "frei") { setBookingFor(ac.id); setBooking(true); return; }
              if (ac.status === "briefing") return takeoff(ac.id);
              if (ac.status === "luft") return land(ac.id);
              if (ac.status === "aus") return toggleAus(ac.id);
            }} />
        ))}
      </main>

      <footer className="rb-legend">
        <span><b style={{ color: STATUS.briefing.color }}>BRIEFING</b> = Gäste bei der Crew → Flieger <u>nicht</u> frei, auch wenn der Zettel unterwegs ist. · Mögliche Flieger werden bei der Buchung automatisch nach Gästegewicht (Masse + Schwerpunkt) gefiltert.</span>
      </footer>

      {booking && (
        <BookingModal fleet={fleet} preselect={bookingFor} onClose={() => setBooking(false)}
          onStartNow={(id, g) => { startNow(id, g); setBooking(false); }}
          onBacklog={(id, g) => { addBacklog(id, g); setBooking(false); }} />
      )}
      {detail && (
        <DetailModal ac={detail} onClose={() => setDetailId(null)}
          onTakeoff={() => takeoff(detail.id)} onLand={() => land(detail.id)}
          onCancel={(b) => cancelActive(detail.id, b)} onPull={(g) => pullToBriefing(detail.id, g)}
          onRemove={(g) => removeBacklog(detail.id, g)} onToggleAus={() => toggleAus(detail.id)}
          onAddBlock={(b) => addBlock(detail.id, b)} onRemoveBlock={(b) => removeBlock(detail.id, b)}
          onAdd={() => { setBookingFor(detail.id); setDetailId(null); setBooking(true); }} />
      )}
      {showFleet && <FleetModal fleet={fleet} onClose={() => setShowFleet(false)}
        onSaveAircraft={saveAircraft} onCreateAircraft={createAircraft} onRemoveAircraft={removeAircraft} onReset={resetFleet} />}
    </div>
  );
}

/* ================================================================== */
/*  Strip                                                             */
/* ================================================================== */
function Strip({ ac, onOpen, onPrimary }) {
  const s = STATUS[ac.status];
  const a = ac.active;
  const cap = capOf(ac);
  const pct = a ? wPct(a.totalKg, a.mtow) : 0;

  let actionLabel = "Buchung +", ActionIcon = Plus;
  if (ac.status === "frei" && ac.backlog.length) { actionLabel = "Gäste holen"; ActionIcon = Users; }
  else if (ac.status === "briefing") { actionLabel = "Gestartet"; ActionIcon = Plane; }
  else if (ac.status === "luft") { actionLabel = "Gelandet"; ActionIcon = RotateCcw; }
  else if (ac.status === "aus") { actionLabel = "In Betrieb"; ActionIcon = Power; }

  return (
    <div className="rb-strip" style={{ background: s.soft, borderColor: s.color + "55" }}>
      <div className="rb-bay" style={{ background: s.color }} />
      <button className="rb-strip-body" onClick={onOpen}>
        <div className="rb-strip-top">
          <div className="rb-reg-wrap">
            <span className="rb-reg">{ac.reg}</span>
            <span className="rb-type">{ac.type} · {cap} {cap === 1 ? "Gast" : "Gäste"}{ac.example && <em className="rb-ex"> · Beispiel</em>}</span>
          </div>
          <span className="rb-status-pill" style={{ background: s.color }}>{s.label}</span>
        </div>
        <div className="rb-strip-mid">
          {a ? (
            <>
              <div className="rb-grp">
                <span className="rb-grp-name">{a.label || "Gruppe"}</span>
                <span className="rb-grp-meta">{a.guests} {a.guests === 1 ? "Gast" : "Gäste"}</span>
              </div>
              {ac.status === "luft" ? (
                <div className="rb-air"><Clock size={14} /> {a.takeoffTs ? elapsed(a.takeoffTs) : "0:00"} unterwegs</div>
              ) : (
                <div className="rb-wbline">
                  <div className="rb-bar">
                    <div className="rb-bar-fill" style={{ width: Math.min(100, pct) + "%", background: wColor(pct) }} />
                    <span className="rb-bar-label" style={{ color: wColor(pct) }}>{a.totalKg} / {a.mtow} kg</span>
                  </div>
                  <span className="rb-cgchip" style={{ color: STATUS.frei.color, borderColor: STATUS.frei.color + "55" }}>
                    <Check size={11} /> CG {a.cg != null ? a.cg.toFixed(2) : "ok"}
                  </span>
                </div>
              )}
            </>
          ) : <div className="rb-empty">Kein aktiver Flug</div>}
        </div>
        <div className="rb-strip-foot">
          {ac.status !== "aus" && (() => {
            const now = Date.now();
            const ab = activeBlock(ac, now);
            if (ab) return <span className="rb-slot" style={{ color: RED, borderColor: RED + "66" }}><Power size={11} /> gesperrt bis {fmtHM(ab.e)}</span>;
            const slot = nextSlotMs(ac, now);
            const min = Math.round((slot - now) / 60000);
            const free = ac.status === "frei" && !ac.backlog.length;
            const col = free ? STATUS.frei.color : AMBER;
            return (
              <span className="rb-slot" style={{ color: col, borderColor: col + "55" }}>
                <Clock size={11} /> {free ? "jetzt frei" : `frei ab ${fmtHM(slot)}`}{!free && min > 0 && <em> ·{min}′</em>}
              </span>
            );
          })()}
          {(() => { const ub = upcomingBlock(ac, Date.now()); return ub ? <span className="rb-blocktag"><Power size={10} /> {fmtHM(ub.s)}–{fmtHM(ub.e)}</span> : null; })()}
          {ac.backlog.length > 0 && (
            <span className="rb-backlog-tag" style={{ color: AMBER, borderColor: AMBER + "66" }}>
              Backlog {ac.backlog.length}
            </span>
          )}
          <span className="rb-open-hint">Details <ChevronRight size={13} /></span>
        </div>
      </button>
      <button className="rb-action" style={{ background: s.color }} onClick={onPrimary}>
        <ActionIcon size={18} strokeWidth={2.4} /><span>{actionLabel}</span>
      </button>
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
/*  Booking modal – auto-filter by guest weights                      */
/* ================================================================== */
function BookingModal({ fleet, preselect, onClose, onStartNow, onBacklog }) {
  const maxCap = Math.max(1, ...fleet.map(capOf));
  const [guests, setGuests] = useState(1);
  const [label, setLabel] = useState("");
  const [weights, setWeights] = useState(Array(maxCap).fill(""));
  const [acId, setAcId] = useState(null);
  const [duration, setDuration] = useState(20);
  const [returnTime, setReturnTime] = useState(addMin(nowHM(), 30));

  const w = weights.slice(0, guests).map(Number);
  const allWeights = w.length === guests && w.every((x) => x > 0);
  const total = w.reduce((a, b) => a + (b || 0), 0);
  const nowMs = Date.now();

  // evaluate every aircraft
  const evals = fleet.map((ac) => ({ ac, ev: allWeights ? evaluateWB(ac.wb, w) : { state: capOf(ac) >= guests ? "pending" : "cap" } }));
  const possible = evals
    .filter((e) => e.ev.state === "ok" && e.ac.status !== "aus")
    .sort((a, b) => nextSlotMs(a.ac, nowMs) - nextSlotMs(b.ac, nowMs)); // schnellster Slot zuerst
  const excluded = evals
    .filter((e) => e.ev.state !== "pending" && !(e.ev.state === "ok" && e.ac.status !== "aus"))
    .map((e) => ({ ...e, why: e.ac.status === "aus" ? "außer Betrieb" : null }));

  // keep selection valid
  useEffect(() => { if (acId && !possible.find((e) => e.ac.id === acId)) setAcId(null); }, [guests, weights.join(",")]); // eslint-disable-line
  // Rückkehrzeit-Vorschlag = nächster Slot des gewählten Fliegers
  useEffect(() => {
    const c = possible.find((e) => e.ac.id === acId);
    if (c) setReturnTime(fmtHM(nextSlotMs(c.ac, Date.now())));
  }, [acId]); // eslint-disable-line

  const chosen = possible.find((e) => e.ac.id === acId);
  const chosenFree = chosen && chosen.ac.status === "frei" && !chosen.ac.active && !activeBlock(chosen.ac, Date.now());

  const makeGroup = () => {
    const e = chosen.ev;
    return {
      id: uid(), label: label.trim(), guests, weights: w, totalKg: Math.round(e.totalW),
      cg: e.cg, mtow: num(chosen.ac.wb.mtow), cgFwd: num(chosen.ac.wb.cgFwd), cgAft: num(chosen.ac.wb.cgAft),
      unit: chosen.ac.wb.unit || "m", seating: e.seating, durationMin: duration, returnTime, takeoffTs: undefined,
    };
  };

  const reason = (st) => ({ cap: "Kapazität", weight: "Übergewicht", cg: "Schwerpunkt", incomplete: "W&B fehlt" }[st] || st);

  return (
    <Modal onClose={onClose} title="Neue Buchung" wide>
      <div className="rb-form">
        <div className="rb-split">
          <div className="rb-field">
            <label>Name / Ticket (optional)</label>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="z. B. Müller od. #142" />
          </div>
          <div className="rb-field">
            <label>Anzahl Gäste</label>
            <div className="rb-seg">
              {Array.from({ length: maxCap }, (_, i) => i + 1).map((n) => (
                <button key={n} className={n === guests ? "on" : ""} onClick={() => { setGuests(n); setAcId(null); }}>{n}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="rb-field">
          <label>Gewicht je Gast (kg)</label>
          <div className="rb-weights">
            {Array.from({ length: guests }, (_, i) => (
              <input key={i} type="number" inputMode="numeric" min="1" placeholder={`Gast ${i + 1}`}
                value={weights[i] || ""} onChange={(e) => { const a = [...weights]; a[i] = e.target.value; setWeights(a); }} />
            ))}
            <span className="rb-total">Σ {total || 0} kg</span>
          </div>
        </div>

        <div className="rb-field">
          <label>{allWeights ? `Mögliche Flieger (${possible.length}) · nach nächstem Slot` : "Mögliche Flieger"}</label>
          {!allWeights && <div className="rb-empty2">Gewichte aller Gäste eingeben → Flieger werden automatisch nach Masse & Schwerpunkt gefiltert.</div>}
          {allWeights && possible.length === 0 && <div className="rb-empty2" style={{ color: RED }}>Kein Flieger nimmt diese Beladung. Gewichte prüfen oder Gruppe aufteilen.</div>}
          {allWeights && (
            <div className="rb-ac-list">
              {possible.map(({ ac, ev }) => {
                const pct = wPct(ev.totalW, num(ac.wb.mtow));
                const free = ac.status === "frei" && !ac.active;
                const slot = nextSlotMs(ac, nowMs);
                const min = Math.round((slot - nowMs) / 60000);
                const ab = activeBlock(ac, nowMs);
                const slotFree = ac.status === "frei" && !ac.backlog.length && !ab;
                return (
                  <button key={ac.id} className={"rb-ac-opt" + (ac.id === acId ? " sel" : "")} onClick={() => setAcId(ac.id)}>
                    <div className="rb-ac-opt-top">
                      <span className="rb-ac-reg">{ac.reg}</span>
                      <span className="rb-ac-slot" style={{ color: ab ? RED : slotFree ? STATUS.frei.color : AMBER }}>
                        <Clock size={11} /> {ab ? `gesperrt bis ${fmtHM(ab.e)}` : slotFree ? "jetzt frei" : `${fmtHM(slot)} ·${min}′`}
                      </span>
                    </div>
                    <span className="rb-ac-type">{ac.type} · {STATUS[ac.status].label.toLowerCase()}</span>
                    <div className="rb-ac-wb">
                      <span><Scale size={11} /> {Math.round(ev.totalW)}/{ac.wb.mtow} kg ({Math.round(pct)}%)</span>
                      <span><Gauge size={11} /> CG {ev.cg.toFixed(2)} <em>({num(ac.wb.cgFwd).toFixed(2)}–{num(ac.wb.cgAft).toFixed(2)})</em></span>
                    </div>
                    {!free && <span className="rb-ac-busy">nur Backlog möglich</span>}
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
        </div>

        {chosen && (
          <div className="rb-seating">
            <span className="rb-seating-h">Vorgeschlagene Sitzverteilung · {chosen.ac.reg}</span>
            <div className="rb-seating-rows">
              {chosen.ev.seating.map((s, i) => (
                <span key={i} className="rb-seat-row"><b>{s.seat}</b> ← Gast {i + 1} ({s.weight} kg)</span>
              ))}
            </div>
            <span className="rb-seating-cg">Gesamtmasse {Math.round(chosen.ev.totalW)} kg · CG {chosen.ev.cg.toFixed(2)} {chosen.ac.wb.unit} (Reserve {chosen.ev.marginFwd.toFixed(2)} / {chosen.ev.marginAft.toFixed(2)})</span>
          </div>
        )}

        <div className="rb-split">
          <div className="rb-field"><label>Flugdauer (min)</label>
            <input type="number" min="5" value={duration} onChange={(e) => setDuration(Number(e.target.value) || 20)} /></div>
          <div className="rb-field"><label>Rückkehr-Zeit (Backlog)</label>
            <input type="time" value={returnTime} onChange={(e) => setReturnTime(e.target.value)} /></div>
        </div>
        <p className="rb-hint">Planungshilfe – verbindlich ist der offizielle Beladeplan nach POH. Der Pilot entscheidet. (Vereinfachte CG-Hülle: vordere/hintere Grenze konstant; Pilot & Sprit als Standardwerte je Flieger.)</p>
      </div>

      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onClose}>Abbrechen</button>
        <button className="rb-secondary" disabled={!chosen} onClick={() => onBacklog(acId, makeGroup())}><Clock size={16} /> In Backlog ({returnTime})</button>
        <button className="rb-go" disabled={!chosen || !chosenFree} title={chosen && !chosenFree ? "Flieger nicht frei – nur Backlog" : ""} onClick={() => onStartNow(acId, makeGroup())}><ArrowRight size={16} /> Direkt: Briefing</button>
      </div>
    </Modal>
  );
}

/* ================================================================== */
/*  Detail modal                                                      */
/* ================================================================== */
function DetailModal({ ac, onClose, onTakeoff, onLand, onCancel, onPull, onRemove, onToggleAus, onAdd, onAddBlock, onRemoveBlock }) {
  const s = STATUS[ac.status];
  const a = ac.active;
  const ranges = blockRanges(ac, Date.now());
  const [bStart, setBStart] = useState(addMin(nowHM(), 5));
  const [bEnd, setBEnd] = useState(addMin(nowHM(), 25));
  const [bReason, setBReason] = useState("");
  const addBlk = () => { if (hmToMs(bEnd, Date.now()) > hmToMs(bStart, Date.now())) { onAddBlock({ start: bStart, end: bEnd, reason: bReason.trim() }); setBReason(""); } };
  return (
    <Modal onClose={onClose} title={`${ac.reg} · ${ac.type}`} accent={s.color}>
      <div className="rb-detail-status" style={{ background: s.soft, borderColor: s.color + "55" }}>
        <span className="rb-status-pill" style={{ background: s.color }}>{s.label}</span>
        <span className="rb-cap">{capOf(ac)} {capOf(ac) === 1 ? "Gast" : "Gäste"} · MTOW {ac.wb?.mtow} kg · Zuladung ~{Math.round(usefulForGuests(ac.wb))} kg · Umlauf {ac.cycleMin || 40} min</span>
        {ac.status !== "aus" && (() => { const n = Date.now(); const sl = nextSlotMs(ac, n); const free = ac.status === "frei" && !ac.backlog.length;
          return <span className="rb-slot" style={{ color: free ? STATUS.frei.color : AMBER, borderColor: (free ? STATUS.frei.color : AMBER) + "55", marginLeft: "auto" }}><Clock size={11} /> {free ? "jetzt frei" : `frei ab ${fmtHM(sl)}`}</span>; })()}
      </div>

      <div className="rb-block">
        <h4>Aktiver Flug</h4>
        {a ? (
          <div className="rb-active-card">
            <div className="rb-active-head">
              <span className="rb-grp-name">{a.label || "Gruppe"}</span>
              <span className="rb-grp-meta">{a.guests} {a.guests === 1 ? "Gast" : "Gäste"} · {a.totalKg} kg · CG {a.cg != null ? a.cg.toFixed(2) : "–"} · {a.durationMin} min</span>
            </div>
            {a.seating && <div className="rb-seating-rows tight">{a.seating.map((x, i) => <span key={i} className="rb-seat-row"><b>{x.seat}</b> ← {x.weight} kg</span>)}</div>}
            {ac.status === "luft" && a.takeoffTs && <div className="rb-air" style={{ marginTop: 8 }}><Clock size={14} /> {elapsed(a.takeoffTs)} unterwegs</div>}
            <div className="rb-detail-actions">
              {ac.status === "briefing" && (<><button className="rb-go" onClick={onTakeoff}><Plane size={16} /> Gestartet</button><button className="rb-ghost" onClick={() => onCancel(true)}>Zurück in Backlog</button></>)}
              {ac.status === "luft" && <button className="rb-go" onClick={onLand}><RotateCcw size={16} /> Gelandet · frei</button>}
            </div>
          </div>
        ) : <div className="rb-empty2">Kein aktiver Flug.</div>}
      </div>

      <div className="rb-block">
        <div className="rb-block-head"><h4>Backlog ({ac.backlog.length})</h4><button className="rb-mini" onClick={onAdd}><Plus size={14} /> Buchung</button></div>
        {ac.backlog.length === 0 && <div className="rb-empty2">Keine wartenden Gruppen.</div>}
        {ac.backlog.map((g) => (
          <div key={g.id} className="rb-bl-row">
            <div className="rb-bl-info"><span className="rb-grp-name">{g.label || "Gruppe"}</span><span className="rb-grp-meta">{g.guests} · {g.totalKg} kg{g.returnTime && <> · zurück {g.returnTime}</>}</span></div>
            <div className="rb-bl-act">
              <button className="rb-mini go" disabled={ac.status !== "frei"} title={ac.status !== "frei" ? "Flieger erst frei machen" : ""} onClick={() => onPull(g.id)}>Briefing <ArrowRight size={13} /></button>
              <button className="rb-mini danger" onClick={() => onRemove(g.id)}><Trash2 size={14} /></button>
            </div>
          </div>
        ))}
      </div>

      <div className="rb-block">
        <h4>Sperrzeiten</h4>
        {ranges.length === 0 && <div className="rb-empty2">Keine Sperrzeiten. Flieger ist nach Umlauf-Logik verfügbar.</div>}
        {ranges.map((b) => {
          const isNow = Date.now() >= b.s && Date.now() < b.e;
          return (
            <div key={b.id} className="rb-bl-row" style={isNow ? { borderColor: RED + "66" } : undefined}>
              <div className="rb-bl-info">
                <span className="rb-grp-name" style={{ color: isNow ? RED : undefined }}>{fmtHM(b.s)}–{fmtHM(b.e)}{isNow && " · aktiv"}</span>
                <span className="rb-grp-meta">{b.reason || "gesperrt"}</span>
              </div>
              <div className="rb-bl-act"><button className="rb-mini danger" onClick={() => onRemoveBlock(b.id)}><Trash2 size={14} /></button></div>
            </div>
          );
        })}
        <div className="rb-blockform">
          <input type="time" value={bStart} onChange={(e) => setBStart(e.target.value)} />
          <span className="rb-dash">–</span>
          <input type="time" value={bEnd} onChange={(e) => setBEnd(e.target.value)} />
          <input className="rb-block-reason" value={bReason} onChange={(e) => setBReason(e.target.value)} placeholder="Grund (z. B. Tankstopp)" />
          <button className="rb-mini go" onClick={addBlk}><Plus size={14} /> Sperren</button>
        </div>
      </div>

      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onToggleAus} disabled={!!a && ac.status !== "aus"}><Power size={15} /> {ac.status === "aus" ? "In Betrieb" : "Außer Betrieb"}</button>
        <button className="rb-secondary" onClick={onClose}>Schließen</button>
      </div>
    </Modal>
  );
}

/* ================================================================== */
/*  Fleet modal (list + W&B editor)                                   */
/* ================================================================== */
function FleetModal({ fleet, onClose, onSaveAircraft, onCreateAircraft, onRemoveAircraft, onReset }) {
  const [editId, setEditId] = useState(null);
  const editing = editId ? fleet.find((a) => a.id === editId) : null;

  const save = (ac) => { onSaveAircraft(ac); setEditId(null); };
  const create = () => {
    const ac = { id: uid(), reg: "D-", type: "Neuer Typ", status: "frei", active: null, backlog: [], example: false, cycleMin: 40, cycleStartTs: null, blocks: [],
      wb: { mtow: 1000, emptyW: 700, emptyArm: 1.0, pilotW: 85, pilotArm: 0.95, fuelW: 45, fuelArm: 1.15, seats: [seat("Vorne re", 0.95)], cgFwd: 0.85, cgAft: 1.20, unit: "m" } };
    onCreateAircraft(ac); setEditId(ac.id);
  };
  const remove = (id) => { if (confirm("Flieger löschen?")) onRemoveAircraft(id); };
  const reset = () => { if (confirm("Auf Beispiel-Flotte zurücksetzen? Alle Buchungen gehen verloren.")) { onReset(); setEditId(null); } };

  if (editing) return <WBEditor ac={editing} onCancel={() => setEditId(null)} onSave={save} />;

  return (
    <Modal onClose={onClose} title="Flotte & Weight-and-Balance" wide>
      <p className="rb-hint" style={{ marginTop: 0 }}>Pro Flieger die echten W&B-Werte aus POH / Wägebericht hinterlegen. Die Buchung filtert dann automatisch nach Gästegewicht.</p>
      <div className="rb-fleet-list">
        {fleet.map((a) => {
          const ok = wbComplete(a.wb);
          return (
            <div key={a.id} className="rb-fleet-row">
              <button className="rb-fleet-main" onClick={() => setEditId(a.id)}>
                <span className="rb-fleet-reg">{a.reg}</span>
                <span className="rb-fleet-type">{a.type} · {capOf(a)} {capOf(a) === 1 ? "Gast" : "Gäste"}</span>
                <span className="rb-fleet-wb" style={{ color: ok ? STATUS.frei.color : AMBER }}>
                  {ok ? <><Check size={12} /> W&B {a.wb.mtow}kg / Zul. ~{Math.round(usefulForGuests(a.wb))}kg</> : <><AlertTriangle size={12} /> W&B unvollständig</>}
                  {a.example && <em className="rb-ex"> · Beispiel</em>}
                </span>
              </button>
              <button className="rb-mini danger" onClick={() => remove(a.id)}><Trash2 size={15} /></button>
            </div>
          );
        })}
      </div>
      <div className="rb-modal-foot">
        <button className="rb-ghost danger-text" onClick={reset}><RotateCcw size={15} /> Zurücksetzen</button>
        <button className="rb-secondary" onClick={create}><Plus size={15} /> Flieger anlegen</button>
        <button className="rb-go" onClick={onClose}>Fertig</button>
      </div>
    </Modal>
  );
}

function WBEditor({ ac, onCancel, onSave }) {
  const [d, setD] = useState(JSON.parse(JSON.stringify(ac)));
  const set = (k, v) => setD({ ...d, [k]: v });
  const setW = (k, v) => setD({ ...d, wb: { ...d.wb, [k]: v } });
  const setSeat = (i, k, v) => { const seats = d.wb.seats.map((s, j) => (j === i ? { ...s, [k]: v } : s)); setD({ ...d, wb: { ...d.wb, seats } }); };
  const addSeat = () => setD({ ...d, wb: { ...d.wb, seats: [...d.wb.seats, seat("Sitz", 1.0)] } });
  const delSeat = (i) => setD({ ...d, wb: { ...d.wb, seats: d.wb.seats.filter((_, j) => j !== i) } });

  const norm = () => ({ ...d, example: false, cycleMin: num(d.cycleMin) || 40, wb: { ...d.wb,
    mtow: num(d.wb.mtow), emptyW: num(d.wb.emptyW), emptyArm: num(d.wb.emptyArm),
    pilotW: num(d.wb.pilotW), pilotArm: num(d.wb.pilotArm), fuelW: num(d.wb.fuelW), fuelArm: num(d.wb.fuelArm),
    cgFwd: num(d.wb.cgFwd), cgAft: num(d.wb.cgAft),
    seats: d.wb.seats.map((s) => ({ ...s, arm: num(s.arm) })) } });

  const useful = Math.round(usefulForGuests(d.wb));
  const ok = wbComplete(norm().wb);
  const unit = d.wb.unit || "m";

  return (
    <Modal onClose={onCancel} title={`W&B · ${d.reg || "Flieger"}`} wide accent="#22D3EE">
      <div className="rb-form">
        <div className="rb-split">
          <div className="rb-field"><label>Kennzeichen</label><input value={d.reg} onChange={(e) => set("reg", e.target.value)} /></div>
          <div className="rb-field"><label>Typ</label><input value={d.type} onChange={(e) => set("type", e.target.value)} /></div>
        </div>
        <div className="rb-field" style={{ maxWidth: 220 }}>
          <label>Umlaufzeit / Slot (min)</label>
          <input type="number" min="5" value={d.cycleMin ?? 40} onChange={(e) => set("cycleMin", e.target.value)} />
        </div>

        <div className="rb-section-h"><Scale size={14} /> Massen & Hebelarme <em>(Arm in {unit}, gemäß POH-Datum)</em></div>
        <div className="rb-grid3">
          <Num label={`MTOW (kg)`} v={d.wb.mtow} set={(v) => setW("mtow", v)} />
          <div />
          <Unit v={unit} set={(v) => setW("unit", v)} />
          <Num label="Leermasse (kg)" v={d.wb.emptyW} set={(v) => setW("emptyW", v)} />
          <Num label={`Leer-Arm`} v={d.wb.emptyArm} set={(v) => setW("emptyArm", v)} step="0.01" />
          <div />
          <Num label="Pilot (kg)" v={d.wb.pilotW} set={(v) => setW("pilotW", v)} />
          <Num label="Pilot-Arm" v={d.wb.pilotArm} set={(v) => setW("pilotArm", v)} step="0.01" />
          <div />
          <Num label="Sprit (kg)" v={d.wb.fuelW} set={(v) => setW("fuelW", v)} />
          <Num label="Sprit-Arm" v={d.wb.fuelArm} set={(v) => setW("fuelArm", v)} step="0.01" />
          <div />
        </div>
        <p className="rb-hint" style={{ margin: "2px 0 0" }}>Pilot + Sprit als Standard-Beladung für den Rundflugbetrieb. Freie Zuladung für Gäste: <b style={{ color: useful > 0 ? STATUS.frei.color : RED }}>~{useful} kg</b></p>

        <div className="rb-section-h"><Users size={14} /> Gastsitze <em>(Anzahl = Kapazität)</em></div>
        <div className="rb-seats-edit">
          {d.wb.seats.map((s, i) => (
            <div key={s.id} className="rb-seat-edit">
              <input className="rb-seat-name" value={s.name} onChange={(e) => setSeat(i, "name", e.target.value)} placeholder="Sitzname" />
              <input className="rb-seat-arm" type="number" step="0.01" value={s.arm} onChange={(e) => setSeat(i, "arm", e.target.value)} placeholder={`Arm (${unit})`} />
              <button className="rb-mini danger" disabled={d.wb.seats.length <= 1} onClick={() => delSeat(i)}><Trash2 size={14} /></button>
            </div>
          ))}
          <button className="rb-mini" onClick={addSeat}><Plus size={14} /> Sitz</button>
        </div>

        <div className="rb-section-h"><Gauge size={14} /> Schwerpunkt-Grenzen</div>
        <div className="rb-split">
          <Num label={`CG vorne (${unit})`} v={d.wb.cgFwd} set={(v) => setW("cgFwd", v)} step="0.01" />
          <Num label={`CG hinten (${unit})`} v={d.wb.cgAft} set={(v) => setW("cgAft", v)} step="0.01" />
        </div>
        {!ok && <p className="rb-hint" style={{ color: AMBER }}><AlertTriangle size={12} style={{ verticalAlign: -2 }} /> Werte unvollständig oder CG vorne ≥ hinten – Flieger wird beim Buchen nicht geprüft.</p>}
      </div>

      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onCancel}>Abbrechen</button>
        <button className="rb-go" onClick={() => onSave(norm())}><Check size={16} /> Speichern</button>
      </div>
    </Modal>
  );
}

function Num({ label, v, set, step }) {
  return (<div className="rb-field"><label>{label}</label><input type="number" step={step || "1"} value={v} onChange={(e) => set(e.target.value)} /></div>);
}
function Unit({ v, set }) {
  return (<div className="rb-field"><label>Einheit Arm</label>
    <div className="rb-seg small">{["m", "mm", "in"].map((u) => <button key={u} className={u === v ? "on" : ""} onClick={() => set(u)}>{u}</button>)}</div></div>);
}

/* ================================================================== */
/*  Modal shell                                                       */
/* ================================================================== */
function Modal({ title, children, onClose, wide, accent }) {
  useEffect(() => { const k = (e) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="rb-backdrop" onClick={onClose}>
      <div className={"rb-modal" + (wide ? " wide" : "")} onClick={(e) => e.stopPropagation()}>
        <div className="rb-modal-head" style={accent ? { borderColor: accent + "55" } : undefined}><h3>{title}</h3><button className="rb-icon-btn" onClick={onClose}><X size={20} /></button></div>
        <div className="rb-modal-scroll">{children}</div>
      </div>
    </div>
  );
}

/* ================================================================== */
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap');
.rb-root{--bg:#0C1116;--panel:#141C24;--raised:#1B2630;--line:#293643;--txt:#E9F0F5;--txt2:#8DA0B0;--txt3:#5E7384;
  font-family:'Inter',system-ui,sans-serif;background:radial-gradient(1200px 600px at 80% -10%,rgba(34,211,238,.06),transparent 60%),var(--bg);
  color:var(--txt);min-height:100vh;width:100%;-webkit-font-smoothing:antialiased;box-sizing:border-box;}
.rb-root *{box-sizing:border-box;}
.rb-loading{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;height:100vh;color:var(--txt2);}
.rb-header{display:flex;align-items:center;gap:20px;flex-wrap:wrap;padding:16px 22px;border-bottom:1px solid var(--line);
  background:linear-gradient(180deg,var(--panel),rgba(20,28,36,.6));position:sticky;top:0;z-index:20;backdrop-filter:blur(8px);}
.rb-brand{display:flex;align-items:center;gap:12px;}
.rb-brand-mark{width:42px;height:42px;border-radius:11px;display:grid;place-items:center;background:linear-gradient(145deg,#22D3EE,#3B82F6);color:#06202b;box-shadow:0 4px 14px rgba(34,211,238,.3);}
.rb-brand h1{font-family:'Oswald';font-weight:700;font-size:21px;letter-spacing:.04em;margin:0;text-transform:uppercase;}
.rb-brand p{margin:1px 0 0;font-size:12px;color:var(--txt2);letter-spacing:.06em;}
.rb-stats{display:flex;gap:8px;flex-wrap:wrap;margin-left:6px;}
.rb-stat{display:flex;align-items:center;gap:8px;background:var(--raised);border:1px solid var(--line);border-radius:10px;padding:7px 12px;}
.rb-stat-dot{width:9px;height:9px;border-radius:50%;box-shadow:0 0 8px currentColor;}
.rb-stat-val{font-family:'JetBrains Mono';font-weight:700;font-size:17px;line-height:1;}
.rb-stat-lbl{font-size:11px;color:var(--txt2);letter-spacing:.03em;}
.rb-stat-lbl em{color:var(--txt3);font-style:normal;}
.rb-actions{display:flex;gap:10px;margin-left:auto;align-items:center;}
.rb-conn{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:700;border:1px solid;border-radius:9px;padding:8px 11px;font-family:'JetBrains Mono';}
.rb-conn-lbl{letter-spacing:.02em;}
@media (max-width:760px){ .rb-conn-lbl{display:none;} }
.rb-icon-btn{background:var(--raised);border:1px solid var(--line);color:var(--txt2);width:42px;height:42px;border-radius:10px;display:grid;place-items:center;cursor:pointer;transition:.15s;}
.rb-icon-btn:hover{color:var(--txt);border-color:var(--txt3);}
.rb-primary{display:flex;align-items:center;gap:8px;font-family:'Oswald';font-weight:600;letter-spacing:.04em;text-transform:uppercase;font-size:14px;color:#06202b;cursor:pointer;background:linear-gradient(145deg,#2DD46A,#22C55E);border:none;border-radius:11px;padding:0 18px;height:42px;box-shadow:0 4px 14px rgba(45,212,106,.28);transition:.15s;}
.rb-primary:hover{filter:brightness(1.08);}
.rb-grid{display:grid;gap:14px;padding:18px 22px;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));}
.rb-strip{display:flex;border:1px solid;border-radius:14px;overflow:hidden;min-height:150px;transition:.15s;}
.rb-bay{width:8px;flex:0 0 8px;}
.rb-strip-body{flex:1;text-align:left;background:transparent;border:none;color:inherit;cursor:pointer;padding:13px 15px;display:flex;flex-direction:column;gap:9px;min-width:0;}
.rb-strip-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;}
.rb-reg-wrap{display:flex;flex-direction:column;min-width:0;}
.rb-reg{font-family:'Oswald';font-weight:700;font-size:25px;letter-spacing:.06em;line-height:1;}
.rb-type{font-size:12px;color:var(--txt2);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.rb-ex{color:var(--txt3);font-style:normal;}
.rb-status-pill{font-family:'Oswald';font-weight:700;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#0A1015;padding:5px 10px;border-radius:7px;white-space:nowrap;flex:0 0 auto;}
.rb-strip-mid{min-height:38px;}
.rb-grp{display:flex;align-items:baseline;gap:9px;flex-wrap:wrap;}
.rb-grp-name{font-weight:700;font-size:15px;}
.rb-grp-meta{font-family:'JetBrains Mono';font-size:12px;color:var(--txt2);}
.rb-empty{color:var(--txt3);font-size:13px;font-style:italic;padding-top:5px;}
.rb-air{display:flex;align-items:center;gap:6px;font-family:'JetBrains Mono';font-size:13px;color:var(--txt);margin-top:5px;}
.rb-wbline{display:flex;align-items:center;gap:8px;margin-top:6px;}
.rb-bar{position:relative;height:18px;background:rgba(255,255,255,.06);border-radius:6px;overflow:hidden;flex:1;}
.rb-bar.small{height:16px;}
.rb-bar-fill{position:absolute;left:0;top:0;bottom:0;border-radius:6px;transition:width .3s;}
.rb-bar-label{position:absolute;right:8px;top:50%;transform:translateY(-50%);font-family:'JetBrains Mono';font-size:11px;font-weight:700;}
.rb-cgchip{display:inline-flex;align-items:center;gap:3px;font-family:'JetBrains Mono';font-size:11px;font-weight:700;border:1px solid;border-radius:6px;padding:3px 7px;flex:0 0 auto;}
.rb-strip-foot{display:flex;align-items:center;gap:10px;margin-top:auto;}
.rb-backlog-tag{font-size:11px;font-weight:600;border:1px solid;border-radius:6px;padding:3px 8px;}
.rb-slot{display:inline-flex;align-items:center;gap:4px;font-family:'JetBrains Mono';font-size:11px;font-weight:700;border:1px solid;border-radius:6px;padding:3px 8px;}
.rb-slot em{font-style:normal;opacity:.75;}
.rb-ac-slot{display:inline-flex;align-items:center;gap:4px;font-family:'JetBrains Mono';font-size:11px;font-weight:700;}
.rb-blocktag{display:inline-flex;align-items:center;gap:3px;font-family:'JetBrains Mono';font-size:10.5px;font-weight:700;color:#F0506E;border:1px solid rgba(240,80,110,.4);border-radius:6px;padding:3px 7px;}
.rb-blockform{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-top:9px;}
.rb-blockform input[type=time]{width:auto;flex:0 0 auto;}
.rb-block-reason{flex:1;min-width:140px;}
.rb-dash{color:var(--txt3);}
.rb-open-hint{margin-left:auto;display:flex;align-items:center;gap:2px;font-size:11px;color:var(--txt3);}
.rb-action{flex:0 0 116px;border:none;cursor:pointer;color:#0A1015;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;font-family:'Oswald';font-weight:700;font-size:13px;letter-spacing:.05em;text-transform:uppercase;transition:.12s;}
.rb-action:hover{filter:brightness(1.1);}.rb-action:active{filter:brightness(.92);}
.rb-action span{padding:0 6px;text-align:center;line-height:1.1;}
.rb-legend{padding:10px 22px 26px;font-size:12.5px;color:var(--txt2);line-height:1.5;}
.rb-legend u{text-decoration-color:var(--txt3);}
.rb-backdrop{position:fixed;inset:0;background:rgba(6,10,14,.72);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:18px;z-index:50;}
.rb-modal{background:var(--panel);border:1px solid var(--line);border-radius:18px;width:100%;max-width:480px;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 24px 70px rgba(0,0,0,.5);}
.rb-modal.wide{max-width:640px;}
.rb-modal-head{display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--line);}
.rb-modal-head h3{margin:0;font-family:'Oswald';font-weight:600;font-size:18px;letter-spacing:.03em;}
.rb-modal-scroll{padding:18px 20px;overflow-y:auto;}
.rb-modal-foot{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;padding:14px 20px;border-top:1px solid var(--line);background:rgba(0,0,0,.15);border-radius:0 0 18px 18px;}
.rb-form{display:flex;flex-direction:column;gap:15px;}
.rb-field{display:flex;flex-direction:column;gap:7px;}
.rb-field>label{font-size:12px;font-weight:600;color:var(--txt2);letter-spacing:.03em;text-transform:uppercase;}
.rb-root input{background:var(--bg);border:1px solid var(--line);color:var(--txt);border-radius:9px;padding:11px 12px;font-size:15px;font-family:inherit;outline:none;transition:.15s;width:100%;}
.rb-root input:focus{border-color:#22D3EE;box-shadow:0 0 0 3px rgba(34,211,238,.15);}
.rb-hint{font-size:11.5px;color:var(--txt3);line-height:1.5;margin:2px 0 0;}
.rb-seg{display:flex;gap:8px;}
.rb-seg.small button{padding:9px;font-size:13px;}
.rb-seg button{flex:1;background:var(--bg);border:1px solid var(--line);color:var(--txt2);border-radius:9px;padding:11px;font-size:16px;font-weight:700;font-family:'JetBrains Mono';cursor:pointer;transition:.12s;}
.rb-seg button.on{background:#22D3EE;border-color:#22D3EE;color:#06202b;}
.rb-weights{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.rb-weights input{width:96px;}
.rb-total{font-family:'JetBrains Mono';font-weight:700;color:var(--txt);background:var(--raised);border:1px solid var(--line);border-radius:8px;padding:9px 12px;font-size:14px;}
.rb-split{display:grid;grid-template-columns:1fr 1fr;gap:14px;}
.rb-grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;}
.rb-ac-list{display:grid;grid-template-columns:1fr 1fr;gap:9px;}
.rb-ac-opt{background:var(--bg);border:1px solid var(--line);border-radius:11px;padding:11px 12px;text-align:left;cursor:pointer;transition:.12s;display:flex;flex-direction:column;gap:5px;color:inherit;}
.rb-ac-opt:hover{border-color:var(--txt3);}
.rb-ac-opt.sel{border-color:#22D3EE;box-shadow:0 0 0 2px rgba(34,211,238,.25);background:rgba(34,211,238,.06);}
.rb-ac-opt-top{display:flex;justify-content:space-between;align-items:center;gap:6px;}
.rb-ac-reg{font-family:'Oswald';font-weight:700;font-size:17px;letter-spacing:.04em;}
.rb-ac-state{font-size:10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;}
.rb-ac-type{font-size:11px;color:var(--txt2);}
.rb-ac-wb{display:flex;flex-direction:column;gap:3px;margin-top:2px;}
.rb-ac-wb span{display:inline-flex;align-items:center;gap:5px;font-family:'JetBrains Mono';font-size:11px;color:var(--txt);}
.rb-ac-wb em{color:var(--txt3);font-style:normal;}
.rb-ac-busy{font-size:10.5px;color:var(--txt3);font-style:italic;}
.rb-empty2{color:var(--txt3);font-size:13px;padding:11px;background:var(--bg);border-radius:9px;text-align:center;line-height:1.5;}
.rb-excluded{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:9px;}
.rb-excluded-h{font-size:11px;color:var(--txt3);text-transform:uppercase;letter-spacing:.04em;}
.rb-excluded-tag{font-size:11px;font-family:'JetBrains Mono';color:var(--txt2);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:3px 8px;}
.rb-excluded-tag em{color:var(--txt3);font-style:normal;margin-left:4px;}
.rb-seating{background:rgba(34,211,238,.06);border:1px solid rgba(34,211,238,.3);border-radius:11px;padding:12px 13px;display:flex;flex-direction:column;gap:7px;}
.rb-seating-h{font-size:11px;font-weight:700;color:#7fe9fb;text-transform:uppercase;letter-spacing:.04em;}
.rb-seating-rows{display:flex;flex-direction:column;gap:4px;}
.rb-seating-rows.tight{margin-top:8px;}
.rb-seat-row{font-size:13px;color:var(--txt);}
.rb-seat-row b{font-family:'Oswald';font-weight:600;letter-spacing:.02em;}
.rb-seating-cg{font-family:'JetBrains Mono';font-size:12px;color:var(--txt2);}
.rb-detail-status{display:flex;align-items:center;gap:12px;border:1px solid;border-radius:11px;padding:12px 14px;margin-bottom:16px;flex-wrap:wrap;}
.rb-cap{font-size:12.5px;color:var(--txt2);font-family:'JetBrains Mono';}
.rb-block{margin-bottom:18px;}
.rb-block h4{font-family:'Oswald';font-weight:600;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--txt2);margin:0 0 9px;}
.rb-block-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:9px;}
.rb-block-head h4{margin:0;}
.rb-active-card{background:var(--bg);border:1px solid var(--line);border-radius:11px;padding:13px;}
.rb-active-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;}
.rb-detail-actions{display:flex;gap:9px;flex-wrap:wrap;margin-top:11px;}
.rb-bl-row{display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:8px;}
.rb-bl-info{display:flex;flex-direction:column;gap:2px;min-width:0;}
.rb-bl-act{display:flex;gap:7px;flex:0 0 auto;}
.rb-mini{display:inline-flex;align-items:center;gap:4px;background:var(--raised);border:1px solid var(--line);color:var(--txt);border-radius:8px;padding:8px 10px;font-size:12.5px;font-weight:600;cursor:pointer;transition:.12s;}
.rb-mini:hover{filter:brightness(1.15);}
.rb-mini.go{background:rgba(34,211,238,.14);border-color:rgba(34,211,238,.4);color:#7fe9fb;}
.rb-mini.danger{color:#F0506E;border-color:rgba(240,80,110,.35);}
.rb-mini:disabled{opacity:.4;cursor:not-allowed;}
.rb-ghost,.rb-secondary,.rb-go{display:inline-flex;align-items:center;gap:7px;border-radius:10px;font-size:14px;font-weight:600;padding:11px 16px;cursor:pointer;font-family:'Inter';transition:.13s;border:1px solid transparent;}
.rb-ghost{background:transparent;border-color:var(--line);color:var(--txt2);}
.rb-ghost:hover{color:var(--txt);border-color:var(--txt3);}
.rb-ghost.danger-text{color:#F0506E;border-color:rgba(240,80,110,.4);}
.rb-secondary{background:var(--raised);border-color:var(--line);color:var(--txt);}
.rb-secondary:hover{filter:brightness(1.12);}
.rb-go{background:linear-gradient(145deg,#2DD46A,#22C55E);color:#06202b;box-shadow:0 3px 12px rgba(45,212,106,.25);}
.rb-go:hover{filter:brightness(1.07);}
.rb-go:disabled,.rb-secondary:disabled,.rb-ghost:disabled{opacity:.4;cursor:not-allowed;filter:none;}
.rb-section-h{display:flex;align-items:center;gap:7px;font-family:'Oswald';font-weight:600;font-size:13px;letter-spacing:.05em;text-transform:uppercase;color:#7fe9fb;border-top:1px solid var(--line);padding-top:14px;margin-top:3px;}
.rb-section-h em{color:var(--txt3);font-style:normal;font-family:'Inter';font-weight:400;font-size:11px;text-transform:none;letter-spacing:0;}
.rb-seats-edit{display:flex;flex-direction:column;gap:8px;}
.rb-seat-edit{display:flex;gap:8px;align-items:center;}
.rb-seat-name{flex:1;}
.rb-seat-arm{width:120px;}
.rb-fleet-list{display:flex;flex-direction:column;gap:8px;}
.rb-fleet-row{display:flex;align-items:center;gap:8px;}
.rb-fleet-main{flex:1;display:flex;flex-direction:column;gap:3px;background:var(--bg);border:1px solid var(--line);border-radius:11px;padding:11px 13px;cursor:pointer;text-align:left;color:inherit;transition:.12s;}
.rb-fleet-main:hover{border-color:var(--txt3);}
.rb-fleet-reg{font-family:'Oswald';font-weight:700;font-size:18px;letter-spacing:.04em;}
.rb-fleet-type{font-size:12px;color:var(--txt2);}
.rb-fleet-wb{display:inline-flex;align-items:center;gap:5px;font-family:'JetBrains Mono';font-size:11.5px;margin-top:2px;}
@media (max-width:760px){
  .rb-header{gap:12px;padding:13px 15px;}
  .rb-stats{order:3;width:100%;}
  .rb-grid{grid-template-columns:1fr;padding:14px 15px;}
  .rb-ac-list,.rb-grid3{grid-template-columns:1fr;}
  .rb-split{grid-template-columns:1fr;}
  .rb-action{flex-basis:104px;}
}
`;
