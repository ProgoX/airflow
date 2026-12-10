/* ================================================================== *
 *  privacyPage.js  ·  öffentliche Datenschutzseite (/datenschutz)
 *  Server-seitig als fertiges HTML: Meta prüft die Datenschutz-URL der
 *  WhatsApp-App automatisiert, ohne JavaScript. Alle Einträge aus den
 *  Einstellungen werden escaped. Kein Rechtsrat – Text vom Verein prüfen.
 * ================================================================== */
const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lines = (x) => esc(String(x || "").trim()).replace(/\r?\n/g, "<br>");

export function renderPrivacyPage({ config, origin, appTitle }) {
  const c = config || {};
  const controller = String(c.privacyController || "").trim();
  const email = String(c.privacyEmail || "").trim();
  const sms = String(c.privacySmsProvider || "").trim();
  const base = esc(origin);
  const mail = email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : "[E-Mail-Adresse]";
  const missing = !controller || !email;

  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Datenschutz · ${esc(appTitle)}</title>
<meta name="robots" content="noindex">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
:root{--bg:#F2F5F8;--card:#fff;--txt:#16242F;--txt2:#566879;--line:#D6DEE6;--acc:#0E7490}
@media (prefers-color-scheme:dark){:root{--bg:#0C1116;--card:#141C24;--txt:#E9F0F5;--txt2:#8DA0B0;--line:#293643;--acc:#22D3EE}}
html,body{margin:0;background:var(--bg);color:var(--txt);font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;line-height:1.55}
main{max-width:760px;margin:0 auto;padding:24px 16px 48px;box-sizing:border-box}
h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:28px 0 6px}
p,li{font-size:15.5px}ul{padding-left:20px}a{color:var(--acc);overflow-wrap:anywhere}
.sub{color:var(--txt2);margin:0 0 18px}.box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.warn{border-color:#F5B544;background:rgba(245,181,68,.12)}footer{margin-top:32px;color:var(--txt2);font-size:13px}
</style></head><body><main>
<h1>Datenschutz</h1>
<p class="sub">${esc(appTitle)} – Einsatzplanung der Rundflüge${c.subtitle ? " · " + esc(c.subtitle) : ""}</p>
${missing ? `<p class="box warn">Hinweis für den Betreiber: Verantwortlicher und Kontakt-E-Mail sind noch nicht eingetragen (Einstellungen → Texte → Datenschutz).</p>` : ""}

<h2>Verantwortlicher</h2>
<p class="box">${controller ? lines(controller) : "[Vereinsname, Anschrift]"}<br>E-Mail: ${mail}</p>

<h2>Worum es geht</h2>
<p>Für die Rundflüge bei unseren Veranstaltungen nutzen wir die Einsatzplanung <b>${esc(appTitle)}</b>
(<a href="${base}">${base}</a>). Sie läuft auf einem Server der Hetzner Online GmbH in Deutschland.
Für Ihre Buchung erfassen wir an der Kasse Namen, Ticketnummer und für die Beladung des Flugzeugs das Gewicht der Fluggäste.
Auf Wunsch erinnern wir Sie kurz vor Ihrem Flug per WhatsApp${sms ? " oder SMS" : ""}.</p>

<h2>Benachrichtigung per WhatsApp</h2>
<p>Sie können uns über den QR-Code am Rundflugstand freiwillig per WhatsApp schreiben, z. B. „Ticket 1234“. Dann verarbeiten wir:</p>
<ul>
<li>Ihre WhatsApp-Telefonnummer,</li>
<li>Ihre Ticketnummer,</li>
<li>den Zeitpunkt Ihrer letzten Nachricht,</li>
<li>die Nachrichten, die wir Ihnen zu Ihrem Flug schicken.</li>
</ul>
<p>Den Inhalt Ihrer Nachrichten speichern wir nicht, wir werten ihn nur aus, um Ihr Ticket zu erkennen.
Wir verwenden die Daten ausschließlich, um Ihnen den Stand Ihres Rundflugs mitzuteilen und Sie rechtzeitig zum Stand zu bitten.</p>
<p>Für den Versand nutzen wir die WhatsApp Business Platform der <b>Meta Platforms Ireland Limited</b>, Merrion Road, Dublin 4, Irland.
Dabei können Daten an die Meta Platforms, Inc. in den USA übermittelt werden; Meta ist nach dem EU-US Data Privacy Framework zertifiziert.
Was Meta selbst verarbeitet, steht in der Datenschutzrichtlinie von WhatsApp:
<a href="https://www.whatsapp.com/legal/privacy-policy-eea" rel="noopener noreferrer">whatsapp.com/legal/privacy-policy-eea</a>.</p>
${sms ? `
<h2>Benachrichtigung per SMS</h2>
<p>Geben Sie an der Kasse Ihre Mobilnummer an und stimmen der Benachrichtigung zu, senden wir die Erinnerung per SMS über ${lines(sms)}.</p>` : ""}

<h2>Rechtsgrundlage und Widerruf</h2>
<p>Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO). Sie erteilen sie, indem Sie uns schreiben${sms ? " bzw. an der Kasse zustimmen" : ""}.
Sie können sie jederzeit widerrufen: bei WhatsApp mit der Nachricht <b>„Stopp“</b>, sonst formlos am Rundflugstand oder per E-Mail an ${mail}.</p>

<h2>Speicherdauer</h2>
<p>Telefonnummern, die Zuordnung zum Ticket und die versendeten Nachrichten löscht ${esc(appTitle)} automatisch am Tag nach der Veranstaltung,
spätestens mit dem Tagesabschluss. Buchungsdaten werden nach der Veranstaltung über den Tagesabschluss gelöscht.</p>
${c.guestStatus ? `
<h2>Gäste-Statusseite</h2>
<p>Unter <a href="${base}/status">${base}/status</a> können Sie mit Ihrer Ticketnummer abfragen, wann Sie dran sind.
Die Seite zeigt nur Status, Uhrzeit und Flugzeug, keine Namen. Die Ticketnummer wird nur in Ihrem Browser gemerkt.</p>` : ""}

<h2>Ihre Rechte</h2>
<p>Sie haben das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung, Datenübertragbarkeit und Widerspruch
(Art. 15–21 DSGVO) sowie auf Beschwerde bei einer Datenschutz-Aufsichtsbehörde, z. B. beim Landesbeauftragten für den Datenschutz
und die Informationsfreiheit Baden-Württemberg. Wenden Sie sich dazu an ${mail}.</p>

<footer>${esc(appTitle)} · <a href="${base}">${base.replace(/^https?:\/\//, "")}</a></footer>
</main></body></html>`;
}
