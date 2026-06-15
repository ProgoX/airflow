import React, { useState, useEffect, useRef, useCallback } from "react";
import { Plane, Plus, Settings, X, Clock, Users, Trash2, ArrowRight, Power, AlertTriangle,
  RotateCcw, ChevronRight, Check, Scale, Gauge, Wifi, WifiOff, UserPlus, ArrowLeftRight,
  Star, Shield, Eye, ShoppingCart, LogOut, Key, UserCog } from "lucide-react";
import { uid, seat, seedFleet, applyAction } from "./boardLogic.js";

/* ================================================================== *
 *  Rundflug-Dispatchboard · Open Airport Freiburg
 *  Browser-Client: rendert den zentralen Stand vom Server, schickt
 *  Aktionen per WebSocket. Optimistisches Anwenden lokal, Server bestätigt.
 * ================================================================== */

const STATUS = {
  frei:     { label: "FREI",           color: "#2DD46A", soft: "rgba(45,212,106,.13)" },
  briefing: { label: "BRIEFING",       color: "#22D3EE", soft: "rgba(34,211,238,.13)" },
  luft:     { label: "IN DER LUFT",    color: "#8B7CF6", soft: "rgba(139,124,246,.13)" },
  aus:      { label: "AUSSER BETRIEB", color: "#64748B", soft: "rgba(100,116,139,.13)" },
};
const AMBER = "#F5B544";
const RED = "#F0506E";

const ROLE_META = {
  admin:    { label: "Admin",    color: "#F0506E", Icon: Shield },
  dispatch: { label: "Dispatch", color: "#22D3EE", Icon: Plane },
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
const wColor = (pct) => (pct > 100 ? RED : pct >= 96 ? AMBER : STATUS.frei.color);
const fmtHM = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const hmToMs = (hm, baseNow) => { const [h, m] = (hm || "0:0").split(":").map(Number); const d = new Date(baseNow); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); };

function blockRanges(ac, nowMs) {
  return (ac.blocks || [])
    .map((b) => ({ id: b.id, reason: b.reason, s: hmToMs(b.start, nowMs), e: hmToMs(b.end, nowMs) }))
    .filter((b) => b.e > b.s && b.e > nowMs)
    .sort((a, b) => a.s - b.s);
}
const activeBlock = (ac, nowMs) => blockRanges(ac, nowMs).find((b) => nowMs >= b.s && nowMs < b.e) || null;
const upcomingBlock = (ac, nowMs) => blockRanges(ac, nowMs).find((b) => b.s > nowMs) || null;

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

/* ---- API helper ---- */
const apiToken = () => sessionStorage.getItem("rb_token") || "";
const apiFetch = (url, opts = {}) => fetch(url, {
  ...opts,
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiToken()}`, ...(opts.headers || {}) },
  body: opts.body ? JSON.stringify(opts.body) : undefined,
});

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
  return <span className="rb-clock">{time}</span>;
}

/* ================================================================== */
/*  Login-Seite                                                       */
/* ================================================================== */
function LoginPage({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true); setError("");
    try {
      const r = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await r.json();
      if (!r.ok) { setError(data.error || "Anmeldung fehlgeschlagen"); setLoading(false); return; }
      sessionStorage.setItem("rb_token", data.token);
      sessionStorage.setItem("rb_role", data.role);
      sessionStorage.setItem("rb_username", data.username);
      sessionStorage.setItem("rb_userId", data.userId);
      onLogin(data);
    } catch (_) { setError("Server nicht erreichbar"); setLoading(false); }
  };

  return (
    <div className="rb-root rb-login-bg">
      <style>{CSS}</style>
      <div className="rb-login-card">
        <div className="rb-login-brand">
          <div className="rb-brand-mark" style={{ width: 56, height: 56, borderRadius: 15, fontSize: 28 }}>
            <Plane size={28} strokeWidth={2} />
          </div>
          <h1 style={{ fontFamily: "'Oswald'", fontWeight: 700, fontSize: 26, margin: "10px 0 2px", textTransform: "uppercase", letterSpacing: ".05em" }}>Rundflug-Dispatch</h1>
          <p style={{ color: "var(--txt2)", fontSize: 13, margin: 0 }}>Open Airport Freiburg</p>
        </div>
        <form className="rb-login-form" onSubmit={submit}>
          <div className="rb-field">
            <label>Benutzername</label>
            <input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Benutzername" autoComplete="username" />
          </div>
          <div className="rb-field">
            <label>Passwort</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Passwort" autoComplete="current-password" />
          </div>
          {error && <div className="rb-login-error"><AlertTriangle size={14} /> {error}</div>}
          <button className="rb-go" style={{ width: "100%", justifyContent: "center", marginTop: 4 }} disabled={loading || !username || !password}>
            {loading ? "Anmelden …" : "Anmelden"}
          </button>
        </form>
      </div>
    </div>
  );
}

/* ================================================================== */
/*  User Management Modal (Admin only)                                */
/* ================================================================== */
function UserManagementModal({ currentUserId, onClose, onChangePassword }) {
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ username: "", password: "", role: "dispatch" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = () => apiFetch("/api/users").then((r) => r.json()).then((d) => Array.isArray(d) && setUsers(d));
  useEffect(() => { load(); }, []); // eslint-disable-line

  const create = async () => {
    if (!form.username || !form.password) { setError("Name und Passwort erforderlich"); return; }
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

  const changeRole = async (id, role) => {
    const r = await apiFetch(`/api/users/${id}/role`, { method: "PUT", body: { role } });
    const data = await r.json();
    if (!r.ok) { setError(data.error); return; }
    load();
  };

  const ROLES = ["admin", "dispatch", "kasse", "viewer"];
  const roleLabel = (r) => ROLE_META[r]?.label || r;

  return (
    <Modal onClose={onClose} title="Benutzerverwaltung" wide accent="#F0506E">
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
                  <span className="rb-grp-name">{u.username} {u.id === currentUserId && <em style={{ color: "#22D3EE", fontStyle: "normal", fontSize: 11 }}>· du</em>}</span>
                  <span className="rb-grp-meta" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="rb-role-pill" style={{ background: meta.color + "22", color: meta.color, border: `1px solid ${meta.color}55` }}>{meta.label}</span>
                    <span style={{ color: "var(--txt3)" }}>Erstellt: {new Date(u.createdAt).toLocaleDateString("de-DE")}</span>
                  </span>
                </div>
                <div className="rb-bl-act">
                  {/* Rolle ändern */}
                  <select className="rb-role-select" value={u.role}
                    onChange={(e) => changeRole(u.id, e.target.value)}
                    disabled={u.id === currentUserId}>
                    {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                  </select>
                  <button className="rb-mini" title="Passwort ändern" onClick={() => onChangePassword(u.id, u.username)}><Key size={14} /></button>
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
            <div className="rb-field"><label>Benutzername</label>
              <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="z. B. max.mueller" />
            </div>
            <div className="rb-field"><label>Passwort</label>
              <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="mind. 4 Zeichen" />
            </div>
          </div>
          <div className="rb-field" style={{ maxWidth: 220 }}><label>Rolle</label>
            <div className="rb-seg">
              {ROLES.map((r) => (
                <button key={r} className={form.role === r ? "on" : ""} onClick={() => setForm({ ...form, role: r })}>{roleLabel(r)}</button>
              ))}
            </div>
          </div>
          {error && <div className="rb-login-error" style={{ marginTop: 8 }}><AlertTriangle size={14} /> {error}</div>}
        </div>
      </div>
      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onClose}>Schließen</button>
        <button className="rb-go" disabled={loading || !form.username || !form.password} onClick={create}><Plus size={16} /> Anlegen</button>
      </div>
    </Modal>
  );
}

/* ================================================================== */
/*  Change Password Modal                                             */
/* ================================================================== */
function ChangePasswordModal({ userId, username, onClose }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const submit = async () => {
    if (pw !== pw2) { setError("Passwörter stimmen nicht überein"); return; }
    if (pw.length < 4) { setError("Mindestens 4 Zeichen"); return; }
    setError("");
    const r = await apiFetch(`/api/users/${userId}/password`, { method: "PUT", body: { newPassword: pw } });
    const data = await r.json();
    if (!r.ok) { setError(data.error || "Fehler"); return; }
    setDone(true);
  };

  return (
    <Modal onClose={onClose} title={`Passwort ändern · ${username}`} accent="#F5B544">
      {done ? (
        <div style={{ textAlign: "center", padding: "20px 0" }}>
          <Check size={32} style={{ color: STATUS.frei.color }} />
          <p style={{ marginTop: 12, color: "var(--txt2)" }}>Passwort erfolgreich geändert.</p>
          <button className="rb-go" style={{ marginTop: 16 }} onClick={onClose}>Fertig</button>
        </div>
      ) : (
        <>
          <div className="rb-form">
            <div className="rb-field"><label>Neues Passwort</label>
              <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="mind. 4 Zeichen" />
            </div>
            <div className="rb-field"><label>Wiederholen</label>
              <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="Passwort wiederholen" />
            </div>
            {error && <div className="rb-login-error"><AlertTriangle size={14} /> {error}</div>}
          </div>
          <div className="rb-modal-foot">
            <button className="rb-ghost" onClick={onClose}>Abbrechen</button>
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
export default function RundflugBoard() {
  const [fleet, setFleet] = useState(null);
  const [connected, setConnected] = useState(false);
  const [, setTick] = useState(0);

  // Auth
  const [authStatus, setAuthStatus] = useState("checking"); // 'checking'|'login'|'ready'
  const [role, setRole] = useState(null);
  const [username, setUsername] = useState(null);
  const [userId, setUserId] = useState(null);

  // Modals
  const [booking, setBooking] = useState(false);
  const [bookingFor, setBookingFor] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [showFleet, setShowFleet] = useState(false);
  const [showUsers, setShowUsers] = useState(false);
  const [changePwFor, setChangePwFor] = useState(null); // {userId, username}

  const wsRef = useRef(null);
  const queueRef = useRef([]);

  const canDispatch = role === "admin" || role === "dispatch";
  const canBook = canDispatch || role === "kasse";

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
      ws = new WebSocket(`${base}?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;
      ws.onopen = () => { setConnected(true); queueRef.current.forEach((a) => ws.send(JSON.stringify(a))); queueRef.current = []; };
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
          if (m.type === "state") {
            setFleet(m.fleet);
            if (m.role) { setRole(m.role); setUsername(m.username); setUserId(m.userId); }
            setAuthStatus("ready");
          }
        } catch (_) {}
      };
      ws.onclose = () => { setConnected(false); if (!stop) setTimeout(connect, 1500); };
      ws.onerror = () => { try { ws.close(); } catch (_) {} };
    };
    connect();
    return () => { stop = true; try { ws && ws.close(); } catch (_) {} };
  }, [authStatus]);

  useEffect(() => { const i = setInterval(() => setTick((t) => t + 1), 1000); return () => clearInterval(i); }, []);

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

  const doAddPassenger = (acId, where, groupId, updatedGroup) =>
    dispatch({ type: "addPassenger", acId, where, groupId, group: updatedGroup });
  const doRemovePassenger = (acId, where, groupId, updatedGroup) =>
    dispatch({ type: "removePassenger", acId, where, groupId, group: updatedGroup });
  const doMoveGroup = (params) => dispatch({ type: "moveGroup", ...params, ts: Date.now() });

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
      <div className="rb-root rb-loading"><style>{CSS}</style><Plane size={40} strokeWidth={1.5} /><span>Lade …</span></div>
    );
  }
  if (authStatus === "login") {
    return <LoginPage onLogin={(data) => {
      setRole(data.role); setUsername(data.username); setUserId(data.userId);
      setAuthStatus("ws-connecting");
      setTimeout(() => setAuthStatus("connecting"), 50);
    }} />;
  }
  // waiting for WS to confirm
  if (!fleet) return (
    <div className="rb-root rb-loading"><style>{CSS}</style><Plane size={40} strokeWidth={1.5} />
      <span>{connected ? "Stand wird geladen …" : "Verbinde mit Server …"}</span></div>
  );

  const count = (s) => fleet.filter((a) => a.status === s).length;
  const blGroups = fleet.reduce((n, a) => n + a.backlog.length, 0);
  const blGuests = fleet.reduce((n, a) => n + a.backlog.reduce((m, g) => m + g.guests, 0), 0);
  const detail = detailId ? fleet.find((a) => a.id === detailId) : null;
  const roleMeta = ROLE_META[role] || ROLE_META.viewer;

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
          <LiveClock />
          <span className="rb-conn" title={connected ? "Mit Server verbunden" : "Keine Verbindung zum Server"} style={{ color: connected ? STATUS.frei.color : RED, borderColor: (connected ? STATUS.frei.color : RED) + "55" }}>
            {connected ? <Wifi size={15} /> : <WifiOff size={15} />}<span className="rb-conn-lbl">{connected ? "verbunden" : "offline"}</span>
          </span>
          {/* Rolle-Chip + Benutzer-Menü */}
          <span className="rb-role-chip" style={{ color: roleMeta.color, borderColor: roleMeta.color + "55" }}>
            <roleMeta.Icon size={13} />{username}
          </span>
          {role === "admin" && (
            <button className="rb-icon-btn" title="Benutzerverwaltung" onClick={() => setShowUsers(true)}><UserCog size={20} /></button>
          )}
          <button className="rb-icon-btn" title="Passwort ändern" onClick={() => setChangePwFor({ userId, username })}><Key size={18} /></button>
          {canDispatch && (
            <button className="rb-icon-btn" title="Flotte & W&B" onClick={() => setShowFleet(true)}><Settings size={20} /></button>
          )}
          {canBook && (
            <button className="rb-primary" onClick={() => { setBookingFor(null); setBooking(true); }}><Plus size={18} /> Neue Buchung</button>
          )}
          <button className="rb-icon-btn" title="Abmelden" onClick={logout}><LogOut size={18} /></button>
        </div>
      </header>

      <main className="rb-grid">
        {fleet.map((ac) => (
          <Strip key={ac.id} ac={ac} role={role} canDispatch={canDispatch} canBook={canBook}
            onOpen={() => setDetailId(ac.id)}
            onPrimary={() => {
              if (!canBook) return;
              if (ac.status === "frei" && ac.backlog.length) { if (canDispatch) pullToBriefing(ac.id); return; }
              if (ac.status === "frei") { setBookingFor(ac.id); setBooking(true); return; }
              if (!canDispatch) return;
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
        <DetailModal ac={detail} fleet={fleet} role={role} canDispatch={canDispatch} canBook={canBook}
          onClose={() => setDetailId(null)}
          onTakeoff={() => takeoff(detail.id)} onLand={() => land(detail.id)}
          onCancel={(b) => cancelActive(detail.id, b)} onPull={(g) => pullToBriefing(detail.id, g)}
          onRemove={(g) => removeBacklog(detail.id, g)} onToggleAus={() => toggleAus(detail.id)}
          onAddBlock={(b) => addBlock(detail.id, b)} onRemoveBlock={(b) => removeBlock(detail.id, b)}
          onAdd={() => { setBookingFor(detail.id); setDetailId(null); setBooking(true); }}
          onAddPassenger={doAddPassenger} onRemovePassenger={doRemovePassenger} onMoveGroup={doMoveGroup} />
      )}
      {showFleet && <FleetModal fleet={fleet} onClose={() => setShowFleet(false)}
        onSaveAircraft={saveAircraft} onCreateAircraft={createAircraft} onRemoveAircraft={removeAircraft} onReset={resetFleet} />}
      {showUsers && (
        <UserManagementModal currentUserId={userId} onClose={() => setShowUsers(false)}
          onChangePassword={(uid, un) => { setShowUsers(false); setChangePwFor({ userId: uid, username: un }); }} />
      )}
      {changePwFor && (
        <ChangePasswordModal userId={changePwFor.userId} username={changePwFor.username} onClose={() => setChangePwFor(null)} />
      )}
    </div>
  );
}

/* ================================================================== */
/*  Strip                                                             */
/* ================================================================== */
function Strip({ ac, role, canDispatch, canBook, onOpen, onPrimary }) {
  const s = STATUS[ac.status];
  const a = ac.active;
  const cap = capOf(ac);
  const pct = a ? wPct(a.totalKg, a.mtow) : 0;
  const freeSeats = a ? Math.max(0, cap - a.guests) : 0;
  const showFreeSeats = a && freeSeats > 0 && cap >= 2;

  let actionLabel = "Buchung +", ActionIcon = Plus;
  if (ac.status === "frei" && ac.backlog.length) { actionLabel = "Gäste holen"; ActionIcon = Users; }
  else if (ac.status === "briefing") { actionLabel = "Gestartet"; ActionIcon = Plane; }
  else if (ac.status === "luft") { actionLabel = "Gelandet"; ActionIcon = RotateCcw; }
  else if (ac.status === "aus") { actionLabel = "In Betrieb"; ActionIcon = Power; }

  // Welche Aktionen erlaubt?
  const showAction = ac.status === "frei" ? canBook : canDispatch;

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
                <span className="rb-grp-name">{a.label || a.name || "Gruppe"}</span>
                {a.ticket && <span className="rb-ticket-chip">#{a.ticket}</span>}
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
              {showFreeSeats && (
                <span className="rb-free-seats" style={{ color: AMBER, borderColor: AMBER + "55" }}>
                  <Plus size={10} /> {freeSeats} {freeSeats === 1 ? "Platz frei" : "Plätze frei"}
                </span>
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
function BookingModal({ fleet, preselect, onClose, onStartNow, onBacklog }) {
  const maxCap = Math.max(1, ...fleet.map(capOf));
  const [guests, setGuests] = useState(1);
  const [label, setLabel] = useState("");
  const [ticket, setTicket] = useState("");
  const [weights, setWeights] = useState(Array(maxCap).fill(""));
  const [acId, setAcId] = useState(null);
  const [duration, setDuration] = useState(20);
  const [returnTime, setReturnTime] = useState(addMin(nowHM(), 30));

  const w = weights.slice(0, guests).map(Number);
  const allWeights = w.length === guests && w.every((x) => x > 0);
  const total = w.reduce((a, b) => a + (b || 0), 0);
  const nowMs = Date.now();

  /* ---- Scoring: höherer Score = bessere Empfehlung ---- */
  const scoreAc = (ac, ev) => {
    let s = 0;
    const ab = activeBlock(ac, nowMs);
    if (ab) return -99999;
    if (ac.status === "frei" && !ac.active && !ac.backlog.length) s += 2000; // sofort frei
    if (capOf(ac) === guests) s += 1000;                                     // exakter Kapazitäts-Fit
    else if (capOf(ac) < guests) return -99999;
    // 3-Sitzer + Gruppe füllt ihn: Bonus
    if (capOf(ac) === 3 && guests === 3) s += 500;
    // Abzug nach Wartezeit
    const slot = nextSlotMs(ac, nowMs);
    s -= Math.round((slot - nowMs) / 60000);
    return s;
  };

  const evals = fleet.map((ac) => ({ ac, ev: allWeights ? evaluateWB(ac.wb, w) : { state: capOf(ac) >= guests ? "pending" : "cap" } }));
  const possible = evals
    .filter((e) => e.ev.state === "ok" && e.ac.status !== "aus")
    .sort((a, b) => scoreAc(b.ac, b.ev) - scoreAc(a.ac, a.ev));
  const excluded = evals
    .filter((e) => e.ev.state !== "pending" && !(e.ev.state === "ok" && e.ac.status !== "aus"))
    .map((e) => ({ ...e, why: e.ac.status === "aus" ? "außer Betrieb" : null }));

  useEffect(() => { if (acId && !possible.find((e) => e.ac.id === acId)) setAcId(null); }, [guests, weights.join(",")]); // eslint-disable-line
  useEffect(() => {
    const c = possible.find((e) => e.ac.id === acId);
    if (c) setReturnTime(fmtHM(nextSlotMs(c.ac, Date.now())));
  }, [acId]); // eslint-disable-line

  const chosen = possible.find((e) => e.ac.id === acId);
  const chosenFree = chosen && chosen.ac.status === "frei" && !chosen.ac.active && !activeBlock(chosen.ac, Date.now());

  const makeGroup = () => {
    const e = chosen.ev;
    const passengers = w.map((wt, i) => ({ id: uid(), name: `Gast ${i + 1}`, weight: wt }));
    return {
      id: uid(), name: label.trim(), label: label.trim(), ticket: ticket.trim(),
      guests, weights: w, passengers,
      totalKg: Math.round(e.totalW), cg: e.cg,
      mtow: num(chosen.ac.wb.mtow), cgFwd: num(chosen.ac.wb.cgFwd), cgAft: num(chosen.ac.wb.cgAft),
      unit: chosen.ac.wb.unit || "m", seating: e.seating,
      durationMin: duration, returnTime, takeoffTs: undefined,
    };
  };

  const reason = (st) => ({ cap: "Kapazität", weight: "Übergewicht", cg: "Schwerpunkt", incomplete: "W&B fehlt" }[st] || st);

  return (
    <Modal onClose={onClose} title="Neue Buchung" wide>
      <div className="rb-form">
        <div className="rb-split">
          <div className="rb-field">
            <label>Name (optional)</label>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="z. B. Müller" />
          </div>
          <div className="rb-field">
            <label>Ticketnummer (optional)</label>
            <input value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="z. B. 142" />
          </div>
        </div>

        <div className="rb-field">
          <label>Anzahl Gäste</label>
          <div className="rb-seg">
            {Array.from({ length: maxCap }, (_, i) => i + 1).map((n) => (
              <button key={n} className={n === guests ? "on" : ""} onClick={() => { setGuests(n); setAcId(null); }}>{n}</button>
            ))}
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
          <label>{allWeights ? `Mögliche Flieger (${possible.length}) · Empfehlung zuerst` : "Mögliche Flieger"}</label>
          {!allWeights && <div className="rb-empty2">Gewichte aller Gäste eingeben → Flieger werden automatisch nach Masse & Schwerpunkt gefiltert.</div>}
          {allWeights && possible.length === 0 && <div className="rb-empty2" style={{ color: RED }}>Kein Flieger nimmt diese Beladung. Gewichte prüfen oder Gruppe aufteilen.</div>}
          {allWeights && (
            <div className="rb-ac-list">
              {possible.map(({ ac, ev }, idx) => {
                const pct = wPct(ev.totalW, num(ac.wb.mtow));
                const free = ac.status === "frei" && !ac.active;
                const slot = nextSlotMs(ac, nowMs);
                const min = Math.round((slot - nowMs) / 60000);
                const ab = activeBlock(ac, nowMs);
                const slotFree = ac.status === "frei" && !ac.backlog.length && !ab;
                const isTop = idx === 0;
                return (
                  <button key={ac.id} className={"rb-ac-opt" + (ac.id === acId ? " sel" : "") + (isTop ? " top" : "")} onClick={() => setAcId(ac.id)}>
                    {isTop && (
                      <span className="rb-recommend-badge"><Star size={10} /> Empfehlung</span>
                    )}
                    <div className="rb-ac-opt-top">
                      <span className="rb-ac-reg">{ac.reg}</span>
                      <span className="rb-ac-slot" style={{ color: ab ? RED : slotFree ? STATUS.frei.color : AMBER }}>
                        <Clock size={11} /> {ab ? `gesperrt bis ${fmtHM(ab.e)}` : slotFree ? "jetzt frei" : `${fmtHM(slot)} ·${min}′`}
                      </span>
                    </div>
                    <span className="rb-ac-type">{ac.type} · {STATUS[ac.status].label.toLowerCase()} · {capOf(ac)} {capOf(ac)===1?"Platz":"Plätze"}</span>
                    <div className="rb-ac-wb">
                      <span><Scale size={11} /> {Math.round(ev.totalW)}/{ac.wb.mtow} kg ({Math.round(pct)}%)</span>
                      <span><Gauge size={11} /> CG {ev.cg.toFixed(2)} <em>({num(ac.wb.cgFwd).toFixed(2)}–{num(ac.wb.cgAft).toFixed(2)})</em></span>
                    </div>
                    {!free && <span className="rb-ac-busy">nur Backlog möglich</span>}
                    {capOf(ac) === guests && <span className="rb-ac-full-badge">voll besetzt</span>}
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
        <p className="rb-hint">Planungshilfe – verbindlich ist der offizielle Beladeplan nach POH. Der Pilot entscheidet.</p>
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
/*  Add Passenger Modal                                               */
/* ================================================================== */
function AddPassengerModal({ ac, group, where, groupId, onClose, onConfirm }) {
  const [name, setName] = useState("");
  const [weight, setWeight] = useState("");
  const [result, setResult] = useState(null);

  const existingWeights = groupWeights(group);
  const existingPassengers = groupPassengers(group);
  const cap = capOf(ac);
  const freeSeats = cap - group.guests;

  useEffect(() => {
    const w = Number(weight);
    if (w > 0) {
      const allW = [...existingWeights, w];
      const ev = evaluateWB(ac.wb, allW);
      setResult(ev);
    } else {
      setResult(null);
    }
  }, [weight]); // eslint-disable-line

  const submit = () => {
    if (!result || result.state !== "ok") return;
    const newPassenger = { id: uid(), name: name.trim() || `Gast ${group.guests + 1}`, weight: Number(weight) };
    const newPassengers = [...existingPassengers, newPassenger];
    const newWeights = newPassengers.map((p) => p.weight);
    const updatedGroup = {
      ...group,
      guests: group.guests + 1,
      weights: newWeights,
      passengers: newPassengers,
      totalKg: Math.round(result.totalW),
      cg: result.cg,
      seating: result.seating,
    };
    onConfirm(updatedGroup);
  };

  const reason = (st) => ({ cap: "Kapazität überschritten", weight: "Übergewicht", cg: "Schwerpunkt außerhalb", incomplete: "W&B fehlt" }[st] || st);

  return (
    <Modal onClose={onClose} title={`Person hinzufügen · ${ac.reg}`} accent={AMBER}>
      <div className="rb-form">
        <p className="rb-hint" style={{ marginTop: 0 }}>
          Aktuelle Gruppe: {group.guests} {group.guests === 1 ? "Gast" : "Gäste"} · {group.guests} / {cap} Plätzen belegt.
          Noch {freeSeats} {freeSeats === 1 ? "Platz" : "Plätze"} frei.
        </p>
        <div className="rb-split">
          <div className="rb-field"><label>Name (optional)</label>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={`Gast ${group.guests + 1}`} />
          </div>
          <div className="rb-field"><label>Gewicht (kg)</label>
            <input type="number" inputMode="numeric" min="1" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="kg" />
          </div>
        </div>

        {result && result.state === "ok" && (
          <div className="rb-seating">
            <span className="rb-seating-h"><Check size={12} /> W&B ok · neue Gesamtmasse</span>
            <div className="rb-seating-rows">
              {result.seating.map((s, i) => (
                <span key={i} className="rb-seat-row"><b>{s.seat}</b> ← {s.weight} kg</span>
              ))}
            </div>
            <span className="rb-seating-cg">{Math.round(result.totalW)} kg · CG {result.cg.toFixed(2)} {ac.wb?.unit}</span>
          </div>
        )}
        {result && result.state !== "ok" && (
          <div className="rb-empty2" style={{ color: RED }}><AlertTriangle size={14} /> {reason(result.state)} – Person passt nicht.</div>
        )}
      </div>
      <div className="rb-modal-foot">
        <button className="rb-ghost" onClick={onClose}>Abbrechen</button>
        <button className="rb-go" disabled={!result || result.state !== "ok"} onClick={submit}>
          <UserPlus size={16} /> Hinzufügen
        </button>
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
    .map((ac) => ({ ac, ev: evaluateWB(ac.wb, gWeights) }))
    .sort((a, b) => {
      if (a.ev.state === "ok" && b.ev.state !== "ok") return -1;
      if (b.ev.state === "ok" && a.ev.state !== "ok") return 1;
      return scoreTarget(b.ac, b.ev) - scoreTarget(a.ac, a.ev);
    });

  const chosen = targets.find((t) => t.ac.id === toAcId);
  const targetFrei = chosen && chosen.ac.status === "frei" && !chosen.ac.active && !activeBlock(chosen.ac, nowMs);

  const submit = () => {
    if (!chosen || chosen.ev.state !== "ok") return;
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
        <div className="rb-field">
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
                      <span className="rb-ac-slot" style={{ color: slotFree ? STATUS.frei.color : AMBER }}>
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
                    <span style={{ fontSize: 11, color: RED }}><AlertTriangle size={10} /> {reason(ev.state)}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {chosen && chosen.ev.state === "ok" && (
          <>
            <div className="rb-field">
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
            </div>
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
/*  Detail Modal                                                      */
/* ================================================================== */
function DetailModal({ ac, fleet, role, canDispatch, canBook, onClose, onTakeoff, onLand, onCancel, onPull,
  onRemove, onToggleAus, onAdd, onAddBlock, onRemoveBlock, onAddPassenger, onRemovePassenger, onMoveGroup }) {

  const s = STATUS[ac.status];
  const a = ac.active;
  const ranges = blockRanges(ac, Date.now());
  const cap = capOf(ac);
  const [bStart, setBStart] = useState(addMin(nowHM(), 5));
  const [bEnd, setBEnd] = useState(addMin(nowHM(), 25));
  const [bReason, setBReason] = useState("");

  // Add passenger state
  const [addPassFor, setAddPassFor] = useState(null); // {where:'active'|'backlog', group, groupId?}
  // Move group state
  const [moveFor, setMoveFor] = useState(null); // {where, group, groupId?}

  const addBlk = () => {
    if (hmToMs(bEnd, Date.now()) > hmToMs(bStart, Date.now())) {
      onAddBlock({ start: bStart, end: bEnd, reason: bReason.trim() });
      setBReason("");
    }
  };

  const handleAddPassenger = (updatedGroup) => {
    onAddPassenger(ac.id, addPassFor.where, addPassFor.groupId, updatedGroup);
    setAddPassFor(null);
  };

  const handleMoveGroup = (params) => {
    onMoveGroup(params);
    setMoveFor(null);
    onClose();
  };

  const GroupRow = ({ g, isActive, canEditPassengers }) => {
    const passengers = groupPassengers(g);
    const freeSeats = Math.max(0, cap - g.guests);
    return (
      <div>
        <div className="rb-active-head">
          <span className="rb-grp-name">{g.label || g.name || "Gruppe"}</span>
          {g.ticket && <span className="rb-ticket-chip">#{g.ticket}</span>}
          <span className="rb-grp-meta">{g.guests} {g.guests === 1 ? "Gast" : "Gäste"} · {g.totalKg} kg · CG {g.cg != null ? g.cg.toFixed(2) : "–"} · {g.durationMin} min</span>
        </div>
        {/* Passenger list */}
        {passengers.length > 0 && (
          <div className="rb-pass-list">
            {passengers.map((p, i) => (
              <span key={p.id || i} className="rb-pass-item">
                <span className="rb-pass-name">{p.name || `Gast ${i+1}`}</span>
                <span className="rb-pass-weight">{p.weight} kg</span>
                {canEditPassengers && passengers.length > 1 && (
        