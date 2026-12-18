/* ================================================================== *
 *  GuestStatus.jsx  ·  öffentliche Gäste-Statusseite (/status)
 *  Gäste scannen am Stand einen QR-Code, geben ihre Ticketnummer ein und
 *  sehen, wo ihre Buchung steht. Kein Login; der Server liefert nur
 *  Status, Uhrzeiten, Kennzeichen/Typ und Personenzahl.
 * ================================================================== */
import React, { useState, useEffect, useRef, useCallback } from "react";

const LS_KEY = "rb_gast_ticket";
const POLL_MS = 30000;
const lsGet = () => { try { return localStorage.getItem(LS_KEY) || ""; } catch (_) { return ""; } };
const lsSet = (v) => { try { if (v) localStorage.setItem(LS_KEY, v); else localStorage.removeItem(LS_KEY); } catch (_) {} };
const clean = (t) => String(t || "").trim().replace(/^#+/, "").trim();
const hm = (ts) => { if (!ts) return ""; const d = new Date(ts); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

const COLORS = { wartet: "#F5B544", briefing: "#22D3EE", luft: "#A78BFA", gelandet: "#2DD46A", fehlt: "#94A3B0" };

function setUrlTicket(t) {
  try {
    const u = new URL(location.href);
    if (t) u.searchParams.set("t", t); else u.searchParams.delete("t");
    history.replaceState(null, "", u.pathname + (u.search ? u.search : ""));
  } catch (_) {}
}

export default function GuestStatus() {
  const [brand, setBrand] = useState({ title: "Airflow", subtitle: "", links: [] });
  const [input, setInput] = useState("");
  const [ticket, setTicket] = useState("");
  const [data, setData] = useState(null);       // letzte gültige Antwort
  const [problem, setProblem] = useState(null); // "inaktiv" | "limit" | "offline" | null
  const [loading, setLoading] = useState(false);
  const timer = useRef(null);

  useEffect(() => {
    fetch("/api/branding").then((r) => r.json()).then((d) => {
      if (d) { setBrand({ title: d.title || "Airflow", subtitle: d.subtitle || "", links: Array.isArray(d.links) ? d.links : [] }); document.title = `Status · ${d.title || "Airflow"}`; }
    }).catch(() => {});
    let start = "";
    try { start = clean(new URL(location.href).searchParams.get("t")); } catch (_) {}
    if (!start) start = clean(lsGet());
    if (start) { setInput(start); setTicket(start); }
  }, []);

  const query = useCallback(async (t) => {
    if (!t) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/guest-status?ticket=${encodeURIComponent(t)}`, { cache: "no-store" });
      if (r.status === 404) { setProblem("inaktiv"); setData(null); }
      else if (r.status === 429) setProblem("limit");
      else if (!r.ok) setProblem("offline");
      else { setData(await r.json()); setProblem(null); }
    } catch (_) { setProblem("offline"); }
    setLoading(false);
  }, []);

  // Abfragen: sofort, dann alle 30 s – nur wenn die Seite sichtbar ist.
  useEffect(() => {
    if (!ticket) return;
    query(ticket);
    const tick = () => { if (document.visibilityState === "visible") query(ticket); };
    timer.current = setInterval(tick, POLL_MS);
    const onVis = () => { if (document.visibilityState === "visible") query(ticket); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(timer.current); document.removeEventListener("visibilitychange", onVis); };
  }, [ticket, query]);

  const submit = (e) => {
    e.preventDefault();
    const t = clean(input);
    if (!t) return;
    lsSet(t); setUrlTicket(t); setData(null); setProblem(null); setTicket(t);
  };
  const reset = () => { lsSet(""); setUrlTicket(""); setTicket(""); setInput(""); setData(null); setProblem(null); };

  return (
    <div className="g-root">
      <style>{CSS}</style>
      <header className="g-head">
        <h1>{brand.title}</h1>
        {brand.subtitle && <p>{brand.subtitle}</p>}
      </header>

      {!ticket ? (
        <form className="g-card" onSubmit={submit}>
          <h2>Wann fliegen Sie?</h2>
          <p className="g-muted">Geben Sie die Nummer von Ihrem Ticket ein.</p>
          <label className="g-label" htmlFor="g-ticket">Ihre Ticketnummer</label>
          <input id="g-ticket" className="g-input" inputMode="text" autoComplete="off" autoCapitalize="characters"
            value={input} onChange={(e) => setInput(e.target.value)} placeholder="z. B. 1234" autoFocus />
          <button className="g-btn" type="submit" disabled={!clean(input)}>Status anzeigen</button>
        </form>
      ) : (
        <>
          {problem === "inaktiv" ? (
            <div className="g-card" style={{ borderColor: COLORS.fehlt }}>
              <h2>Statusseite nicht aktiv</h2>
              <p>Bitte fragen Sie direkt am Rundflugstand nach.</p>
            </div>
          ) : data ? <Result d={data} /> : (
            <div className="g-card"><p className="g-muted">{loading ? "Lade …" : "Noch kein Stand."}</p></div>
          )}
          {problem === "limit" && <p className="g-note">Zu viele Abfragen, bitte einen Moment warten.</p>}
          {problem === "offline" && <p className="g-note">Keine Verbindung – angezeigt wird der letzte bekannte Stand.</p>}
          <footer className="g-foot">
            <span>Ticket #{ticket}{data && data.now ? ` · Stand ${hm(data.now)} Uhr` : ""} · aktualisiert sich alle 30 s</span>
            <div className="g-foot-btns">
              <button className="g-btn g-btn-2" onClick={() => query(ticket)} disabled={loading}>Aktualisieren</button>
              <button className="g-btn g-btn-2" onClick={reset}>Anderes Ticket</button>
            </div>
          </footer>
        </>
      )}
      <InfoLinks links={brand.links} />
      <p className="g-privacy"><a href="/datenschutz">Datenschutz</a></p>
    </div>
  );
}

/* Infos & Links (Admin pflegt sie in den Einstellungen). Nur https –
   der Server prüft das schon beim Speichern, hier noch einmal zur Sicherheit. */
function InfoLinks({ links }) {
  const list = (links || []).filter((l) => l && typeof l.url === "string" && l.url.toLowerCase().startsWith("https://") && l.title);
  if (!list.length) return null;
  return (
    <section className="g-links" aria-label="Mehr erfahren">
      <h3>Mehr erfahren</h3>
      {list.map((l, i) => (
        <a key={i} className="g-link" href={l.url} target="_blank" rel="noopener noreferrer">
          <span className="g-link-title">{l.title} <span aria-hidden="true">↗</span></span>
          {l.text && <span className="g-link-text">{l.text}</span>}
          <span className="g-link-host">{hostOf(l.url)}</span>
        </a>
      ))}
    </section>
  );
}
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (_) { return ""; } };

function Result({ d }) {
  if (!d.found) {
    return (
      <div className="g-card" style={{ borderColor: COLORS.fehlt }}>
        <h2>Ticket nicht gefunden</h2>
        <p>Bitte prüfen Sie die Nummer oder fragen Sie am Rundflugstand nach.</p>
      </div>
    );
  }
  const c = COLORS[d.state] || COLORS.fehlt;
  const flieger = <p className="g-ac">{d.reg}{d.type ? ` · ${d.type}` : ""} · {d.guests} {d.guests === 1 ? "Person" : "Personen"}</p>;
  if (d.state === "wartet") {
    return (
      <div className="g-card" style={{ borderColor: c }}>
        <span className="g-badge" style={{ background: c }}>Warteliste</span>
        <h2>Auf der Warteliste</h2>
        {d.paused ? (
          <p>Der Flieger ist gerade außer Betrieb – bitte am Stand nachfragen.</p>
        ) : (
          <>
            {d.etaTs && <p className="g-big">ca. {hm(d.etaTs)} Uhr</p>}
            <p>{d.ahead === 0 ? "Sie sind als Nächstes dran." : `Vor Ihnen: ${d.ahead} ${d.ahead === 1 ? "Gruppe" : "Gruppen"}.`}</p>
            <p className="g-muted">Bitte seien Sie 10 Minuten vorher am Rundflugstand. Die Zeit ist eine Schätzung und kann sich verschieben.</p>
          </>
        )}
        {flieger}
      </div>
    );
  }
  if (d.state === "briefing") {
    return (
      <div className="g-card" style={{ borderColor: c }}>
        <span className="g-badge" style={{ background: c }}>Jetzt</span>
        <h2>Jetzt sind Sie dran</h2>
        <p className="g-big" style={{ color: "var(--acc)" }}>Bitte kommen Sie zum Rundflugstand.</p>
        {flieger}
      </div>
    );
  }
  if (d.state === "luft") {
    return (
      <div className="g-card" style={{ borderColor: c }}>
        <span className="g-badge" style={{ background: c }}>In der Luft</span>
        <h2>In der Luft</h2>
        {d.expectedLandTs && <p className="g-big">Landung ca. {hm(d.expectedLandTs)} Uhr</p>}
        {d.takeoffTs && <p className="g-muted">Gestartet um {hm(d.takeoffTs)} Uhr</p>}
        {flieger}
      </div>
    );
  }
  return (
    <div className="g-card" style={{ borderColor: c }}>
      <span className="g-badge" style={{ background: c }}>Gelandet</span>
      <h2>Gelandet{d.landTs ? ` um ${hm(d.landTs)} Uhr` : ""}</h2>
      <p>Wir hoffen, es hat Ihnen gefallen!</p>
      {flieger}
    </div>
  );
}

const CSS = `
.g-root{--bg:#F2F5F8;--card:#FFFFFF;--line:#D6DEE6;--txt:#16242F;--txt2:#566879;--acc:#0B7285;
  min-height:100vh;background:var(--bg);color:var(--txt);font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;
  padding:20px 16px 32px;box-sizing:border-box;max-width:520px;margin:0 auto;overflow-x:hidden;}
@media (prefers-color-scheme: dark){.g-root{--bg:#0C1116;--card:#141C24;--line:#293643;--txt:#E9F0F5;--txt2:#8DA0B0;--acc:#22D3EE;}}
html,body{margin:0;background:#F2F5F8;}
@media (prefers-color-scheme: dark){html,body{background:#0C1116;}}
.g-root *{box-sizing:border-box;}
.g-head{text-align:center;margin:4px 0 18px;}
.g-head h1{font-size:22px;letter-spacing:.06em;text-transform:uppercase;margin:0;}
.g-head p{margin:4px 0 0;color:var(--txt2);font-size:14px;}
.g-card{background:var(--card);border:2px solid var(--line);border-radius:16px;padding:20px 18px;display:flex;flex-direction:column;gap:10px;}
.g-card h2{margin:0;font-size:22px;}
.g-card p{margin:0;font-size:16px;line-height:1.45;}
.g-muted{color:var(--txt2);font-size:14px !important;}
.g-big{font-size:26px !important;font-weight:800;}
.g-label{font-size:14px;font-weight:600;color:var(--txt2);margin-top:6px;}
.g-input{width:100%;font-size:24px;padding:14px 14px;border-radius:12px;border:2px solid var(--line);background:var(--bg);color:var(--txt);letter-spacing:.04em;}
.g-input:focus{outline:none;border-color:var(--acc);}
.g-root :is(button,a):focus-visible{outline:3px solid var(--acc);outline-offset:2px;}
.g-btn{appearance:none;border:0;border-radius:12px;padding:14px 16px;font-size:17px;font-weight:700;background:#22D3EE;color:#04212a;cursor:pointer;}
.g-btn:disabled{opacity:.5;cursor:default;}
.g-btn-2{background:transparent;color:var(--txt);border:1.5px solid var(--line);font-size:14px;padding:10px 12px;}
.g-badge{align-self:flex-start;color:#04212a;font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;border-radius:8px;padding:3px 9px;}
.g-ac{color:var(--txt2);font-size:14px !important;border-top:1px solid var(--line);padding-top:10px;margin-top:4px !important;}
.g-note{margin:12px 2px 0;font-size:14px;color:var(--txt2);}
.g-foot{margin-top:16px;display:flex;flex-direction:column;gap:10px;font-size:13px;color:var(--txt2);}
.g-foot-btns{display:flex;gap:10px;flex-wrap:wrap;}
.g-links{margin-top:22px;display:flex;flex-direction:column;gap:10px;}
.g-links h3{margin:0 2px;font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--txt2);}
.g-link{display:flex;flex-direction:column;gap:3px;background:var(--card);border:1.5px solid var(--line);border-radius:14px;padding:14px 16px;text-decoration:none;color:var(--txt);}
.g-link:active,.g-link:hover{border-color:#22D3EE;}
.g-link-title{font-size:16px;font-weight:700;}
.g-link-text{font-size:14px;line-height:1.4;color:var(--txt2);}
.g-link-host{font-size:12px;color:var(--acc);font-weight:600;}
@media (prefers-color-scheme: dark){.g-link-host{color:#22D3EE;}}
.g-privacy{text-align:center;margin:24px 0 0;font-size:13px;}
.g-privacy a{color:var(--txt2);}
`;
