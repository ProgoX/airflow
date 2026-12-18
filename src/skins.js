/* ================================================================== *
 *  Design-Varianten des Boards (Experiment)
 *
 *  Jedes Design ist nur CSS über dem Grunddesign: base legt fest, ob es
 *  auf „dunkel“ oder „hell“ aufsetzt, der Rest sind Überschreibungen
 *  unter .sk-<id>. Ein Design entfernen = Eintrag und CSS-Block löschen.
 *  on = baut zusätzlich auf einem anderen Design auf (Airline dunkel auf Airline).
 *  --st ist die Signalfarbe des Flieger-Status (setzt die Kachel selbst).
 * ================================================================== */
export const SKINS = [
  { id: "dark", label: "Klassisch dunkel", base: "dark" },
  { id: "light", label: "Klassisch hell", base: "light" },
  { id: "airline", label: "Airline hell", base: "light" },
  { id: "airline-nacht", label: "Airline dunkel", base: "dark", on: "airline" },
  { id: "tafel", label: "Abflugtafel", base: "dark" },
  { id: "tageslicht", label: "Tageslicht", base: "light" },
];
/* „auto“ (Vorgabe): Airline, hell oder dunkel nach der Einstellung des Geräts. */
export const resolveSkin = (choice, deviceDark) =>
  SKINS.some((s) => s.id === choice) ? choice : deviceDark ? "airline-nacht" : "airline";
export const skinOf = (id) => SKINS.find((s) => s.id === id) || SKINS[0];
export const skinClass = (id) => {
  const s = skinOf(id);
  return `rb-root${s.base === "light" ? " rb-light" : ""}${s.on ? ` sk-${s.on}` : ""}${s.id !== s.base ? ` sk-${s.id}` : ""}`;
};

export const SKIN_CSS = `
/* ---------- Airline: Dunkelblau, weiße Karten, Orange für die Hauptaktion ---------- */
.rb-root.rb-light.sk-airline{--bg:#EDF2FA;--panel:#FFFFFF;--raised:#EFF4FB;--line:#C6D4E8;--txt:#0F1F4B;--txt2:#3F4F66;--txt3:#4E5D72;--accent:#FFFFFF;--focus:#1E3A8A;--ink-cyan:#1E3A8A;
  --font-head:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;--font-mono:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-variant-numeric:tabular-nums;background:var(--bg);}
.sk-airline .rb-header{--bg:#2B4A9F;--panel:#1E3A8A;--raised:#2B4A9F;--line:#5471BD;--txt:#FFFFFF;--txt2:#DCE6F8;--txt3:#D0DCF3;--focus:#FFFFFF;
  --ink-green:#86EFAC;--ink-red:#FFC4CE;--ink-cyan:#BAE6FD;--ink-amber:#FDE08A;--ink-violet:#DDD6FE;--ink-slate:#DCE6F8;
  color:var(--txt);background:#1E3A8A;border-bottom:4px solid #EA580C;backdrop-filter:none;}
.sk-airline .rb-brand-mark{background:#FFFFFF;color:#1E3A8A;box-shadow:none;}
.sk-airline .rb-login-brand .rb-brand-mark{background:#1E3A8A;color:#FFFFFF;}
.sk-airline .rb-brand h1{letter-spacing:.02em;}
.sk-airline .rb-primary{background:#F97316;color:#1B0B00;box-shadow:none;text-transform:none;letter-spacing:0;font-size:15px;}
.sk-airline .rb-viewtoggle button.on{color:#1E3A8A;}
.sk-airline .rb-check-badge{background:#2B4A9F;border-color:#FFC4CE;}
.sk-airline .rb-crew-btn.alert{color:#FDE08A;}
.sk-airline .rb-go,.sk-airline .rb-seg button.on{background:#1E3A8A;border-color:#1E3A8A;color:#FFFFFF;box-shadow:none;}
.sk-airline .rb-watermark{opacity:.04 !important;}
.sk-airline .rb-strip{background:#FFFFFF !important;border-color:var(--line) !important;border-radius:16px;box-shadow:0 1px 2px rgba(15,31,75,.06),0 6px 18px rgba(15,31,75,.08);}
.sk-airline .rb-bay{width:6px;flex-basis:6px;}
.sk-airline .rb-reg{letter-spacing:0;font-size:23px;}
.sk-airline .rb-status-pill{border-radius:999px;letter-spacing:.02em;padding:5px 12px;background:color-mix(in srgb,var(--st) 24%,#FFFFFF) !important;color:#0F1F4B;}
.sk-airline .rb-action{margin:12px 12px 12px 0;flex-basis:104px;border-radius:12px;text-transform:none;letter-spacing:0;font-size:14px;}
.sk-airline .rb-empty{font-style:normal;}

/* ---------- Airline dunkel: Nachtblau, gleiche Formen und Orange wie Airline ---------- */
.rb-root.sk-airline-nacht{--bg:#0A1124;--panel:#121C38;--raised:#1B284B;--line:#2F4070;--txt:#EEF3FF;--txt2:#B4C2E2;--txt3:#9BABD0;--accent:#FFFFFF;--focus:#93C5FD;--ink-cyan:#93C5FD;--ink-blue:#93C5FD;
  --font-head:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;--font-mono:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;font-variant-numeric:tabular-nums;background:var(--bg);}
.sk-airline-nacht .rb-header{--bg:#1B2C63;--panel:#13214D;--raised:#1B2C63;--line:#3A4F92;background:#13214D;border-bottom-color:#F97316;}
.sk-airline-nacht .rb-brand-mark{color:#13214D;}
.sk-airline-nacht .rb-check-badge{background:#1B2C63;}
.sk-airline-nacht .rb-go,.sk-airline-nacht .rb-seg button.on{background:#3B5FCC;border-color:#3B5FCC;}
.sk-airline-nacht .rb-strip{background:#121C38 !important;box-shadow:0 1px 2px rgba(0,0,0,.4),0 6px 18px rgba(0,0,0,.28);}
.sk-airline-nacht .rb-status-pill{background:color-mix(in srgb,var(--st) 24%,#121C38) !important;color:color-mix(in srgb,var(--st) 45%,#FFFFFF);}

/* ---------- Abflugtafel: schwarz-gelb, ein Flieger je Zeile ---------- */
.rb-root.sk-tafel{--bg:#0A0A0A;--panel:#141414;--raised:#1F1F1F;--line:#3A3A3A;--txt:#F5F5F0;--txt2:#B9B9B2;--txt3:#A3A39C;--accent:#FFD21F;--focus:#FFD21F;--ink-cyan:#FFD21F;
  --font-head:'JetBrains Mono',ui-monospace,'Cascadia Mono',Consolas,'Roboto Mono',Menlo,monospace;background:var(--bg);}
.sk-tafel .rb-watermark{display:none;}
.sk-tafel .rb-header{background:#0A0A0A;border-bottom:3px solid #FFD21F;backdrop-filter:none;}
.sk-tafel .rb-brand-mark{background:#FFD21F;color:#0A0A0A;box-shadow:none;border-radius:4px;}
.sk-tafel .rb-brand h1,.sk-tafel .rb-clock{color:#FFD21F;}
.sk-tafel :is(.rb-primary,.rb-go,.rb-stat,.rb-counter,.rb-slotfree,.rb-viewtoggle,.rb-viewtoggle button,.rb-clock,.rb-conn,.rb-role-chip,.rb-icon-btn,.rb-check-badge,.rb-modal,.rb-mini,.rb-ghost,.rb-secondary,.rb-status-pill,.rb-slot,.rb-blocktag,.rb-backlog-tag,.rb-ticket-chip,.rb-free-seats,.rb-booking-card,.rb-tl-track,.rb-tl-block,.rb-lane-head,.rb-ac-opt,.rb-seg button){border-radius:3px;}
.sk-tafel :is(.rb-primary,.rb-go,.rb-seg button.on){background:#FFD21F;border-color:#FFD21F;color:#0A0A0A;box-shadow:none;}
.sk-tafel .rb-grid{grid-template-columns:1fr;gap:3px;}
.sk-tafel .rb-strip{background:#141414 !important;border:none;border-radius:0;min-height:74px;}
.sk-tafel .rb-strip:nth-child(even){background:#1B1B1B !important;}
.sk-tafel .rb-reg{color:#FFD21F;font-size:27px;letter-spacing:.08em;}
.sk-tafel .rb-strip .rb-reg{background:linear-gradient(180deg,#2A2A2A 0 49%,#000 49% 52%,#222 52%);padding:6px 9px;border-radius:4px;align-self:flex-start;}
.sk-tafel .rb-status-pill{background:transparent !important;color:color-mix(in srgb,var(--st) 80%,#FFFFFF);font-size:16px;padding:0;}
.sk-tafel .rb-grp-name{font-family:var(--font-head);text-transform:uppercase;font-size:17px;}
.sk-tafel .rb-empty{font-style:normal;}
.sk-tafel .rb-action{border-radius:0;}
@media (min-width:1000px){
  .sk-tafel .rb-strip-body{display:grid;grid-template-columns:200px 180px minmax(210px,1fr) minmax(240px,1.1fr);align-items:center;gap:18px;padding:9px 16px;}
  /* Ohne Aktionsknopf denselben Platz freihalten, damit die Spalten fluchten. */
  .sk-tafel .rb-strip:not(:has(.rb-action)) .rb-strip-body{padding-right:186px;}
  .sk-tafel .rb-strip-top{display:contents;}
  .sk-tafel .rb-strip-mid{min-height:0;}
  .sk-tafel .rb-strip-foot{margin-top:0;}
  .sk-tafel .rb-empty{padding-top:0;}
  .sk-tafel .rb-action{flex-direction:row;flex-basis:170px;}
}

/* ---------- Tageslicht: Papier, schwarze Linien, große Schrift ---------- */
.rb-root.rb-light.sk-tageslicht{--bg:#FDFBF7;--panel:#FFFFFF;--raised:#FFFFFF;--line:#1A1A1A;--txt:#0A0A0A;--txt2:#2B2B2B;--txt3:#3D3D3D;--accent:#0A0A0A;--focus:#0033CC;
  --ink-green:#0A5226;--ink-cyan:#003E99;--ink-blue:#0033CC;--ink-violet:#4423B8;--ink-amber:#6B3F00;--ink-red:#A30D2B;--ink-slate:#2F3B48;
  --font-head:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;background:var(--bg);}
.sk-tageslicht .rb-watermark{display:none;}
.sk-tageslicht *{transition:none !important;}
.sk-tageslicht .rb-header{background:#FFFFFF;border-bottom:3px solid #0A0A0A;backdrop-filter:none;}
.sk-tageslicht :is(.rb-brand-mark,.rb-primary,.rb-go,.rb-stat,.rb-counter,.rb-slotfree,.rb-viewtoggle,.rb-viewtoggle button,.rb-clock,.rb-conn,.rb-role-chip,.rb-icon-btn,.rb-check-badge,.rb-modal,.rb-mini,.rb-ghost,.rb-secondary,.rb-status-pill,.rb-strip,.rb-slot,.rb-blocktag,.rb-backlog-tag,.rb-ticket-chip,.rb-free-seats,.rb-booking-card,.rb-tl-track,.rb-tl-block,.rb-lane-head,.rb-ac-opt,.rb-seg button,.rb-viewas,input,select,textarea){border-radius:0 !important;}
.sk-tageslicht :is(.rb-brand-mark,.rb-primary,.rb-go,.rb-seg button.on,.rb-viewtoggle button.on){background:#0A0A0A;color:#FFFFFF;box-shadow:none;}
.sk-tageslicht .rb-strip{background:color-mix(in srgb,var(--st) 26%,#FFFFFF) !important;border:2px solid #0A0A0A !important;box-shadow:4px 4px 0 #0A0A0A;}
.sk-tageslicht .rb-bay{width:16px;flex-basis:16px;border-right:2px solid #0A0A0A;}
.sk-tageslicht .rb-grid{gap:20px;}
.sk-tageslicht .rb-reg{font-size:31px;font-weight:800;letter-spacing:0;}
.sk-tageslicht .rb-strip-top{flex-direction:column-reverse;gap:9px;}
.sk-tageslicht .rb-reg-wrap{max-width:100%;}
.sk-tageslicht .rb-type{font-size:14px;}
.sk-tageslicht .rb-grp-name{font-size:19px;font-weight:800;}
.sk-tageslicht :is(.rb-grp-meta,.rb-air,.rb-empty){font-size:15px;font-style:normal;}
.sk-tageslicht :is(.rb-slot,.rb-blocktag,.rb-backlog-tag,.rb-ticket-chip,.rb-free-seats){font-size:13.5px;background:#FFFFFF;border:1.5px solid currentColor !important;}
.sk-tageslicht .rb-status-pill{background:#0A0A0A !important;color:#FFFFFF;font-size:14px;letter-spacing:.03em;}
.sk-tageslicht .rb-action{background:#0A0A0A !important;color:#FFFFFF;font-size:16px;font-weight:800;text-transform:none;letter-spacing:0;flex-basis:124px;}
.sk-tageslicht .rb-action:focus-visible{outline-color:#FFFFFF;}
.sk-tageslicht .rb-modal{border:3px solid #0A0A0A;box-shadow:8px 8px 0 rgba(0,0,0,.55) !important;}
.sk-tageslicht .rb-open-hint{font-size:13px;font-weight:600;}
@media (max-width:760px){.sk-tageslicht .rb-strip .rb-reg{font-size:24px;}.sk-tageslicht .rb-action{flex-basis:104px;font-size:15px;}}
/* Handy: Status über dem Kennzeichen, nebeneinander ist kein Platz. */
@media (max-width:760px){
  :is(.sk-airline,.sk-tafel) .rb-strip-top{flex-direction:column-reverse;gap:8px;}
  :is(.sk-airline,.sk-tafel) .rb-reg-wrap{max-width:100%;}
}
`;
