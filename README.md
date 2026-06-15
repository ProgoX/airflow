# Rundflug-Dispatchboard

Browserbasiertes Dispatch-Board für den Rundflugstand (Open Airport Freiburg),
gehostet von **einem Server**. Der Server hält den zentralen Stand und versorgt
alle verbundenen Browser (Dispatcher, Crew, Anzeige) in **Echtzeit**: Tippt
jemand etwas (Buchung, Start, Landung, Sperrzeit …), sehen es alle sofort.

```
                 ┌───────────────────────────┐
                 │          Server           │
                 │  Node + WebSocket-Sync    │
                 │  Stand: data/board.json   │
                 └─────────────┬─────────────┘
            HTTPS / WSS  ┌──────┼───────┬──────────┐
                     ┌───▼──┐ ┌─▼────┐ ┌─▼────┐
                     │Browser│ │Browser│ │Browser│   … alle sehen denselben Stand
                     └───────┘ └───────┘ └───────┘
```

Kein Installieren auf den Geräten – einfach die URL im Browser öffnen.

---

## Funktionsumfang

* **Live-Board** mit 9 (frei konfigurierbaren) Fliegern und eindeutigen Status:
  FREI · BRIEFING · IN DER LUFT · AUSSER BETRIEB. Jeder Übergabepunkt = ein Tap.
* **Weight & Balance** pro Flieger (MTOW, Leermasse, Pilot, Sprit, Sitze mit
  Hebelarmen, CG-Grenzen). Die Buchung zeigt automatisch nur die Flieger, die
  bei den eingegebenen Gästegewichten masse- **und** schwerpunktmäßig passen,
  inkl. vorgeschlagener Sitzverteilung.
* **Nächster freier Slot** pro Flieger aus Umlaufzeit (Standard 40 min) + Backlog.
* **Sperrzeiten** pro Flieger (z. B. Tankstopp), die Verfügbarkeit und
  Slot-Berechnung berücksichtigen.

> **W&B ist eine Planungshilfe** – verbindlich bleibt der offizielle Beladeplan
> nach POH, der Pilot entscheidet. Die CG-Hülle ist vereinfacht (konstante
> vordere/hintere Grenze); Pilot + Sprit als Standardwerte je Flieger.

## Schnellstart (lokal testen)

Voraussetzung: **Node.js 18+** (`node -v`).

```bash
npm install
npm run build      # Frontend bauen -> dist/
npm start          # Server starten -> http://localhost:3000
```

## Deployment auf einem Server

> ⚠️ **Datenschutz (DSGVO):** Das Board speichert Gäste-Namen und -Gewichte in
> `data/board.json` – auf einem öffentlich erreichbaren Server personenbezogene
> Daten. Mindestens **Passwortschutz aktivieren** (s. u.), möglichst wenig
> erfassen (Name optional lassen / Kürzel statt Klarname) und den Stand **nach
> der Veranstaltung löschen**. Das ist kein Rechtsrat – im Zweifel im Verein
> abklären.

### Variante 0 – Schnelltest über IP, ohne Domain (HTTP)

Zum Ausprobieren ohne Domain/Zertifikat – erreichbar unter
`http://DEINE-SERVER-IP:3000`:

```bash
docker compose -f docker-compose.http.yml up -d --build
```

Bei **Hetzner** in der Cloud Firewall eingehend **TCP 3000** freigeben.

> ⚠️ **Unverschlüsselt und ohne Passwortschutz** – nur zum Testen bzw. im
> vertrauenswürdigen Netz. Für den Echtbetrieb mit Gästedaten die folgende
> HTTPS-Variante nutzen. (Wer keine eigene Domain kaufen will: eine kostenlose
> Subdomain oder eine `…sslip.io`-Adresse, die auf die IP zeigt, in die
> `Caddyfile` eintragen – dann läuft Auto-HTTPS wie unten.)

### Variante A – Docker + Caddy (empfohlen, Auto-HTTPS)

Voraussetzung: Server mit Docker + Docker-Compose und eine **Domain**, deren
DNS-A-Record auf den Server zeigt.

1. In `Caddyfile` die Domain eintragen (statt `rundflug.example.com`).
2. Passwortschutz setzen (dringend empfohlen):
   ```bash
   docker run --rm caddy:2 caddy hash-password --plaintext 'DEINPASSWORT'
   ```
   Den Hash in der `Caddyfile` im `basicauth`-Block einsetzen und den Block
   einkommentieren.
3. Starten:
   ```bash
   docker compose up -d --build
   ```

Caddy holt automatisch ein Let's-Encrypt-Zertifikat und reicht auch die
WebSocket-Verbindung (wss) durch. Erreichbar unter `https://<deine-domain>`.
Der Client schaltet selbstständig auf `wss` um – nichts weiter nötig.

Updaten: Dateien austauschen → `docker compose up -d --build`. Der Stand bleibt
im Volume `board-data` erhalten.

### Variante B – ohne Docker (systemd + Reverse-Proxy)

1. Projekt auf den Server (z. B. `/opt/rundflug-board`), dann
   `npm install && npm run build`.
2. Als Dienst starten:
   ```bash
   sudo cp rundflug-board.service /etc/systemd/system/
   # WorkingDirectory/User in der Datei anpassen
   sudo systemctl daemon-reload
   sudo systemctl enable --now rundflug-board
   sudo systemctl status rundflug-board
   ```
   Der Node-Server lauscht auf `0.0.0.0:3000` (über `PORT` änderbar). Sinnvoll:
   per Firewall nur den Reverse-Proxy nach außen lassen.
3. Reverse-Proxy mit TLS davor. Mit **Caddy** (eigenständig) reicht
   `reverse_proxy localhost:3000`. Mit **nginx** den WebSocket-Upgrade
   durchreichen:
   ```nginx
   location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header Host $host;
   }
   ```
   Zertifikat z. B. via `certbot --nginx`; Passwortschutz per
   `auth_basic` / `.htpasswd`.

## Daten & Backup

* Der gesamte Stand liegt in **`data/board.json`** und übersteht Neustarts
  (bei Docker im Volume `board-data`).
* Sichern = Datei kopieren. Zurücksetzen = Datei löschen oder im Board
  *Flotte → Zurücksetzen* → die Beispiel-Flotte startet neu.
* **Flotte/W&B** werden ebenfalls dort gespeichert – einmal die echten Werte
  eurer Flieger eintragen, dann bleiben sie erhalten.

## Gut zu wissen

* **Konfliktregel:** Alle Browser ändern denselben Stand; bei echt
  gleichzeitigen Taps gewinnt die zuletzt eingegangene Aktion. Für einen Stand
  mit ein paar Leuten in der Praxis unkritisch.
* **Verbindungsanzeige:** Verliert ein Browser die Verbindung, zeigt er oben
  rechts „offline"; sobald sie zurück ist, synchronisiert er automatisch.

## Architektur / Dateien

```
src/RundflugBoard.jsx   Browser-Client (UI, WebSocket, W&B-Berechnung)
src/boardLogic.js       geteilter Reducer + Seed-Flotte (Client & Server)
src/main.jsx            Einstiegspunkt
server/server.js        Express + WebSocket-Sync, JSON-Persistenz
Dockerfile              Multi-Stage-Build → schlankes Runtime-Image
docker-compose.yml      App + Caddy (Auto-HTTPS)
Caddyfile               Reverse-Proxy, HTTPS, optionaler Passwortschutz
rundflug-board.service  systemd-Unit (Nicht-Docker-Variante)
```

Client und Server nutzen **denselben Reducer** (`boardLogic.js`), damit beide
Seiten exakt gleich rechnen. Aktionen werden lokal sofort angezeigt und vom
Server bestätigt/verteilt.

## Entwicklung

```bash
npm run dev             # Vite-Dev-Server (Port 5173)
node server/server.js   # parallel der Sync-Server (Port 3000)
```
Im Dev-Modus verbindet sich das Frontend automatisch zu `ws://localhost:3000`.
