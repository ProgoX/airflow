# Rundflug-Dispatchboard („Airflow")

Browserbasiertes Dispatch-Board für den Rundflugstand (AKAFLIEG Freiburg /
Open Airport). Ein Server hält den zentralen Stand und versorgt alle
verbundenen Browser (Dispatch, Groundcrew, Kasse, Anzeige) in **Echtzeit**:
Tippt jemand etwas (Buchung, Start, Landung, Sperrzeit …), sehen es alle
sofort.

**Live:** https://airflow.akaflieg-freiburg.de

```
                 ┌───────────────────────────┐
                 │      Node-App (Express)   │
                 │   WebSocket-Sync + REST   │
                 │  Stand: data/board.json   │
                 └─────────────┬─────────────┘
            HTTPS / WSS  ┌──────┼───────┬──────────┐
                     ┌───▼───┐ ┌─▼─────┐ ┌─▼─────┐
                     │Browser│ │Browser│ │Browser│  … alle sehen denselben Stand
                     └───────┘ └───────┘ └───────┘
```

Kein Installieren auf den Geräten – einfach die URL im Browser öffnen.

---

## Funktionsumfang

* **Live-Board** mit frei konfigurierbarer Flotte und eindeutigen Status:
  FREI · BRIEFING · IN DER LUFT · AUSSER BETRIEB. Jeder Übergabepunkt = ein Tap.
  Mitgeliefert ist eine **Beispiel-Flotte** (D-KEWW, D-EICC) – W&B-Werte vor
  dem Echtbetrieb durch POH / Wägebericht ersetzen.
* **Weight & Balance** pro Flieger (MTOW, Leermasse, Pilotgewicht, Sprit, Sitze
  mit Hebelarmen, CG-Grenzen). Die Buchung zeigt automatisch nur die Flieger,
  die bei den eingegebenen Gästegewichten masse- **und** schwerpunktmäßig
  passen, inkl. vorgeschlagener Sitzverteilung.
* **Buchung** mit Pflichtfeldern: Ticketnummer, Name, Gewicht und Kind-Flag
  **je Gast**, dazu ein optionaler Kommentar. Dazubuchen zu bestehenden
  Gruppen ist nur im **Backlog** möglich – Flieger im Briefing oder in der
  Luft lassen sich nicht mehr auffüllen.
* **Flugablauf** Briefing → Start → Landung, mit **Überfälligkeits-Warnung**
  (Flug länger als Umlaufzeit + 5 min).
* **Nächster freier Slot** pro Flieger aus Umlaufzeit (Standard 40 min) +
  Backlog. **Sperrzeiten** pro Flieger (z. B. Tankstopp) mit Schnell-Buttons
  (+5 / +15 / +30 min).
* **Zweiseitiger Beladeplan** zum Ausdrucken: Vorderseite mit Sitzen,
  Gewichten, W&B/CG, Ticketnummern und Passagier-Briefing-Checkliste;
  Rückseite mit Haftungsbeschränkungserklärung und einem eigenen
  Unterschriftsfeld je Gast (Kind-Hinweis für Erziehungsberechtigte).
  Auto-Druck beim Wechsel ins Briefing ist in den Einstellungen abschaltbar.
* **Statistik** je Flieger (Flüge, Gäste, Kinder) und **Detailstatistik-CSV**
  mit Zeitstempeln je Flugabschnitt (Buchung / Briefing / Start / Landung)
  sowie Durchschnittszeiten.
* **Tagesabschluss (DSGVO):** exportiert alle Daten und löscht anschließend
  Buchungen, Sperren, Statistik und Protokoll – Flotte, W&B und Einstellungen
  bleiben erhalten.
* **Hell-/Dunkel-Modus**, konfigurierbare Texte (Titel, Untertitel,
  Veranstaltung), Flotten-Export/-Import als JSON.
* **Admin** sieht per Hover über die Verbindungsanzeige die aktuell
  angemeldeten Nutzer.

> **W&B ist eine Planungshilfe** – verbindlich bleibt der offizielle Beladeplan
> nach POH, der Pilot entscheidet. Die CG-Hülle ist vereinfacht (konstante
> vordere/hintere Grenze).

## Zugang & Rollen

Erststart-Login **admin / admin**. Der Server erzwingt danach einen
**Passwortwechsel** (min. 8 Zeichen) – erst danach ist das Board nutzbar.
Dasselbe gilt für jeden neu angelegten Benutzer.

| Rolle          | Darf |
| -------------- | ---- |
| **admin**      | alles, inkl. Flotte/W&B bearbeiten, Benutzerverwaltung, Zurücksetzen, Anwesenheitsliste |
| **dispatch**   | buchen, Passagiere bearbeiten, Flugstatus, Gruppen verschieben, Sperrzeiten, Anzeige-Texte |
| **groundcrew** | Flugstatus (Briefing → Start → Landung), außer Betrieb setzen, Beladeplan drucken – **kein** Buchen |
| **kasse**      | buchen und Passagiere bearbeiten – **kein** Flugstatus |
| **viewer**     | nur zusehen |

Die Rechte stehen als explizite Tabelle in `server/server.js` (`ACTION_RIGHTS`)
und werden **serverseitig** durchgesetzt – die UI blendet nur zusätzlich aus.

## Sicherheit

Umgesetzt:

* Erzwungener Passwortwechsel, serverseitig durchgesetzt (REST antwortet 403,
  WS-Aktionen sind blockiert, bis das Passwort geändert wurde)
* Login-Rate-Limit: 8 Fehlversuche in 15 min → 15 min Sperre
* Security-Header (X-Frame-Options, nosniff, Referrer-Policy,
  Permissions-Policy) sowie HSTS, sobald über HTTPS ausgeliefert
* WS-Token steht **nicht** in der URL, sondern wird als erste WebSocket-
  Nachricht gesendet
* Atomares Speichern (temp + rename) für `board.json` / `users.json`
* Audit-Log nach `data/audit.log` (Login, Logout, Benutzerverwaltung, Aktionen)

Offen / optional:

* **CSP** – noch nicht aktiv, muss gegen Druckansicht und Fonts getestet werden
* **Verschlüsselung der Daten „at rest"** – aktuell organisatorisch über den
  Tagesabschluss gelöst

## Schnellstart (lokal testen)

Voraussetzung: **Node.js 18+** (`node -v`).

```bash
npm install
npm run build      # Frontend bauen -> dist/
npm start          # Server starten -> http://localhost:3000
```

## Betrieb: Hetzner-Webhosting (konsoleH)

> ⚠️ **Datenschutz (DSGVO):** Das Board speichert Gäste-Namen, -Gewichte und
> Ticketnummern in `data/board.json` – auf einem öffentlich erreichbaren Server
> also personenbezogene Daten. Möglichst wenig erfassen und den Stand **nach
> der Veranstaltung über den Tagesabschluss löschen**. Das ist kein Rechtsrat –
> im Zweifel im Verein abklären.

Die App läuft als **Node.js-Anwendung auf dem Hetzner-Webhosting**, verwaltet
über konsoleH. HTTPS liefert das Webhosting selbst.

| Einstellung        | Wert                     |
| ------------------ | ------------------------ |
| Startdatei         | `app.cjs`                |
| Arbeitsverzeichnis | `public_html/airflow`    |
| Node-Version       | 24                       |
| Domain             | `airflow.akaflieg-freiburg.de` |

`app.cjs` ist nur ein CommonJS-Wrapper, der den eigentlichen ESM-Server
(`server/server.js`) per dynamischem `import()` lädt – konsoleH/Passenger
erwartet einen CommonJS-Einstiegspunkt.

**Erstinstallation:** Repo nach `~/public_html/airflow` klonen,
`npm install && npm run build`, dann in konsoleH unter *Einstellungen →
Node.js-Konfiguration* der Subdomain die Werte aus der Tabelle eintragen und
die App aktivieren. SSL in konsoleH einschalten.

> Das Menü „Node.js-Konfiguration" gibt es pro **Subdomain** und erst ab
> Webhosting **L/XL** bzw. beim Managed Server nach Freischaltung über die
> Resellerfunktionen.

### Update-Routine

1. Per SSH:
   ```bash
   cd ~/public_html/airflow
   git pull
   npm run build
   ```
2. **Neustart über konsoleH**: in der Node.js-Konfiguration der Subdomain
   deaktivieren → aktivieren.
   * Der Prozess wird von konsoleH verwaltet; ein `pm2 restart` per SSH
     steuert ihn **nicht**.
   * Läuft doch eine manuell gestartete Instanz herum: `pm2 delete airflow`
     (sonst Konflikt auf Port 3000).
3. Im Browser **Strg+F5**.

Der Neustart aus Schritt 2 ist nur nötig, wenn sich `server/server.js` oder
`src/boardLogic.js` geändert haben. Bei reinen Frontend-Änderungen genügen
`npm run build` + Strg+F5.

### Andere Deployment-Varianten

Frühere Docker-/Caddy- und systemd-Setups werden **nicht mehr verwendet** und
wurden aus dem Repo entfernt; sie liegen bei Bedarf noch in der Git-History
(vor dem Aufräumcommit). Für ein Webhosting ohne Node-Tarif existiert der
pausierte Branch `php-webhosting` mit einem PHP-Backend und HTTP-Polling statt
WebSocket – **Achtung:** dieser Branch zweigt bei `v3.6.1` ab und enthält
keine der oben genannten Sicherheits-Härtungen.

## Daten & Backup

* Der gesamte Stand liegt in **`data/board.json`** und übersteht Neustarts.
  Benutzer in `data/users.json` (Passwörter gehasht), Protokoll in
  `data/audit.log`. Alle drei sind bewusst **nicht** im Repo.
* Sichern = Dateien kopieren. Zurücksetzen = Datei löschen oder im Board
  *Flotte → Zurücksetzen* (nur Admin, mit Bestätigungsdialog).
* **Flotte/W&B** werden ebenfalls in `board.json` gespeichert – einmal die
  echten Werte eurer Flieger eintragen, dann bleiben sie erhalten.
* Eine Datenbank gibt es nicht; alles sind JSON-Dateien.

## Gut zu wissen

* **Konfliktregel:** Alle Browser ändern denselben Stand; bei echt
  gleichzeitigen Taps gewinnt die zuletzt eingegangene Aktion. Für einen Stand
  mit ein paar Leuten in der Praxis unkritisch.
* **Verbindungsanzeige:** Verliert ein Browser die Verbindung, zeigt er oben
  rechts „offline"; sobald sie zurück ist, synchronisiert er automatisch.

## Architektur / Dateien

```
src/RundflugBoard.jsx   Browser-Client (UI, WebSocket, W&B-Berechnung, Druck)
src/boardLogic.js       geteilter Reducer + Seed-Flotte (Client & Server)
src/main.jsx            Einstiegspunkt
server/server.js        Express + WebSocket-Sync, Auth, Rollen, JSON-Persistenz
app.cjs                 CommonJS-Startwrapper für konsoleH
index.html              Vite-Einstiegspunkt
vite.config.js          Build-Konfiguration (Ausgabe nach dist/)
data/                   Laufzeitdaten (nicht im Repo)
```

Client und Server nutzen **denselben Reducer** (`boardLogic.js`), damit beide
Seiten exakt gleich rechnen. Aktionen werden lokal sofort angezeigt
(optimistisch) und vom Server bestätigt/verteilt (autoritativ).

## Entwicklung

```bash
npm run dev             # Vite-Dev-Server (Port 5173)
node server/server.js   # parallel der Sync-Server (Port 3000)
```
Im Dev-Modus verbindet sich das Frontend automatisch zu `ws://localhost:3000`.

### Tests

```bash
npm test                # Node-eigener Testrunner, keine Zusatzpakete
```
Automatisiert geprüft werden nur `src/boardLogic.js` und die reinen Helfer
(Tests unter `test/`). Oberfläche und Server sind Handtest.
