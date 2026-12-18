/* ================================================================== *
 *  PilotForm.jsx  ·  öffentliche Pilotenseite (/pilot?t=…)
 *  Der Admin schickt einem Piloten einen Link. Der Pilot trägt Flieger-
 *  und Pilotendaten samt W&B ein, kann beliebig oft zwischenspeichern
 *  und sendet final ab. Danach ist das Formular gesperrt, bis der Admin
 *  freigibt oder die Daten zurückgibt. Kein Login: Zugang nur über den
 *  Token im Link. Regeln in src/aircraftData.js.
 * ================================================================== */
import React, { useState, useEffect, useMemo } from "react";
import { cleanAircraftData, wbCheck, parseNum, SEATS_MAX } from "./aircraftData.js";

const fmt = (n, d = 1) => (n == null || !isFinite(n) ? "—" : n.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }));
const dt = (ts) => { if (!ts) return ""; const d = new Date(ts); return d.toLocaleDateString("de-DE") + " " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }); };
const sid = () => Math.random().toString(36).slice(2, 9);
const show = (v) => (v == null ? "" : String(v).replace(".", ","));

const EMPTY = { reg: "", type: "", pilotName: "", pilotPhone: "", weighDate: "",
  wb: { unit: "m", mtow: "", emptyW: "", emptyArm: "", pilotW: "", pilotArm: "", fuelW: "", fuelArm: "", cgFwd: "", cgAft: "", seats: [{ id: sid(), name: "Vorne re", arm: "" }] } };

/* Server-Daten (Zahlen) -> Formularwerte (Text mit Komma). */
function toForm(data) {
  if (!data) return EMPTY;
  const w = data.wb || {};
  const wb = { unit: w.unit || "m" };
  for (const k of ["mtow", "emptyW", "emptyArm", "pilotW", "pilotArm", "fuelW", "fuelArm", "cgFwd", "cgAft"]) wb[k] = show(w[k]);
  wb.seats = (w.seats && w.seats.length ? w.seats : EMPTY.wb.seats).map((s) => ({ id: s.id || sid(), name: s.name || "", arm: show(s.arm) }));
  return { reg: data.reg || "", type: data.type || "", pilotName: data.pilotName || "", pilotPhone: data.pilotPhone || "", weighDate: data.weighDate || "", wb };
}

export default function PilotForm() {
  const token = useMemo(() => { try { return new URL(location.href).searchParams.get("t") || ""; } catch (_) { return ""; } }, []);
  const [info, setInfo] = useState(null);     // Antwort vom Server
  const [problem, setProblem] = useState(""); // Link ungültig/abgelaufen/offline
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);       // { kind: "ok"|"err", text, list? }
  const [confirmFinal, setConfirmFinal] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [liters, setLiters] = useState("");
  const [fuelKind, setFuelKind] = useState("0.72");

  useEffect(() => {
    document.title = "Flieger eintragen · Airflow";
    if (!token) { setProblem("Im Link fehlt der Zugangscode. Bitte den vollständigen Link aus der Nachricht öffnen."); return; }
    fetch(`/api/pilot-form?t=${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error((d.errors && d.errors[0]) || "Die Seite konnte nicht geladen werden."); return d; })
      .then((d) => { setInfo(d); setF(toForm(d.data)); })
      .catch((e) => setProblem(e.message || "Keine Verbindung zum Server."));
  }, [token]);

  // Warnen, bevor ungespeicherte Eingaben verloren gehen.
  useEffect(() => {
    const h = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const locked = !!(info && info.locked);
  const set = (k, v) => { setF((x) => ({ ...x, [k]: v })); setDirty(true); };
  const setW = (k, v) => { setF((x) => ({ ...x, wb: { ...x.wb, [k]: v } })); setDirty(true); };
  const setSeat = (i, k, v) => setW("seats", f.wb.seats.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const addSeat = () => setW("seats", [...f.wb.seats, { id: sid(), name: "", arm: "" }]);
  const delSeat = (i) => setW("seats", f.wb.seats.filter((_, j) => j !== i));
  const fuelFromLiters = () => { const l = parseNum(liters); if (l > 0) setW("fuelW", fmt(l * Number(fuelKind), 1).replace(/\./g, "")); };

  const check = useMemo(() => cleanAircraftData(f, { strict: true }).errors, [f]);
  const calc = useMemo(() => wbCheck(f.wb, 80), [f]);
  const unit = f.wb.unit;
  const d = unit === "mm" ? 0 : unit === "in" ? 1 : 3;

  async function send(final) {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/pilot-form", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t: token, data: f, final }) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) setMsg({ kind: "err", text: final ? "Noch nicht vollständig:" : "Speichern hat nicht geklappt:", list: out.errors || ["Unbekannter Fehler."] });
      else { setInfo((i) => ({ ...i, ...out })); setDirty(false); setMsg({ kind: "ok", text: final ? "Abgesendet. Der Admin prüft deine Angaben." : `Zwischengespeichert um ${dt(out.savedTs).split(" ")[1]}. Du kannst später mit demselben Link weitermachen.` }); }
    } catch (_) { setMsg({ kind: "err", text: "Keine Verbindung zum Server. Deine Eingaben sind noch auf dieser Seite – bitte gleich nochmal versuchen." }); }
    setBusy(false); setConfirmFinal(false);
  }

  if (problem) return (<Shell><div className="p-card"><h2>Link nicht nutzbar</h2><p>{problem}</p></div></Shell>);
  if (!info) return (<Shell><p className="p-muted" style={{ textAlign: "center" }}>Lädt …</p></Shell>);

  const num = (k, label, u, ph) => (
    <label className="p-field"><span>{label}</span>
      <span className="p-unit"><input inputMode="decimal" value={f.wb[k]} disabled={locked} placeholder={ph} onChange={(e) => setW(k, e.target.value)} /><em>{u}</em></span>
    </label>
  );
  const cgOk = (ok) => (ok == null ? "" : ok ? "p-ok" : "p-bad");

  return (
    <Shell>
      <header className="p-head">
        <span className="p-brand">{info.title || "Airflow"} · Flotte</span>
        <h1>Flieger eintragen</h1>
        <p className="p-muted">Werte aus aktuellem Wägebericht und Flughandbuch (POH/AFM). Massen in kg, alle Hebelarme in derselben Einheit und ab demselben Bezugspunkt.</p>
      </header>

      {info.note && <div className="p-note"><b>Nachricht vom Admin</b><p>{info.note}</p></div>}

      {locked ? (
        <div className="p-banner ok">Abgesendet am {dt(info.submittedTs)}. Der Admin prüft deine Angaben – Änderungen sind erst wieder möglich, wenn er sie an dich zurückgibt.</div>
      ) : info.status === "draft" && info.savedTs ? (
        <div className="p-banner">Zwischenstand vom {dt(info.savedTs)}. Noch nicht abgesendet.</div>
      ) : null}

      <section className="p-card">
        <h2>Flugzeug</h2>
        <div className="p-grid">
          <label className="p-field"><span>Kennzeichen</span><input value={f.reg} disabled={locked} placeholder="D-EABC" autoCapitalize="characters" onChange={(e) => set("reg", e.target.value.toUpperCase())} /></label>
          <label className="p-field"><span>Muster / Typ</span><input value={f.type} disabled={locked} placeholder="Robin DR 400/180" onChange={(e) => set("type", e.target.value)} /></label>
        </div>
      </section>

      <section className="p-card">
        <h2>Pilot</h2>
        <div className="p-grid">
          <label className="p-field"><span>Name</span><input value={f.pilotName} disabled={locked} autoComplete="name" onChange={(e) => set("pilotName", e.target.value)} /></label>
          <label className="p-field"><span>Telefon (mobil)</span><input type="tel" value={f.pilotPhone} disabled={locked} autoComplete="tel" onChange={(e) => set("pilotPhone", e.target.value)} /></label>
          {num("pilotW", "Gewicht inkl. Kleidung", "kg", "85")}
          {num("pilotArm", "Hebelarm Pilotensitz", unit, "0,41")}
        </div>
      </section>

      <section className="p-card">
        <h2>Weight &amp; Balance</h2>
        <label className="p-field"><span>Einheit Hebelarm</span>
          <div className="p-seg">{["m", "mm", "in"].map((u) => <button type="button" key={u} className={u === unit ? "on" : ""} disabled={locked} onClick={() => setW("unit", u)}>{u}</button>)}</div>
        </label>
        <div className="p-grid">
          {num("mtow", "Max. Abflugmasse (MTOW)", "kg", "1000")}
          <span />
          {num("emptyW", "Leermasse", "kg", "600,6")}
          {num("emptyArm", "Hebelarm Leermasse", unit, "0,391")}
          <label className="p-field"><span>Wägebericht vom</span><input type="date" value={f.weighDate} disabled={locked} onChange={(e) => set("weighDate", e.target.value)} /></label>
          <span />
          {num("fuelW", "Kraftstoff (übliche Menge)", "kg", "45")}
          {num("fuelArm", "Hebelarm Kraftstoff", unit, "1,12")}
        </div>
        {!locked && <div className="p-conv">
          <input inputMode="decimal" value={liters} placeholder="Liter" onChange={(e) => setLiters(e.target.value)} aria-label="Kraftstoff in Litern" />
          <select value={fuelKind} onChange={(e) => setFuelKind(e.target.value)} aria-label="Kraftstoffart"><option value="0.72">AvGas / Mogas (0,72 kg/l)</option><option value="0.84">Jet A-1 / Diesel (0,84 kg/l)</option></select>
          <button type="button" className="p-btn2" onClick={fuelFromLiters}>in kg übernehmen</button>
        </div>}
      </section>

      <section className="p-card">
        <h2>Gästesitze</h2>
        <p className="p-muted">Ohne Pilotensitz – nur Plätze, auf die Gäste gesetzt werden.</p>
        {f.wb.seats.map((s, i) => (
          <div key={s.id} className="p-seat">
            <label className="p-field"><span>Sitz {i + 1}</span><input value={s.name} disabled={locked} placeholder="Vorne re" onChange={(e) => setSeat(i, "name", e.target.value)} /></label>
            <label className="p-field"><span>Hebelarm</span><span className="p-unit"><input inputMode="decimal" value={s.arm} disabled={locked} onChange={(e) => setSeat(i, "arm", e.target.value)} /><em>{unit}</em></span></label>
            {!locked && <button type="button" className="p-x" disabled={f.wb.seats.length <= 1} onClick={() => delSeat(i)} aria-label={`Sitz ${i + 1} entfernen`}>×</button>}
          </div>
        ))}
        {!locked && f.wb.seats.length < SEATS_MAX && <button type="button" className="p-btn2" onClick={addSeat}>+ Sitz</button>}
      </section>

      <section className="p-card">
        <h2>Schwerpunktgrenzen</h2>
        <div className="p-grid">
          {num("cgFwd", "Vordere Grenze", unit, "0,376")}
          {num("cgAft", "Hintere Grenze", unit, "0,564")}
        </div>
        <p className="p-muted">Ist die Grenze im Handbuch massenabhängig, bitte den engsten Bereich bis MTOW eintragen.</p>
      </section>

      <section className="p-card">
        <h2>Prüfung</h2>
        {calc ? (
          <div className="p-kv">
            <span>Leer + Pilot + Kraftstoff</span><b>{fmt(calc.emptyLoad.w)} kg</b>
            <span>Schwerpunkt dabei</span><b className={cgOk(calc.emptyLoad.ok)}>{fmt(calc.emptyLoad.cg, d)} {unit}</b>
            {calc.payload != null && <><span>Zuladung für Gäste</span><b className={calc.payload > 0 ? "" : "p-bad"}>{fmt(calc.payload)} kg</b></>}
            {calc.full && <><span>Voll besetzt ({calc.full.seats} × 80 kg)</span><b className={calc.full.overweight ? "p-warn" : ""}>{fmt(calc.full.w)} kg</b>
              <span>Schwerpunkt dabei</span><b className={cgOk(calc.full.ok)}>{fmt(calc.full.cg, d)} {unit}</b></>}
          </div>
        ) : <p className="p-muted">Sobald Leermasse, Pilot und Kraftstoff mit Hebelarm eingetragen sind, steht hier die Rechnung.</p>}
        {calc && calc.emptyLoad.ok === false && <p className="p-bad">Ohne Gäste liegt der Schwerpunkt außerhalb der Grenzen – bitte Werte und Einheit prüfen.</p>}
        {!locked && (check.length
          ? <p className="p-muted">Zum Absenden fehlt noch: {check.slice(0, 3).join(" ")}{check.length > 3 ? ` (+${check.length - 3})` : ""}</p>
          : <p className="p-ok">Vollständig – kann abgesendet werden.</p>)}
      </section>

      {msg && <div className={"p-banner " + (msg.kind === "ok" ? "ok" : "err")} role="status">{msg.text}{msg.list && <ul>{msg.list.map((t) => <li key={t}>{t}</li>)}</ul>}</div>}

      {!locked && (
        <div className="p-actions">
          <button type="button" className="p-btn2" disabled={busy} onClick={() => send(false)}>Zwischenspeichern</button>
          {confirmFinal
            ? <div className="p-confirm"><span>Final absenden? Danach kannst du nichts mehr ändern, bis der Admin es zurückgibt.</span>
                <div className="p-row"><button type="button" className="p-btn2" onClick={() => setConfirmFinal(false)}>Abbrechen</button><button type="button" className="p-btn" disabled={busy} onClick={() => send(true)}>Ja, absenden</button></div></div>
            : <button type="button" className="p-btn" disabled={busy || check.length > 0} title={check.length ? "Erst alle Felder ausfüllen" : ""} onClick={() => setConfirmFinal(true)}>Final absenden</button>}
        </div>
      )}
      <p className="p-foot">W&amp;B in Airflow ist eine Planungshilfe – verbindlich bleibt der offizielle Beladeplan. Link gültig bis {new Date(info.expiresTs).toLocaleDateString("de-DE")}.</p>
    </Shell>
  );
}

function Shell({ children }) {
  return (<div className="p-root"><style>{CSS}</style>{children}</div>);
}

const CSS = `
.p-root{--bg:#F2F5F8;--card:#FFFFFF;--line:#D6DEE6;--txt:#16242F;--txt2:#566879;--acc:#0B7285;--on-acc:#FFFFFF;--ok:#137A3F;--bad:#B00020;--warn:#A15C00;
  min-height:100vh;background:var(--bg);color:var(--txt);font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;
  padding:20px 16px 40px;box-sizing:border-box;max-width:640px;margin:0 auto;display:flex;flex-direction:column;gap:14px;overflow-x:hidden;}
@media (prefers-color-scheme: dark){.p-root{--bg:#0C1116;--card:#141C24;--line:#293643;--txt:#E9F0F5;--txt2:#8DA0B0;--acc:#22D3EE;--on-acc:#04212a;--ok:#2DD46A;--bad:#F0506E;--warn:#F5B544;}}
html,body{margin:0;background:#F2F5F8;}
@media (prefers-color-scheme: dark){html,body{background:#0C1116;}}
.p-root *{box-sizing:border-box;}
.p-head h1{font-size:24px;margin:2px 0 6px;}
.p-brand{font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--acc);}
.p-muted{color:var(--txt2);font-size:14px;margin:0;line-height:1.45;}
.p-card{background:var(--card);border:1.5px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px;}
.p-card h2{margin:0;font-size:17px;}
.p-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
@media (max-width:460px){.p-grid{grid-template-columns:1fr;}.p-grid>span:empty{display:none;}}
.p-field{display:flex;flex-direction:column;gap:4px;min-width:0;}
.p-field>span:first-child{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--txt2);}
.p-root input,.p-root select{width:100%;font-size:16px;padding:10px 11px;border-radius:9px;border:1.5px solid var(--line);background:var(--bg);color:var(--txt);min-width:0;}
.p-root input:focus,.p-root select:focus{outline:none;border-color:var(--acc);box-shadow:0 0 0 1px var(--acc);}
.p-root :is(button,a):focus-visible{outline:3px solid var(--acc);outline-offset:2px;}
.p-root input:disabled{opacity:.75;}
.p-unit{position:relative;display:block;}
.p-unit input{padding-right:40px;font-variant-numeric:tabular-nums;}
.p-unit em{position:absolute;right:10px;top:50%;transform:translateY(-50%);font-style:normal;font-size:13px;color:var(--txt2);pointer-events:none;}
.p-seg{display:flex;gap:6px;}
.p-seg button{flex:0 0 auto;padding:8px 16px;border-radius:9px;border:1.5px solid var(--line);background:var(--bg);color:var(--txt);font-size:15px;cursor:pointer;}
.p-seg button.on{border-color:var(--acc);color:var(--acc);font-weight:700;}
.p-conv{display:grid;grid-template-columns:90px 1fr auto;gap:8px;align-items:center;}
@media (max-width:460px){.p-conv{grid-template-columns:1fr;}}
.p-seat{display:grid;grid-template-columns:1.4fr 1fr auto;gap:10px;align-items:end;}
.p-x{border:1.5px solid var(--line);background:transparent;color:var(--txt2);border-radius:9px;width:40px;height:42px;font-size:20px;cursor:pointer;}
.p-x:disabled{opacity:.35;}
.p-btn{appearance:none;border:0;border-radius:11px;padding:13px 18px;font-size:16px;font-weight:700;background:var(--acc);color:var(--on-acc);cursor:pointer;}
.p-btn:disabled{opacity:.45;cursor:default;}
.p-btn2{appearance:none;border:1.5px solid var(--line);border-radius:11px;padding:11px 16px;font-size:15px;font-weight:600;background:transparent;color:var(--txt);cursor:pointer;}
.p-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;align-items:flex-start;}
.p-confirm{display:flex;flex-direction:column;gap:8px;background:var(--card);border:1.5px solid var(--acc);border-radius:12px;padding:12px;max-width:420px;font-size:14px;}
.p-row{display:flex;gap:8px;justify-content:flex-end;}
.p-kv{display:grid;grid-template-columns:1fr auto;gap:6px 12px;font-size:15px;}
.p-kv b{font-variant-numeric:tabular-nums;text-align:right;}
.p-ok{color:var(--ok);} .p-bad{color:var(--bad);} .p-warn{color:var(--warn);}
p.p-ok,p.p-bad{margin:0;font-size:14px;}
.p-note{border-left:4px solid var(--acc);background:var(--card);border-radius:10px;padding:12px 14px;}
.p-note b{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--txt2);}
.p-note p{margin:4px 0 0;white-space:pre-wrap;}
.p-banner{border-radius:11px;padding:12px 14px;font-size:14.5px;border:1.5px solid var(--line);background:var(--card);}
.p-banner.ok{border-color:var(--ok);} .p-banner.err{border-color:var(--bad);}
.p-banner ul{margin:6px 0 0;padding-left:18px;}
.p-foot{color:var(--txt2);font-size:12.5px;text-align:center;margin:8px 0 0;}
`;
